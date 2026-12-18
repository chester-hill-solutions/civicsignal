import { afterEach, describe, expect, it, vi } from 'vitest';
import { REQUEST_DEADLINE_MS, retrieveHybrid } from '../src/corpora/hybrid';
import { resolveInstruments } from '../src/corpora/hybrid-lexical';
import type { CorpusContext } from '../src/corpora/types';
import type { RetrievalObservation } from '../src/corpora/retrieval-observation';

const revision = 'f'.repeat(40);
const revisionKey = `${revision}:statutes-v2`;

type Language = 'en' | 'fr';

const TITLES: Record<Language, string> = { en: 'Canada Transportation Act', fr: 'Loi sur les transports au Canada' };
const QUESTIONS: Record<Language, string> = {
  en: 'What does the federal transportation law require before operating an air service?',
  fr: 'Que prévoit la loi fédérale sur les transports avant d’exploiter un service aérien?',
};
const GOLD: Record<Language, string> = { en: 'acts-en-gold', fr: 'acts-fr-gold' };
const TEXT: Record<Language, string> = {
  en: 'No person shall operate an air service without a licence, a Canadian aviation document and liability insurance.',
  fr: 'L’exploitation d’un service aérien est subordonnée à une licence, à un document d’aviation canadien et à une assurance responsabilité.',
};

interface EvidenceInput {
  question: string;
  language: Language;
  passages: { candidate: number; text: string }[];
}

interface ProviderCall {
  stage: 'route' | 'evidence';
  started: number;
  abortedAt?: number;
}

interface HarnessOptions {
  score: number;
  evidence: (call: number, input: EvidenceInput) => unknown;
  act?: (language: Language) => string;
  question?: string;
  routeFailure?: boolean;
  rejectDecoding?: boolean;
  /** The provider rejects decoding parameters on evidence calls only. */
  rejectEvidenceDecoding?: boolean;
  /** Caller limit; omitted means the caller sent none. */
  limit?: number;
  /** Rows per language in the vector arm (default 1). */
  rows?: number;
  /** Delay before the interpretation provider answers. */
  routeDelayMs?: number;
  /** Delay before the row load answers. */
  rowsDelayMs?: number;
  /** Give the context a cache handle, as a deployment with a cache would. */
  cache?: boolean;
  /** The request asked for the uncached path (X-CivicSignal-Evaluation: fresh). */
  fresh?: boolean;
}

function abortedAfter(call: ProviderCall | undefined): number | undefined {
  return call?.abortedAt === undefined ? undefined : call.abortedAt - call.started;
}

