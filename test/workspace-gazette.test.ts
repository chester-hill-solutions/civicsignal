import { createElement } from 'react';
import { renderToStaticMarkup } from 'react-dom/server';
import { afterAll, beforeAll, beforeEach, describe, expect, it, vi } from 'vitest';
import { createRuntimeSettings } from '../src/admin/settings.server';
import { testD1 } from './helpers/d1';
import { applyHomeAuthMigrations } from './helpers/home-migrations';
import { checkGazetteLane, sourceFeedEventKeyV1, workspaceGazetteRequest,
  type SourceFeedFingerprintV1 } from '../services/home/app/workspace-gazette.server';
// @ts-expect-error Vitest transforms this TSX module; the root tooling config intentionally has JSX disabled.
import { GazetteLanes } from '../services/home/app/policy-gazette-view';
import { textSha256 } from '../src/corpora/text-store';
import { gazettePage, type GazettePage, type GazetteWatch } from '../src/web/policy-gazette';
import type { PolicyWatchState } from '../src/web/policy-watch-state';

const watch = { language: 'fr' as const, term: 'du dindon', cursor: 'PreviousCursor', baseline: false };
const source = 'https://gazette.gc.ca/rp-pr/p2/2026/2026-04-22/html/sor-dors65-fra.html';
const observed = '2026-12-03T18:00:00Z';
const scope = { source: 'gazette', language: 'fr', publisher: 'Government of Canada', redistribution: 'metadata-only',
  attribution: 'Source: Canada Gazette, Government of Canada.', editions: [
    { editionId: 'i', part: 'I', publicationDate: '2026-04-18', observedAt: observed },
    { editionId: 'ii', part: 'II', publicationDate: '2026-04-22', observedAt: observed },
  ] };
const correction = { id: 12, part: 'II', kind: 'corrected', recordId: 'record', editionId: 'ii', label: 'Règlement modifié',
  publicationDate: '2026-04-22', observedAt: observed, citationUrl: source, matches: { before: true, after: false } };
const fingerprint: SourceFeedFingerprintV1 = { source: 'gazette', language: 'fr', recordId: 'record', kind: 'corrected',
  publicationDate: '2026-04-22', citationUrl: source, editionId: 'ii', part: 'II', label: 'Règlement modifié' };

const auth = testD1({ schema: '' });
beforeAll(() => applyHomeAuthMigrations(auth.db));
beforeEach(async () => { await auth.db.prepare('DELETE FROM runtime_setting').run(); });
afterAll(auth.close);

const owner = { workspaceId: 'test-workspace', role: 'owner' as const, canWritePolicy: true, canManageMembers: true };

async function requestFor(fetch: (input: RequestInfo | URL) => Promise<Response>) {
  await createRuntimeSettings(auth.db).applyDocument('test-admin', {
    group: 'feature-gates', scope: { type: 'workspace', workspaceId: 'test-workspace' }, key: 'overrides',
  } as const, { features: { 'workspace.gazette_watch': true } }, {
    expectedVersion: 1, reason: 'enable workspace Gazette watch for this test',
  });
  const env = { APP_AUTH_DB: auth.db, CIVICSIGNAL_API: { fetch }, WORKSPACE_STATUTE_LOOKUP_ID: 'test-workspace',
    WORKSPACE_STATUTE_LOOKUP_KEY: 'test-key' };
  expect(await workspaceGazetteRequest(env, { ...owner, workspaceId: 'other-workspace' })).toBeNull();
  const request = await workspaceGazetteRequest(env, owner);
  if (!request) throw new Error('Gazette fixtures need their local service binding.');
  return request;
}

function displayEvent(kind: GazettePage['events'][number]['kind']): GazettePage['events'][number] {
  return { eventKey: 'a'.repeat(64), label: 'Règlement sur le dindon', citationUrl: source, kind,
    part: 'II', editionId: 'ii', publicationDate: '2026-04-22', observedAt: observed,
    matches: { before: true, after: false } };
}

function samplePage(language: 'en' | 'fr', overrides: Partial<GazettePage> = {}): GazettePage {
  return { language, term: language === 'en' ? 'turkey' : 'dindon', baseline: false, hasMore: false,
    checkedAt: observed, editions: [{ part: 'I', editionCount: 1, latest: '2026-04-18' },
      { part: 'II', editionCount: 1, latest: '2026-04-22' }], events: [], attribution: 'Source: Canada Gazette.',
    ...overrides };
}

