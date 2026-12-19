import { readFileSync } from 'node:fs';
import { createElement } from 'react';
import { renderToStaticMarkup } from 'react-dom/server';
import { createStaticHandler, createStaticRouter, StaticRouterProvider } from 'react-router';
import { describe, expect, it } from 'vitest';
import { copy, deadlineLineFor, formatDate, languageCoveragePrompt, observationLine, readerDeadlineFor, weekChangeCopyFor, weekChangeStatusSegment, weekChangeVisible } from '../services/home/app/policy-file-feed-copy';
import { buildFeedWeekChange, feedAttributionFor, feedAttributionSentences, type FeedRecord, type FeedWeekChange } from '../src/web/policy-file-feed';
import { readerCitation, type ReaderRecord } from '../src/web/policy-reader';
// @ts-expect-error Vitest transforms TSX; tooling's tsconfig leaves JSX disabled.
import { buildReader, PolicyFileFeed } from '../services/home/app/policy-file-feed';

function record(meta: FeedRecord['meta'], extra: Partial<FeedRecord> = {}): FeedRecord {
  return { recordKey: 'gazette:record-1', source: 'gazette', kind: 'proposal', title: 'Consultation notice', meta,
    matchReasons: ['term'], hiddenExclusionCount: 0, flags: [], saved: false, tracked: false,
    reader: { path: '', contentState: 'metadata-only' }, ...extra };
}

function weekChange(overrides: Partial<FeedWeekChange> = {}): FeedWeekChange {
  return { contract: 'civicsignal.policy-file.week-change.v1', state: 'new', count: 3, usingBaseline: true,
    baseline: '2026-12-01', reviewedAt: '2026-12-01', since: '2026-12-01', until: '2026-12-06',
    checkedAt: '2026-12-06T00:00:00.000Z', undatedCount: 0, dismissedCount: 0, unavailableSources: [],
    coverage: [], records: [], ...overrides };
}

function deadlineRow(recordValue: FeedRecord, language: 'en' | 'fr') {
  return readerDeadlineFor(recordValue, language) ?? undefined;
}

