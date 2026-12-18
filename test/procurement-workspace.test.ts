import { readFile } from 'node:fs/promises';
import { createRequire } from 'node:module';
import type { DatabaseSync as SqliteDatabase, StatementSync } from 'node:sqlite';
import { beforeEach, afterEach, describe, expect, it } from 'vitest';
import { buildProcurementChains, buildWatchView, type ChainInput, type OrganizationIdentity, type OrganizationResolver, type ProcurementChain } from '../src/procurement/chain';
import { hiddenBriefChainIds, normalizeBriefChainIds, briefChainCountState } from '../src/procurement/brief-form';
import {
  createCitedBrief, listWatchedChainIds, markReviewed, procurementStoreMessages, procurementStoreStateFromError,
  readBrief, readProcurementWatchHome, readReviewState, unreadWatchItems, unwatchChain, watchChain, watchEmptyState,
} from '../src/procurement/workspace';
import {
  writeChain, writeProcurementMaterialization, type ProcurementDatabase, type ProcurementMaterializationPointer,
  type ProcurementSqlValue, type ProcurementStatement,
} from '../src/procurement/store';
import { loadProcurementBrief } from '../services/home/app/routes/procurement-brief-public.server';
import { normalizeForSearch } from '../src/text';

const { DatabaseSync } = createRequire(import.meta.url)('node:sqlite') as { DatabaseSync: typeof SqliteDatabase };
const FIXTURE = new URL('./fixtures/procurement/dnd-chain-input.json', import.meta.url);

type Crosswalk = { id: string; nameEn: string; nameFr: string | null; names: string[] }[];
type Fixture = ChainInput & { label: string; organizations: Crosswalk };

class SqliteStatement implements ProcurementStatement {
  constructor(private readonly statement: StatementSync, private readonly values: ProcurementSqlValue[] = []) {}
  bind(...values: ProcurementSqlValue[]) { return new SqliteStatement(this.statement, values); }
  async first<T = Record<string, unknown>>() { return (this.statement.get(...this.values) ?? null) as T | null; }
  async all<T = Record<string, unknown>>() { return { results: this.statement.all(...this.values) as T[] }; }
  async run() { const result = this.statement.run(...this.values); return { meta: { changes: Number(result.changes) } }; }
}
class SqliteAdapter implements ProcurementDatabase {
  constructor(private readonly db: SqliteDatabase) {}
  prepare(sql: string) { return new SqliteStatement(this.db.prepare(sql)); }
}

function key(value: string | null | undefined) {
  return value ? normalizeForSearch(value).replace(/[^a-z0-9]+/g, ' ').trim() : '';
}
function resolverFrom(crosswalk: Crosswalk): OrganizationResolver {
  const index = new Map<string, OrganizationIdentity>();
  for (const org of crosswalk) {
    const identity = { id: org.id, nameEn: org.nameEn, nameFr: org.nameFr };
    for (const name of [org.nameEn, org.nameFr, ...org.names]) if (name) index.set(key(name), identity);
  }
  return (name) => index.get(key(name.en)) ?? index.get(key(name.fr)) ?? null;
}

const fixture = JSON.parse(await readFile(FIXTURE, 'utf8')) as Fixture;
const chains = buildProcurementChains(fixture, { asOf: '2026-12-04T23:59:59Z', resolver: resolverFrom(fixture.organizations) });
const actor = { workspaceId: 'ws-test', userId: 'user-test' };
const now = '2026-12-05T00:00:00Z';
const FIXTURE_GENERATION = 'workspace-fixture-generation';

