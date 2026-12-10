import { readFile } from 'node:fs/promises';
import { createRequire } from 'node:module';
import type { DatabaseSync as SqliteDatabase, StatementSync } from 'node:sqlite';
import { beforeEach, afterEach, describe, expect, it } from 'vitest';
import { buildProcurementChains, toChainPage, type ChainInput, type OrganizationIdentity, type OrganizationResolver } from '../src/procurement/chain';
import { emitPublicChainPage, readPublicProcurementChain } from '../src/procurement/public';
import { toProcurementRecordView } from '../src/procurement/record-view';
import { readProcurementChainTool } from '../src/mcp/procurement';
import { writeChain, type ProcurementDatabase, type ProcurementSqlValue, type ProcurementStatement } from '../src/procurement/store';
import { loadProcurementRecord, procurementRecordResponse } from '../services/home/app/routes/procurement-record.server';
import { loadProcurementEntry } from '../services/home/app/routes/procurement-entry.server';
import type { ProcurementOrganizationChoice } from '../src/procurement/workspace';
import { normalizeForSearch } from '../src/text';

const { DatabaseSync } = createRequire(import.meta.url)('node:sqlite') as { DatabaseSync: typeof SqliteDatabase };
const MIGRATION = new URL('../migrations/0011_procurement.sql', import.meta.url);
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
const resolver = resolverFrom(fixture.organizations);
const chains = buildProcurementChains(fixture, { asOf: '2026-12-04T23:59:59Z', resolver });
const context = (db: ProcurementDatabase) => ({
  get: () => ({ PROCUREMENT_DB: db }) as never,
});