describe('bounded feed observation copy', () => {
  const base = { outcome: 'success' as const, attemptedAt: '2026-11-19T12:00:00Z', lastSuccessAt: '2026-11-19T12:00:00Z',
    coverageThrough: '2026-11-18', latestDocumentAt: '2026-11-18', monitoredLanguages: ['en', 'fr'] as ('en' | 'fr')[] };

  it('does not infer a check when observation is absent or unknown', () => {
    expect(observationLine(undefined, 'en', 1)).toContain('Not checked');
    expect(observationLine({ ...base, outcome: 'unknown', lastSuccessAt: null }, 'fr', 1)).toContain('Non vérifié');
    expect(observationLine({ ...base, outcome: 'unknown' }, 'fr', 1)).toContain('Dernière vérification réussie');
  });

  it('shows week changes for checked success or partial outcomes, independent of preview rows', () => {
    expect(weekChangeVisible(true, 'success')).toBe(true);
    expect(weekChangeVisible(true, 'partial')).toBe(true);
    expect(weekChangeVisible(true, 'failed')).toBe(false);
    expect(weekChangeVisible(true, 'unknown')).toBe(false);
    expect(weekChangeVisible(false, 'success')).toBe(false);
  });

  it('names missing monitored languages and offers localized term actions', () => {
    expect(languageCoveragePrompt(['en'], 'en')).toEqual({
      status: 'French is not monitored for this file.', action: 'Add French terms',
    });
    expect(languageCoveragePrompt(['en'], 'fr')).toEqual({
      status: 'Le français n’est pas surveillé pour ce dossier.', action: 'Ajouter des termes en français',
    });
    expect(languageCoveragePrompt(['fr'], 'en')).toEqual({
      status: 'English is not monitored for this file.', action: 'Add English terms',
    });
    expect(languageCoveragePrompt(['fr'], 'fr')).toEqual({
      status: 'L’anglais n’est pas surveillé pour ce dossier.', action: 'Ajouter des termes en anglais',
    });
    expect(languageCoveragePrompt([], 'en')).toEqual({
      status: 'English and French are not monitored for this file.', action: 'Add English or French terms',
    });
    expect(languageCoveragePrompt([], 'fr')).toEqual({
      status: 'L’anglais et le français ne sont pas surveillés pour ce dossier.',
      action: 'Ajouter des termes en anglais ou en français',
    });
    expect(languageCoveragePrompt(['en', 'fr'], 'en')).toBeNull();
    expect(languageCoveragePrompt(['en', 'fr'], 'fr')).toBeNull();
    expect(languageCoveragePrompt(undefined, 'en')).toBeNull();
  });

  it('distinguishes failure from not checked, including failures without a prior success', () => {
    const failed = { ...base, outcome: 'failed' as const, attemptedAt: '2026-11-20T12:00:00Z' };
    expect(observationLine(failed, 'en', 2)).toContain('Check failed');
    expect(observationLine(failed, 'en', 2)).toContain('Last successful check');
    expect(observationLine(failed, 'fr', 2)).toContain('Échec de la vérification');
    expect(observationLine(failed, 'fr', 2)).toContain('Dernière vérification réussie');
    const noPrior = { ...failed, lastSuccessAt: null };
    expect(observationLine(noPrior, 'en', 2)).toContain('Not checked');
    expect(observationLine(noPrior, 'fr', 2)).toContain('Non vérifié');
    expect(observationLine(noPrior, 'fr', 2)).toContain('Échec de la vérification');
  });

  it('separates merged row count from live preview limit and prevents partial all-clear', () => {
    const savedRows = Array.from({ length: 25 }, (_, index) => ({ ...record({ type: 'Note' }), recordKey: `saved:${index}`, saved: true }));
    const liveRows = Array.from({ length: 20 }, (_, index) => ({ ...record({ type: 'Notice' }), recordKey: `live:${index}` }));
    const shownCount = savedRows.length + liveRows.length;
    const line = observationLine({ ...base, outcome: 'partial' }, 'en', shownCount);
    expect(line).toContain('45 records shown');
    expect(line).toContain('Live preview limited to 20 records');
    expect(line).not.toContain('45 records shown (');
    expect(line).toContain('Partial check — no all-clear');
    expect(observationLine({ ...base, outcome: 'partial' }, 'fr', 1)).toContain('Vérification partielle');
    expect(observationLine({ ...base, outcome: 'partial' }, 'fr', 1)).toContain('aucune confirmation d’absence de nouveautés');
  });

  it('keeps Nov 18 document time and both monitored languages explicit', () => {
    const en = observationLine(base, 'en', 1);
    const fr = observationLine(base, 'fr', 1);
    expect(en).toContain('Coverage through');
    expect(en).toContain('EN, FR');
    expect(en).toContain(`Coverage through ${formatDate(base.coverageThrough, 'en')}`);
    expect(en).toContain(`Latest document ${formatDate(base.latestDocumentAt, 'en')}`);
    expect(fr).toContain('Couverture jusqu’au');
    expect(fr).toContain('EN, FR');
    expect(fr).toContain(`Couverture jusqu’au ${formatDate(base.coverageThrough, 'fr')}`);
    expect(fr).toContain(`Document le plus récent ${formatDate(base.latestDocumentAt, 'fr')}`);
  });
});

describe('Phase-5 deadline row rendering', () => {
  const stated = record({ type: 'Canada Gazette', deadline: '2026-12-05', deadlineDateISO: '2026-12-05', deadlineState: 'stated', date: '2026-11-18', language: 'en' });
  const notStated = record({ type: 'Canada Gazette', deadlineState: 'not-stated', date: '2026-11-18', language: 'en' });
  const absent = record({ type: 'Canada Gazette', date: '2026-11-18', language: 'en' });

  it('renders Due {date} through formatDate with no raw ISO, EN and FR', () => {
    const en = deadlineLineFor(stated, 'en');
    expect(en).toContain('Due ');
    expect(en).toContain('2026');
    expect(en).not.toContain('2026-12-05');
    const fr = deadlineLineFor(stated, 'fr');
    expect(fr).toContain('Échéance ');
    expect(fr).not.toContain('2026-12-05');
  });

  it('renders the exact not-stated line EN and FR', () => {
    expect(deadlineLineFor(notStated, 'en')).toBe('Due: not stated');
    expect(deadlineLineFor(notStated, 'fr')).toBe('Échéance : non indiquée');
  });

  it('renders nothing when deadlineState is absent (not applicable / unavailable)', () => {
    expect(deadlineLineFor(absent, 'en')).toBeNull();
    expect(deadlineLineFor(absent, 'fr')).toBeNull();
    const hansard = record({ type: 'Hansard speech', date: '2026-11-16' }, { source: 'hansard', kind: 'Speech' });
    expect(deadlineLineFor(hansard, 'en')).toBeNull();
  });

  it('renders a stated committee deadline from deadlineAt without raw ISO', () => {
    const call = record({ type: 'Call for briefs', deadlineState: 'stated', deadlineAt: '2026-12-09T04:59:00Z', deadline: 'before 11:59 p.m. (EST) on Tuesday, December 8, 2026' },
      { source: 'committee-report', kind: 'call' });
    const line = deadlineLineFor(call, 'en');
    expect(line).toContain('Due ');
    expect(line).not.toContain('2026-12-09T04:59');
  });
});

