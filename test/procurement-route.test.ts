import { readFile } from 'node:fs/promises';
import { createRequire } from 'node:module';
import type { DatabaseSync as SqliteDatabase, StatementSync } from 'node:sqlite';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { buildProcurementChains, toChainPage, type ChainInput, type OrganizationIdentity, type OrganizationResolver } from '../src/procurement/chain';
import {
  emitPublicChainPage, projectPublicChainPage, readPublicProcurementChain,
  sourceIdForCitation, sourceIdForContextualCitation,
} from '../src/procurement/public';
import { toProcurementRecordView } from '../src/procurement/record-view';
import { readProcurementChainTool } from '../src/mcp/procurement';
import {
  hasProcurementSessionCookie, loadProcurementRecord, procurementRecordCacheHeaders, procurementRecordResponse,
} from '../services/home/app/routes/procurement-record.server';
import { loadProcurementEntry } from '../services/home/app/routes/procurement-entry.server';
import type { ProcurementOrganizationChoice } from '../src/procurement/workspace';
import { normalizeForSearch } from '../src/text';
import { testD1 } from './helpers/d1';
import {
  PROCUREMENT_SCHEMA_SQL, readProcurementMaterialization, writeChain, writeProcurementMaterialization,
  type ProcurementDatabase, type ProcurementMaterializationPointer, type ProcurementSqlValue, type ProcurementStatement,
} from '../src/procurement/store';

const { readPage, readStorePage } = vi.hoisted(() => ({ readPage: vi.fn(), readStorePage: vi.fn() }));
vi.mock('../src/procurement/store', async importOriginal => {
  const actual = await importOriginal<typeof import('../src/procurement/store')>();
  readStorePage.mockImplementation(actual.readChainPage);
  return { ...actual, readChainPage: readPage };
});

const { DatabaseSync } = createRequire(import.meta.url)('node:sqlite') as { DatabaseSync: typeof SqliteDatabase };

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
  exec(sql: string) { this.db.exec(sql); }
}

const FIXTURE = new URL('./fixtures/procurement/dnd-chain-input.json', import.meta.url);

type Crosswalk = { id: string; nameEn: string; nameFr: string | null; names: string[] }[];
type Fixture = ChainInput & { label: string; organizations: Crosswalk };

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
const context = (database: unknown = {}) => ({
  get: () => ({ PROCUREMENT_DB: database }) as never,
});

