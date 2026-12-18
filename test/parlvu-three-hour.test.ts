import { readFileSync } from 'node:fs';
import { describe, expect, it, vi } from 'vitest';
import {
  activeSegmentIndex, formatClock, formatVttTimestamp, normalizeCaptionSegments, type ParlvuCaptionSegment,
} from '../src/parlvu/captions';
import {
  canSaveMark, markSaveFields, markShortcut, nudgeEdge, toggleMark, type MarkDraft,
} from '../services/home/app/parlvu-marks';

// The transcript panel is a .tsx module and the tooling tsconfig cannot
// typecheck JSX from a .ts test, so import it at runtime through Vite without a
// static specifier, the same pattern as test/parlvu-transcript-announcements.test.ts.
interface TranscriptModule {
  TRANSCRIPT_WINDOW_LINES: number;
  boundedSegments: (
    segments: readonly ParlvuCaptionSegment[],
    limit?: number,
    shown?: number,
    activeIndex?: number,
  ) => { segments: ParlvuCaptionSegment[]; start: number; hasEarlier: boolean };
}

const transcript = await vi.importActual('../services/home/app/parlvu-transcript.tsx') as TranscriptModule;

// docs/parlvu/04 section 11.4: 3 hours at a 5 s segment cadence.
const CADENCE_MS = 5_000;
const SITTING_SECONDS = 10_800;
const SEGMENT_COUNT = SITTING_SECONDS / 5;
const MARK_INIT = { clockSource: 'asr' as const, asrOffsetMs: 0, operationId: 'op-qa' };
const SAVE_TARGET = { sessionId: '46229:2026-12-07', playerUrl: 'https://parlavu.parl.gc.ca/en/player?stream=floor' };

/** 2,160 plain ParlvuCaptionSegment-shaped rows; the text grows with the index. */
function sitting(): ParlvuCaptionSegment[] {
  return Array.from({ length: SEGMENT_COUNT }, (_, index) => ({
    startMs: index * CADENCE_MS,
    endMs: (index + 1) * CADENCE_MS,
    text: `Segment ${index}: ${'word '.repeat((index % 40) + 1).trim()}`,
  }));
}

const full = sitting();

describe('3-hour bounded transcript window', () => {
  it('keeps 500 lines by default and pages history in steps of 500', () => {
    expect(transcript.TRANSCRIPT_WINDOW_LINES).toBe(500);
    // Memory is asserted through returned lengths, never heap numbers: a heap
    // measurement depends on GC timing and is flaky in CI. The retained-array
    // bound is the property the panel actually depends on.
    expect(transcript.boundedSegments(full).segments.length).toBe(500);
    expect(transcript.boundedSegments(full).hasEarlier).toBe(true);
    expect(transcript.boundedSegments(full.slice(0, 500))).toMatchObject({ hasEarlier: false });
    expect(transcript.boundedSegments(full.slice(0, 500)).segments.length).toBe(500);
    expect(transcript.boundedSegments(full.slice(0, 501))).toMatchObject({ start: 1, hasEarlier: true });
    expect(transcript.boundedSegments(full.slice(0, 501)).segments.length).toBe(500);

    for (const [shown, expected] of [[1_000, 1_000], [1_500, 1_500], [2_000, 2_000]] as const) {
      const window = transcript.boundedSegments(full, 500, shown);
      expect(window.segments.length).toBe(expected);
      expect(window.hasEarlier).toBe(true);
    }
    const whole = transcript.boundedSegments(full, 500, 2_500);
    expect(whole.segments.length).toBe(SEGMENT_COUNT);
    expect(whole.hasEarlier).toBe(false);
  });

  it('never drops the active line from the window', () => {
    for (const active of [0, 1, 250, 499, 500, 1_000, 1_500, SEGMENT_COUNT - 2, SEGMENT_COUNT - 1]) {
      const window = transcript.boundedSegments(full, 500, 500, active);
      expect(window.start).toBeLessThanOrEqual(active);
      expect(window.start + window.segments.length).toBeGreaterThan(active);
      expect(window.segments[active - window.start]).toBe(full[active]);
      expect(window.segments.length).toBeLessThanOrEqual(500);
    }
    // Walk the whole sitting: the playback position always maps onto a visible line.
    for (let positionMs = 0; positionMs < SITTING_SECONDS * 1_000; positionMs += CADENCE_MS) {
      const active = activeSegmentIndex(full, positionMs);
      const window = transcript.boundedSegments(full, 500, 500, active);
      expect(window.start).toBeLessThanOrEqual(active);
      expect(window.start + window.segments.length).toBeGreaterThan(active);
    }
  });

  it('never retains more than the requested window as the sitting grows', () => {
    for (const length of [0, 1, 100, 500, 501, 1_000, 1_500, SEGMENT_COUNT]) {
      const segments = full.slice(0, length);
      expect(transcript.boundedSegments(segments).segments.length).toBeLessThanOrEqual(500);
      expect(transcript.boundedSegments(segments, 500, 1_500).segments.length)
        .toBeLessThanOrEqual(Math.min(1_500, length));
      // Expanded windows never return more than asked for, even at the end.
      expect(transcript.boundedSegments(segments, 500, 1_500).segments.length)
        .toBeLessThanOrEqual(1_500);
    }
  });

  it('formats and normalises the whole sitting within a generous budget', () => {
    const started = performance.now();
    const normalized = normalizeCaptionSegments(full);
    const clocks = normalized.map((segment) => formatClock(segment.startMs));
    const timestamps = normalized.map((segment) => formatVttTimestamp(segment.endMs));
    for (let positionMs = 0; positionMs < SITTING_SECONDS * 1_000; positionMs += CADENCE_MS) {
      const active = activeSegmentIndex(normalized, positionMs);
      transcript.boundedSegments(normalized, 500, 500, active);
    }
    const elapsed = performance.now() - started;
    // 10 s is far above the milliseconds this takes; it exists to catch an
    // accidental quadratic or per-segment Intl construction, not to benchmark.
    expect(elapsed).toBeLessThan(10_000);
    expect(normalized.length).toBe(SEGMENT_COUNT);
    expect(clocks.at(-1)).toBe('2:59:55');
    expect(timestamps.at(-1)).toBe('03:00:00.000');
  });
});