describe('Phase-5 deadline reader rows', () => {
  it('shows Deadline / formatted date for stated Gazette records', () => {
    const stated = record({ type: 'Canada Gazette', deadline: '2026-12-05', deadlineDateISO: '2026-12-05', deadlineState: 'stated', language: 'en' });
    const row = deadlineRow(stated, 'en');
    expect(row?.label).toBe('Deadline');
    expect(row?.value).toContain('2026');
    expect(row?.value).not.toContain('2026-12-05');
  });

  it('shows Deadline / Not stated in this record EN and FR', () => {
    const notStated = record({ type: 'Canada Gazette', deadlineState: 'not-stated', language: 'en' });
    expect(deadlineRow(notStated, 'en')).toEqual({ label: 'Deadline', value: 'Not stated in this record' });
    expect(deadlineRow(notStated, 'fr')).toEqual({ label: 'Échéance', value: 'Non indiquée dans ce document' });
  });

  it('shows no deadline row when deadlineState is absent', () => {
    const supplement = record({ type: 'Canada Gazette', date: '2026-11-18', language: 'en' });
    expect(deadlineRow(supplement, 'en')).toBeUndefined();
    const call = record({ type: 'Call for briefs', deadlineState: 'not-stated' }, { source: 'committee-report', kind: 'call' });
    expect(deadlineRow(call, 'en')?.value).toBe('Not stated in this record');
  });
});

describe('Phase-5 week-change strip copy', () => {
  it('announces new since baseline with Reviewed note', () => {
    const view = weekChangeCopyFor(weekChange(), 'en');
    expect(view?.text).toContain('3 new since');
    expect(view?.showReviewed).toBe(true);
    expect(view?.note).toBe('Reviewed moves the baseline to now. It does not delete this week.');
    expect(view?.undated).toBeUndefined();
  });

  it('announces quiet since baseline', () => {
    const view = weekChangeCopyFor(weekChange({ state: 'quiet', count: 0 }), 'en');
    expect(view?.text).toContain('No new records in the live preview since');
    expect(view?.showReviewed).toBe(true);
  });

  it('does not announce quiet for a partial zero-count observation', () => {
    const view = weekChangeCopyFor(weekChange({ state: 'partial-coverage', count: 0 }), 'en');
    expect(view?.text).toBe('Partial check — no all-clear.');
    expect(view?.showReviewed).toBe(false);
    const french = weekChangeCopyFor(weekChange({ state: 'partial-coverage', count: 0 }), 'fr');
    expect(french?.text).toBe('Vérification partielle — aucune confirmation d’absence de nouveautés.');
    expect(french?.showReviewed).toBe(false);
    expect(weekChangeStatusSegment(weekChange({ state: 'partial-coverage', count: 0 }), 'en'))
      .toContain('Partial check — no all-clear');
    expect(weekChangeStatusSegment(weekChange({ state: 'partial-coverage', count: 0 }), 'fr'))
      .toContain('Vérification partielle');
  });

  it('labels the no-baseline last-7-days window for new and quiet', () => {
    const base = { usingBaseline: false, baseline: null, reviewedAt: null, since: '2026-12-01', until: '2026-12-07' };
    expect(weekChangeCopyFor(weekChange({ ...base, state: 'new', count: 2 }), 'en')?.text).toContain('2 new in the last 7 days (');
    expect(weekChangeCopyFor(weekChange({ ...base, state: 'quiet', count: 0 }), 'en')?.text).toContain('No new records in the live preview in the last 7 days');
  });

  it('keeps count copy under partial coverage (coverage line carries the rest)', () => {
    const view = weekChangeCopyFor(weekChange({ state: 'partial-coverage', count: 2 }), 'en');
    expect(view?.text).toContain('2 new since');
    expect(view?.showReviewed).toBe(true);
  });

  it('shows only the unavailable line when coverage was not checked', () => {
    const view = weekChangeCopyFor(weekChange({ state: 'unavailable', count: 0 }), 'en');
    expect(view).toEqual({ text: 'Week change unavailable — coverage was not checked.', showReviewed: false });
    expect(weekChangeCopyFor(weekChange({ state: 'unavailable', count: 0 }), 'fr')?.text)
      .toBe('Changement de la semaine indisponible — la couverture n’a pas été vérifiée.');
  });

  it('adds the undated footnote only when counting found new records', () => {
    expect(weekChangeCopyFor(weekChange({ undatedCount: 3 }), 'en')?.undated).toBe('3 records have no date and are not counted.');
    expect(weekChangeCopyFor(weekChange({ state: 'quiet', count: 0, undatedCount: 3 }), 'en')?.undated).toBeUndefined();
    expect(weekChangeCopyFor(weekChange({ undatedCount: 2 }), 'fr')?.undated).toContain('n’ont pas de date');
  });

  it('hides on no-criteria and segments the sr status only for checked states', () => {
    expect(weekChangeCopyFor(weekChange({ state: 'no-criteria', count: 0 }), 'en')).toBeNull();
    expect(weekChangeStatusSegment(weekChange(), 'en')).toContain('3 new since');
    expect(weekChangeStatusSegment(weekChange({ state: 'unavailable', count: 0 }), 'en')).toBe('');
    expect(weekChangeStatusSegment(weekChange({ state: 'no-criteria', count: 0 }), 'en')).toBe('');
  });

  it('carries FR copy for baseline, note and Reviewed', () => {
    const view = weekChangeCopyFor(weekChange(), 'fr');
    expect(view?.text).toContain('nouveaux depuis le');
    expect(view?.note).toBe('Examiné déplace la base à maintenant. Cela ne supprime pas cette semaine.');
  });
});