function renderPage(language: 'en' | 'fr', page: GazettePage) {
  const watch: GazetteWatch = { language, term: page.term, version: 'version', pageId: 'page-id', page };
  const state: PolicyWatchState = { language, term: page.term, exclusions: ['fixture'], kind: 'not-watching-exclusions',
    laneVersion: null, lanePresent: false, createdBySetup: false, acknowledgementRequired: false };
  return renderToStaticMarkup(createElement(GazetteLanes, { watches: [watch], states: [state], savedKeys: [], language,
    destination: '/gazette', canCheck: false, canSave: false }));
}

describe('Gazette page truthfulness copy', () => {
  it('states that an empty page is feed-only and does not establish official completeness in both languages', () => {
    const expected = {
      en: { notice: 'Local source-feed view only', completeness: 'not independently verified', empty: 'No matches in the pages checked so far; this is not proof nothing changed', summary: 'Editions returned by this check' },
      fr: { notice: 'Cette page locale présente uniquement le fil source', completeness: 'ne sont pas vérifiés indépendamment', empty: 'Aucune correspondance dans les pages vérifiées jusqu’ici; cela ne prouve pas qu’il n’y a eu aucun changement', summary: 'Éditions retournées lors de cette vérification' },
    };
    for (const language of ['en', 'fr'] as const) {
      const html = renderPage(language, samplePage(language, { gapCount: 0 }));
      expect(html).toContain('role="note"');
      expect(html).toContain(expected[language].notice);
      expect(html).toContain(expected[language].completeness);
      expect(html).toContain(expected[language].empty);
      expect(html).toContain(`aria-label="${expected[language].summary}"`);
      expect(html).not.toContain('no matching records in the archive baseline');
      expect(html).not.toContain('no matches in the covered editions');
    }
  });

  it('keeps Gazette lanes flat with coverage and check details disclosed, and states the feed boundary once per surface', () => {
    for (const language of ['en', 'fr'] as const) {
      const html = renderPage(language, samplePage(language, { gapCount: 0 }));
      expect(html).toContain('class="gazette-lanes"');
      expect(html).toContain('class="gazette-lane"');
      expect(html).toContain('class="gazette-feed-only"');
      expect(html).toContain('class="gazette-editions"');
      expect(html).not.toContain('watch-card');
      expect(html.match(/role="note"/g) ?? []).toHaveLength(1);
    }
    const watches: GazetteWatch[] = [
      { language: 'en', term: 'turkey', version: 'v-en', pageId: 'page-en', page: samplePage('en') },
      { language: 'fr', term: 'dindon', version: 'v-fr', pageId: 'page-fr', page: samplePage('fr') },
    ];
    const states: PolicyWatchState[] = watches.map(watch => ({ language: watch.language, term: watch.term,
      exclusions: [], kind: 'watching', laneVersion: watch.version, lanePresent: true, createdBySetup: true,
      acknowledgementRequired: false }));
    const html = renderToStaticMarkup(createElement(GazetteLanes, { watches, states, savedKeys: [],
      language: 'en', destination: '/gazette', canCheck: false, canSave: false, canAddToBrief: false }));
    expect(html.match(/role="note"/g) ?? []).toHaveLength(1);
    expect(html.match(/class="gazette-lane"/g) ?? []).toHaveLength(2);
    expect(html).toContain('aria-label="Editions returned by this check"');
  });

  it('shows safe gap counts and suppresses empty all-clear text while retaining visible results', () => {
    const phrases = {
      en: { gap: '2 known observation gaps', gapOne: '1 known observation gap', empty: 'No matches in the pages checked so far; this is not proof nothing changed', event: 'Source feed reported corrected' },
      fr: { gap: '2 lacunes connues dans les observations', gapOne: '1 lacune connue dans les observations', empty: 'Aucune correspondance dans les pages vérifiées jusqu’ici; cela ne prouve pas qu’il n’y a eu aucun changement', event: 'Le fil source signale : corrigé' },
    };
    for (const language of ['en', 'fr'] as const) {
      const emptyWithGap = renderPage(language, samplePage(language, { gapCount: 2 }));
      expect(emptyWithGap).toContain('role="status"');
      expect(emptyWithGap).toContain(phrases[language].gap);
      expect(emptyWithGap).not.toContain(phrases[language].empty);

      const resultsWithGap = renderPage(language, samplePage(language, { gapCount: 1, events: [displayEvent('corrected')] }));
      expect(resultsWithGap).toContain(phrases[language].event);
      expect(resultsWithGap).toContain(phrases[language].gapOne);
      expect(resultsWithGap).toContain('Règlement sur le dindon');
    }
  });

  it('labels all three source kinds and baseline added semantics in English and French', () => {
    const labels = {
      en: { added: 'Source feed reported added', corrected: 'Source feed reported corrected', removed: 'Source feed reported removed' },
      fr: { added: 'Le fil source signale : ajouté', corrected: 'Le fil source signale : corrigé', removed: 'Le fil source signale : retiré' },
    };
    for (const language of ['en', 'fr'] as const) {
      for (const kind of ['added', 'corrected', 'removed'] as const) {
        const html = renderPage(language, samplePage(language, { events: [displayEvent(kind)] }));
        expect(html).toContain(labels[language][kind]);
        expect(html.toLowerCase()).not.toContain('withdrawn');
        expect(html.toLowerCase()).not.toContain('newly published');
        expect(html.toLowerCase()).not.toContain('newly enacted');
        expect(html.toLowerCase()).not.toContain('legal amendment');
        expect(html.toLowerCase()).not.toContain('legal withdrawal');
        const withoutDisclaimer = html.replace(language === 'en'
          ? 'not independently verified'
          : 'ne sont pas vérifiés indépendamment', '');
        expect(withoutDisclaimer.toLowerCase()).not.toContain('verified');
        expect(withoutDisclaimer).not.toMatch(/vérifié(?:e|s|es)/iu);
      }

      const baseline = renderPage(language, samplePage(language, { baseline: true, events: [displayEvent('added')] }));
      expect(baseline.toLowerCase()).toContain(language === 'en' ? 'first observed in this feed baseline' : 'observé pour la première fois dans ce relevé');
      expect(baseline.toLowerCase()).toContain(language === 'en' ? 'first observed in this source-feed baseline' : 'première observation dans le relevé de référence');
      expect(baseline.toLowerCase()).toContain(language === 'en' ? 'not a new publication' : 'pas une nouvelle publication');
      const withoutDisclaimer = baseline.replace(language === 'en'
        ? 'not independently verified'
        : 'ne sont pas vérifiés indépendamment', '');
      expect(withoutDisclaimer.toLowerCase()).not.toContain('verified');
      expect(withoutDisclaimer).not.toMatch(/vérifié(?:e|s|es)/iu);
    }
  });

  it('accepts legacy cached pages without a gap count and bounds new counts', () => {
    const legacy = samplePage('en');
    expect(gazettePage.parse(legacy).gapCount).toBeUndefined();
    expect(gazettePage.safeParse({ ...legacy, gapCount: 100 }).success).toBe(true);
    expect(gazettePage.safeParse({ ...legacy, gapCount: 101 }).success).toBe(false);
    expect(renderPage('en', legacy)).toContain('Local source-feed view only');
  });
});

