import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { execFileSync } from 'node:child_process';
import { createHash } from 'node:crypto';
import { once } from 'node:events';
import { createServer } from 'node:http';
import { cpSync, mkdtempSync, readFileSync, rmSync, writeFileSync } from 'node:fs';
import { createRequire } from 'node:module';
import { tmpdir } from 'node:os';
import { join, resolve } from 'node:path';
import type { DatabaseSync as SqliteDatabase } from 'node:sqlite';
import { CommitteeCallDetailResponseSchema, CommitteeCallsResponseSchema, CommitteeCorpusPageSchema, CommitteeCorpusSearchResponseSchema, CommitteeCorpusCoverageSchema } from '../src/corpora/committee-corpus';
import { ConsultationCoverageSchema, ConsultationLookupResponseSchema, ConsultationSearchResponseSchema,
  filterMetadataChangedFields,
  type ConsultationCoverage, type ConsultationFacts, type ConsultationLookupResponse, type ConsultationSearchResponse,
} from '../src/corpora/consultations';
import { FundingCatalogueCoverage, FundingSearchResponse, FundingLookupResponse,
  type FundingMetadataEdition, type FundingSource,
} from '../src/corpora/funding';
import { localD1 } from '../scripts/lib/local-d1';
import { materializeConsultations } from '../src/corpora/consultations-materialize';
import { checkCommittees, checkConsultations, checkRecommendations } from '../services/daily-checks/acceptance';
import { verifyCombined, type CombinedEnv } from '../services/daily-checks/combined';
import { ApiKeyUsageDO, DurableObjectUsageLedger } from '@chester-hill-solutions/api-billing/durable-object';
import worker from '../src/index';
import rawQuestions from '../src/eval/data/v1-questions.json';
import { validateV1Dataset } from '../src/eval/v1';
import { collectObservations, requestRetrieval, type HttpTarget, type TargetProvenance } from '../src/eval/v1-target';
import { observedCalibration } from '../src/eval/v1-observed';
import { VECTOR_FLOOR } from '../src/corpora/adapters';
import { retrievalPolicyVersion } from '../src/corpora/retrieval-observation';
import { ENCODER_CONTRACT } from '../src/encoder';
import type { Capabilities } from '../src/routes/capabilities';
import type { Env } from '../src/types';
import { testD1 } from './helpers/d1';
import { acquiredParliamentInventory, acquiredWrittenCoverage, archivedSenateVote } from './helpers/parliament-archives';
import { ErrorEnvelopeSchema } from '../src/http';
import { HYDAT_ENDPOINTS } from '../src/routes/hydat-contract';
import { prepareWorkspaceKey } from '../src/key-operations';
import { workspaceStatuteLookup } from '../services/home/app/workspace-statute.server';
import { COMPACT_CORPUS_SCHEMA, COMPACT_STATUTE_COLUMNS, INSERT_COMPACT_STATUTE_SQL, applyCompactRestorePage, compactPageDigest } from '../src/corpora/compact-restore';
import { prepareProvisionText, rowFingerprintWithText, textReferenceBindings, UPSERT_TEXT_REFERENCE_SQL, writeImmutableProvisionText } from '../src/corpora/text-store';
import { memoryTextBucket } from './helpers/text-bucket';
import { hansardSpeechId, hansardPolicy, type HansardChamber, type HansardLanguage } from '../src/corpora/hansard';
import { HANSARD_OPENAPI_PATH, HANSARD_PATHS, HansardLookupResponseSchema, HansardSearchResponseSchema } from '../src/routes/hansard-contract';
import { hansardOpenApi } from '../src/routes/hansard-openapi';
import { GAZETTE_OPENAPI_PATH, GazetteExtraLookupResponseSchema, GazetteExtraSearchResponseSchema,
  GazetteLookupResponseSchema, GazetteSearchResponseSchema, GazetteSupplementLookupResponseSchema,
  GazetteSupplementSearchResponseSchema, GazetteCorrectionResponseSchema } from '../src/routes/gazette-contract';
import { WrittenQuestionLookupResponseSchema, WrittenQuestionSearchResponseSchema,
  WrittenQuestionCoverageResponseSchema, WrittenQuestionChunksResponseSchema } from '../src/routes/written-questions-contract';
import { gazetteOpenApi } from '../src/routes/gazette-openapi';
import { publicationPipelineOutput } from '../src/mcp/publication-pipelines';
import pipelineInventory from '../src/routes/pipeline-inventory.json';
import { BillBriefSchema } from '../src/corpora/bill-trace';
import { replayBillTrace } from '../scripts/lib/bill-trace-store';
import { BILL_BRIEF_PATH, BILL_OPENAPI_PATH } from '../src/routes/bill-trace';
import { billTraceOpenApi } from '../src/routes/bill-trace-openapi';
import { COMMITTEE_STUDY_BRIEF_PATH } from '../src/routes/committee-study';
import { SourceFeedResponseSchema } from '../src/routes/source-feed-contract';
import { normalizeForSearch } from '../src/text';
import { readHansardWeekFiles } from '../scripts/lib/hansard-week';
import {
  acquiredConsultations, archivedConsultationCoverage, archivedConsultationMetadata, archivedConsultationSearch,
  archivedNoticeEditions, baselineConsultations,
  isBaselineConsultationObservation, type ConsultationObservation, type ConsultationReceipt,
} from './helpers/consultations-archive';
import {
  archivedCommitteeCoverage, archivedCommitteeEvidenceMatches, archivedCommitteeRecord, committeeAcquisitionPath, committeeCallExpected,
  committeeCallRelated, committeeCallRows, committeeCallTime,
  committeeCutoff, committeeSession, frozenCalls, originalCommitteeCutoff, type CommitteeCallsReceipt,
} from './helpers/acquired-committee';
import { acquiredFunding, archivedFundingSearch, baselineFundingRevisions } from './helpers/acquired-funding';

const closed: (() => void)[] = [];
type RequestOptions = { method?: string; body?: string; headers?: Record<string, string> };
interface UsageStorage {
  get(name: string): Promise<unknown>;
  put(name: string | Record<string, unknown>, value?: unknown): Promise<void>;
  list(options: { start?: string; end?: string; prefix?: string; limit?: number }): Promise<Map<string, unknown>>;
  delete(names: string | string[]): Promise<void>;
  transaction<T>(work: (transaction: UsageStorage) => Promise<T>): Promise<T>;
}
const generationProviders=['anthropic','openai','google','opencode-zen'] as const;
const generationEndpoints={anthropic:'https://api.anthropic.com/v1/messages',openai:'https://api.openai.com/v1/chat/completions',google:'https://generativelanguage.googleapis.com/v1beta/models/gemini-2.5-flash:generateContent','opencode-zen':'https://opencode.ai/inference/anthropic/v1/messages'};
function providerText(provider:typeof generationProviders[number],text:string){
  return provider==='openai'?{choices:[{message:{content:text}}]}:provider==='google'?{candidates:[{content:{parts:[{text}]}}]}:{content:[{type:'text',text}]};
}
beforeEach(() => vi.restoreAllMocks());
afterEach(() => { for (const close of closed.splice(0)) close(); vi.restoreAllMocks(); });

async function setup(limit = 5, workspace = 'customer_kept') {
  const fixture = testD1();
  closed.push(fixture.close);
  fixture.sqlite.prepare('INSERT INTO workspace(id) VALUES(?)').run(workspace);
  fixture.sqlite.prepare(`INSERT INTO civic_workspace_billing(workspace_id,plan,fuse_limit,fuse_soft_warn,enabled)
    VALUES(?,'free',?,0,1)`).run(workspace, limit);
  const key = prepareWorkspaceKey(workspace, 'Endpoint test');
  fixture.sqlite.exec(key.sql);
  const counts = new Map<string, unknown>();
  let currentTransaction = Promise.resolve();
  const storage: UsageStorage = { async get(name: string) { return counts.get(name); },
    async put(name: string | Record<string, unknown>, value?: unknown) {
      if (typeof name === 'string') counts.set(name, value);
      else for (const [key, item] of Object.entries(name)) counts.set(key, item);
    },
    async list({ start, end, prefix, limit }) {
      const keys = [...counts.keys()].sort().filter((key) =>
        (start === undefined || key >= start) && (end === undefined || key < end) &&
        (prefix === undefined || key.startsWith(prefix)));
      return new Map(keys.slice(0, limit ?? keys.length).map((key) => [key, counts.get(key)]));
    },
    async delete(names) { for (const name of Array.isArray(names) ? names : [names]) counts.delete(name); },
    async transaction<T>(work: (transaction: UsageStorage) => Promise<T>): Promise<T> {
      const current = currentTransaction;
      let release!: () => void;
      currentTransaction = new Promise<void>((resolve) => { release = resolve; });
      await current;
      const previous = new Map(counts);
      try { return await work(storage); }
      catch (error) { counts.clear(); for (const entry of previous) counts.set(...entry); throw error; }
      finally { release(); }
    } };
  // Exercise the actual shared Durable Object and its HTTP client. Cloudflare
  // supplies lifecycle and input gates; the fixture supplies persistent storage.
  const object = new ApiKeyUsageDO({ storage } as unknown as ConstructorParameters<typeof ApiKeyUsageDO>[0]);
  const names: string[] = [];
  const transport = { unavailable: false, loseNextPost: false, partitionAfterCommit: false };
  const namespace = {
    idFromName(name: string) { names.push(name); return name; },
    get() { return { async fetch(input: string, init?: RequestOptions) {
      if (transport.unavailable) throw new Error('fixture ledger unavailable');
      const response = await object.fetch(new Request(input, init));
      if (init?.method === 'POST' && transport.loseNextPost) {
        transport.loseNextPost = false;
        if (transport.partitionAfterCommit) transport.unavailable = true;
        throw new Error('fixture acknowledgement lost after commit');
      }
      return response;
    } }; },
  };
  const env: Env = { CIVIC_DB: fixture.db, API_KEY_USAGE: namespace as unknown as DurableObjectNamespace };
  const tasks: Promise<unknown>[] = [];
  const ctx = { waitUntil(task: Promise<unknown>) { tasks.push(task); }, passThroughOnException() {}, props: {} } as ExecutionContext;
  const send = async (path: string, init: RequestOptions = {}, authenticated = true) => {
    const headers = new Headers(init.headers);
    if (authenticated) headers.set('Authorization', `Bearer ${key.rawKey}`);
    const response = await worker.fetch(new Request('https://example.test' + path, { ...init, headers }), env, ctx);
    await Promise.all(tasks.splice(0));
    return response;
  };
  const count = async () => (await new DurableObjectUsageLedger(env.API_KEY_USAGE!).peekMonthly(workspace, limit)).count;
  const rpc = (method: string, params?: unknown) => send('/mcp', { method: 'POST', headers: {
    'Content-Type': 'application/json', Accept: 'application/json, text/event-stream',
  }, body: JSON.stringify({ jsonrpc: '2.0', id: 1, method, params }) });
  fixture.sqlite.exec(`INSERT INTO corpus_state(corpus_id,commit_sha,commit_date,as_of,row_count,last_run_at)
    VALUES('statutes-canada','test-revision','2026-10-22','2026-10-22',1,'2026-10-22T00:00:00Z')`);
  fixture.sqlite.exec(`INSERT INTO statute_sections(id,corpus_id,act,citation,section,status,text,source_url,jurisdiction,in_force,language)
    VALUES('acts-en-one','statutes-canada','Test Act','T-1','1','in-force','A verified test provision.',
      'https://example.test/act/1','CA',1,'en')`);
  return { ...fixture, env, key, names, send, rpc, count, transport };
}

async function manifest(fixture: Awaited<ReturnType<typeof setup>>): Promise<Capabilities> {
  const response = await fixture.send('/.well-known/civicsignal.json', {}, false);
  expect(response.status).toBe(200);
  return response.json();
}

it('checks the workspace of an exact statute request before consuming its retrieval unit', async () => {
  const fixture = await setup();
  const exact = '/api/statutes?act=Test+Act&section=1&language=en';
  const mismatch = await fixture.send(`${exact}&workspace=another-workspace`);
  expect(mismatch.status).toBe(403);
  expect(await mismatch.json()).toMatchObject({ code: 'WORKSPACE_MISMATCH' });
  expect(fixture.names).toEqual([]);
  expect((await fixture.send(`${exact}&workspace=customer_kept&workspace=another-workspace`)).status).toBe(400);
  expect((await fixture.send('/api/statutes?topic=policy&workspace=customer_kept')).status).toBe(400);
  expect(fixture.names).toEqual([]);

  const accepted = await fixture.send(`${exact}&workspace=customer_kept`);
  expect(accepted.status).toBe(200);
  expect(await accepted.json()).toMatchObject({ items: [{ id: 'acts-en-one' }] });
  expect(await fixture.count()).toBe(1);
  expect([...new Set(fixture.names)]).toEqual(['customer:customer_kept']);
});

function exactChangesQuery(sourceId = 'acts-fr-481', workspace = 'customer_kept') {
  return '/api/changes?' + new URLSearchParams({ workspace, sourceId, language: 'fr', limit: '20',
    recordedSince: '2026-10-01T00:00:00.000Z', recordedUntil: '2026-10-28T00:00:00.000Z' });
}

it('limits exact statute change checks to the key workspace and the existing retrieval counter', async () => {
  const fixture = await setup(2);
  const insert = fixture.sqlite.prepare(`INSERT INTO corpus_changes (corpus_id, change, row_id, instrument,
    citation, section, occurred_at, recorded_at, summary) VALUES ('statutes-canada', 'changed', ?, 'Loi', 'C-1',
    '1', '2026-09-29', '2026-10-22T00:00:00Z', 'full text')`);
  insert.run('acts-en-481');
  insert.run('acts-fr-481');
  // Same title and section, but an ordinal fallback may be recycled on reparse.
  insert.run('acts-fr-c-1-1-6');
  const path = exactChangesQuery();
  expect((await fixture.send(path, {}, false)).status).toBe(401);
  const mismatch = await fixture.send(exactChangesQuery('acts-fr-481', 'another-workspace'));
  expect(mismatch.status).toBe(403);
  expect(await mismatch.json()).toMatchObject({ code: 'WORKSPACE_MISMATCH' });
  expect((await fixture.send(path + '&workspace=another-workspace')).status).toBe(400);
  expect((await fixture.send(exactChangesQuery('acts-en-481'))).status).toBe(400);
  const fallback = await fixture.send(exactChangesQuery('acts-fr-c-1-1-6'));
  expect(fallback.status).toBe(400);
  expect(await fallback.json()).toMatchObject({ code: 'INVALID_ARGUMENT' });
  expect(fixture.names).toEqual([]);

  const response = await fixture.send(path);
  expect(response.status).toBe(200);
  const result = await response.json();
  expect(result).toMatchObject({
    count: 1, items: [{ rowId: 'acts-fr-481', occurredAt: '2026-09-29', recordedAt: '2026-10-22T00:00:00Z' }],
    scope: { sourceId: 'acts-fr-481', language: 'fr' },
    recordedWindow: { since: '2026-10-01T00:00:00.000Z', until: '2026-10-28T00:00:00.000Z' },
    coverage: { status: 'observed-only', revision: 'test-revision', asOf: '2026-10-22', lastRunAt: '2026-10-22T00:00:00Z' },
    retrieval: [],
  });
  expect(JSON.stringify(result)).not.toContain('full text');
  expect(await fixture.count()).toBe(1);

  const empty = await fixture.send(exactChangesQuery('acts-fr-482'));
  expect(empty.status).toBe(200);
  expect(await empty.json()).toMatchObject({ items: [], count: 0, coverage: { status: 'observed-only' } });
  expect(await fixture.count()).toBe(2);
  expect((await fixture.send(path)).status).toBe(429);
  expect(await fixture.count()).toBe(2);
});

it('fails closed without charging when an exact change feed publication opens or crosses generations', async () => {
  const fixture = await setup();
  fixture.sqlite.exec("INSERT INTO corpus_publication_guard(corpus_id, generation, target_commit, target_date) VALUES ('statutes-canada', 1, 'next', '2026-10-29')");
  const response = await fixture.send(exactChangesQuery());
  expect(response.status).toBe(503);
  expect(await response.json()).toMatchObject({ code: 'RETRIEVAL_UNAVAILABLE' });
  expect(await fixture.count()).toBe(0);

  fixture.sqlite.exec("UPDATE corpus_publication_guard SET target_commit = NULL, target_date = NULL WHERE corpus_id = 'statutes-canada'");
  const prepare = fixture.db.prepare.bind(fixture.db);
  const changed = vi.spyOn(fixture.db, 'prepare').mockImplementation(sql => {
    if (sql.includes('FROM corpus_changes INDEXED BY')) {
      fixture.sqlite.exec("UPDATE corpus_publication_guard SET generation = 2 WHERE corpus_id = 'statutes-canada'");
    }
    return prepare(sql);
  });
  const crossed = await fixture.send(exactChangesQuery());
  expect(crossed.status).toBe(503);
  expect(await crossed.json()).toMatchObject({ code: 'RETRIEVAL_UNAVAILABLE' });
  expect(await fixture.count()).toBe(0);
  changed.mockRestore();

  const general = await fixture.send('/api/changes?limit=1');
  expect(general.status).toBe(200);
  const result = await general.json();
  expect(result).toMatchObject({ count: 0, window: { since: null, until: null } });
  for (const property of ['scope', 'recordedWindow', 'coverage']) expect(result).not.toHaveProperty(property);
  expect(await fixture.count()).toBe(1);
});

it('routes a French policy-file lookup through the same workspace counter and exact corpus response', async () => {
  const fixture = await setup();
  fixture.sqlite.prepare(`INSERT INTO statute_sections(id,corpus_id,act,citation,section,status,text,source_url,jurisdiction,in_force,language)
    VALUES(?, 'statutes-canada', ?, 'C-6', '8', 'in-force', ?, ?, 'CA', 1, 'fr')`)
    .run('acts-fr-health', 'Loi canadienne sur la santé', 'Disposition en français.', 'https://laws-lois.justice.gc.ca/fr/lois/C-6/section-8.html');
  const api = { async fetch(input: RequestInfo | URL, init?: RequestInit) {
    const request = new Request(input, init);
    const url = new URL(request.url);
    return fixture.send(url.pathname + url.search, { headers: Object.fromEntries(request.headers) }, false);
  } };
  const lookup = await workspaceStatuteLookup({ CIVICSIGNAL_API: api, WORKSPACE_STATUTE_LOOKUP_ID: 'customer_kept',
    WORKSPACE_STATUTE_LOOKUP_KEY: fixture.key.rawKey }, 'customer_kept');
  expect(lookup).toBeDefined();
  expect(await lookup?.({ act: 'Loi canadienne sur la santé', section: '8', language: 'fr' })).toMatchObject({
    state: 'found', provision: { section: '8', language: 'fr', citation: 'C-6',
      sourceUrl: 'https://laws-lois.justice.gc.ca/fr/lois/C-6/section-8.html', inForce: true },
  });
  expect(await fixture.count()).toBe(1);
  expect(await lookup?.({ act: 'Loi canadienne sur la santé', section: '99', language: 'fr' })).toEqual({ state: 'empty' });
  expect(await fixture.count()).toBe(2);
  expect([...new Set(fixture.names)]).toEqual(['customer:customer_kept']);
});

async function publishedEditions(fixture: Awaited<ReturnType<typeof setup>>, id: string) {
  const source = (await manifest(fixture)).sources.find(item => item.id === id);
  expect(source?.status, id).toBe('available');
  return source?.editions ?? [];
}

function seedHansard(fixture: Awaited<ReturnType<typeof setup>>, chamber: HansardChamber, language: HansardLanguage,
  date = '2026-04-23') {
  const sittingId = chamber === 'house' ? '45-1-109' : '45-1-67';
  const intervention = (date === '2026-04-23' ? '8' : '9') + '-1';
  const id = hansardSpeechId(language, sittingId, intervention, chamber);
  const sourceUrl = chamber === 'house' ? `https://www.ourcommons.ca/${language}/debates#Int-${intervention}`
    : `https://sencanada.ca/${language}/debates#${intervention.split('-')[0]}`;
  const excerpt = language === 'fr' ? 'Le réseau ferroviaire est à l’étude.' : 'The railway network is under review.';
  fixture.sqlite.prepare(`INSERT INTO hansard_speeches
    (id, corpus_id, speaker, sitting_date, excerpt, source_url, search_text) VALUES (?, ?, ?, ?, ?, ?, ?)`)
    .run(id, hansardPolicy(chamber).id, 'Synthetic speaker', date, excerpt, sourceUrl, normalizeForSearch(excerpt));
  return { id, sourceUrl, excerpt };
}

