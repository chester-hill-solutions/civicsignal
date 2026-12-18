import { textSha256 } from '../corpora/text-store';
import { allowedPolicyFileMember, createPolicyFiles, PolicyFileError } from './policy-files.server';
import { WorkspaceAccessError } from './workspace-access.server';
import {
  createPolicyFileShareInput, policyFileShareStatus, policyFileShareTokenSchema,
  type CreatedPolicyFileShare, type PolicyFileShare,
} from './policy-file-share';

export { policyFileShareStatus } from './policy-file-share';
export type { CreatedPolicyFileShare, PolicyFileShare } from './policy-file-share';

type FileActor = { workspaceId: string; userId: string; fileId: string };
type ShareOptions = { now?: () => number };
type ShareMetadata = { share: { id: string; expiresAt: number }; workspaceId: string; fileId: string };
type ShareFailure = { state: 'expired'; expiresAt: number }
  | { state: 'revoked' }
  | { state: 'invalid' }
  | { state: 'not-entitled' };
export type ShareMetadataResolution = ({ state: 'ok' } & ShareMetadata) | ShareFailure;
export type ShareResolution = ({ state: 'ok' } & ShareMetadata & {
  record: Awaited<ReturnType<ReturnType<typeof createPolicyFiles>['read']>>;
}) | ShareFailure;

type ShareRow = {
  id: string; createdBy: string | null; createdById: string | null; createdAt: number; expiresAt: number;
  revokedAt: number | null; accessCount: number;
};
const readable = allowedPolicyFileMember('workspace.read');
const writable = `${readable} AND ${allowedPolicyFileMember('workspace.policy.write')}`;
const actorArgs = ({ workspaceId, userId, fileId }: FileActor) => [workspaceId, userId, fileId] as const;
const dayMs = 24 * 60 * 60 * 1000;

function expectedEntitlementFailure(error: unknown) {
  return (error instanceof PolicyFileError && error.code === 'not-found')
    || (error instanceof WorkspaceAccessError && (error.code === 'not-found' || error.code === 'forbidden'));
}

function shareToken(): string {
  const bytes = crypto.getRandomValues(new Uint8Array(32));
  let binary = '';
  for (const byte of bytes) binary += String.fromCharCode(byte);
  return btoa(binary).replaceAll('+', '-').replaceAll('/', '_').replace(/=+$/u, '');
}

async function tokenHash(token: string): Promise<string> {
  return textSha256(Uint8Array.from(new TextEncoder().encode(token)));
}

function toShare(row: ShareRow, now: number, canRevoke: boolean): PolicyFileShare {
  const share = {
    id: row.id, createdBy: row.createdBy ?? 'Former user', createdAt: row.createdAt,
    expiresAt: row.expiresAt, revokedAt: row.revokedAt, accessCount: row.accessCount,
    status: 'active' as const, canRevoke,
  };
  return { ...share, status: policyFileShareStatus(share, now) };
}

/**
 * Member-only shares for one policy file (B1).
 *
 * Creating and revoking require policy-write access (owner/admin/member,
 * never a viewer). Revoking also requires being the creator or a workspace
 * owner/admin. Opening a share always re-checks the viewer's entitlement to
 * read that exact file: the token alone grants nothing, non-entitled or
 * signed-out-ineligible holders receive not-found, and entitled views are
 * audited. There is no signed non-member link in this step.
 */
