import { describe, expect, it } from 'vitest';
import {
  ASR_OFFSET_MS,
  EXCERPT_MAX_CHARS,
  EXCERPT_MAX_SEGMENTS,
  EXCERPT_SEGMENT_MAX_CHARS,
  MIN_MARK_MS,
  NOTE_MAX,
  canNudge,
  canSaveMark,
  clearMarkDraft,
  clipClockSource,
  excerptTrack,
  formatStreamClock,
  isEditableTarget,
  markCopy,
  markSaveFields,
  markSessionKey,
  markShortcut,
  markStorageKey,
  mediaStartMs,
  nudgeEdge,
  parseMarkDraft,
  readMarkDraft,
  reduceMarkSave,
  resolveClockAnchor,
  saveEventFor,
  selectMarkExcerpts,
  serializeMarkDraft,
  streamNowMs,
  toggleMark,
  torontoDateKey,
  writeMarkDraft,
  type MarkDraft,
  type MarkSaveState,
  type StorageLike,
} from '../services/home/app/parlvu-marks';

const INIT = { clockSource: 'asr' as const, asrOffsetMs: ASR_OFFSET_MS, operationId: 'op-1' };

function draft(patch: Partial<MarkDraft> = {}): MarkDraft {
  return { inMs: 10_000, outMs: 20_000, note: '', clockSource: 'asr', asrOffsetMs: 0, operationId: 'op-1', ...patch };
}

interface MemoryStorage extends StorageLike {
  map: Map<string, string>;
}

function memoryStorage(initial: Record<string, string> = {}): MemoryStorage {
  const map = new Map(Object.entries(initial));
  return {
    map,
    getItem: (key) => map.get(key) ?? null,
    setItem: (key, value) => { map.set(key, value); },
    removeItem: (key) => { map.delete(key); },
  };
}

function keyPaths(value: unknown, prefix = ''): string[] {
  if (typeof value !== 'object' || value === null) return [prefix];
  return Object.entries(value)
    .flatMap(([key, child]) => keyPaths(child, prefix === '' ? key : `${prefix}.${key}`))
    .sort();
}

describe('mark transitions', () => {
  it('sets the start, then the end, keeping the operation id', () => {
    const started = toggleMark(null, 12_000, INIT);
    expect(started).toMatchObject({
      inMs: 12_000, outMs: null, clockSource: 'asr', asrOffsetMs: 0, operationId: 'op-1',
    });
    const ended = toggleMark(started, 18_000, { ...INIT, operationId: 'other' });
    expect(ended.inMs).toBe(12_000);
    expect(ended.outMs).toBe(18_000);
    expect(ended.operationId).toBe('op-1');
  });

  it('never ends a mark at or before its start', () => {
    const started = toggleMark(null, 12_000, INIT);
    expect(toggleMark(started, 11_000, INIT).outMs).toBe(12_000 + MIN_MARK_MS);
    expect(toggleMark(started, 12_000, INIT).outMs).toBe(12_000 + MIN_MARK_MS);
  });

  it('is a no-op once the mark is complete', () => {
    const complete = draft();
    expect(toggleMark(complete, 30_000, INIT)).toBe(complete);
  });

  it('keeps the note and operation id when a stored draft restarts without a start', () => {
    const started = toggleMark(draft({ inMs: null, note: 'kept' }), 5_000, INIT);
    expect(started).toMatchObject({ inMs: 5_000, outMs: null, note: 'kept', operationId: 'op-1' });
  });
});