describe('public procurement route', () => {
  let sqlite: SqliteDatabase;
  let db: ProcurementDatabase;
  beforeEach(async () => {
    sqlite = new DatabaseSync(':memory:');
    sqlite.exec(await readFile(MIGRATION, 'utf8'));
    db = new SqliteAdapter(sqlite);
    for (const chain of chains) await writeChain(db, chain);
  });
  afterEach(() => sqlite.close());

  it('loads a public chain with no auth and keeps FIN-16 out', async () => {
    const chainId = 'pchain:s5463484';
    const data = await loadProcurementRecord({ context: context(db), params: { lang: 'en', chainId: encodeURIComponent(chainId) } });
    expect(data.page.chain.chainId).toBe(chainId);
    expect(data.page.access.record).toBe('public');
    expect(data.page.contractHistory.proactive).toHaveLength(0);
    expect(data.page.chain.contractHistory.proactive).toHaveLength(0);
    expect(JSON.stringify(data)).not.toContain('proactive-disclosure');
    expect(data.who.roles).toHaveLength(3);
  });

  it('serves a stale snapshot with the freshness line, source dates and partial source', async () => {
    const chainId = 'pchain:w0107-275641';
    const data = await loadProcurementRecord({ context: context(db), params: { lang: 'en', chainId: encodeURIComponent(chainId) } });
    const view = toProcurementRecordView(data);
    expect(view.title.length).toBeGreaterThan(0);
    expect(view.who).toHaveLength(3);
    // The retained fixture is the 2026-11-29 snapshot; served today it must
    // say stale from the shared 24h threshold, not a frozen stored state.
    expect(view.coverage.stateKey).toBe('stale');
    expect(view.coverage.sourceDates).not.toBe('');
    expect(view.coverage.partialFields.length).toBeGreaterThan(0);
    expect(view.coverage.partialFields[0]?.source).toContain('CanadaBuys');
    expect(view.coverage.partialFields[0]?.covered).toBeLessThan(view.coverage.partialFields[0]?.total ?? 0);
  });

  it('serves the route JSON with the same record and no FIN-16', async () => {
    const chainId = 'pchain:s5463484';
    const data = await loadProcurementRecord({ context: context(db), params: { lang: 'en', chainId: encodeURIComponent(chainId) } });
    const response = procurementRecordResponse(data, 'json') as Response;
    expect(response).toBeInstanceOf(Response);
    const body = await response.json() as { page: { chain: { chainId: string } }; who: { roles: unknown[] } };
    expect(body.page.chain.chainId).toBe(chainId);
    expect(body.who.roles).toHaveLength(3);
    expect(JSON.stringify(body)).not.toContain('proactive-disclosure');
  });

  it('serves the same record as JSON and as the MCP tool', async () => {
    const chainId = 'pchain:w0107-275641';
    const http = await loadProcurementRecord({ context: context(db), params: { lang: 'en', chainId: encodeURIComponent(chainId) } });
    const mcp = await readProcurementChainTool({ PROCUREMENT_DB: db } as never, { chainId, language: 'en' });
    expect(http.page.chain.chainId).toBe(mcp.page.chain.chainId);
    expect(http.who).toEqual(mcp.who);
    expect(http.awardHistory).toEqual(mcp.awardHistory);
    expect(http.coverage).toEqual(mcp.coverage);
    expect(http.page.citations).toEqual(mcp.page.citations);
  });

  it('localizes the French route title, roles, award note, coverage note and timeline title', async () => {
    const chainId = 'pchain:w0107-275641';
    const data = await loadProcurementRecord({ context: context(db), params: { lang: 'fr', chainId: encodeURIComponent(chainId) } });
    const view = toProcurementRecordView(data);
    const chain = chains.find(item => item.chainId === chainId)!;
    expect(view.title).toBe(chain.title.fr);
    expect(view.copy.whatChanged).toBe('Ce qui a changé');
    expect(view.who.find(role => role.role === 'contracting-authority')?.label).toBe('Autorité contractante');
    expect(view.who.find(role => role.role === 'contracting-authority')?.organizations[0]?.name).toBe('Ministère de la Défense nationale');
    expect(view.awardNote).toContain('L’historique du contrat');
    expect(view.coverage.observation).toContain('Observé');
    expect(view.timeline[0]?.title).toBe(chain.editions[0]?.titleFr);
  });

  it('renders a citation block and attaches citations to timeline and awards', async () => {
    const chainId = 'pchain:w8486-270966-a';
    const data = await loadProcurementRecord({ context: context(db), params: { lang: 'en', chainId: encodeURIComponent(chainId) } });
    const view = toProcurementRecordView(data);
    expect(view.citations.length).toBeGreaterThan(0);
    expect(view.citations.every(citation => citation.url.startsWith('https://'))).toBe(true);
    expect(view.timeline[0]?.citation).not.toBeNull();
    expect(view.awards[0]?.citation).not.toBeNull();
    expect(view.awards[0]?.amount).toContain('$');
  });

  it('shows the closing date, its citation and the unstated timezone', async () => {
    const chainId = 'pchain:w8486-270882a';
    const data = await loadProcurementRecord({ context: context(db), params: { lang: 'en', chainId: encodeURIComponent(chainId) } });
    const view = toProcurementRecordView(data);
    expect(view.action.deadline).toBe('2026-11-23 14:00:00');
    expect(view.action.deadlineLabel).toBe('Closing');
    expect(view.action.timeZoneNote).toContain('Time zone not stated');
    expect(view.action.citation).not.toBeNull();

    const french = toProcurementRecordView(await loadProcurementRecord({ context: context(db), params: { lang: 'fr', chainId: encodeURIComponent(chainId) } }));
    expect(french.action.deadlineLabel).toBe('Clôture');
    expect(french.action.timeZoneNote).toContain('fuseau horaire');
  });

  it('returns 404 for an unknown chain and 404 for an unknown language', async () => {
    await expect(loadProcurementRecord({ context: context(db), params: { lang: 'en', chainId: 'pchain:missing' } }))
      .rejects.toMatchObject({ status: 404 });
    await expect(loadProcurementRecord({ context: context(db), params: { lang: 'de', chainId: 'pchain:w0107-275641' } }))
      .rejects.toMatchObject({ status: 404 });
  });

  it('fails the public boundary if a FIN-16 citation is injected', () => {
    const chain = chains.find(item => item.chainId === 'pchain:s5463484');
    if (!chain) throw new Error('Missing FIN-16 chain');
    const page = toChainPage(chain);
    const proactive = chain.contractHistory.proactive[0];
    if (!proactive) throw new Error('Missing proactive row');
    const poisoned = { ...page, citations: [...page.citations, proactive.citation] };
    expect(() => emitPublicChainPage(poisoned)).toThrow(/FIN-16/);
  });

  it('keeps the private validation read separate', async () => {
    const privateChain = await readPublicProcurementChain(db, 'pchain:s5463484');
    expect(privateChain?.page.contractHistory.proactive).toHaveLength(0);
    const raw = await db.prepare('SELECT COUNT(*) AS count FROM procurement_chain_proactive WHERE chain_id=?')
      .bind('pchain:s5463484').first<{ count: number }>();
    expect(Number(raw?.count)).toBeGreaterThan(0);
  });
});