async function harness(language: Language, options: HarnessOptions) {
  const instruments = (['en', 'fr'] as const).map((item) => ({
    title: TITLES[item], citation: 'C-10.4', language: item, offset: 0, length: 0,
  }));
  let offset = 0;
  const blocks = instruments.map((instrument) => {
    const bytes = new TextEncoder().encode(JSON.stringify([
      { id: GOLD[instrument.language as Language], heading: 'Operation', lead: TEXT[instrument.language as Language] },
    ]));
    instrument.offset = offset;
    instrument.length = bytes.byteLength;
    offset += bytes.byteLength;
    return bytes;
  });
  const payload = new Uint8Array(blocks.reduce((sum, block) => sum + block.byteLength, 0));
  let at = 0;
  for (const block of blocks) { payload.set(block, at); at += block.byteLength; }
  const catalog = { revision: revisionKey, instruments, labourParts: {} };
  const bucket = {
    async get(path: string, request?: { range?: { offset: number; length: number } }) {
      if (path.endsWith('catalog.json')) return { size: 1, json: async () => catalog };
      const range = request?.range;
      if (!range) return null;
      return { size: payload.byteLength, range,
        arrayBuffer: async () => payload.slice(range.offset, range.offset + range.length).buffer };
    },
  } as unknown as R2Bucket;
  const count = options.rows ?? 1;
  const rows = (['en', 'fr'] as const).flatMap((item) => Array.from({ length: count }, (_, index) => ({
    id: index === 0 ? GOLD[item] : `${GOLD[item]}-${index}`, act: TITLES[item], citation: 'C-10.4', section: `${57 + index}`, heading: 'Operation',
    text: index === 0 ? TEXT[item] : `${TEXT[item]} Provision ${index + 1}.`, language: item, status: 'in-force',
  })));
  const rowsById = new Map(rows.map((row) => [row.id, row]));
  const observations: RetrievalObservation[] = [];
  const requests: { temperature?: number; seed?: number }[] = [];
  const calls: ProviderCall[] = [];
  const evidenceInputs: EvidenceInput[] = [];
  let loadedIds: string[] = [];
  let evidenceCalls = 0;
  const fetch = vi.fn(async (_input: Parameters<typeof globalThis.fetch>[0], init?: RequestInit) => {
    const body = JSON.parse(String(init?.body)) as { messages: { content: string }[]; temperature?: number; seed?: number };
    requests.push({ temperature: body.temperature, seed: body.seed });
    const user = JSON.parse(body.messages[1].content) as EvidenceInput & { passages?: EvidenceInput['passages'] };
    // An OpenAI-compatible provider rejects unknown decoding parameters with 400.
    if ((options.rejectDecoding || (options.rejectEvidenceDecoding && user.passages)) &&
        (body.temperature !== undefined || body.seed !== undefined)) {
      return new Response(null, { status: 400 });
    }
    const call: ProviderCall = { stage: user.passages ? 'evidence' : 'route', started: performance.now() };
    calls.push(call);
    // providerJsonOnce aborts its controller at the deadline it was given.
    init?.signal?.addEventListener('abort', () => { call.abortedAt = performance.now(); });
    if (!user.passages && options.routeFailure) return new Response(null, { status: 503 });
    if (!user.passages && options.routeDelayMs) await new Promise((resolve) => setTimeout(resolve, options.routeDelayMs));
    let decision: unknown;
    if (user.passages) {
      evidenceCalls++;
      evidenceInputs.push(user as EvidenceInput);
      decision = options.evidence(evidenceCalls, user as EvidenceInput);
    } else {
      decision = { action: 'search', act: (options.act ?? ((item) => TITLES[item]))(user.language), phrase: 'operation air service' };
    }
    // A pending provider call stays pending, so a timeout test sees a real timeout.
    if (decision instanceof Promise) return decision;
    return Response.json({ choices: [{ message: { content: JSON.stringify(decision) } }] });
  });
  const ctx = {
    fetch,
    now: () => new Date('2026-12-07T00:00:00Z'),
    vector: {
      async query(_vector: number[], _topK: number, filter?: Record<string, string>) {
        const item = (filter?.language === 'fr' ? 'fr' : 'en') as Language;
        return Array.from({ length: count }, (_, index) => ({
          id: index === 0 ? GOLD[item] : `${GOLD[item]}-${index}`,
          score: Math.max(0, options.score - index * 0.01), metadata: {},
        }));
      },
    },
    embedQuery: async () => [0.1],
    corpusRevision: revisionKey,
    ...(options.cache ? { cache: { get: async () => null, put: async () => {} } } : {}),
    ...(options.fresh ? { retrievalCacheMode: 'bypass' as const } : {}),
    onRetrieval: (observation: RetrievalObservation) => observations.push(observation),
  } as unknown as CorpusContext;
  const run = async () => {
    const result = await retrieveHybrid({ topic: options.question ?? QUESTIONS[language], language, limit: options.limit }, ctx,
      { bucket, key: 'fixture-key' }, 0.62, {
        loadRows: async (_ctx, ids) => {
          loadedIds = ids;
          if (options.rowsDelayMs) await new Promise((resolve) => setTimeout(resolve, options.rowsDelayMs));
          return ids.flatMap((id) => { const row = rowsById.get(id); return row ? [row] : []; });
        },
        eligible: (items) => new Set(items.map((row) => String(row.id))),
      });
    return { items: result, observation: observations[0] };
  };
  return { run, observations, requests, fetch, calls, evidenceInputs,
    evidenceCalls: () => evidenceCalls, loaded: () => loadedIds };
}

afterEach(() => { vi.useRealTimers(); vi.restoreAllMocks(); });