export function createPolicyFileShares(database: D1Database, options: ShareOptions = {}) {
  const files = createPolicyFiles(database);
  const now = () => options.now?.() ?? Date.now();

  async function list(actor: FileActor): Promise<PolicyFileShare[]> {
    const { workspace } = await files.readFile(actor);
    const at = now();
    const { results } = await database.prepare(`SELECT share.id, share.created_by AS createdById, COALESCE(u.name, u.email) AS createdBy,
        share.created_at AS createdAt, share.expires_at AS expiresAt, share.revoked_at AS revokedAt,
        (SELECT count(*) FROM policy_file_share_access access
          WHERE access.workspace_id = share.workspace_id AND access.file_id = share.file_id
            AND access.share_id = share.id) AS accessCount
      FROM policy_file_share AS share LEFT JOIN user AS u ON u.id = share.created_by
      WHERE share.workspace_id = ?1 AND share.file_id = ?3 AND ${readable}
      ORDER BY share.created_at DESC, share.id`).bind(...actorArgs(actor)).all<ShareRow>();
    return results.map(row => toShare(row, at,
      workspace.canWritePolicy && row.revokedAt === null && (workspace.canManageMembers || row.createdById === actor.userId)));
  }

  async function create(actor: FileActor, input: unknown): Promise<CreatedPolicyFileShare> {
    await files.requireLookupAccess(actor);
    const parsed = createPolicyFileShareInput.safeParse(input);
    if (!parsed.success) throw new PolicyFileError('invalid');
    const token = shareToken();
    if (!policyFileShareTokenSchema.safeParse(token).success) throw new PolicyFileError('invalid');
    const at = now();
    const expiresAt = at + parsed.data.durationDays * dayMs;
    const id = crypto.randomUUID();
    const inserted = await database.prepare(`INSERT INTO policy_file_share(
        workspace_id, file_id, id, token_hash, created_by, created_at, expires_at)
      SELECT ?1, ?3, ?4, ?5, ?2, ?6, ?7 FROM policy_file
      WHERE workspace_id = ?1 AND id = ?3 AND ${writable} RETURNING id`)
      .bind(...actorArgs(actor), id, await tokenHash(token), at, expiresAt)
      .first<{ id: string }>();
    if (!inserted) {
      await files.requireLookupAccess(actor);
      throw new PolicyFileError('not-found');
    }
    return {
      id, token, createdBy: 'You', createdAt: at, expiresAt, revokedAt: null,
      status: 'active', accessCount: 0, canRevoke: true,
    };
  }

  async function revoke(actor: FileActor & { shareId: string }): Promise<boolean> {
    await files.requireLookupAccess(actor);
    if (!actor.shareId) throw new PolicyFileError('invalid');
    const at = now();
    const result = await database.prepare(`UPDATE policy_file_share SET revoked_at = COALESCE(revoked_at, ?5)
      WHERE workspace_id = ?1 AND file_id = ?3 AND id = ?4 AND ${writable}
        AND (created_by = ?2 OR EXISTS (
          SELECT 1 FROM workspace_member AS member
          WHERE member.workspace_id = ?1 AND member.user_id = ?2
            AND COALESCE((SELECT permission.allowed FROM workspace_feature_permission AS permission
              WHERE permission.role_id = member.role_id AND permission.feature_id = 'workspace.members.manage'
                AND (permission.workspace_id = member.workspace_id OR permission.workspace_id IS NULL)
              ORDER BY permission.workspace_id IS NULL LIMIT 1), 0) = 1))`)
      .bind(...actorArgs(actor), actor.shareId, at).run();
    if (result.meta.changes > 0) return true;
    // Distinguish a share the actor may not revoke (forbidden) from a missing one.
    const { workspace } = await files.readFile(actor);
    const mine = await database.prepare('SELECT id FROM policy_file_share WHERE workspace_id = ? AND file_id = ? AND id = ?')
      .bind(actor.workspaceId, actor.fileId, actor.shareId).first<{ id: string }>();
    if (!mine) throw new PolicyFileError('not-found');
    if (!workspace.canWritePolicy) throw new PolicyFileError('invalid');
    throw new PolicyFileError('not-found');
  }

  async function resolveMetadata(token: string, userId: string): Promise<ShareMetadataResolution> {
    if (!policyFileShareTokenSchema.safeParse(token).success) return { state: 'invalid' };
    const at = now();
    const share = await database.prepare(`SELECT workspace_id AS workspaceId, file_id AS fileId, id,
        expires_at AS expiresAt, revoked_at AS revokedAt FROM policy_file_share WHERE token_hash = ?`)
      .bind(await tokenHash(token)).first<{ workspaceId: string; fileId: string; id: string; expiresAt: number; revokedAt: number | null }>();
    if (!share) return { state: 'invalid' };
    if (share.revokedAt !== null) return { state: 'revoked' };
    if (share.expiresAt <= at) return { state: 'expired', expiresAt: share.expiresAt };

    // Resolve only workspace/file metadata and verify exact-file membership.
    // Content is loaded later, after the route has evaluated its feature gates.
    try {
      await files.readFile({ workspaceId: share.workspaceId, fileId: share.fileId, userId });
    } catch (error) {
      if (expectedEntitlementFailure(error)) return { state: 'not-entitled' };
      throw error;
    }
    return {
      state: 'ok',
      share: { id: share.id, expiresAt: share.expiresAt },
      workspaceId: share.workspaceId, fileId: share.fileId,
    };
  }

  async function readContent(resolved: Extract<ShareMetadataResolution, { state: 'ok' }>, userId: string): Promise<ShareResolution> {
    const at = now();
    const share = await database.prepare(`SELECT expires_at AS expiresAt, revoked_at AS revokedAt
      FROM policy_file_share WHERE workspace_id = ? AND file_id = ? AND id = ?`)
      .bind(resolved.workspaceId, resolved.fileId, resolved.share.id)
      .first<{ expiresAt: number; revokedAt: number | null }>();
    if (!share) return { state: 'invalid' };
    if (share.revokedAt !== null) return { state: 'revoked' };
    if (share.expiresAt <= at) return { state: 'expired', expiresAt: share.expiresAt };

    let record: Awaited<ReturnType<typeof files.read>>;
    try {
      // Re-read membership in the same operation that fetches file content.
      record = await files.read({ workspaceId: resolved.workspaceId, fileId: resolved.fileId, userId });
    } catch (error) {
      if (expectedEntitlementFailure(error)) return { state: 'not-entitled' };
      throw error;
    }

    // Purpose-specific share-access log. Failure is unavailable, never an
    // implicit authorization to return the content without its audit row.
    await database.prepare(`INSERT INTO policy_file_share_access(
        workspace_id, file_id, share_id, accessed_by, accessed_at) VALUES (?, ?, ?, ?, ?)`)
      .bind(resolved.workspaceId, resolved.fileId, resolved.share.id, userId, at).run();

    return { ...resolved, record };
  }

  return { list, create, revoke, resolveMetadata, readContent };
}