function copyShape(value: unknown): unknown {
  if (typeof value === 'function') return 'fn:' + value.length;
  if (value && typeof value === 'object') {
    return Object.fromEntries(Object.entries(value).sort(([a], [b]) => a.localeCompare(b))
      .map(([key, nested]) => [key, copyShape(nested)]));
  }
  return typeof value;
}

describe('Policy file layout contract', () => {
  const feedSource = readFileSync(new URL('../services/home/app/policy-file-feed.tsx', import.meta.url), 'utf8');
  const routeSource = readFileSync(new URL('../services/home/app/routes/policy-file.tsx', import.meta.url), 'utf8');
  const settingsSource = readFileSync(new URL('../services/home/app/routes/policy-file-settings.tsx', import.meta.url), 'utf8');

  it('keeps EN and FR feed copy in parity (keys, types and function arity)', () => {
    expect(copyShape(copy.fr)).toEqual(copyShape(copy.en));
  });

  it('makes Adjust terms a real control that navigates to the settings route, not a dead anchor', () => {
    expect(feedSource).not.toContain('href="#policy-file-feed-title"');
    expect(feedSource).toContain('window.location.assign(settingsHref)');
    expect(feedSource).not.toContain("openDetails('file-settings-watch')");
    expect(routeSource).not.toContain('id="file-settings-watch"');
  });

  it('keeps the link control in settings and no admin setup block above the feed', () => {
    expect(routeSource).not.toContain('policy-setup-confirmed');
    expect(routeSource).not.toContain('id="link-record-prompt"');
    expect(routeSource).not.toContain('id="structural-links"');
    expect(settingsSource.match(/id="structural-links"/g)).toHaveLength(1);
  });

  it('keeps coverage and saved-source labels out of inline English', () => {
    expect(feedSource).not.toContain('aria-label="Coverage"');
    expect(routeSource).not.toContain('Saved semantic match');
    expect(routeSource).toContain('${copy[language].savedSource}: ${title}');
  });

  it('shows missing-language guidance only when criteria exist and reuses watch-settings navigation', () => {
    expect(feedSource).toContain('feed.hasCriteria\n    ? languageCoveragePrompt(feed.observation?.monitoredLanguages, language) : null');
    expect(feedSource).toContain('<p className="muted">{missingLanguage.status}</p>');
    expect(feedSource).toContain('{canWrite && <Button type="button" size="touch" variant="outline" onPress={onAdjustTerms}>{missingLanguage.action}</Button>}');
    expect(feedSource).toContain("onPress={onAdjustTerms}>{missingLanguage.action}");
    expect(feedSource).toContain('window.location.assign(settingsHref)');
  });
});

describe('Phase-5 week-change Reviewed wiring', () => {
  // The strip component lives in .tsx, which the tooling tsconfig cannot
  // typecheck from a .ts test; assert its single fetcher form in source and
  // the copy decision (showReviewed) through the pure helper above.
  const source = readFileSync(new URL('../services/home/app/policy-file-feed.tsx', import.meta.url), 'utf8');

  it('posts review-file exactly once via the fetcher form', () => {
    expect(source.match(/value="review-file"/g)).toHaveLength(1);
    expect(source).toContain('<review.Form method="post">');
    expect(source).toContain('name="intent"');
    expect(weekChangeCopyFor(weekChange(), 'en')?.showReviewed).toBe(true);
  });

  it('hides the Reviewed form when coverage is unavailable', () => {
    expect(weekChangeCopyFor(weekChange({ state: 'unavailable', count: 0 }), 'en')?.showReviewed).toBe(false);
    expect(weekChangeCopyFor(weekChange({ state: 'partial-coverage', count: 1 }), 'en')?.showReviewed).toBe(true);
  });

  it('gates the strip and its live announcement on a checked outcome', () => {
    expect(source).toContain('weekChangeVisible(feed.hasCriteria, feed.observation?.outcome)');
    expect(source).toContain('? weekChangeStatusSegment(feed.weekChange, language) : \'\'');
  });
});