describe('edge nudges', () => {
  it('moves each edge by 1 s and 5 s', () => {
    expect(nudgeEdge(draft(), 'in', 1_000).inMs).toBe(11_000);
    expect(nudgeEdge(draft(), 'in', -5_000).inMs).toBe(5_000);
    expect(nudgeEdge(draft(), 'out', 1_000).outMs).toBe(21_000);
    expect(nudgeEdge(draft(), 'out', 5_000).outMs).toBe(25_000);
  });

  it('clamps the start at zero', () => {
    expect(nudgeEdge(draft({ inMs: 3_000 }), 'in', -5_000).inMs).toBe(0);
  });

  it('clamps the start below the end', () => {
    expect(nudgeEdge(draft({ inMs: 19_500 }), 'in', 5_000).inMs).toBe(19_000);
  });

  it('clamps the end above the start', () => {
    expect(nudgeEdge(draft({ inMs: 10_000, outMs: 11_000 }), 'out', -5_000).outMs).toBe(11_000);
    expect(nudgeEdge(draft({ inMs: 10_000, outMs: 9_500 }), 'out', 1_000).outMs).toBe(11_000);
  });

  it('keeps out after in for every nudge', () => {
    for (const edge of ['in', 'out'] as const) {
      for (const delta of [-5_000, -1_000, 1_000, 5_000]) {
        const next = nudgeEdge(draft({ inMs: 1_000, outMs: 2_000 }), edge, delta);
        expect(next.outMs ?? -1).toBeGreaterThan(next.inMs ?? -1);
      }
    }
  });

  it('reports when a nudge cannot move an edge', () => {
    expect(canNudge(draft({ inMs: 0 }), 'in', -1_000)).toBe(false);
    expect(canNudge(draft({ inMs: 19_000, outMs: 20_000 }), 'in', 5_000)).toBe(false);
    expect(canNudge(draft({ inMs: 19_000, outMs: 20_000 }), 'in', -1_000)).toBe(true);
    expect(canNudge(draft({ inMs: 10_000, outMs: 11_000 }), 'out', -1_000)).toBe(false);
    expect(canNudge(draft({ inMs: 10_000, outMs: 11_000 }), 'out', 1_000)).toBe(true);
    expect(canNudge(draft({ outMs: null }), 'out', 1_000)).toBe(false);
  });
});

describe('canSaveMark', () => {
  it('requires both edges and out after in', () => {
    expect(canSaveMark(null)).toBe(false);
    expect(canSaveMark(draft({ inMs: null }))).toBe(false);
    expect(canSaveMark(draft({ outMs: null }))).toBe(false);
    expect(canSaveMark(draft({ inMs: 2_000, outMs: 1_000 }))).toBe(false);
    expect(canSaveMark(draft({ inMs: 1_000, outMs: 1_000 }))).toBe(false);
    expect(canSaveMark(draft({ inMs: 1_000, outMs: 2_000 }))).toBe(true);
  });
});

describe('draft persistence', () => {
  it('round-trips through serialize and parse', () => {
    const value = draft({ note: 'A moment', clockSource: 'page', asrOffsetMs: 250 });
    expect(parseMarkDraft(serializeMarkDraft(value))).toEqual(value);
  });

  it('uses the locked key format', () => {
    expect(markStorageKey('ws-1', '46229:2026-12-07'))
      .toBe('civicsignal.parlvu.mark.ws-1.46229:2026-12-07');
  });

  it('keys by session id, or by Toronto day before discovery', () => {
    expect(markSessionKey('46229:2026-12-07', Date.UTC(2026, 11, 7, 12))).toBe('46229:2026-12-07');
    // 2026-12-08T03:30Z is 22:30 on Dec 7 in Toronto.
    expect(markSessionKey(null, Date.UTC(2026, 11, 8, 3, 30))).toBe('today-2026-12-07');
    expect(torontoDateKey(Date.UTC(2026, 11, 8, 3, 30))).toBe('2026-12-07');
  });

  it('ignores malformed JSON and unknown, missing or invalid fields', () => {
    expect(parseMarkDraft(null)).toBeNull();
    expect(parseMarkDraft('not json')).toBeNull();
    expect(parseMarkDraft('null')).toBeNull();
    expect(parseMarkDraft('[]')).toBeNull();
    const base: Record<string, unknown> = JSON.parse(serializeMarkDraft(draft()));
    expect(parseMarkDraft(JSON.stringify({ ...base, extra: 1 }))).toBeNull();
    const missing = { ...base };
    delete missing.note;
    expect(parseMarkDraft(JSON.stringify(missing))).toBeNull();
    expect(parseMarkDraft(JSON.stringify({ ...base, clockSource: 'guess' }))).toBeNull();
    expect(parseMarkDraft(JSON.stringify({ ...base, inMs: -1 }))).toBeNull();
    expect(parseMarkDraft(JSON.stringify({ ...base, note: 'x'.repeat(NOTE_MAX + 1) }))).toBeNull();
  });

  it('reads, writes and clears a stored draft', () => {
    const storage = memoryStorage();
    const key = markStorageKey('ws', 'session');
    expect(readMarkDraft(storage, key)).toBeNull();
    expect(writeMarkDraft(storage, key, draft())).toBe(true);
    expect(readMarkDraft(storage, key)).toEqual(draft());
    expect(clearMarkDraft(storage, key)).toBe(true);
    expect(readMarkDraft(storage, key)).toBeNull();
  });

  it('replaces a malformed stored value instead of throwing', () => {
    const key = markStorageKey('ws', 'session');
    const storage = memoryStorage({ [key]: '{broken' });
    expect(readMarkDraft(storage, key)).toBeNull();
    expect(storage.map.has(key)).toBe(false);
    writeMarkDraft(storage, key, draft());
    expect(readMarkDraft(storage, key)).toEqual(draft());
  });

  it('ignores storage that throws', () => {
    const throwing: StorageLike = {
      getItem: () => { throw new Error('blocked'); },
      setItem: () => { throw new Error('blocked'); },
      removeItem: () => { throw new Error('blocked'); },
    };
    expect(readMarkDraft(throwing, 'k')).toBeNull();
    expect(writeMarkDraft(throwing, 'k', draft())).toBe(false);
    expect(clearMarkDraft(throwing, 'k')).toBe(false);
  });
});

