import { readFile } from 'node:fs/promises';
import { createRequire } from 'node:module';
import type { DatabaseSync as SqliteDatabase, StatementSync } from 'node:sqlite';
import { beforeEach, afterEach, describe, expect, it } from 'vitest';
import { buildProcurementChains, type ChainInput, type OrganizationIdentity, type OrganizationResolver } from '../src/procurement/chain';
import { createCitedBrief, listWatchedChainIds, markReviewed, readBrief, readProcurementWatchHome, readReviewState, unwatchChain, watchChain } from '../src/procurement/workspace';
import { writeChain, type ProcurementDatabase, type ProcurementSqlValue, type ProcurementStatement } from '../src/procurement/store';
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

describe('procurement workspace state', () => {
  let sqlite: SqliteDatabase;
  let db: ProcurementDatabase;
  beforeEach(async () => {
    sqlite = new DatabaseSync(':memory:');
    sqlite.exec(await readFile(new URL('../migrations/0011_procurement.sql', import.meta.url), 'utf8'));
    sqlite.exec(await readFile(new URL('../migrations/0012_procurement_workspace.sql', import.meta.url), 'utf8'));
    sqlite.exec(await readFile(new URL('../migrations/0013_procurement_events.sql', import.meta.url), 'utf8'));
    db = new SqliteAdapter(sqlite);
    for (const chain of chains) await writeChain(db, chain);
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

  it('returns only unread items for the in-app alert state', async () => {
    await watchChain(db, actor, 'pchain:w0107-275641', now);
    const alerts = await readProcurementWatchHome(db, actor, { scope: 'pursuit', now, unreadOnly: true });
    expect(alerts.items.every(item => item.unread)).toBe(true);
    expect(alerts.unreadCount).toBeGreaterThan(0);
    await markReviewed(db, actor, now);
    const cleared = await readProcurementWatchHome(db, actor, { scope: 'pursuit', now, unreadOnly: true });
    expect(cleared.items).toHaveLength(0);
    expect(cleared.unreadCount).toBe(0);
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