describe('Feed reader resolution, language and attribution', () => {
  function sourceRecord(overrides: Partial<FeedRecord> = {}): FeedRecord {
    return {
      recordKey: 'note:1', source: 'note', kind: 'Note', title: 'Titre source',
      meta: { type: 'Shared note', language: 'fr', date: '2026-12-10', officialUrl: 'https://example.test/source' },
      excerpt: 'Texte source', matchReasons: ['saved'], hiddenExclusionCount: 0, flags: [], saved: true, tracked: false,
      reader: { path: '?reader=note%3A1', contentState: 'full' },
      ...overrides,
    };
  }

  async function renderFeed(rows: FeedRecord[], search: string, language: 'en' | 'fr' = 'en') {
    const path = '/workspaces/ws/files/f';
    const handler = createStaticHandler([{
      path,
      Component: () => createElement(PolicyFileFeed, {
        language, flagsEnabled: false, readerEnabled: true, setupHref: '/setup', canWrite: false,
        canBrief: false, lookupAvailable: false, briefReady: true,
        criteria: { question: '', termEn: 'note', termFr: 'note' },
        feed: {
          rows, coverage: [], hasCriteria: true, hiddenExclusionCount: 0, comingUpKeys: [], dismissals: [],
          checkedAt: null, weekChange: buildFeedWeekChange(rows, []),
        },
      }),
    }]);
    const context = await handler.query(new Request(`https://civicsignal.test${path}${search}`));
    if (context instanceof Response) throw new Error('Expected static feed route context');
    return renderToStaticMarkup(createElement(StaticRouterProvider, {
      router: createStaticRouter(handler.dataRoutes, context), context, hydrate: false,
    }));
  }

  it('resolves a reader row from the full loaded file rows before filters hide it', async () => {
    const hiddenByFilter = sourceRecord({
      recordKey: 'gazette:hidden', source: 'gazette', kind: 'notice', title: 'Filtered Gazette notice',
      meta: { type: 'Notice', language: 'en', officialUrl: 'https://gazette.example/hidden' },
      excerpt: undefined, saved: false, reader: { path: '', contentState: 'metadata-only' },
    });
    const html = await renderFeed([hiddenByFilter], '?type=committee&reader=gazette%3Ahidden', 'en');
    expect(html).toContain('<dialog');
    expect(html).toContain('Filtered Gazette notice');
    expect(html).toContain('Copy citation');
    expect(html).not.toContain('No matching records');
  });

  it('shows an explicit unavailable reader state with validated official source and a way back', async () => {
    const official = 'https://example.test/missing-record';
    const english = await renderFeed([], `?reader=missing&official=${encodeURIComponent(official)}`, 'en');
    expect(english).toContain('Reader unavailable');
    expect(english).toContain('outside the 20-record preview');
    expect(english).toContain(`href="${official}"`);
    expect(english).toContain('Back to feed');
    expect(english).toContain('Close');
    expect(english).not.toContain('Copy citation');

    const french = await renderFeed([], `?lang=fr&reader=missing&official=${encodeURIComponent(official)}`, 'fr');
    expect(french).toContain('Lecteur indisponible');
    expect(french).toContain('Source officielle (externe)');
    expect(french).toContain('Retour au fil');
    expect(french).toContain('Fermer');

    const unsafe = await renderFeed([], '?reader=missing&official=javascript%3Aalert(1)', 'en');
    expect(unsafe).toContain('Reader unavailable');
    expect(unsafe).not.toContain('javascript:');
    expect(unsafe).not.toContain('Official source');
  });

  it('keeps reader controls in app language while source content carries lang attributes', async () => {
    const sourceFrench = sourceRecord();
    const englishChrome = await renderFeed([sourceFrench], '?reader=note%3A1', 'en');
    expect(englishChrome).toContain('Close');
    expect(englishChrome).toContain('Copy citation');
    expect(englishChrome).toContain('Official source (external)');
    expect(englishChrome).toContain('<h2 id="policy-reader-title" lang="fr">Titre source</h2>');
    expect(englishChrome).toContain('<p class="policy-reader-body" lang="fr">Texte source</p>');
    expect(englishChrome).not.toContain('Fermer');

    const sourceEnglish = sourceRecord({
      recordKey: 'note:2', title: 'Source title',
      meta: { type: 'Shared note', language: 'en', officialUrl: 'https://example.test/source-en' },
      excerpt: 'Source text', reader: { path: '?reader=note%3A2', contentState: 'full' },
    });
    const frenchChrome = await renderFeed([sourceEnglish], '?lang=fr&reader=note%3A2', 'fr');
    expect(frenchChrome).toContain('Fermer');
    expect(frenchChrome).toContain('Copier la référence');
    expect(frenchChrome).toContain('Source officielle (externe)');
    expect(frenchChrome).toContain('<h2 id="policy-reader-title" lang="en">Source title</h2>');
    expect(frenchChrome).toContain('<p class="policy-reader-body" lang="en">Source text</p>');
    expect(frenchChrome).not.toContain('Close');
  });

  it('renders funding and consultation attribution as a structured source-language notice in the reader', async () => {
    const funding = sourceRecord({
      recordKey: 'funding:nserc:en', source: 'funding', kind: 'funding', title: 'Funding opportunity',
      meta: { type: 'Funding opportunity', subtype: 'NSERC · Open', language: 'en',
        body: 'Source: NSERC. Metadata only; not the official version. Non-commercial use only under the Canada.ca Terms and conditions (https://www.canada.ca/en/transparency/terms.html); commercial reproduction is not approved.',
        officialUrl: 'https://example.test/funding' },
      excerpt: undefined, saved: false, reader: { path: '', contentState: 'metadata-only' },
    });
    const html = await renderFeed([funding], '?reader=funding%3Anserc%3Aen', 'en');
    expect(html).toContain('Rights and attribution');
    expect(html).toContain('Non-commercial use only');
    expect(html).toContain('<ul class="feed-attribution-list" lang="en">');
    expect(html).toContain('<a href="https://www.canada.ca/en/transparency/terms.html"');
    expect(html).toContain('lang="en"');
  });

  it('carries only funding and consultation meta.body as safe attribution and splits links into sentences', () => {
    const notice = 'Contains information licensed under the Open Government Licence – Canada. Licence: https://open.canada.ca/en/open-government-licence-canada; dataset: https://open.canada.ca/data/en/dataset/example.';
    expect(feedAttributionFor('consultation', { body: notice })).toBe(notice);
    expect(feedAttributionFor('funding', { body: 'Source: NSERC. Non-commercial use only.' })).toBe('Source: NSERC. Non-commercial use only.');
    expect(feedAttributionFor('note', { body: 'Author name' })).toBeUndefined();
    expect(feedAttributionFor('gazette', { body: 'Part I' })).toBeUndefined();
    expect(feedAttributionFor('consultation', { body: 'x'.repeat(4001) })).toBeUndefined();
    const sentences = feedAttributionSentences(notice);
    expect(sentences).toHaveLength(2);
    const links = sentences.flat().filter(segment => segment.kind === 'link').map(segment => segment.href);
    expect(links).toEqual([
      'https://open.canada.ca/en/open-government-licence-canada',
      'https://open.canada.ca/data/en/dataset/example',
    ]);
  });

  it('builds a complete citation from existing reader fields without inventing absent dates', () => {
    const labels = {
      source: 'Source', type: 'Type', language: 'Source language', date: 'Source-reported date',
      deadline: 'Deadline', officialSource: 'Official source', languages: { en: 'English', fr: 'French' },
    };
    const complete: ReaderRecord = {
      language: 'en', sourceLanguage: 'fr', recordKey: 'consultation:1:fr', caption: 'Consultations · consultation',
      sourceType: 'Consultation', title: 'Consultation titre', meta: '', contentState: 'metadata-only', body: null,
      sourceDate: '15 déc. 2026', deadline: '20 déc. 2026', metadata: [], related: [], officialUrl: 'https://example.test/notice',
    };
    expect(readerCitation(complete, labels)).toBe([
      'Consultation titre', 'Source: Consultations · consultation', 'Type: Consultation',
      'Source language: French', 'Source-reported date: 15 déc. 2026', 'Deadline: 20 déc. 2026',
      'Official source: https://example.test/notice',
    ].join('\n'));
    const minimal: ReaderRecord = {
      recordKey: 'note:1', caption: 'Notes · Note', title: 'Only title', meta: '', contentState: 'full',
      body: null, metadata: [], related: [], officialUrl: 'https://example.test/only',
    };
    expect(readerCitation(minimal, labels)).toBe('Only title\nSource: Notes · Note\nOfficial source: https://example.test/only');

    const built = buildReader(sourceRecord(), 'en');
    expect(built.sourceLanguage).toBe('fr');
    expect(built.sourceType).toBe('Shared note');
    expect(built.sourceDate).toBe(formatDate('2026-12-10', 'en'));
    expect(built.deadline).toBeUndefined();
    expect(built.attribution).toBeUndefined();
  });

  it('uses the citation helper and app-language chrome in the reader source', () => {
    const readerSource = readFileSync(new URL('../services/home/app/policy-reader-sheet.tsx', import.meta.url), 'utf8');
    expect(readerSource).toContain('readerCitation(record, citationLabels)');
    expect(readerSource).not.toContain('`${record.title}\\n${record.officialUrl}`');
    expect(readerSource).toContain("const fr = language === 'fr';");
    expect(readerSource).not.toContain('record?.language');
    expect(readerSource).toContain('lang={record.sourceLanguage}');
  });
});

