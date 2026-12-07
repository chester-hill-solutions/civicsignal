import { buildCitedBrief, buildWatchView, citedBriefSchema, type CitedBrief, type WatchScope, type WatchView } from './chain';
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
      limit: 50, unreadOnly: options.unreadOnly,
    });
  }
  const chains = await readChainsByIds(db, await listWatchedChainIds(db, actor));
  return buildWatchView(chains, {
    scope: 'pursuit', reviewedAt, now: options.now, limit: 50, unreadOnly: options.unreadOnly,
  });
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