describe('Polytechnics Canada funding recommendations against the acquired catalogues', () => {
  const fundingPath = process.env.CIVICSIGNAL_FUNDING_SQLITE;
  const committeePath = process.env.CIVICSIGNAL_COMMITTEES_D1;

  function verifyFrozenFundingTerms(source: FundingSource, edition: FundingMetadataEdition | null, revision: string) {
    if (revision !== baselineFundingRevisions[source]) return;
    if (!edition) throw new Error('The frozen source is missing its policy-example edition.');
    expect(edition.id.startsWith(source + '-')).toBe(true);
    expect(edition.url).toMatch(/^https:\/\//);
    expect(edition).not.toHaveProperty('sections');
    expect(edition).not.toHaveProperty('description');
    if (source === 'esdc') expect(edition.status).toBe('closed');
  }

  function verifyFundingSearchPage(page: ReturnType<typeof FundingSearchResponse.parse>,
    expected: ReturnType<typeof archivedFundingSearch>, limit: number) {
    const expectedById = new Map(expected.map(row => [row.id, row]));
    expect(page.items).toHaveLength(Math.min(expected.length, limit));
    expect(page.nextOffset).toBe(expected.length > limit ? limit : null);
    expect(new Set(page.items.map(hit => hit.id)).size).toBe(page.items.length);
    for (const { id, title, url, status, availability } of page.items) {
      expect(expectedById.get(id)).toMatchObject({ title, url, status, availability });
    }
  }

  it.skipIf(!fundingPath || !committeePath).each([
    { language: 'en', brief: '559b791939da59abd8bd6d51', asks: ['100M/year applied AI', 'apprentice waitlists'],
      grant: 'Applied Research and Development', infrastructure: 'infrastructure expansion' },
    { language: 'fr', brief: '29cd8309b3885e7f4b96e874', asks: ['100 millions artificielle appliquée', 'attente apprentis capacité'],
      grant: 'recherche et développement appliquée', infrastructure: 'expansion des infrastructures' },
  ] as const)('follows both recommendations to the brief and related published terms in $language', async (example) => {
    const fixture = await setup(20);
    const { DatabaseSync } = createRequire(import.meta.url)('node:sqlite') as { DatabaseSync: typeof SqliteDatabase };
    fixture.env.AUTH_DB = fixture.db;
    if (!fundingPath || !committeePath) throw new Error('Funding and committee snapshots are required.');
    const open = (path: string) => {
      const db = new DatabaseSync(path, { readOnly: true });
      closed.push(() => db.close());
      return localD1(db);
    };
    fixture.env.FUNDING_DB = open(fundingPath);
    const committeeArchive = new DatabaseSync(committeeAcquisitionPath, { readOnly: true });
    closed.push(() => committeeArchive.close());
    fixture.env.COMMITTEE_DB = open(committeePath);
    fixture.env.FUNDING_PREVIEW = fixture.env.COMMITTEE_CORPUS_PREVIEW = 'on';
    const read = async (path: string, parameters: Record<string, string>) => {
      const response = await fixture.send(path + '?' + new URLSearchParams({ language: example.language, ...parameters }));
      expect(response.status, path).toBe(200);
      return response.json();
    };
    async function inventory(source: FundingSource) {
      const response = await fixture.send('/api/funding-programs/coverage?source=' + source);
      expect(response.status).toBe(200);
      const coverage = FundingCatalogueCoverage.parse(await response.json());
      const { archive, observedAt, revision } = acquiredFunding(fundingPath ?? '', source);
      expect(coverage).toMatchObject({ source, observedAt, revision, records: archive.records.length, indexes: archive.indexes });
      expect(coverage.gaps).toHaveLength(archive.gaps.length);
      expect(coverage.gaps).toEqual(expect.arrayContaining(archive.gaps));
      for (const language of ['en', 'fr'] as const) {
        const editions = archive.records.filter(row => row.language === language);
        const searchable = editions.filter(row => row.availability === 'published').length;
        expect(coverage.recordsPerLanguage[language]).toEqual({ total: editions.length, searchable,
          metadataOnly: editions.length - searchable });
      }
      return { archive, revision };
    }
    const capabilities = await manifest(fixture);
    const guide = await (await fixture.send('/llms.txt', {}, false)).text();
    const home = await (await fixture.send('/', {}, false)).text();
    const recipe = capabilities.researchQuestions.find(q => q.language === example.language);
    if (!recipe) throw new Error('Missing apprenticeship question.');
    expect(recipe).toMatchObject({ id: 'apprenticeship', status: 'available', missingSources: [] });
    for (const [id, field] of [['esdc', 'observedAt'], ['committees', 'coverageThrough']] as const) {
      const src = capabilities.sources.find(source => source.id === id);
      const date = src?.editions.find(row => row.language === example.language)?.[field];
      expect(date).toMatch(/^\d{4}-\d{2}-\d{2}/);
      expect(guide).toContain(date);
      expect(home).toContain(`href="${src?.openapi}"`);
    }
    expect(await fixture.count()).toBe(0);
    const funding = { nserc: await inventory('nserc'), esdc: await inventory('esdc') };
    for (const step of recipe.steps) {
      expect(guide).toContain(step.request);
      const response = await fixture.send(step.request);
      expect(response.status, step.request).toBe(200);
      if (step.source === 'esdc') {
        const page = FundingSearchResponse.parse(await response.json());
        const parameters = new URL(step.request, 'https://local.test').searchParams;
        const query = parameters.get('query') ?? '';
        const expected = archivedFundingSearch(funding.esdc.archive, example.language, query);
        expect(page.revision).toBe(funding.esdc.revision);
        verifyFundingSearchPage(page, expected, Number(parameters.get('limit') ?? 25));
      } else {
        const page = CommitteeCorpusSearchResponseSchema.parse(await response.json());
        expect(page.items.length).toBeGreaterThan(0);
        for (const hit of page.items) {
          const record = archivedCommitteeRecord(committeeArchive, hit.citation.id, example.language);
          expect(record).toMatchObject({ url: hit.citation.url, title: hit.citation.title, kind: hit.citation.kind });
        }
      }
    }
    const document = 'house-fina-submission-' + example.brief;
    for (const query of example.asks) {
      const page = CommitteeCorpusSearchResponseSchema.parse(await read('/api/committees/search', {
        query, session: '45-1', committeeId: 'house-fina', studyId: document, kind: 'brief', limit: '10',
      }));
      expect(page.items).toContainEqual(expect.objectContaining({ citation: expect.objectContaining({
        id: document, language: example.language, url: expect.stringContaining('/BR14118467/'),
      }) }));
      if (committeeCutoff(committeeArchive) === originalCommitteeCutoff) {
        expect(page.items.some(hit => hit.citation.id === document && hit.position === 1 && hit.location === 'page:2')).toBe(true);
      }
    }

    async function program(source: FundingSource, query: string, id: string) {
      const path = '/api/funding-programs';
      const { archive, revision } = funding[source];
      const expected = archivedFundingSearch(archive, example.language, query);
      const page = FundingSearchResponse.parse(await read(path, { query, source, limit: '100' }));
      expect(page.revision).toBe(revision);
      expect(Date.parse(page.observedAt)).toBe(Date.parse(funding[source].archive.observedAt));
      expect(page.rights).toMatchObject({ metadataOnly: true, nonCommercialOnly: true, commercialUse: 'not-approved' });
      for (const hit of page.items) {
        expect(hit).not.toHaveProperty('match');
        expect(hit).not.toHaveProperty('snippet');
        expect(hit).not.toHaveProperty('sections');
      }
      verifyFundingSearchPage(page, expected, 100);
      const expectedEdition = archive.records.find(row => row.id === id && row.language === example.language);
      const lookup = FundingLookupResponse.parse(await read(path + '/' + id, {}));
      expect(lookup.revision).toBe(revision);
      expect(lookup.rights).toMatchObject({ metadataOnly: true, nonCommercialOnly: true });
      if (expectedEdition) {
        const { id: editionId, language, title, url, status, statusText, availability } = expectedEdition;
        expect(lookup.item).toMatchObject({ id: editionId, language, title, url, status, statusText, availability });
      } else expect(lookup.item).toBeNull();
      if (lookup.item) {
        expect(lookup.item).not.toHaveProperty('sections');
        expect(lookup.item).not.toHaveProperty('snippet');
      }
      const { item } = lookup;
      return item;
    }
    const grant = await program('nserc', example.grant, 'nserc-applied-research-and-development-grants');
    verifyFrozenFundingTerms('nserc', grant, funding.nserc.revision);
    const infrastructure = await program('esdc', example.infrastructure, 'esdc-utip-infrastructure-expansion');
    verifyFrozenFundingTerms('esdc', infrastructure, funding.esdc.revision);
    expect(await fixture.count()).toBe(8 + recipe.steps.length);
  }, 30_000);
});

describe('daily serving acceptance against acquired sources', () => {
  const committeeReference = process.env.CIVICSIGNAL_DAILY_COMMITTEE_REFERENCE;
  it.skipIf(!committeeReference)('executes the four hosted checks through one authenticated product with isolated D1 bindings', async () => {
    const fundingPath = process.env.CIVICSIGNAL_FUNDING_SQLITE, committeesPath = process.env.CIVICSIGNAL_COMMITTEES_D1;
    const consultationPath = process.env.CIVICSIGNAL_CONSULTATIONS_SQLITE, csvReceipt = process.env.CIVICSIGNAL_CONSULTATIONS_RECEIPT;
    if (!fundingPath || !committeesPath || !consultationPath || !csvReceipt || !committeeReference) throw new Error('All acquired daily references are required.');
    const fixture = await setup(100);
    const { DatabaseSync } = createRequire(import.meta.url)('node:sqlite') as { DatabaseSync: typeof SqliteDatabase };
    function open(path: string) {
      const db = new DatabaseSync(path, { readOnly: true });
      closed.push(() => db.close());
      return localD1(db);
    }
    fixture.env.FUNDING_DB = open(fundingPath);
    fixture.env.COMMITTEE_DB = open(committeesPath);
    fixture.env.CONSULTATIONS_DB = open(consultationPath);
    fixture.env.AUTH_DB = fixture.db;
    delete fixture.env.CIVIC_DB;
    fixture.env.FUNDING_PREVIEW = fixture.env.COMMITTEE_CORPUS_PREVIEW = fixture.env.CONSULTATIONS_PREVIEW = 'on';
    const hash = (value: string) => createHash('sha256').update(value).digest('hex');
    const committee = readFileSync(committeeReference, 'utf8');
    const params = { consultations: 'consultations-1', esdc: 'esdc-1', nserc: 'nserc-1', committee: hash(committee) };
    const objects = new Map([[`daily/references/committee/${params.committee}.json`, committee]]);
    for (const source of ['esdc','nserc'] as const) {
      const { archive, revision } = acquiredFunding(fundingPath, source);
      const body = JSON.stringify(archive), sha256 = hash(body), key = `funding/${source}/inventories/${sha256}.json`;
      objects.set(key, body);
      objects.set(`funding/${source}/runs/${params[source]}.json`, JSON.stringify({ instanceId: params[source],
        observedAt: archive.observedAt, published: { revision }, inventory: { key, sha256 } }));
    }
    const receipt: ConsultationReceipt = JSON.parse(readFileSync(csvReceipt,'utf8'));
    const { records } = acquiredConsultations(consultationPath, { csvSha256: receipt.csv.sha256, schemaSha256: receipt.schema.sha256,
      revision: receipt.revision, observedAt: receipt.observedAt });
    const sample = records.find(row => row.editions.en.title && row.editions.fr.title);
    if (!sample) throw new Error('Missing bilingual reference consultation.');
    objects.set(`consultations/runs/${params.consultations}.json`, JSON.stringify({ instanceId: params.consultations, observedAt: receipt.observedAt,
      sources: { csv: receipt.csv, schema: receipt.schema }, published: { rows: records.length, revision: receipt.revision },
      lookup: { id: sample.id, titles: { en: sample.editions.en.title, fr: sample.editions.fr.title } } }));
    const bucket = { async get(key: string) {
      const body = objects.get(key);
      if (!body) return null;
      return { size: Buffer.byteLength(body), arrayBuffer: async () => Uint8Array.from(Buffer.from(body)).buffer };
    } };
    let requests = 0;
    async function read(path: string, parameters?: Record<string,string>) {
      const response = await fixture.send(path + '?' + new URLSearchParams(parameters));
      expect(response.status, path).toBe(200);
      requests++;
      return response.json();
    }
    await checkConsultations(read, bucket, params.consultations);
    await checkCommittees(read, bucket, params.committee);
    for (const lang of ['en','fr'] as const) await checkRecommendations(read, bucket, params, lang);
    expect(await fixture.count()).toBe(requests);
  }, 60000);
});

it('verifies eligible combined cases through the authenticated product after a broken House reference', async () => {
  const fixture = await setup(1000, 'stage-daily-checks');
  const { materializeFunding } = await import('../scripts/materialize-funding');
  const observedAt = '2026-11-26T01:00:00.000Z';
  const indexes = { en: 'https://www.canada.ca/en/esdc', fr: 'https://www.canada.ca/fr/edsc' };
  const id = 'esdc-utip-infrastructure-expansion';
  const archive = { source: 'esdc', observedAt, indexes, gaps: [], records: (['en', 'fr'] as const).map(language => {
    const title = language === 'en' ? 'Infrastructure expansion' : 'Expansion des infrastructures';
    const url = indexes[language] + '/' + id;
    return { id, language, title, url, status: 'open', statusText: null, availability: 'published',
      sections: [{ field: 'overview', heading: title, text: title, url }] };
  }) };
  const published = materializeFunding(fixture.sqlite, archive);
  fixture.env.FUNDING_PREVIEW = 'on';
  fixture.env.FUNDING_DB = fixture.db;
  const committees = testD1({ schema: readFileSync('preview/committees/migrations/0001_committee_preview.sql', 'utf8') });
  closed.push(committees.close);
  committees.sqlite.prepare("INSERT INTO cc_snapshot VALUES('45-1',?)").run(observedAt);
  fixture.env.COMMITTEE_DB = committees.db;
  fixture.env.COMMITTEE_CORPUS_PREVIEW = 'on';
  const data = JSON.stringify(archive);
  const sha256 = createHash('sha256').update(data).digest('hex');
  const key = 'funding/esdc/inventories/' + sha256 + '.json';
  const objects = new Map([[key, data], ['funding/esdc/runs/esdc-1.json', JSON.stringify({ instanceId: 'esdc-1',
    observedAt, published: { revision: published.revision }, inventory: { key, sha256 } })]]);
  const bucket = { async get(path: string) {
    const body = objects.get(path);
    return body ? { size: Buffer.byteLength(body), arrayBuffer: async () => Uint8Array.from(Buffer.from(body)).buffer } : null;
  } };
  const product = { async fetch(url: string, init: { headers: Record<string, string> }) {
    const u = new URL(url);
    return fixture.send(u.pathname + u.search, { headers: init.headers }, false);
  } };
  const env = { PRODUCT: product, ARCHIVE: bucket, CONSULTATION_ARCHIVE: bucket, DAILY_CHECK_KEY: fixture.key.rawKey,
    COMMITTEE_DB: committees.db, API_KEY_USAGE: fixture.env.API_KEY_USAGE } as unknown as CombinedEnv;
  const hash = 'a'.repeat(64);
  const result = await verifyCombined(env, { nserc: '', esdc: 'esdc-1',
    house: { observedAt, cutoff: observedAt, packetRef: { key: 'committee/house-calls/inventories/' + hash + '.json', sha256: hash, bytes: 10 } } });
  expect(result).toMatchObject({ passed: 2, failed: 6, skipped: 1 });
  const byName = Object.fromEntries(result.cases.map(c => [c.name, c]));
  expect(byName.house).toMatchObject({ status: 'failed', correlationIds: [], usage: { before: 0, after: 0, retrievals: 0 } });
  expect(byName.consultations).toMatchObject({ status: 'skipped', usage: { before: null, after: null, retrievals: 0 } });
  expect(byName.access).toMatchObject({ status: 'failed', usage: { before: 0, after: 0, retrievals: 0 } });
  expect(byName.access?.correlationIds).toHaveLength(2);
  for (const lang of ['en', 'fr']) {
    expect(byName['nserc-' + lang]).toMatchObject({ status: 'failed', correlationIds: [] });
    expect(byName['esdc-' + lang]).toMatchObject({ status: 'passed', usage: { retrievals: 3 } });
    expect(byName['esdc-' + lang]?.correlationIds).toHaveLength(3);
  }
  expect(await fixture.count()).toBe(result.cases.reduce((sum, c) => sum + c.usage.retrievals, 0));
  expect(JSON.stringify(result)).not.toContain(fixture.key.rawKey);
  fixture.transport.unavailable = true;
  const outage = await verifyCombined(env, {});
  expect(outage).toMatchObject({ passed: 0, failed: 3, skipped: 6 });
  expect(outage.cases.find(c => c.name === 'access')).toMatchObject({ error: 'Unable to read workspace usage.',
    correlationIds: [], usage: { before: null, after: null, retrievals: 0 } });
});

describe('deployment discovery', () => {
  it('reports exact citation retrieval when the populated corpus has no semantic backends', async () => {
    const fixture = await setup();
    expect((await manifest(fixture)).retrieval).toMatchObject({
      exactCitations: true, semantic: false, mode: 'exact-only', policy: 'exact-citation', reranker: 'disabled',
    });
    const exact = await fixture.send('/api/statutes?act=Test+Act&section=1');
    expect(exact.status).toBe(200);
    expect(await exact.json()).toMatchObject({
      retrieval: [expect.objectContaining({ mode: 'exact', policy: 'exact-citation' })],
    });
  });

  it('reports Jev reranking when semantic backends are configured', async () => {
    const fixture = await setup();
    fixture.env.VECTORIZE = { async query() { return { matches: [] }; } };
    fixture.env.ENCODER_TOKEN = 'fixture-encoder-token';
    fixture.env.ENCODER_SERVICE = { async fetch() { return Response.json({ vectors: [Array(768).fill(0.1)] }); } };
    fixture.env.JEV_KEY = 'fixture-jev-secret';
    fixture.env.SEARCH_ZEN_KEY = 'fixture-search-zen-secret';

    const capabilities = await manifest(fixture);
    expect(capabilities.retrieval).toMatchObject({
      exactCitations: true, semantic: true, mode: 'rerank',
      policy: 'vectorize:federal-authority-v5-named-statute', reranker: 'jev-1.13',
    });
    const serialized = JSON.stringify(capabilities);
    expect(serialized).not.toContain('fixture-jev-secret');
    expect(serialized).not.toContain('fixture-search-zen-secret');
    expect(serialized).not.toContain('fixture-encoder-token');
  });

  it('reports hybrid only when all hybrid bindings are configured', async () => {
    const fixture = await setup();
    fixture.env.VECTORIZE = { async query() { return { matches: [] }; } };
    fixture.env.ENCODER_TOKEN = 'fixture-encoder-token';
    fixture.env.ENCODER_SERVICE = { async fetch() { return Response.json({ vectors: [Array(768).fill(0.1)] }); } };
    fixture.env.HYBRID_SEARCH = 'on';
    fixture.env.SEARCH_ZEN_KEY = 'fixture-search-zen-secret';
    fixture.env.JEV_KEY = 'fixture-jev-secret';
    fixture.env.CORPORA = { async get() { return null; } } as unknown as R2Bucket;

    const capabilities = await manifest(fixture);
    expect(capabilities.retrieval).toMatchObject({
      exactCitations: true, semantic: true, mode: 'hybrid',
      policy: 'vectorize:hybrid-scope-evidence-v2', reranker: 'deepseek-v4.1-flash',
    });
    const serialized = JSON.stringify(capabilities);
    expect(serialized).not.toContain('fixture-jev-secret');
    expect(serialized).not.toContain('fixture-search-zen-secret');
    expect(serialized).not.toContain('fixture-encoder-token');
  });

  it.each([true, false])('does not advertise half-configured hybrid (Jev=%s)', async (withJev) => {
    const fixture = await setup();
    fixture.env.VECTORIZE = { async query() { return { matches: [{ id: 'acts-en-one', score: 0.9 }] }; } };
    fixture.env.ENCODER_TOKEN = 'fixture-encoder-token';
    fixture.env.ENCODER_SERVICE = { async fetch() { return Response.json({ vectors: [Array(768).fill(0.1)] }); } };
    fixture.env.HYBRID_SEARCH = 'on';
    if (withJev) fixture.env.JEV_KEY = 'fixture-jev-secret';

    const retrieval = (await manifest(fixture)).retrieval;
    expect(retrieval.mode).toBe(withJev ? 'rerank' : 'vector-floor');
    expect(retrieval.policy).toBe('vectorize:federal-authority-v5-named-statute');
    expect(retrieval.reranker).toBe(withJev ? 'jev-1.13' : 'disabled');

    if (!withJev) {
      const response = await fixture.send('/api/statutes?topic=' + encodeURIComponent('What does the Test Act say?'));
      expect(response.status).toBe(200);
      expect(await response.json()).toMatchObject({ retrieval: [expect.objectContaining({ mode: 'vector-floor' })] });
    }
  });

  it('discovers and serves the separate consultations and funding databases through one authenticated API', async () => {
    const fixture = await setup();
    const consultations = testD1({ schema: '' });
    const funding = testD1({ schema: readFileSync('preview/funding/migrations/0001_funding.sql', 'utf8') });
    closed.push(consultations.close, funding.close);
    Object.assign(fixture.env, { FUNDING_PREVIEW: 'on', CONSULTATIONS_PREVIEW: 'on',
      AUTH_DB: fixture.db, FUNDING_DB: funding.db, CONSULTATIONS_DB: consultations.db });
    delete fixture.env.CIVIC_DB;
    const observedAt = '2026-11-22T09:00:00.000Z';
    const csvText = readFileSync('test/fixtures/consultations/catalogue.csv', 'utf8');
    const schema = readFileSync('test/fixtures/consultations/schema.json', 'utf8');
    const digest = (s: string) => createHash('sha256').update(s).digest('hex');
    const catalogue = materializeConsultations(consultations.sqlite, { csvText, observedAt, csvSha256: digest(csvText),
      dictionaryJson: JSON.parse(schema), schemaSha256: digest(schema) });
    funding.sqlite.prepare("INSERT INTO funding_catalogues VALUES ('esdc',?,'r1',?,'[]')").run(observedAt,
      JSON.stringify({ en: 'https://www.canada.ca/en/', fr: 'https://www.canada.ca/fr/' }));
    funding.sqlite.exec(`INSERT INTO funding_editions VALUES ('esdc','esdc-grant','fr','r1','Subvention',
      'https://www.canada.ca/fr/','open',NULL,'metadata-only','[]','subvention')`);
    const { sources } = await manifest(fixture);
    expect(sources.find(source => source.id === 'consultations')).toMatchObject({ status: 'available',
      editions: [{ language: 'en', revision: catalogue.revision }, { language: 'fr', revision: catalogue.revision }] });
    expect(sources.find(source => source.id === 'esdc')).toMatchObject({ status: 'available', editions: [{ language: 'fr', revision: 'r1' }] });
    const coverage = await fixture.send('/api/consultations/coverage');
    expect(coverage.status).toBe(200);
    expect(ConsultationCoverageSchema.parse(await coverage.json()).counts.total).toBe(catalogue.counts.rows);
    const grant = await fixture.send('/api/funding-programs/esdc-grant?language=fr');
    expect(grant.status).toBe(200);
    expect(FundingLookupResponse.parse(await grant.json()).item?.title).toBe('Subvention');
    expect(await fixture.count()).toBe(2);
  });

  it('limits the apprenticeship question to published sources in the requested language', async () => {
    const fixture = await setup();
    fixture.env.FUNDING_PREVIEW = 'on';
    fixture.sqlite.exec(readFileSync('preview/funding/migrations/0001_funding.sql', 'utf8'));
    const observed = '2026-11-22T09:00:00Z';
    fixture.sqlite.prepare("INSERT INTO funding_catalogues VALUES ('esdc',?,'r1','{}','[]')").run(observed);
    fixture.sqlite.exec(`INSERT INTO funding_editions VALUES ('esdc','esdc-test','fr','r1','Expansion des infrastructures',
      'https://www.canada.ca/fr/','closed',NULL,'metadata-only','[]','expansion des infrastructures')`);
    const caps = await manifest(fixture);
    expect(caps.sources.find(s => s.id === 'esdc')).toMatchObject({ status: 'available',
      editions: [{ language: 'fr', observedAt: observed }] });
    expect(caps.researchQuestions.find(q => q.language === 'en')).toMatchObject({ status: 'unavailable', steps: [] });
    const recipe = caps.researchQuestions.find(q => q.language === 'fr');
    expect(recipe).toMatchObject({ status: 'partial', missingSources: ['committees'], steps: [{ source: 'esdc' }] });
    expect(await fixture.count()).toBe(0);
    const step = recipe?.steps[0];
    if (!step) throw new Error('Missing French ESDC step');
    expect((await fixture.send(step.request)).status).toBe(200);
    expect(await fixture.count()).toBe(1);
  });

  it('withholds query requests when the bound authorization database lacks its schema', async () => {
    const fixture = await setup();
    const auth = testD1({ schema: '' });
    closed.push(auth.close);
    fixture.env.AUTH_DB = auth.db;
    fixture.env.BILL_PREVIEW = 'on';
    const caps = await manifest(fixture);
    expect(caps.sources.find(source => source.id === 'freshwater-study')).toMatchObject({ status: 'unavailable', editions: [] });
    expect(caps.mcp.tools).toEqual([]);
    expect(await fixture.count()).toBe(0);
  });

  it('isolates unreadable sources and offers only verified editions and requests', async () => {
    const fixture = await setup();
    fixture.env.PUBLIC_API_BASE_URL = 'https://different.example';
    fixture.env.HANSARD_PREVIEW = fixture.env.FUNDING_PREVIEW = fixture.env.COMMITTEE_CORPUS_PREVIEW = 'on';
    seedHansard(fixture, 'house', 'fr');
    const caps = await manifest(fixture);
    expect(caps.baseUrl).toBe('https://example.test');
    expect(caps.sources.find(s => s.id === 'hansard-federal')).toMatchObject({ status: 'available',
      editions: [{ language: 'fr', latestRecordDate: '2026-04-23' }] });
    expect(caps.sources.find(s => s.id === 'hansard-senate')).toMatchObject({ status: 'empty', editions: [] });
    expect(caps.sources.find(s => s.id === 'committees')).toMatchObject({ status: 'unavailable', editions: [] });
    expect(caps.sources.find(s => s.id === 'canada-gazette')).toMatchObject({ status: 'disabled', editions: [] });
    expect(caps.researchQuestions[0]).toMatchObject({ status: 'unavailable', steps: [], missingSources: ['committees', 'esdc'] });
    expect(caps.unavailableCoverage.map(c => c.corpusId)).not.toContain('hansard-federal');
    expect(await fixture.count()).toBe(0);
  });
});

describe('Hansard preview HTTP contract', () => {
  const databasePath = process.env.CIVICSIGNAL_HANSARD_SQLITE;
  const weekManifest = process.env.CIVICSIGNAL_HANSARD_WEEK_MANIFEST;
  const weekReceipt = process.env.CIVICSIGNAL_HANSARD_WEEK_RECEIPT;
  it.skipIf(!weekReceipt && !weekManifest)('retrieves a cited speech from each archived Hansard edition', async () => {
    if (!databasePath || !weekManifest || !weekReceipt) throw new Error('Supply the Hansard database, week manifest and acquisition receipt.');
    const week = readHansardWeekFiles(weekManifest);
    type Sample = { id: string; sittingId: string; sittingDate: string; language: HansardLanguage;
      speaker: string; citationUrl: string; sourceSha256: string };
    const receipt = JSON.parse(readFileSync(weekReceipt, 'utf8')) as {
      weekOf: string; chamber: HansardChamber; lookupSamples: Sample[];
    };
    expect(receipt.weekOf).toBe(week.weekOf);
    expect(['house', 'senate']).toContain(receipt.chamber);
    const fixture = await setup(Math.max(2, receipt.lookupSamples.length));
    const { DatabaseSync } = createRequire(import.meta.url)('node:sqlite') as typeof import('node:sqlite');
    const db = new DatabaseSync(databasePath, { readOnly: true });
    closed.push(() => db.close());
    fixture.env.AUTH_DB = fixture.db;
    fixture.env.CIVIC_DB = localD1(db);
    fixture.env.HANSARD_PREVIEW = 'on';
    let checked = 0;
    for (const sitting of week.sittings) {
      for (const language of ['en', 'fr'] as const) {
        const bytes = week.load({ ...sitting, edition: language });
        if (!bytes) continue;
        const matches = receipt.lookupSamples.filter(sample => sample.sittingId === sitting.sittingId && sample.language === language);
        expect(matches).toHaveLength(1);
        const sample = matches[0];
        if (!sample) throw new Error(`Missing acquired speech for ${sitting.sittingId} ${language}`);
        const { sourceSha256, ...speech } = sample;
        expect(sourceSha256).toBe(createHash('sha256').update(bytes).digest('hex'));
        expect(speech.sittingDate).toBe(sitting.sittingDate);
        const response = await fixture.send(HANSARD_PATHS[receipt.chamber] + '/' + encodeURIComponent(speech.id));
        expect(response.status, speech.id).toBe(200);
        expect(HansardLookupResponseSchema.parse(await response.json()).item)
          .toMatchObject({ ...speech, chamber: receipt.chamber, redistribution: 'cite-only' });
        checked++;
      }
    }
    expect(checked).toBe(receipt.lookupSamples.length);
    if (week.sittings.length) {
      expect(checked).toBeGreaterThan(0);
      expect(await fixture.count()).toBe(checked);
    } else {
      const last = new Date(week.weekOf + 'T00:00:00Z');
      last.setUTCDate(last.getUTCDate() + 6);
      expect(db.prepare(`SELECT count(*) AS n FROM source_feed_editions
        WHERE source=? AND publication_date BETWEEN ? AND ?`).get(
        receipt.chamber, week.weekOf, last.toISOString().slice(0, 10),
      )?.n).toBe(0);
      for (const language of ['en', 'fr']) {
        const response = await fixture.send(HANSARD_PATHS[receipt.chamber] + '?' + new URLSearchParams({
          language, since: week.weekOf, until: last.toISOString().slice(0, 10), topic: 'Parlement',
        }));
        expect(response.status).toBe(200);
        expect(HansardSearchResponseSchema.parse(await response.json()).count).toBe(0);
      }
      expect(await fixture.count()).toBe(2);
    }
  });
  it.skipIf(!databasePath).each(['house', 'senate'] as const)(
    'reads the November 16 week from the acquired %s Hansard', async (chamber) => {
      if (!databasePath) throw new Error('Supply the combined local Hansard store.');
      const fixture = await setup(8);
      const { DatabaseSync } = createRequire(import.meta.url)('node:sqlite') as typeof import('node:sqlite');
      const db = new DatabaseSync(databasePath, { readOnly: true });
      closed.push(() => db.close());
      fixture.env.AUTH_DB = fixture.db;
      fixture.env.CIVIC_DB = localD1(db);
      fixture.env.HANSARD_PREVIEW = 'on';
      const path = HANSARD_PATHS[chamber];
      for (const language of ['en', 'fr'] as const) {
        const topic = chamber === 'senate' ? 'budget' : language === 'en' ? 'housing' : 'logement';
        const search = await fixture.send(path + '?' + new URLSearchParams({
          language, topic, since: '2026-11-16', until: '2026-11-22', limit: '1',
        }));
        expect(search.status).toBe(200);
        const { items } = HansardSearchResponseSchema.parse(await search.json());
        expect(items).toHaveLength(1);
        const [item] = items;
        if (!item) throw new Error(`Missing ${chamber} Hansard result for ${language}.`);
        expect(item).toMatchObject({ language, chamber, redistribution: 'cite-only' });
        expect(item.sittingDate >= '2026-11-16' && item.sittingDate <= '2026-11-22').toBe(true);
        const exact = await fixture.send(path + '/' + encodeURIComponent(item.id));
        expect(exact.status).toBe(200);
        expect(HansardLookupResponseSchema.parse(await exact.json()).item).toEqual(item);

        const changes = path + '/changes?' + new URLSearchParams({ language, topic, limit: '1' });
        const first = SourceFeedResponseSchema.parse(await (await fixture.send(changes)).json());
        const next = SourceFeedResponseSchema.parse(await (await fixture.send(
          changes + '&cursor=' + encodeURIComponent(first.nextCursor))).json());
        expect(first.scope).toMatchObject({ source: chamber, language, redistribution: 'cite-only' });
        expect(first.events).toHaveLength(1);
        expect(next.events).toHaveLength(1);
        const [previousEvent] = first.events;
        if (!previousEvent) throw new Error(`Missing ${chamber} Hansard change for ${language}.`);
        expect(next.events[0]?.id).toBeGreaterThan(previousEvent.id);
      }
      expect(await fixture.count()).toBe(8);
    });

  it.each(['house', 'senate'] as const)('searches and resolves a cited %s speech by ID', async (chamber) => {
    const fixture = await setup();
    fixture.env.HANSARD_PREVIEW = 'on';
    const { id, sourceUrl, excerpt } = seedHansard(fixture, chamber, 'fr');
    seedHansard(fixture, chamber, 'en');
    seedHansard(fixture, chamber, 'fr', '2026-04-22');
    seedHansard(fixture, chamber === 'house' ? 'senate' : 'house', 'fr');
    const base = HANSARD_PATHS[chamber];
    const response = await fixture.send(`${base}?topic=RESEAU&language=fr&since=2026-04-23&until=2026-04-23&limit=1`);
    expect(response.status).toBe(200);
    const { items, count } = HansardSearchResponseSchema.parse(await response.json());
    expect(count).toBe(1);
    expect(items).toMatchObject([{ id, chamber, corpusId: hansardPolicy(chamber).id,
      citationGranularity: chamber === 'house' ? 'intervention' : 'section', redistribution: 'cite-only',
      citationUrl: sourceUrl, excerpt, language: 'fr', sittingDate: '2026-04-23' }]);

    const exact = await fixture.send(`${base}/${encodeURIComponent(id)}`);
    expect(exact.status).toBe(200);
    expect(HansardLookupResponseSchema.parse(await exact.json()).item).toEqual(items[0]);
    const english = await fixture.send(`${base}?topic=railway&language=en`);
    expect(english.status).toBe(200);
    expect(HansardSearchResponseSchema.parse(await english.json()).items).toMatchObject([{ chamber, language: 'en' }]);
    expect(await fixture.count()).toBe(3);
  });

  it('distinguishes disabled preview, missing edition, no matches, and a missing speech', async () => {
    const fixture = await setup();
    seedHansard(fixture, 'house', 'en');
    const base = HANSARD_PATHS.house;
    const disabled = await fixture.send(`${base}?topic=railway&language=en`);
    expect(disabled.status).toBe(501);
    expect(ErrorEnvelopeSchema.parse(await disabled.json()).code).toBe('UNSUPPORTED_COVERAGE');
    fixture.env.HANSARD_PREVIEW = 'on';

    const unavailable = await fixture.send(`${base}?topic=railway&language=fr`);
    expect(unavailable.status).toBe(503);
    expect(ErrorEnvelopeSchema.parse(await unavailable.json()).code).toBe('RETRIEVAL_UNAVAILABLE');
    const unknownSpeech = await fixture.send(`${base}/hansard:en:45-1-109:missing`);
    expect(unknownSpeech.status).toBe(404);
    expect(ErrorEnvelopeSchema.parse(await unknownSpeech.json()).code).toBe('NOT_FOUND');
    expect(await fixture.count()).toBe(0);

    const empty = await fixture.send(`${base}?topic=missing&language=en`);
    expect(empty.status).toBe(200);
    expect(HansardSearchResponseSchema.parse(await empty.json())).toEqual({ items: [], count: 0 });
    expect(await fixture.count()).toBe(1);
  });

  it('rejects invalid arguments and unauthenticated requests without consuming usage', async () => {
    const fixture = await setup();
    fixture.env.HANSARD_PREVIEW = 'on';
    const base = HANSARD_PATHS.senate;
    const valid = `${base}?topic=rail&language=en`;
    const denied = await fixture.send(valid, {}, false);
    expect(denied.status).toBe(401);
    expect(denied.headers.get('WWW-Authenticate')).toContain('Bearer');
    expect(ErrorEnvelopeSchema.parse(await denied.json()).code).toBe('KEY_REQUIRED');
    const method = await fixture.send(valid, { method: 'POST' });
    expect(method.status).toBe(405);
    expect(ErrorEnvelopeSchema.parse(await method.json()).code).toBe('METHOD_NOT_ALLOWED');

    for (const path of [
      `${base}?topic=rail`, `${base}?topic=+&language=en`, `${base}?topic=rail&language=de`,
      `${valid}&since=2026-02-30`, `${valid}&since=2026-04-23&until=2026-04-22`,
      `${valid}&language=fr`, `${valid}&limit=101`, `${valid}&limit=1e1`, `${valid}&unknown=value`,
      `${base}/hansard:en:45-1-109:8-1`, `${base}/%E0%A4`, `${base}/senate-hansard:en:45-1-67:8-1?topic=rail`,
    ]) {
      const response = await fixture.send(path);
      expect(response.status, path).toBe(400);
      expect(ErrorEnvelopeSchema.parse(await response.json()).code).toBe('INVALID_ARGUMENT');
    }
    expect(await fixture.count()).toBe(0);
  });

  it('uses the shared quota and exposes its typed refusal', async () => {
    const fixture = await setup(1);
    fixture.env.HANSARD_PREVIEW = 'on';
    seedHansard(fixture, 'senate', 'en');
    const path = `${HANSARD_PATHS.senate}?topic=railway&language=en`;
    expect((await fixture.send(path)).status).toBe(200);
    const refused = await fixture.send(path);
    expect(refused.status).toBe(429);
    expect(ErrorEnvelopeSchema.parse(await refused.json())).toMatchObject({ code: 'FUSE_EXCEEDED', count: 1 });
    expect(await fixture.count()).toBe(1);
  });

  it('serves OpenAPI with both chambers, parameters, examples, and workspace bearer auth', async () => {
    const fixture = await setup();
    const response = await fixture.send(HANSARD_OPENAPI_PATH, {}, false);
    expect(response.status).toBe(200);
    const doc = await response.json<ReturnType<typeof hansardOpenApi>>();
    expect(doc).toEqual(hansardOpenApi());
    expect(doc.openapi).toBe('3.1.0');
    expect(doc.components.securitySchemes.workspaceKey).toMatchObject({ type: 'http', scheme: 'bearer' });
    expect(Object.keys(doc.paths)).toHaveLength(6);
    for (const base of Object.values(HANSARD_PATHS)) {
      const feed = doc.paths[`${base}/changes`].get;
      const feedPage = SourceFeedResponseSchema.parse(feed.responses[200].content['application/json'].example);
      expect(base).toBe('/api/debates/' + feedPage.scope.source);
      const search = doc.paths[base].get;
      expect(search.parameters).toEqual(expect.arrayContaining([
        expect.objectContaining({ name: 'language', required: true }),
        expect.objectContaining({ name: 'limit', required: false, schema: expect.objectContaining({ default: 25 }) }),
      ]));
      expect(HansardSearchResponseSchema.parse(search.responses[200].content['application/json'].example).count).toBe(1);
      const lookup = doc.paths[`${base}/{speechId}`].get;
      expect(lookup.parameters).toMatchObject([{ name: 'speechId', in: 'path', required: true }]);
      expect(HansardLookupResponseSchema.parse(lookup.responses[200].content['application/json'].example).item.id).toBeTruthy();
    }
    expect(await fixture.count()).toBe(0);
  });
});

describe('House written questions through the Worker', () => {
  it('meters successful retrieval separately from a rejected unauthenticated lookup', async () => {
    const fixture = await setup();
    fixture.env.WRITTEN_QUESTIONS_PREVIEW = 'on';
    fixture.sqlite.exec(readFileSync('preview/written-questions/migrations/0001_written_questions.sql', 'utf8'));
    fixture.sqlite.prepare(`INSERT INTO questions(session, number, language, url, text, status, metadata_json, source_hash, acquisition)
      VALUES ('45-1', 7, 'en', ?, 'Which records are available?', 'awaiting_response', '{}', ?, 'complete')`)
      .run('https://www.ourcommons.ca/written-questions/45-1/q-7', 'a'.repeat(64));
    const path = '/api/written-questions/45-1/7/en';
    expect((await fixture.send(path, {}, false)).status).toBe(401);
    const response = await fixture.send(path);
    expect(response.status).toBe(200);
    expect(WrittenQuestionLookupResponseSchema.parse(await response.json())).toMatchObject({
      state: 'found', answerState: 'no-reply', question: { number: 7, status: 'awaiting_response' },
    });
    expect(await fixture.count()).toBe(1);
  });

  const localSource = process.env.CIVICSIGNAL_WRITTEN_QUESTIONS_D1;
  it.skipIf(!localSource)('reads the materialized House session through authenticated HTTP', async () => {
    const fixture = await setup(12);
    const { DatabaseSync } = createRequire(import.meta.url)('node:sqlite') as { DatabaseSync: typeof SqliteDatabase };
    if (!localSource) throw new Error('Set CIVICSIGNAL_WRITTEN_QUESTIONS_D1 to the local preview database.');
    const sqlite = new DatabaseSync(localSource, { readOnly: true });
    closed.push(() => sqlite.close());
    fixture.env.AUTH_DB = fixture.db;
    fixture.env.CIVIC_DB = localD1(sqlite);
    fixture.env.WRITTEN_QUESTIONS_PREVIEW = 'on';
    expect(await publishedEditions(fixture, 'written-questions')).toMatchObject([{ language: 'en' }, { language: 'fr' }]);
    const base = '/api/written-questions';
    const read = async (path: string) => {
      const response = await fixture.send(base + path);
      expect(response.status, path).toBe(200);
      return response.json();
    };
    const paper = WrittenQuestionLookupResponseSchema.parse(await read('/45-1/1/en'));
    expect(paper).toMatchObject({ state: 'found', answerState: 'available', documents: expect.arrayContaining([
      expect.objectContaining({ attribution: { publisher: 'House of Commons of Canada', surrogate: 'Library of Parliament' } }),
    ]) });
    const french = WrittenQuestionLookupResponseSchema.parse(await read('/45-1/1010/fr'));
    expect(french).toMatchObject({ state: 'found', documents: expect.arrayContaining([
      expect.objectContaining({ kind: 'reply', respondent: 'Ministère des Services aux Autochtones' }),
    ]) });
    const annex = WrittenQuestionLookupResponseSchema.parse(await read('/45-1/1204/en'));
    expect(annex).toMatchObject({ state: 'found', documents: expect.arrayContaining([
      expect.objectContaining({ kind: 'attachment', url: expect.stringContaining('budget.canada.ca/') }),
    ]) });
    const results = WrittenQuestionSearchResponseSchema.parse(await read('?query=logement&language=fr&kind=reply&limit=5'));
    expect(results.items.length).toBeGreaterThan(0);
    const coverage = WrittenQuestionCoverageResponseSchema.parse(await read('/coverage?session=45-1'));
    expect(coverage.coverage).toMatchObject(acquiredWrittenCoverage());
    const big = WrittenQuestionLookupResponseSchema.parse(await read('/45-1/280/en'));
    if (big.state !== 'found') throw new Error('Q-280 missing from authenticated full-session lookup.');
    const item = big.documents.find(document => document.hasMore);
    if (!item) throw new Error('Expected a paged sessional paper for Q-280.');
    const chunks = WrittenQuestionChunksResponseSchema.parse(await read(
      '/45-1/280/en/chunks?documentKey=' + encodeURIComponent(item.documentKey) + '&offset=1&limit=1'));
    expect(chunks.chunks[0]?.index).toBe(1);
    expect(chunks.chunks[0]?.text.length).toBeGreaterThan(0);
    expect(await fixture.count()).toBe(7);
  });
});

describe('Gazette preview through the Worker', () => {
  it('publishes OpenAPI and checks access and preview configuration before billing', async () => {
    const fixture = await setup();
    const path = '/api/gazette?language=fr&part=II&topic=agriculture';
    const document = await fixture.send(GAZETTE_OPENAPI_PATH, {}, false);
    expect(document.status).toBe(200);
    expect(await document.json()).toEqual(gazetteOpenApi());
    expect((await fixture.send(path, { method: 'POST' })).status).toBe(405);
    expect((await fixture.send(path, {}, false)).status).toBe(401);
    expect((await fixture.send(path)).status).toBe(501);
    fixture.env.GAZETTE_PREVIEW = 'on';
    expect(await (await fixture.send(path)).json()).toMatchObject({ code: 'RETRIEVAL_UNAVAILABLE' });
    fixture.env.GAZETTE_DB = fixture.db;
    const uninitialized = await fixture.send(path);
    expect(uninitialized.status).toBe(503);
    expect(await uninitialized.json()).toMatchObject({ code: 'RETRIEVAL_UNAVAILABLE' });
    expect(await fixture.count()).toBe(0);
  });

  it('recalls replayed records in both languages and parts, using the workspace allowance', async () => {
    const fixture = await setup(9);
    const dir = mkdtempSync(join(tmpdir(), 'civicsignal-gazette-endpoint-'));
    const file = join(dir, 'gazette.sqlite');
    closed.push(() => rmSync(dir, { recursive: true, force: true }));
    execFileSync('bun', ['--no-env-file', 'scripts/gazette-local.ts', 'replay', file, 'test/fixtures/gazette/week.json']);
    const { DatabaseSync } = createRequire(import.meta.url)('node:sqlite') as { DatabaseSync: typeof SqliteDatabase };
    const sqlite = new DatabaseSync(file, { readOnly: true });
    closed.unshift(() => sqlite.close());
    fixture.env.GAZETTE_PREVIEW = 'on';
    fixture.env.GAZETTE_DB = localD1(sqlite);
    for (const part of ['I', 'II']) {
      for (const language of ['en', 'fr']) {
        const record = sqlite.prepare('SELECT id, title, citation_url FROM gazette_records WHERE part = ? AND language = ? ORDER BY id LIMIT 1')
          .get(part, language);
        if (!record || typeof record.title !== 'string') throw new Error('The Gazette fixture edition is empty.');
        const query = new URLSearchParams({ part, language, topic: record.title, since: '2026-04-20', until: '2026-04-26' });
        const search = await fixture.send('/api/gazette?' + query);
        expect(search.status).toBe(200);
        const { items } = GazetteSearchResponseSchema.parse(await search.json());
        const hit = items.find((item) => item.id === record.id);
        expect(hit).toMatchObject({ part, language, citationUrl: record.citation_url, redistribution: 'metadata-only' });
        const lookup = await fixture.send('/api/gazette/' + encodeURIComponent(String(record.id)));
        expect(lookup.status).toBe(200);
        expect(GazetteLookupResponseSchema.parse(await lookup.json()).item).toEqual(hit);
      }
    }
    const noMatches = '/api/gazette?part=I&language=fr&topic=introuvable-404';
    const empty = await fixture.send(noMatches);
    expect(empty.status).toBe(200);
    expect(GazetteSearchResponseSchema.parse(await empty.json()).items).toEqual([]);
    expect((await fixture.send(noMatches)).status).toBe(429);
    expect(await fixture.count()).toBe(9);
  });

  const currentDatabasePath = process.env.CIVICSIGNAL_GAZETTE_SQLITE;
  const correctionDatabasePath = process.env.CIVICSIGNAL_GAZETTE_CORRECTION_SQLITE;
  it.skipIf(!correctionDatabasePath)('serves a French-only Gazette correction and English availability notice', async () => {
    if (!correctionDatabasePath) throw new Error('Supply the verified Gazette correction database.');
    const fixture = await setup(6);
    const { DatabaseSync } = createRequire(import.meta.url)('node:sqlite') as typeof import('node:sqlite');
    const db = new DatabaseSync(correctionDatabasePath, { readOnly: true });
    closed.push(() => db.close());
    fixture.env.GAZETTE_PREVIEW = 'on';
    fixture.env.GAZETTE_DB = localD1(db);
    const path = '/api/gazette/corrections';
    const english = path + '?registrationNumber=SOR%2F2023-240';
    const french = path + '?registrationNumber=DORS%2F2023-240';
    expect((await fixture.send(english, {}, false)).status).toBe(401);
    expect((await fixture.send(english + '&registrationNumber=SOR%2F2023-240')).status).toBe(400);
    expect((await fixture.send(path + '?registrationNumber=SOR%2F2023-241')).status).toBe(404);
    const result = GazetteCorrectionResponseSchema.parse(await (await fixture.send(english)).json());
    expect(GazetteCorrectionResponseSchema.parse(await (await fixture.send(french)).json())).toEqual(result);
    expect(result.items).toHaveLength(1);
    const item = result.items[0];
    if (!item) throw new Error('The verified Gazette correction is missing.');
    expect(item.original).toMatchObject({ issueDate: '2023-11-22', volume: 157, issueNumber: 24 });
    expect(item.correction).toMatchObject({ issueDate: '2024-01-03', volume: 158, issueNumber: 1, editions: {
      en: { status: 'publisher-declared-french-only', citationUrl: 'https://gazette.gc.ca/rp-pr/p2/2024/2024-01-03/html/erratum-errata-eng.html' },
      fr: { status: 'published', citationUrl: 'https://gazette.gc.ca/rp-pr/p2/2024/2024-01-03/html/erratum-errata-fra.html' },
    } });
    for (const record of [item.original.editions.fr, item.correction.editions.fr]) {
      const reply = await fixture.send('/api/gazette/' + encodeURIComponent(record.recordId));
      expect(reply.status).toBe(200);
      expect(GazetteLookupResponseSchema.parse(await reply.json()).item.citationUrl).toBe(record.citationUrl);
    }
    const changes = new URLSearchParams({ language: 'fr', part: 'II', topic: item.correction.editions.fr.title, limit: '1' });
    const first = SourceFeedResponseSchema.parse(await (await fixture.send('/api/gazette/changes?' + changes)).json());
    expect(first.events).toMatchObject([{ kind: 'corrected', publicationDate: '2024-01-03',
      recordId: item.original.editions.fr.recordId, citationUrl: item.correction.editions.fr.citationUrl,
      matches: { before: false, after: true } }]);
    changes.set('cursor', first.nextCursor);
    expect(SourceFeedResponseSchema.parse(await (await fixture.send('/api/gazette/changes?' + changes)).json()).events).toEqual([]);
    expect(await fixture.count()).toBe(6);
  });
  const supplementDatabasePath = process.env.CIVICSIGNAL_GAZETTE_SUPPLEMENT_SQLITE;
  it.skipIf(!supplementDatabasePath)('serves bilingual supplements with original and republication citations', async () => {
    if (!supplementDatabasePath) throw new Error('Supply a verified Gazette supplement database.');
    const fixture = await setup(8);
    const { DatabaseSync } = createRequire(import.meta.url)('node:sqlite') as typeof import('node:sqlite');
    const db = new DatabaseSync(supplementDatabasePath, { readOnly: true });
    closed.push(() => db.close());
    fixture.env.GAZETTE_PREVIEW = 'on';
    fixture.env.GAZETTE_DB = localD1(db);
    for (const [language, code, prefix] of [['en', 'eng', 'SOR'], ['fr', 'fra', 'DORS']] as const) {
      const query = new URLSearchParams({ language, part: 'II', editionType: 'supplement', topic: prefix + '/2025-248',
        since: '2025-12-17', until: '2025-12-17' });
      const response = await fixture.send('/api/gazette?' + query);
      expect(response.status).toBe(200);
      const page = GazetteSupplementSearchResponseSchema.parse(await response.json());
      expect(page.coverage[0].issues).toEqual([{ issueDate: '2025-12-17', volume: 159, supplementNumber: 1, recordCount: 1 }]);
      expect(page.items).toHaveLength(1);
      const item = page.items[0];
      if (!item) throw new Error('Published Gazette supplement is missing.');
      expect(item).toMatchObject({ language, editionType: 'supplement', parentIssueNumber: 26,
        registrationNumber: prefix + '/2025-248', registrationDate: '2025-12-09',
        citationUrl: 'https://gazette.gc.ca/rp-pr/p2/2025/2025-12-17/html/sor-dors248-' + code + '.html',
        pdfUrl: 'https://gazette.gc.ca/rp-pr/p2/2025/2025-12-17/pdf/g2-15926sup.pdf',
        regularIssueReferences: [{ issueDate: '2025-12-31', issueNumber: 27,
          citationUrl: 'https://gazette.gc.ca/rp-pr/p2/2025/2025-12-31/html/sor-dors248-' + code + '.html' }],
        redistribution: 'metadata-only' });
      const lookup = await fixture.send('/api/gazette/' + encodeURIComponent(item.id));
      expect(lookup.status).toBe(200);
      expect(GazetteSupplementLookupResponseSchema.parse(await lookup.json()).item).toEqual(item);
      const changes = new URLSearchParams({ language, part: 'II', topic: item.title, limit: '1' });
      const first = SourceFeedResponseSchema.parse(await (await fixture.send('/api/gazette/changes?' + changes)).json());
      expect(first.events).toMatchObject([{ kind: 'added', recordId: item.id, citationUrl: item.citationUrl }]);
      changes.set('cursor', first.nextCursor);
      const next = SourceFeedResponseSchema.parse(await (await fixture.send('/api/gazette/changes?' + changes)).json());
      expect(next.events).toEqual([]);
    }
    expect(await fixture.count()).toBe(8);
  });
  const currentReceiptPath = process.env.CIVICSIGNAL_GAZETTE_RECEIPT;
  const catchupReceipt = process.env.CIVICSIGNAL_GAZETTE_CATCHUP_RECEIPT;
  const repairYear = process.env.CIVICSIGNAL_GAZETTE_REPAIR_YEAR;
  it.skipIf(!repairYear)('serves the repaired Gazette records with exact original citations', async () => {
    if (!currentDatabasePath || !repairYear) throw new Error('Supply the repaired annual Gazette database and year.');
    const fixture = await setup(10);
    const { DatabaseSync } = createRequire(import.meta.url)('node:sqlite') as typeof import('node:sqlite');
    const sqlite = new DatabaseSync(currentDatabasePath, { readOnly: true });
    closed.push(() => sqlite.close());
    fixture.env.AUTH_DB = fixture.db;
    fixture.env.GAZETTE_DB = localD1(sqlite);
    fixture.env.GAZETTE_PREVIEW = 'on';
    const examples = repairYear === '2022' ? [
      { id: 'gazette:pi:en:2022-03-05:v156:n10:parliament-parlement', title: 'Filing applications for private bills (First Session, 44th Parliament)',
        citationUrl: 'https://gazette.gc.ca/rp-pr/p1/2022/2022-03-05/html/parliament-parlement-eng.html' },
      { id: 'gazette:pi:fr:2022-03-26:v156:n13:gh-rg-he1',
        citationUrl: 'https://gazette.gc.ca/rp-pr/p1/2022/2022-03-26/html/gh-rg-fra.html#he1' },
      { id: 'gazette:pi:en:2022-05-14:v156:n20:order-decret-dt1',
        citationUrl: 'https://gazette.gc.ca/rp-pr/p1/2022/2022-05-14/html/order-decret-eng.html#dt1' },
      { id: 'gazette:pi:en:2022-10-29:v156:n44:commis-cs10',
        citationUrl: 'https://gazette.gc.ca/rp-pr/p1/2022/2022-10-29/html/commis-eng.html#cs10' },
    ] : repairYear === '2023' ? [
      { id: 'gazette:pi:en:2023-07-22:v157:n29:notice-avis-ne6', title: 'Directive',
        citationUrl: 'https://gazette.gc.ca/rp-pr/p1/2023/2023-07-22/html/notice-avis-eng.html#ne6' },
      { id: 'gazette:pii:en:2023-12-06:v157:n25:si-tr76', registrationNumber: 'SI/2023-76', registrationDate: '2023-12-06',
        citationUrl: 'https://gazette.gc.ca/rp-pr/p2/2023/2023-12-06/html/si-tr76-eng.html' },
    ] : [
      { id: 'gazette:pi:en:2024-04-06:v158:n14:commis-cs3', title: 'Notice to interested parties',
        citationUrl: 'https://gazette.gc.ca/rp-pr/p1/2024/2024-04-06/html/commis-eng.html#cs3' },
      { id: 'gazette:pii:fr:2024-01-03:v158:n1:erratum-errata', registrationNumber: 'DORS/2023-240',
        citationUrl: 'https://gazette.gc.ca/rp-pr/p2/2024/2024-01-03/html/erratum-errata-fra.html' },
    ];
    for (const example of examples) {
      const response = await fixture.send('/api/gazette/' + encodeURIComponent(example.id));
      expect(response.status).toBe(200);
      expect(GazetteLookupResponseSchema.parse(await response.json()).item).toMatchObject(example);
    }
  });
  it.skipIf(!catchupReceipt)('serves a cited record from each verified annual Gazette edition', async () => {
    if (!currentDatabasePath || !catchupReceipt) throw new Error('Supply the annual Gazette receipt and database.');
    const receipt = JSON.parse(readFileSync(catchupReceipt, 'utf8')) as {
      databasePath: string; counts: { archiveVerifiedPairs: number; newlyVerifiedIssues: number };
      issues: { part: string; issueDate: string; volume: number; issueNumber: number; status: string;
        sources?: { recordCount?: number; publisherDeclaredEmpty?: boolean }[];
        languages?: { recordCount?: number; publisherDeclaredEmpty?: boolean }[] }[];
    };
    expect(resolve(receipt.databasePath)).toBe(resolve(currentDatabasePath));
    const issues = receipt.issues.filter(issue => ['verified-new', 'archive-verified'].includes(issue.status));
    expect(issues).toHaveLength(receipt.counts.archiveVerifiedPairs + receipt.counts.newlyVerifiedIssues);
    expect(issues.length).toBeGreaterThan(0);
    const fixture = await setup(issues.length * 2);
    const { DatabaseSync } = createRequire(import.meta.url)('node:sqlite') as typeof import('node:sqlite');
    const sqlite = new DatabaseSync(currentDatabasePath, { readOnly: true });
    closed.push(() => sqlite.close());
    sqlite.exec('BEGIN');
    fixture.env.AUTH_DB = fixture.db;
    fixture.env.GAZETTE_DB = localD1(sqlite, { existingReadTransaction: true });
    fixture.env.GAZETTE_PREVIEW = 'on';
    const sample = sqlite.prepare(`SELECT id, title, citation_url FROM gazette_records
      WHERE part=? AND language=? AND issue_date=? AND volume=? AND issue_number=? ORDER BY id LIMIT 1`);
    const storedEdition = sqlite.prepare(`SELECT record_count FROM gazette_editions
      WHERE part=? AND language=? AND issue_date=? AND volume=? AND issue_number=?`);
    let served = 0;
    for (const issue of issues) {
      const evidence = issue.sources ?? issue.languages;
      const empty = evidence?.length === 2 && evidence.every((source) => source.recordCount === 0 && source.publisherDeclaredEmpty);
      for (const language of ['en', 'fr']) {
        const row = sample.get(issue.part, language, issue.issueDate, issue.volume, issue.issueNumber);
        if (empty) {
          expect(storedEdition.get(issue.part, language, issue.issueDate, issue.volume, issue.issueNumber)).toMatchObject({ record_count: 0 });
          expect(row).toBeUndefined();
          continue;
        }
        if (!row) throw new Error(`Missing Gazette Part ${issue.part} ${issue.issueDate} ${language} records.`);
        const reply = await fixture.send('/api/gazette/' + encodeURIComponent(String(row.id)));
        expect(reply.status, String(row.id)).toBe(200);
        served += 1;
        expect(GazetteLookupResponseSchema.parse(await reply.json()).item).toMatchObject({
          id: row.id, language, part: issue.part, issueDate: issue.issueDate, title: row.title,
          citationUrl: row.citation_url, redistribution: 'metadata-only' });
      }
    }
    expect(served).toBeGreaterThan(0);
    expect(await fixture.count()).toBe(served);
  }, 30_000);
  it.skipIf(!catchupReceipt)('serves separately numbered bilingual extras through search and exact lookup', async () => {
    if (!currentDatabasePath || !catchupReceipt) throw new Error('Supply the annual Gazette receipt and database.');
    const receipt = JSON.parse(readFileSync(catchupReceipt, 'utf8')) as {
      databasePath: string; extras: { part: 'I' | 'II'; issueDate: string; volume: number; extraNumber: number; status: string }[];
    };
    expect(resolve(receipt.databasePath)).toBe(resolve(currentDatabasePath));
    const extras = receipt.extras.filter(extra => ['verified-new', 'archive-verified'].includes(extra.status));
    expect(extras.length).toBeGreaterThan(0);
    const { DatabaseSync } = createRequire(import.meta.url)('node:sqlite') as typeof import('node:sqlite');
    const sqlite = new DatabaseSync(currentDatabasePath, { readOnly: true });
    closed.push(() => sqlite.close());
    sqlite.exec('BEGIN');
    const records = sqlite.prepare(`SELECT id,title,citation_url FROM gazette_extra_records
      WHERE part=? AND language=? AND issue_date=? AND volume=? AND extra_number=? ORDER BY id`);
    const editions = extras.flatMap((extra) => (['en', 'fr'] as const).map((language) => {
      const rows = records.all(extra.part, language, extra.issueDate, extra.volume, extra.extraNumber) as
        { id: string; title: string; citation_url: string }[];
      if (!rows.length) throw new Error(`Missing Gazette Part ${extra.part} ${extra.issueDate} ${language} extra ${extra.extraNumber}.`);
      return { extra, language, rows };
    }));
    const units = editions.reduce((total, edition) => total + edition.rows.length * 2, 0);
    const fixture = await setup(units);
    fixture.env.AUTH_DB = fixture.db;
    fixture.env.GAZETTE_DB = localD1(sqlite, { existingReadTransaction: true });
    fixture.env.GAZETTE_PREVIEW = 'on';
    for (const { extra, language, rows } of editions) {
      for (const row of rows) {
        const query = new URLSearchParams({ part: extra.part, language, editionType: 'extra', topic: row.title,
          since: extra.issueDate, until: extra.issueDate });
        const search = await fixture.send('/api/gazette?' + query);
        expect(search.status).toBe(200);
        const result = GazetteExtraSearchResponseSchema.parse(await search.json());
        expect(result.coverage[0]?.issues).toContainEqual({ issueDate: extra.issueDate, volume: extra.volume,
          extraNumber: extra.extraNumber, recordCount: rows.length });
        expect(result.items).toContainEqual(expect.objectContaining({ id: row.id, editionType: 'extra',
          extraNumber: extra.extraNumber, citationUrl: row.citation_url }));
        const lookup = await fixture.send('/api/gazette/' + encodeURIComponent(row.id));
        expect(lookup.status).toBe(200);
        expect(GazetteExtraLookupResponseSchema.parse(await lookup.json()).item).toMatchObject({
          id: row.id, editionType: 'extra', language, part: extra.part, issueDate: extra.issueDate,
          volume: extra.volume, extraNumber: extra.extraNumber, citationUrl: row.citation_url,
        });
      }
    }
    expect(await fixture.count()).toBe(units);
  }, 30_000);
  it.skipIf(!currentDatabasePath)('reads the current bilingual records through the acquired Gazette database', async () => {
    if (!currentDatabasePath) throw new Error('Set CIVICSIGNAL_GAZETTE_SQLITE to the current local Gazette database.');
    if (!currentReceiptPath) throw new Error('Set CIVICSIGNAL_GAZETTE_RECEIPT to the receipt from sync-current.');
    const fixture = await setup(8);
    const { DatabaseSync } = createRequire(import.meta.url)('node:sqlite') as typeof import('node:sqlite');
    const sqlite = new DatabaseSync(currentDatabasePath, { readOnly: true });
    closed.push(() => sqlite.close());
    const receipt = JSON.parse(readFileSync(currentReceiptPath, 'utf8')) as {
      schemaVersion: number; databasePath: string; editions: Array<{
        part: 'I' | 'II'; language: 'en' | 'fr'; issueDate: string; volume: number;
        issueNumber: number; recordCount: number | null;
      }>;
    };
    expect(receipt.schemaVersion).toBe(1);
    expect(resolve(receipt.databasePath)).toBe(resolve(currentDatabasePath));
    expect(receipt.editions).toHaveLength(4);
    expect(new Set(receipt.editions.map(({ part, language }) => `${part}:${language}`))).toEqual(
      new Set(['I:en', 'I:fr', 'II:en', 'II:fr']));
    for (const edition of receipt.editions) {
      const stored = sqlite.prepare(`SELECT record_count AS recordCount FROM gazette_editions
        WHERE part=? AND language=? AND issue_date=? AND volume=? AND issue_number=?`).get(
        edition.part, edition.language, edition.issueDate, edition.volume, edition.issueNumber) as
        { recordCount: number } | undefined;
      expect(stored?.recordCount).toBe(edition.recordCount);
    }
    fixture.env.AUTH_DB = fixture.db;
    fixture.env.GAZETTE_DB = localD1(sqlite);
    fixture.env.GAZETTE_PREVIEW = 'on';
    for (const edition of receipt.editions) {
      const sample = sqlite.prepare(`SELECT id, title, citation_url AS citationUrl FROM gazette_records
        WHERE part=? AND language=? AND issue_date=? AND volume=? AND issue_number=? ORDER BY id LIMIT 1`).get(
        edition.part, edition.language, edition.issueDate, edition.volume, edition.issueNumber) as {
          id: string; title: string; citationUrl: string;
        } | undefined;
      if (!sample) throw new Error(`The receipt issue has no Part ${edition.part} ${edition.language} record.`);
      const query = new URLSearchParams({ part: edition.part, language: edition.language,
        topic: sample.title, since: edition.issueDate, until: edition.issueDate });
      const search = await fixture.send('/api/gazette?' + query);
      expect(search.status).toBe(200);
      const result = GazetteSearchResponseSchema.parse(await search.json());
      expect(result.coverage.length).toBeLessThanOrEqual(2);
      expect(result.coverage).toHaveLength(1);
      expect(result.coverage[0]?.issues).toContainEqual({ issueDate: edition.issueDate, volume: edition.volume,
        issueNumber: edition.issueNumber, recordCount: edition.recordCount });
      const response = await fixture.send('/api/gazette/' + encodeURIComponent(sample.id));
      expect(response.status).toBe(200);
      expect(GazetteLookupResponseSchema.parse(await response.json()).item)
        .toMatchObject({ id: sample.id, part: edition.part, language: edition.language,
          issueDate: edition.issueDate, citationUrl: sample.citationUrl, redistribution: 'metadata-only' });
    }
    expect(await fixture.count()).toBe(receipt.editions.length * 2);
  });
});

describe('bill committee brief through the Worker', () => {
  it('documents and serves the replay with workspace auth, coverage and usage checks', async () => {
    const fixture = await setup(1);
    const path = '/api/bills/44/1/S-5/brief?language=fr';
    const openapi = await fixture.send(BILL_OPENAPI_PATH, {}, false);
    expect(openapi.status).toBe(200);
    expect((await openapi.json<ReturnType<typeof billTraceOpenApi>>()).paths[BILL_BRIEF_PATH].get.operationId).toBe('getBillCommitteeBrief');
    expect((await fixture.send(path, {}, false)).status).toBe(401);
    expect((await fixture.send(path, { method: 'POST' })).status).toBe(405);
    expect((await fixture.send(path)).status).toBe(501);
    fixture.env.BILL_PREVIEW = 'on';
    expect((await fixture.send(path)).status).toBe(503);
    fixture.env.BILL_DB = fixture.db;
    expect((await fixture.send(path)).status).toBe(503);
    expect((await fixture.send('/api/bills/44/1/s-5/brief')).status).toBe(400);
    expect((await fixture.send(path + '&language=en')).status).toBe(400);
    expect((await fixture.send(path.replace('/44/', '/45/'))).status).toBe(501);
    expect(await fixture.count()).toBe(0);
    replayBillTrace(fixture.sqlite, 'preview/bills/44-1-s-5');
    expect(await publishedEditions(fixture, 'bill-trace')).toHaveLength(2);
    expect(await publishedEditions(fixture, 'freshwater-study')).toHaveLength(2);
    const response = await fixture.send(path);
    expect(response.status).toBe(200);
    const brief = BillBriefSchema.parse(await response.json());
    expect(brief).toMatchObject({ complete: true, language: 'fr', bill: { number: 'S-5' } });
    expect(brief.records.some((record) => record.tally?.yeas === 208)).toBe(true);
    expect(await fixture.count()).toBe(1);
    expect((await fixture.send(path)).status).toBe(429);
  });
});

describe('committee study brief through the Worker', () => {
  it('requires an enabled preview and meters one successful historical lookup', async () => {
    const fixture = await setup(1);
    const path = COMMITTEE_STUDY_BRIEF_PATH + '?language=fr&asOf=2026-05-28';
    expect((await fixture.send(path, {}, false)).status).toBe(401);
    expect((await fixture.send(path, { method: 'POST' })).status).toBe(405);
    expect((await fixture.send(path)).status).toBe(501);
    fixture.env.BILL_PREVIEW = 'on';
    expect((await fixture.send(path + '&asOf=2026-09-25')).status).toBe(400);
    expect(await fixture.count()).toBe(0);
    const response = await fixture.send(path);
    expect(response.status).toBe(200);
    expect(await response.json()).toMatchObject({ language: 'fr', asOf: '2026-05-28' });
    expect(await fixture.count()).toBe(1);
    expect((await fixture.send(path)).status).toBe(429);
  });
});

describe('session committee corpus through the Worker', () => {
  it('publishes discovery and checks authentication, preview state and usage', async () => {
    const fixture = await setup();
    const base = '/api/committees';
    const spec = await fixture.send(base + '/openapi.json', {}, false);
    expect(spec.status).toBe(200);
    expect(await spec.json()).toMatchObject({ paths: { '/api/committees/search': { get: {} } } });
    const path = base + '/45-1?language=en';
    expect((await fixture.send(path, {}, false)).status).toBe(401);
    expect((await fixture.send(path)).status).toBe(501);
    fixture.env.COMMITTEE_CORPUS_PREVIEW = 'on';
    expect((await fixture.send(path)).status).toBe(503);
    fixture.env.COMMITTEE_DB = fixture.db;
    fixture.sqlite.exec(readFileSync('preview/committees/migrations/0001_committee_preview.sql', 'utf8'));
    const response = await fixture.send(path);
    expect(response.status).toBe(200);
    expect(CommitteeCorpusPageSchema.parse(await response.json()).items).toEqual([]);
    expect(await fixture.count()).toBe(1);
  });

  const databasePath = process.env.CIVICSIGNAL_COMMITTEES_D1;
  it.skipIf(!databasePath)('traverses real bilingual committee publications with a workspace key', async () => {
    if (!databasePath) throw new Error('Set CIVICSIGNAL_COMMITTEES_D1 to the local committee D1 database.');
    const fixture = await setup(20);
    const { DatabaseSync } = createRequire(import.meta.url)('node:sqlite') as { DatabaseSync: typeof SqliteDatabase };
    const sqlite = new DatabaseSync(databasePath, { readOnly: true });
    const archive = new DatabaseSync(committeeAcquisitionPath, { readOnly: true });
    closed.push(() => sqlite.close());
    closed.push(() => archive.close());
    sqlite.exec('BEGIN');
    archive.exec('BEGIN');
    fixture.env.COMMITTEE_CORPUS_PREVIEW = 'on';
    fixture.env.COMMITTEE_DB = localD1(sqlite);
    let successful = 0;
    const read = async (path: string) => {
      const response = await fixture.send('/api/committees' + path);
      expect(response.status, path).toBe(200);
      successful++;
      return response.json();
    };
    const cutoff = committeeCutoff(archive);
    expect(committeeCutoff(sqlite)).toBe(cutoff);
    const original = cutoff === originalCommitteeCutoff;
    async function verifyRecord(path: string, id: string, language: 'en' | 'fr') {
      const response = await read(path);
      const expected = archivedCommitteeRecord(archive, id, language);
      expect(response).toMatchObject(expected ? { state: 'found', record: expected } : { state: 'not-found', id, language });
      return response;
    }

    const joint = await verifyRecord('/45-1/joint-regs?language=fr', 'joint-regs', 'fr');
    if (original) expect(joint).toMatchObject({ state: 'found', record: { chamber: 'joint', kind: 'committee', language: 'fr' } });
    const studies = CommitteeCorpusPageSchema.parse(await read('/45-1/house-envi/studies?language=en&limit=1'));
    const later = CommitteeCorpusPageSchema.parse(await read('/45-1/house-envi/studies?language=en&limit=1&offset=1'));
    const firstStudies = archive.prepare(`SELECT id FROM cc_records WHERE session=? AND kind='study'
      AND committee_id='house-envi' AND language='en' ORDER BY id LIMIT 3`).all(committeeSession).map(row => row.id);
    expect(studies.items.map(row => row.id)).toEqual(firstStudies.slice(0, 1));
    expect(later.items.map(row => row.id)).toEqual(firstStudies.slice(1, 2));
    expect(studies.hasMore).toBe(firstStudies.length > 1);
    expect(later.hasMore).toBe(firstStudies.length > 2);
    const report = await verifyRecord('/45-1/documents/house-envi-report-2?language=en&limit=100', 'house-envi-report-2', 'en');
    if (original) expect(report).toMatchObject({ state: 'found', links: expect.arrayContaining([
      expect.objectContaining({ relation: 'government-response' }) ]) });
    for (const [language, term] of [['en', 'water'], ['fr', 'eau']] as const) {
      const page = CommitteeCorpusSearchResponseSchema.parse(await read(
        `/search?session=45-1&committeeId=house-envi&language=${language}&kind=evidence&query=${term}&limit=5`));
      const count = archivedCommitteeEvidenceMatches(archive, language, term);
      expect(page.items).toHaveLength(Math.min(count, 5));
      expect(page.hasMore).toBe(count > 5);
      if (original) expect(page.items.some(hit => hit.text && (language === 'fr' || hit.speaker))).toBe(true);
      for (const hit of page.items) {
        const archived = archivedCommitteeRecord(archive, hit.citation.id, language);
        expect(archived).toMatchObject({ url: hit.citation.url, kind: 'evidence' });
        const passage = archive.prepare(`SELECT location,text,speaker FROM cc_passages
          WHERE session=? AND language=? AND document_id=? AND position=?`)
          .get(committeeSession, language, hit.citation.id, hit.position);
        expect(passage).toMatchObject({ location: hit.location, speaker: hit.speaker });
        if (archived?.metadata.delivery === 'excerpt') expect(hit.text).toBe(String(passage?.text ?? '').slice(0, 400));
      }
    }

    const brief = '/45-1/documents/senate-soci-submission-7ac33f1fab2a138082b2997a';
    const briefId = 'senate-soci-submission-7ac33f1fab2a138082b2997a';
    const submission = await verifyRecord(brief + '?language=en&limit=100', briefId, 'en');
    if (original) expect(submission).toMatchObject({ state: 'found', record: { metadata: { organization: 'Digital Research Alliance of Canada' } },
      links: expect.arrayContaining([expect.objectContaining({ id: 'senate-soci-study-soci-s-5', direction: 'parent' })]) });
    const study = await verifyRecord('/45-1/senate-soci/studies/senate-soci-study-soci-s-5?language=en',
      'senate-soci-study-soci-s-5', 'en');
    if (original) expect(study).toMatchObject({ state: 'found', record: { title: expect.stringContaining('S-5'), kind: 'study' } });
    const passages = archive.prepare(`SELECT position,location FROM cc_passages WHERE session=? AND document_id=?
      AND language='en' ORDER BY position LIMIT 2`).all(committeeSession, briefId);
    for (const offset of [0, 1]) {
      const page = await read(brief + `/passages?language=en&limit=1&offset=${offset}`);
      expect(page).toMatchObject(archivedCommitteeRecord(archive, briefId, 'en')
        ? { state: 'found', items: passages.slice(offset, offset + 1).map(passage => ({ ...passage, text: null })) }
        : { state: 'not-found', id: briefId });
    }
    const minutes = await verifyRecord('/45-1/documents/house-secu-minutes-12?language=fr', 'house-secu-minutes-12', 'fr');
    if (original) expect(minutes).toMatchObject({ state: 'found', record: { status: 'unavailable', metadata: { reason: 'HTTP 404' } } });
    const coverage = CommitteeCorpusCoverageSchema.parse(await read('/coverage?session=45-1&committeeId=house-envi&language=en&limit=1'));
    const counts = archivedCommitteeCoverage(archive);
    expect(coverage.cutoff).toBe(cutoff);
    expect(coverage.counts).toMatchObject(counts);
    expect(coverage.outstanding.total).toBe(counts.filter(row =>
      ['stored', 'pending', 'unavailable', 'removed'].includes(String(row.status)))
      .reduce((total, row) => total + Number(row.count), 0));
    expect(await fixture.count()).toBe(successful);
  }, 30_000);
});

describe('source change feeds through authenticated Worker routes', () => {
  const sources = [
    { source: 'gazette', path: '/api/gazette/changes', directory: 'gazette', file: 'part-i-en.html',
      cli: 'gazette-local', replay: 'replay', topic: 'export control', original: 'Export Control List' },
    { source: 'house', path: '/api/debates/house/changes', directory: 'hansard', file: 'sitting-en.xml',
      cli: 'hansard-local', replay: 'replay-week', topic: 'housing regulation', original: 'housing regulation' },
    { source: 'senate', path: '/api/debates/senate/changes', directory: 'senate-hansard', file: 'issue-en.html',
      cli: 'hansard-local', replay: 'replay-senate-week', topic: 'rail connection', original: 'rail connection' },
  ] as const;

  it.each(sources)('resumes the $source watch when a corrected edition loses its original term', async (source) => {
    const fixture = await setup(source.source === 'gazette' ? 3 : 4);
    const query = new URLSearchParams({ language: 'en', topic: source.topic, limit: '1' });
    const path = source.path + '?' + query;
    expect((await fixture.send(path, {}, false)).status).toBe(401);
    expect((await fixture.send(path)).status).toBe(501);
    expect((await fixture.send(path, { method: 'POST' })).status).toBe(405);

    const dir = mkdtempSync(join(tmpdir(), 'civicsignal-feed-http-'));
    closed.push(() => rmSync(dir, { recursive: true, force: true }));
    const input = join(dir, 'fixtures');
    cpSync(join('test/fixtures', source.directory), input, { recursive: true });
    const file = join(dir, 'preview.sqlite');
    const replay = () => execFileSync('bun', ['--no-env-file', 'scripts/' + source.cli + '.ts', source.replay, file, join(input, 'week.json')]);
    replay();
    const { DatabaseSync } = createRequire(import.meta.url)('node:sqlite') as { DatabaseSync: typeof SqliteDatabase };
    const sqlite = new DatabaseSync(file, { readOnly: true });
    closed.unshift(() => sqlite.close());
    fixture.env.AUTH_DB = fixture.db;
    if (source.source === 'gazette') {
      fixture.env.GAZETTE_PREVIEW = 'on';
      fixture.env.GAZETTE_DB = localD1(sqlite);
    } else {
      fixture.env.HANSARD_PREVIEW = 'on';
      fixture.env.CIVIC_DB = localD1(sqlite);
    }
    expect((await publishedEditions(fixture, source.source + '-changes')).some(e => e.observedAt && e.latestRecordDate)).toBe(true);
    const scopedPath = path + (source.source === 'gazette' ? '&workspace=customer_kept' : '');
    if (source.source === 'gazette') {
      expect(await publishedEditions(fixture, 'canada-gazette')).toHaveLength(4);
      const mismatch = await fixture.send(path + '&workspace=another-workspace');
      expect(mismatch.status).toBe(403);
      expect(ErrorEnvelopeSchema.parse(await mismatch.json())).toMatchObject({ code: 'WORKSPACE_MISMATCH' });
      expect((await fixture.send(scopedPath + '&workspace=customer_kept')).status).toBe(400);
      expect((await fixture.send(path + '&workspace=')).status).toBe(400);
      expect((await fixture.send(`${path}&workspace=${'x'.repeat(161)}`)).status).toBe(400);
    } else {
      expect((await fixture.send(path + '&workspace=customer_kept')).status).toBe(200);
    }
    expect([...new Set(fixture.names)]).toEqual(source.source === 'gazette' ? [] : ['customer:customer_kept']);
    const poll = async (cursor?: string, url = scopedPath) => {
      const response = await fixture.send(url + (cursor ? '&cursor=' + encodeURIComponent(cursor) : ''));
      expect(response.status).toBe(200);
      return SourceFeedResponseSchema.parse(await response.json());
    };
    const baseline = await poll();
    expect(baseline.scope).toMatchObject({ source: source.source, language: 'en' });
    expect(baseline.events).toMatchObject([{ kind: 'added', matches: { before: false, after: true } }]);
    const changedFile = join(input, source.file);
    const initial = readFileSync(changedFile, 'utf8');
    expect(initial).toContain(source.original);
    writeFileSync(changedFile, initial.replace(source.original, 'revised subject'));
    replay();
    const corrected = await poll(baseline.nextCursor);
    expect(corrected.events).toMatchObject([{ kind: 'corrected', recordId: baseline.events[0]?.recordId,
      citationUrl: baseline.events[0]?.citationUrl, matches: { before: true, after: false } }]);
    replay();
    expect(await poll(corrected.nextCursor, path)).toMatchObject({ events: [], hasMore: false, nextCursor: corrected.nextCursor });
    expect((await fixture.send(path)).status).toBe(429);
    expect(await fixture.count()).toBe(source.source === 'gazette' ? 3 : 4);
  }, 30_000);
});

describe('HTTP and MCP access and metering', () => {
  it.each(['supported', 'outside', 'clarify', 'recovered', 'invalid'] as const)('runs opt-in hybrid scope and evidence through the HTTP route (%s)', async (outcome) => {
    const fixture = await setup();
    const revision = 'f'.repeat(40);
    const text = 'Le Conseil peut convoquer des témoins et leur ordonner de témoigner aux audiences.';
    fixture.sqlite.prepare('UPDATE corpus_state SET commit_sha = ?, parser_version = ?').run(revision, 'statutes-v2');
    fixture.sqlite.prepare(`INSERT INTO statute_sections(id,corpus_id,act,citation,section,status,text,source_url,jurisdiction,in_force,language,heading)
      VALUES('acts-fr-board','statutes-canada','Code canadien du travail','L-2','16','in-force',?,'https://laws-lois.justice.gc.ca/fr/lois/L-2/section-16.html','CA',1,'fr','Pouvoirs du Conseil')`).run(text);
    const bytes = new TextEncoder().encode(JSON.stringify([{ id: 'acts-fr-board', heading: 'Pouvoirs du Conseil', lead: text }])).buffer;
    const range = { offset: 0, length: bytes.byteLength };
    const catalog = { revision: `${revision}:statutes-v2`, labourParts: { 'fr:16': 'PARTIE I Relations du travail' },
      instruments: [{ title: 'Code canadien du travail', citation: 'L-2', language: 'fr', ...range }] };
    const read = vi.fn(async (path: string) => path.endsWith('catalog.json') ? { size: 150, json: async () => catalog }
      : { size: bytes.byteLength, range, arrayBuffer: async () => bytes });
    fixture.env.CORPORA = { get: read } as unknown as R2Bucket;
    fixture.env.HYBRID_SEARCH = 'on';
    fixture.env.SEARCH_ZEN_KEY = 'fixture-search-key';
    fixture.env.ENCODER_TOKEN = 'fixture-encoder-key';
    fixture.env.ENCODER_SERVICE = { async fetch() { return Response.json({ vectors: [Array(768).fill(0.1)] }); } };
    const vector = vi.fn(async () => ({ matches: [] }));
    fixture.env.VECTORIZE = { query: vector };
    let evidenceCalls = 0;
    const provider = vi.spyOn(globalThis, 'fetch').mockImplementation(async (_input, init) => {
      const user = JSON.parse(JSON.parse(String(init?.body)).messages[1].content);
      if (user.passages) evidenceCalls++;
      const decision = user.passages ? {
        status: 'supported', candidate: 1, quote: outcome === 'invalid' || (outcome === 'recovered' && evidenceCalls === 1)
          ? 'Un extrait inventé ne passe pas la vérification.' : text,
      } : outcome === 'outside' ? { action: 'outside' } : { action: 'search', act: 'Code canadien du travail', phrase: 'pouvoirs du Conseil' };
      if (user.passages) expect(user.passages[0].statutoryPart).toBe('PARTIE I Relations du travail');
      return Response.json(providerText('openai', JSON.stringify(decision)));
    });
    const exact = await fixture.send('/api/statutes?act=Test+Act&section=1');
    expect(exact.status).toBe(200);
    expect(provider).not.toHaveBeenCalled();
    const topic = outcome === 'clarify' ? 'Qui décide si mon poste peut faire partie d’une unité de négociation?'
      : 'Quels sont les pouvoirs du Conseil canadien des relations industrielles selon le Code canadien du travail?';
    const response = await fixture.send('/api/statutes?language=fr&topic=' + encodeURIComponent(topic));
    expect(vector.mock.calls).toMatchObject([[expect.any(Array), { topK: 20, filter: { language: 'fr' } }]]);
    const body = await response.json() as { retrieval: unknown; items: { id: string }[] };
    // A supported decision with an invented quote is refused, not a provider failure.
    expect(response.status).toBe(200);
    const supported = outcome === 'supported' || outcome === 'recovered';
    const retried = outcome === 'recovered' || outcome === 'invalid';
    expect(body.retrieval).toMatchObject([{ mode: 'hybrid', decision: supported ? 'answer' : 'refuse' }]);
    if (outcome === 'invalid') expect(body.retrieval).toMatchObject([{ hybrid: { scope: 'insufficient', evidenceUnverified: true } }]);
    expect(evidenceCalls).toBe(outcome === 'outside' || outcome === 'clarify' ? 0 : 1 + Number(retried));
    expect(provider).toHaveBeenCalledTimes(1 + evidenceCalls);
    if (supported) {
      expect(body.items[0].id).toBe('acts-fr-board');
      expect(await fixture.count()).toBe(2); // One unit each for the exact lookup and the hybrid search.
    }
    if (retried) {
      expect(body.retrieval).toMatchObject([{ hybrid: { evidenceRetry: true } }]);
    }
    if (outcome === 'outside') expect(body.items).toEqual([]);
    if (outcome === 'clarify') expect(body.retrieval).toMatchObject([{ hybrid: { scope: 'clarify', evidence: false } }]);
    // A refused retrieval is a completed request and is metered like any other refusal;
    // the old 502 was not. One unit each for the exact lookup and the hybrid search.
    if (outcome === 'invalid') expect(await fixture.count()).toBe(2);
  });

  it.each([
    { name: 'interpretation', topic: 'Quels pouvoirs possède une autorité fédérale?', score: 0.5, calls: 1, evidenceCalls: 0,
      status: 200, items: [] as string[], rows: 'not-called',
      retrieval: { mode: 'vector-floor', fallback: true, decision: 'refuse', hybrid: { scope: 'insufficient', interpretation: false, evidence: false } } },
    { name: 'evidence', topic: 'Quels sont les pouvoirs du Conseil canadien des relations industrielles selon le Code canadien du travail?',
      score: 0.9, calls: 2, evidenceCalls: 1, status: 502, items: [] as string[], rows: 'ok',
      retrieval: { mode: 'hybrid', fallback: false, decision: 'error', hybrid: { scope: 'insufficient', interpretation: true, evidence: false, evidenceFailure: 'upstream-http' } } },
    { name: 'retry', topic: 'Quels sont les pouvoirs du Conseil canadien des relations industrielles selon le Code canadien du travail?',
      score: 0.9, calls: 3, evidenceCalls: 2, status: 502, items: [] as string[], rows: 'ok',
      retrieval: { mode: 'hybrid', decision: 'error', hybrid: { scope: 'insufficient', interpretation: true, evidence: true, evidenceRetry: true, evidenceFailure: 'upstream-http' } } },
  ] as const)('keeps the fallback only before evidence runs ($name provider failure)', async (scenario) => {
    const fixture = await setup();
    const revision = 'f'.repeat(40);
    const text = 'Le Conseil peut convoquer des témoins et leur ordonner de témoigner aux audiences.';
    fixture.sqlite.prepare('UPDATE corpus_state SET commit_sha = ?, parser_version = ?').run(revision, 'statutes-v2');
    fixture.sqlite.prepare(`INSERT INTO statute_sections(id,corpus_id,act,citation,section,status,text,source_url,jurisdiction,in_force,language,heading)
      VALUES('acts-fr-board','statutes-canada','Code canadien du travail','L-2','16','in-force',?,'https://laws-lois.justice.gc.ca/fr/lois/L-2/section-16.html','CA',1,'fr','Pouvoirs du Conseil')`).run(text);
    const bytes = new TextEncoder().encode(JSON.stringify([{ id: 'acts-fr-board', heading: 'Pouvoirs du Conseil', lead: text }])).buffer;
    const range = { offset: 0, length: bytes.byteLength };
    const catalog = { revision: `${revision}:statutes-v2`, labourParts: { 'fr:16': 'PARTIE I Relations du travail' },
      instruments: [{ title: 'Code canadien du travail', citation: 'L-2', language: 'fr', ...range }] };
    fixture.env.CORPORA = { get: vi.fn(async (path: string) => path.endsWith('catalog.json') ? { size: 150, json: async () => catalog }
      : { size: bytes.byteLength, range, arrayBuffer: async () => bytes }) } as unknown as R2Bucket;
    fixture.env.HYBRID_SEARCH = 'on';
    fixture.env.SEARCH_ZEN_KEY = 'fixture-search-key';
    fixture.env.ENCODER_TOKEN = 'fixture-encoder-key';
    fixture.env.ENCODER_SERVICE = { async fetch() { return Response.json({ vectors: [Array(768).fill(0.1)] }); } };
    fixture.sqlite.prepare(`INSERT INTO statute_sections(id,corpus_id,act,citation,section,status,text,source_url,jurisdiction,in_force,language,heading)
      VALUES('acts-fr-below','statutes-canada','Code canadien du travail','L-2','17','in-force','Une disposition non pertinente.','https://laws-lois.justice.gc.ca/fr/lois/L-2/section-17.html','CA',1,'fr','Autre disposition')`).run();
    const vector = vi.fn(async () => ({ matches: [
      { id: 'acts-fr-board', score: scenario.score },
      { id: 'acts-fr-below', score: 0.4 },
    ] }));
    fixture.env.VECTORIZE = { query: vector };
    let evidenceCalls = 0;
    const provider = vi.spyOn(globalThis, 'fetch').mockImplementation(async (_input, init) => {
      const user = JSON.parse(JSON.parse(String(init?.body)).messages[1].content);
      if (!user.passages && scenario.name === 'interpretation') return new Response(null, { status: 503 });
      if (user.passages) {
        evidenceCalls++;
        if (scenario.name === 'evidence' || (scenario.name === 'retry' && evidenceCalls === 2)) {
          return new Response(null, { status: 503 });
        }
      }
      const decision = user.passages
        ? { status: 'supported', candidate: 1, quote: scenario.name === 'retry' ? 'An invented quote cannot support this passage.' : text }
        : { action: 'search', act: 'Code canadien du travail', phrase: 'pouvoirs du Conseil' };
      return Response.json(providerText('openai', JSON.stringify(decision)));
    });
    const response = await fixture.send('/api/statutes?language=fr&topic=' + encodeURIComponent(scenario.topic));
    const body = await response.json() as { retrieval: unknown[]; items?: { id: string }[] };
    expect(response.status).toBe(scenario.status);
    expect(body.retrieval).toHaveLength(1);
    expect(body.retrieval).toMatchObject([{
      policy: 'vectorize:hybrid-scope-evidence-v2', preRefusalTopScore: scenario.score,
      providers: { rows: scenario.rows }, ...scenario.retrieval,
    }]);
    if (scenario.status === 200) expect(body.items?.map(({ id }) => id)).toEqual(scenario.items);
    expect(provider).toHaveBeenCalledTimes(scenario.calls);
    expect(evidenceCalls).toBe(scenario.evidenceCalls);
    expect(vector).toHaveBeenCalledTimes(1);
  });

  it.each([
    { name: 'a spent decision budget', arrival: 4999.5, status: 200, evidenceCalls: 1, items: [] as string[],
      retrieval: { mode: 'hybrid', fallback: false, decision: 'refuse', hybrid: { evidence: true, evidenceFailure: 'timeout', scope: 'insufficient' } } },
    // An unmatched quote after the retry is an unverifiable answer, refused with a reason, not a provider failure.
    { name: 'an unmatched quote with retry budget', arrival: 0, status: 200, evidenceCalls: 2, items: [] as string[],
      retrieval: { mode: 'hybrid', decision: 'refuse', hybrid: { evidence: true, evidenceRetry: true, evidenceUnverified: true, scope: 'insufficient' } } },
  ] as const)('separates evidence budget exhaustion from provider failure ($name)', async (scenario) => {
    const fixture = await setup();
    const revision = 'f'.repeat(40);
    const text = 'Le Conseil peut convoquer des témoins et leur ordonner de témoigner aux audiences.';
    fixture.sqlite.prepare('UPDATE corpus_state SET commit_sha = ?, parser_version = ?').run(revision, 'statutes-v2');
    fixture.sqlite.prepare(`INSERT INTO statute_sections(id,corpus_id,act,citation,section,status,text,source_url,jurisdiction,in_force,language,heading)
      VALUES('acts-fr-board','statutes-canada','Code canadien du travail','L-2','16','in-force',?,'https://laws-lois.justice.gc.ca/fr/lois/L-2/section-16.html','CA',1,'fr','Pouvoirs du Conseil')`).run(text);
    const bytes = new TextEncoder().encode(JSON.stringify([{ id: 'acts-fr-board', heading: 'Pouvoirs du Conseil', lead: text }])).buffer;
    const range = { offset: 0, length: bytes.byteLength };
    const catalog = { revision: `${revision}:statutes-v2`, labourParts: { 'fr:16': 'PARTIE I Relations du travail' },
      instruments: [{ title: 'Code canadien du travail', citation: 'L-2', language: 'fr', ...range }] };
    fixture.env.CORPORA = { get: vi.fn(async (path: string) => path.endsWith('catalog.json') ? { size: 150, json: async () => catalog }
      : { size: bytes.byteLength, range, arrayBuffer: async () => bytes }) } as unknown as R2Bucket;
    fixture.env.HYBRID_SEARCH = 'on';
    fixture.env.SEARCH_ZEN_KEY = 'fixture-search-key';
    fixture.env.ENCODER_TOKEN = 'fixture-encoder-key';
    fixture.env.ENCODER_SERVICE = { async fetch() { return Response.json({ vectors: [Array(768).fill(0.1)] }); } };
    fixture.env.VECTORIZE = { query: vi.fn(async () => ({ matches: [{ id: 'acts-fr-board', score: 0.9 }] })) };
    let clock = 0;
    vi.spyOn(performance, 'now').mockImplementation(() => clock);
    let evidenceCalls = 0;
    vi.spyOn(globalThis, 'fetch').mockImplementation(async (_input, init) => {
      const user = JSON.parse(JSON.parse(String(init?.body)).messages[1].content);
      const decision = user.passages
        ? { status: 'supported', candidate: 1, quote: 'Un extrait inventé ne passe pas la vérification.' }
        : { action: 'search', act: 'Code canadien du travail', phrase: 'pouvoirs du Conseil' };
      if (user.passages) { evidenceCalls++; clock = scenario.arrival; }
      return Response.json(providerText('openai', JSON.stringify(decision)));
    });
    const topic = 'Quels sont les pouvoirs du Conseil canadien des relations industrielles selon le Code canadien du travail?';
    const response = await fixture.send('/api/statutes?language=fr&topic=' + encodeURIComponent(topic));
    const body = await response.json() as { retrieval: unknown[]; items?: { id: string }[] };
    expect(response.status).toBe(scenario.status);
    expect(body.retrieval).toMatchObject([scenario.retrieval]);
    expect(evidenceCalls).toBe(scenario.evidenceCalls);
    expect(body.items ?? []).toEqual(scenario.items);
  });

  it('holds the last workspace unit before the caller-paid provider starts', async () => {
    const fixture = await setup(1);
    let providerStarted!: () => void;
    const started = new Promise<void>((resolve) => { providerStarted = resolve; });
    let finishProvider!: () => void;
    const finish = new Promise<void>((resolve) => { finishProvider = resolve; });
    const provider = vi.spyOn(globalThis, 'fetch').mockImplementation(async () => {
      providerStarted();
      await finish;
      return Response.json(providerText('openai', '[Test Act](https://example.test/act/1)'));
    });
    const chat = () => fixture.send('/api/chat', {
      method: 'POST',
      headers: { 'Content-Type': 'application/json', 'X-CivicSignal-BYOK-Provider': 'openai', 'X-CivicSignal-BYOK-Key': 'fixture-only' },
      body: JSON.stringify({ topic: 'Test Act section 1', messages: [{ role: 'user', content: 'Give the citation.' }] }),
    });

    const first = chat();
    try {
      await started;
      const second = await chat();
      expect(second.status).toBe(429);
      const lookup = await fixture.send('/api/statutes?act=Test+Act&section=1');
      expect(lookup.status).toBe(429);
      expect(await fixture.count()).toBe(0);
      expect(provider).toHaveBeenCalledTimes(1);
    } finally {
      finishProvider();
    }
    expect((await first).status).toBe(200);
    expect(await fixture.count()).toBe(1);
  });

  it('hides discovery and refuses corpus reads during an open publication', async () => {
    const fixture = await setup();
    fixture.sqlite.exec(`INSERT INTO corpus_publication_guard(corpus_id,generation,target_commit,target_date)
      VALUES('statutes-canada',1,'next-revision','2026-10-23')`);
    const vector = vi.fn(async () => ({ matches: [] }));
    fixture.env.VECTORIZE = { query: vector };

    for (const path of ['/api/statutes?act=Test+Act&section=1', '/api/brief?topic=leave', '/api/changes?after=7']) {
      const response = await fixture.send(path);
      expect(response.status).toBe(503);
      expect(await response.json()).toMatchObject({ code: 'RETRIEVAL_UNAVAILABLE' });
    }
    const match = await fixture.send('/api/match', {
      method: 'POST', body: JSON.stringify({ vector: Array(768).fill(0.1) }),
    });
    expect(match.status).toBe(503);
    const capabilities = await fixture.send('/.well-known/civicsignal.json', {}, false);
    const capabilityBody = await capabilities.text();
    const capability = JSON.parse(capabilityBody) as { endpoints: { path: string }[] };
    expect(capability.endpoints.map((endpoint) => endpoint.path)).toEqual(HYDAT_ENDPOINTS.map((endpoint) => endpoint.path));
    expect(capability).toMatchObject({ mcp: { tools: [{ name: 'list_publication_pipelines' }] } });
    for (const path of ['/api/workspace/feed', '/api/workspace/related', '/api/workspace/record'])
      expect(capabilityBody).not.toContain(path);
    expect(await (await fixture.rpc('tools/list')).text()).not.toContain('cite_provision');
    expect(vector).not.toHaveBeenCalled();
    expect(await fixture.count()).toBe(0);
  });

  it('discards a semantic result when the generation changes during the request', async () => {
    const fixture = await setup();
    const vector = vi.fn(async () => {
      fixture.sqlite.exec(`INSERT INTO corpus_publication_guard(corpus_id,generation)
        VALUES('statutes-canada',1)`);
      fixture.sqlite.exec("UPDATE statute_sections SET text='New generation text' WHERE id='acts-en-one'");
      return { matches: [{ id: 'acts-en-one', score: 0.9 }] };
    });
    fixture.env.VECTORIZE = { query: vector };
    fixture.env.ENCODER_TOKEN = 'synthetic-local-only';
    fixture.env.ENCODER_SERVICE = { async fetch() { return Response.json({ vectors: [Array(768).fill(0.1)] }); } };
    const crossed = await fixture.send('/api/statutes?topic=leave');
    expect(crossed.status).toBe(503);
    const body = await crossed.json();
    expect(body).toMatchObject({ code: 'RETRIEVAL_UNAVAILABLE' });
    expect(body).not.toHaveProperty('items');
    expect(await fixture.count()).toBe(0);
    expect(vector).toHaveBeenCalledTimes(1);

    const settled = await fixture.send('/api/statutes?act=Test+Act&section=1');
    expect(settled.status).toBe(200);
    expect(await settled.text()).toContain('New generation text');
    expect(await fixture.count()).toBe(1);
  });

  it('serves and meters a semantic answer when the cache read fails', async () => {
    const fixture = await setup();
    const get = vi.fn(async () => { throw new Error('private-cache-error'); });
    const put = vi.fn(async () => {});
    const vector = vi.fn(async () => ({ matches: [{ id: 'acts-en-one', score: 0.9 }] }));
    fixture.env.CIVIC_CACHE = { get, put } as unknown as KVNamespace;
    fixture.env.VECTORIZE = { query: vector };
    fixture.env.ENCODER_TOKEN = 'synthetic-local-only';
    fixture.env.ENCODER_SERVICE = { async fetch() { return Response.json({ vectors: [Array(768).fill(0.1)] }); } };

    const response = await fixture.send('/api/statutes?topic=test+rule&language=en');
    expect(response.status).toBe(200);
    const body = await response.json();
    expect(body).toMatchObject({
      items: [{ id: 'acts-en-one', citationUrl: 'https://example.test/act/1' }],
      retrieval: [{ decision: 'answer', cache: 'miss', cacheFailure: 'read' }],
    });
    expect(JSON.stringify(body)).not.toContain('private-cache-error');
    expect(await fixture.count()).toBe(1);
    expect(get).toHaveBeenCalledTimes(1);
    expect(vector).toHaveBeenCalledTimes(1);
    expect(put).not.toHaveBeenCalled();
  });

  it('refuses a cached answer with conflicting shared-text byte contracts before billing', async () => {
    const fixture = await setup(), storage = memoryTextBucket();
    vi.spyOn(console, 'error').mockImplementation(() => {});
    const original = fixture.sqlite.prepare('SELECT * FROM statute_sections WHERE id=?').get('acts-en-one')!;
    const text = String(original.text);
    for (const id of ['acts-en-one', 'acts-en-two']) {
      const row = { ...original, id };
      const hash = rowFingerprintWithText(row, text);
      if (id !== original.id) fixture.sqlite.prepare(`INSERT INTO statute_sections
        (id,corpus_id,act,citation,section,status,text,source_url,jurisdiction,in_force,language)
        SELECT ?,corpus_id,act,citation,section,status,text,source_url,jurisdiction,in_force,language FROM statute_sections WHERE id=?`).run(id, original.id);
      fixture.sqlite.prepare('UPDATE statute_sections SET text_hash=?,text=? WHERE id=?').run(hash, '', id);
      const artifact = await prepareProvisionText({ rowId: id, corpusId: 'statutes-canada', rowFingerprint: hash, text });
      await writeImmutableProvisionText(storage.bucket, artifact);
      await fixture.db.prepare(UPSERT_TEXT_REFERENCE_SQL).bind(...textReferenceBindings(artifact.reference)).run();
    }
    fixture.sqlite.prepare('UPDATE corpus_state SET row_count=2 WHERE corpus_id=?').run('statutes-canada');
    fixture.env.CORPUS_TEXT_MODE = 'r2';
    fixture.env.CORPORA = storage.bucket as unknown as R2Bucket;
    const vector = vi.fn(async () => ({ matches: [] })), encoder = vi.fn(async () => Response.json({ vectors: [] }));
    fixture.env.VECTORIZE = { query: vector };
    fixture.env.ENCODER_TOKEN = 'synthetic-local-only';
    fixture.env.ENCODER_SERVICE = { fetch: encoder };
    fixture.env.CIVIC_CACHE = { get: async () => ({ decision: 'answer', anyRelevant: 1, order: ['acts-en-one', 'acts-en-two'] }),
      put: async () => {} } as unknown as KVNamespace;
    const route = '/api/statutes?topic=shared+test+rule&language=en&limit=2', before = storage.reads();
    const valid = await fixture.send(route);
    expect(valid.status).toBe(200);
    expect(await fixture.count()).toBe(1);
    expect(storage.reads() - before).toBe(1);
    fixture.sqlite.prepare('UPDATE statute_text_refs SET bytes=bytes+1 WHERE row_id=?').run('acts-en-two');
    const failed = await fixture.send(route), body = await failed.json();
    expect(failed.status).toBe(502);
    expect(body).toMatchObject({ code: 'UPSTREAM_UNAVAILABLE', retrieval: [expect.objectContaining({ cache: 'hit', decision: 'error',
      scoreSource: 'none', providers: { encoder: 'not-called', vector: 'not-called', reranker: 'disabled', rows: 'error' } })] });
    expect(await fixture.count()).toBe(1);
    expect(vector).not.toHaveBeenCalled(); expect(encoder).not.toHaveBeenCalled();
  });

  it.each([
    { model: 'claude-haiku-4-5', mode: 'messages', endpoint: 'https://opencode.ai/inference/anthropic/v1/messages' },
    { model: 'deepseek-v4.1-flash', mode: 'completions', endpoint: 'https://opencode.ai/inference/openai/v1/chat/completions' },
  ])('routes one authenticated Zen $model chat through retrieval, generation and shared usage', async ({ model, mode, endpoint }) => {
    const fixture = await setup();
    const send = vi.spyOn(globalThis, 'fetch').mockImplementation(async (input, init) => {
      expect(String(input)).toBe(endpoint);
      expect(init?.redirect).toBe('manual');
      expect(new Headers(init?.headers).get('authorization')).toBe('Bearer fixture-zen-generation-key');
      const body = JSON.parse(String(init?.body));
      expect(body.model).toBe(model);
      expect(body.max_tokens).toBe(128);
      const system = mode === 'messages' ? body.system : body.messages[0]?.content;
      expect(system).toContain('A verified test provision.');
      expect(system).toContain('https://example.test/act/1');
      expect(String(init?.body)).not.toContain('fixture-zen-generation-key');
      const answer = 'Test Act section 1: https://example.test/act/1';
      return Response.json(mode === 'messages' ? { content: [{ type: 'text', text: answer }] }
        : { choices: [{ message: { content: answer } }] });
    });
    const request = { method: 'POST', headers: { 'content-type': 'application/json',
      'x-civicsignal-byok-provider': 'opencode-zen', 'x-civicsignal-byok-key': 'fixture-zen-generation-key' },
      body: JSON.stringify({ provider: 'opencode-zen', ...(mode === 'completions' ? { model } : {}), topic: 'Test Act section 1', maxTokens: 128,
        messages: [{ role: 'user', content: 'Give the cited statute name and its link.' }] }) };
    expect((await fixture.send('/api/chat', request, false)).status).toBe(401);
    expect(send).not.toHaveBeenCalled();expect(await fixture.count()).toBe(0);
    const response = await fixture.send('/api/chat', request);
    expect(response.status).toBe(200);
    const body = await response.json() as Record<string, unknown>;
    expect(body).toMatchObject({ provider: 'opencode-zen', model,
      answer: 'Test Act section 1: https://example.test/act/1', cited: [expect.objectContaining({ corpusId: 'statutes-canada', redistribution: 'open' })] });
    expect(body.retrieval).toEqual([expect.objectContaining({ corpusId: 'statutes-canada', mode: 'exact' })]);
    expect(JSON.stringify(body)).not.toContain('fixture-zen-generation-key');
    expect(send).toHaveBeenCalledTimes(1);expect(await fixture.count()).toBe(1);
    expect(new Set(fixture.names)).toEqual(new Set(['customer:customer_kept']));
  });
  it('meters chat follow-ups once and honours an explicit change of topic', async () => {
    const fixture = await setup();
    const citationUrl = 'https://example.test/act/1';
    const generate = vi.spyOn(globalThis, 'fetch').mockImplementation(async (input) => {
      expect(String(input)).toBe(generationEndpoints.openai);
      return Response.json(providerText('openai', `See ${citationUrl}`));
    });
    const messages = [
      { role: 'user', content: 'What does section 1 of the Test Act say?' },
      { role: 'assistant', content: 'We were discussing section 12.' },
      { role: 'user', content: 'And how long is it?' },
    ];
    const send = (topic?: string) => fixture.send('/api/chat', {
      method: 'POST',
      headers: { 'content-type': 'application/json', 'x-civicsignal-byok-provider': 'openai',
        'x-civicsignal-byok-key': 'fixture-only' },
      body: JSON.stringify({ messages, topic }),
    });
    const implicit = await send();
    expect(implicit.status).toBe(200);
    expect(await implicit.json()).toMatchObject({ cited: [expect.objectContaining({ citationUrl })],
      retrieval: [expect.objectContaining({ mode: 'exact' })] });
    expect(generate).toHaveBeenCalledTimes(1);
    expect(await fixture.count()).toBe(1);

    const explicit = await send('Test Act section 99');
    expect(explicit.status).toBe(200);
    expect(await explicit.json()).toMatchObject({ cited: [], generation: { status: 'skipped', reason: 'no-retrieved-material' } });
    expect(generate).toHaveBeenCalledTimes(1);
    expect(await fixture.count()).toBe(2);
  });
  it.each([{ provider: 'google' }, { model: 'gpt-4.1-mini' }])('refuses unsupported Zen routing before generation or billing', async (change) => {
    const fixture = await setup(),send = vi.spyOn(globalThis, 'fetch');
    const response = await fixture.send('/api/chat', { method: 'POST', headers: { 'content-type': 'application/json',
      'x-civicsignal-byok-provider': 'opencode-zen', 'x-civicsignal-byok-key': 'fixture-zen-generation-key' },
      body: JSON.stringify({ provider: 'opencode-zen', topic: 'Test Act section 1', maxTokens: 128,
        messages: [{ role: 'user', content: 'Give the cited statute name and its link.' }], ...change }) });
    expect(response.status).toBe(400);expect(send).not.toHaveBeenCalled();expect(await fixture.count()).toBe(0);
  });
  it.each(generationProviders.flatMap(provider=>(['http401','http429','http503','transport','json','shape','body-limit','fetch-timeout','body-timeout'] as const).map(kind=>({provider,kind}))))('reports safe $provider $kind generation failure at the Worker HTTP/metering boundary',async({provider,kind})=>{
    const fixture=await setup(),key='fixture-generation-key-must-stay-private',prompt='fixture-private-prompt',detail='fixture-private-upstream-detail';
    const logs=vi.spyOn(console,'error').mockImplementation(()=>{});
    let started!:()=>void;const sent=new Promise<void>(resolve=>{started=resolve;});
    const timeout=kind.endsWith('timeout');if(timeout)vi.useFakeTimers();
    const send=vi.spyOn(globalThis,'fetch').mockImplementation(async(input,init)=>{
      expect(String(input)).toBe(generationEndpoints[provider]);expect(init?.method).toBe('POST');expect(init?.redirect).toBe('manual');started();
      if(kind==='fetch-timeout')return new Promise<Response>(()=>{});
      if(kind==='body-timeout')return new Response(new ReadableStream<Uint8Array>({start(){},cancel(){}}));
      if(kind.startsWith('http'))return new Response(key+' '+prompt+' '+detail,{status:Number(kind.slice(4))});
      if(kind==='transport')throw new Error(key+' '+prompt+' '+detail);
      if(kind==='json')return new Response(key+' '+prompt+' '+detail);
      if(kind==='body-limit')return new Response('x'.repeat(256*1024+1));
      return Response.json(provider==='openai'?{choices:[{message:{content:{private:detail}}}]}:provider==='google'?{candidates:[{content:{parts:{private:detail}}}]}:{content:{private:detail}});
    });
    try{
      const pending=fixture.send('/api/chat',{method:'POST',headers:{'content-type':'application/json','x-civicsignal-byok-provider':provider,'x-civicsignal-byok-key':key},
        body:JSON.stringify({provider,topic:'Test Act section 1',maxTokens:128,messages:[{role:'user',content:prompt}]})});
      if(timeout){await sent;await vi.advanceTimersByTimeAsync(30_001);}
      const response=await pending,body=await response.json() as Record<string,unknown>;
      expect(response.status).toBe(502);expect(body).toMatchObject({code:'UPSTREAM_UNAVAILABLE',error:'The request could not complete. Retry later.',retrieval:[expect.objectContaining({mode:'exact'})]});
      const phase=kind.startsWith('http')?'upstream-http':kind==='transport'?'transport':kind==='json'?'response-parse':kind==='shape'?'response-validation':timeout?'timeout':'response-body';
      const generation={provider,phase,...(kind.startsWith('http')?{upstreamStatus:Number(kind.slice(4))}:kind==='transport'||kind==='fetch-timeout'?{}:{upstreamStatus:200}),...(kind==='shape'?{validationCode:'provider-shape'}:{})};
      expect(body.generation).toEqual(generation);expect(body).not.toHaveProperty('upstreamStatus');
      expect(send).toHaveBeenCalledTimes(1);expect(await fixture.count()).toBe(0);
      for(const privateValue of [key,prompt,detail]){expect(JSON.stringify(body)).not.toContain(privateValue);expect(JSON.stringify(logs.mock.calls)).not.toContain(privateValue);}
    }finally{if(timeout)vi.useRealTimers();}
  });
  it.each(generationProviders.flatMap(provider=>['missing','empty','whitespace','key-echo'].map(kind=>({provider,kind}))))('refuses $provider $kind generation without consuming usage',async({provider,kind})=>{
    const fixture=await setup(),key='fixture-private-generation-key',logs=vi.spyOn(console,'error').mockImplementation(()=>{});
    const text=kind==='empty'?'':kind==='whitespace'?' \n\t ':key;
    const send=vi.spyOn(globalThis,'fetch').mockResolvedValue(Response.json(kind==='missing'?{}:providerText(provider,text)));
    const response=await fixture.send('/api/chat',{method:'POST',headers:{'content-type':'application/json','x-civicsignal-byok-provider':provider,'x-civicsignal-byok-key':key},
      body:JSON.stringify({provider,topic:'Test Act section 1',maxTokens:128,messages:[{role:'user',content:'fixture-private-prompt'}]})});
    const body=await response.json() as Record<string,unknown>;
    expect({status:response.status,usage:await fixture.count()}).toEqual({status:502,usage:0});
    const validationCode=kind==='missing'?'provider-shape':kind==='key-echo'?'prohibited-content':'empty-answer';
    expect(body).toMatchObject({code:'UPSTREAM_UNAVAILABLE',error:'The request could not complete. Retry later.',generation:{provider,phase:'response-validation',upstreamStatus:200,validationCode}});
    expect(body.generation).toEqual({provider,phase:'response-validation',upstreamStatus:200,validationCode});
    expect(send).toHaveBeenCalledTimes(1);expect(JSON.stringify(body)).not.toContain(key);expect(JSON.stringify(logs.mock.calls)).not.toContain(key);
  });
  it.each([
    ...[123,{}].flatMap(text=>[false,true].map(mixed=>({provider:'google',reply:{candidates:[{content:{parts:[...(mixed?[{text:'valid'}]:[]),{text}]}}]}}))),
    ...['anthropic','opencode-zen'].flatMap(provider=>[123,{}].map(text=>({provider,reply:{content:[{type:'text',text:'valid'},{type:'text',text}]}}))),
    {provider:'openai',reply:{choices:{0:{message:{content:'valid'}}}}},
    {provider:'google',reply:{candidates:{0:{content:{parts:[{text:'valid'}]}}}}},
  ])('rejects malformed $provider text/schema without coercion or partial acceptance: $reply',async({provider,reply})=>{
    const fixture=await setup();vi.spyOn(console,'error').mockImplementation(()=>{});
    const send=vi.spyOn(globalThis,'fetch').mockResolvedValue(Response.json(reply));
    const response=await fixture.send('/api/chat',{method:'POST',headers:{'content-type':'application/json','x-civicsignal-byok-provider':provider,'x-civicsignal-byok-key':'fixture-private-key'},
      body:JSON.stringify({provider,topic:'Test Act section 1',maxTokens:128,messages:[{role:'user',content:'Give the citation.'}]})});
    expect({status:response.status,usage:await fixture.count()}).toEqual({status:502,usage:0});
    expect(await response.json()).toMatchObject({code:'UPSTREAM_UNAVAILABLE',generation:{provider,phase:'response-validation',upstreamStatus:200,validationCode:'provider-shape'}});expect(send).toHaveBeenCalledTimes(1);
  });
  it.each(['google','anthropic','opencode-zen'] as const)('preserves legitimate nontext %s parts beside valid text',async provider=>{
    const fixture=await setup(),answer='A verified cited answer: https://example.test/act/1';
    const reply=provider==='google'?{candidates:[{content:{parts:[{inlineData:{mimeType:'image/png',data:'fixture'}},{text:answer}]}}]}:
      {content:[{type:'tool_use',id:'fixture',name:'fixture',input:{}},{type:'text',text:answer}]};
    const send=vi.spyOn(globalThis,'fetch').mockResolvedValue(Response.json(reply));
    const response=await fixture.send('/api/chat',{method:'POST',headers:{'content-type':'application/json','x-civicsignal-byok-provider':provider,'x-civicsignal-byok-key':'fixture-private-key'},
      body:JSON.stringify({provider,topic:'Test Act section 1',maxTokens:128,messages:[{role:'user',content:'Give the citation.'}]})});
    expect(response.status).toBe(200);expect(await response.json()).toMatchObject({answer});expect(await fixture.count()).toBe(1);expect(send).toHaveBeenCalledTimes(1);
  });
  it.each(generationProviders)('bills one valid %s generation exactly once',async provider=>{
    const fixture=await setup(),send=vi.spyOn(globalThis,'fetch').mockResolvedValue(Response.json(providerText(provider,'A verified cited answer: https://example.test/act/1')));
    const response=await fixture.send('/api/chat',{method:'POST',headers:{'content-type':'application/json','x-civicsignal-byok-provider':provider,'x-civicsignal-byok-key':'fixture-private-key'},
      body:JSON.stringify({provider,topic:'Test Act section 1',maxTokens:128,messages:[{role:'user',content:'Give the citation.'}]})});
    expect(response.status).toBe(200);expect(await response.json()).toMatchObject({provider,answer:'A verified cited answer: https://example.test/act/1'});expect(await fixture.count()).toBe(1);expect(send).toHaveBeenCalledTimes(1);
  });
  it.each(generationProviders)('returns empty-material %s chat as one retrieval unit with zero generation fetches', async provider => {
    const fixture = await setup(), send = vi.spyOn(globalThis, 'fetch');
    const response = await fixture.send('/api/chat', { method: 'POST', headers: { 'content-type': 'application/json',
      'x-civicsignal-byok-provider': provider, 'x-civicsignal-byok-key': 'fixture-private-key' }, body: JSON.stringify({ provider,
        topic: 'Test Act section 999999', maxTokens: 128, messages: [{ role: 'user', content: 'Give the provision.' }] }) });
    expect({ status: response.status, usage: await fixture.count(), providerCalls: send.mock.calls.length }).toEqual({ status: 200, usage: 1, providerCalls: 0 });
    const models = { anthropic: 'claude-sonnet-4-5', openai: 'gpt-4.1-mini', google: 'gemini-2.5-flash', 'opencode-zen': 'claude-haiku-4-5' };
    expect(await response.json()).toMatchObject({ answer: 'The retrieved material does not contain an answer to this question.',
      provider, model: models[provider], cited: [], generation: { status: 'skipped', reason: 'no-retrieved-material' },
      retrieval: [expect.objectContaining({ mode: 'exact', decision: 'refuse' })] });
    expect(await fixture.count()).toBe(1); expect(send).not.toHaveBeenCalled();
  });
  it.each(generationProviders.flatMap(provider => ['missing', 'unretrieved', 'query', 'fragment', 'reference', 'html', 'nested', 'escaped', 'prefix', 'unicode-prefix', 'numeric-prefix', 'userinfo', 'url-label', 'wrong-path', 'suffix'].map(kind => ({ provider, kind }))))('refuses actual-200 $provider $kind links before successful usage', async ({ provider, kind }) => {
    const fixture = await setup(), key = 'fixture-private-generation-key', url = 'https://example.test/act/1';
    const answers: Record<string, string> = { missing: 'A private uncited answer.', unretrieved: `${url} https://unretrieved.invalid/private`,
      prefix: 'prefix' + url, 'unicode-prefix': 'é' + url, 'numeric-prefix': '1' + url, userinfo: url.replace('https://', 'https://user@'),
      'url-label': `[${url}](https://unretrieved.invalid)`, 'wrong-path': url + '/other', suffix: url + '.evil',
      query: url + '?altered=1', fragment: url + '#altered', reference: `[source][ref]\n[ref]: ${url}`,
      html: `<a href="${url}">source</a>`, nested: `[source](${url}(altered))`, escaped: `[source](${url.replace('/act/', '/act/\\')})` };
    const answer = answers[kind]!, logs = vi.spyOn(console, 'error').mockImplementation(() => {});
    const send = vi.spyOn(globalThis, 'fetch').mockResolvedValue(Response.json(providerText(provider, answer), { status: 200 }));
    const response = await fixture.send('/api/chat', { method: 'POST', headers: { 'content-type': 'application/json',
      'x-civicsignal-byok-provider': provider, 'x-civicsignal-byok-key': key }, body: JSON.stringify({ provider,
        topic: 'Test Act section 1', maxTokens: 128, messages: [{ role: 'user', content: 'fixture-private-prompt' }] }) });
    const body = await response.json() as Record<string, unknown>;
    const validationCodes: Record<string, string> = { missing: 'no-links', unretrieved: 'destination-mismatch',
      query: 'destination-mismatch', fragment: 'destination-mismatch', reference: 'unsupported-destination',
      html: 'unsupported-destination', nested: 'malformed-markdown', escaped: 'malformed-markdown',
      prefix: 'unsupported-destination', 'unicode-prefix': 'unsupported-destination', 'numeric-prefix': 'unsupported-destination',
      userinfo: 'destination-mismatch', 'url-label': 'malformed-markdown', 'wrong-path': 'destination-mismatch', suffix: 'destination-mismatch' };
    expect({ status: response.status, usage: await fixture.count() }).toEqual({ status: 502, usage: 0 });
    expect(body).toMatchObject({ code: 'UPSTREAM_UNAVAILABLE', error: 'The request could not complete. Retry later.' });
    expect(body.generation).toEqual({ provider, phase: 'response-validation', upstreamStatus: 200, validationCode: validationCodes[kind] });
    expect(send).toHaveBeenCalledTimes(1); expect(send.mock.calls[0]![1]?.redirect).toBe('manual');
    for (const value of [answer, key, 'fixture-private-prompt', 'unretrieved.invalid']) {
      expect(JSON.stringify(body)).not.toContain(value); expect(JSON.stringify(logs.mock.calls)).not.toContain(value);
    }
  });
  it.each(generationProviders.flatMap(provider => ['> ', '- ', '> 2) > - '].flatMap(prefix =>
    ['//unretrieved.invalid/private-path', '/private-relative-path', 'https://unretrieved.invalid/private-absolute'].map(target => ({ provider, prefix, target })))))('refuses actual-200 $provider container reference $prefix $target before usage', async ({ provider, prefix, target }) => {
    const fixture = await setup(), key = 'fixture-private-generation-key', url = 'https://example.test/act/1';
    const answer = `${prefix}[r]: ${target}\n\n[r]\n\nSee <${url}>`;
    const logs = vi.spyOn(console, 'error').mockImplementation(() => {});
    const send = vi.spyOn(globalThis, 'fetch').mockResolvedValue(Response.json(providerText(provider, answer), { status: 200 }));
    const response = await fixture.send('/api/chat', { method: 'POST', headers: { 'content-type': 'application/json',
      'x-civicsignal-byok-provider': provider, 'x-civicsignal-byok-key': key }, body: JSON.stringify({ provider,
        topic: 'Test Act section 1', maxTokens: 128, messages: [{ role: 'user', content: 'fixture-private-prompt' }] }) });
    const body = await response.json() as Record<string, unknown>;
    expect({ status: response.status, usage: await fixture.count() }).toEqual({ status: 502, usage: 0 });
    expect(body).toMatchObject({ code: 'UPSTREAM_UNAVAILABLE', generation: { provider, phase: 'response-validation', upstreamStatus: 200, validationCode: 'unsupported-destination' } });
    expect(body.generation).toEqual({ provider, phase: 'response-validation', upstreamStatus: 200, validationCode: 'unsupported-destination' });
    expect(send).toHaveBeenCalledTimes(1); expect(send.mock.calls[0]![1]?.redirect).toBe('manual');
    for (const value of [answer, target, key, 'fixture-private-prompt']) {
      expect(JSON.stringify(body)).not.toContain(value); expect(JSON.stringify(logs.mock.calls)).not.toContain(value);
    }
  });
  it.each(generationProviders.flatMap(provider => ['bare', 'markdown', 'autolink'].map(form => ({ provider, form }))))('bills one exact retrieved $provider $form citation exactly once', async ({ provider, form }) => {
    const fixture = await setup(), url = 'https://example.test/act/1';
    const answer = form === 'bare' ? `A provision: ${url}` : form === 'markdown' ? `A [provision](${url}).` : `A provision: <${url}>.`;
    const send = vi.spyOn(globalThis, 'fetch').mockResolvedValue(Response.json(providerText(provider, answer)));
    const response = await fixture.send('/api/chat', { method: 'POST', headers: { 'content-type': 'application/json',
      'x-civicsignal-byok-provider': provider, 'x-civicsignal-byok-key': 'fixture-private-key' }, body: JSON.stringify({ provider,
        topic: 'Test Act section 1', maxTokens: 128, messages: [{ role: 'user', content: 'Give the citation.' }] }) });
    expect(response.status).toBe(200);
    const body = await response.json() as Record<string, unknown>;
    expect(body).toMatchObject({ provider, answer, cited: [expect.objectContaining({ citationUrl: url })] });
    expect(body).not.toHaveProperty('generation'); expect(JSON.stringify(body)).not.toContain('validationCode');
    expect(await fixture.count()).toBe(1); expect(send).toHaveBeenCalledTimes(1);
  });
  it('keeps a failed retrieval distinct from generation and never calls or bills a model',async()=>{
    const fixture=await setup(),send=vi.spyOn(globalThis,'fetch').mockRejectedValue(new Error('Unexpected external call'));
    const logs=vi.spyOn(console,'error').mockImplementation(()=>{});
    fixture.env.VECTORIZE={async query(){return {matches:[]};}};
    fixture.env.ENCODER_TOKEN='fixture-only';fixture.env.ENCODER_SERVICE={async fetch(){throw new Error('fixture-private-encoder-detail');}};
    const response=await fixture.send('/api/chat',{method:'POST',headers:{'content-type':'application/json','x-civicsignal-byok-provider':'opencode-zen','x-civicsignal-byok-key':'fixture-private-key'},
      body:JSON.stringify({provider:'opencode-zen',topic:'Employment rights without an exact citation',messages:[{role:'user',content:'fixture-private-prompt'}]})});
    const body=await response.json() as Record<string,unknown>;
    expect(response.status).toBe(502);expect(body).not.toHaveProperty('generation');
    expect(body.retrieval).toEqual([expect.objectContaining({decision:'error',providers:expect.objectContaining({encoder:'error'})})]);
    expect(send).not.toHaveBeenCalled();expect(await fixture.count()).toBe(0);expect(JSON.stringify(body)).not.toContain('fixture-private-encoder-detail');expect(JSON.stringify(logs.mock.calls)).not.toContain('fixture-private-encoder-detail');
  });
  it('rejects unauthenticated HTTP and MCP before corpus retrieval', async () => {
    const fixture = await setup();
    expect((await fixture.send('/api/brief?topic=leave', {}, false)).status).toBe(401);
    const response = await fixture.send('/mcp', { method: 'POST', headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ jsonrpc: '2.0', id: 1, method: 'tools/list' }) }, false);
    expect(response.status).toBe(401);
    expect(response.headers.get('WWW-Authenticate')).toContain('Bearer');
    expect(await fixture.count()).toBe(0);
  });
  it('does not bill MCP discovery or malformed tool arguments', async () => {
    const fixture = await setup();
    const listed = await fixture.rpc('tools/list');
    expect(listed.status).toBe(200);
    expect(await listed.text()).toContain('cite_provision');
    const invalid = await fixture.rpc('tools/call', { name: 'cite_provision', arguments: { act: 'Test Act' } });
    expect(await invalid.text()).toMatch(/error|isError/);
    expect(await fixture.count()).toBe(0);
  });
  it('lists and filters the public pipeline inventory over MCP without consuming a workspace unit', async () => {
    const fixture = await setup(1);
    const readRpc = async (response: Response) => {
      expect(response.status).toBe(200);
      const body = await response.text();
      const data = response.headers.get('content-type')?.includes('text/event-stream')
        ? body.split('\n').find(line => line.startsWith('data: '))?.slice(6) : body;
      return JSON.parse(data ?? '') as { result?: { structuredContent?: unknown; tools?: unknown[]; content?: { text: string }[] } };
    };
    const paid = await fixture.rpc('tools/call', { name: 'cite_provision', arguments: { act: 'Test Act', section: '1' } });
    expect((await readRpc(paid)).result?.content?.[0]?.text).toContain('A verified test provision.');
    fixture.env.AUTH_DB = fixture.db;
    delete fixture.env.CIVIC_DB;

    const listed = await readRpc(await fixture.rpc('tools/list'));
    expect(listed.result?.tools).toEqual([expect.objectContaining({
      name: 'list_publication_pipelines', title: 'Find federal publication pipelines',
      annotations: { readOnlyHint: true, idempotentHint: true, destructiveHint: false, openWorldHint: false },
      inputSchema: expect.objectContaining({ type: 'object', properties: expect.objectContaining({
        limit: expect.objectContaining({ minimum: 0, maximum: 50, default: 20 }),
        status: expect.objectContaining({ enum: Object.keys(pipelineInventory.byStatus) }),
      }) }), outputSchema: expect.objectContaining({ type: 'object' }),
    })]);
    const list = async (args: object) => {
      const reply = await readRpc(await fixture.rpc('tools/call', { name: 'list_publication_pipelines', arguments: args }));
      const result = publicationPipelineOutput.parse(reply.result?.structuredContent);
      expect(JSON.parse(reply.result?.content?.[0]?.text ?? '')).toEqual(result);
      return result.result;
    };
    const totals = await list({ limit: 0 });
    expect(totals).toMatchObject({ asOf: pipelineInventory.asOf, totalMatches: pipelineInventory.total,
      byStatus: pipelineInventory.byStatus, byPriority: pipelineInventory.byPriority, pipelines: [], nextOffset: null });
    expect((await list({ id: 'law-05' })).pipelines).toEqual([pipelineInventory.pipelines.find(row => row.id === 'LAW-05')]);
    const first = await list({ status: 'blocked', limit: 2 });
    expect(first.nextOffset).toBe(2);
    const second = await list({ status: 'blocked', limit: 2, offset: first.nextOffset });
    expect([...first.pipelines, ...second.pipelines]).toEqual(pipelineInventory.pipelines.filter(row => row.status === 'blocked'));
    expect((await list({ query: 'gázette canada', priority: 'P1' })).pipelines.map(row => row.id)).toEqual(['LAW-05', 'LAW-06']);
    expect(await list({ id: 'LAW-9999' })).toMatchObject({ totalMatches: 0, pipelines: [], nextOffset: null });
    const invalid = await fixture.rpc('tools/call', { name: 'list_publication_pipelines', arguments: { limit: 51 } });
    expect(await invalid.text()).toMatch(/error|isError/);
    expect(await fixture.count()).toBe(1);
  });
  it('bills one successful MCP retrieval exactly once and preserves counter names', async () => {
    const fixture = await setup(1);
    const first = await fixture.rpc('tools/call', { name: 'cite_provision', arguments: { act: 'Test Act', section: '1' } });
    expect(first.status).toBe(200);
    expect(await first.text()).toContain('A verified test provision.');
    expect(await fixture.count()).toBe(1);
    const refused = await fixture.rpc('tools/call', { name: 'cite_provision', arguments: { act: 'Test Act', section: '1' } });
    expect(await refused.text()).toContain('Monthly usage fuse exceeded');
    expect(await fixture.count()).toBe(1);
    expect(new Set(fixture.names)).toEqual(new Set(['customer:customer_kept']));
  });
  it('does not bill failed MCP database retrieval', async () => {
    const fixture = await setup();
    fixture.sqlite.exec('DROP TABLE statute_sections');
    const response = await fixture.rpc('tools/call', { name: 'cite_provision', arguments: { act: 'Test Act', section: '1' } });
    expect(await response.text()).toMatch(/error|isError/);
    expect(await fixture.count()).toBe(0);
  });
  it('recovers a lost ledger acknowledgement without a second unit', async () => {
    const fixture = await setup();
    fixture.transport.loseNextPost = true;
    const response = await fixture.rpc('tools/call', { name: 'cite_provision', arguments: { act: 'Test Act', section: '1' } });
    expect(response.status).toBe(200);
    expect(await response.text()).toContain('A verified test provision.');
    expect(await fixture.count()).toBe(1);
  });
  it('reports an uncertain committed operation when its acknowledgement cannot be recovered', async () => {
    const fixture = await setup();
    fixture.transport.loseNextPost = true;
    fixture.transport.partitionAfterCommit = true;
    const response = await fixture.send('/api/statutes?act=Test+Act&section=1');
    expect(response.status).toBe(503);
    const body = await response.json() as Record<string, unknown>;
    expect(body).toMatchObject({ code: 'USAGE_UNAVAILABLE', uncertain: true });
    expect(body.operationId).toEqual(expect.any(String));
    // A permanent partition cannot make HTTP delivery atomic with the ledger.
    // The committed receipt remains available for operator reconciliation.
    fixture.transport.unavailable = false;
    expect(await fixture.count()).toBe(1);
  });
  it('preserves uncertain usage receipts in MCP tool errors', async () => {
    const fixture = await setup();
    fixture.transport.loseNextPost = true;
    fixture.transport.partitionAfterCommit = true;
    const response = await fixture.rpc('tools/call', { name: 'cite_provision', arguments: { act: 'Test Act', section: '1' } });
    const body = await response.text();
    expect(body).toContain('USAGE_UNAVAILABLE');
    expect(body).not.toContain('FUSE_EXCEEDED');
    expect(body).toMatch(/"uncertain"\s*:\s*true/);
    expect(body).toContain('operationId');
    fixture.transport.unavailable = false;
    expect(await fixture.count()).toBe(1);
  });
  it.each([false, true])('refuses a ledger outage for unlimited or soft plans (soft=%s)', async (soft) => {
    const fixture = await setup();
    fixture.sqlite.prepare("UPDATE civic_workspace_billing SET plan='enterprise',fuse_limit=?,fuse_soft_warn=?").run(soft ? 1 : 0, soft ? 1 : 0);
    fixture.transport.unavailable = true;
    const response = await fixture.send('/api/statutes?act=Test+Act&section=1');
    expect(response.status).toBe(503);
    expect(await response.text()).toContain('USAGE_UNAVAILABLE');
    fixture.transport.unavailable = false;
    expect(await fixture.count()).toBe(0);
  });
  it('validates HTTP method, body, and vector before any unit is consumed', async () => {
    const fixture = await setup();
    expect((await fixture.send('/api/match')).status).toBe(405);
    expect((await fixture.send('/api/match', { method: 'POST', body: '{' })).status).toBe(400);
    expect((await fixture.send('/api/match', { method: 'POST', body: JSON.stringify({ vector: [1] }) })).status).toBe(400);
    expect(await fixture.count()).toBe(0);
  });
  it('meters successful HTTP vector matches and never bills an upstream failure', async () => {
    const fixture = await setup();
    fixture.env.VECTORIZE = { async query() { return { matches: [{ id: 'acts-en-one', score: 0.9 }] }; } };
    const body = JSON.stringify({ vector: Array.from({ length: 768 }, (_, at) => at ? 0 : 1) });
    const ok = await fixture.send('/api/match', { method: 'POST', body });
    expect(ok.status).toBe(200);
    expect(await fixture.count()).toBe(1);
    fixture.env.VECTORIZE.query = async () => { throw new Error('private upstream details'); };
    const failed = await fixture.send('/api/match', { method: 'POST', body });
    expect(failed.status).toBe(502);
    expect(await failed.text()).not.toContain('private upstream details');
    expect(await fixture.count()).toBe(1);
  });
  it('passes an explicit match language to the vector index and no filter when absent', async () => {
    const fixture = await setup();
    const filters: (Record<string, string> | undefined)[] = [];
    fixture.env.VECTORIZE = { async query(_vector: number[], options: { filter?: Record<string, string> }) {
      filters.push(options.filter);
      return { matches: [{ id: 'acts-en-one', score: 0.9 }] };
    } };
    const vector = Array.from({ length: 768 }, (_, at) => at ? 0 : 1);
    expect((await fixture.send('/api/match', { method: 'POST', body: JSON.stringify({ vector }) })).status).toBe(200);
    expect((await fixture.send('/api/match', { method: 'POST', body: JSON.stringify({ vector, language: 'fr' }) })).status).toBe(200);
    expect(filters).toEqual([undefined, { language: 'fr' }]);
  });
  it('serves exact HTTP citations without an encoder and rejects unsupported coverage without billing', async () => {
    const fixture = await setup();
    const response = await fixture.send('/api/statutes?act=Test+Act&section=1&language=en');
    expect(response.status).toBe(200);
    expect(await response.text()).toContain('A verified test provision.');
    expect(await fixture.count()).toBe(1);
    for (const path of ['/api/news?topic=leave', '/api/bills?topic=leave', '/api/debates?topic=leave']) {
      expect((await fixture.send(path)).status).toBe(404);
    }
    for (const path of ['/api/statutes?topic=leave&jurisdiction=ON', '/api/brief?topic=leave&since=2020-01-01']) {
      expect((await fixture.send(path)).status).toBe(501);
    }
    expect((await fixture.send('/api/statutes?topic=leave&limit=NaN')).status).toBe(400);
    expect(await fixture.count()).toBe(1);
  });
  it.each([
    { language: 'en', act: 'Test Act', id: 'acts-en-one', topic: (section: string) => `What does section ${section} of the Test Act say?` },
    { language: 'fr', act: "Loi d'essai", id: 'acts-fr-one', topic: (section: string) => `Que dit la section ${section} de la Loi d'essai?` },
  ])('keeps exact and semantic citation paths distinct in $language', async ({ language, act, id, topic }) => {
    const fixture = await setup(10);
    fixture.sqlite.prepare(`INSERT INTO statute_sections(id,corpus_id,act,citation,section,status,text,source_url,jurisdiction,in_force,language)
      VALUES('acts-fr-one','statutes-canada',?,'T-1','1','in-force','Une disposition vérifiée.','https://example.test/fr/loi/1','CA',1,'fr')`)
      .run("Loi d'essai");
    const embed = vi.fn(async () => Response.json({ vectors: [Array(768).fill(0.1)] }));
    const vectorQuery = vi.fn(async () => ({ matches: [{ id, score: 0.9 }] }));
    fixture.env.ENCODER_TOKEN = 'fixture-only';
    fixture.env.ENCODER_SERVICE = { fetch: embed };
    fixture.env.VECTORIZE = { query: vectorQuery };

    let units = 0;
    for (const section of ['1', '99']) {
      const question = topic(section);
      const resolved = section === '1';
      const items = resolved ? [expect.objectContaining({ id, language })] : [];
      const citation = { act, section, resolved, item: items[0] ?? null };
      const retrieval = [expect.objectContaining({ mode: 'exact' })];
      const http = await fixture.send('/api/brief?' + new URLSearchParams({ topic: question, language }));
      expect(http.status).toBe(200);
      expect(await http.json()).toMatchObject({ legislation: items, citation, retrieval });
      expect(await fixture.count()).toBe(++units);

      for (const name of ['brief_topic', 'statute_lookup']) {
        const mcp = await fixture.rpc('tools/call', { name, arguments: { topic: question, language } });
        expect(mcp.status).toBe(200);
        const body = await mcp.text();
        const data = mcp.headers.get('content-type')?.includes('text/event-stream')
          ? body.split('\n').find((line) => line.startsWith('data: '))?.slice(6)
          : body;
        const result = name === 'brief_topic' ? { legislation: items, citation, retrieval } : { items, retrieval };
        expect(JSON.parse(data ?? '')).toMatchObject({ result: { structuredContent: { result } } });
        expect(await fixture.count()).toBe(++units);
      }
    }
    expect(embed).not.toHaveBeenCalled();
    expect(vectorQuery).not.toHaveBeenCalled();

    delete fixture.env.ENCODER_TOKEN;
    delete fixture.env.ENCODER_SERVICE;
    const citationUrl = language === 'en' ? 'https://example.test/act/1' : 'https://example.test/fr/loi/1';

    const present = await fixture.send('/api/statutes?' + new URLSearchParams({ act, section: '1', language }));
    expect(present.status).toBe(200);
    expect(await present.json()).toMatchObject({
      items: [expect.objectContaining({ id, language, citationUrl })],
    });

    const missing = await fixture.send('/api/statutes?' + new URLSearchParams({ act, section: '99', language }));
    expect(missing.status).toBe(200);
    expect(await missing.json()).toMatchObject({ items: [] });
    expect(await fixture.count()).toBe(units + 2);

    const unavailable = await fixture.send('/api/statutes?' + new URLSearchParams({ topic: topic('1'), language }));
    expect(unavailable.status).toBe(503);
    expect(await unavailable.json()).toMatchObject({ code: 'RETRIEVAL_UNAVAILABLE' });
    expect(await fixture.count()).toBe(units + 2);
    expect(vectorQuery).not.toHaveBeenCalled();
  });

  it('resolves subsection citations across brief, chat, and MCP without selecting title decoys', async () => {
    const fixture = await setup(8);
    const decoyAct = 'A Long Order Transferring Employment Standards and Labour Relations Responsibilities under the Canada Labour Code';
    const decoyRegulation = 'Regulations Respecting the Tax Act and Employment Standards Act under the Canada Labour Code';
    const insert = fixture.sqlite.prepare(`INSERT INTO statute_sections
      (id,corpus_id,act,citation,section,status,text,source_url,jurisdiction,in_force,language)
      VALUES(?,'statutes-canada',?,?,?,'in-force',?,?, 'CA',1,'en')`);
    insert.run('acts-en-privacy-49', 'Privacy Act', 'P-21', '49', 'A parent Privacy Act provision.',
      'https://laws-lois.justice.gc.ca/en/acts/P-21/section-49.html');
    insert.run('acts-en-labour-210', 'Canada Labour Code', 'L-2', '210', 'A verified Canada Labour Code provision.',
      'https://laws-lois.justice.gc.ca/en/acts/L-2/section-210.html');
    insert.run('acts-en-decoy-210', decoyAct, 'SOR/2020-1', '210', 'An unrelated decoy provision.',
      'https://laws-lois.justice.gc.ca/en/regulations/SOR-2020-1/section-210.html');
    insert.run('acts-en-decoy-regulation-210', decoyRegulation, 'SOR/2020-2', '210', 'A second unrelated decoy provision.',
      'https://laws-lois.justice.gc.ca/en/regulations/SOR-2020-2/section-210.html');

    const direct = await fixture.send('/api/brief?act=Privacy%20Act&section=49(2)');
    expect(direct.status).toBe(200);
    expect(await direct.json()).toMatchObject({
      citation: { act: 'Privacy Act', section: '49(2)', resolved: true },
      legislation: [expect.objectContaining({ extra: expect.objectContaining({ section: '49' }) })],
    });

    const topic = 'What does section 49(2) of the Privacy Act say?';
    const fromTopic = await fixture.send('/api/brief?topic=' + encodeURIComponent(topic));
    expect(fromTopic.status).toBe(200);
    expect(await fromTopic.json()).toMatchObject({
      citation: { act: 'Privacy Act', section: '49(2)', resolved: true },
      legislation: [expect.objectContaining({ extra: expect.objectContaining({ section: '49' }) })],
    });

    const nestedTopic = 'What does section 49(2)(a) of the Privacy Act say?';
    const nestedBrief = await fixture.send('/api/brief?topic=' + encodeURIComponent(nestedTopic));
    expect(nestedBrief.status).toBe(200);
    expect(await nestedBrief.json()).toMatchObject({
      citation: { act: 'Privacy Act', section: '49(2)(a)', resolved: true },
      legislation: [expect.objectContaining({ extra: expect.objectContaining({ section: '49' }) })],
    });

    const statute = await fixture.send('/api/statutes?act=Privacy%20Act&section=49(2)');
    expect(statute.status).toBe(200);
    const statuteBody = await statute.json() as { items: { extra?: { section?: string } }[] };
    expect(statuteBody.items).toHaveLength(1);
    expect(statuteBody.items[0]?.extra?.section).toBe('49');

    const mcp = await fixture.rpc('tools/call', {
      name: 'cite_provision',
      arguments: { act: 'Privacy Act', section: '49(2)' },
    });
    const mcpText = await mcp.text();
    const mcpData = mcp.headers.get('content-type')?.includes('text/event-stream')
      ? mcpText.split('\n').find((line) => line.startsWith('data: '))?.slice(6)
      : mcpText;
    const mcpBody = JSON.parse(mcpData ?? '') as {
      result?: { structuredContent?: { result?: { items?: unknown[]; requestedSection?: string } } };
    };
    expect(mcpBody.result?.structuredContent?.result).toMatchObject({
      requestedSection: '49(2)',
      items: [expect.objectContaining({ title: 'Privacy Act s. 49' })],
    });

    const citationUrl = 'https://laws-lois.justice.gc.ca/en/acts/L-2/section-210.html';
    const generate = vi.spyOn(globalThis, 'fetch').mockImplementation(async (input) => {
      expect(String(input)).toBe(generationEndpoints.openai);
      return Response.json(providerText('openai', `See ${citationUrl}`));
    });
    const chat = await fixture.send('/api/chat', {
      method: 'POST',
      headers: {
        'content-type': 'application/json',
        'x-civicsignal-byok-provider': 'openai',
        'x-civicsignal-byok-key': 'fixture-only',
      },
      body: JSON.stringify({
        topic: 'What does section 210 of the Labour Code say?',
        messages: [{ role: 'user', content: 'Explain this cited provision.' }],
      }),
    });
    expect(chat.status).toBe(200);
    const chatBody = await chat.json() as { cited: { title: string; citationUrl: string }[] };
    expect(chatBody.cited).toEqual([expect.objectContaining({
      title: 'Canada Labour Code s. 210',
      citationUrl,
    })]);
    expect(chatBody.cited.map((item) => item.title)).not.toContain(decoyAct);
    expect(chatBody.cited.map((item) => item.title)).not.toContain(decoyRegulation);
    expect(generate).toHaveBeenCalledTimes(1);
  });

  it('reports placeholder and repealed status for exact citations in a brief and MCP citation', async () => {
    const fixture = await setup();
    const insert = fixture.sqlite.prepare(`INSERT INTO statute_sections
      (id,corpus_id,act,citation,section,status,text,source_url,jurisdiction,in_force,language)
      VALUES(?,'statutes-canada','Privacy Act','P-21',?,?,?,?,'CA',?,'en')`);
    insert.run(
      'acts-en-privacy-90',
      '90',
      'placeholder',
      '[Amendment]',
      'https://laws-lois.justice.gc.ca/en/acts/P-21/section-90.html',
      1,
    );
    insert.run(
      'acts-en-privacy-91',
      '91',
      'repealed',
      '[Repealed]',
      'https://laws-lois.justice.gc.ca/en/acts/P-21/section-91.html',
      0,
    );

    for (const expected of [
      { section: '90', status: 'placeholder', inForce: true },
      { section: '91', status: 'repealed', inForce: false },
    ]) {
      const response = await fixture.send(
        `/api/brief?act=Privacy%20Act&section=${expected.section}`,
      );
      expect(response.status).toBe(200);
      expect(await response.json()).toMatchObject({
        citation: {
          act: 'Privacy Act',
          section: expected.section,
          resolved: true,
          status: expected.status,
          inForce: expected.inForce,
          item: { extra: { status: expected.status, inForce: expected.inForce } },
        },
      });

      const mcp = await fixture.rpc('tools/call', {
        name: 'cite_provision',
        arguments: { act: 'Privacy Act', section: expected.section },
      });
      const text = await mcp.text();
      const data = mcp.headers.get('content-type')?.includes('text/event-stream')
        ? text.split('\n').find((line) => line.startsWith('data: '))?.slice(6)
        : text;
      const body = JSON.parse(data ?? '') as {
        result?: { structuredContent?: { summary?: string; result?: { items?: Record<string, unknown>[] } } };
      };
      expect(body.result?.structuredContent?.result?.items).toMatchObject([
        { status: expected.status, inForce: expected.inForce },
      ]);
      expect(body.result?.structuredContent?.summary).toContain(expected.status);
      if (expected.inForce) expect(body.result?.structuredContent?.summary).not.toContain('not in force');
      else expect(body.result?.structuredContent?.summary).toContain('not in force');
    }
  });

  it.each((['http', 'mcp'] as const).flatMap(transport =>
    (['missing-source', 'corpus-mismatch'] as const).map(fault => ({ transport, fault }))))(
    'rejects $fault before successful $transport brief usage', async ({ transport, fault }) => {
      const fixture = await setup();
      vi.spyOn(console, 'error').mockImplementation(() => {});
      if (fault === 'missing-source') fixture.sqlite.exec("UPDATE statute_sections SET source_url = ''");
      else fixture.sqlite.exec("UPDATE statute_sections SET corpus_id = 'unknown-corpus'");

      if (transport === 'http') {
        const response = await fixture.send('/api/brief?act=Test+Act&section=1&language=en');
        expect(response.status, `Usage after malformed brief: ${await fixture.count()}`).toBe(502);
        expect(await response.json()).toMatchObject({ code: 'UPSTREAM_UNAVAILABLE' });
      } else {
        fixture.env.VECTORIZE = { async query() { return { matches: [{ id: 'acts-en-one', score: 0.9 }] }; } };
        fixture.env.ENCODER_TOKEN = 'fixture-only';
        fixture.env.ENCODER_SERVICE = { async fetch() { return Response.json({ vectors: [Array(768).fill(0.1)] }); } };
        const response = await fixture.rpc('tools/call', { name: 'brief_topic', arguments: { topic: 'housing', language: 'en' } });
        const body = await response.text();
        expect(response.status).toBe(200);
        expect(body, `Usage after malformed brief: ${await fixture.count()}`).toMatch(/"isError"\s*:\s*true/);
        expect(body).toContain('UPSTREAM_UNAVAILABLE');
      }
      expect(await fixture.count()).toBe(0);
    },
  );
  it('serves a bounded change feed and refuses an unpublished corpus without billing', async () => {
    const fixture = await setup();
    expect((await fixture.send('/api/changes?limit=1')).status).toBe(200);
    expect(await fixture.count()).toBe(1);
    fixture.sqlite.exec('DELETE FROM corpus_state');
    expect((await fixture.send('/api/changes')).status).toBe(503);
    expect((await fixture.send('/api/brief?act=Test+Act&section=1')).status).toBe(503);
    expect(await fixture.count()).toBe(1);
  });
  it('serves the change feed without provision-text storage', async () => {
    const fixture = await setup();
    fixture.env.CORPUS_TEXT_MODE = 'r2';
    // The feed selects D1 metadata only, so R2 provision text is not required...
    expect((await fixture.send('/api/changes?limit=1')).status).toBe(200);
    expect(await fixture.count()).toBe(1);
    // ...while a provision read in the same deployment still refuses without it.
    const statutes = await fixture.send('/api/statutes?act=Test+Act&section=1');
    expect(statutes.status).toBe(503);
    expect(await statutes.json()).toMatchObject({ code: 'RETRIEVAL_UNAVAILABLE' });
    expect(await fixture.count()).toBe(1);
  });
  it('serves restored compact metadata through strict R2 and retains binding rollback and usage history', async () => {
    const fixture = await setup();
    const original = fixture.sqlite.prepare('SELECT * FROM statute_sections').get()!;
    const text = String(original.text);
    original.text_hash = rowFingerprintWithText(original, text);
    fixture.sqlite.prepare('UPDATE statute_sections SET text_hash=? WHERE id=?').run(original.text_hash, original.id);
    const fresh = testD1({ schema: COMPACT_CORPUS_SCHEMA });
    closed.push(fresh.close);
    // Copy protected identity and publication rows. The corpus restore cannot
    // reset a workspace or the existing external usage namespace.
    for (const table of ['workspace', 'civic_workspace_billing', 'workspace_api_key', 'corpus_state', 'corpus_mutations', 'corpus_publication_guard']) {
      const ddl = fixture.sqlite.prepare('SELECT sql FROM sqlite_master WHERE type=\'table\' AND name=?').get(table)?.sql;
      fresh.sqlite.exec(String(ddl));
      for (const row of fixture.sqlite.prepare(`SELECT * FROM ${table}`).all()) {
        fresh.sqlite.prepare(`INSERT INTO ${table} (${Object.keys(row).join(',')}) VALUES (${Object.keys(row).map(() => '?').join(',')})`)
          .run(...Object.values(row));
      }
    }
    const storage = memoryTextBucket();
    const artifact = await prepareProvisionText({ rowId: String(original.id), corpusId: 'statutes-canada',
      rowFingerprint: String(original.text_hash), text });
    await writeImmutableProvisionText(storage.bucket, artifact);
    const pageData = { page: 1, fromAfter: '', through: String(original.id), rows: 1,
      statements: [{ query: INSERT_COMPACT_STATUTE_SQL, params: COMPACT_STATUTE_COLUMNS.map((column) => column === 'text' ? '' : original[column] ?? null) },
        { query: UPSERT_TEXT_REFERENCE_SQL, params: textReferenceBindings(artifact.reference) }] };
    await applyCompactRestorePage(fresh.db, { ...pageData, sha256: await compactPageDigest(pageData) },
      { bundleSha256: 'b'.repeat(64), revision: 'test-revision:legacy' });
    expect(fresh.sqlite.prepare('SELECT sum(length(text)) AS bytes FROM statute_sections').get()?.bytes).toBe(0);
    fixture.env.CIVIC_DB = fresh.db;
    fixture.env.CORPUS_TEXT_MODE = 'r2';
    fixture.env.CORPORA = storage.bucket as unknown as R2Bucket;
    const exact = await fixture.send('/api/statutes?act=Test+Act&section=1&language=en');
    expect(exact.status).toBe(200);
    expect(await exact.text()).toContain(text);
    fixture.env.VECTORIZE = { async query() { return { matches: [{ id: String(original.id), score: 0.99 }] }; } };
    fixture.env.ENCODER_TOKEN = 'fixture-only';
    fixture.env.ENCODER_SERVICE = { async fetch() { return Response.json({ vectors: [Array.from({ length: 768 }, (_, at) => at ? 0 : 1)] }); } };
    const semantic = await fixture.send('/api/statutes?topic=test+provision&language=en');
    expect(semantic.status).toBe(200);
    expect(await semantic.text()).toContain(text);
    expect(await fixture.count()).toBe(2);
    storage.objects.clear();
    expect((await fixture.send('/api/statutes?act=Test+Act&section=1')).status).toBe(502);
    expect(await fixture.count()).toBe(2);
    fixture.env.CIVIC_DB = fixture.db;
    fixture.env.CORPUS_TEXT_MODE = 'd1';
    delete fixture.env.CORPORA;
    const rollback = await fixture.send('/api/statutes?act=Test+Act&section=1');
    expect(rollback.status).toBe(200);
    expect(await rollback.text()).toContain(text);
    expect(await fixture.count()).toBe(3);
  });
});

