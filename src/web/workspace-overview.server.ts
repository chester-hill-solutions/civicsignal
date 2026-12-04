import { allowedPolicyFileMember } from './policy-files.server';
import { createWorkspaceAccess } from './workspace-access.server';
import { workspaceBriefingsQuery, type WorkspaceBriefEntry } from './workspace-library.server';
import { summarizeWorkspaceWatch, type CompletedWorkspaceWatchResult, type WorkspaceWatch,
  type WorkspaceWatchRow } from './workspace-watchlist.server';

type WorkspaceActor = { workspaceId: string; userId: string };
export type RecentWorkspaceFile = { id: string; title: string; createdAt: number };
export type RecentWorkspaceWatch = Omit<WorkspaceWatch, 'result'> & { result: CompletedWorkspaceWatchResult };
type WatchPresence = { watchCount: number };

const recentLimit = 3;
// Give valid checks room to fill the overview when recent saved payloads fail validation.
const checkCandidateLimit = 12;
const readable = allowedPolicyFileMember('workspace.read');

function recentChecksQuery(database: D1Database, actor: WorkspaceActor) {
  return database.prepare(`WITH saved_checks AS (
    SELECT watch.file_id AS fileId, 'provision' AS kind, watch.id,
      evidence.citation AS title, watch.language, watch.source_id AS sourceId, watch.last_result AS rawResult
    FROM policy_file_watch AS watch JOIN policy_file_evidence AS evidence
      ON evidence.workspace_id = watch.workspace_id AND evidence.file_id = watch.file_id
      AND evidence.corpus_id = watch.corpus_id AND evidence.source_id = watch.source_id AND evidence.language = watch.language
    WHERE watch.workspace_id = ?1 AND watch.last_result IS NOT NULL
    UNION ALL
    SELECT watch.file_id, 'gazette', watch.language, watch.term, watch.language, NULL, watch.latest_page
    FROM policy_file_gazette_watch AS watch WHERE watch.workspace_id = ?1 AND watch.latest_page IS NOT NULL
  )
  SELECT saved_checks.*, file.title AS fileTitle FROM saved_checks
  JOIN policy_file AS file ON file.workspace_id = ?1 AND file.id = saved_checks.fileId
  WHERE ${readable}
  ORDER BY CASE WHEN json_valid(rawResult)
    THEN julianday(json_extract(rawResult, '$.checkedAt')) END DESC NULLS LAST,
    fileId, kind, saved_checks.id LIMIT ?3`).bind(actor.workspaceId, actor.userId, checkCandidateLimit);
}

function isCompletedWatch(watch: WorkspaceWatch): watch is RecentWorkspaceWatch {
  return 'checkedAt' in watch.result;
}

export async function readWorkspaceOverview(database: D1Database, actor: WorkspaceActor,
  { gazetteAvailable = true }: { gazetteAvailable?: boolean } = {}) {
  const workspace = await createWorkspaceAccess(database).requireWorkspace(actor);
  const [checks, briefs, files, watchPresence, flags] = await database.batch<
    WorkspaceWatchRow | WorkspaceBriefEntry | RecentWorkspaceFile | WatchPresence | { flagCount: number }
  >([
    recentChecksQuery(database, actor),
    workspaceBriefingsQuery(database, actor, { limit: recentLimit }),
    database.prepare(`SELECT id, title, created_at AS createdAt FROM policy_file
      WHERE workspace_id = ?1 AND ${readable} ORDER BY created_at DESC, id LIMIT ?3`)
      .bind(actor.workspaceId, actor.userId, recentLimit),
    database.prepare(`SELECT ((SELECT COUNT(*) FROM policy_file_watch WHERE workspace_id = ?1)
      + (SELECT COUNT(*) FROM policy_file_gazette_watch WHERE workspace_id = ?1)) AS watchCount
      WHERE ${readable}`).bind(actor.workspaceId, actor.userId),
    database.prepare(`SELECT COUNT(*) AS flagCount FROM policy_file_feed_flag AS flag
      JOIN policy_file AS file ON file.workspace_id = flag.workspace_id AND file.id = flag.file_id
      WHERE flag.workspace_id = ?1 AND flag.flag <> 'irrelevant' AND ${readable}`).bind(actor.workspaceId, actor.userId),
  ]);
  const candidates = (checks.results as WorkspaceWatchRow[]).map(row => summarizeWorkspaceWatch(row));
  return {
    workspace,
    recentChecks: candidates.filter(isCompletedWatch).slice(0, recentLimit),
    recentBriefs: briefs.results as WorkspaceBriefEntry[],
    recentFiles: files.results as RecentWorkspaceFile[],
    watchCount: (watchPresence.results[0] as WatchPresence | undefined)?.watchCount ?? 0,
    flagCount: (flags.results[0] as { flagCount: number } | undefined)?.flagCount ?? 0,
    gazetteAvailable,
    hasWatchedItems: ((watchPresence.results[0] as WatchPresence | undefined)?.watchCount ?? 0) > 0,
    hasSavedChecks: candidates.length > 0,
    hasUnavailableChecks: candidates.some(check => check.result.state === 'unavailable'),
  };
}