describe('public procurement route', () => {
  beforeEach(() => {
    readPage.mockImplementation(async (_db: unknown, chainId: string) => {
      const chain = chains.find(item => item.chainId === chainId);
      return chain ? toChainPage(chain) : null;
    });
  });

  it('loads a public chain with no auth and keeps FIN-16 out', async () => {
    const chainId = 'pchain:s5463484';
    const data = await loadProcurementRecord({ context: context(), params: { lang: 'en', chainId: encodeURIComponent(chainId) } });
    expect(data.page.chain.chainId).toBe(chainId);
    expect(data.page.access.record).toBe('public');
    expect(data.page.contractHistory.proactive).toHaveLength(0);
    expect(data.page.chain.contractHistory.proactive).toHaveLength(0);
    expect(data.licensedItems?.length).toBe(data.page.citations.length);
    expect(data.licensedItems?.every(item => item.public && item.sourceId !== 'fin-16')).toBe(true);
    expect(data.traceability?.contract).toBe('civicsignal.procurement.traceability.v1');
    expect(data.traceability?.evidence).toHaveLength(data.page.citations.length);
    expect(data.traceability?.evidence.every(item => item.receipt.collection !== 'federal-proactive-contracts')).toBe(true);
    expect(JSON.stringify(data)).not.toContain('proactive-disclosure');
    expect(JSON.stringify(data)).not.toContain('open.canada.ca/data/dataset/d8f85d91');
    expect(data.who.roles).toHaveLength(3);
    const view = toProcurementRecordView(data);
    expect(view.evidence.every(item => item.sourceKey !== 'proactive-disclosure')).toBe(true);
    expect(JSON.stringify(view.evidence)).not.toContain('proactive-disclosure');
    expect(JSON.stringify(view.evidenceGaps)).not.toContain('proactive');
  });

  it('reads a migration-0016 generation through SQLite, the public boundary, route JSON and MCP', async () => {
    const fixtureDb = testD1();
    try {
      const chain = chains.find(item => item.chainId === 'pchain:w0107-275641');
      if (!chain) throw new Error('Missing fixture chain');
      const db = fixtureDb.db as unknown as ProcurementDatabase;
      const generationId = 'route-store-generation';
      await writeChain(db, chain, generationId);
      const pointer: ProcurementMaterializationPointer = {
        generation: 1, generationId, asOf: '2026-12-04T23:59:59Z', archiveSha256: 'a'.repeat(64),
        archiveObservedAt: '2026-12-04T23:59:59Z', chainCount: 1, tenderCount: chain.editions.length,
        awardCount: chain.awards.length, proactiveCount: chain.contractHistory.proactive.length,
        completedAt: '2026-12-04T23:59:59Z',
      };
      await writeProcurementMaterialization(db, pointer, null);
      expect(await readProcurementMaterialization(db)).toEqual(pointer);
      const storedPage = await readStorePage(db, chain.chainId);
      expect(storedPage?.chain.chainId).toBe(chain.chainId);

      readPage.mockImplementation((database: unknown, chainId: string) =>
        readStorePage(database as ProcurementDatabase, chainId));
      const http = await loadProcurementRecord({
        context: context(db), params: { lang: 'en', chainId: encodeURIComponent(chain.chainId) },
      });
      const mcp = await readProcurementChainTool({ PROCUREMENT_DB: db } as never, { chainId: chain.chainId, language: 'en' });
      expect(http.page.chain.chainId).toBe(chain.chainId);
      expect(http.licensedItems).toEqual(mcp.licensedItems);
      expect(http.traceability).toEqual(mcp.traceability);
      expect(http.traceability?.evidence.length).toBeGreaterThan(0);
      expect(http.licensedItems?.every(item => item.public && item.sourceId !== 'fin-16')).toBe(true);
      const response = procurementRecordResponse(http, 'json') as Response;
      expect(await response.json()).toMatchObject({ page: { chain: { chainId: chain.chainId } }, traceability: http.traceability });
    } finally {
      fixtureDb.close();
    }
  });

  it('serves a stale snapshot with the freshness line, source dates and partial source', async () => {
    const chainId = 'pchain:w0107-275641';
    const data = await loadProcurementRecord({ context: context(), params: { lang: 'en', chainId: encodeURIComponent(chainId) } });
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
    const data = await loadProcurementRecord({ context: context(), params: { lang: 'en', chainId: encodeURIComponent(chainId) } });
    const response = procurementRecordResponse(data, 'json') as Response;
    expect(response).toBeInstanceOf(Response);
    const body = await response.json() as {
      page: { chain: { chainId: string } };
      who: { roles: unknown[] };
      licensedItems: typeof data.licensedItems;
      traceability: typeof data.traceability;
    };
    expect(body.page.chain.chainId).toBe(chainId);
    expect(body.who.roles).toHaveLength(3);
    expect(body.licensedItems).toEqual(data.licensedItems);
    expect(body.traceability).toEqual(data.traceability);
    expect(JSON.stringify(body)).not.toContain('proactive-disclosure');
  });

  it('serves the same record as JSON and as the MCP tool', async () => {
    const chainId = 'pchain:w0107-275641';
    const http = await loadProcurementRecord({ context: context(), params: { lang: 'en', chainId: encodeURIComponent(chainId) } });
    const mcp = await readProcurementChainTool({ PROCUREMENT_DB: {} } as never, { chainId, language: 'en' });
    expect(http.page.chain.chainId).toBe(mcp.page.chain.chainId);
    expect(http.who).toEqual(mcp.who);
    expect(http.awardHistory).toEqual(mcp.awardHistory);
    expect(http.coverage).toEqual(mcp.coverage);
    expect(http.page.citations).toEqual(mcp.page.citations);
    expect(http.licensedItems).toEqual(mcp.licensedItems);
    expect(http.traceability).toEqual(mcp.traceability);
    expect(http.licensedItems?.every(item => item.public && item.sourceId !== 'fin-16')).toBe(true);
  });

  it('classifies only exact bilingual RFI/ACAN tender editions as FIN-14', () => {
    expect(sourceIdForCitation('canadabuys-tender')).toBeNull();
    const compatiblePage = toChainPage(chains.find(chain => chain.chainId === 'pchain:w0107-275641')!);
    expect(emitPublicChainPage(compatiblePage)).toBe(compatiblePage);

    const fin14Types = [
      ['Request for Information', 'Demande de renseignements'],
      ['Advance Contract Award Notice', 'Préavis d’attribution du contrat'],
    ];
    const recognized = chains.flatMap(chain => chain.editions
      .filter(edition => fin14Types.some(([en, fr]) => edition.noticeTypeEn === en && edition.noticeTypeFr === fr))
      .map(edition => ({ chain, edition })));
    expect(recognized.length).toBeGreaterThan(0);

    for (const { chain, edition } of recognized) {
      const emitted = projectPublicChainPage(toChainPage(chain));
      const citation = edition.citation;
      const licensed = emitted.licensedItems.find(item => item.recordId === citation.recordId && item.citationUrl === citation.url);
      expect(licensed?.sourceId).toBe('fin-14');

      const mismatchedPage = {
        ...emitted.page,
        chain: {
          ...emitted.page.chain,
          editions: emitted.page.chain.editions.map(item => item.citation.recordId === citation.recordId
            ? { ...item, noticeTypeFr: 'Type français différent' }
            : item),
        },
      };
      const mismatchedCitation = mismatchedPage.citations.find(item => item.recordId === citation.recordId)!;
      expect(sourceIdForContextualCitation(mismatchedCitation, mismatchedPage)).toBeNull();
      expect(() => projectPublicChainPage(mismatchedPage)).toThrow(/No public procurement policy/);

      for (const [noticeTypeEn, noticeTypeFr] of [['Unknown notice kind', 'Type français inconnu'], [null, null]] as const) {
        const ambiguousPage = {
          ...emitted.page,
          chain: {
            ...emitted.page.chain,
            editions: emitted.page.chain.editions.map(item => item.citation.recordId === citation.recordId
              ? { ...item, noticeTypeEn, noticeTypeFr }
              : item),
          },
        };
        const ambiguousCitation = ambiguousPage.citations.find(item => item.recordId === citation.recordId)!;
        expect(sourceIdForContextualCitation(ambiguousCitation, ambiguousPage)).toBeNull();
        expect(() => projectPublicChainPage(ambiguousPage)).toThrow(/No public procurement policy/);
      }
    }

    const ordinaryTender = chains.flatMap(chain => chain.editions
      .filter(edition => edition.noticeTypeEn !== 'Request for Information' && edition.noticeTypeEn !== 'Advance Contract Award Notice')
      .map(edition => ({ chain, edition })))[0];
    if (!ordinaryTender) throw new Error('Missing ordinary tender fixture');
    const ordinary = projectPublicChainPage(toChainPage(ordinaryTender.chain));
    const ordinaryCitation = ordinaryTender.edition.citation;
    expect(ordinary.licensedItems.find(item => item.recordId === ordinaryCitation.recordId && item.citationUrl === ordinaryCitation.url)?.sourceId)
      .toBe('fin-13');
    const awardChain = chains.find(chain => chain.awards.length > 0);
    if (!awardChain) throw new Error('Missing award fixture');
    const awardPage = toChainPage(awardChain);
    const awardCitation = awardPage.citations.find(citation => citation.source === 'canadabuys-award');
    if (!awardCitation) throw new Error('Missing award citation');
    const awardEmission = projectPublicChainPage(awardPage);
    const awardIndex = awardPage.citations.indexOf(awardCitation);
    expect(awardEmission.licensedItems[awardIndex]?.sourceId).toBe('fin-15');

    // Contract-history records are not materialized in this public fixture.
    // This classifier-only synthetic uses the exact receipt URL/hash retained
    // in the local replay evidence; it does not invent a source row or locator.
    const historyUrl = 'https://canadabuys.canada.ca/opendata/pub/contractHistoryComplete-contratsOctroyesComplet.csv';
    const historySha256 = '094160dd171309908bbd67e91d20cebe29c6e474bf47db20fb4a327eedd3eef4';
    const historyReceipt = {
      collection: 'canadabuys-procurement-links', sourceUrl: historyUrl, sha256: historySha256,
      bytes: 65455437, observedAt: '2026-11-29T08:29:06.355841Z', cadence: 'unknown' as const,
    };
    const historyPage = {
      ...awardPage,
      chain: { ...awardPage.chain, coverage: { ...awardPage.chain.coverage, sources: [...awardPage.chain.coverage.sources, historyReceipt] } },
    };
    const historyCitation = {
      ...awardCitation,
      source: 'canadabuys-contract-history' as const,
      recordId: 'synthetic-contract-history-row',
      url: historyUrl,
      receipt: { sourceUrl: historyUrl, sha256: historySha256, observedAt: historyReceipt.observedAt },
    };
    expect(sourceIdForContextualCitation(historyCitation, historyPage)).toBe('fin-15');
  });

  it('localizes the French route title, roles, award note, coverage note and timeline title', async () => {
    const chainId = 'pchain:w0107-275641';
    const data = await loadProcurementRecord({ context: context(), params: { lang: 'fr', chainId: encodeURIComponent(chainId) } });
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
    const data = await loadProcurementRecord({ context: context(), params: { lang: 'en', chainId: encodeURIComponent(chainId) } });
    const view = toProcurementRecordView(data);
    expect(view.citations.length).toBeGreaterThan(0);
    expect(view.citations.every(citation => citation.url.startsWith('https://'))).toBe(true);
    expect(view.citations.every(citation => (citation.attribution ?? '').includes('CanadaBuys')
      && (citation.licence ?? '').includes('Open Government Licence')
      && /^\d{4}-\d{2}-\d{2}$/.test(citation.retrievalDate ?? '')
      && citation.receiptUrl?.startsWith('https://')
      && citation.receiptHash?.length === 64
      && citation.evidenceGap?.includes('locator'))).toBe(true);
    expect(view.timeline[0]?.citation).not.toBeNull();
    expect(view.awards[0]?.citation).not.toBeNull();
    expect(view.awards[0]?.amount).toContain('$');
  });

  it('projects traceability fact links into the public read view', async () => {
    const data = await loadProcurementRecord({
      context: context(), params: { lang: 'en', chainId: encodeURIComponent('pchain:w8486-270966-a') },
    });
    const traceability = data.traceability;
    if (!traceability) throw new Error('Missing additive traceability projection');
    const view = toProcurementRecordView(data);
    const viewFactIds = new Set(view.citations.flatMap(citation => citation.factIds ?? []));
    const readViewFactIds = new Set([
      ...viewFactIds,
      ...view.factGaps.map(fact => fact.factId),
    ]);
    expect(readViewFactIds).toEqual(new Set(traceability.facts.map(fact => fact.factId)));
    for (const fact of traceability.facts) {
      if (fact.evidenceIds.length === 0) expect(fact.gaps).toContain('citation-not-retained');
      else expect(fact.gaps).toContain('source-field-and-row-locator-not-retained');
      for (const evidenceId of fact.evidenceIds) {
        const evidence = traceability.evidence.find(item => item.evidenceId === evidenceId);
        expect(evidence).toBeDefined();
        expect(evidence?.factIds).toContain(fact.factId);
      }
    }
  });

  it('projects attribution, licence, receipt and explicit fact gaps to the record view', async () => {
    const data = await loadProcurementRecord({
      context: context(), params: { lang: 'en', chainId: encodeURIComponent('pchain:w8486-270966-a') },
    });
    const view = toProcurementRecordView(data);
    const citation = view.citations[0];
    if (!citation) throw new Error('Missing public citation');
    expect(citation.attribution).toContain('CanadaBuys');
    expect(citation.licence).toContain('Open Government Licence');
    expect(citation.retrievalDate).toMatch(/^\d{4}-\d{2}-\d{2}$/);
    expect(citation.receiptUrl).toMatch(/^https:\/\//);
    expect(citation.receiptHash).toMatch(/^[a-f0-9]{64}$/);
    expect(citation.evidenceGap).toContain('locator');
    const contractHistoryGap = view.factGaps.find(fact => fact.kind === 'contract-history-state')
      ?.gaps.find(gap => gap.code === 'contract-history-rows-not-provided');
    expect(contractHistoryGap?.note).toBe('No contract-history rows were provided to this public view; this does not establish that none exist.');

    const french = toProcurementRecordView(await loadProcurementRecord({
      context: context(), params: { lang: 'fr', chainId: encodeURIComponent('pchain:w8486-270966-a') },
    }));
    expect(french.factGaps.find(fact => fact.kind === 'contract-history-state')?.gaps
      .find(gap => gap.code === 'contract-history-rows-not-provided')?.note)
      .toBe('Aucune ligne d’historique des contrats n’a été fournie à cette vue publique; cela ne signifie pas qu’il n’en existe aucune.');
  });

  it('projects matching evidence drawer data from the public route without changing JSON/MCP parity', async () => {
    const chainId = 'pchain:w8486-270966-a';
    const data = await loadProcurementRecord({
      context: context(), params: { lang: 'en', chainId: encodeURIComponent(chainId) },
    });
    const view = toProcurementRecordView(data);
    const traceability = data.traceability;
    if (!traceability) throw new Error('Missing traceability projection');
    expect(view.evidence.length).toBe(traceability.evidence.length);
    for (const item of view.evidence) {
      const source = traceability.evidence.find(candidate => candidate.evidenceId === item.evidenceId);
      expect(source).toBeDefined();
      expect(item.recordId).toBe(source?.sourceRecordId);
      expect(item.receiptUrl).toBe(source?.receipt.sourceUrl);
      expect(item.receiptHash).toBe(source?.receipt.sha256);
      expect(item.retrievedIso).toBe(source?.receipt.observedAt);
      expect(item.fieldPath).toBeNull();
      expect(item.locator).toBeNull();
      expect(item.gaps.map(gap => gap.code)).toContain('source-field-and-row-locator-not-retained');
    }
    const mcp = await readProcurementChainTool({ PROCUREMENT_DB: {} } as never, { chainId, language: 'en' });
    expect(mcp.traceability).toEqual(data.traceability);
    const json = procurementRecordResponse(data, 'json') as Response;
    const body = await json.json() as Record<string, unknown>;
    expect(body).not.toHaveProperty('evidence');
    expect(body).not.toHaveProperty('evidenceGaps');
    expect(body.traceability).toEqual(data.traceability);
    expect(JSON.stringify(view.evidence)).not.toMatch(/proactive-disclosure|federal-proactive-contracts|d8f85d91|contact|email|phone/i);

    const french = toProcurementRecordView(await loadProcurementRecord({
      context: context(), params: { lang: 'fr', chainId: encodeURIComponent(chainId) },
    }));
    expect(french.evidence.length).toBe(view.evidence.length);
    expect(french.evidence[0]?.gaps[0]?.note).toContain('Le champ source');
    expect(french.evidenceGaps.find(gap => gap.code === 'source-field-and-row-locator-not-retained')?.note)
      .toContain('Le champ source');
  });

  it('shows the closing date, its citation and the unstated timezone', async () => {
    const chainId = 'pchain:w8486-270882a';
    const data = await loadProcurementRecord({ context: context(), params: { lang: 'en', chainId: encodeURIComponent(chainId) } });
    const view = toProcurementRecordView(data);
    expect(view.action.deadline).toBe('2026-11-23 14:00:00');
    expect(view.action.deadlineLabel).toBe('Closing');
    expect(view.action.timeZoneNote).toContain('Time zone not stated');
    expect(view.action.citation).not.toBeNull();

    const french = toProcurementRecordView(await loadProcurementRecord({ context: context(), params: { lang: 'fr', chainId: encodeURIComponent(chainId) } }));
    expect(french.action.deadlineLabel).toBe('Clôture');
    expect(french.action.timeZoneNote).toContain('fuseau horaire');
  });

  it('returns 404 for an unknown chain and 404 for an unknown language', async () => {
    await expect(loadProcurementRecord({ context: context(), params: { lang: 'en', chainId: 'pchain:missing' } }))
      .rejects.toMatchObject({ status: 404 });
    await expect(loadProcurementRecord({ context: context(), params: { lang: 'de', chainId: 'pchain:w0107-275641' } }))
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

    const receiptPoisoned = {
      ...page,
      chain: {
        ...page.chain,
        coverage: {
          ...page.chain.coverage,
          sources: [...page.chain.coverage.sources, fixture.receipts.find(receipt => receipt.collection === 'federal-proactive-contracts')!],
          fields: [...page.chain.coverage.fields, {
            field: 'proactive-disclosure' as const, covered: 1, total: 1,
            note: { en: 'private', fr: 'privé' },
          }],
        },
      },
    };
    expect(() => emitPublicChainPage(receiptPoisoned)).toThrow(/FIN-16 receipt or coverage/);
  });

  it('detects only a CivicSignal session cookie before reading the session', () => {
    const request = (cookie?: string) => new Request('https://civicsignal.test/en/record/x', {
      headers: cookie ? { cookie } : undefined,
    });
    expect(hasProcurementSessionCookie(request('civicsignal.session_token=abc'))).toBe(true);
    expect(hasProcurementSessionCookie(request('a=1; __Secure-civicsignal.session_token=abc'))).toBe(true);
    expect(hasProcurementSessionCookie(request('__Secure-civicsignal.session_token.0=abc'))).toBe(true);
    expect(hasProcurementSessionCookie(request('other_session=abc'))).toBe(false);
    expect(hasProcurementSessionCookie(request())).toBe(false);
    expect(hasProcurementSessionCookie(undefined)).toBe(false);
  });

  it('keeps JSON public and anonymous while private HTML carries no-store and Vary: Cookie', async () => {
    const chainId = 'pchain:w0107-275641';
    const data = await loadProcurementRecord({ context: context(), params: { lang: 'en', chainId: encodeURIComponent(chainId) } });
    const anonymous = procurementRecordCacheHeaders(data);
    expect(anonymous.get('Cache-Control')).toBe('public, max-age=60');
    expect(anonymous.get('Vary')).toBe('Cookie');
    const privateHeaders = procurementRecordCacheHeaders({ ...data, privateCache: true });
    expect(privateHeaders.get('Cache-Control')).toBe('private, no-store');
    expect(privateHeaders.get('Vary')).toBe('Cookie');
    const jsonHeaders = procurementRecordCacheHeaders({ ...data, privateCache: true }, 'json');
    expect(jsonHeaders.get('Cache-Control')).toBe('public, max-age=60');
    expect(jsonHeaders.get('Vary')).toBeNull();

    const withViewer = {
      ...data,
      viewer: { watched: true, workspaceId: 'ws-private', workspaceName: 'Private workspace' },
      privateCache: true,
    };
    const response = procurementRecordResponse(withViewer, 'json') as Response;
    expect(response.headers.get('Cache-Control')).toBe('public, max-age=60');
    const body = await response.json() as Record<string, unknown>;
    expect(body).not.toHaveProperty('viewer');
    expect(body).not.toHaveProperty('privateCache');
    expect(JSON.stringify(body)).not.toContain('ws-private');
    expect(procurementRecordResponse(data, null)).toBe(data);
  });

  it('keeps the safe catalogue return context on the record back link', async () => {
    const chainId = 'pchain:w0107-275641';
    const from = '/workspaces/ws1/procurement?lang=fr';
    const request = new Request('https://civicsignal.test/en/record/' + encodeURIComponent(chainId)
      + '?from=' + encodeURIComponent(from));
    const data = await loadProcurementRecord({
      context: context(), request, params: { lang: 'en', chainId: encodeURIComponent(chainId) },
    });
    expect(data.from).toBe(from);
    expect(data.privateCache).toBeUndefined();
    const view = toProcurementRecordView(data);
    const back = new URL(view.backHref, 'https://civicsignal.test');
    expect(back.pathname).toBe('/procurement');
    expect(back.searchParams.get('from')).toBe(from);
    expect(back.searchParams.has('intent')).toBe(false);
    expect(back.searchParams.has('returnTo')).toBe(false);
  });

  it('keeps the private validation read separate', async () => {
    const privateChain = await readPublicProcurementChain({} as never, 'pchain:s5463484');
    expect(privateChain?.page.contractHistory.proactive).toHaveLength(0);
    expect(chains.find(item => item.chainId === 'pchain:s5463484')?.contractHistory.proactive.length).toBeGreaterThan(0);
  });
});

describe('public procurement front door', () => {
  let sqlite: SqliteDatabase;
  let db: ProcurementDatabase;
  beforeEach(async () => {
    sqlite = new DatabaseSync(':memory:');
    sqlite.exec(PROCUREMENT_SCHEMA_SQL);
    db = new SqliteAdapter(sqlite);
    const generationId = 'front-door-generation';
    for (const chain of chains) await writeChain(db, chain, generationId);
    const pointer: ProcurementMaterializationPointer = {
      generation: 1, generationId, asOf: '2026-12-04T23:59:59Z', archiveSha256: 'a'.repeat(64),
      archiveObservedAt: '2026-12-04T23:59:59Z', chainCount: chains.length,
      tenderCount: chains.reduce((count, chain) => count + chain.editions.length, 0),
      awardCount: chains.reduce((count, chain) => count + chain.awards.length, 0),
      proactiveCount: chains.reduce((count, chain) => count + chain.contractHistory.proactive.length, 0),
      completedAt: '2026-12-04T23:59:59Z',
    };
    await writeProcurementMaterialization(db, pointer, null);
    readPage.mockImplementation((database: unknown, chainId: string) =>
      readStorePage(database as ProcurementDatabase, chainId));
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
