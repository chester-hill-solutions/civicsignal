import { readFile } from 'node:fs/promises';
import { createRequire } from 'node:module';
import type { DatabaseSync as SqliteDatabase, StatementSync } from 'node:sqlite';
import { afterEach, beforeEach, describe, expect, it } from 'vitest';
import { briefCoverageView } from '../src/procurement/brief-view';
import { procurementLabels } from '../src/procurement/labels';
import {
  buildCitedBrief, buildProcurementChains, chainIdFor,
  type AwardNoticeInput, type ChainInput, type OrganizationIdentity, type OrganizationResolver,
  type TenderNoticeInput,
} from '../src/procurement/chain';
import {
  listChains, readChain, readChainPage, writeChain, writeProcurementMaterialization,
  type ProcurementDatabase, type ProcurementMaterializationPointer, type ProcurementSqlValue, type ProcurementStatement,
} from '../src/procurement/store';
import {
  listProcurementOrganizations, readProcurementWatchHome, watchChain,
  type ProcurementWorkspaceActor,
} from '../src/procurement/workspace';
import { normalizeForSearch } from '../src/text';

/**
 * Multi-organization isolation.
 *
 * One mixed store holds PSPC and DND chains. Every scoped surface (organization
 * watch, cited brief, public list, record citations, pursuit watch, organization
 * options) must stay inside the organization it was asked for. The public record
 * page stays public by design; isolation is about scoping and aggregation.
 */

const { DatabaseSync } = createRequire(import.meta.url)('node:sqlite') as { DatabaseSync: typeof SqliteDatabase };
const FIXTURE = new URL('./fixtures/procurement/mixed-org-input.json', import.meta.url);
const AS_OF = '2026-11-29T09:00:00Z';
const NOW = '2026-11-29T09:00:00Z';

const PSPC = { id: 'org:pspc', en: 'Department of Public Works and Government Services', fr: 'Ministère des Travaux publics et des Services gouvernementaux' };
const DND = { id: 'org:dnd', en: 'Department of National Defence', fr: 'Ministère de la Défense nationale' };
const PSPC_TENDER = 'https://canadabuys.canada.ca/opendata/pub/fixture-PSPC-TenderNotice-AvisAppelOffres.csv';
const DND_TENDER = 'https://canadabuys.canada.ca/opendata/pub/fixture-DND-TenderNotice-AvisAppelOffres.csv';

type Crosswalk = { id: string; nameEn: string; nameFr: string | null; names: string[] }[];
type MixedFixture = ChainInput & { label: string; organizations: Crosswalk };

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

// Same SQLite adapter the sibling procurement tests use (node:sqlite behind
// the ProcurementDatabase interface), so every read runs the real SQL.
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

const fixture = JSON.parse(await readFile(FIXTURE, 'utf8')) as MixedFixture;
const chains = buildProcurementChains(fixture, { asOf: AS_OF, resolver: resolverFrom(fixture.organizations) });
const FIXTURE_GENERATION = 'isolation-fixture-generation';

function chainIdsForOrganization(organizationId: string): string[] {
  return chains.filter(chain => chain.organizations.some(org => org.id === organizationId))
    .map(chain => chain.chainId);
}

const pspcChainIds = chainIdsForOrganization(PSPC.id);
const dndChainIds = chainIdsForOrganization(DND.id);

function fixtureRowsForChain(chainId: string) {
  return {
    tenders: fixture.tenderNotices.filter(row => chainIdFor(row.solicitationNumber, row.referenceNumber) === chainId),
    awards: fixture.awardNotices.filter(row => chainIdFor(row.solicitationNumber, row.referenceNumber) === chainId),
  };
}

/** The record ids this chain's own fixture rows contribute to its citations. */
function sourceRecordIds(chainId: string): Set<string> {
  const rows: Array<TenderNoticeInput | AwardNoticeInput> = [
    ...fixtureRowsForChain(chainId).tenders,
    ...fixtureRowsForChain(chainId).awards,
  ];
  return new Set(rows.map(row => row.referenceNumber + '~' + row.amendmentNumber));
}

function titlesForChains(chainIds: string[]): string[] {
  return chainIds.flatMap(chainId => {
    const rows = fixtureRowsForChain(chainId);
    return [
      ...rows.tenders.flatMap(row => [row.titleEn, row.titleFr]),
      ...rows.awards.flatMap(row => [row.titleEn, row.titleFr]),
    ];
  }).filter((title): title is string => Boolean(title));
}

