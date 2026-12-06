import { describe, expect, it } from 'vitest';
import { buildFeedWeekChange, feedDeadlineMeta, feedRecordSchema, isoDateOnly,
  normalizeFeedRecordDates, type FeedCoverage, type FeedRecord } from '../src/web/policy-file-feed';

function record(recordKey: string, meta: FeedRecord['meta'], extra: Partial<FeedRecord> = {}): FeedRecord {
  return { recordKey, source: 'committee', kind: 'meeting', title: recordKey, meta,
    matchReasons: ['term'], hiddenExclusionCount: 0, flags: [], saved: false, tracked: false,
    reader: { path: '', contentState: 'metadata-only' }, ...extra };
}

const allCovered: FeedCoverage[] = [
  { source: 'committee', state: 'covered' }, { source: 'hansard', state: 'covered' },
  { source: 'gazette', state: 'partial' },
];

describe('Phase-5 ISO date emission boundary', () => {
  it('reduces the four emitted date shapes to ISO dates', () => {
    expect(isoDateOnly('2026-11-16')).toBe('2026-11-16');
    expect(isoDateOnly('2026-11-16T12:30:00.000Z')).toBe('2026-11-16');
    expect(isoDateOnly('2026-11-16T12:30:00')).toBe('2026-11-16');
    expect(isoDateOnly('2026-11-16T01:30:00+02:00')).toBe('2026-11-15');
    expect(isoDateOnly('Tuesday, December 8, 2026')).toBe('2026-12-08');
    expect(isoDateOnly('vendredi 8 janvier 2027')).toBe('2027-01-08');
    expect(isoDateOnly('8 janvier 2027')).toBe('2027-01-08');
  });

  it('never guesses unrecognized or impossible dates', () => {
    expect(isoDateOnly('2026-02-30')).toBeUndefined();
    expect(isoDateOnly('sometime last week')).toBeUndefined();
    expect(isoDateOnly(undefined)).toBeUndefined();
    expect(isoDateOnly('')).toBeUndefined();
  });

  it('fills dateISO at normalization and leaves undated rows undated', () => {
    const dated = normalizeFeedRecordDates(record('a', { type: 'Hansard speech', date: '174 sitting dated 2026-11-27 in title' }));
    // Title-embedded dates are extracted by producers, not by this boundary:
    // a bare embedded string is not one of the four shapes at the front.
    expect(dated.meta.dateISO).toBeUndefined();
    const iso = normalizeFeedRecordDates(record('b', { type: 'Hansard speech', date: '2026-11-27' }));
    expect(iso.meta.dateISO).toBe('2026-11-27');
    const undated = normalizeFeedRecordDates(record('c', { type: 'Gazette watch term' }));
    expect(undated.meta.dateISO).toBeUndefined();
  });
});

describe('Phase-5 deadline-or-not-stated contract', () => {
  it('states a source deadline with its ISO date (committee call prose)', () => {
    const meta = feedDeadlineMeta({ text: 'before 11:59 p.m. (EST) on Tuesday, December 8, 2026',
      at: '2026-12-09T04:59:00Z', examined: true });
    expect(meta).toEqual({ deadline: 'before 11:59 p.m. (EST) on Tuesday, December 8, 2026',
      deadlineAt: '2026-12-09T04:59:00Z', deadlineState: 'stated', deadlineDateISO: '2026-12-08' });
  });

  it('states a Gazette consultation date as-is', () => {
    expect(feedDeadlineMeta({ text: '2026-12-05', examined: true }))
      .toEqual({ deadline: '2026-12-05', deadlineAt: undefined, deadlineState: 'stated', deadlineDateISO: '2026-12-05' });
  });

  it('marks not-stated only when the source field was examined', () => {
    expect(feedDeadlineMeta({ examined: true })).toEqual({ deadlineState: 'not-stated' });
    expect(feedDeadlineMeta({ text: null, examined: true })).toEqual({ deadlineState: 'not-stated' });
  });

  it('keeps deadlineState absent when the source was unavailable (never not-stated)', () => {
    expect(feedDeadlineMeta({ examined: false })).toEqual({});
    expect(feedDeadlineMeta({ text: null, examined: false })).toEqual({});
  });

  it('normalizes stated rows and never invents a state on other kinds', () => {
    const call = normalizeFeedRecordDates({ ...record('call', { type: 'Call for briefs',
      deadline: '2026-12-05', officialUrl: 'https://example.test/call' }), kind: 'call' });
    expect(call.meta.deadlineState).toBe('stated');
    expect(call.meta.deadlineDateISO).toBe('2026-12-05');
    const speech = normalizeFeedRecordDates(record('speech', { type: 'Hansard speech', date: '2026-11-16' }));
    expect(speech.meta.deadlineState).toBeUndefined();
    const supplement = normalizeFeedRecordDates(record('supp', { type: 'Canada Gazette', date: '2026-11-18' },
      { source: 'gazette', kind: 'instrument' }));
    expect(supplement.meta.deadlineState).toBeUndefined();
    expect(supplement.meta.dateISO).toBe('2026-11-18');
  });

  it('rejects inconsistent deadline states in the record schema', () => {
    const base = { recordKey: 'x', source: 'committee', kind: 'call', title: 'Call',
      matchReasons: ['term'], flags: [], saved: false, tracked: false,
      reader: { path: '', contentState: 'metadata-only' } };
    expect(feedRecordSchema.safeParse({ ...base, meta: { type: 'Call for briefs', deadlineState: 'stated' } }).success).toBe(false);
    expect(feedRecordSchema.safeParse({ ...base, meta: { type: 'Call for briefs',
      deadlineState: 'not-stated', deadline: '2026-12-05' } }).success).toBe(false);
    expect(feedRecordSchema.safeParse({ ...base, meta: { type: 'Call for briefs',
      deadlineState: 'stated', deadline: '2026-12-05', deadlineDateISO: '2026-12-05', dateISO: '2026-11-01' } }).success).toBe(true);
    expect(feedRecordSchema.safeParse({ ...base, meta: { type: 'Call for briefs',
      deadlineState: 'not-stated' } }).success).toBe(true);
    expect(feedRecordSchema.safeParse({ ...base, meta: { type: 'Meeting', dateISO: '2026-02-30' } }).success).toBe(false);
  });
});

