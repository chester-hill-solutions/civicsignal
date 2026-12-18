import { z } from 'zod';
import { createPolicyFiles, PolicyFileError } from './policy-files.server';
import { allowedWorkspaceMember } from './workspace-permissions';
import {
  structuralLinkInput, structuralLinkSources, type PolicyFileStructuralLink, type StructuralLinkInput,
} from './policy-file-links';

export {
  structuralLinkInput, structuralLinkSources, structuralLinkTargetTypes, structuralTargetFor,
} from './policy-file-links';
export type {
  PolicyFileStructuralLink, StructuralLinkInput, StructuralLinkSource, StructuralLinkTargetType,
} from './policy-file-links';

const structuralLinkKeyInput = z.object({
  source: z.enum(structuralLinkSources),
  recordKey: z.string().trim().min(1).max(300),
});

type FileActor = { workspaceId: string; userId: string; fileId: string };
const readable = allowedWorkspaceMember('workspace.read');
const writable = `${readable} AND ${allowedWorkspaceMember('workspace.policy.write')}`;
const actorArgs = ({ workspaceId, userId, fileId }: FileActor) => [workspaceId, userId, fileId] as const;

export function createPolicyFileStructuralLinks(database: D1Database) {
  const files = createPolicyFiles(database);

  async function list(actor: FileActor): Promise<PolicyFileStructuralLink[]> {
    await files.readFile(actor);
    const { results } = await database.prepare(`SELECT source, target_type AS targetType,
        record_key AS recordKey, kind, title, official_url AS officialUrl, language,
        record_date AS date, COALESCE(u.name, u.email, 'Former user') AS createdBy, l.created_at AS createdAt
      FROM policy_file_structural_link l LEFT JOIN user u ON u.id = l.created_by
      WHERE l.workspace_id = ?1 AND l.file_id = ?3 AND ${readable}
      ORDER BY l.created_at DESC, l.title`)
      .bind(...actorArgs(actor)).all<PolicyFileStructuralLink>();
    return results;
  }

  async function attach(actor: FileActor & StructuralLinkInput) {
    await files.requireLookupAccess(actor);
    const input = structuralLinkInput.safeParse(actor);
    if (!input.success) throw new PolicyFileError('invalid');
    const value = input.data;
    await database.prepare(`INSERT INTO policy_file_structural_link(
        workspace_id, file_id, source, target_type, record_key, kind, title,
        official_url, language, record_date, created_by, created_at)
      SELECT ?1, ?3, ?4, ?5, ?6, ?7, ?8, ?9, ?10, ?11, ?2, ?12 FROM policy_file
      WHERE workspace_id = ?1 AND id = ?3 AND ${writable}
      ON CONFLICT(workspace_id, file_id, source, record_key) DO UPDATE SET
        target_type = excluded.target_type, kind = excluded.kind, title = excluded.title,
        official_url = excluded.official_url, language = excluded.language, record_date = excluded.record_date`)
      .bind(...actorArgs(actor), value.source, value.targetType, value.recordKey, value.kind, value.title,
        value.officialUrl ?? null, value.language ?? null, value.date ?? null, Date.now()).run();
    return true;
  }

  async function detach(actor: FileActor & Pick<StructuralLinkInput, 'source' | 'recordKey'>) {
    await files.requireLookupAccess(actor);
    const input = structuralLinkKeyInput.safeParse(actor);
    if (!input.success) throw new PolicyFileError('invalid');
    const result = await database.prepare(`DELETE FROM policy_file_structural_link
      WHERE workspace_id = ?1 AND file_id = ?3 AND source = ?4 AND record_key = ?5 AND ${writable}`)
      .bind(...actorArgs(actor), input.data.source, input.data.recordKey).run();
    return result.meta.changes > 0;
  }

  return { list, attach, detach };
}
