import { describe, expect, it } from 'vitest';
import { coverageFor, defaultFeedCoverage, feedFilterParams, feedState, feedSourceKeys, readFeedFilters } from '../src/web/policy-file-feed';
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

  it('keeps the reader key in the URL', () => {
    expect(readerSearchParams('committee:meeting:14').get('reader')).toBe('committee:meeting:14');
    expect(readerRecordKey(readerSearchParams('committee:meeting:14'))).toBe('committee:meeting:14');
    expect(readerRecordKey(new URLSearchParams())).toBeNull();
    expect(readerRecordKey(new URLSearchParams('reader=' + 'x'.repeat(301)))).toBeNull();
  });
});