describe('Phase-5 deterministic week-change', () => {
  const rows = [
    record('on-baseline', { type: 'Meeting', dateISO: '2026-12-01' }),
    record('after-baseline', { type: 'Meeting', dateISO: '2026-12-03' }),
    record('before-baseline', { type: 'Meeting', dateISO: '2026-11-20' }),
    record('undated', { type: 'Gazette watch term' }, { source: 'gazette', kind: 'Gazette watch term' }),
  ];

  it('counts only publication-date novelty strictly after the baseline', () => {
    const change = buildFeedWeekChange(rows, allCovered, { reviewedAt: '2026-12-01', now: '2026-12-06' });
    expect(change).toMatchObject({ contract: 'civicsignal.policy-file.week-change.v1',
      state: 'new', count: 1, usingBaseline: true, baseline: '2026-12-01', reviewedAt: '2026-12-01',
      since: '2026-12-01', until: '2026-12-06', undatedCount: 1, dismissedCount: 0 });
    expect(change.records).toEqual([expect.objectContaining({ recordKey: 'after-baseline', dateISO: '2026-12-03', unread: true })]);
  });

  it('defaults to a labelled inclusive last-7-days window ending at checkedAt', () => {
    const change = buildFeedWeekChange(rows, allCovered, { checkedAt: '2026-12-07T00:00:00.000Z' });
    // Both 2026-12-01 (inclusive window start) and 2026-12-03 are counted;
    // 2026-11-20 falls before the 7-day window.
    expect(change).toMatchObject({ state: 'new', count: 2, usingBaseline: false, baseline: null,
      since: '2026-12-01', until: '2026-12-07' });
    const inWindow = buildFeedWeekChange(
      [record('edge', { type: 'Meeting', dateISO: '2026-12-01' })], allCovered, { checkedAt: '2026-12-07T00:00:00.000Z' });
    expect(inWindow.count).toBe(1);
    expect(inWindow.since).toBe('2026-12-01');
    expect(inWindow.until).toBe('2026-12-07');
  });

  it('distinguishes a quiet week from partial coverage', () => {
    const quiet = buildFeedWeekChange([record('old', { type: 'Meeting', dateISO: '2026-11-01' })],
      allCovered, { reviewedAt: '2026-12-01', now: '2026-12-06' });
    expect(quiet).toMatchObject({ state: 'quiet', count: 0 });
    const partialCoverage: FeedCoverage[] = [
      { source: 'committee', state: 'partial' }, { source: 'hansard', state: 'not-covered' },
      { source: 'gazette', state: 'unavailable' },
    ];
    const partial = buildFeedWeekChange(rows, partialCoverage, { reviewedAt: '2026-12-01', now: '2026-12-06' });
    expect(partial.state).toBe('partial-coverage');
    expect(partial.count).toBe(1);
    expect(partial.unavailableSources).toEqual(['hansard', 'gazette']);
    expect(partial.coverage).toEqual(partialCoverage);
  });

  it('reports unavailable coverage instead of quiet when nothing was checked', () => {
    const unchecked: FeedCoverage[] = [{ source: 'committee', state: 'not-covered' },
      { source: 'hansard', state: 'unavailable' }];
    const change = buildFeedWeekChange([], unchecked, { reviewedAt: '2026-12-01', now: '2026-12-06' });
    expect(change).toMatchObject({ state: 'unavailable', count: 0 });
    expect(change.state).not.toBe('quiet');
  });

  it('excludes dismissed records from the count', () => {
    const change = buildFeedWeekChange(rows, allCovered,
      { reviewedAt: '2026-12-01', now: '2026-12-06', dismissedRecordKeys: ['after-baseline'] });
    expect(change).toMatchObject({ state: 'quiet', count: 0, dismissedCount: 1 });
    expect(change.records).toEqual([]);
  });

  it('uses meta.date when dateISO was not emitted, and hides on no criteria', () => {
    const change = buildFeedWeekChange([record('raw', { type: 'Meeting', date: '2026-12-03' })],
      allCovered, { reviewedAt: '2026-12-01', now: '2026-12-06' });
    expect(change.count).toBe(1);
    const noCriteria = buildFeedWeekChange(rows, allCovered, { hasCriteria: false, now: '2026-12-06' });
    expect(noCriteria).toMatchObject({ state: 'no-criteria', count: 0, records: [] });
  });
});
