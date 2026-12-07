import { readFileSync } from 'node:fs';
import { describe, expect, it } from 'vitest';
import { copy, deadlineLineFor, readerDeadlineFor, weekChangeCopyFor, weekChangeStatusSegment } from '../services/home/app/policy-file-feed-copy';
import type { FeedRecord, FeedWeekChange } from '../src/web/policy-file-feed';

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
    expect(view?.text).toContain('No new records since');
    expect(view?.showReviewed).toBe(true);
  });

  it('labels the no-baseline last-7-days window for new and quiet', () => {
    const base = { usingBaseline: false, baseline: null, reviewedAt: null, since: '2026-12-01', until: '2026-12-07' };
    expect(weekChangeCopyFor(weekChange({ ...base, state: 'new', count: 2 }), 'en')?.text).toContain('2 new in the last 7 days (');
    expect(weekChangeCopyFor(weekChange({ ...base, state: 'quiet', count: 0 }), 'en')?.text).toContain('No new records in the last 7 days');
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
});