async function seedReadGeneration(db: ProcurementDatabase, chainsToWrite: readonly ProcurementChain[]) {
  for (const chain of chainsToWrite) await writeChain(db, chain, FIXTURE_GENERATION);
  const pointer: ProcurementMaterializationPointer = {
    generation: 1, generationId: FIXTURE_GENERATION, asOf: '2026-12-04T23:59:59Z',
    archiveSha256: 'a'.repeat(64), archiveObservedAt: '2026-12-04T23:59:59Z', chainCount: chainsToWrite.length,
    tenderCount: chainsToWrite.reduce((count, chain) => count + chain.editions.length, 0),
    awardCount: chainsToWrite.reduce((count, chain) => count + chain.awards.length, 0),
    proactiveCount: chainsToWrite.reduce((count, chain) => count + chain.contractHistory.proactive.length, 0),
    completedAt: '2026-12-04T23:59:59Z',
  };
  await writeProcurementMaterialization(db, pointer, null);
}

describe('procurement workspace state', () => {
  let sqlite: SqliteDatabase;
  let db: ProcurementDatabase;
  beforeEach(async () => {
    sqlite = new DatabaseSync(':memory:');
    sqlite.exec(await readFile(new URL('../migrations/0011_procurement.sql', import.meta.url), 'utf8'));
    sqlite.exec(await readFile(new URL('../migrations/0012_procurement_workspace.sql', import.meta.url), 'utf8'));
    sqlite.exec(await readFile(new URL('../migrations/0013_procurement_events.sql', import.meta.url), 'utf8'));
    sqlite.exec(await readFile(new URL('../migrations/0016_procurement_generations.sql', import.meta.url), 'utf8'));
    db = new SqliteAdapter(sqlite);
    await seedReadGeneration(db, chains);
  });
  afterEach(() => sqlite.close());

  async function events() {
    const result = await db.prepare(`SELECT workspace_id, user_id, action, entity_id, occurred_at
      FROM procurement_events ORDER BY event_id`).all<{
        workspace_id: string; user_id: string; action: string; entity_id: string; occurred_at: string;
      }>();
    return result.results;
  }

  it('watches and unwatches a chain and builds the pursuit ledger', async () => {
    await watchChain(db, actor, 'pchain:w0107-275641', now);
    await watchChain(db, actor, 'pchain:w8486-270966-a', now);
    expect((await listWatchedChainIds(db, actor)).sort()).toEqual(['pchain:w0107-275641', 'pchain:w8486-270966-a']);
    const view = await readProcurementWatchHome(db, actor, { scope: 'pursuit', now });
    expect(view.defaultHome).toBe(true);
    expect(view.watchedCount).toBe(2);
    expect(view.items.length).toBeGreaterThan(0);
    expect(view.unreadCount).toBeGreaterThan(0);
    expect(await unwatchChain(db, actor, 'pchain:w8486-270966-a', now)).toBe(true);
    expect(await listWatchedChainIds(db, actor)).toEqual(['pchain:w0107-275641']);
  });

  it('resets the unread baseline with Reviewed', async () => {
    await watchChain(db, actor, 'pchain:w0107-275641', now);
    expect(await readReviewState(db, actor)).toBeNull();
    const before = await readProcurementWatchHome(db, actor, { scope: 'pursuit', now });
    expect(before.unreadCount).toBeGreaterThan(0);
    await markReviewed(db, actor, now);
    expect(await readReviewState(db, actor)).toBe('2026-12-05T00:00:00Z');
    const after = await readProcurementWatchHome(db, actor, { scope: 'pursuit', now });
    expect(after.reviewedAt).toBe('2026-12-05T00:00:00Z');
    expect(after.unreadCount).toBe(0);
    expect(after.items).toHaveLength(0);
  });

  it('records watch and unwatch events with the user, entity and second-resolution time', async () => {
    await watchChain(db, actor, 'pchain:w0107-275641', '2026-12-05T10:11:12.345Z');
    expect(await events()).toEqual([{
      workspace_id: 'ws-test', user_id: 'user-test', action: 'watch',
      entity_id: 'pchain:w0107-275641', occurred_at: '2026-12-05T10:11:12Z',
    }]);
    await watchChain(db, actor, 'pchain:w0107-275641', '2026-12-05T10:12:13.999Z');
    expect(await unwatchChain(db, actor, 'pchain:w0107-275641', '2026-12-05T10:13:14.500Z')).toBe(true);
    expect((await events()).map(event => [event.action, event.entity_id, event.occurred_at])).toEqual([
      ['watch', 'pchain:w0107-275641', '2026-12-05T10:11:12Z'],
      ['watch', 'pchain:w0107-275641', '2026-12-05T10:12:13Z'],
      ['unwatch', 'pchain:w0107-275641', '2026-12-05T10:13:14Z'],
    ]);
  });

  it('does not log an unwatch when nothing was watched', async () => {
    expect(await unwatchChain(db, actor, 'pchain:w0107-275641', now)).toBe(false);
    expect(await events()).toEqual([]);
  });

  it('derives the Reviewed baseline from the latest review event, not the legacy date row', async () => {
    expect(await readReviewState(db, actor)).toBeNull();
    await markReviewed(db, actor, '2026-12-05T10:11:12.345Z');
    expect(await readReviewState(db, actor)).toBe('2026-12-05T10:11:12Z');
    await markReviewed(db, actor, '2026-12-05T11:12:13.999Z');
    expect(await readReviewState(db, actor)).toBe('2026-12-05T11:12:13Z');
    expect((await events()).map(event => [event.action, event.entity_id, event.occurred_at])).toEqual([
      ['review', 'ws-test', '2026-12-05T10:11:12Z'],
      ['review', 'ws-test', '2026-12-05T11:12:13Z'],
    ]);
    const legacy = await db.prepare('SELECT COUNT(*) AS count FROM procurement_review_state').first<{ count: number }>();
    expect(Number(legacy?.count)).toBe(0);
  });

  it('returns only unread items for the in-app alert state, including after Reviewed', async () => {
    await watchChain(db, actor, 'pchain:w0107-275641', now);
    const alerts = await readProcurementWatchHome(db, actor, { scope: 'pursuit', now, unreadOnly: true });
    expect(alerts.items.every(item => item.unread)).toBe(true);
    expect(alerts.unreadCount).toBeGreaterThan(0);
    expect(unreadWatchItems(alerts)).toEqual(alerts.items);
    expect(watchEmptyState({
      scope: 'pursuit', itemCount: alerts.items.length, unreadCount: alerts.unreadCount,
      watchedCount: alerts.watchedCount, unreadOnly: true,
    })).toBe('has-items');
    await markReviewed(db, actor, now);
    const cleared = await readProcurementWatchHome(db, actor, { scope: 'pursuit', now, unreadOnly: true });
    expect(cleared.items).toHaveLength(0);
    expect(cleared.unreadCount).toBe(0);
    expect(unreadWatchItems(cleared)).toEqual([]);
    expect(watchEmptyState({
      scope: 'pursuit', itemCount: cleared.items.length, unreadCount: cleared.unreadCount,
      watchedCount: cleared.watchedCount, unreadOnly: true,
    })).toBe('no-unread');
  });

  it('cannot re-introduce a read row into the alerts surface', async () => {
    await watchChain(db, actor, 'pchain:w0107-275641', now);
    const full = await readProcurementWatchHome(db, actor, { scope: 'pursuit', now });
    expect(full.items.length).toBeGreaterThan(0);
    const withReadRow = {
      ...full,
      items: [...full.items, { ...full.items[0]!, chainId: full.items[0]!.chainId + ':read', unread: false }],
    };
    expect(withReadRow.items.some(item => !item.unread)).toBe(true);
    expect(unreadWatchItems(withReadRow).some(item => !item.unread)).toBe(false);
    expect(unreadWatchItems(withReadRow)).toHaveLength(full.items.length);
  });

  it('opens the same chain from the pursuit watch and the DND organization watch', async () => {
    const chainId = 'pchain:w8486-270966-a';
    // The retained fixture's changes predate today; pick a window that
    // contains this chain's 2026-11-18 change so both watches can list it.
    const windowNow = '2026-11-20T00:00:00Z';
    await watchChain(db, actor, chainId, now);
    const pursuit = await readProcurementWatchHome(db, actor, { scope: 'pursuit', now: windowNow });
    const organization = await readProcurementWatchHome(db, actor, { scope: 'organization', organizationId: 'org:dnd', now: windowNow });
    const fromPursuit = pursuit.items.find(item => item.chainId === chainId);
    const fromOrganization = organization.items.find(item => item.chainId === chainId);
    expect(fromPursuit).toBeDefined();
    expect(fromOrganization).toBeDefined();
    // One identity, one citation and one canonical record URL: the diff the
    // reader sees cannot depend on which watch opened the chain.
    expect(fromOrganization?.title).toEqual(fromPursuit?.title);
    expect(fromOrganization?.citation).toEqual(fromPursuit?.citation);
    expect(fromOrganization?.changedAt).toBe(fromPursuit?.changedAt);
    expect(fromOrganization?.action).toEqual(fromPursuit?.action);
    expect(fromOrganization?.url).toBe(fromPursuit?.url);
  });

  it('defaults organization watch to the last seven days', async () => {
    const view = await readProcurementWatchHome(db, actor, { scope: 'organization', organizationId: 'org:dnd', now });
    expect(view.scope).toBe('organization');
    expect(view.since).toBe('2026-11-28');
    expect(view.items.every(item => item.url.startsWith('/en/record/'))).toBe(true);
  });

  it('loads organization watch from organization chains, not the pursuit ledger', async () => {
    const windowNow = '2026-11-20T00:00:00Z';
    // Nothing is watched, so the pursuit ledger is empty...
    expect((await readProcurementWatchHome(db, actor, { scope: 'pursuit', now: windowNow })).items).toHaveLength(0);
    // ...while organization watch lists this week's DND chains from the org data.
    const organization = await readProcurementWatchHome(db, actor, { scope: 'organization', organizationId: 'org:dnd', now: windowNow });
    expect(organization.items.length).toBeGreaterThan(0);
    expect(organization.items.every(item => item.changedAt >= organization.since)).toBe(true);
    expect(organization.watchedCount).toBeGreaterThan(0);
    // A watched chain outside the seven-day window stays in pursuit, not organization.
    await watchChain(db, actor, 'pchain:w6570-25007', now);
    const orgAgain = await readProcurementWatchHome(db, actor, { scope: 'organization', organizationId: 'org:dnd', now: windowNow });
    expect(orgAgain.items.some(item => item.chainId === 'pchain:w6570-25007')).toBe(false);
    const pursuit = await readProcurementWatchHome(db, actor, { scope: 'pursuit', now: windowNow });
    expect(pursuit.items.some(item => item.chainId === 'pchain:w6570-25007')).toBe(true);
  });

  it('takes the organization display name from the data, never a hardcoded department', async () => {
    const view = await readProcurementWatchHome(db, actor, {
      scope: 'organization', organizationId: 'org:dnd', now: '2026-11-20T00:00:00Z',
    });
    expect(view.organizationLabel).toEqual({
      en: 'Department of National Defence', fr: 'Ministère de la Défense nationale',
    });
    expect(view.organizationLabel?.en).not.toBe('DND');
    // With no chain there is no name to show: neutral fallback, not an invented one.
    const empty = buildWatchView([], { scope: 'organization', organizationId: 'org:dnd', now });
    expect(empty.organizationLabel).toEqual({ en: 'Organization', fr: 'Organisation' });
  });

  it('distinguishes nothing watched from no changes and no unread alerts', () => {
    expect(watchEmptyState({ scope: 'pursuit', itemCount: 0, unreadCount: 0, watchedCount: 0 })).toBe('nothing-watched');
    expect(watchEmptyState({ scope: 'pursuit', itemCount: 0, unreadCount: 0, watchedCount: 3 })).toBe('no-changes');
    expect(watchEmptyState({ scope: 'pursuit', itemCount: 0, unreadCount: 0, watchedCount: 3, unreadOnly: true })).toBe('no-unread');
    expect(watchEmptyState({ scope: 'pursuit', itemCount: 0, unreadCount: 0, watchedCount: 0, unreadOnly: true })).toBe('nothing-watched');
    // The alert decision follows the unread count, not the number of rows.
    expect(watchEmptyState({ scope: 'pursuit', itemCount: 0, unreadCount: 2, watchedCount: 1, unreadOnly: true })).toBe('has-items');
    expect(watchEmptyState({ scope: 'organization', itemCount: 0, unreadCount: 0, watchedCount: 0 })).toBe('no-changes');
    expect(watchEmptyState({ scope: 'pursuit', itemCount: 2, unreadCount: 2, watchedCount: 1 })).toBe('has-items');
  });

  it('tells an unreachable store from an unmigrated one', () => {
    expect(procurementStoreStateFromError(new Error('D1_ERROR: no such table: procurement_watches: SQLITE_ERROR'))).toBe('not-migrated');
    expect(procurementStoreStateFromError(new Error('no such table: procurement_briefs'))).toBe('not-migrated');
    expect(procurementStoreStateFromError(new Error(procurementStoreMessages.notConnected))).toBe('not-connected');
    expect(procurementStoreStateFromError(new Error(procurementStoreMessages.notMigrated))).toBe('not-migrated');
    // The route boundary receives a thrown Response as an ErrorResponse-shaped value.
    expect(procurementStoreStateFromError({
      status: 503, statusText: '', data: procurementStoreMessages.notMigrated, internal: false,
    })).toBe('not-migrated');
    expect(procurementStoreStateFromError({
      status: 503, statusText: '', data: procurementStoreMessages.notConnected, internal: false,
    })).toBe('not-connected');
    expect(procurementStoreStateFromError(new Error('some other failure'))).toBeNull();
    expect(procurementStoreStateFromError(new Response('gone', { status: 503 }))).toBeNull();
  });

  it('keeps hidden brief selections in the submission with no duplicates', () => {
    const visible = [{ chainId: 'pchain:a' }, { chainId: 'pchain:b' }];
    expect(hiddenBriefChainIds(['pchain:a', 'pchain:c'], visible)).toEqual(['pchain:c']);
    expect(hiddenBriefChainIds(['pchain:a', 'pchain:b'], visible)).toEqual([]);
    expect(hiddenBriefChainIds(['pchain:c', 'pchain:c'], visible)).toEqual(['pchain:c']);
    const selected = ['pchain:a', 'pchain:b', 'pchain:c', 'pchain:d'];
    const submitted = normalizeBriefChainIds([
      ...visible.map(chain => chain.chainId),
      ...hiddenBriefChainIds(selected, visible),
      'pchain:a', '',
    ]);
    expect(submitted).toEqual(selected);
    expect(briefChainCountState(submitted.length)).toBe('ok');
    const ten = Array.from({ length: 10 }, (_, index) => 'pchain:' + index);
    expect(normalizeBriefChainIds([...ten, ...ten]).length).toBe(10);
    expect(briefChainCountState(normalizeBriefChainIds([...ten, ...ten]).length)).toBe('ok');
    expect(briefChainCountState(normalizeBriefChainIds(['pchain:a', 'pchain:b']).length)).toBe('too-few');
  });

  it('gives every procurement workspace route an error boundary and no hardcoded department', async () => {
    const routes = ['routes/workspace-procurement.tsx', 'routes/workspace-procurement-brief.tsx'];
    for (const route of routes) {
      const source = await readFile(new URL('../services/home/app/' + route, import.meta.url), 'utf8');
      expect(source).toContain('export function ErrorBoundary');
      expect(source).toContain('ProcurementRouteErrorBoundary');
    }
    // Alerts and organization are the same watch module, so they share its
    // boundary instead of carrying a copy each.
    const routeConfig = await readFile(new URL('../services/home/app/routes.ts', import.meta.url), 'utf8');
    for (const registered of ["route('procurement',", "route('procurement/alerts',", "route('procurement/organization',"]) {
      expect(routeConfig).toContain(registered + " 'routes/workspace-procurement.tsx'");
    }
    const ui = await readFile(new URL('../services/home/app/workspace-procurement.tsx', import.meta.url), 'utf8');
    expect(ui).not.toMatch(/DND/);
    expect(ui).not.toContain('This week for');
    // Never print the open sentinel window start as a date ("Jan 1, 1").
    expect(ui).toContain("view.since === '0000-01-01'");
    expect(ui).toContain('t.firstVisitTitle');
    expect(ui).toContain('t.firstVisitNote');
    expect(ui).toContain('t.firstVisitSince');
    const route = await readFile(new URL('../services/home/app/routes/workspace-procurement.tsx', import.meta.url), 'utf8');
    expect(route).toContain('export function meta');
    // The back link only appears for a real record target; other links keep returnTo.
    expect(ui).toContain('isProcurementRecordTarget(returnTo)');
    // The store normaliser lives in the one procurement env helper.
    const server = await readFile(new URL('../services/home/app/procurement-env.server.ts', import.meta.url), 'utf8');
    expect(server).toContain('procurementStoreMessages.notConnected');
    expect(server).toContain("state === 'not-migrated' ? procurementStoreMessages.notMigrated");
    // A store failure must never be cached.
    expect(server).toContain("'Cache-Control': 'private, no-store'");
  });

  it('creates a dated cited brief behind the workspace and reads it by unguessable id', async () => {
    const selected = ['pchain:w0107-275641', 'pchain:w8486-270966-a', 'pchain:ws5656592668'];
    const brief = await createCitedBrief(db, actor, {
      title: 'DND changes, week of 1 December', chainIds: selected, seat: 'bd-gr', name: 'Test GR',
    });
    // The artifact is dated by what was observed, never by the preparation clock.
    expect(brief.asOf).toBe('2026-11-29T08:29:06.355841+00:00');
    expect(brief.asOf).not.toBe(now);
    expect(brief.access).toBe('public');
    expect(brief.chains).toHaveLength(3);
    expect(brief.briefId).toMatch(/^[a-z0-9][a-z0-9-]{1,80}$/);
    expect(brief.briefId.length).toBeGreaterThan(20);
    expect(JSON.stringify(brief)).not.toContain('proactive-disclosure');
    expect(await readBrief(db, brief.briefId)).toEqual(brief);
    expect(await readBrief(db, 'missing')).toBeNull();
  });

  it('serves a dated cited brief at a public URL with no workspace session', async () => {
    const brief = await createCitedBrief(db, actor, {
      title: 'DND changes, week of 1 December',
      chainIds: ['pchain:w0107-275641', 'pchain:w8486-270966-a', 'pchain:ws5656592668'],
      seat: 'bd-gr', name: 'Test GR',
    });
    const context = { get: () => ({ PROCUREMENT_DB: db }) as never };
    const served = await loadProcurementBrief({ context, params: { lang: 'en', briefId: brief.briefId } });
    expect(served.brief.briefId).toBe(brief.briefId);
    expect(served.brief.access).toBe('public');
    expect(served.brief.url).toBe('/en/brief/' + brief.briefId);
    expect(served.lang).toBe('en');
    await expect(loadProcurementBrief({ context, params: { lang: 'en', briefId: 'missing' } }))
      .rejects.toMatchObject({ status: 404 });
    await expect(loadProcurementBrief({ context: { get: () => ({}) as never }, params: { lang: 'en', briefId: brief.briefId } }))
      .rejects.toMatchObject({ status: 503 });
  });
});