describe('resolveInstruments', () => {
  const inventory = [
    { title: 'Canada Transportation Act', citation: 'C-10.4', language: 'en' as const, offset: 0, length: 1 },
    { title: 'Loi sur les transports au Canada', citation: 'C-10.4', language: 'fr' as const, offset: 0, length: 1 },
    { title: 'Interpretation Act', citation: 'I-21', language: 'en' as const, offset: 0, length: 1 },
  ];

  it('resolves an exact proposed title in both languages', () => {
    expect(resolveInstruments(inventory, 'en', QUESTIONS.en, TITLES.en).scope?.citation).toBe('C-10.4');
    expect(resolveInstruments(inventory, 'fr', QUESTIONS.fr, TITLES.fr).scope?.citation).toBe('C-10.4');
  });

  it('names the path that resolved the scope', () => {
    expect(resolveInstruments(inventory, 'en', QUESTIONS.en, TITLES.en).scopeSource).toBe('llm-route');
    expect(resolveInstruments(inventory, 'en', QUESTIONS.en, 'Transportation Act').scopeSource).toBe('containment');
    expect(resolveInstruments(inventory, 'en', `Does the ${TITLES.en} apply?`, undefined).scopeSource).toBe('named-instrument');
    expect(resolveInstruments(inventory, 'en', QUESTIONS.en, 'Act').scopeSource).toBeUndefined();
    expect(resolveInstruments(inventory, 'en', QUESTIONS.en, undefined).scopeSource).toBeUndefined();
  });

  it('keeps the language lens when matching a proposed title', () => {
    expect(resolveInstruments(inventory, 'en', QUESTIONS.en, TITLES.fr).scope).toBeUndefined();
  });

  it('records the named instrument even when the model proposed something else', () => {
    const resolved = resolveInstruments(inventory, 'en', `Does the ${TITLES.en} apply?`, 'Interpretation Act');
    expect(resolved.scope?.citation).toBe('C-10.4');
    expect(resolved.scopeSource).toBe('named-instrument');
  });

  it('resolves a unique abbreviated proposal symmetrically', () => {
    expect(resolveInstruments(inventory, 'en', QUESTIONS.en, 'Transportation Act').scope?.citation).toBe('C-10.4');
    expect(resolveInstruments(inventory, 'fr', QUESTIONS.fr, 'Loi sur les transports').scope?.citation).toBe('C-10.4');
  });

  it('prefers the most specific title and refuses an ambiguous abbreviation', () => {
    const ambiguous = [...inventory,
      { title: 'Air Transportation Act', citation: 'A-1', language: 'en' as const, offset: 0, length: 1 }];
    expect(resolveInstruments(ambiguous, 'en', QUESTIONS.en, 'Transportation Act').scope).toBeUndefined();
    expect(resolveInstruments(ambiguous, 'en', QUESTIONS.en, 'Air Transportation Act').scope?.citation).toBe('A-1');
    expect(resolveInstruments(inventory, 'en', QUESTIONS.en, 'Act').scope).toBeUndefined();
  });
});

describe('hybrid retrieval language parity', () => {
  it.each(['en', 'fr'] as const)('answers in %s when evidence supports even below the vector floor', async (language) => {
    const fixture = await harness(language, { score: 0.55,
      evidence: () => ({ status: 'supported', candidate: 1, quote: TEXT[language] }) });
    const { items, observation } = await fixture.run();
    expect(items.map((row) => row.id)).toEqual([GOLD[language]]);
    expect(observation).toMatchObject({ preRefusalTopScore: 0.55, vectorFloor: 0.62, decision: 'answer',
      hybrid: { scope: 'supported', evidence: true } });
  });

  it.each(['en', 'fr'] as const)('refuses in %s when evidence is insufficient even above the floor', async (language) => {
    const fixture = await harness(language, { score: 0.9,
      evidence: () => ({ status: 'insufficient' }) });
    const { items, observation } = await fixture.run();
    expect(items).toEqual([]);
    expect(observation).toMatchObject({ preRefusalTopScore: 0.9, vectorFloor: 0.62, decision: 'refuse',
      hybrid: { scope: 'insufficient', evidence: true } });
  });
});

describe('hybrid cache observation', () => {
  // Hybrid search never reads the cache: the vector arm's cache handle on the
  // context must not be reported as a miss, and a bypass belongs only to a
  // request that explicitly asked for the uncached path.
  it('records a disabled cache when the request did not ask for a bypass', async () => {
    const fixture = await harness('en', { score: 0.9, cache: true,
      evidence: () => ({ status: 'supported', candidate: 1, quote: TEXT.en }) });
    const { observation } = await fixture.run();
    expect(observation.cache).toBe('disabled');
  });

  it('records a bypass only when the request explicitly asked for one', async () => {
    const fixture = await harness('en', { score: 0.9, cache: true, fresh: true,
      evidence: () => ({ status: 'supported', candidate: 1, quote: TEXT.en }) });
    const { observation } = await fixture.run();
    expect(observation.cache).toBe('bypass');
  });
});