describe('3-hour sitting with ASR down', () => {
  it('still marks, nudges both edges and saves with no transcript at all', () => {
    const empty: ParlvuCaptionSegment[] = [];
    expect(transcript.boundedSegments(empty)).toEqual({ segments: [], start: 0, hasEarlier: false });
    for (let second = 0; second < SITTING_SECONDS; second += 300) {
      const started = toggleMark(null, second * 1_000, MARK_INIT);
      const ended = toggleMark(started, (second + 5) * 1_000, MARK_INIT);
      const nudged = nudgeEdge(nudgeEdge(ended, 'in', -1_000), 'out', 1_000);
      expect(canSaveMark(nudged)).toBe(true);
      expect(markSaveFields(nudged, SAVE_TARGET)).not.toBeNull();
      expect(transcript.boundedSegments(empty).segments.length).toBe(0);
    }
  });
});

describe('keyboard-only path', () => {
  it('marks, nudges both edges, notes and reaches a saveable draft', () => {
    let draft: MarkDraft | null = toggleMark(null, 3_600_000, MARK_INIT);
    draft = toggleMark(draft, 3_606_000, MARK_INIT);
    draft = nudgeEdge(draft, 'in', -1_000);
    draft = nudgeEdge(draft, 'out', 5_000);
    draft = { ...draft, note: 'Point of order' };
    expect(draft).toMatchObject({ inMs: 3_599_000, outMs: 3_611_000 });
    expect(canSaveMark(draft)).toBe(true);
    expect(markSaveFields(draft, SAVE_TARGET)).toMatchObject({ note: 'Point of order', inMs: '3599000', outMs: '3611000' });
  });

  it('fires M and Escape outside inputs and stays silent inside them', () => {
    expect(markShortcut('m', { tagName: 'BODY' })).toBe('toggle');
    expect(markShortcut('M', { tagName: 'BUTTON' })).toBe('toggle');
    expect(markShortcut('Escape', { tagName: 'DIV' })).toBe('cancel');
    for (const tagName of ['INPUT', 'TEXTAREA', 'SELECT']) {
      expect(markShortcut('m', { tagName })).toBeNull();
      expect(markShortcut('Escape', { tagName })).toBeNull();
    }
    expect(markShortcut('m', { tagName: 'DIV', isContentEditable: true })).toBeNull();
    expect(markShortcut('Escape', { tagName: 'DIV', isContentEditable: true })).toBeNull();
    expect(markShortcut('m', { tagName: 'BODY' }, { metaKey: true })).toBeNull();
    expect(markShortcut('m', { tagName: 'BODY' }, { ctrlKey: true })).toBeNull();
  });
});

describe('accessibility source sweep', () => {
  const source = (name: string) => readFileSync(new URL(`../services/home/app/${name}`, import.meta.url), 'utf8');
  const tsx = source('parlvu-transcript.tsx');
  const css = source('parlvu.css');

  it('keeps the log region, live setting and labelled controls', () => {
    expect(tsx).toContain('role="log"');
    expect(tsx).toContain('aria-live={announcementLive(announce)}');
    expect(tsx).toContain('aria-label={t.heading}');
    expect(tsx).toContain('aria-pressed={announce}');
    expect(tsx).toContain('aria-current={position === active');
    expect(tsx).toContain('tabIndex={0}');
    expect(tsx).toContain('type="button" className="parlvu-earlier-button"');
    expect(tsx).toContain('t.showEarlier}');
    expect(tsx).toContain('t.showEarlierLoading');
  });

  it('gives the history control a touch target and never a colour-only status', () => {
    expect(css).toMatch(/\.parlvu-earlier-button \{[^}]*min-height: 2\.75rem/u);
    // Status text, not just colour: the label itself changes with the state.
    expect(tsx).toContain("follow === 'following' ? t.follow : t.paused");
    expect(tsx).toContain('announce ? t.announceOn : t.announceOff');
    expect(tsx).toContain("data-paused={follow === 'paused' || undefined}");
    // A 320 px reflow still has a breakpoint; the visual result needs a browser.
    expect(css).toContain('@media (max-width: 40rem)');
  });
});
