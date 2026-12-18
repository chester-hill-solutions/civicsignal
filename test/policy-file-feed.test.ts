import { describe, expect, it } from 'vitest';
import { coverageFor, defaultFeedCoverage, feedFilterParams, feedObservationSchema, feedResponseSchema, feedState, feedSourceKeys, readFeedFilters,
  upcomingRecordKeys, relevanceFor, containsTermStem, type FeedRecord } from '../src/web/policy-file-feed';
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
