import { RequestInputError } from '../http';
import { allowedWorkspaceMember } from './workspace-permissions';
import { authorizeWorkspace, createWorkspaceAccess, WorkspaceAccessError, type ResolvedWorkspace } from './workspace-access.server';
import { workspaceBriefingsQuery, type WorkspaceBriefEntry } from './workspace-library.server';
import { checkedAt, watchUnion } from './workspace-watch-sql';
import { summarizeWorkspaceWatch, type CompletedWorkspaceWatchResult, type WorkspaceWatch,
  type WorkspaceWatchRow } from './workspace-watchlist.server';

type WorkspaceActor = { workspaceId: string; userId: string };
export type RecentWorkspaceFile = { id: string; title: string; createdAt: number };
export type RecentWorkspaceWatch = Omit<WorkspaceWatch, 'result'> & { result: CompletedWorkspaceWatchResult };
type WatchPresence = { watchCount: number };

const recentLimit = 3;
// Give valid checks room to fill the overview when recent saved payloads fail validation.
const checkCandidateLimit = 12;
const readable = allowedWorkspaceMember('workspace.read');
const savedChecks = watchUnion('?1', {
  provision: {
    select: `watch.file_id AS fileId, 'provision' AS kind, watch.id,
      evidence.citation AS title, watch.language, watch.source_id AS sourceId, watch.last_result AS rawResult`,
    join: `JOIN policy_file_evidence AS evidence
      ON evidence.workspace_id = watch.workspace_id AND evidence.file_id = watch.file_id
      AND evidence.corpus_id = watch.corpus_id AND evidence.source_id = watch.source_id AND evidence.language = watch.language`,
    where: 'watch.last_result IS NOT NULL',
  },
  gazette: {
    select: `watch.file_id, 'gazette', watch.language, watch.term, watch.language, NULL, watch.latest_page`,
    where: 'watch.latest_page IS NOT NULL',
  },
});
const freshChecks = watchUnion('?1', {
  provision: { select: 'watch.file_id AS fileId',
    where: `?3 IS NOT NULL AND ${checkedAt('watch.last_result')} > julianday(?3)` },
  gazette: { select: 'watch.file_id',
    where: `?3 IS NOT NULL AND ${checkedAt('watch.latest_page')} > julianday(?3)` },
});

function recentChecksQuery(database: D1Database, actor: WorkspaceActor) {
  return database.prepare(`WITH saved_checks AS (
    ${savedChecks}
  )
  SELECT saved_checks.*, file.title AS fileTitle FROM saved_checks
  JOIN policy_file AS file ON file.workspace_id = ?1 AND file.id = saved_checks.fileId
  WHERE ${readable}
  ORDER BY ${checkedAt('rawResult')} DESC NULLS LAST,
    fileId, kind, saved_checks.id LIMIT ?3`).bind(actor.workspaceId, actor.userId, checkCandidateLimit);
}

function isCompletedWatch(watch: WorkspaceWatch): watch is RecentWorkspaceWatch {
  return 'checkedAt' in watch.result;
}

/** Second-precision ISO timestamp, the stored baseline format (mirrors procurement events). */
export function visitTimestamp(now: string): string {
  const at = Date.parse(now);
  if (!Number.isFinite(at)) throw new RequestInputError('Invalid visit timestamp.');
  return new Date(at).toISOString().replace(/\.\d{3}Z$/u, 'Z');
}

async function readVisitRow(database: D1Database, actor: WorkspaceActor): Promise<string | null> {
  const row = await database.prepare(`SELECT visited_at AS visitedAt FROM workspace_visit_state
    WHERE workspace_id = ?1 AND user_id = ?2`).bind(actor.workspaceId, actor.userId).first<{ visitedAt: string }>();
  return row?.visitedAt ?? null;
}

/** This member's Reviewed baseline; authorizes the workspace before reading. */
export async function readVisitBaseline(database: D1Database, actor: WorkspaceActor, resolved?: ResolvedWorkspace): Promise<string | null> {
  await authorizeWorkspace(createWorkspaceAccess(database), actor, resolved);
  return readVisitRow(database, actor);
}

/**
 * Move this member's Reviewed baseline. Personal state: any member who can read
 * the workspace may move only their own baseline; it writes no shared state and
 * deletes nothing. Page loads never call this — only the Reviewed action does.
 */
export async function markVisited(database: D1Database, actor: WorkspaceActor, now: string, resolved?: ResolvedWorkspace): Promise<string> {
  await authorizeWorkspace(createWorkspaceAccess(database), actor, resolved);
  const visitedAt = visitTimestamp(now);
  const row = await database.prepare(`INSERT INTO workspace_visit_state(workspace_id, user_id, visited_at)
    VALUES (?1, ?2, ?3)
    ON CONFLICT(workspace_id, user_id) DO UPDATE SET visited_at = excluded.visited_at
    RETURNING visited_at AS visitedAt`).bind(actor.workspaceId, actor.userId, visitedAt).first<{ visitedAt: string }>();
  if (!row) throw new WorkspaceAccessError('not-found');
  return row.visitedAt;
}

export type WorkspaceOverviewInbox = {
  watchCount: number;
  flagCount: number;
  draftBriefCount: number;
  hasWatchedItems: boolean;
  hasSavedChecks: boolean;
  hasUnavailableChecks: boolean;
  newSinceVisit: { checks: number; briefs: number; files: number };
};