describe('keyboard guard', () => {
  it('treats form fields and contenteditable as editable', () => {
    expect(isEditableTarget({ tagName: 'INPUT' })).toBe(true);
    expect(isEditableTarget({ tagName: 'textarea' })).toBe(true);
    expect(isEditableTarget({ tagName: 'select' })).toBe(true);
    expect(isEditableTarget({ tagName: 'div', isContentEditable: true })).toBe(true);
    expect(isEditableTarget({ tagName: 'BUTTON' })).toBe(false);
    expect(isEditableTarget({ tagName: 'body' })).toBe(false);
    expect(isEditableTarget(null)).toBe(false);
    expect(isEditableTarget(undefined)).toBe(false);
  });

  it('maps M and Escape only outside editors', () => {
    expect(markShortcut('m', { tagName: 'BODY' })).toBe('toggle');
    expect(markShortcut('M', { tagName: 'BUTTON' })).toBe('toggle');
    expect(markShortcut('m', { tagName: 'INPUT' })).toBeNull();
    expect(markShortcut('m', { tagName: 'div', isContentEditable: true })).toBeNull();
    expect(markShortcut('Escape', { tagName: 'BODY' })).toBe('cancel');
    expect(markShortcut('Escape', { tagName: 'TEXTAREA' })).toBeNull();
    expect(markShortcut('m', { tagName: 'BODY' }, { metaKey: true })).toBeNull();
    expect(markShortcut('x', { tagName: 'BODY' })).toBeNull();
  });
});

describe('stream clock', () => {
  const now = Date.UTC(2026, 11, 7, 16, 0, 0);

  it('anchors on the caption timeline when it exists', () => {
    const anchor = resolveClockAnchor({ timelineStartMs: now - 5_000, mediaStartAt: '2026-12-07T11:00:56', nowMs: now });
    expect(anchor.source).toBe('asr');
    expect(streamNowMs(anchor, now)).toBe(5_000);
    expect(streamNowMs(anchor, now + 2_000)).toBe(7_000);
  });

  it('anchors on the player media start time interpreted as Toronto time', () => {
    const mediaStart = mediaStartMs('2026-12-07T11:00:56');
    expect(mediaStart).not.toBeNull();
    if (mediaStart === null) return;
    const anchor = resolveClockAnchor({
      timelineStartMs: null, mediaStartAt: '2026-12-07T11:00:56', nowMs: mediaStart + 10_000,
    });
    expect(anchor.source).toBe('page');
    expect(streamNowMs(anchor, mediaStart)).toBe(0);
    expect(streamNowMs(anchor, mediaStart + 10_000)).toBe(10_000);
  });

  it('reads a naive media start with fractional seconds as Toronto time', () => {
    expect(mediaStartMs('2026-12-07T11:00:56.000')).toBe(mediaStartMs('2026-12-07T11:00:56'));
  });

  it('reads an ISO media start with an explicit offset as given', () => {
    const iso = '2026-12-07T16:00:56.000Z';
    const parsed = Date.parse(iso);
    const anchor = resolveClockAnchor({ timelineStartMs: null, mediaStartAt: iso, nowMs: parsed + 4_000 });
    expect(anchor.source).toBe('page');
    expect(streamNowMs(anchor, parsed + 4_000)).toBe(4_000);
  });

  it('falls back to the approximate wall clock', () => {
    const anchor = resolveClockAnchor({ timelineStartMs: null, mediaStartAt: null, nowMs: now });
    expect(anchor.source).toBe('wall');
    expect(streamNowMs(anchor, now)).toBe(0);
    expect(streamNowMs(anchor, now + 3_000)).toBe(3_000);
  });

  it('clamps a clock before the anchor to zero', () => {
    const timeline = resolveClockAnchor({ timelineStartMs: now + 10_000, mediaStartAt: null, nowMs: now });
    expect(streamNowMs(timeline, now)).toBe(0);
    const page = resolveClockAnchor({
      timelineStartMs: null, mediaStartAt: '2026-12-07T11:00:56', nowMs: Date.UTC(2026, 11, 7, 12),
    });
    expect(streamNowMs(page, Date.UTC(2026, 11, 7, 12))).toBe(0);
  });

  it('formats HH:MM:SS and never shows a negative clock', () => {
    expect(formatStreamClock(0)).toBe('00:00:00');
    expect(formatStreamClock(61_000)).toBe('00:01:01');
    expect(formatStreamClock(3_661_000)).toBe('01:01:01');
    expect(formatStreamClock(-5)).toBe('00:00:00');
  });
});

