import { z } from 'zod';
import { RequestInputError } from '../http';
import { allowedPolicyFileMember } from './policy-files.server';
import { gazettePage } from './policy-gazette';
import { policySetupDraftSchema } from './policy-setup';
import { derivePolicyWatchStates, type PolicyWatchLane, type PolicyWatchState, type PolicyWatchStateKind } from './policy-watch-state';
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
  language: Language; state: PolicyWatchStateKind; result: WorkspaceWatchResult;
  followedAt: number | null; sourceUrl: string | null };
export type SavedWatchFileState = { file: { id: string; title: string }; states: PolicyWatchState[] };

export type WorkspaceWatchRow = Pick<WorkspaceWatch, 'kind' | 'id' | 'title' | 'language' | 'followedAt' | 'sourceUrl'> & {
  fileId: string; fileTitle: string; sourceId: string | null; rawResult: string | null;
};

/** The derived check state shown by the Result column, not the saved watch state. */
export const workspaceWatchCheckStates = ['unchecked', 'unavailable', 'completed'] as const;
export type WorkspaceWatchCheckState = typeof workspaceWatchCheckStates[number];

export type WorkspaceWatchlistFilters = { kind?: WatchKind; state?: WorkspaceWatchCheckState; fileId?: string };

/** URL filters are optional: unknown values are ignored rather than narrowing nothing. */
export function parseWorkspaceWatchlistFilters(params: URLSearchParams): WorkspaceWatchlistFilters {
  const kind = params.get('kind');
  const state = params.get('state');
  return {
    kind: kind === 'provision' || kind === 'gazette' ? kind : undefined,
    state: workspaceWatchCheckStates.find(value => value === state),
    fileId: params.get('file')?.slice(0, 240) || undefined,
  };
}

function matchesCheckState(result: WorkspaceWatchResult, state: WorkspaceWatchCheckState) {
  return state === 'completed' ? result.state === 'provision' || result.state === 'gazette' : result.state === state;
}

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

export function summarizeWorkspaceWatch(row: WorkspaceWatchRow, state: PolicyWatchStateKind = 'watching'): WorkspaceWatch {
  return { kind: row.kind, id: row.id, file: { id: row.fileId, title: row.fileTitle }, title: row.title,
    language: row.language, state, result: summarizeResult(row), followedAt: row.followedAt, sourceUrl: row.sourceUrl };
}

type SetupStateRow = { fileId: string; fileTitle: string; draftJson: string; createdLocales: string };

async function loadSetupStates(database: D1Database, actor: WorkspaceActor, fileIds?: readonly string[]) {
  const scoped = fileIds ? 'AND setup.id IN (SELECT value FROM json_each(?3))' : '';
  const limit = fileIds ? '' : 'LIMIT 50';
  const rows = await database.prepare(`SELECT setup.id AS fileId, file.title AS fileTitle,
      setup.draft_json AS draftJson, setup.created_locales AS createdLocales
    FROM policy_file_setup AS setup JOIN policy_file AS file
      ON file.workspace_id = setup.workspace_id AND file.id = setup.id
    WHERE setup.workspace_id = ?1 AND setup.confirmed_at IS NOT NULL AND ${readable} ${scoped}
    ORDER BY file.title COLLATE NOCASE, setup.id ${limit}`)
    .bind(actor.workspaceId, actor.userId, ...(fileIds ? [JSON.stringify(fileIds)] : []))
    .all<SetupStateRow>();
  const ids = rows.results.map(row => row.fileId);
  const statesByFile = new Map<string, PolicyWatchState[]>();
  if (!ids.length) return { rows: rows.results, statesByFile };
  const lanes = await database.prepare(`SELECT file_id AS fileId, language, term, version
    FROM policy_file_gazette_watch WHERE workspace_id = ?1 AND file_id IN (SELECT value FROM json_each(?3))`)
    .bind(actor.workspaceId, actor.userId, JSON.stringify(ids)).all<{ fileId: string; language: Language; term: string; version: string }>();
  const byFile = new Map<string, PolicyWatchLane[]>();
  for (const lane of lanes.results) {
    const list = byFile.get(lane.fileId) ?? [];
    list.push({ language: lane.language, term: lane.term, version: lane.version });
    byFile.set(lane.fileId, list);
  }
  for (const row of rows.results) {
    try {
      const draft = policySetupDraftSchema.parse(JSON.parse(row.draftJson));
      const createdLocales = JSON.parse(row.createdLocales) as Language[];
      statesByFile.set(row.fileId, derivePolicyWatchStates(draft, createdLocales, byFile.get(row.fileId) ?? []));
    } catch {
      // A malformed setup row stays out of the saved-state section instead of breaking the page.
    }
  }
  return { rows: rows.results, statesByFile };
}

