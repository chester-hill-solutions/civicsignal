import { buildCitedBrief, buildWatchView, citedBriefSchema, type CitedBrief, type WatchScope, type WatchView, type WatchViewItem } from './chain';
import { readReviewBaseline, recordProcurementEvent } from './events';
import { listChainIdsForOrganization, readChainsByIds, type ProcurementDatabase } from './store';

export type ProcurementWorkspaceActor = { workspaceId: string; userId: string };

function addDays(value: string, days: number): string {
  const at = Date.parse(value.slice(0, 10) + 'T00:00:00Z');
  return new Date(at + days * 86_400_000).toISOString().slice(0, 10);
}

export async function watchChain(db: ProcurementDatabase, actor: ProcurementWorkspaceActor, chainId: string, now: string): Promise<void> {
  await db.prepare(`INSERT OR REPLACE INTO procurement_watches
    (workspace_id, user_id, chain_id, created_at) VALUES (?, ?, ?, ?)`)
    .bind(actor.workspaceId, actor.userId, chainId, now).run();
  await recordProcurementEvent(db, actor, 'watch', chainId, now);
}

/** Returns true when a watch row existed and was removed. */
export async function unwatchChain(db: ProcurementDatabase, actor: ProcurementWorkspaceActor, chainId: string, now: string): Promise<boolean> {
  const result = await db.prepare('DELETE FROM procurement_watches WHERE workspace_id=? AND user_id=? AND chain_id=?')
    .bind(actor.workspaceId, actor.userId, chainId).run();
  const removed = Number(result.meta?.changes ?? 0) > 0;
  if (removed) await recordProcurementEvent(db, actor, 'unwatch', chainId, now);
  return removed;
}

export async function listWatchedChainIds(db: ProcurementDatabase, actor: ProcurementWorkspaceActor): Promise<string[]> {
  const result = await db.prepare('SELECT chain_id FROM procurement_watches WHERE workspace_id=? AND user_id=? ORDER BY created_at DESC')
    .bind(actor.workspaceId, actor.userId).all<{ chain_id: string }>();
  return result.results.map(row => String(row.chain_id));
}

/** The Reviewed baseline, derived from the latest review event (second resolution). */
export async function readReviewState(db: ProcurementDatabase, actor: ProcurementWorkspaceActor): Promise<string | null> {
  return readReviewBaseline(db, actor);
}

export async function markReviewed(db: ProcurementDatabase, actor: ProcurementWorkspaceActor, now: string): Promise<string> {
  return recordProcurementEvent(db, actor, 'review', actor.workspaceId, now);
}

export type WatchHomeOptions = {
  scope: WatchScope;
  organizationId?: string;
  now: string;
  unreadOnly?: boolean;
};

export async function readProcurementWatchHome(db: ProcurementDatabase, actor: ProcurementWorkspaceActor, options: WatchHomeOptions): Promise<WatchView> {
  const reviewedAt = await readReviewState(db, actor);
  if (options.scope === 'organization') {
    const organizationId = options.organizationId ?? 'org:dnd';
    const since = addDays(options.now, -7);
    const chainIds = await listChainIdsForOrganization(db, { organizationId, since, limit: 100 });
    const chains = await readChainsByIds(db, chainIds);
    return buildWatchView(chains, {
      scope: 'organization', organizationId, since, reviewedAt: null, now: options.now,
      limit: 50, unreadOnly: options.unreadOnly, watchedCount: chainIds.length,
    });
  }
  const watchedChainIds = await listWatchedChainIds(db, actor);
  const chains = await readChainsByIds(db, watchedChainIds);
  return buildWatchView(chains, {
    scope: 'pursuit', reviewedAt, now: options.now, limit: 50, unreadOnly: options.unreadOnly,
    watchedCount: watchedChainIds.length,
  });
}

/** The in-app alert rows: unread only, whatever the view was built with. */
export function unreadWatchItems(view: Pick<WatchView, 'items'>): WatchViewItem[] {
  return view.items.filter(item => item.unread);
}