describe('current parliamentary catalogues through the Worker', () => {
  it('serves public documentation and requires an authorized workspace for each source', async () => {
    const fixture = await setup(20);
    const spec = await fixture.send('/api/parliament/openapi.json', {}, false);
    expect(spec.status).toBe(200);
    expect(Object.keys((await spec.json() as { paths: object }).paths)).toHaveLength(29);
    const { materializeParliament } = await import('../scripts/materialize-parliament');
    for (const collection of ['bills', 'house-votes', 'senate-votes'] as const) {
      const base = '/api/parliament/' + collection;
      const page = base + '?language=fr&query=reglement&limit=1';
      const key = collection === 'bills' ? 's-2' : '2';
      const url = { bills: 'https://www.parl.ca', 'house-votes': 'https://www.ourcommons.ca', 'senate-votes': 'https://sencanada.ca' }[collection];
      fixture.env.PARLIAMENT_CATALOGUE_PREVIEW = undefined;
      expect((await fixture.send(page, {}, false)).status).toBe(401);
      expect((await fixture.send(page)).status).toBe(501);
      fixture.env.PARLIAMENT_CATALOGUE_PREVIEW = 'on';
      const records = [key, key.replace('2', '3')].flatMap(number => ['en', 'fr'].map(language => ({
        key: number, language, title: language === 'fr' ? 'Un règlement' : 'A regulation', summary: 'Status',
        details: collection === 'bills' ? { kind: 'bill', legisInfoId: 22, status: 'Status' }
          : collection === 'senate-votes' ? { kind: 'senate-vote', result: 'Adoptée', yeas: 48, nays: 13, abstentions: 0 }
          : { kind: 'house-vote', result: 'Adoptée', yeas: 32, nays: 6, paired: 0 },
        date: '2026-11-23', url: url + '/' + language + '/' + number,
      })));
      const receipt = materializeParliament(fixture.sqlite, { collection, records, session: '45-1', observedAt: '2026-11-23T15:00:00Z' });
      expect(await (await fixture.send(base + '/coverage')).json()).toMatchObject({ recordsPerLanguage: 2, latestRecordDate: '2026-11-23', basis: 'publisher-inventory', revision: receipt.revision });
      expect(await (await fixture.send(page)).json()).toMatchObject({ items: [{ key, title: 'Un règlement' }], nextOffset: 1 });
      expect(await (await fixture.send(page + '&offset=1&revision=' + receipt.revision)).json()).toMatchObject({ nextOffset: null, items: [{ key: key.replace('2', '3') }] });
      expect((await fixture.send(page + '&revision=' + '0'.repeat(64))).status).toBe(400);
      expect((await fixture.send(page + '&language=en')).status).toBe(400);
      expect(await (await fixture.send(base + '/' + key + '?language=en')).json()).toMatchObject({ item: { title: 'A regulation' } });
      expect((await fixture.send(base + '/coverage?session=44-1')).status).toBe(501);
    }
    expect(await publishedEditions(fixture, 'parliament')).toEqual(expect.arrayContaining([expect.objectContaining({ scope: 'bills/45-1' })]));
    expect(await fixture.count()).toBe(12);
  });

  it.each(['house', 'senate'])('reads cited %s decisions and member histories across a session', async chamber => {
    const fixture = await setup(24);
    const { materializeParliament } = await import('../scripts/materialize-parliament');
    const host = chamber === 'house' ? 'https://www.ourcommons.ca' : 'https://sencanada.ca';
    const observedAt = '2026-11-23T20:00:00Z';
    fixture.env.PARLIAMENT_CATALOGUE_PREVIEW = 'on';
    for (const child of ['passages', 'members']) {
      const journal = child === 'passages';
      const collection = chamber + (journal ? '-journals' : '-roll-calls');
      const base = '/api/parliament/' + collection;
      const secondKey = journal && chamber === 'house' ? '1A' : !journal && chamber === 'senate' ? 'j16-3' : '2';
      const records = ['1', secondKey].flatMap(key => ['en', 'fr'].map(language => {
        const url = host + '/' + language + '/' + key;
        const text = language === 'fr' ? 'Motion adoptée' : 'Motion agreed to';
        const member = { name: 'Renée Example', position: 'yea', paired: chamber === 'house', memberId: '15', affiliation: null,
          province: null, constituency: null, url: null };
        const unavailable = key === secondKey && language === 'fr';
        const details = journal ? { kind: chamber + '-journal', status: unavailable ? 'unavailable' : 'published',
          passages: unavailable ? [] : [{ text, url, links: [{ label: 'Motion', url }] }] }
          : { kind: chamber + '-roll-call', members: [member], ...(key.startsWith('j') ? { journalIssue: '16', journalVoteOrdinal: 3 } : {}) };
        return { key, language, url, title: 'Session', summary: '', date: '2026-11-23', details };
      }));
      const receipt = materializeParliament(fixture.sqlite, { collection, records, session: '45-1', observedAt });
      const scoped = base + '/1/' + child + '?language=fr';
      expect((await fixture.send(scoped, {}, false)).status).toBe(401);
      expect(await (await fixture.send(scoped)).json()).toMatchObject({ items: [{ edition: { key: '1', language: 'fr' },
        ordinal: 1, ...(journal ? { passage: { text: 'Motion adoptée' } } : { member: { memberId: '15', position: 'yea' } }) }] });
      const session = base + '/' + child + '?language=en&limit=1&query=' + (journal ? 'agreed' : 'renee&memberId=15&position=yea');
      expect(await (await fixture.send(session)).json()).toMatchObject({ nextOffset: 1, items: [{ edition: { key: '1' } }] });
      expect(await (await fixture.send(session + '&offset=1&revision=' + receipt.revision)).json()).toMatchObject({
        nextOffset: null, items: [{ edition: { key: secondKey } }] });
      expect((await fixture.send(session + '&revision=' + 'a'.repeat(64))).status).toBe(400);
      if (journal) {
        expect(await (await fixture.send(base + '/coverage')).json()).toMatchObject({ unavailableEditions: { en: 0, fr: 1 } });
        expect(await (await fixture.send(base + '/' + secondKey + '?language=fr')).json()).toMatchObject({ item: { details: { status: 'unavailable', passageCount: 0 } } });
        expect((await fixture.send(scoped + '&position=yea')).status).toBe(400);
      } else {
        if (chamber === 'senate') {
          expect(await (await fixture.send(base + '/coverage')).json()).toMatchObject({ journalOnlyRecordsPerLanguage: 1 });
          expect(await (await fixture.send(base + '/j16-3?language=en')).json()).toMatchObject({
            item: { details: { journalIssue: '16', journalVoteOrdinal: 3 } },
          });
        }
        const paired = await fixture.send(scoped + '&position=paired');
        expect(await paired.json()).toMatchObject({ items: chamber === 'house'
          ? [{ member: { name: 'Renée Example', position: 'yea', paired: true } }] : [] });
        expect(await (await fixture.send(scoped + '&position=nay')).json()).toMatchObject({ items: [] });
        expect(await (await fixture.send(base + '/1?language=fr')).json()).toMatchObject({ item: { details: { memberCount: 1 } } });
      }
    }
  });

  const houseHistoryPath = process.env.CIVICSIGNAL_HOUSE_HISTORY_SQLITE;
  it.skipIf(!houseHistoryPath)('serves the archived 44-1 House divisions and Journal citations in both languages', async () => {
    if (!houseHistoryPath) throw new Error('Missing historical House database.');
    const fixture = await setup(20);
    const { DatabaseSync } = createRequire(import.meta.url)('node:sqlite') as typeof import('node:sqlite');
    const sqlite = new DatabaseSync(houseHistoryPath, { readOnly: true });
    closed.push(() => sqlite.close());
    fixture.env.AUTH_DB = fixture.db;
    fixture.env.CIVIC_DB = localD1(sqlite);
    fixture.env.PARLIAMENT_CATALOGUE_PREVIEW = 'on';
    const votes = '/api/parliament/house-votes';
    const journals = '/api/parliament/house-journals';
    expect((await fixture.send(votes + '/coverage?session=44-1', {}, false)).status).toBe(401);
    expect(await (await fixture.send(votes + '/coverage?session=44-1')).json())
      .toMatchObject({ recordsPerLanguage: 928, latestRecordDate: '2024-12-17' });
    expect(await (await fixture.send(journals + '/coverage?session=44-1')).json())
      .toMatchObject({ recordsPerLanguage: 408, unavailableEditions: { en: 0, fr: 0 } });
    for (const language of ['en', 'fr']) {
      const query = '?session=44-1&language=' + language;
      const voteUrl = `https://www.ourcommons.ca/${language === 'en' ? 'Members/en' : 'deputes/fr'}/votes/44/1/407`;
      expect(await (await fixture.send(votes + '/407' + query)).json())
        .toMatchObject({ item: { key: '407', language, url: voteUrl, date: '2023-06-22', details: { yeas: 321, nays: 0 } } });
      expect(await (await fixture.send(journals + '/218/passages' + query + '&query=407')).json())
        .toMatchObject({ items: expect.arrayContaining([{ edition: expect.objectContaining({ date: '2023-06-21', language }),
          passage: expect.objectContaining({ links: [{ label: 'Recorded vote 407', url: voteUrl }] }), ordinal: expect.any(Number) }]) });
      const page = await (await fixture.send(journals + '/passages' + query + '&query=motion&limit=1')).json() as
        { nextOffset: number; coverage: { revision: string }; items: unknown[] };
      expect(page.nextOffset).toBe(1);
      const next = await (await fixture.send(journals + '/passages' + query + '&query=motion&limit=1&offset=1&revision=' + page.coverage.revision)).json() as
        { items: unknown[] };
      expect(next.items).toHaveLength(1);
      expect(next.items[0]).not.toEqual(page.items[0]);
    }
  });

  const historicalParliament = [
    { session: '44-1', database: process.env.CIVICSIGNAL_PARLIAMENT_44_1_SQLITE, houseVotes: 928, houseLastDate: '2024-12-17',
      counts: { bills: 412, 'house-journals': 408, 'house-votes': 928, 'senate-journals': 250, 'senate-votes': 130, 'senate-roll-calls': 131 },
      senateKey: 'j236-1', senateMembers: 63, houseKey: '149', housePosition: 'yea' },
    { session: '43-2', database: process.env.CIVICSIGNAL_PARLIAMENT_43_2_SQLITE, houseVotes: 185, houseLastDate: '2021-06-23',
      counts: { bills: 201, 'house-journals': 131, 'house-votes': 185, 'senate-journals': 56, 'senate-votes': 36, 'senate-roll-calls': 36 },
      senateKey: '547311', senateMembers: 50, houseKey: '1', housePosition: 'nay' },
    { session: '43-1', database: process.env.CIVICSIGNAL_PARLIAMENT_43_1_SQLITE, houseVotes: 26, houseLastDate: '2020-05-26',
      counts: { bills: 86, 'house-journals': 60, 'house-votes': 26, 'senate-journals': 29, 'senate-votes': 5, 'senate-roll-calls': 5 },
      senateKey: '536888', senateMembers: 80, houseKey: '1', housePosition: 'yea' },
    { session: '42-1', database: process.env.CIVICSIGNAL_PARLIAMENT_42_1_SQLITE, houseVotes: 1379, houseLastDate: '2019-06-19',
      counts: { bills: 441, 'house-journals': 460, 'house-votes': 1379, 'senate-journals': 308, 'senate-votes': 197, 'senate-roll-calls': 197 },
      senateKey: '416549', senateMembers: 53, houseKey: '1', housePosition: 'nay' },
  ];
  for (const scope of historicalParliament) {
    const { database, session } = scope;
    it.skipIf(!database)('serves all seven archived parliamentary collections for session ' + session, async () => {
      if (!database) throw new Error('Missing historical parliamentary database.');
      const fixture = await setup(24);
      const { DatabaseSync } = createRequire(import.meta.url)('node:sqlite') as typeof import('node:sqlite');
      const sqlite = new DatabaseSync(database, { readOnly: true });
      closed.push(() => sqlite.close());
      fixture.env.AUTH_DB = fixture.db;
      fixture.env.CIVIC_DB = localD1(sqlite);
      fixture.env.PARLIAMENT_CATALOGUE_PREVIEW = 'on';
      const endpoint = '/api/parliament/house-roll-calls';
      const sessionQuery = '?session=' + session;
      expect((await fixture.send(endpoint + '/coverage' + sessionQuery, {}, false)).status).toBe(401);
      expect(await (await fixture.send(endpoint + '/coverage' + sessionQuery)).json())
        .toMatchObject({ session, recordsPerLanguage: scope.houseVotes, latestRecordDate: scope.houseLastDate });
      for (const [collection, recordsPerLanguage] of Object.entries(scope.counts)) {
        expect(await (await fixture.send('/api/parliament/' + collection + '/coverage' + sessionQuery)).json())
          .toMatchObject({ session, recordsPerLanguage });
      }
      for (const language of ['en', 'fr']) {
        const query = sessionQuery + '&language=' + language;
        expect(await (await fixture.send('/api/parliament/senate-roll-calls/' + scope.senateKey + query)).json())
          .toMatchObject({ item: { key: scope.senateKey, language, details: { memberCount: scope.senateMembers } } });
        for (const key of ['1', String(scope.houseVotes)]) {
          expect(await (await fixture.send(endpoint + '/' + key + query)).json())
            .toMatchObject({ item: { key, language, details: { memberCount: expect.any(Number) } } });
        }
        if (session === '42-1') {
          expect(await (await fixture.send(endpoint + '/871' + query)).json())
            .toMatchObject({ item: { key: '871', language, url: expect.stringMatching(/#DOC--9996615$/),
              details: { memberCount: 306 } } });
          expect(await (await fixture.send(endpoint + '/871/members' + query + '&position=yea&limit=1')).json())
            .toMatchObject({ items: [{ member: { memberId: null, position: 'yea' } }], nextOffset: 1 });
        }
        const memberPath = endpoint + '/' + scope.houseKey + '/members' + query + '&memberId=89156&position=' + scope.housePosition;
        expect(await (await fixture.send(memberPath)).json())
          .toMatchObject({ items: [{ member: { memberId: '89156', name: 'Ziad Aboultaif', position: scope.housePosition } }] });
        const path = endpoint + '/1/members' + query + '&position=yea&limit=1';
        const page = await (await fixture.send(path)).json() as { nextOffset: number; coverage: { revision: string }; items: unknown[] };
        expect(page.nextOffset).toBe(1);
        const next = await (await fixture.send(path + '&offset=1&revision=' + page.coverage.revision)).json() as { items: unknown[] };
        expect(next.items).toHaveLength(1);
        expect(next.items[0]).not.toEqual(page.items[0]);
      }
    });
  }

  const senate41JournalPath = process.env.CIVICSIGNAL_SENATE_41_2_SQLITE;
  it.skipIf(!senate41JournalPath)('serves the restored 41-2 House and Senate collections', async () => {
    if (!senate41JournalPath) throw new Error('Missing 41-2 Senate Journal database.');
    const fixture = await setup(24);
    const { DatabaseSync } = createRequire(import.meta.url)('node:sqlite') as typeof import('node:sqlite');
    const sqlite = new DatabaseSync(senate41JournalPath, { readOnly: true });
    closed.push(() => sqlite.close());
    fixture.env.AUTH_DB = fixture.db;
    fixture.env.CIVIC_DB = localD1(sqlite);
    fixture.env.PARLIAMENT_CATALOGUE_PREVIEW = 'on';
    const journals = '/api/parliament/senate-journals';
    const rollCalls = '/api/parliament/senate-roll-calls';
    const session = '?session=41-2';
    expect((await fixture.send(journals + '/coverage' + session, {}, false)).status).toBe(401);
    expect(await (await fixture.send(journals + '/coverage' + session)).json())
      .toMatchObject({ session: '41-2', recordsPerLanguage: 162 });
    expect(await (await fixture.send(rollCalls + '/coverage' + session)).json())
      .toMatchObject({ session: '41-2', recordsPerLanguage: 87, journalOnlyRecordsPerLanguage: 87 });
    for (const [collection, recordsPerLanguage] of [['house-journals', 240], ['house-votes', 467], ['house-roll-calls', 467]]) {
      expect(await (await fixture.send('/api/parliament/' + collection + '/coverage' + session)).json())
        .toMatchObject({ session: '41-2', recordsPerLanguage });
    }
    for (const [language, correctedIssue, date] of [['en', '1', '2013-10-16'], ['fr', '131', '2015-04-01']]) {
      const query = session + '&language=' + language;
      expect(await (await fixture.send(journals + '/' + correctedIssue + query)).json())
        .toMatchObject({ item: { key: correctedIssue, language, date } });
      expect(await (await fixture.send(journals + '/149/passages' + query + '&query=C-51')).json())
        .toMatchObject({ items: expect.arrayContaining([
          expect.objectContaining({ edition: expect.objectContaining({ key: '149', language, date: '2015-06-09' }) }),
        ]) });
      const houseRoll = '/api/parliament/house-roll-calls/1';
      expect(await (await fixture.send(houseRoll + query)).json())
        .toMatchObject({ item: { key: '1', language, details: { memberCount: 263 } } });
      expect(await (await fixture.send(houseRoll + '/members' + query + '&position=yea&limit=1')).json())
        .toMatchObject({ nextOffset: 1, items: [{ member: { position: 'yea' } }] });
    }
    expect(await (await fixture.send(rollCalls + '/j148-1' + session + '&language=fr')).json())
      .toMatchObject({ item: { key: 'j148-1', language: 'fr', url: expect.stringMatching(/148jr_2015-06-04\.pdf#page=6$/),
        details: { memberCount: 59, tally: { yeas: 42, nays: 17, abstentions: 0 } } } });
  });

  const proceduralRollCallsPath = process.env.CIVICSIGNAL_PROCEDURAL_ROLL_CALLS_SQLITE;
  it.skipIf(!proceduralRollCallsPath)('serves the scoped bilingual 44-1 procedural roll calls', async () => {
    if (!proceduralRollCallsPath) throw new Error('Missing scoped procedural roll-call database.');
    const fixture = await setup(10);
    const { DatabaseSync } = createRequire(import.meta.url)('node:sqlite') as typeof import('node:sqlite');
    const sqlite = new DatabaseSync(proceduralRollCallsPath, { readOnly: true });
    closed.push(() => sqlite.close());
    fixture.env.AUTH_DB = fixture.db;
    fixture.env.CIVIC_DB = localD1(sqlite);
    fixture.env.PARLIAMENT_CATALOGUE_PREVIEW = 'on';
    const endpoint = '/api/parliament/house-roll-calls';
    expect((await fixture.send(endpoint + '/coverage?session=44-1', {}, false)).status).toBe(401);
    expect(await (await fixture.send(endpoint + '/coverage?session=44-1')).json())
      .toMatchObject({ session: '44-1', recordsPerLanguage: 22 });
    for (const language of ['en', 'fr']) {
      const query = '?session=44-1&language=' + language;
      expect(await (await fixture.send(endpoint + '/149' + query)).json())
        .toMatchObject({ item: { key: '149', language, date: '2022-06-13' } });
      expect(await (await fixture.send(endpoint + '/149/members' + query + '&memberId=89156&position=yea')).json())
        .toMatchObject({ items: [{ member: { memberId: '89156', name: 'Ziad Aboultaif', position: 'yea' } }] });
    }
  });

  const billHistoryPath = process.env.CIVICSIGNAL_BILL_HISTORY_SQLITE;
  it.skipIf(!billHistoryPath)('serves the bilingual LEGISinfo catalogue across the 20 archived sessions', async () => {
    if (!billHistoryPath) throw new Error('Missing historical bill database.');
    const fixture = await setup(50);
    const { DatabaseSync } = createRequire(import.meta.url)('node:sqlite') as typeof import('node:sqlite');
    const sqlite = new DatabaseSync(billHistoryPath, { readOnly: true });
    closed.push(() => sqlite.close());
    fixture.env.AUTH_DB = fixture.db;
    fixture.env.CIVIC_DB = localD1(sqlite);
    fixture.env.PARLIAMENT_CATALOGUE_PREVIEW = 'on';
    const base = '/api/parliament/bills';
    const sessions = { '45-1': 204, '44-1': 412, '43-2': 201, '43-1': 86, '42-1': 441, '41-2': 575, '41-1': 447,
      '40-3': 538, '40-2': 412, '40-1': 77, '39-2': 466, '39-1': 361, '38-1': 395, '37-3': 319, '37-2': 354,
      '37-1': 387, '36-2': 390, '36-1': 438, '35-2': 358, '35-1': 300 };
    expect((await fixture.send(base + '/coverage?session=44-1', {}, false)).status).toBe(401);
    for (const [session, recordsPerLanguage] of Object.entries(sessions)) {
      expect(await (await fixture.send(base + '/coverage?session=' + session)).json())
        .toMatchObject({ session, recordsPerLanguage });
    }
    for (const language of ['en', 'fr']) {
      for (const [bill, legisInfoId] of [['c-10a', 884116], ['c-10b', 940851]]) {
        expect(await (await fixture.send(base + '/' + bill + '?session=37-2&language=' + language)).json())
          .toMatchObject({ item: { key: bill, language, details: { legisInfoId } } });
      }
      const path = base + '?session=44-1&language=' + language + '&query=c-1&limit=1';
      const page = await (await fixture.send(path)).json() as { nextOffset: number; coverage: { revision: string }; items: unknown[] };
      expect(page.nextOffset).toBe(1);
      const next = await (await fixture.send(path + '&offset=1&revision=' + page.coverage.revision)).json() as { items: unknown[] };
      expect(next.items).toHaveLength(1);
      expect(next.items[0]).not.toEqual(page.items[0]);
    }
  });

  const cataloguesPath = process.env.CIVICSIGNAL_PARLIAMENT_SQLITE;
  it.skipIf(!cataloguesPath)('serves the materialized official inventories in both languages', async () => {
    const fixture = await setup(20);
    const { DatabaseSync } = createRequire(import.meta.url)('node:sqlite') as typeof import('node:sqlite');
    if (!cataloguesPath) throw new Error('Missing materialized parliamentary database.');
    const sqlite = new DatabaseSync(cataloguesPath, { readOnly: true });
    closed.push(() => sqlite.close());
    fixture.env.AUTH_DB = fixture.db;
    fixture.env.CIVIC_DB = localD1(sqlite);
    fixture.env.PARLIAMENT_CATALOGUE_PREVIEW = 'on';
    const files = { bills: 'bills.json', 'house-votes': 'votes.json', 'senate-votes': 'senate-votes.json' };
    for (const [collection, file] of Object.entries(files)) {
      const inventory = acquiredParliamentInventory(cataloguesPath, file);
      expect(inventory.collection).toBe(collection);
      const path = '/api/parliament/' + collection;
      for (const language of ['en', 'fr']) {
        const res = await fixture.send(path + '?limit=1&language=' + language);
        expect(res.status).toBe(200);
        const { items, coverage } = await res.json() as { items: { key: string; url: string }[]; coverage: { recordsPerLanguage: number } };
        const editions = inventory.records.filter(record => record.language === language);
        expect(coverage).toMatchObject({ recordsPerLanguage: editions.length, observedAt: new Date(inventory.observedAt).toISOString(),
          session: inventory.session, collection });
        expect(editions.find(item => item.key === items[0].key)?.url).toBe(items[0].url);
        expect(await (await fixture.send(path + '/' + items[0].key + '?language=' + language)).json())
          .toMatchObject({ item: { url: items[0].url, language } });
      }
    }
  });
  const chambersPath = process.env.CIVICSIGNAL_CHAMBERS_SQLITE;
  it.skipIf(!chambersPath)('retrieves a cited decision and an individual vote from each official chamber edition', async () => {
    if (!chambersPath) throw new Error('Missing published chamber database.');
    const { DatabaseSync } = createRequire(import.meta.url)('node:sqlite') as typeof import('node:sqlite');
    const sqlite = new DatabaseSync(chambersPath, { readOnly: true });
    closed.push(() => sqlite.close());
    const rollCalls = acquiredParliamentInventory(chambersPath, 'senate-roll-calls-complete.json');
    expect(rollCalls.collection).toBe('senate-roll-calls');
    const examples = ['en', 'fr'].map(language => ({ language, source: archivedSenateVote(rollCalls, language) }));
    // Twenty-four browse/lookup requests and three dated parliamentary examples precede the Senate checks.
    const expectedUsage = examples.reduce((sum, { source }) => sum + 1 + Math.max(1, Math.ceil(source.yea.length / 100)), 27);
    const fixture = await setup(expectedUsage);
    fixture.env.AUTH_DB = fixture.db;
    fixture.env.CIVIC_DB = localD1(sqlite);
    fixture.env.PARLIAMENT_CATALOGUE_PREVIEW = 'on';
    for (const chamber of ['house', 'senate']) {
      for (const language of ['en', 'fr']) {
        for (const [collection, child] of [['journals', 'passages'], ['roll-calls', 'members']]) {
          const base = '/api/parliament/' + chamber + '-' + collection;
          const qs = '?limit=1&language=' + language;
          const filter = child === 'passages' ? '&query=motion' : '&position=yea';
          const page = await fixture.send(base + '/' + child + qs + filter);
          expect(page.status).toBe(200);
          const { items } = await page.json() as { items: { edition: { key: string; url: string }; ordinal: number }[] };
          expect(items[0].edition.url).toMatch(/^https:/);
          expect(await (await fixture.send(base + '/' + items[0].edition.key + '/' + child + qs + filter)).json())
            .toMatchObject({ items: [items[0]] });
          expect(await (await fixture.send(base + '/' + items[0].edition.key + '?language=' + language)).json())
            .toMatchObject({ item: { url: items[0].edition.url, language } });
        }
      }
    }
    const house = await fixture.send('/api/parliament/house-journals/170/passages?language=fr&query=198');
    expect(await house.json()).toMatchObject({ items: expect.arrayContaining([
      expect.objectContaining({ passage: expect.objectContaining({ links: expect.arrayContaining([
        expect.objectContaining({ url: 'https://www.ourcommons.ca/deputes/fr/votes/45/1/198' }),
      ]) }) }),
    ]) });
    const position = await fixture.send('/api/parliament/house-roll-calls/198/members?language=en&memberId=110791');
    expect(await position.json()).toMatchObject({ items: [{ member: { name: 'Buckley Belanger', paired: true, position: 'yea' } }] });
    const senate = await fixture.send('/api/parliament/senate-journals/102/passages?language=en&query=adopted%20on%20division');
    expect(await senate.json()).toMatchObject({ items: expect.arrayContaining([
      expect.objectContaining({ edition: expect.objectContaining({ key: '102', date: '2026-11-17' }) }),
    ]) });
    for (const { language, source } of examples) {
      const path = '/api/parliament/senate-roll-calls/' + encodeURIComponent(source.key);
      const vote = await fixture.send(path + '?language=' + language);
      expect(await vote.json()).toMatchObject({
        coverage: { journalOnlyRecordsPerLanguage: source.supplemental, observedAt: new Date(rollCalls.observedAt).toISOString() },
        item: { key: source.key, url: source.url, details: source.details },
      });
      const names: string[] = [];
      for (let offset = 0; offset < Math.max(1, source.yea.length); offset += 100) {
        const yeas = await fixture.send(path + '/members?position=yea&limit=100&language=' + language + '&offset=' + offset);
        expect(yeas.status).toBe(200);
        const body = await yeas.json() as { items: { member: { name: string } }[] };
        names.push(...body.items.map(hit => hit.member.name));
      }
      expect(names.sort()).toEqual(source.yea.sort());
    }
    expect(await fixture.count()).toBe(expectedUsage);
  });
});

describe('GEDS directory through the Worker', () => {
  const gedsFixturePath = process.env.CIVICSIGNAL_GEDS_FIXTURE_SQLITE;
  const gedsExportPath = process.env.CIVICSIGNAL_GEDS_SQLITE;
  it.skipIf(!gedsFixturePath)('serves the locally imported directory transfer fixture', async () => {
    if (!gedsFixturePath) throw new Error('Missing local fixture database.');
    const fixture = await setup(5);
    const { DatabaseSync } = createRequire(import.meta.url)('node:sqlite') as typeof import('node:sqlite');
    const db = new DatabaseSync(gedsFixturePath, { readOnly: true });
    closed.push(() => db.close());
    fixture.env.AUTH_DB = fixture.db;
    fixture.env.CIVIC_DB = localD1(db);
    fixture.env.GEDS_PREVIEW = 'on';
    for (const [lang, name] of [['en', 'Programs Branch'], ['fr', 'Direction des programmes']]) {
      const response = await fixture.send('/api/organizations?exact=true&lang=' + lang + '&q=' + encodeURIComponent(name));
      expect(response.status).toBe(200);
      const data = await response.json() as { items: { id: string; name: string }[] };
      expect(data.items).toHaveLength(1);
      const members = await fixture.send('/api/organizations/' + data.items[0].id + '/people?lang=' + lang);
      expect(await members.json()).toMatchObject({ items: expect.arrayContaining([expect.objectContaining({ name: 'Jordan Lee' })]) });
    }
  });
  it.skipIf(!gedsExportPath)('resolves one real unit from both published names and cites the imported contact', async () => {
    if (!gedsExportPath) throw new Error('Missing the imported GEDS export.');
    const fixture = await setup(6);
    const { DatabaseSync } = createRequire(import.meta.url)('node:sqlite') as typeof import('node:sqlite');
    const db = new DatabaseSync(gedsExportPath, { readOnly: true });
    closed.push(() => db.close());
    fixture.env.AUTH_DB = fixture.db;
    fixture.env.CIVIC_DB = localD1(db);
    fixture.env.GEDS_PREVIEW = 'on';

    const snapshot = db.prepare(`SELECT seq, snapshot_id FROM geds_snapshots
      WHERE status = 'published' ORDER BY seq DESC LIMIT 1`).get() as { seq: number; snapshot_id: string } | undefined;
    if (!snapshot) throw new Error('The GEDS export has no published snapshot.');
    const { seq } = snapshot;
    // Choose an unambiguous bilingual unit with a published direct contact.
    // The underlying export supplies the identities and expected result.
    type Organization = { org_id: string; name_en: string; name_fr: string };
    type ContactRole = { person_id: string; role_id: string; contact_value: string; contact_snapshot: string; contact_source_url: string };
    const candidates = db.prepare(`WITH current_orgs AS MATERIALIZED (
        SELECT org_id, name_en, name_fr, name_key_en, name_key_fr, acronym
          FROM geds_organizations WHERE level > 0 AND valid_from_seq <= ?
          AND (valid_to_seq IS NULL OR valid_to_seq > ?)
      ), unique_names AS MATERIALIZED (
        SELECT lookup_key FROM (
          SELECT org_id, name_key_en AS lookup_key FROM current_orgs
          UNION SELECT org_id, name_key_fr FROM current_orgs
          UNION SELECT org_id, lower(acronym) FROM current_orgs
        ) GROUP BY lookup_key HAVING count(*) = 1
      )
      SELECT o.org_id, o.name_en, o.name_fr
      FROM current_orgs o
      WHERE o.name_key_en <> '' AND o.name_key_fr <> '' AND o.name_key_en <> o.name_key_fr
        AND length(o.name_en) <= 200 AND length(o.name_fr) <= 200
        AND o.name_key_en IN (SELECT lookup_key FROM unique_names)
        AND o.name_key_fr IN (SELECT lookup_key FROM unique_names)
      ORDER BY o.org_id`).iterate(seq, seq) as Iterable<Organization>;
    const findContact = db.prepare(`SELECT r.person_id, r.role_id, s.snapshot_id AS contact_snapshot, s.source_url AS contact_source_url,
        coalesce(nullif(r.telephone, ''), r.email) AS contact_value
      FROM geds_roles r JOIN geds_snapshots s ON s.seq = r.valid_from_seq
      WHERE r.org_id = ? AND r.valid_from_seq <= ? AND (r.valid_to_seq IS NULL OR r.valid_to_seq > ?)
        AND r.is_general_office = 0 AND (r.telephone <> '' OR r.email <> '')
      ORDER BY r.role_id LIMIT 1`);
    let unit: (Organization & ContactRole) | undefined;
    for (const candidate of candidates) {
      const contact = findContact.get(candidate.org_id, seq, seq) as ContactRole | undefined;
      if (contact) {
        unit = { ...candidate, ...contact };
        break;
      }
    }
    if (!unit) throw new Error('The GEDS export has no unambiguous bilingual unit with a direct contact.');

    for (const [lang, name] of [['en', unit.name_en], ['fr', unit.name_fr]]) {
      const response = await fixture.send('/api/organizations?exact=true&lang=' + lang + '&q=' + encodeURIComponent(name));
      expect(response.status).toBe(200);
      expect(await response.json()).toMatchObject({ language: lang, snapshot: { id: snapshot.snapshot_id },
        items: [{ id: unit.org_id, name, nameEn: unit.name_en, nameFr: unit.name_fr }] });
    }

    const count = db.prepare(`SELECT count(DISTINCT person_id) AS total FROM geds_roles
      WHERE org_id = ? AND valid_from_seq <= ? AND (valid_to_seq IS NULL OR valid_to_seq > ?)
        AND is_general_office = 0`).get(unit.org_id, seq, seq);
    const members = await fixture.send(`/api/organizations/${unit.org_id}/people?limit=5&lang=en`);
    expect(members.status).toBe(200);
    const page = await members.json() as { items: unknown[]; page: { total: number } };
    expect(page.page.total).toBe(count?.total);
    expect(page.items).toHaveLength(Math.min(5, page.page.total));
    for (const member of page.items) expect(member).toMatchObject({ roles: expect.arrayContaining([
      expect.objectContaining({ organization: expect.objectContaining({ id: unit.org_id }) }),
    ]) });

    const contact = await fixture.send(`/api/people/${unit.person_id}/contact?roleId=${unit.role_id}&organizationId=${unit.org_id}&lang=en`);
    expect(contact.status).toBe(200);
    expect(await contact.json()).toMatchObject({ person: { id: unit.person_id }, reachedVia: 'direct',
      role: { id: unit.role_id, organization: { id: unit.org_id } }, snapshot: { id: snapshot.snapshot_id },
      contact: { value: unit.contact_value, citation: { datasetId: '8ec4a9df-b76b-4a67-8f93-cdbc2e040098',
        resourceUrl: unit.contact_source_url, snapshotId: unit.contact_snapshot,
        text: expect.stringContaining(unit.contact_value) } } });

    const first = db.prepare("SELECT min(effective_at) AS effective_at FROM geds_snapshots WHERE status = 'published'").get();
    if (typeof first?.effective_at !== 'string') throw new Error('The published GEDS snapshot has no effective date.');
    const beforeFirst = new Date(Date.parse(first.effective_at) - 1).toISOString();
    const historical = await fixture.send('/api/organizations?lang=en&asOf=' + encodeURIComponent(beforeFirst));
    expect(historical.status).toBe(404);
    expect((await historical.json() as { code: string }).code).toBe('NO_SNAPSHOT_AS_OF');

    const benchmark = JSON.parse(readFileSync(new URL('../docs/evidence/2026-11-24/geds-full-import.json', import.meta.url), 'utf8')) as {
      source: { snapshotId: string; originalHash: string; csvHash: string };
      acceptance: { unit: { id: string; nameEn: string; nameFr: string } };
    };
    const pinned = db.prepare(`SELECT effective_at FROM geds_snapshots WHERE status = 'published' AND snapshot_id = ?
      AND zip_sha256 = ? AND csv_sha256 = ?`).get(benchmark.source.snapshotId, benchmark.source.originalHash, benchmark.source.csvHash);
    if (typeof pinned?.effective_at === 'string') {
      const expected = benchmark.acceptance.unit;
      for (const [lang, name] of [['en', expected.nameEn], ['fr', expected.nameFr]]) {
        const response = await fixture.send('/api/organizations?' + new URLSearchParams({ exact: 'true', lang, q: name, asOf: pinned.effective_at }));
        expect(response.status).toBe(200);
        expect(await response.json()).toMatchObject({ snapshot: { id: benchmark.source.snapshotId },
          items: expect.arrayContaining([expect.objectContaining({ id: expected.id, name })]) });
      }
    }
    expect(await fixture.count()).toBe(pinned ? 6 : 4);
  });
  it('serves discovery and meters an authenticated French organization lookup', async () => {
    const fixture = await setup(4);
    const path = '/api/organizations?lang=fr&q=gestion';
    const doc = await fixture.send('/api/geds/openapi.json', {}, false);
    expect(doc.status).toBe(200);
    expect(await doc.json()).toMatchObject({ paths: { '/api/people': { get: {} } } });
    expect((await fixture.send(path, {}, false)).status).toBe(401);
    expect((await fixture.send(path)).status).toBe(501);
    const { gedsDatabase, refreshFixture } = await import('./helpers/geds');
    const directory = gedsDatabase();
    closed.push(() => directory.raw.close());
    await refreshFixture(directory.db, directory.archive, 'snapshot-a.csv', '2026-01-01T00:00:00Z');
    fixture.env.AUTH_DB = fixture.db;
    fixture.env.CIVIC_DB = localD1(directory.raw);
    fixture.env.GEDS_PREVIEW = 'on';
    expect(await publishedEditions(fixture, 'geds')).toHaveLength(2);
    const found = await fixture.send(path);
    expect(found.status).toBe(200);
    expect(await found.json()).toMatchObject({ language: 'fr', items: expect.arrayContaining([expect.objectContaining({ id: expect.any(String) })]) });
    expect(await fixture.count()).toBe(1);
  });
});

describe('committee calls through the Worker against the acquired corpus', () => {
  const committeePath = process.env.CIVICSIGNAL_COMMITTEES_D1;
  const receiptPath = process.env.CIVICSIGNAL_COMMITTEE_CALLS_RECEIPT;
  it.skipIf(!committeePath)('computes dated states and follows bilingual listings to their acquired studies', async () => {
    if (!committeePath) throw new Error('The committee corpus is required.');
    const fixture = await setup(20);
    const { DatabaseSync } = createRequire(import.meta.url)('node:sqlite') as { DatabaseSync: typeof SqliteDatabase };
    fixture.env.AUTH_DB = fixture.db;
    const db = new DatabaseSync(committeePath, { readOnly: true });
    closed.push(() => db.close());
    const acquisition = new DatabaseSync(committeeAcquisitionPath, { readOnly: true });
    closed.push(() => acquisition.close());
    acquisition.exec('BEGIN');
    db.exec('BEGIN');
    fixture.env.COMMITTEE_DB = localD1(db);
    fixture.env.COMMITTEE_CORPUS_PREVIEW = 'on';

    const receipt = receiptPath ? JSON.parse(readFileSync(receiptPath, 'utf8')) as CommitteeCallsReceipt : undefined;
    const archive = committeeCallRows(acquisition);
    const original = frozenCalls();
    const stamps = archive.map(row => committeeCallTime(row.metadata.lastListedAt ?? row.metadata.observedAt));
    const asOf = committeeCallTime(receipt?.observedAt ?? stamps.sort().at(-1) ?? String(committeeCutoff(acquisition)));
    const all = archive.map(row => committeeCallExpected(acquisition, row, asOf));
    let requests = 0;
    async function read(suffix: string, parameters: Record<string, string>) {
      const query = new URLSearchParams({ asOf, ...parameters });
      const response = await fixture.send(`/api/committees/${committeeSession}/calls${suffix}?${query}`);
      expect(response.status).toBe(200);
      requests++;
      return response.json() as Promise<unknown>;
    }
    async function verifyPages(language: 'en' | 'fr', expected: typeof all, query?: string) {
      const limit = 100;
      for (let offset = 0; ; offset += limit) {
        const page = CommitteeCallsResponseSchema.parse(await read('', { language, limit: String(limit),
          offset: String(offset), ...(query ? { query } : {}) }));
        expect(page).toMatchObject({ asOf, session: committeeSession, offset, limit,
          items: expected.slice(offset, offset + limit), hasMore: expected.length > offset + limit });
        if (!page.hasMore) return;
      }
    }
    await verifyPages('en', all.filter(call => call.language === 'en'));
    await verifyPages('fr', all.filter(call => call.language === 'fr'));
    const apprenticeship = committeeCallRows(acquisition, 'apprenticeship').filter(call => call.language === 'en')
      .map(call => committeeCallExpected(acquisition, call, asOf));
    await verifyPages('en', apprenticeship, 'apprenticeship');
    if (receipt) verifyCommitteeCallReceipt(receipt, all, asOf);
    const sample = all.find(call => call.id === original.detail.id) ?? all[0];
    const details = sample ? await Promise.all((['en', 'fr'] as const).map(async language => {
      const expected = all.find(call => call.language === language && call.id === sample.id);
      const detail = CommitteeCallDetailResponseSchema.parse(await read('/' + sample.id, { language }));
      if (!expected) expect(detail).toMatchObject({ state: 'not-found', id: sample.id, language });
      else expect(detail).toMatchObject({ state: 'found', item: expected,
        related: committeeCallRelated(acquisition, language, String(expected.study?.id ?? '') || null) });
      return detail;
    })) : [];
    if (asOf === committeeCallTime(original.acquisition.observedAt)) {
      expect(all.filter(call => call.language === 'en')).toHaveLength(original.acquisition.callsPerEdition.en);
      expect(all.filter(call => call.language === 'fr')).toHaveLength(original.acquisition.callsPerEdition.fr);
      expect(all.filter(call => call.language === 'en' && call.status === 'open')).toHaveLength(original.queries.englishOpenNow);
      expect(apprenticeship).toHaveLength(original.queries.apprenticeship.items);
      expect(details[0]).toMatchObject({ state: 'found', related: original.detail.related,
        item: { id: original.detail.id, study: original.detail.study, instructionUrl: original.detail.instructionUrl,
          status: original.detail.status, statusBasis: original.detail.statusBasis,
          instructionsTruncated: original.detail.instructionsTruncated } });
      if (details[0]?.state === 'found') expect(details[0].item.instructions).toHaveLength(original.detail.instructionsCharacters);
      expect(details[1]).toMatchObject({ state: 'found', item: { status: original.detail.frenchStatus } });
    }
    expect(await fixture.count()).toBe(requests);
  }, 30_000);

  function verifyCommitteeCallReceipt(receipt: CommitteeCallsReceipt, all: ReturnType<typeof committeeCallExpected>[], asOf: string) {
    expect(receipt.session).toBe(committeeSession);
    const key = (call: { id: string; language: string }) => `${call.id}/${call.language}`;
    const listed = all.filter(call => call.listed);
    expect(listed.map(key).sort()).toEqual(receipt.calls.map(key).sort());
    const archived = new Map(all.map(call => [key(call), call]));
    for (const call of receipt.calls) {
      expect(archived.get(key(call))).toMatchObject({ title: call.title, url: call.citation,
        committee: { id: call.committeeId }, lastListedAt: asOf, instructionUrl: call.instructionUrl,
        deadline: call.deadline, contentWarning: call.hasContentWarning });
    }
    for (const call of receipt.droppedCalls ?? []) {
      expect(archived.get(key(call))).toMatchObject({ listed: false, lastListedAt: committeeCallTime(call.lastListedAt) });
    }
  }
});

describe('consultations through the Worker against the acquired catalogue', () => {
  const cataloguePath = process.env.CIVICSIGNAL_CONSULTATIONS_SQLITE;
  const receiptPath = process.env.CIVICSIGNAL_CONSULTATIONS_RECEIPT;
  const aiId = 'esdc-edsc_C-1235757';

  async function verifyAcquiredChanges(receipt: ConsultationReceipt | undefined, records: ConsultationFacts[],
    lookup: (id: string) => Promise<ConsultationLookupResponse>) {
    if (!receipt) return 0;
    const archive = new Map(records.map(record => [record.id, record]));
    const samples = ['changed', 'added', 'removed'].flatMap(event =>
      receipt.changes.sample.find(entry => entry.event === event) ?? []);
    for (const { id, event, changedFields } of samples) {
      const changed = await lookup(id);
      expect(changed.revisions[0]).toMatchObject({ observedAt: receipt.observedAt, event,
        changedFields: filterMetadataChangedFields(changedFields) });
      expect(changed.revisions[0]?.revision).toBe(changed.item?.revision);
      const expected = archive.get(id);
      expect(changed.item).toMatchObject(event === 'removed'
        ? { id, removedAt: receipt.observedAt }
        : { ...archivedConsultationMetadata(expected!), id, removedAt: null });
      expect(changed.item).not.toHaveProperty('description');
      expect(changed.item).not.toHaveProperty('reportAvailableOnline');
      expect(archive.has(id)).toBe(event !== 'removed');
    }
    return samples.length;
  }

  function verifyFrozenConsultations({ english, french, later, detail, coverage }: { english: ConsultationSearchResponse;
    french: ConsultationSearchResponse; later: ConsultationSearchResponse;
    detail: ConsultationLookupResponse; coverage: ConsultationCoverage }) {
    expect(english.items.length).toBeGreaterThan(0);
    expect(english.items.find(item => item.id === aiId)?.state).toBe('open');
    expect(later.items.find(item => item.id === aiId)?.state).toBe('closed');
    expect(french.items.some(item => item.id === aiId
      && /intelligence artificielle/i.test(item.title))).toBe(true);
    expect(detail.item).toMatchObject({ id: aiId, statusCode: 'O', revision: 1,
      dates: { start: '2026-10-27', end: '2027-01-29' },
      institution: { en: 'Employment and Social Development Canada' },
      editions: { en: { title: expect.stringMatching(/Digital Technologies/) } } });
    expect(detail.revisions).toHaveLength(1);
    expect(detail.revisions[0]).toMatchObject({ revision: 1, event: 'added', changedFields: [] });
    expect(coverage.counts).toMatchObject({ total: 5208,
      byState: { open: 71, planned: 10, closed: 5127, unknown: 0 }, stale: 0 });
    expect(coverage.editions).toMatchObject({ missingDescriptionFr: 8, missingTitleFr: 0,
      profileLinkKinds: { official: 4890, 'third-party-wrapper': 3, missing: 209, unparsable: 106 } });
    expect(coverage.reports.available).toBe(772);
    expect(coverage.revisions.total).toBe(5208);
  }

  it.skipIf(!cataloguePath)('serves reconciled coverage, bilingual results and revisions from the acquired observation', async () => {
    if (!cataloguePath) throw new Error('The consultation catalogue is required.');
    const fixture = await setup(10);
    const { DatabaseSync } = createRequire(import.meta.url)('node:sqlite') as { DatabaseSync: typeof SqliteDatabase };
    const db = new DatabaseSync(cataloguePath, { readOnly: true });
    closed.push(() => db.close());
    db.exec('BEGIN');
    fixture.env.AUTH_DB = fixture.db;
    fixture.env.CONSULTATIONS_DB = localD1(db, { existingReadTransaction: true });
    fixture.env.CONSULTATIONS_PREVIEW = 'on';

    const observation = db.prepare(`SELECT observed_at AS observedAt,revision,csv_sha256 AS csvSha256,
      schema_sha256 AS schemaSha256 FROM consultations_catalogues WHERE source='canada'`)
      .get() as ConsultationObservation | undefined;
    if (!observation) throw new Error('The acquired consultation observation is missing.');
    const { records, csvBytes, schemaBytes } = acquiredConsultations(cataloguePath, observation);
    const original = isBaselineConsultationObservation(observation);
    const at = original ? baselineConsultations.observedAt : observation.observedAt;
    const receipt = receiptPath
      ? JSON.parse(readFileSync(receiptPath, 'utf8')) as ConsultationReceipt
      : undefined;
    if (receipt) {
      expect(receipt).toMatchObject({ observedAt: observation.observedAt, revision: observation.revision,
        csv: { sha256: observation.csvSha256, bytes: csvBytes, rows: records.length },
        schema: { sha256: observation.schemaSha256, bytes: schemaBytes },
        counts: { rows: records.length } });
    }
    const history = db.prepare(`SELECT count(*) AS revisions,
      (SELECT count(*) FROM consultations_records WHERE removed_at IS NOT NULL) AS removed,
      (SELECT count(*) FROM consultations_records WHERE removed_at IS NULL AND observed_at < ?) AS stale
      FROM consultations_revisions`).get(observation.observedAt);
    let metered = 0;
    const read = async (path: string, parameters: Record<string, string>) => {
      const response = await fixture.send(path + '?' + new URLSearchParams(parameters));
      expect(response.status, path).toBe(200);
      metered++;
      return response.json() as Promise<unknown>;
    };
    const coverage = ConsultationCoverageSchema.parse(await read('/api/consultations/coverage', { asOf: at }));
    expect(coverage).toMatchObject({ observedAt: observation.observedAt, csvSha256: observation.csvSha256,
      schemaSha256: observation.schemaSha256, ...archivedConsultationCoverage(records, at) });
    expect(coverage.counts).toMatchObject({ stale: receipt?.counts.stale ?? history?.stale, removed: history?.removed });
    expect(coverage.revisions.total).toBe(history?.revisions);

    const readSearch = async (language: 'en' | 'fr', query: string, asOf: string) => {
      const expected = archivedConsultationSearch(records, language, query, asOf);
      const result = ConsultationSearchResponseSchema.parse(await read('/api/consultations',
        { language, query, asOf, limit: '100' }));
      expect(result).toMatchObject({ observedAt: observation.observedAt, asOf, nextOffset: null });
      expect(result.items.map(item => item.id).sort()).toEqual(expected.map(item => item.id).sort());
      const byId = new Map(result.items.map(item => [item.id, item]));
      for (const match of expected) expect(byId.get(match.id)).toMatchObject(match);
      return result;
    };
    const sample = records.find(record => record.id === aiId) ?? records[0];
    if (!sample) throw new Error('The consultation source has no record for a bilingual query.');
    const queryFor = (language: 'en' | 'fr', query: string) => {
      const matches = archivedConsultationSearch(records, language, query, at);
      return matches.length && matches.length <= 100 ? query : sample.editions[language].title.slice(0, 256).trim();
    };
    const englishQuery = queryFor('en', 'artificial intelligence');
    const english = await readSearch('en', englishQuery, at);
    const french = await readSearch('fr', queryFor('fr', 'intelligence artificielle'), at);
    expect(english.items.length).toBeGreaterThan(0);
    expect(french.items.length).toBeGreaterThan(0);
    const later = await readSearch('en', englishQuery, '2027-03-01T00:00:00.000Z');

    const lookup = async (id: string) => ConsultationLookupResponseSchema.parse(await read(
      `/api/consultations/${id}`, { asOf: at }));
    const detail = await lookup(sample.id);
    expect(detail).toMatchObject({ observedAt: observation.observedAt,
      item: { ...archivedConsultationMetadata(sample), removedAt: null } });
    expect(detail.item).not.toHaveProperty('description');
    expect(detail.item).not.toHaveProperty('reportAvailableOnline');
    expect(detail).not.toHaveProperty('participationNotices');
    expect(detail.revisions[0]?.revision).toBe(detail.item?.revision);
    const checkedChanges = await verifyAcquiredChanges(receipt, records, lookup);
    if (original) verifyFrozenConsultations({ english, french, later, detail, coverage });

    const discovery = await (await fixture.send('/.well-known/civicsignal.json', {}, false)).json() as {
      sources: { id: string; status: string; editions: { language: string; request: string }[] }[] };
    const source = discovery.sources.find(entry => entry.id === 'consultations');
    expect(source?.status).toBe('available');
    expect(source?.editions.map(edition => edition.language)).toEqual(['en', 'fr']);
    expect(source?.editions[0]?.request).toContain('/api/consultations?language=en');
    expect((await fixture.send('/api/consultations/openapi.json', {}, false)).status).toBe(200);
    expect((await fixture.send('/api/consultations?language=en&query=water', {}, false)).status).toBe(401);
    expect(metered).toBe(5 + checkedChanges);
    expect(await fixture.count()).toBe(metered);
  }, 15_000);

  const noticeCataloguePath = process.env.CIVICSIGNAL_CONSULTATIONS_SQLITE;
  const noticeIndexPath = process.env.CIVICSIGNAL_CONSULTATION_NOTICES_SQLITE;
  it.skipIf(!noticeIndexPath)(
    'keeps archived English and French participation instructions out of metadata-only lookups', async () => {
      if (!noticeCataloguePath || !noticeIndexPath) throw new Error('Supply the acquired consultation catalogue and notice index.');
      const { DatabaseSync } = createRequire(import.meta.url)('node:sqlite') as { DatabaseSync: typeof SqliteDatabase };
      const catalogueDb = new DatabaseSync(noticeCataloguePath, { readOnly: true });
      const noticesDb = new DatabaseSync(noticeIndexPath, { readOnly: true });
      closed.push(() => catalogueDb.close(), () => noticesDb.close());
      catalogueDb.exec('BEGIN');
      noticesDb.exec('BEGIN');
      const observation = catalogueDb.prepare(`SELECT revision, observed_at FROM consultations_catalogues WHERE source='canada'
        ORDER BY observed_at DESC LIMIT 1`).get() as { revision: string; observed_at: string };
      const open = catalogueDb.prepare(`SELECT id FROM consultations_records WHERE removed_at IS NULL
        AND observed_at=? AND state_at_observation='open' ORDER BY id`).all(observation.observed_at) as { id: string }[];
      const fixture = await setup(open.length + 1);
      fixture.env.AUTH_DB = fixture.db;
      fixture.env.CIVIC_DB = localD1(catalogueDb, { existingReadTransaction: true });
      fixture.env.CONSULTATION_NOTICES_DB = localD1(noticesDb, { existingReadTransaction: true });
      fixture.env.CONSULTATIONS_PREVIEW = 'on';

      const coverage = await fixture.send(`/api/consultations/coverage?asOf=${encodeURIComponent(observation.observed_at)}`);
      expect(coverage.status).toBe(200);
      expect(ConsultationCoverageSchema.parse(await coverage.json()).counts.byState.open).toBe(open.length);
      for (const { id } of open) {
        const archived = archivedNoticeEditions(noticesDb, observation.revision, id, process.env.CIVICSIGNAL_CONSULTATION_NOTICE_ARCHIVE_ROOT);
        expect(archived.map(row => row.language), id).toEqual(['en', 'fr']);
        const response = await fixture.send(`/api/consultations/${encodeURIComponent(id)}`);
        expect(response.status, id).toBe(200);
        const body = await response.json();
        const detail = ConsultationLookupResponseSchema.parse(body);
        expect(detail).not.toHaveProperty('participationNotices');
        expect(detail.item).not.toHaveProperty('description');
        const serialized = JSON.stringify(body);
        for (const row of archived) {
          for (const section of row.sections) {
            expect(serialized, id).not.toContain(section.quote);
            expect(serialized, id).not.toContain(section.heading);
          }
        }
      }
      expect(await fixture.count()).toBe(open.length + 1);
    }, 30_000);
});

describe('funding programme API through the Worker', () => {
  it('publishes public discovery, enforces preview and workspace auth, and meters cited bilingual requests', async () => {
    const fixture = await setup(4);
    const { materializeFunding } = await import('../scripts/materialize-funding');
    const indexes = { en: 'https://nserc.canada.ca/en/cci', fr: 'https://nserc.canada.ca/fr/cci' };
    const edition = (id: string, language: 'en' | 'fr') => ({
      id, language,
      title: id === 'nserc-alpha' ? language === 'fr' ? 'Subvention de renouvellement' : 'Renewal Grant'
        : language === 'fr' ? 'Bourse de recherche' : 'Research Fellowship',
      url: `https://nserc.canada.ca/${language}/${id}`,
      status: id === 'nserc-alpha' ? 'open' : 'closed',
      statusText: id === 'nserc-alpha' ? language === 'fr' ? 'Les demandes sont ouvertes.' : 'Applications are open.' : null,
      availability: 'published',
      sections: [{ field: 'eligibility', heading: language === 'fr' ? 'Admissibilité' : 'Eligibility',
        text: id === 'nserc-alpha'
          ? language === 'fr' ? 'Le programme finance le renouvellement des laboratoires canadiens.'
            : 'The programme funds renewal of Canadian research laboratories.'
          : language === 'fr' ? 'Le programme soutient les chercheurs canadiens.' : 'The programme supports Canadian researchers.',
        url: `https://nserc.canada.ca/${language}/${id}#eligibility` }],
    });
    const published = materializeFunding(fixture.sqlite, { source: 'nserc', observedAt: '2026-11-23T18:00:00Z', indexes,
      records: ['nserc-alpha', 'nserc-beta'].flatMap(id => (['en', 'fr'] as const).map(language => edition(id, language))), gaps: [] });

    const discovery = await fixture.send('/.well-known/civicsignal.json', {}, false);
    expect(discovery.status).toBe(200);
    const specResponse = await fixture.send('/api/funding-programs/openapi.json', {}, false);
    expect(specResponse.status).toBe(200);
    const spec = await specResponse.json() as { paths: Record<string, { get?: { security?: unknown[] } }> };
    expect(spec.paths).toHaveProperty('/api/funding-programs');
    expect(spec.paths['/api/funding-programs/openapi.json']?.get?.security).toEqual([]);

    const path = '/api/funding-programs?source=nserc&language=fr&query=renouvellement&limit=1';
    expect((await fixture.send(path, {}, false)).status).toBe(401);
    expect((await fixture.send(path, { headers: { Authorization: 'Bearer invalid-key' } }, false)).status).toBe(401);
    expect((await fixture.send(path)).status).toBe(501);
    expect(await fixture.count()).toBe(0);

    fixture.env.FUNDING_PREVIEW = 'on';
    expect((await fixture.send('/api/funding-programs?source=nserc&language=fr&limit=not-a-number')).status).toBe(400);
    expect(await fixture.count()).toBe(0);
    const result = await fixture.send(path);
    expect(result.status).toBe(200);
    const resultBody = await result.json() as { items: Record<string, unknown>[] } & Record<string, unknown>;
    expect(resultBody).toMatchObject({ source: 'nserc', revision: published.revision, observedAt: '2026-11-23T18:00:00.000Z',
      rights: { metadataOnly: true, nonCommercialOnly: true, commercialUse: 'not-approved' },
      items: [{ id: 'nserc-alpha', language: 'fr', revision: expect.any(String),
        title: 'Subvention de renouvellement', url: 'https://nserc.canada.ca/fr/nserc-alpha',
        status: 'open', statusText: 'Les demandes sont ouvertes.', availability: 'published' }],
    });
    expect(resultBody.items[0]).not.toHaveProperty('match');
    expect(resultBody.items[0]).not.toHaveProperty('sections');
    expect(JSON.stringify(resultBody)).not.toContain('finance le renouvellement');
    const lookup = await fixture.send('/api/funding-programs/nserc-alpha?language=fr');
    expect(lookup.status).toBe(200);
    const lookupBody = await lookup.json() as { item?: Record<string, unknown> } & Record<string, unknown>;
    expect(lookupBody).toMatchObject({ observedAt: '2026-11-23T18:00:00.000Z', revision: published.revision,
      rights: { metadataOnly: true },
      item: { id: 'nserc-alpha', title: 'Subvention de renouvellement', availability: 'published' } });
    expect(lookupBody.item).not.toHaveProperty('sections');
    expect(JSON.stringify(lookupBody)).not.toContain('finance le renouvellement');
    const history = await fixture.send('/api/funding-programs/nserc-alpha/versions?language=fr');
    expect(history.status).toBe(200);
    const historyBody = await history.json() as { items: Array<{ edition: Record<string, unknown> }> } & Record<string, unknown>;
    expect(historyBody).toMatchObject({ observedAt: '2026-11-23T18:00:00.000Z', revision: published.revision,
      rights: { metadataOnly: true }, items: [{ event: 'added', edition: { language: 'fr' } }] });
    expect(historyBody.items[0].edition).not.toHaveProperty('sections');
    expect(JSON.stringify(historyBody)).not.toContain('finance le renouvellement');
    const coverage = await fixture.send('/api/funding-programs/coverage?source=nserc');
    expect(coverage.status).toBe(200);
    expect(await coverage.json()).toMatchObject({ source: 'nserc', revision: published.revision,
      rights: { metadataOnly: true, nonCommercialOnly: true },
      records: 4, recordsPerLanguage: { en: { total: 2, searchable: 2, metadataOnly: 0 }, fr: { total: 2, searchable: 2, metadataOnly: 0 } } });
    expect(await fixture.count()).toBe(4);
    expect((await fixture.send(path)).status).toBe(429);
    expect(await fixture.count()).toBe(4);
  });
});

describe('departmental publications through the Worker', () => {
  const path = '/api/departmental-publications';
  const sourcePath = process.env.CIVICSIGNAL_ECCC_SQLITE;
  it('publishes the local contract and checks authorization before preview access', async () => {
    const fixture = await setup();
    const contract = await fixture.send(path + '/openapi.json', {}, false);
    expect(contract.status).toBe(200);
    expect((await contract.json() as { paths: object }).paths).toHaveProperty(path + '/{id}/versions');
    expect((await fixture.send(path + '/coverage', {}, false)).status).toBe(401);
    expect((await fixture.send(path + '/coverage')).status).toBe(501);
    expect(await fixture.count()).toBe(0);
  });

  it.skipIf(!sourcePath)('queries each published language, original and version with the acquired ECCC database', async () => {
    const { DatabaseSync } = createRequire(import.meta.url)('node:sqlite') as typeof import('node:sqlite');
    if (!sourcePath) throw new Error('Missing acquired departmental database');
    const source = new DatabaseSync(sourcePath, { readOnly: true });
    closed.push(() => source.close());
    const gapPageSize = 100;
    const historicalGaps = Number(source.prepare('SELECT COUNT(*) AS n FROM dp_gaps').get()?.n);
    const gapPages = Math.ceil((historicalGaps + 1) / gapPageSize);
    const fixture = await setup(40 + gapPages);
    fixture.env.DEPARTMENTAL_PUBLICATIONS_DB = localD1(source);
    fixture.env.DEPARTMENTAL_PUBLICATIONS_PREVIEW = 'on';
    const get = async (url: string) => {
      const response = await fixture.send(url);
      expect(response.status).toBe(200);
      return await response.json() as Record<string, unknown>;
    };
    const coverage = await get(path + '/coverage?limit=1');
    expect(coverage.documents).toBe(source.prepare('SELECT count(*) AS n FROM dp_documents').get()?.n);
    expect(coverage.passages).toBe(source.prepare('SELECT count(*) AS n FROM dp_passages').get()?.n);
    expect(coverage.alternateDocuments).toBe(source.prepare("SELECT count(*) AS n FROM dp_alternate_documents WHERE status='verified'").get()?.n);
    expect(coverage.alternatePassages).toBe(source.prepare(`SELECT count(*) AS n FROM dp_passages p
      JOIN dp_alternate_documents a ON a.id=p.document_id WHERE a.status='verified'`).get()?.n);
    if (coverage.nextCursor) expect((await get(path + '/coverage?limit=1&cursor=' + String(coverage.nextCursor))).gaps)
      .not.toEqual(coverage.gaps);
    for (const language of ['en', 'fr']) {
      const sample = source.prepare(`SELECT p.work_id,p.document_id,p.content_sha256,p.source_sha256,p.citation_url,p.text,p.passage_id FROM dp_passages p
        JOIN dp_documents d ON d.id=p.document_id
        WHERE p.language=? AND p.kind='heading' AND length(p.text) BETWEEN 4 AND 100 ORDER BY p.passage_id LIMIT 1`).get(language);
      if (!sample) throw new Error('No acquired heading in ' + language);
      const params = new URLSearchParams({ query: String(sample.text), language, workId: String(sample.work_id), limit: '100' });
      const hits = await get(path + '?' + params);
      expect(hits.items).toEqual(expect.arrayContaining([expect.objectContaining({
        passage_id: sample.passage_id, citation_url: sample.citation_url, source_sha256: sample.source_sha256,
      })]));
      const work = path + '/' + sample.work_id;
      expect((await get(work + '?language=' + language)).documents).toEqual(expect.arrayContaining([
        expect.objectContaining({ id: sample.document_id, sha256: sample.source_sha256 }),
      ]));
      expect((await get(work + '/versions?limit=100&language=' + language)).items).toEqual(expect.arrayContaining([
        expect.objectContaining({ document_id: sample.document_id, content_sha256: sample.content_sha256 }),
      ]));
    }
    const alternate = source.prepare(`SELECT p.work_id,p.language,p.passage_id,p.source_sha256,p.citation_url,p.text,
      a.origin_url,a.origin_sha256,a.hreflang,a.identity_method,a.url AS target_url,a.heading
      FROM dp_passages p JOIN dp_alternate_documents a ON a.id=p.document_id
      WHERE a.status='verified' AND p.kind='heading'
        AND NOT EXISTS(SELECT 1 FROM dp_editions e WHERE e.work_id=p.work_id AND e.language=p.language)
      ORDER BY p.passage_id LIMIT 1`).get() as Record<string, unknown> | undefined;
    if (!alternate) throw new Error('No verified alternate-only ECCC passage in the acquired database');
    const alternateQuery = new URLSearchParams({ query: String(alternate.text), language: String(alternate.language),
      workId: String(alternate.work_id), limit: '100' });
    const alternateHits = await get(path + '?' + alternateQuery);
    expect(alternateHits.items).toEqual(expect.arrayContaining([expect.objectContaining({
      passage_id: alternate.passage_id,
      discovery_method: 'publisher-alternate',
      indexed_edition_available: false,
      origin_url: alternate.origin_url,
      origin_sha256: alternate.origin_sha256,
      hreflang: alternate.hreflang,
      identity_method: alternate.identity_method,
      citation_url: alternate.citation_url,
      source_sha256: alternate.source_sha256,
    })]));
    const alternateEdition = await get(path + '/' + String(alternate.work_id) + '?language=' + String(alternate.language));
    expect(alternateEdition.edition).toBeNull();
    expect(alternateEdition.documents).toEqual([]);
    expect(alternateEdition.alternateDocuments).toEqual(expect.arrayContaining([expect.objectContaining({
      url: alternate.target_url,
      heading: alternate.heading,
      origin_url: alternate.origin_url,
      origin_sha256: alternate.origin_sha256,
      hreflang: alternate.hreflang,
      identity_method: alternate.identity_method,
    })]));
    const gapDirectory = mkdtempSync(join(tmpdir(), 'eccc-alternate-gap-'));
    const gapPath = join(gapDirectory, 'serving.sqlite');
    cpSync(sourcePath, gapPath);
    const gapFixture = new DatabaseSync(gapPath);
    closed.push(() => { gapFixture.close(); rmSync(gapDirectory, { recursive: true, force: true }); });
    const gapDocument = gapFixture.prepare(`SELECT id,language,url FROM dp_alternate_documents
      WHERE status='verified' LIMIT 1`).get() as { id: string; language: string; url: string } | undefined;
    if (!gapDocument) throw new Error('No verified alternate document available for the coverage-gap fixture');
    gapFixture.prepare('UPDATE dp_extraction_runs SET gaps_json=? WHERE singleton=1')
      .run(JSON.stringify([{ document_id: gapDocument.id, reason: 'fixture alternate extraction gap' }]));
    fixture.env.DEPARTMENTAL_PUBLICATIONS_DB = localD1(gapFixture);
    const gapRequest = path + '/coverage?limit=' + gapPageSize;
    let cursor = '';
    let extractionGap;
    for (let page = 0; page < gapPages; page++) {
      const coverageWithAlternateGap = await get(gapRequest + cursor);
      extractionGap = (coverageWithAlternateGap.gaps as { id: string; kind: string }[])
        .find(gap => gap.id === gapDocument.id && gap.kind === 'extraction');
      if (extractionGap || !coverageWithAlternateGap.nextCursor) break;
      cursor = '&cursor=' + String(coverageWithAlternateGap.nextCursor);
    }
    expect(extractionGap).toEqual(expect.objectContaining({
      id: gapDocument.id,
      kind: 'extraction',
      language: gapDocument.language,
      url: gapDocument.url,
      reason: 'fixture alternate extraction gap',
    }));
    expect((await fixture.send(path + '?query=test&language=en&cursor=' + 'a'.repeat(64) + '.1')).status).toBe(400);
  });
});
describe('calibration collector through the metered Worker serving path', () => {
  const dataset = validateV1Dataset(rawQuestions);
  const questions = dataset.questions.filter((question) => question.split === 'calibration');
  type Fixture = Awaited<ReturnType<typeof setup>>;

  // The calibration labels were verified at the dataset revision, so publish the
  // fixture corpus under that revision and seed one gold row per answerable question.
  function seedCalibrationCorpus(fixture: Fixture) {
    fixture.sqlite.prepare("UPDATE corpus_state SET commit_sha = ?, parser_version = ? WHERE corpus_id = 'statutes-canada'")
      .run(dataset.revision, 'statutes-v2');
    const insert = fixture.sqlite.prepare(`INSERT INTO statute_sections
      (id, corpus_id, act, citation, section, status, heading, text, source_url, jurisdiction, in_force, language)
      VALUES (?, 'statutes-canada', ?, ?, ?, 'in-force', 'Fixture provision', ?, ?, 'CA', 1, ?)`);
    for (const question of questions) {
      if (!question.gold) continue;
      insert.run(question.gold.rowIds[0]!, question.gold.act, question.gold.act, question.gold.section,
        question.provenance.evidence, question.provenance.sourceUrl ?? 'https://example.test/fixture', question.language);
    }
  }

  // Deterministic per-question fakes: the embedded vector carries the question's
  // position, so the encoder and the index always agree without shared state.
  function configureDeterministicModels(fixture: Fixture) {
    const positions = new Map(questions.map((question, position) => [question.question.trim(), position]));
    fixture.env.ENCODER_TOKEN = 'fixture-encoder-token';
    fixture.env.ENCODER_SERVICE = { async fetch(request: Request) {
      const body = await request.json() as { texts?: string[] };
      const position = positions.get(body.texts?.[0]?.trim() ?? '');
      if (position === undefined) throw new Error('Unknown fixture question');
      return Response.json({ vectors: [Array.from({ length: ENCODER_CONTRACT.dimensions },
        (_, dimension) => dimension === 0 ? position + 1 : 0)] });
    } };
    fixture.env.VECTORIZE = { async query(vector, options) {
      const question = questions[vector[0]! - 1]!;
      expect(options.filter).toEqual({ language: question.language });
      return { matches: [{ id: question.gold?.rowIds[0] ?? 'irrelevant-row', score: question.answerable ? 0.9 : 0.4 }] };
    } };
  }

  // Bridge real HTTP to the same in-process Worker the fixture calls, including
  // its waitUntil queue, and close the server in a finally block.
  async function withWorkerServer(fixture: Fixture, run: (baseUrl: string) => Promise<void>) {
    const server = createServer(async (request, response) => {
      const headers = new Headers();
      for (const [name, value] of Object.entries(request.headers)) if (typeof value === 'string') headers.set(name, value);
      const tasks: Promise<unknown>[] = [];
      const ctx = { waitUntil(task: Promise<unknown>) { tasks.push(task); }, passThroughOnException() {}, props: {} } as ExecutionContext;
      const result = await worker.fetch(new Request('https://example.test' + (request.url ?? '/'), { method: request.method, headers }), fixture.env, ctx);
      await Promise.all(tasks);
      response.writeHead(result.status, Object.fromEntries(result.headers));
      response.end(await result.text());
    });
    server.listen(0, '127.0.0.1');
    await once(server, 'listening');
    try {
      const address = server.address();
      if (!address || typeof address === 'string') throw new Error('No fixture server address');
      await run(`http://127.0.0.1:${address.port}`);
    } finally {
      server.closeAllConnections();
      await new Promise<void>((resolve) => server.close(() => resolve()));
    }
  }

  const target = (baseUrl: string, overrides: Partial<HttpTarget> = {}): HttpTarget =>
    ({ baseUrl, route: '/api/brief', limit: 10, timeoutMs: 5_000, fresh: true, ...overrides });

  it('collects all 20 calibration observations and meters each served request exactly once', async () => {
    const fixture = await setup(20);
    seedCalibrationCorpus(fixture);
    configureDeterministicModels(fixture);
    await withWorkerServer(fixture, async (baseUrl) => {
      // Rejected requests never reach the metered work.
      expect(await requestRetrieval(target(baseUrl), questions[0]!)).toMatchObject(
        { status: 401, outcome: 'http-error', errorCode: 'KEY_REQUIRED', items: [] });
      expect(await requestRetrieval(target(baseUrl, { key: fixture.key.rawKey, limit: 0 }), questions[0]!)).toMatchObject(
        { status: 400, outcome: 'http-error', errorCode: 'INVALID_ARGUMENT', items: [] });
      expect(await fixture.count()).toBe(0);

      const collected = await collectObservations(questions, 2, (question) =>
        requestRetrieval(target(baseUrl, { key: fixture.key.rawKey }), question));

      const observed = new Map(collected.observations.map((observation) => [observation.id, observation]));
      expect(observed.size).toBe(questions.length);
      for (const question of questions) {
        const observation = observed.get(question.id);
        if (!observation) throw new Error(`Missing observation for ${question.id}`);
        expect(observation.outcome, JSON.stringify(observation)).toBe('ok');
        expect(observation.status).toBe(200);
        expect(observation.correlationId).toMatch(/^req_/);
        expect(observation.retrieval).toHaveLength(1);
        const trace = observation.retrieval![0]!;
        expect(trace).toMatchObject({
          corpusId: 'statutes-canada', backend: 'vectorize',
          policy: `vectorize:${retrievalPolicyVersion('vectorize')}`,
          mode: 'vector-floor', languageFilter: question.language,
          scoreSource: 'computed', vectorFloor: VECTOR_FLOOR, cache: 'bypass',
          providers: { encoder: 'ok', vector: 'ok' },
        });
        if (question.answerable) {
          expect(trace.decision).toBe('answer');
          expect(trace.providers.rows).toBe('ok');
          expect(observation.items).toEqual([{ id: question.gold!.rowIds[0], language: question.language }]);
        } else {
          // The Worker refuses below the vector floor; the refusal is still a
          // served 200 that bills one unit.
          expect(trace).toMatchObject({ decision: 'refuse', preRefusalTopScore: 0.4, resultCount: 0 });
          expect(trace.providers.rows).toBe('not-called');
          expect(observation.items).toEqual([]);
        }
      }
      const served = collected.observations.filter((observation) => observation.outcome === 'ok');
      expect(served).toHaveLength(20);
      expect(collected.observations.filter((observation) => observation.items.length === 0)).toHaveLength(8);
      expect(await fixture.count()).toBe(served.length);

      const provenance: TargetProvenance = {
        backend: 'vectorize', environment: 'local-fixture', deployment: 'in-process-worker-fixture',
        corpusRevision: dataset.revision, parserVersion: 'statutes-v2',
        corpusAsOf: '2026-10-22', corpusLastRunAt: '2026-10-22T00:00:00Z',
        upstream: { revision: dataset.revision, committedAt: '2026-10-20T00:00:00Z', observedAt: '2026-10-22T00:00:00Z' },
        encoderModel: ENCODER_CONTRACT.model, encoderArtifact: ENCODER_CONTRACT.artefact,
        encoderDimensions: ENCODER_CONTRACT.dimensions,
        retrievalPolicy: `vectorize:${retrievalPolicyVersion('vectorize')}`, reranker: 'disabled',
        evidence: { source: 'in-process Worker fixture', observedAt: '2026-10-22T00:00:00Z',
          note: 'Synthetic vectors and scores; no production accuracy or performance claim' },
      };
      const calibration = observedCalibration(dataset.questions, collected.observations, provenance);
      expect(calibration.rejected, JSON.stringify(calibration.rejected)).toEqual([]);
      expect(calibration.ready).toBe(true);
      expect(calibration.acceptedScores).toBe(20);
      // The retired Postgres test compared against its 0.81 cosine floor. The
      // Worker serves through Vectorize, whose floor is VECTOR_FLOOR; the same
      // eight unanswerable questions sit below it.
      expect(calibration.observations.filter((observation) => observation.bestScore < VECTOR_FLOOR)).toHaveLength(8);
      expect(JSON.stringify(collected.observations)).not.toContain(fixture.key.rawKey);
    });
  });

  it('returns 429 once the free fuse is exhausted and consumes no further unit', async () => {
    // setup's workspace fuse_limit is the enforced FREE_FUSE_LIMIT equivalent.
    const fixture = await setup(5);
    seedCalibrationCorpus(fixture);
    configureDeterministicModels(fixture);
    await withWorkerServer(fixture, async (baseUrl) => {
      const http = target(baseUrl, { key: fixture.key.rawKey });
      const collected = await collectObservations(questions, 2, (question) => requestRetrieval(http, question));
      const served = collected.observations.filter((observation) => observation.outcome === 'ok');
      const refused = collected.observations.filter((observation) => observation.status === 429);
      expect(served).toHaveLength(5);
      expect(refused).toHaveLength(15);
      expect(new Set(refused.map((observation) => observation.errorCode))).toEqual(new Set(['FUSE_EXCEEDED']));
      expect(await fixture.count()).toBe(served.length);
      // The fuse is checked before the work and again at the atomic consume, so
      // another request is refused without moving the counter.
      expect(await requestRetrieval(http, questions[0]!)).toMatchObject(
        { status: 429, outcome: 'http-error', errorCode: 'FUSE_EXCEEDED' });
      expect(await fixture.count()).toBe(served.length);
    });
  });
});