describe('public procurement front door', () => {
  let sqlite: SqliteDatabase;
  let db: ProcurementDatabase;
  beforeEach(async () => {
    sqlite = new DatabaseSync(':memory:');
    sqlite.exec(await readFile(MIGRATION, 'utf8'));
    db = new SqliteAdapter(sqlite);
    for (const chain of chains) await writeChain(db, chain);
  });
  afterEach(() => sqlite.close());

  const call = (search: string, deps?: Parameters<typeof loadProcurementEntry>[1]) => loadProcurementEntry({
    context: context(db),
    request: new Request('https://civicsignal.test/procurement' + search),
    url: new URL('https://civicsignal.test/procurement' + search),
  }, deps);

  it('serves the public record list for a bare request, in the active order', async () => {
    const data = await call('');
    expect(data.kind).toBe('list');
    expect(data.lang).toBe('en');
    expect(data.sort).toBe('active');
    expect(data.organization).toBeNull();
    expect(data.query).toBe('');
    expect(data.lookup).toEqual({ query: '', notFound: false });
    expect(data.total).toBe(chains.length);
    expect(data.items).toHaveLength(chains.length);
    expect(data.nextOffset).toBeNull();
  });

  it('keeps the solicitation lookup as a utility: redirect when found, report when not', async () => {
    const chain = chains.find(item => item.solicitationNumber);
    if (!chain?.solicitationNumber) throw new Error('Missing solicitation fixture');
    const found = await call('?solicitation=' + encodeURIComponent(chain.solicitationNumber)).catch((error: unknown) => error);
    expect(found).toBeInstanceOf(Response);
    expect((found as Response).status).toBe(302);
    expect((found as Response).headers.get('Location')).toBe('/en/record/' + encodeURIComponent(chain.chainId));

    const missing = await call('?solicitation=NOT-A-NUMBER');
    expect(missing.lookup).toEqual({ query: 'NOT-A-NUMBER', notFound: true });
    // The utility no longer replaces the front door: the list is still there.
    expect(missing.items).toHaveLength(chains.length);

    const french = await call('?lang=fr&solicitation=NOT-A-NUMBER');
    expect(french.lang).toBe('fr');
    expect(french.lookup.notFound).toBe(true);
  });

  it('filters by organization and honours the sort param', async () => {
    const pspc = await call('?organization=org%3Apspc&sort=closing');
    expect(pspc.organization).toBe('org:pspc');
    expect(pspc.sort).toBe('closing');
    expect(pspc.items.every(item => item.organizations.some(org => org.id === 'org:pspc'))).toBe(true);
    const dates = pspc.items.map(item => item.closingAt ?? '9999');
    expect([...dates].sort()).toEqual(dates);

    const fallback = await call('?sort=not-a-sort');
    expect(fallback.sort).toBe('active');
  });

  it('first paint: returns the record list before the deferred organization query settles', async () => {
    let release: (value: ProcurementOrganizationChoice[]) => void = () => {};
    const organizations = new Promise<ProcurementOrganizationChoice[]>(resolve => { release = resolve; });
    const data = await call('', { listOrganizations: () => organizations });
    // Critical data is already there ...
    expect(data.items).toHaveLength(chains.length);
    expect(data.total).toBe(chains.length);
    // ... and the secondary read is still a pending promise, not awaited.
    expect(data.deferred.organizations).toBe(organizations);
    let settled = false;
    void organizations.then(() => { settled = true; });
    await Promise.resolve();
    expect(settled).toBe(false);
    const choices: ProcurementOrganizationChoice[] = [{ id: 'org:pspc', nameEn: 'PSPC', nameFr: null, chainCount: 1 }];
    release(choices);
    await expect(data.deferred.organizations).resolves.toEqual(choices);
  });
});