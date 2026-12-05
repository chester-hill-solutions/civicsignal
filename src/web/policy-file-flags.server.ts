import { z } from 'zod';
import { allowedPolicyFileMember, createPolicyFiles, PolicyFileError } from './policy-files.server';

export const feedFlagKeys = ['priority', 'review', 'follow-up', 'irrelevant'] as const;
export type FeedFlag = typeof feedFlagKeys[number];

export const feedFlagInput = z.object({
  recordKey: z.string().trim().min(1).max(300),
  flag: z.enum(feedFlagKeys),
});

export type PolicyFileFeedFlag = { recordKey: string; flag: FeedFlag; createdAt: number };

type FileActor = { workspaceId: string; userId: string; fileId: string };
const readable = allowedPolicyFileMember('workspace.read');
const writable = `${readable} AND ${allowedPolicyFileMember('workspace.policy.write')}`;
const actorArgs = ({ workspaceId, userId, fileId }: FileActor) => [workspaceId, userId, fileId] as const;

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