function cssRule(source: string, selector: string): string {
  // Only a rule that starts a line: variants such as
  // ".feed-row-dismissed .feed-row-title" must not shadow the base rule.
  let start = source.indexOf(selector);
  while (start >= 0) {
    let before = start - 1;
    while (before >= 0 && (source[before] === ' ' || source[before] === '\t')) before -= 1;
    if (before < 0 || source[before] === '\n') break;
    start = source.indexOf(selector, start + selector.length);
  }
  if (start < 0) throw new Error(`missing selector ${selector}`);
  const open = source.indexOf('{', start + selector.length);
  let depth = 0;
  for (let index = open; index < source.length; index += 1) {
    if (source[index] === '{') depth += 1;
    if (source[index] !== '}') continue;
    depth -= 1;
    if (depth === 0) return source.slice(open + 1, index);
  }
  throw new Error(`unterminated rule ${selector}`);
}

function mediaBlocks(source: string, query: string): string[] {
  const blocks: string[] = [];
  let index = source.indexOf(query);
  while (index >= 0) {
    const open = source.indexOf('{', index);
    let depth = 0;
    for (let cursor = open; cursor < source.length; cursor += 1) {
      if (source[cursor] === '{') depth += 1;
      if (source[cursor] !== '}') continue;
      depth -= 1;
      if (depth === 0) { blocks.push(source.slice(open + 1, cursor)); break; }
    }
    index = source.indexOf(query, index + query.length);
  }
  return blocks;
}