export type WatchEmptyState = 'has-items' | 'nothing-watched' | 'no-changes' | 'no-unread';

/**
 * Which empty state a watch view is in.
 *
 * "Nothing watched yet", "no changes since your last review" and "no unread
 * alerts" are different facts and get different copy. The decision uses the
 * watched count and the unread count, not the item count alone, and never a
 * colour.
 */
export function watchEmptyState(input: {
  scope: WatchScope;
  itemCount: number;
  unreadCount: number;
  watchedCount: number;
  unreadOnly?: boolean;
}): WatchEmptyState {
  if (input.unreadOnly) {
    // The alert count is the signal, not the rendered rows: a limited page can
    // show fewer rows than there are unread alerts.
    if (input.unreadCount > 0) return 'has-items';
    if (input.scope === 'pursuit' && input.watchedCount === 0) return 'nothing-watched';
    return 'no-unread';
  }
  if (input.itemCount > 0) return 'has-items';
  if (input.scope === 'pursuit' && input.watchedCount === 0) return 'nothing-watched';
  return 'no-changes';
}

export type ProcurementStoreState = 'not-connected' | 'not-migrated';

export const procurementStoreMessages = {
  notConnected: 'Procurement store is not connected.',
  notMigrated: 'Procurement store is not migrated.',
} as const;

/**
 * Tell an unreachable store from an unmigrated one.
 *
 * D1 answers "no such table" when the deployment has no procurement schema at
 * all; the binding being absent is a different fact (the store is not
 * connected). Anything else is an unknown failure and keeps its own error.
 */
export function procurementStoreStateFromError(error: unknown): ProcurementStoreState | null {
  // A thrown Response arrives at the boundary as an ErrorResponse whose
  // `data` is the parsed body; a raw Error keeps its message.
  const text = error instanceof Error ? error.message
    : typeof error === 'object' && error !== null && 'data' in error && typeof (error as { data: unknown }).data === 'string'
      ? (error as { data: string }).data
      : typeof error === 'object' && error !== null && 'message' in error ? String((error as { message: unknown }).message)
        : String(error);
  if (/no such table|not migrated/iu.test(text)) return 'not-migrated';
  if (/not connected/iu.test(text)) return 'not-connected';
  return null;
}

export type BriefCreation = {
  briefId?: string;
  title: string;
  chainIds: string[];
  seat: 'capture' | 'bd-gr';
  name: string;
};

export async function createCitedBrief(db: ProcurementDatabase, actor: ProcurementWorkspaceActor, input: BriefCreation): Promise<CitedBrief> {
  if (input.chainIds.length < 3 || input.chainIds.length > 10) throw new Error('Select 3–10 chains.');
  const chains = await readChainsByIds(db, input.chainIds);
  if (chains.length !== input.chainIds.length) throw new Error('One or more selected chains no longer exist.');
  const briefId = (input.briefId ?? crypto.randomUUID()).toLowerCase();
  const preparedAt = new Date().toISOString();
  const brief = buildCitedBrief(chains, {
    briefId, title: input.title, chainIds: input.chainIds,
    preparedBy: { seat: input.seat, name: input.name },
  }, preparedAt);
  await db.prepare(`INSERT INTO procurement_briefs
    (brief_id, workspace_id, user_id, title, prepared_at, as_of, brief_json) VALUES (?, ?, ?, ?, ?, ?, ?)`)
    .bind(briefId, actor.workspaceId, actor.userId, brief.title, brief.preparedAt, brief.asOf, JSON.stringify(brief)).run();
  return brief;
}

export async function readBrief(db: ProcurementDatabase, briefId: string): Promise<CitedBrief | null> {
  const row = await db.prepare('SELECT brief_json FROM procurement_briefs WHERE brief_id=?').bind(briefId).first<{ brief_json: string }>();
  if (!row) return null;
  return citedBriefSchema.parse(JSON.parse(row.brief_json) as unknown);
}