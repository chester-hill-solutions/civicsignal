import { z } from 'zod';
import { createPolicyFiles, PolicyFileError } from './policy-files.server';
import { allowedWorkspaceMember } from './workspace-permissions';
import { normalizeForSearch } from '../text';

export const feedFlagKeys = ['priority', 'review', 'follow-up', 'irrelevant'] as const;
export type FeedFlag = typeof feedFlagKeys[number];

export const feedFlagInput = z.object({
  recordKey: z.string().trim().min(1).max(300),
  flag: z.enum(feedFlagKeys),
});

export type PolicyFileFeedFlag = { recordKey: string; flag: FeedFlag; createdAt: number };
export const feedDismissalReasons = ['off-topic', 'term-ambiguity', 'wrong-subject'] as const;
export type FeedDismissalReason = typeof feedDismissalReasons[number];
export const feedDismissalInput = z.object({
  recordKey: z.string().trim().min(1).max(300),
  term: z.string().trim().min(1).max(300),
  reason: z.enum(feedDismissalReasons),
});
export type PolicyFileFeedDismissal = { recordKey: string; term: string; reason: FeedDismissalReason;
  createdBy: string; createdAt: number };

type FileActor = { workspaceId: string; userId: string; fileId: string };
const readable = allowedWorkspaceMember('workspace.read');
const writable = `${readable} AND ${allowedWorkspaceMember('workspace.policy.write')}`;
const actorArgs = ({ workspaceId, userId, fileId }: FileActor) => [workspaceId, userId, fileId] as const;


export function createPolicyFileDismissals(database: D1Database) {
  const files = createPolicyFiles(database);

  async function list(actor: FileActor): Promise<PolicyFileFeedDismissal[]> {
    await files.readFile(actor);
    const { results } = await database.prepare(`SELECT d.record_key AS recordKey, d.term, d.reason,
        COALESCE(u.name, u.email, 'Former user') AS createdBy, d.created_at AS createdAt
      FROM policy_file_feed_dismissal d LEFT JOIN user u ON u.id = d.created_by
      WHERE d.workspace_id = ?1 AND d.file_id = ?3 AND ${readable}
      ORDER BY d.created_at DESC, d.record_key`)
      .bind(...actorArgs(actor)).all<PolicyFileFeedDismissal>();
    return results;
  }

  async function set(actor: FileActor & z.infer<typeof feedDismissalInput>) {
    await files.requireLookupAccess(actor);
    const input = feedDismissalInput.safeParse(actor);
    if (!input.success) throw new PolicyFileError('invalid');
    await database.prepare(`INSERT INTO policy_file_feed_dismissal(
        workspace_id, file_id, record_key, term, reason, created_by, created_at)
      SELECT ?1, ?3, ?4, ?5, ?6, ?2, ?7 FROM policy_file
      WHERE workspace_id = ?1 AND id = ?3 AND ${writable}
      ON CONFLICT(workspace_id, file_id, record_key, term) DO NOTHING`)
      .bind(...actorArgs(actor), input.data.recordKey, normalizeForSearch(input.data.term),
        input.data.reason, Date.now()).run();
    return true;
  }

  async function clear(actor: FileActor & Pick<z.infer<typeof feedDismissalInput>, 'recordKey' | 'term'>) {
    await files.requireLookupAccess(actor);
    const result = await database.prepare(`DELETE FROM policy_file_feed_dismissal
      WHERE workspace_id = ?1 AND file_id = ?3 AND record_key = ?4 AND term = ?5 AND ${writable}`)
      .bind(...actorArgs(actor), actor.recordKey, normalizeForSearch(actor.term)).run();
    return result.meta.changes > 0;
  }

  return { list, set, clear };
}

