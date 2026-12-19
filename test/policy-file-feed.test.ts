import { describe, expect, it } from 'vitest';
import { coverageFor, defaultFeedCoverage, feedCoverageCell, feedCoverageMatrixAllClear, feedCoverageMatrixCells,
  feedCoverageMatrixStates, feedCoverageReasonCodes, feedFilterParams, feedObservationSchema, feedRecordUpdatedDate,
  feedResponseSchema, feedState, feedSourceKeys, readFeedFilters, upcomingRecordKeys, relevanceFor, containsTermStem,
  type FeedCoverage, type FeedRecord } from '../src/web/policy-file-feed';
import { readerRecordKey, readerSearchParams } from '../src/web/policy-reader';

describe('policy file feed contract', () => {
  it('covers every source and marks committee, Hansard and live Gazette honestly', () => {
    const coverage = defaultFeedCoverage();
    expect(coverage.map(item => item.source).sort()).toEqual([...feedSourceKeys].sort());
    expect(coverageFor(coverage, 'committee')).toBe('not-covered');
    expect(coverageFor(coverage, 'hansard')).toBe('not-covered');
    expect(coverageFor(coverage, 'gazette')).toBe('partial');
    expect(coverageFor(coverage, 'evidence')).toBe('covered');
  });

  it('round-trips filters through the URL and omits defaults', () => {
    const filters = readFeedFilters(new URLSearchParams('type=committee&committee=ENVI&language=fr&from=2026-11-01&flag=priority&saved=saved&excluded=1'));
    expect(filters).toMatchObject({ type: 'committee', committee: 'ENVI', language: 'fr', from: '2026-11-01', flag: 'priority', saved: 'saved', includeExcluded: true });
    const params = feedFilterParams(filters);
    expect(params.get('type')).toBe('committee');
    expect(params.get('excluded')).toBe('1');
    expect(feedFilterParams(readFeedFilters(new URLSearchParams())).toString()).toBe('');
  });

  it('distinguishes no criteria, partial coverage and empty results', () => {
    expect(feedState(defaultFeedCoverage(), 0, false)).toBe('no-criteria');
    expect(feedState(defaultFeedCoverage(), 0, true)).toBe('partial');
    const covered = defaultFeedCoverage().map(item => ({ ...item, state: 'covered' as const }));
    expect(feedState(covered, 0, true)).toBe('empty');
    expect(feedState(defaultFeedCoverage(), 2, true)).toBe('partial');
  });

  it('defines observation without treating a document date as a successful check', () => {
    expect(feedObservationSchema.parse({ outcome: 'unknown', attemptedAt: null, lastSuccessAt: null,
      coverageThrough: null, latestDocumentAt: '2026-11-18', monitoredLanguages: ['en', 'fr'] })).toEqual({
      outcome: 'unknown', attemptedAt: null, lastSuccessAt: null, coverageThrough: null,
      latestDocumentAt: '2026-11-18', monitoredLanguages: ['en', 'fr'],
    });
  });

  it('keeps the transient previewUnavailable observation field additive and optional', () => {
    const base = feedObservationSchema.parse({ outcome: 'partial', attemptedAt: '2026-12-19T18:24:20.000Z',
      lastSuccessAt: '2026-12-19T18:24:23.000Z', coverageThrough: null, latestDocumentAt: '2026-12-18',
      monitoredLanguages: ['en', 'fr'] });
    expect(base.previewUnavailable).toBeUndefined();
    const unavailable = feedObservationSchema.parse({ ...base, previewUnavailable: true });
    expect(unavailable).toMatchObject({ outcome: 'partial', lastSuccessAt: '2026-12-19T18:24:23.000Z',
      previewUnavailable: true });
  });

  it('uses the source-reported metadata date as the truthful updated ordering key', () => {
    expect(feedRecordUpdatedDate({ meta: { type: 'Notice', date: '2026-12-01', dateISO: '2026-12-01' } }))
      .toBe('2026-12-01');
    expect(feedRecordUpdatedDate({ meta: { type: 'Notice', date: 'December 5, 2026' } })).toBe('2026-12-05');
    expect(feedRecordUpdatedDate({ meta: { type: 'Meeting', date: '2026-12-10T15:00:00Z' } })).toBe('2026-12-10');
    expect(feedRecordUpdatedDate({ meta: { type: 'Study' } })).toBeNull();
  });

  it('accepts enriched committee meta on normalized records', () => {
    const parsed = feedResponseSchema.safeParse({
      records: [{
        recordKey: 'committee:house-acva-meeting-1:en', source: 'committee', kind: 'meeting', title: 'Meeting 1',
        meta: { type: 'Meeting', subtype: 'Meeting', committee: 'Veterans Affairs', committeeCode: 'ACVA',
          study: 'A study', meeting: 'Meeting 1', date: '2025-06-17', time: '11:11 a.m.', reportNumber: '1',
          language: 'en', deadline: 'before 11:59 p.m. (EST) on Tuesday, December 8, 2026',
          deadlineAt: '2026-12-09T04:59:00Z' },
        matchReasons: ['study-link'], flags: [], saved: false, tracked: false,
        reader: { path: '', contentState: 'metadata-only' },
      }],
      coverage: [{ source: 'committee', state: 'partial' }, { source: 'committee-report', state: 'partial' }],
      hiddenExclusionCount: 0, checkedAt: null,
    });
    expect(parsed.success).toBe(true);
  });

  it('finds committee meetings and deadlines in the next 14 days', () => {
    const now = Date.parse('2026-12-04T00:00:00Z');
    const record = (recordKey: string, meta: FeedRecord['meta'], kind = 'meeting'): FeedRecord => ({
      recordKey, source: 'committee', kind, title: recordKey, meta, matchReasons: [], hiddenExclusionCount: 0,
      flags: [], saved: false, tracked: false, reader: { path: '', contentState: 'metadata-only' },
    });
    const keys = upcomingRecordKeys([
      record('soon', { type: 'Meeting', date: '2026-12-10' }),
      record('later', { type: 'Meeting', date: '2027-02-01' }),
      record('call', { type: 'Call for briefs', deadlineAt: '2026-12-09T04:59:00Z' }),
      record('other', { type: 'Saved source', date: '2026-12-10' }, 'Provision'),
    ], now);
    expect(keys).toEqual(['soon', 'call']);
  });

  it('relates plural and singular terms without substring noise', () => {
    expect(containsTermStem('cosmetics regulation', 'cosmetic')).toBe(true);
    expect(containsTermStem('foreign affairs and Cuba', 'cosmetic')).toBe(false);
    expect(containsTermStem('Projet de loi sur les cosmétiques', 'cosmétique')).toBe(true);
  });

  it('promotes controlled-field and explicit links but not body-only mentions', () => {
    const base: FeedRecord = { recordKey: 'x', source: 'committee', kind: 'evidence', title: 'Cosmetics regulation',
      meta: { type: 'Evidence', study: 'Cosmetics regulation' }, matchReasons: ['term'], hiddenExclusionCount: 0,
      flags: [], saved: false, tracked: false, reader: { path: '', contentState: 'excerpt' } };
    expect(relevanceFor(base, 'cosmetic')).toBe('likely');
    expect(relevanceFor({ ...base, title: 'Foreign affairs', meta: { type: 'Evidence' }, excerpt: 'cosmetic fees' }, 'cosmetic'))
      .toBe('passing');
    expect(relevanceFor({ ...base, title: 'Foreign affairs', meta: { type: 'Evidence' }, saved: true }, 'cosmetic'))
      .toBe('likely');
    expect(relevanceFor({ ...base, title: 'Foreign affairs', meta: { type: 'Evidence' }, matchReasons: ['structural-link'] }, 'cosmetic'))
      .toBe('likely');
    // A Gazette watch term is the criterion itself, never a likely-related record.
    expect(relevanceFor({ ...base, recordKey: 'gazette-term:en', source: 'gazette', kind: 'Gazette watch term',
      title: 'cosmetic', saved: true, matchReasons: ['saved'] }, 'cosmetic')).toBe('passing');
  });

  it('accepts Hansard excerpt records with chamber and sitting meta', () => {
    const parsed = feedResponseSchema.safeParse({
      records: [{
        recordKey: 'hansard:hansard:en:45-1-174:13741495', source: 'hansard', kind: 'Speech',
        title: 'The Deputy Speaker',
        meta: { type: 'Hansard speech', subtype: 'Hansard speech', chamber: 'house', speaker: 'The Deputy Speaker',
          sitting: '174', date: '2026-11-27', language: 'en',
          officialUrl: 'https://www.ourcommons.ca/DocumentViewer/en/45-1/house/sitting-174/hansard#Int-13741495' },
        matchReasons: ['term'], flags: [], saved: false, tracked: false, excerpt: 'A short cited excerpt.',
        reader: { path: '', contentState: 'excerpt' },
      }],
      coverage: [{ source: 'hansard', state: 'partial' }],
      hiddenExclusionCount: 0, checkedAt: null,
    });
    expect(parsed.success).toBe(true);
  });

  it('keeps the reader key in the URL', () => {
    expect(readerSearchParams('committee:meeting:14').get('reader')).toBe('committee:meeting:14');
    expect(readerRecordKey(readerSearchParams('committee:meeting:14'))).toBe('committee:meeting:14');
    expect(readerRecordKey(new URLSearchParams())).toBeNull();
    expect(readerRecordKey(new URLSearchParams('reader=' + 'x'.repeat(301)))).toBeNull();
  });
});