describe('hybrid evidence timeout', () => {
  it('refuses with a typed reason when a started evidence retry times out', async () => {
    vi.useFakeTimers({ toFake: ['setTimeout', 'clearTimeout', 'performance'] });
    const fixture = await harness('en', { score: 0.65, evidence: (call) => call === 1
      ? { status: 'supported', candidate: 1, quote: 'An invented quote cannot support this passage.' }
      : new Promise<Response>(() => {}) });
    const pending = fixture.run();
    await vi.advanceTimersByTimeAsync(0);
    await vi.advanceTimersByTimeAsync(5000);
    const { items, observation } = await pending;
    // Above-floor vector candidates exist, but no evidence checked them.
    expect(items).toEqual([]);
    expect(observation).toMatchObject({ mode: 'hybrid', decision: 'refuse', fallback: false,
      hybrid: { scope: 'insufficient', evidence: true, evidenceRetry: true, evidenceFailure: 'timeout' } });
  });

  it('refuses when the initial evidence call times out', async () => {
    vi.useFakeTimers({ toFake: ['setTimeout', 'clearTimeout', 'performance'] });
    const fixture = await harness('en', { score: 0.9, evidence: () => new Promise<Response>(() => {}) });
    const pending = fixture.run();
    await vi.advanceTimersByTimeAsync(0);
    await vi.advanceTimersByTimeAsync(5000);
    const { items, observation } = await pending;
    expect(items).toEqual([]);
    expect(observation).toMatchObject({ mode: 'hybrid', decision: 'refuse',
      hybrid: { scope: 'insufficient', evidence: false, evidenceFailure: 'timeout' } });
  });

  it('keeps the marked vector-floor fallback when evidence never ran', async () => {
    const fixture = await harness('en', { score: 0.65, routeFailure: true,
      evidence: () => ({ status: 'supported', candidate: 1, quote: TEXT.en }) });
    const { items, observation } = await fixture.run();
    expect(items).toEqual([]);
    expect(observation).toMatchObject({ mode: 'vector-floor', fallback: true, decision: 'refuse',
      hybrid: { scope: 'insufficient', interpretation: false, evidence: false } });
    expect(observation.hybrid?.evidenceFailure).toBeUndefined();
  });
});

describe('hybrid unverifiable evidence', () => {
  it('refuses a supported decision whose quote is not in the cited passage', async () => {
    const fixture = await harness('en', { score: 0.9,
      evidence: () => ({ status: 'supported', candidate: 1, quote: 'An invented quote cannot support this passage.' }) });
    const { items, observation } = await fixture.run();
    expect(items).toEqual([]);
    // A bounded refusal with one recorded reason, not a provider failure.
    expect(observation).toMatchObject({ mode: 'hybrid', fallback: false, decision: 'refuse',
      hybrid: { scope: 'insufficient', evidence: true, evidenceRetry: true, evidenceUnverified: true } });
    expect(observation.hybrid?.evidenceFailure).toBeUndefined();
  });

  it.each([
    { name: 'an unknown evidence status', evidence: () => ({ status: 'certain' }), phase: 'response-validation' },
    // The per-request schema bounds the candidate to the passages sent, so an
    // out-of-range index is unrepresentable and stays a provider failure.
    { name: 'a candidate beyond the sent passages', evidence: () => ({ status: 'supported', candidate: 2, quote: TEXT.en }), phase: 'response-validation' },
    { name: 'an unparseable body', evidence: () => Promise.resolve(new Response('not json')), phase: 'response-parse' },
  ])('keeps a provider failure for $name', async ({ evidence, phase }) => {
    const fixture = await harness('en', { score: 0.9, evidence });
    await expect(fixture.run()).rejects.toMatchObject({ name: 'ProviderJsonError', phase });
    const observation = fixture.observations[0];
    expect(observation.decision).toBe('error');
    expect(observation.hybrid?.evidenceFailure).toBe(phase);
    expect(observation.hybrid?.evidenceUnverified).toBeUndefined();
  });
});