export function createPolicyFileFlags(database: D1Database) {
  const files = createPolicyFiles(database);

  async function list(actor: FileActor, recordKeys?: readonly string[]): Promise<PolicyFileFeedFlag[]> {
    await files.readFile(actor);
    const { results } = await database.prepare(`SELECT record_key AS recordKey, flag, created_at AS createdAt
      FROM policy_file_feed_flag
      WHERE workspace_id = ?1 AND file_id = ?3 AND ${readable}
      ${recordKeys ? 'AND record_key IN (SELECT value FROM json_each(?4))' : ''}
      ORDER BY created_at DESC, record_key, flag`)
      .bind(...actorArgs(actor), ...(recordKeys ? [JSON.stringify(recordKeys)] : []))
      .all<{ recordKey: string; flag: FeedFlag; createdAt: number }>();
    return results;
  }

  async function set(actor: FileActor & z.infer<typeof feedFlagInput>) {
    await files.requireLookupAccess(actor);
    const input = feedFlagInput.safeParse(actor);
    if (!input.success) throw new PolicyFileError('invalid');
    const inserted = await database.prepare(`INSERT INTO policy_file_feed_flag(
        workspace_id, file_id, record_key, flag, created_by, created_at)
      SELECT ?1, ?3, ?4, ?5, ?2, ?6 FROM policy_file
      WHERE workspace_id = ?1 AND id = ?3 AND ${writable}
      ON CONFLICT(workspace_id, file_id, record_key, flag) DO NOTHING
      RETURNING flag`)
      .bind(...actorArgs(actor), input.data.recordKey, input.data.flag, Date.now()).first<{ flag: FeedFlag }>();
    if (inserted) return true;
    await files.requireLookupAccess(actor);
    const existing = await database.prepare(`SELECT flag FROM policy_file_feed_flag
      WHERE workspace_id = ?1 AND file_id = ?3 AND record_key = ?4 AND flag = ?5 AND ${writable}`)
      .bind(...actorArgs(actor), input.data.recordKey, input.data.flag).first<{ flag: FeedFlag }>();
    if (existing) return true;
    throw new PolicyFileError('not-found');
  }

  async function clear(actor: FileActor & z.infer<typeof feedFlagInput>) {
    await files.requireLookupAccess(actor);
    const input = feedFlagInput.safeParse(actor);
    if (!input.success) throw new PolicyFileError('invalid');
    const result = await database.prepare(`DELETE FROM policy_file_feed_flag
      WHERE workspace_id = ?1 AND file_id = ?3 AND record_key = ?4 AND flag = ?5 AND ${writable}`)
      .bind(...actorArgs(actor), input.data.recordKey, input.data.flag).run();
    return result.meta.changes > 0;
  }

  return { list, set, clear };
}

/**
 * Per-user-per-file Reviewed baseline for the Phase-5 week-change strip,
 * mirroring procurement_review_state (src/procurement/workspace.ts
 * readReviewState/markReviewed) at file scope. Personal state: any member
 * who can read the file may move only their own baseline; it writes no
 * shared state and deletes nothing. Stored date-only, like procurement.
 */
export function createPolicyFileReviewState(database: D1Database) {
  const files = createPolicyFiles(database);

  async function read(actor: FileActor): Promise<string | null> {
    await files.readFile(actor);
    const row = await database.prepare(`SELECT reviewed_at AS reviewedAt FROM policy_file_review_state
      WHERE workspace_id = ?1 AND user_id = ?2 AND file_id = ?3`)
      .bind(...actorArgs(actor)).first<{ reviewedAt: string }>();
    return row?.reviewedAt ?? null;
  }

  async function markReviewed(actor: FileActor, now: string): Promise<string> {
    await files.readFile(actor);
    const reviewedAt = now.slice(0, 10);
    if (!/^\d{4}-\d{2}-\d{2}$/u.test(reviewedAt) || Number.isNaN(Date.parse(reviewedAt + 'T00:00:00Z'))) {
      throw new PolicyFileError('invalid');
    }
    const inserted = await database.prepare(`INSERT INTO policy_file_review_state(
        workspace_id, user_id, file_id, reviewed_at)
      SELECT ?1, ?2, ?3, ?4 FROM policy_file
      WHERE workspace_id = ?1 AND id = ?3 AND ${readable}
      ON CONFLICT(workspace_id, user_id, file_id) DO UPDATE SET reviewed_at = excluded.reviewed_at
      RETURNING reviewed_at AS reviewedAt`)
      .bind(...actorArgs(actor), reviewedAt).first<{ reviewedAt: string }>();
    if (!inserted) throw new PolicyFileError('not-found');
    return inserted.reviewedAt;
  }

  return { read, markReviewed };
}