const dndRecordIds = dndChainIds.flatMap(chainId => [...sourceRecordIds(chainId)]);
const dndTitles = titlesForChains(dndChainIds);
const pspcTitles = titlesForChains(pspcChainIds);
const actor: ProcurementWorkspaceActor = { workspaceId: 'ws-isolation', userId: 'user-isolation' };

describe('procurement multi-organization isolation', () => {
  let sqlite: SqliteDatabase;
  let db: ProcurementDatabase;
  beforeEach(async () => {
    sqlite = new DatabaseSync(':memory:');
    sqlite.exec(await readFile(new URL('../migrations/0011_procurement.sql', import.meta.url), 'utf8'));
    sqlite.exec(await readFile(new URL('../migrations/0012_procurement_workspace.sql', import.meta.url), 'utf8'));
    sqlite.exec(await readFile(new URL('../migrations/0013_procurement_events.sql', import.meta.url), 'utf8'));
    sqlite.exec(await readFile(new URL('../migrations/0016_procurement_generations.sql', import.meta.url), 'utf8'));
    db = new SqliteAdapter(sqlite);
    for (const chain of chains) await writeChain(db, chain, FIXTURE_GENERATION);
    const pointer: ProcurementMaterializationPointer = {
      generation: 1, generationId: FIXTURE_GENERATION, asOf: AS_OF, archiveSha256: 'a'.repeat(64),
      archiveObservedAt: AS_OF, chainCount: chains.length,
      tenderCount: chains.reduce((count, chain) => count + chain.editions.length, 0),
      awardCount: chains.reduce((count, chain) => count + chain.awards.length, 0),
      proactiveCount: chains.reduce((count, chain) => count + chain.contractHistory.proactive.length, 0),
      completedAt: AS_OF,
    };
    await writeProcurementMaterialization(db, pointer, null);
  });
  afterEach(() => sqlite.close());

  it('organization watch isolates PSPC: no DND chain or DND identity in a PSPC view', async () => {
    expect(pspcChainIds.length).toBeGreaterThanOrEqual(2);
    expect(dndChainIds.length).toBeGreaterThanOrEqual(2);
    const view = await readProcurementWatchHome(db, actor, { scope: 'organization', organizationId: PSPC.id, now: NOW });
    expect(view.organizationId).toBe(PSPC.id);
    expect(view.organizationLabel).toEqual({ en: PSPC.en, fr: PSPC.fr });
    expect(view.organizationLabel?.en).not.toBe(DND.en);
    expect(view.organizationLabel?.fr).not.toBe(DND.fr);
    expect(view.items.length).toBeGreaterThan(0);
    expect(view.watchedCount).toBe(pspcChainIds.length);
    for (const item of view.items) {
      expect(pspcChainIds).toContain(item.chainId);
      expect(dndChainIds).not.toContain(item.chainId);
      const chain = await readChain(db, item.chainId);
      if (!chain) throw new Error('Missing item chain ' + item.chainId);
      expect(chain.organizations.some(org => org.id === PSPC.id)).toBe(true);
      expect(chain.organizations.some(org => org.id === DND.id)).toBe(false);
    }
    expect(JSON.stringify(view)).not.toContain(DND.en);
    expect(JSON.stringify(view)).not.toContain(DND.fr);
    for (const title of dndTitles) expect(JSON.stringify(view)).not.toContain(title);
  });

  it('organization watch isolates DND symmetrically: no PSPC chain or PSPC identity', async () => {
    const view = await readProcurementWatchHome(db, actor, { scope: 'organization', organizationId: DND.id, now: NOW });
    expect(view.organizationId).toBe(DND.id);
    expect(view.organizationLabel).toEqual({ en: DND.en, fr: DND.fr });
    expect(view.items.length).toBeGreaterThan(0);
    expect(view.watchedCount).toBe(dndChainIds.length);
    for (const item of view.items) {
      expect(dndChainIds).toContain(item.chainId);
      expect(pspcChainIds).not.toContain(item.chainId);
      const chain = await readChain(db, item.chainId);
      if (!chain) throw new Error('Missing item chain ' + item.chainId);
      expect(chain.organizations.some(org => org.id === DND.id)).toBe(true);
      expect(chain.organizations.some(org => org.id === PSPC.id)).toBe(false);
    }
    expect(JSON.stringify(view)).not.toContain(PSPC.en);
    expect(JSON.stringify(view)).not.toContain(PSPC.fr);
    for (const title of pspcTitles) expect(JSON.stringify(view)).not.toContain(title);
  });

  it('cited brief over PSPC chains cites only those chains and their own records', () => {
    const brief = buildCitedBrief(chains, {
      briefId: 'pspc-isolation-brief',
      title: 'PSPC isolation brief',
      chainIds: pspcChainIds,
      preparedBy: { seat: 'bd-gr', name: 'Isolation test' },
    }, NOW);
    expect(brief.chains.map(entry => entry.chainId)).toEqual(pspcChainIds);
    for (const entry of brief.chains) {
      expect(pspcChainIds).toContain(entry.chainId);
      expect(dndChainIds).not.toContain(entry.chainId);
      const allowed = sourceRecordIds(entry.chainId);
      expect(entry.citations.length).toBeGreaterThan(0);
      for (const citation of entry.citations) expect(allowed.has(citation.recordId)).toBe(true);
    }
    const serialized = JSON.stringify(brief);
    for (const recordId of dndRecordIds) expect(serialized).not.toContain(recordId);
    for (const title of dndTitles) expect(serialized).not.toContain(title);
    for (const entry of brief.chains) {
      for (const citation of entry.citations) expect(citation.receipt.sourceUrl).not.toBe(DND_TENDER);
    }
  });

  it('public list filters to one organization and paginates without crossing into the other', async () => {
    const pspc = await listChains(db, { organizationId: PSPC.id, limit: 100 });
    expect(pspc.total).toBe(pspcChainIds.length);
    expect(pspc.items.map(item => item.chainId).sort()).toEqual([...pspcChainIds].sort());
    for (const item of pspc.items) {
      expect(item.organizations.some(org => org.id === PSPC.id)).toBe(true);
      expect(dndChainIds).not.toContain(item.chainId);
    }
    const paged: string[] = [];
    let offset = 0;
    for (;;) {
      const page = await listChains(db, { organizationId: PSPC.id, limit: 1, offset });
      expect(page.total).toBe(pspcChainIds.length);
      paged.push(...page.items.map(item => item.chainId));
      if (page.nextOffset == null) break;
      offset = page.nextOffset;
    }
    expect(paged.sort()).toEqual([...pspcChainIds].sort());
    // The unfiltered list really does contain both organizations.
    const all = await listChains(db, { limit: 100 });
    expect(all.total).toBe(chains.length);
    expect(all.items.some(item => item.organizations.some(org => org.id === PSPC.id))).toBe(true);
    expect(all.items.some(item => item.organizations.some(org => org.id === DND.id))).toBe(true);
  });

  it('citation ownership: a PSPC record page cites only records its own chain contributed', async () => {
    for (const chainId of pspcChainIds) {
      const page = await readChainPage(db, chainId);
      if (!page) throw new Error('Missing page for ' + chainId);
      expect(page.chain.organizations.some(org => org.id === PSPC.id)).toBe(true);
      expect(page.chain.organizations.some(org => org.id === DND.id)).toBe(false);
      const allowed = sourceRecordIds(chainId);
      expect(page.citations.length).toBeGreaterThan(0);
      for (const citation of page.citations) expect(allowed.has(citation.recordId)).toBe(true);
      const serialized = JSON.stringify(page);
      for (const recordId of dndRecordIds) expect(serialized).not.toContain(recordId);
      for (const title of dndTitles) expect(serialized).not.toContain(title);
    }
  });

  it('coverage names the chain’s own used sources and labels the materialization-wide set as materialization-wide', async () => {
    const cases = [
      { chainId: pspcChainIds[0], own: PSPC_TENDER, other: DND_TENDER },
      { chainId: dndChainIds[0], own: DND_TENDER, other: PSPC_TENDER },
    ];
    for (const item of cases) {
      if (!item.chainId) throw new Error('Missing fixture chain');
      const chain = await readChain(db, item.chainId);
      if (!chain) throw new Error('Missing stored chain ' + item.chainId);
      const usedUrls = (chain.coverage.usedSources ?? []).map(source => source.sourceUrl);
      expect(usedUrls.length).toBeGreaterThan(0);
      expect(usedUrls).toContain(item.own);
      expect(usedUrls).not.toContain(item.other);
      const materializationUrls = chain.coverage.sources.map(source => source.sourceUrl);
      // The materialization set is wider and is labelled as such, so the two
      // lists cannot be mistaken for each other.
      expect(materializationUrls).toContain(item.other);
      expect(chain.coverage.sourcesProvenance?.scope).toBe('materialization');
      expect(chain.coverage.sourcesProvenance?.label.en).toMatch(/materialization-wide/i);
      expect(chain.coverage.sourcesProvenance?.label.fr).toMatch(/matérialisation/i);
      expect(usedUrls.length).toBeLessThan(materializationUrls.length);
    }

    // The public brief counts the chains' used receipts, not the materialization set.
    const brief = buildCitedBrief(chains, {
      briefId: 'pspc-source-isolation',
      title: 'PSPC source isolation',
      chainIds: pspcChainIds,
      preparedBy: { seat: 'bd-gr', name: 'Isolation test' },
    }, NOW);
    const urlsOf = (ids: string[], pick: (chain: (typeof chains)[number]) => string[]) => new Set(ids.flatMap(id => {
      const chain = chains.find(candidate => candidate.chainId === id);
      return chain ? pick(chain) : [];
    }));
    const usedUnion = urlsOf(pspcChainIds, chain => (chain.coverage.usedSources ?? []).map(source => source.sourceUrl));
    const materializationUnion = urlsOf(pspcChainIds, chain => chain.coverage.sources.map(source => source.sourceUrl));
    expect(brief.sources.length).toBe(usedUnion.size);
    expect(materializationUnion.size).toBeGreaterThan(usedUnion.size);
    const firstBriefChain = brief.chains[0];
    if (!firstBriefChain) throw new Error('Missing brief chain');
    const briefCoverage = briefCoverageView(firstBriefChain.coverage, 'en', NOW);
    expect(briefCoverage.sourceCount).toBe(procurementLabels.en.sourceCount(usedUnion.size));
    expect(briefCoverage.sourceCount).not.toBe(procurementLabels.en.sourceCount(materializationUnion.size));
  });

  it('workspace watch: each pursuit home shows only the chain its own workspace watched', async () => {
    const wsA: ProcurementWorkspaceActor = { workspaceId: 'ws-a', userId: 'user-a' };
    const wsB: ProcurementWorkspaceActor = { workspaceId: 'ws-b', userId: 'user-b' };
    const pspcWatched = pspcChainIds[0];
    const dndWatched = dndChainIds[0];
    if (!pspcWatched || !dndWatched) throw new Error('Missing fixture chain');
    await watchChain(db, wsA, pspcWatched, NOW);
    await watchChain(db, wsB, dndWatched, NOW);
    const homeA = await readProcurementWatchHome(db, wsA, { scope: 'pursuit', now: NOW });
    expect(homeA.items.map(item => item.chainId)).toEqual([pspcWatched]);
    expect(homeA.watchedCount).toBe(1);
    expect(JSON.stringify(homeA)).not.toContain(dndWatched);
    const homeB = await readProcurementWatchHome(db, wsB, { scope: 'pursuit', now: NOW });
    expect(homeB.items.map(item => item.chainId)).toEqual([dndWatched]);
    expect(homeB.watchedCount).toBe(1);
    expect(JSON.stringify(homeB)).not.toContain(pspcWatched);
    const stranger = await readProcurementWatchHome(db, { workspaceId: 'ws-c', userId: 'user-c' }, { scope: 'pursuit', now: NOW });
    expect(stranger.items).toEqual([]);
    expect(stranger.watchedCount).toBe(0);
  });

  it('organization options are data-derived: both organizations, exact counts, no chain payloads', async () => {
    const choices = await listProcurementOrganizations(db);
    expect(choices.map(choice => choice.id)).toEqual([PSPC.id, DND.id]);
    expect(choices.map(choice => choice.chainCount)).toEqual([pspcChainIds.length, dndChainIds.length]);
    expect(choices.find(choice => choice.id === PSPC.id)).toMatchObject({ nameEn: PSPC.en, nameFr: PSPC.fr });
    expect(choices.find(choice => choice.id === DND.id)).toMatchObject({ nameEn: DND.en, nameFr: DND.fr });
    for (const choice of choices) expect(Object.keys(choice).sort()).toEqual(['chainCount', 'id', 'nameEn', 'nameFr']);
    const serialized = JSON.stringify(choices);
    for (const chain of chains) {
      expect(serialized).not.toContain(chain.title.en);
      if (chain.title.fr) expect(serialized).not.toContain(chain.title.fr);
    }
    expect(serialized).not.toContain('citation');
  });
});