describe('hybrid deterministic decoding', () => {
  it('sends temperature 0 and a seed, and records them', async () => {
    const fixture = await harness('en', { score: 0.9,
      evidence: () => ({ status: 'supported', candidate: 1, quote: TEXT.en }) });
    const { items, observation } = await fixture.run();
    expect(items.map((row) => row.id)).toEqual([GOLD.en]);
    expect(fixture.requests.length).toBeGreaterThan(0);
    expect(fixture.requests.every((request) => request.temperature === 0 && typeof request.seed === 'number')).toBe(true);
    // One record per provider call, not one shared record.
    expect(observation.hybrid?.decoding).toEqual({
      interpretation: { temperature: 0, seed: 7 },
      evidence: { temperature: 0, seed: 7 },
    });
  });

  it('repeats once without the parameters when the provider rejects them', async () => {
    const fixture = await harness('en', { score: 0.9, rejectDecoding: true,
      evidence: () => ({ status: 'supported', candidate: 1, quote: TEXT.en }) });
    const { items, observation } = await fixture.run();
    expect(items.map((row) => row.id)).toEqual([GOLD.en]);
    // Each call tries the parameters once, then repeats without them. No call
    // inherits another's fallback: every call owns its decoding record.
    expect(fixture.requests[0]).toEqual({ temperature: 0, seed: 7 });
    expect(fixture.requests.filter((_, index) => index % 2 === 0)
      .every((request) => request.temperature === 0 && typeof request.seed === 'number')).toBe(true);
    expect(fixture.requests.filter((_, index) => index % 2 === 1)
      .every((request) => request.temperature === undefined && request.seed === undefined)).toBe(true);
    expect(observation.hybrid?.decoding).toEqual({
      interpretation: { providerDefault: true },
      evidence: { providerDefault: true },
    });
  });

  it('keeps the interpretation record when only evidence falls back to provider defaults', async () => {
    const fixture = await harness('en', { score: 0.9, rejectEvidenceDecoding: true,
      evidence: () => ({ status: 'supported', candidate: 1, quote: TEXT.en }) });
    const { items, observation } = await fixture.run();
    expect(items.map((row) => row.id)).toEqual([GOLD.en]);
    // The later evidence fallback cannot erase what interpretation recorded.
    expect(observation.hybrid?.decoding).toEqual({
      interpretation: { temperature: 0, seed: 7 },
      evidence: { providerDefault: true },
    });
  });

  it('gives the evidence retry its own record, distinct from every other call', async () => {
    const fixture = await harness('en', { score: 0.9, evidence: (call) => call === 1
      ? { status: 'supported', candidate: 1, quote: 'An invented quote cannot support this passage.' }
      : { status: 'supported', candidate: 1, quote: TEXT.en } });
    const { items, observation } = await fixture.run();
    expect(items.map((row) => row.id)).toEqual([GOLD.en]);
    expect(observation.hybrid?.evidenceRetry).toBe(true);
    const decoding = observation.hybrid?.decoding;
    expect(decoding).toEqual({
      interpretation: { temperature: 0, seed: 7 },
      evidence: { temperature: 0, seed: 7 },
      evidenceRetry: { temperature: 0, seed: 7 },
    });
    // No provider call writes a record belonging to another call.
    expect(new Set([decoding?.interpretation, decoding?.evidence, decoding?.evidenceRetry]).size).toBe(3);
  });
});

describe('hybrid caller limit', () => {
  // Previously the path always trimmed to five, whatever the caller asked for.
  it.each([0, 1, 3, 8])('loads and checks at most the resolved limit for limit %i', async (limit) => {
    const resolved = Math.max(1, limit);
    const fixture = await harness('en', { score: 0.9, rows: 12, limit,
      evidence: (_call, input) => ({ status: 'supported', candidate: resolved, quote: input.passages[resolved - 1].text }) });
    const { items, observation } = await fixture.run();
    expect(fixture.loaded()).toHaveLength(resolved);
    expect(fixture.evidenceInputs[0].passages).toHaveLength(resolved);
    // The last candidate of the caller's window is reachable, not just the first five.
    expect(items.map((row) => row.id)).toEqual([resolved === 1 ? GOLD.en : `${GOLD.en}-${resolved - 1}`]);
    expect(observation).toMatchObject({ decision: 'answer', hybrid: { scope: 'supported', evidence: true } });
  });

  it('uses the shared default when the caller omits a limit', async () => {
    const fixture = await harness('en', { score: 0.9, rows: 30,
      evidence: (_call, input) => ({ status: 'supported', candidate: 25, quote: input.passages[24].text }) });
    const { items } = await fixture.run();
    expect(fixture.loaded()).toHaveLength(25);
    expect(fixture.evidenceInputs[0].passages).toHaveLength(25);
    expect(items.map((row) => row.id)).toEqual([`${GOLD.en}-24`]);
  });

  it('caps a caller limit above the shared corpus limit', async () => {
    const fixture = await harness('en', { score: 0.9, rows: 3, limit: 1000,
      evidence: (_call, input) => ({ status: 'supported', candidate: 3, quote: input.passages[2].text }) });
    await fixture.run();
    expect(fixture.loaded()).toHaveLength(3);
  });
});