export type WorkspaceOverviewDeferred = {
  checks: Promise<RecentWorkspaceWatch[]>;
  briefs: Promise<WorkspaceBriefEntry[]>;
  files: Promise<RecentWorkspaceFile[]>;
  inbox: Promise<WorkspaceOverviewInbox>;
};

export type WorkspaceOverview = {
  workspace: Awaited<ReturnType<ReturnType<typeof createWorkspaceAccess>['requireWorkspace']>>;
  gazetteAvailable: boolean;
  visitBaseline: string | null;
  deferred: WorkspaceOverviewDeferred;
};

type OverviewBatchRow = WorkspaceWatchRow | WorkspaceBriefEntry | RecentWorkspaceFile | WatchPresence
  | { flagCount: number } | { draftBriefCount: number } | { newChecks: number } | { newBriefs: number } | { newFiles: number };

// A page may render only some slices: mark a shared rejection handled so an
// unrendered slice cannot become an unhandled rejection. Consumers still see it.
function shared<T>(promise: Promise<T>): Promise<T> {
  promise.catch(() => undefined);
  return promise;
}

/**
 * Streams the Overview: workspace access and this member's visit baseline are
 * awaited, everything else shares one D1 batch and resolves independently.
 * A failed batch rejects every deferred slice; it is never collapsed into an
 * empty list, so a broken read cannot look like a quiet week.
 */
export async function readWorkspaceOverview(database: D1Database, actor: WorkspaceActor,
  { gazetteAvailable = true }: { gazetteAvailable?: boolean } = {}, resolved?: ResolvedWorkspace): Promise<WorkspaceOverview> {
  const workspace = await authorizeWorkspace(createWorkspaceAccess(database), actor, resolved);
  const visitBaseline = await readVisitRow(database, actor);
  const parsedVisit = visitBaseline === null ? Number.NaN : Date.parse(visitBaseline);
  const visitedMs = Number.isFinite(parsedVisit) ? parsedVisit : null;
  const batch = database.batch<OverviewBatchRow>([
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
    database.prepare(`SELECT COUNT(*) AS draftBriefCount FROM policy_file_brief AS brief
      JOIN policy_file AS file ON file.workspace_id = brief.workspace_id AND file.id = brief.file_id
      WHERE brief.workspace_id = ?1 AND brief.status = 'draft' AND ${readable}`).bind(actor.workspaceId, actor.userId),
    database.prepare(`SELECT COUNT(*) AS newChecks FROM (
        ${freshChecks}
      ) AS changed
      JOIN policy_file AS file ON file.workspace_id = ?1 AND file.id = changed.fileId
      WHERE ${readable}`).bind(actor.workspaceId, actor.userId, visitBaseline),
    database.prepare(`SELECT COUNT(*) AS newBriefs FROM policy_file_saved_brief AS brief
      JOIN policy_file AS file ON file.workspace_id = brief.workspace_id AND file.id = brief.file_id
      WHERE brief.workspace_id = ?1 AND ?3 IS NOT NULL AND brief.saved_at > ?3 AND ${readable}`)
      .bind(actor.workspaceId, actor.userId, visitedMs),
    database.prepare(`SELECT COUNT(*) AS newFiles FROM policy_file
      WHERE workspace_id = ?1 AND ?3 IS NOT NULL AND created_at > ?3 AND ${readable}`)
      .bind(actor.workspaceId, actor.userId, visitedMs),
  ]);

  const candidates = shared(batch.then(([checks]) =>
    (checks.results as WorkspaceWatchRow[]).map(row => summarizeWorkspaceWatch(row))));
  const checks = shared(candidates.then(rows => rows.filter(isCompletedWatch).slice(0, recentLimit)));
  const briefs = shared(batch.then(([, briefs]) => briefs.results as WorkspaceBriefEntry[]));
  const files = shared(batch.then(([, , files]) => files.results as RecentWorkspaceFile[]));
  const inbox = shared(Promise.all([batch, candidates]).then(([[, , , watchPresence, flags, drafts, freshChecks, freshBriefs, freshFiles], rows]) => {
    const watchCount = (watchPresence.results[0] as WatchPresence | undefined)?.watchCount ?? 0;
    return {
      watchCount,
      flagCount: (flags.results[0] as { flagCount: number } | undefined)?.flagCount ?? 0,
      draftBriefCount: (drafts.results[0] as { draftBriefCount: number } | undefined)?.draftBriefCount ?? 0,
      hasWatchedItems: watchCount > 0,
      hasSavedChecks: rows.length > 0,
      hasUnavailableChecks: rows.some(check => check.result.state === 'unavailable'),
      newSinceVisit: {
        checks: (freshChecks.results[0] as { newChecks: number } | undefined)?.newChecks ?? 0,
        briefs: (freshBriefs.results[0] as { newBriefs: number } | undefined)?.newBriefs ?? 0,
        files: (freshFiles.results[0] as { newFiles: number } | undefined)?.newFiles ?? 0,
      },
    };
  }));

  return { workspace, gazetteAvailable, visitBaseline, deferred: { checks, briefs, files, inbox } };
}