export async function readSavedWatchStates(database: D1Database, actor: WorkspaceActor) {
  await createWorkspaceAccess(database).requireWorkspace(actor);
  const { rows, statesByFile } = await loadSetupStates(database, actor);
  return rows.flatMap(row => {
    const states = (statesByFile.get(row.fileId) ?? []).filter(state =>
      state.kind === 'not-watching-exclusions' || (state.kind === 'saved-not-watching' && !state.lanePresent));
    return states.length ? [{ file: { id: row.fileId, title: row.fileTitle }, states }] : [];
  });
}

async function readWatchRows(database: D1Database, actor: WorkspaceActor, cursor: readonly (string | null)[],
  limit: number, filters: WorkspaceWatchlistFilters) {
  const [fileTitle, fileId, kind, id] = cursor;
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
        AND (?8 IS NULL OR keys.kind = ?8)
        AND (?9 IS NULL OR keys.fileId = ?9)
      ORDER BY fileTitle COLLATE NOCASE, keys.fileId, keys.kind, keys.id LIMIT ?7
    )
    SELECT page.*, COALESCE(evidence.citation, gazette.term) AS title,
      COALESCE(evidence.language, gazette.language) AS language, evidence.source_id AS sourceId,
      COALESCE(provision.last_result, gazette.latest_page) AS rawResult,
      provision.followed_at AS followedAt, evidence.source_url AS sourceUrl
    FROM page
    LEFT JOIN policy_file_watch AS provision ON page.kind = 'provision' AND provision.workspace_id = ?1
      AND provision.file_id = page.fileId AND provision.id = page.id
    LEFT JOIN policy_file_evidence AS evidence ON evidence.workspace_id = provision.workspace_id
      AND evidence.file_id = provision.file_id AND evidence.corpus_id = provision.corpus_id
      AND evidence.source_id = provision.source_id AND evidence.language = provision.language
    LEFT JOIN policy_file_gazette_watch AS gazette ON page.kind = 'gazette' AND gazette.workspace_id = ?1
      AND gazette.file_id = page.fileId AND gazette.language = page.id
    ORDER BY page.fileTitle COLLATE NOCASE, page.fileId, page.kind, page.id`)
    .bind(actor.workspaceId, actor.userId, fileTitle, fileId, kind, id, limit, filters.kind ?? null, filters.fileId ?? null)
    .all<WorkspaceWatchRow>();
  return results;
}

async function summarizeRows(database: D1Database, actor: WorkspaceActor, rows: WorkspaceWatchRow[]) {
  const { statesByFile } = await loadSetupStates(database, actor, [...new Set(rows.map(row => row.fileId))]);
  return rows.map(row => {
    const state = row.kind === 'provision' ? 'watching'
      : statesByFile.get(row.fileId)?.find(item => item.language === row.language)?.kind ?? 'watching';
    return summarizeWorkspaceWatch(row, state);
  });
}

export async function readWorkspaceWatchlist(database: D1Database, actor: WorkspaceActor,
  { after, limit = pageSize, filters = {} }: { after?: string; limit?: 3 | 30; filters?: WorkspaceWatchlistFilters } = {}) {
  const workspace = await createWorkspaceAccess(database).requireWorkspace(actor);
  let cursor: readonly (string | null)[] = parseCursor(after);
  const matches: { item: WorkspaceWatch; key: string }[] = [];
  let more = true;
  // The check state is derived from rawResult by summarizeResult, not stored, so
  // it cannot join kind and fileId in the WHERE clause. Scan in the same
  // deterministic cursor order, summarize each batch and keep only matching rows.
  // The next cursor is anchored to the last *returned* match, never to the last
  // scanned row: the following request re-scans anything after it, so no match is
  // skipped and no row is returned twice. The order and the derivation are
  // deterministic, so pages are stable.
  while (more && matches.length < limit) {
    const rows = await readWatchRows(database, actor, cursor, limit + 1, filters);
    more = rows.length > limit;
    const items = rows.length ? await summarizeRows(database, actor, rows) : [];
    rows.forEach((row, index) => {
      const item = items[index];
      if (filters.state && !matchesCheckState(item.result, filters.state)) return;
      matches.push({ item, key: JSON.stringify([row.fileTitle, row.fileId, row.kind, row.id]) });
    });
    const last = rows.at(-1);
    if (last) cursor = [last.fileTitle, last.fileId, last.kind, last.id];
  }
  const items = matches.slice(0, limit).map(match => match.item);
  const next = items.length > 0 && (matches.length > limit || more) ? matches[limit - 1].key : null;
  return { workspace, items, next };
}