describe('hybrid request deadline', () => {
  it('refuses at the shared deadline when evidence outlives the interpretation window', async () => {
    vi.useFakeTimers({ toFake: ['setTimeout', 'clearTimeout', 'performance'] });
    const fixture = await harness('en', { score: 0.9, routeDelayMs: 3000,
      evidence: () => new Promise<Response>(() => {}) });
    const pending = fixture.run();
    await vi.advanceTimersByTimeAsync(3000);
    const evidenceCall = fixture.calls.find((call) => call.stage === 'evidence');
    expect(evidenceCall).toBeDefined();
    await vi.advanceTimersByTimeAsync(REQUEST_DEADLINE_MS - 3000 - 1);
    await vi.advanceTimersByTimeAsync(1);
    const { items, observation } = await pending;
    // Above-floor vector candidates exist, but no evidence checked them.
    expect(items).toEqual([]);
    // The evidence call started but never decided, so evidence stays false.
    expect(observation).toMatchObject({ mode: 'hybrid', decision: 'refuse', fallback: false,
      hybrid: { scope: 'insufficient', evidence: false, evidenceFailure: 'timeout' } });
    // The evidence window was the request remainder, not a fresh per-call default.
    expect(observation.hybrid?.timingsMs?.evidence).toBeLessThan(5000);
    expect(abortedAfter(evidenceCall)).toBe(REQUEST_DEADLINE_MS - 3000);
  });

  it('gives the evidence retry only the remainder of the request deadline', async () => {
    vi.useFakeTimers({ toFake: ['setTimeout', 'clearTimeout', 'performance'] });
    const fixture = await harness('en', { score: 0.9, routeDelayMs: 3000, evidence: (call) => call === 1
      ? new Promise<Response>((resolve) => setTimeout(() => resolve(Response.json({ choices: [{ message: {
        content: JSON.stringify({ status: 'supported', candidate: 1, quote: 'An invented quote cannot support this passage.' }) } }] })), 3500))
      : new Promise<Response>(() => {}) });
    const pending = fixture.run();
    await vi.advanceTimersByTimeAsync(3000 + 3500);
    const retryCall = fixture.calls.filter((call) => call.stage === 'evidence')[1];
    expect(retryCall).toBeDefined();
    await vi.advanceTimersByTimeAsync(REQUEST_DEADLINE_MS - 6500 - 1);
    await vi.advanceTimersByTimeAsync(1);
    const { items, observation } = await pending;
    expect(items).toEqual([]);
    expect(observation).toMatchObject({ decision: 'refuse',
      hybrid: { scope: 'insufficient', evidence: true, evidenceRetry: true, evidenceFailure: 'timeout' } });
    expect(abortedAfter(retryCall)).toBe(REQUEST_DEADLINE_MS - 6500);
  });

  it('starts no evidence call once the request deadline is spent', async () => {
    vi.useFakeTimers({ toFake: ['setTimeout', 'clearTimeout', 'performance'] });
    const fixture = await harness('en', { score: 0.9, routeDelayMs: 3000, rowsDelayMs: 4700,
      evidence: () => ({ status: 'supported', candidate: 1, quote: TEXT.en }) });
    const pending = fixture.run();
    await vi.advanceTimersByTimeAsync(3000 + 4700);
    const { items, observation } = await pending;
    expect(items).toEqual([]);
    expect(fixture.evidenceCalls()).toBe(0);
    expect(observation).toMatchObject({ decision: 'refuse',
      hybrid: { scope: 'insufficient', evidence: false, evidenceFailure: 'timeout' } });
  });
});

describe('hybrid scope source', () => {
  it.each([
    { name: 'named instrument', question: `What does the ${TITLES.en} require before operating an air service?`, act: undefined },
    { name: 'exact model route', question: undefined, act: TITLES.en },
    { name: 'containment', question: undefined, act: 'Transportation Act' },
  ] as const)('records %s in the observation', async ({ question, act }) => {
    const fixture = await harness('en', { score: 0.9, question, act: act ? () => act : undefined,
      evidence: () => ({ status: 'supported', candidate: 1, quote: TEXT.en }) });
    const { observation } = await fixture.run();
    expect(observation.hybrid?.scopeSource).toBe(
      question ? 'named-instrument' : act === TITLES.en ? 'llm-route' : 'containment');
  });
});