describe('mark copy', () => {
  it('has the same EN and FR keys', () => {
    expect(keyPaths(markCopy.fr)).toEqual(keyPaths(markCopy.en));
  });

  it('carries the locked incomplete-mark wording', () => {
    expect(markCopy.en.incomplete).toBe('Mark incomplete. Set a start and an end.');
    expect(markCopy.fr.incomplete).toBe('Marque incomplète. Indiquez un début et une fin.');
  });
});
describe('clip save form', () => {
  const target = { sessionId: '46229:2026-12-07', playerUrl: 'https://parlavu.parl.gc.ca/en/player?stream=floor' };

  it('maps every draft clock source to the clip clock source', () => {
    expect(clipClockSource('page')).toBe('stream');
    expect(clipClockSource('asr')).toBe('asr');
    expect(clipClockSource('wall')).toBe('wall');
    expect(clipClockSource('stream')).toBe('stream');
    expect(clipClockSource('guess')).toBeNull();
    expect(clipClockSource(null)).toBeNull();
  });

  it('serializes a saveable draft and reuses its operation id on retry', () => {
    const value = draft({ note: 'A moment', clockSource: 'page', asrOffsetMs: 250 });
    const fields = markSaveFields(value, target);
    expect(fields).toEqual({
      operationId: 'op-1',
      inMs: '10000',
      outMs: '20000',
      note: 'A moment',
      clockSource: 'stream',
      asrOffsetMs: '250',
      sessionId: '46229:2026-12-07',
      playerUrl: 'https://parlavu.parl.gc.ca/en/player?stream=floor',
    });
    expect(markSaveFields(value, target)?.operationId).toBe(markSaveFields(value, target)?.operationId);
    expect(markSaveFields({ ...value, operationId: 'op-2' }, target)?.operationId).toBe('op-2');
  });

  it('has no save fields for an incomplete mark', () => {
    expect(markSaveFields(null, target)).toBeNull();
    expect(markSaveFields(draft({ inMs: null }), target)).toBeNull();
    expect(markSaveFields(draft({ outMs: null }), target)).toBeNull();
    expect(markSaveFields(draft({ inMs: 2_000, outMs: 1_000 }), target)).toBeNull();
  });
});

