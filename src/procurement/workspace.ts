import { buildCitedBrief, buildWatchView, citedBriefSchema, type CitedBrief, type WatchScope, type WatchView, type WatchViewItem } from './chain';
import { readReviewBaseline, recordProcurementEvent } from './events';
import { listChainIdsForOrganization, listChains, readChainsByIds, type ProcurementDatabase } from './store';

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

export type WatchedChainStatus = {
  watched: boolean;
  workspaceId: string | null;
  workspaceName: string | null;
};

/**
 * Whether a user watches a chain in any workspace they can still read.
 *
 * The public record asks this after a watch to confirm the saved state. It is
 * scoped to the user's own watch rows and only names a workspace the caller
 * already resolved from their memberships; nobody else's watch state is read.
 */
export async function readWatchedChainStatus(
  db: ProcurementDatabase,
  userId: string,
  workspaces: readonly { id: string; name: string }[],
  chainId: string,
): Promise<WatchedChainStatus> {
  if (!userId || !chainId || workspaces.length === 0) {
    return { watched: false, workspaceId: null, workspaceName: null };
  }
  const result = await db.prepare('SELECT workspace_id FROM procurement_watches WHERE user_id=? AND chain_id=? ORDER BY created_at DESC')
    .bind(userId, chainId).all<{ workspace_id: string }>();
  const allowed = new Map(workspaces.map(workspace => [workspace.id, workspace]));
  for (const row of result.results) {
    const workspace = allowed.get(String(row.workspace_id));
    if (workspace) return { watched: true, workspaceId: workspace.id, workspaceName: workspace.name };
  }
  return { watched: false, workspaceId: null, workspaceName: null };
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

export type ProcurementOrganizationChoice = {
  id: string;
  nameEn: string;
  nameFr: string | null;
  /** How many chains in the current page name this organization. */
  chainCount: number;
};

/**
 * The organizations the materialised chains actually name, most chains first.
 *
 * This is the only organization list the watch uses: there is no implicit
 * department. Unresolved placeholders are not organizations and are skipped.
 * Ties break by id so the default is stable.
 */
export async function listProcurementOrganizations(db: ProcurementDatabase): Promise<ProcurementOrganizationChoice[]> {
  const page = await listChains(db, { limit: 100 });
  const byId = new Map<string, ProcurementOrganizationChoice>();
  for (const item of page.items) {
    const seen = new Set<string>();
    for (const org of item.organizations) {
      if (org.id.startsWith('unresolved:') || seen.has(org.id)) continue;
      seen.add(org.id);
      const existing = byId.get(org.id);
      if (existing) existing.chainCount += 1;
      else byId.set(org.id, { id: org.id, nameEn: org.nameEn, nameFr: org.nameFr, chainCount: 1 });
    }
  }
  return [...byId.values()].sort((a, b) => b.chainCount - a.chainCount || a.id.localeCompare(b.id));
}

/** The organization the watch opens on when the URL names none: the one the data is mostly about. */
export async function defaultProcurementOrganizationId(db: ProcurementDatabase): Promise<string | null> {
  return (await listProcurementOrganizations(db))[0]?.id ?? null;
}

export async function readProcurementWatchHome(db: ProcurementDatabase, actor: ProcurementWorkspaceActor, options: WatchHomeOptions): Promise<WatchView> {
  const reviewedAt = await readReviewState(db, actor);
  if (options.scope === 'organization') {
    const since = addDays(options.now, -7);
    // No department is assumed: the caller may name one (URL), otherwise the
    // data picks it. With no organization in the store the view stays empty
    // and says "Organization" rather than inventing a name.
    const organizationId = options.organizationId ?? await defaultProcurementOrganizationId(db);
    if (!organizationId) {
      return buildWatchView([], {
        scope: 'organization', since, reviewedAt: null, now: options.now,
        limit: 50, unreadOnly: options.unreadOnly, watchedCount: 0,
      });
    }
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