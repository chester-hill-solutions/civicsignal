import { z } from 'zod';
import { RequestInputError } from '../http';
import { allowedPolicyFileMember } from './policy-files.server';
import { gazettePage } from './policy-gazette';
import { publicationPredatesWatchWindow, sameWatchScope, savedWatchCheck } from './policy-watch';
import { createWorkspaceAccess } from './workspace-access.server';

type WorkspaceActor = { workspaceId: string; userId: string };
type Language = 'en' | 'fr';
type WatchKind = 'provision' | 'gazette';

export type CompletedWorkspaceWatchResult = { state: 'provision'; checkedAt: string; matchCount: number; publicationPredatesWindow: boolean;
    recordedWindow: { since: string; until: string } }
  | { state: 'gazette'; checkedAt: string; matchCount: number; baseline: boolean; hasMore: boolean };

export type WorkspaceWatchResult = { state: 'unchecked' | 'unavailable' } | CompletedWorkspaceWatchResult;

export type WorkspaceWatch = { kind: WatchKind; id: string; file: { id: string; title: string }; title: string;
  language: Language; result: WorkspaceWatchResult };

export type WorkspaceWatchRow = Pick<WorkspaceWatch, 'kind' | 'id' | 'title' | 'language'> & {
  fileId: string; fileTitle: string; sourceId: string | null; rawResult: string | null;
};
const cursorSchema = z.tuple([z.string().min(1).max(160), z.string().min(1).max(240), z.enum(['provision', 'gazette']), z.string().min(1).max(240)]);
const pageSize = 30;
const readable = allowedPolicyFileMember('workspace.read');

function parseCursor(after: string | undefined) {
  if (after === undefined) return [null, null, null, null] as const;
  try {
    if (after.length <= 16384) {
      const parsed = cursorSchema.safeParse(JSON.parse(after));
      if (parsed.success) return parsed.data;
    }
  } catch {
    // Invalid cursors do not select or expose other workspace rows.
  }
  throw new RequestInputError('Invalid watchlist cursor.');
}

function summarizeResult(row: WorkspaceWatchRow): WorkspaceWatchResult {
  if (row.rawResult === null) return { state: 'unchecked' };
  let raw: unknown;
  try { raw = JSON.parse(row.rawResult); } catch { return { state: 'unavailable' }; }
  if (row.kind === 'provision') {
    const result = savedWatchCheck.safeParse(raw);
    if (!result.success || !row.sourceId || !sameWatchScope(result.data.scope, { sourceId: row.sourceId, language: row.language })) {
      return { state: 'unavailable' };
    }
    const check = result.data;
    return { state: 'provision', checkedAt: check.checkedAt, matchCount: check.items.length, recordedWindow: check.recordedWindow,
      publicationPredatesWindow: publicationPredatesWatchWindow(check) };
  }
  const result = gazettePage.safeParse(raw);
  if (!result.success || result.data.language !== row.language || result.data.term !== row.title) return { state: 'unavailable' };
  const page = result.data;
  return { state: 'gazette', checkedAt: page.checkedAt, matchCount: page.events.length, baseline: page.baseline, hasMore: page.hasMore };
}

export function summarizeWorkspaceWatch(row: WorkspaceWatchRow): WorkspaceWatch {
  return { kind: row.kind, id: row.id, file: { id: row.fileId, title: row.fileTitle }, title: row.title,
    language: row.language, result: summarizeResult(row) };
}

export async function readWorkspaceWatchlist(database: D1Database, actor: WorkspaceActor,
  { after, limit = pageSize }: { after?: string; limit?: 3 | 30 } = {}) {
  const workspace = await createWorkspaceAccess(database).requireWorkspace(actor);
  const cursor = parseCursor(after);
  const { results } = await database.prepare(`WITH keys AS (
      SELECT watch.file_id AS fileId, 'provision' AS kind, watch.id FROM policy_file_watch AS watch
      WHERE watch.workspace_id = ?1
      UNION ALL
      SELECT watch.file_id AS fileId, 'gazette' AS kind, watch.language AS id FROM policy_file_gazette_watch AS watch
      WHERE watch.workspace_id = ?1
    ), page AS (
      SELECT file.title AS fileTitle, keys.fileId, keys.kind, keys.id
      FROM keys JOIN policy_file AS file ON file.workspace_id = ?1 AND file.id = keys.fileId
      WHERE ${readable}
        AND (?3 IS NULL OR (file.title COLLATE NOCASE, keys.fileId, keys.kind, keys.id) > (?3, ?4, ?5, ?6))
      ORDER BY fileTitle COLLATE NOCASE, keys.fileId, keys.kind, keys.id LIMIT ?7
    )
    SELECT page.*, COALESCE(evidence.citation, gazette.term) AS title,
      COALESCE(evidence.language, gazette.language) AS language, evidence.source_id AS sourceId,
      COALESCE(provision.last_result, gazette.latest_page) AS rawResult
    FROM page
    LEFT JOIN policy_file_watch AS provision ON page.kind = 'provision' AND provision.workspace_id = ?1
      AND provision.file_id = page.fileId AND provision.id = page.id
    LEFT JOIN policy_file_evidence AS evidence ON evidence.workspace_id = provision.workspace_id
      AND evidence.file_id = provision.file_id AND evidence.corpus_id = provision.corpus_id
      AND evidence.source_id = provision.source_id AND evidence.language = provision.language
    LEFT JOIN policy_file_gazette_watch AS gazette ON page.kind = 'gazette' AND gazette.workspace_id = ?1
      AND gazette.file_id = page.fileId AND gazette.language = page.id
    ORDER BY page.fileTitle COLLATE NOCASE, page.fileId, page.kind, page.id`)
    .bind(actor.workspaceId, actor.userId, ...cursor, limit + 1).all<WorkspaceWatchRow>();
  const page = results.slice(0, limit);
  const last = page.at(-1);
  const next = results.length > limit && last ? JSON.stringify([last.fileTitle, last.fileId, last.kind, last.id]) : null;
  return { workspace, items: page.map(summarizeWorkspaceWatch), next };
}