describe('feed coverage matrix contract', () => {
  const responseBody = (coverage: unknown[]) => ({
    records: [], coverage, hiddenExclusionCount: 0, checkedAt: null,
  });

  it('locks the closed matrix state and reason vocabularies', () => {
    expect(feedCoverageMatrixStates).toEqual(['checked', 'partial', 'failed', 'unavailable', 'not-checked',
      'not-configured', 'not-connected', 'not-retained', 'unknown']);
    expect(feedCoverageReasonCodes).toEqual(['configured-checked', 'partial-source-window', 'failed-attempt',
      'metadata-only-gaps', 'missing-language-terms', 'no-observation', 'producer-language-not-reported',
      'staged-not-connected', 'preview-disabled', 'no-retained-inventory', 'storage-unavailable', 'truncated-read',
      'unknown']);
  });

  it('accepts legacy aggregate-only coverage and additive closed language cells', () => {
    const legacy = feedResponseSchema.safeParse(responseBody([{ source: 'bill', state: 'covered' }]));
    expect(legacy.success).toBe(true);
    if (legacy.success) expect(legacy.data.coverage[0]?.languages).toBeUndefined();

    const cell = { state: 'checked', reason: 'configured-checked', coverageThrough: '2026-12-17',
      runComplete: true, knownGapCount: 0 };
    const parsed = feedResponseSchema.safeParse(responseBody([{ source: 'bill', state: 'covered', note: 'Legacy note.',
      languages: { en: cell, fr: { state: 'not-configured', reason: 'missing-language-terms' } } }]));
    expect(parsed.success).toBe(true);
    if (parsed.success) {
      expect(parsed.data.coverage[0]?.languages?.en).toEqual(cell);
      expect(parsed.data.coverage[0]?.languages?.fr).toEqual({ state: 'not-configured', reason: 'missing-language-terms' });
    }

    // Only one language cell is valid at the wire level; the missing side normalizes to unknown.
    const oneSide = feedResponseSchema.safeParse(responseBody([{ source: 'bill', state: 'partial',
      languages: { en: { state: 'partial', reason: 'metadata-only-gaps', coverageThrough: null } } }]));
    expect(oneSide.success).toBe(true);
  });

  it('rejects unknown states, unknown reasons, extra cell fields and malformed optional fields', () => {
    const invalidCells = [
      { state: 'definitely-covered' },
      { state: 'checked', reason: 'raw-sql-failure' },
      { state: 'checked', extra: true },
      { state: 'partial', coverageThrough: '2026-02-30' },
      { state: 'partial', coverageThrough: 'yesterday' },
      { state: 'partial', runComplete: 'yes' },
      { state: 'partial', knownGapCount: -1 },
      { state: 'partial', knownGapCount: 1.5 },
    ];
    for (const cell of invalidCells) {
      expect(feedResponseSchema.safeParse(responseBody([{ source: 'bill', state: 'partial',
        languages: { en: cell } }])).success, JSON.stringify(cell)).toBe(false);
    }
    expect(feedResponseSchema.safeParse(responseBody([{ source: 'bill', state: 'partial' }])).success).toBe(true);
  });

  it('normalizes missing cells to unknown without inferring from aggregate state', () => {
    expect(feedCoverageCell(undefined, 'en')).toEqual({ state: 'unknown', reason: 'producer-language-not-reported' });
    const legacyItem: FeedCoverage = { source: 'bill', state: 'covered' };
    expect(feedCoverageCell(legacyItem, 'fr'))
      .toEqual({ state: 'unknown', reason: 'producer-language-not-reported' });
    const configured: FeedCoverage = { source: 'bill', state: 'partial',
      languages: { en: { state: 'partial', reason: 'metadata-only-gaps', coverageThrough: '2026-11-27' } } };
    expect(feedCoverageCell(configured, 'en'))
      .toEqual({ state: 'partial', reason: 'metadata-only-gaps', coverageThrough: '2026-11-27' });
    expect(feedCoverageCell(configured, 'fr')).toEqual({ state: 'unknown', reason: 'producer-language-not-reported' });
    expect(feedCoverageMatrixCells([configured]).map(({ source, language, cell }) => ({ source, language, state: cell.state })))
      .toEqual([
        { source: 'bill', language: 'en', state: 'partial' },
        { source: 'bill', language: 'fr', state: 'unknown' },
      ]);
  });

  it('treats only a non-empty all-checked matrix as an all-clear', () => {
    const checked = { state: 'checked' as const, reason: 'configured-checked' as const };
    expect(feedCoverageMatrixAllClear([])).toBe(false);
    expect(feedCoverageMatrixAllClear([checked, checked])).toBe(true);
    expect(feedCoverageMatrixAllClear([{ cell: checked }, { cell: checked }])).toBe(true);
    for (const state of feedCoverageMatrixStates) {
      if (state === 'checked') continue;
      expect(feedCoverageMatrixAllClear([checked, { state }]), state).toBe(false);
      expect(feedCoverageMatrixAllClear([{ cell: checked }, { cell: { state } }]), state).toBe(false);
    }
    const legacyCoverage: FeedCoverage[] = [{ source: 'bill', state: 'covered' }];
    expect(feedCoverageMatrixAllClear(feedCoverageMatrixCells(legacyCoverage))).toBe(false);
    const halfConfigured: FeedCoverage[] = [{ source: 'bill', state: 'covered', languages: { en: checked } }];
    expect(feedCoverageMatrixAllClear(feedCoverageMatrixCells(halfConfigured))).toBe(false);
    const allChecked: FeedCoverage[] = [{ source: 'bill', state: 'covered',
      languages: { en: checked, fr: checked } }];
    expect(feedCoverageMatrixAllClear(feedCoverageMatrixCells(allChecked))).toBe(true);
  });
});