describe('workspace Gazette lane', () => {
  it('round-trips durable identity and still accepts a legacy cached Gazette page', () => {
    const event = { eventKey: 'a'.repeat(64), label: 'Règlement',
      citationUrl: source, kind: 'corrected' as const, part: 'II' as const, editionId: 'ii',
      publicationDate: '2026-04-22', observedAt: observed, matches: { before: true, after: false },
      durableIdentity: { position: 7 } };
    const page = { language: 'fr' as const, term: watch.term, baseline: false, hasMore: false,
      checkedAt: observed, editions: [{ part: 'I' as const, editionCount: 1, latest: '2026-04-18' },
        { part: 'II' as const, editionCount: 1, latest: '2026-04-22' }], events: [event], attribution: 'Source: Canada Gazette.' };
    expect(gazettePage.parse(page)).toEqual(page);

    const { durableIdentity: _durableIdentity, ...legacyEvent } = event;
    expect(gazettePage.parse({ ...page, events: [legacyEvent] }).events[0]).toEqual(legacyEvent);
  });

  it('builds the versioned v1 fingerprint in its locked field order', async () => {
    const identity = JSON.stringify(['source-feed-fingerprint-v1', 'gazette', 'fr', 'record', 'corrected',
      '2026-04-22', source, 'ii', 'II', 'Règlement modifié']);
    expect(await sourceFeedEventKeyV1(fingerprint))
      .toBe(await textSha256(Uint8Array.from(new TextEncoder().encode(identity))));
  });

  it('changes identity when any v1 field changes and canonicalizes an absent part', async () => {
    const original = await sourceFeedEventKeyV1(fingerprint);
    const changed: SourceFeedFingerprintV1[] = [
      { ...fingerprint, source: 'house' },
      { ...fingerprint, language: 'en' },
      { ...fingerprint, recordId: 'another-record' },
      { ...fingerprint, kind: 'added' },
      { ...fingerprint, publicationDate: '2026-04-23' },
      { ...fingerprint, citationUrl: 'https://gazette.gc.ca/another-record' },
      { ...fingerprint, editionId: 'another-edition' },
      { ...fingerprint, part: 'I' },
      { ...fingerprint, label: 'Autre règlement' },
    ];
    for (const fields of changed) expect(await sourceFeedEventKeyV1(fields)).not.toBe(original);

    const { part: _part, ...withoutPart } = fingerprint;
    expect(await sourceFeedEventKeyV1(withoutPart))
      .toBe(await sourceFeedEventKeyV1({ ...withoutPart, part: undefined }));
  });

  it('excludes feed sequence, observation time, and query matches from v1 identity', async () => {
    const variants = [
      { ...fingerprint, id: correction.id, observedAt: observed, matches: correction.matches },
      { ...fingerprint, id: correction.id + 1, observedAt: observed, matches: correction.matches },
      { ...fingerprint, id: correction.id, observedAt: '2026-12-04T18:00:00Z', matches: correction.matches },
      { ...fingerprint, id: correction.id, observedAt: observed, matches: { before: false, after: true } },
    ];
    const keys = await Promise.all(variants.map(fields => sourceFeedEventKeyV1(fields)));
    expect(new Set(keys).size).toBe(1);
  });

  it('makes one scoped request and retains the legacy saved-reference key and both covered parts', async () => {
    const fetch = vi.fn(async (input: RequestInfo | URL) => {
      const url = new URL(new Request(input).url);
      expect(url.pathname).toBe('/api/gazette/changes');
      expect(Object.fromEntries(url.searchParams)).toEqual({ language: 'fr', topic: watch.term, cursor: watch.cursor, limit: '20', workspace: 'test-workspace' });
      return Response.json({ scope, events: [correction], hasMore: false, nextCursor: 'NextCursor' });
    });
    const identity = JSON.stringify([watch.language, correction.recordId, correction.kind, correction.observedAt,
      correction.citationUrl, correction.label]);
    const legacyEventKey = await textSha256(Uint8Array.from(new TextEncoder().encode(identity)));
    expect(await checkGazetteLane(await requestFor(fetch), watch)).toMatchObject({ state: 'saved', cursor: 'NextCursor', page: {
      baseline: false, editions: [{ part: 'I', editionCount: 1 }, { part: 'II', editionCount: 1 }],
      events: [expect.objectContaining({ eventKey: legacyEventKey, kind: 'corrected', citationUrl: source,
        matches: { before: true, after: false } })],
      gapCount: 0,
    } });
    expect(fetch).toHaveBeenCalledTimes(1);
  });

  it('keeps a rebuilt journal distinct, exposes an unrepresentable item as empty display data, and rejects mismatched editions', async () => {
    const fetch = vi.fn<(_input: RequestInfo | URL) => Promise<Response>>()
      .mockResolvedValueOnce(Response.json({ error: 'The source feed cursor is no longer valid for this database.' }, { status: 400 }))
      .mockResolvedValueOnce(Response.json({ scope, events: [{ ...correction, citationUrl: 'https://other.example/' }], hasMore: false, nextCursor: 'NextCursor' }))
      .mockResolvedValueOnce(Response.json({ scope, events: [{ ...correction, editionId: 'unknown' }], hasMore: false, nextCursor: 'NextCursor' }))
      .mockResolvedValueOnce(Response.json({ scope, events: [], hasMore: false, nextCursor: watch.cursor }));
    const request = await requestFor(fetch);
    expect(await checkGazetteLane(request, watch)).toEqual({ state: 'baselineRequired' });
    expect(await checkGazetteLane(request, watch)).toMatchObject({ state: 'saved', cursor: 'NextCursor', page: { events: [], gapCount: 1 } });
    expect(await checkGazetteLane(request, watch)).toEqual({ state: 'uncertain' });
    expect(await checkGazetteLane(request, watch)).toMatchObject({ state: 'saved', page: { baseline: false, events: [] } });
    expect(fetch).toHaveBeenCalledTimes(4);
  });

  it('counts repeated metadata identities as a display gap while keeping one source event', async () => {
    const repeated = { ...correction, id: correction.id + 1, observedAt: '2026-12-05T18:00:00Z' };
    const fetch = vi.fn(async () => Response.json({ scope, events: [correction, repeated], hasMore: false, nextCursor: 'NextCursor' }));
    const result = await checkGazetteLane(await requestFor(fetch), watch);
    expect(result).toMatchObject({ state: 'saved', page: { gapCount: 1, events: [expect.objectContaining({ kind: 'corrected' })] } });
    if (result.state === 'saved') expect(result.page.events).toHaveLength(1);
  });
});