describe('Policy file feed visual hierarchy contracts', () => {
  const css = readFileSync(new URL('../services/home/app/app.css', import.meta.url), 'utf8');
  const feedSource = readFileSync(new URL('../services/home/app/policy-file-feed.tsx', import.meta.url), 'utf8');

  it('locks the policy-file type scale, scoped away from the generic page clamps', () => {
    const h1 = cssRule(css, '.policy-file .policy-file-header h1');
    expect(h1).toContain('font-size: 1.5rem');
    expect(h1).toContain('font-weight: 650');
    expect(h1).toContain('line-height: 1.25');

    const feedH2 = cssRule(css, '.policy-file-feed-head h2');
    expect(feedH2).toContain('font-size: 1.125rem');
    expect(feedH2).toContain('font-weight: 650');
    expect(feedH2).toContain('line-height: 1.3');

    const pageTitle = cssRule(css, '.policy-file-page-title');
    expect(pageTitle).toContain('font-size: 1.125rem');
    expect(pageTitle).toContain('font-weight: 650');
  });

  it('makes group headers sentence-case labels, not uppercase footnotes', () => {
    // State vocabulary unified 2026-12-10: the group head is the shared SectionHeader.
    const groupHead = cssRule(css, ".policy-file-feed [data-slot='section-header'] h3");
    expect(groupHead).toContain('font-size: 13px');
    expect(groupHead).toContain('font-weight: 600');
    expect(groupHead).toContain('color: var(--foreground)');
    expect(groupHead).toContain('text-transform: none');
    expect(groupHead).not.toContain('uppercase');
  });

  it('renders counts as badges inside the feed h2 and every collapsed summary', () => {
    expect(feedSource).toContain('<h2 id="policy-file-feed-title">{t.heading} <span className="feed-count-badge">{visible.length}</span></h2>');
    expect(feedSource).not.toContain('policy-file-feed-count');
    expect(css).not.toContain('.policy-file-feed-count');
    expect(feedSource).toContain('<span className="feed-count-badge">{likelyAll.length}</span>');
    expect(feedSource).toContain('<summary>{t.passing} <span className="feed-count-badge">{passing.length}</span></summary>');
    expect(feedSource).toContain('<summary>{t.dismissed} <span className="feed-count-badge">{dismissed.length}</span></summary>');
    expect(feedSource).toContain('<summary>{t.allMatchesAudit} <span className="feed-count-badge">{visible.length}</span></summary>');

    const badge = cssRule(css, '.feed-count-badge');
    for (const declaration of ['display: inline-flex', 'justify-content: center', 'min-inline-size: 1.4rem',
      'padding: .05rem .35rem', 'border-radius: 999px', 'background: var(--muted)',
      'color: var(--muted-foreground)', 'font-size: 11px', 'font-weight: 600']) {
      expect(badge).toContain(declaration);
    }
  });

  it('gives every collapsed group a 44px, 13px/600 foreground summary', () => {
    const collapsed = cssRule(css, '.feed-passing > summary, .feed-dismissed > summary, .feed-all > summary');
    expect(collapsed).toContain('min-block-size: 44px');
    expect(collapsed).toContain('font-size: 13px');
    expect(collapsed).toContain('font-weight: 600');
    expect(collapsed).toContain('color: var(--foreground)');
    const semantic = cssRule(css, '.semantic-related > summary');
    expect(semantic).toContain('min-block-size: 44px');
    expect(semantic).toContain('font-size: 13px');
    expect(semantic).toContain('font-weight: 600');
    expect(semantic).toContain('color: var(--foreground)');
  });

  it('keeps the toolbar lighter than a feed row while preserving 44px targets', () => {
    const typeSelect = cssRule(css, '.feed-filter-bar select');
    expect(typeSelect).toContain('font-size: 12px');
    expect(typeSelect).toContain('min-block-size: 44px');
    const filters = cssRule(css, '.feed-filters > summary');
    expect(filters).toContain('font-size: 12px');
    expect(filters).toContain('font-weight: 600');
    expect(filters).toContain('min-block-size: 44px');
  });

  it('keeps the coverage summary visible and puts the full matrix in an accessible disclosure outside Filters', () => {
    const panelStart = feedSource.indexOf('className="feed-filters-panel"');
    expect(panelStart).toBeGreaterThan(-1);
    const panel = feedSource.slice(panelStart, feedSource.indexOf('</details>', panelStart));
    expect(panel).not.toContain('className="feed-coverage"');
    expect(panel).not.toContain('CoverageMatrix');
    expect(feedSource).toContain('className="feed-coverage"');
    expect(feedSource).toContain('className="feed-coverage-summary"');
    expect(feedSource).toContain('<details className="feed-coverage-matrix">');
    expect(feedSource).toContain('<summary>{t.coverageList}</summary>');
    expect(feedSource).toContain('className="muted feed-coverage-boundary">{t.coverageBoundary}');
    expect(feedSource).toContain('<CoverageMatrix coverage={feed.coverage} language={language} />');
    expect(feedSource).not.toContain('item.note');
    expect(css).not.toContain('.feed-coverage > summary');
    const surfaces = readFileSync(new URL('../services/home/app/workspace-surfaces.css', import.meta.url), 'utf8');
    expect(cssRule(surfaces, '.policy-file-feed .feed-coverage-matrix > summary')).toContain('min-block-size: 44px');
    expect(cssRule(css, '.coverage-matrix-wrap')).toContain('overflow-x: auto');
    expect(css).toMatch(/\.coverage-matrix\s*\{[^}]*table-layout: fixed/u);
  });

  it('hides the skip link by clipping and fully restores it on focus', () => {
    const hidden = cssRule(css, '.skip-link');
    expect(hidden).toContain('clip-path: inset(50%)');
    expect(hidden).toContain('inline-size: 1px');
    expect(hidden).toContain('block-size: 1px');
    expect(hidden).toContain('overflow: hidden');
    expect(hidden).toContain('white-space: nowrap');
    expect(hidden).not.toContain('translateY(-200%)');
    expect(css).not.toContain('translateY(-200%)');

    const focused = cssRule(css, '.skip-link:focus');
    expect(focused).toContain('clip-path: none');
    expect(focused).toContain('inline-size: auto');
    expect(focused).toContain('block-size: auto');
  });

  it('pins row title, meta and why so the hierarchy change cannot drift them', () => {
    const title = cssRule(css, '.feed-row-title');
    expect(title).toContain('font-size: 15px');
    expect(title).toContain('font-weight: 650');
    expect(cssRule(css, '.feed-row-meta')).toContain('font-size: 12px');
    expect(cssRule(css, '.feed-row-why')).toContain('font-size: 11px');

    const mobile = mediaBlocks(css, '@media (max-width: 40rem)').find(block => block.includes('.feed-row-meta'));
    expect(mobile).toBeDefined();
    expect(mobile).not.toMatch(/\.feed-row-meta\s*\{[^}]*font-size/u);
    expect(mobile).not.toMatch(/\.feed-row-why\s*\{[^}]*font-size/u);
  });
});