describe('save state', () => {
  const idle: MarkSaveState = { status: 'idle' };

  it('moves through submitting to each settled state', () => {
    const submitting = reduceMarkSave(idle, { type: 'submit' });
    expect(submitting).toEqual({ status: 'submitting' });
    expect(reduceMarkSave(submitting, { type: 'saved', fileId: 'f', fileTitle: 'Housing', clipId: 'c' }))
      .toEqual({ status: 'saved', fileId: 'f', fileTitle: 'Housing', clipId: 'c' });
    expect(reduceMarkSave(submitting, { type: 'duplicate', fileId: 'f', fileTitle: 'Housing', clipId: 'c' }))
      .toEqual({ status: 'duplicate', fileId: 'f', fileTitle: 'Housing', clipId: 'c' });
    expect(reduceMarkSave(submitting, { type: 'failed' })).toEqual({ status: 'failed' });
    expect(reduceMarkSave(submitting, { type: 'uncertain' })).toEqual({ status: 'uncertain' });
    expect(reduceMarkSave(submitting, { type: 'permission' })).toEqual({ status: 'permission' });
  });

  it('retries from failed or uncertain, never from permission, and resets', () => {
    expect(reduceMarkSave({ status: 'failed' }, { type: 'submit' })).toEqual({ status: 'submitting' });
    expect(reduceMarkSave({ status: 'uncertain' }, { type: 'submit' })).toEqual({ status: 'submitting' });
    expect(reduceMarkSave({ status: 'permission' }, { type: 'submit' })).toEqual({ status: 'permission' });
    expect(reduceMarkSave({ status: 'saved', fileId: 'f', fileTitle: 't', clipId: 'c' }, { type: 'reset' }))
      .toEqual({ status: 'idle' });
  });

  it('maps action responses to reducer events', () => {
    expect(saveEventFor({ state: 'saved', fileId: 'f', fileTitle: 't', clipId: 'c' }))
      .toEqual({ type: 'saved', fileId: 'f', fileTitle: 't', clipId: 'c' });
    expect(saveEventFor({ state: 'duplicate', fileId: 'f', fileTitle: 't', clipId: 'c' }))
      .toEqual({ type: 'duplicate', fileId: 'f', fileTitle: 't', clipId: 'c' });
    expect(saveEventFor({ state: 'permission' })).toEqual({ type: 'permission' });
    expect(saveEventFor({ state: 'uncertain' })).toEqual({ type: 'uncertain' });
    expect(saveEventFor({ state: 'invalid' })).toEqual({ type: 'failed' });
    expect(saveEventFor({ state: 'failed' })).toEqual({ type: 'failed' });
  });
});

describe('excerpt selection', () => {
  const segment = (startMs: number, endMs: number, text = 'x'.repeat(10)) => ({ startMs, endMs, text });

  it('keeps only segments overlapping the mark, excluding touching edges', () => {
    const segments = [segment(0, 1_000), segment(1_000, 2_000), segment(2_500, 3_000), segment(5_000, 6_000)];
    expect(selectMarkExcerpts(segments, 1_000, 5_000).map(s => s.startMs)).toEqual([1_000, 2_500]);
    expect(selectMarkExcerpts(segments, 1_000, 5_000).map(s => s.endMs)).toEqual([2_000, 3_000]);
  });

  it('bounds the result to 20 segments and 8000 characters, 4000 per excerpt', () => {
    const many = Array.from({ length: 40 }, (_, index) => segment(index * 1_000, index * 1_000 + 900, 'y'.repeat(300)));
    const selected = selectMarkExcerpts(many, 0, 1_000_000);
    expect(selected.length).toBe(EXCERPT_MAX_SEGMENTS);
    expect(selected.reduce((sum, s) => sum + s.text.length, 0)).toBe(EXCERPT_MAX_SEGMENTS * 300);

    const wide = Array.from({ length: 40 }, (_, index) => segment(index * 1_000, index * 1_000 + 900, 'y'.repeat(700)));
    const capped = selectMarkExcerpts(wide, 0, 1_000_000);
    expect(capped.reduce((sum, s) => sum + s.text.length, 0)).toBe(EXCERPT_MAX_CHARS);
    expect(capped.length).toBeLessThanOrEqual(EXCERPT_MAX_SEGMENTS);
    for (const item of capped) expect(item.text.length).toBeLessThanOrEqual(EXCERPT_SEGMENT_MAX_CHARS);

    expect(selectMarkExcerpts([segment(0, 1_000, 'z'.repeat(10_000))], 0, 1_000)[0]?.text.length)
      .toBe(EXCERPT_SEGMENT_MAX_CHARS);
  });

  it('maps the caption track to the excerpt language and track', () => {
    expect(excerptTrack('en')).toEqual({ language: 'en', track: 'en' });
    expect(excerptTrack('fr')).toEqual({ language: 'fr', track: 'fr' });
    expect(excerptTrack('fl')).toEqual({ language: 'und', track: 'fl' });
  });
});
