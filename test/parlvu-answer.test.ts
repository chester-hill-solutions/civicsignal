import { describe, expect, it } from 'vitest';
import {
  behindSeconds, computeCoverage, deriveAnswerState, etagFor, ifNoneMatchMatches,
  newHighlightIds, parseSittingNumber, passageScore, rankHighlights, resolveSittingDate,
  seekUrl, transcriptAnchor, type SittingSession, type TranscriptSegment,
} from '../src/parlvu/answer';
import { clockFromMs, torontoWallToMs } from '../src/parlvu/time';
import { officialPlayerUrl } from '../src/parlvu/official-url';
import { followAfterScroll, shouldAutoScroll } from '../services/home/app/parlvu-answer';

// 2026-12-09 14:00 America/Toronto (EST, UTC-5).
const NOW = Date.parse('2026-12-09T19:00:00Z');
const PLAYER = 'https://parlvu.parl.gc.ca/Harmony/en/PowerBrowser/PowerBrowserV2?fk=13721525';

function session(overrides: Partial<SittingSession> = {}): SittingSession {
  return {
    id: '46300:2026-12-09',
    title: 'HoC Sitting No. 181',
    channelKind: 'chamber',
    status: 'live',
    live: true,
    stale: false,
    playerUrl: PLAYER,
    scheduledStartAt: '2026-12-09T14:00:00',
    actualStartAt: '2026-12-09T14:00:00',
    actualEndAt: null,
    mediaStartAt: '2026-12-09T14:00:00',
    lastSeenAt: NOW,
    clockAnchorMs: 0,
    clockAnchorWallMs: NOW - 20 * 60_000,
    hansard: null,
    ...overrides,
  };
}

function segment(startMs: number, endMs: number, text: string, overrides: Partial<TranscriptSegment> = {}): TranscriptSegment {
  return {
    sessionId: '46300:2026-12-09', track: 'fl', language: 'en', seq: 1,
    startMs, endMs, text, confidence: 'high', createdAt: NOW - 10_000,
    ...overrides,
  };
}

describe('sitting date resolution', () => {
  it('resolves today and yesterday in Toronto, and rejects nonsense', () => {
    expect(resolveSittingDate('today', NOW, '2026-12-09')).toEqual({ date: '2026-12-09', resolvedFrom: 'today' });
    expect(resolveSittingDate('yesterday', NOW, '2026-12-09')).toEqual({ date: '2026-12-08', resolvedFrom: 'yesterday' });
    expect(resolveSittingDate('2026-12-08', NOW, '2026-12-09')).toEqual({ date: '2026-12-08', resolvedFrom: 'date' });
    expect(resolveSittingDate('2026-02-30', NOW, '2026-12-09')).toBeNull();
    expect(resolveSittingDate('sitting-181', NOW, '2026-12-09')).toBeNull();
  });

  it('parses the sitting number only when the title states it', () => {
    expect(parseSittingNumber('HoC Sitting No. 181')).toBe(181);
    expect(parseSittingNumber('ETHI Meeting No. 64')).toBe(64);
    expect(parseSittingNumber('House of Commons')).toBeNull();
  });
});

describe('live edge and behindSeconds', () => {
  it('uses the explicit capture anchor when present', () => {
    const anchor = transcriptAnchor(session(), []);
    expect(anchor).toMatchObject({ ms: 0, source: 'anchor' });
    expect(behindSeconds(anchor, 20 * 60_000, NOW + 34_000)).toBe(34);
  });

  it('falls back to the first segment for a replay or a live capture without an anchor', () => {
    const first = segment(600_000, 606_000, 'First passage', { createdAt: NOW - 60_000 });
    const anchor = transcriptAnchor(session({ clockAnchorMs: null, clockAnchorWallMs: null }), [first]);
    expect(anchor).toMatchObject({ ms: 600_000, wallMs: NOW - 60_000, source: 'segment' });
    expect(behindSeconds(anchor, 606_000, NOW)).toBe(54);
  });

  it('never reports negative lag', () => {
    expect(behindSeconds({ ms: 0, wallMs: NOW, source: 'anchor' }, 30_000, NOW)).toBe(0);
    expect(behindSeconds(null, 30_000, NOW)).toBeNull();
  });
});

describe('coverage honesty', () => {
  it('states a partial transcript and never rounds it up to complete', () => {
    const ended = session({ status: 'adjourned', actualEndAt: '2026-12-09T15:00:00' });
    const segments = [segment(0, 30 * 60_000, 'Thirty minutes of speech')];
    const coverage = computeCoverage({ session: ended, segments, state: 'ended-awaiting-hansard', liveEdgeMs: 30 * 60_000, expectedLiveMs: 60 * 60_000 });
    expect(coverage.transcribedSeconds).toBe(1800);
    expect(coverage.audioSeconds).toBe(3600);
    expect(coverage.percent).toBeCloseTo(0.5, 5);
    expect(coverage.partial).toBe(true);
    expect(coverage.complete).toBe(false);
  });

  it('is complete only after the sitting ended with essentially whole coverage', () => {
    const ended = session({ status: 'adjourned', actualEndAt: '2026-12-09T15:00:00' });
    const segments = [segment(0, 60 * 60_000 - 5_000, 'The whole sitting')];
    const coverage = computeCoverage({ session: ended, segments, state: 'ended-awaiting-hansard', liveEdgeMs: 60 * 60_000 - 5_000, expectedLiveMs: 60 * 60_000 });
    expect(coverage.complete).toBe(true);
    expect(coverage.partial).toBe(false);
  });

  it('derives percent and completion from the published edge, never the capture total', () => {
    // The 2026-12-13 UAT sitting: the capture run transcribed 5:24:08 of audio
    // but published only through 3:04:48, so the answer must say partial.
    const ended = session({ status: 'adjourned', actualEndAt: '2026-12-09T17:05:46' });
    const segments = [segment(0, 11_088_210, 'The published transcript')];
    const coverage = computeCoverage({
      session: ended, segments, state: 'ended-awaiting-hansard',
      liveEdgeMs: 11_088_210, expectedLiveMs: 11_146_000,
      transcribedMs: 11_088_210, audioMs: 11_146_000, audioEndKnown: true,
    });
    expect(coverage.transcribedMs).toBe(11_088_210);
    expect(coverage.audioMs).toBe(11_146_000);
    expect(coverage.percent).toBeCloseTo(11_088_210 / 11_146_000, 8);
    expect(coverage.complete).toBe(false);
    expect(coverage.partial).toBe(true);
    expect(coverage.transcribedToMs).toBe(11_088_210);
  });

  it('is complete when the published edge reaches the sitting audio', () => {
    const ended = session({ status: 'adjourned', actualEndAt: '2026-12-09T15:00:00' });
    const segments = [segment(0, 3_600_000, 'The whole sitting')];
    const coverage = computeCoverage({
      session: ended, segments, state: 'ended-awaiting-hansard',
      liveEdgeMs: 3_600_000, expectedLiveMs: 3_600_000,
      transcribedMs: 3_600_000, audioMs: 3_600_000, audioEndKnown: true,
    });
    expect(coverage.transcribedMs).toBe(3_600_000);
    expect(coverage.audioMs).toBe(3_600_000);
    expect(coverage.percent).toBe(1);
    expect(coverage.complete).toBe(true);
    expect(coverage.partial).toBe(false);
  });

  it('shows a live answer as partial while audio keeps growing', () => {
    const live = session();
    const segments = [segment(0, 20 * 60_000, 'Twenty minutes so far')];
    const coverage = computeCoverage({ session: live, segments, state: 'live', liveEdgeMs: 20 * 60_000, expectedLiveMs: 25 * 60_000 });
    expect(coverage.audioSeconds).toBe(1500);
    expect(coverage.transcribedSeconds).toBe(1200);
    expect(coverage.complete).toBe(false);
    expect(coverage.partial).toBe(true);
  });
});

describe('answer state transitions', () => {
  it('goes live -> captions-stalled -> ended -> Hansard without a stale live badge', () => {
    const live = segment(0, 300_000, 'A substantive passage about the economy and jobs.');
    expect(deriveAnswerState({ sessions: [session()], hansard: null, segments: [live], now: NOW }).state).toBe('live');

    const stale = segment(0, 300_000, 'A substantive passage about the economy and jobs.', { createdAt: NOW - 200_000 });
    const stalled = deriveAnswerState({ sessions: [session()], hansard: null, segments: [stale], now: NOW });
    expect(stalled.state).toBe('captions-stalled');
    expect(stalled.stoppedAt).toBe(NOW - 200_000);

    const adjourned = deriveAnswerState({
      sessions: [session({ status: 'adjourned', actualEndAt: '2026-12-09T15:00:00' })],
      hansard: null, segments: [stale], now: NOW,
    });
    expect(adjourned.state).toBe('ended-awaiting-hansard');

    const published = deriveAnswerState({
      sessions: [session({ status: 'adjourned', hansard: { chamber: 'house', sittingId: '45-1-181', sittingDate: '2026-12-09', language: 'en', citationUrl: 'https://www.ourcommons.ca/DocumentViewer/en/45-1/house/sitting-181/hansard' } })],
      hansard: { chamber: 'house', sittingId: '45-1-181', sittingDate: '2026-12-09', language: 'en', citationUrl: 'https://www.ourcommons.ca/DocumentViewer/en/45-1/house/sitting-181/hansard' },
      segments: [], now: NOW,
    });
    expect(published.state).toBe('hansard-published');
  });

  it('says no sitting listed yet for today, but unknown for a past day with no record', () => {
    expect(deriveAnswerState({ sessions: [], hansard: null, segments: [], now: NOW }).state).toBe('not-sitting');
    expect(deriveAnswerState({ sessions: [], hansard: null, segments: [], now: NOW, dateIsPast: true }).state).toBe('unknown');
    expect(deriveAnswerState({ sessions: [], hansard: null, segments: [], now: NOW, discoveryFailed: true }).state).toBe('unknown');
  });
});

describe('ranking', () => {
  const qp = 20 * 60_000; // 14:20, inside 14:15-15:15
  const segments = [
    segment(5 * 60_000, 6 * 60_000, 'Order, please. The House will now proceed to the orders of the day.'),
    segment(qp, qp + 50_000, 'Does the minister agree that the housing program is failing the families it was meant to serve?'),
    segment(90 * 60_000, 91 * 60_000, 'The government has introduced a bill that would amend the Canada Housing and Mortgage Corporation Act to require a report on affordability, social housing, and the cost of rents across the country.'),
    segment(qp + 60_000, qp + 61_000, 'Does the minister agree that the housing program is failing the families it was meant to serve?'),
  ];

  it('prioritises Question Period, prefers substance and is deterministic', () => {
    const first = rankHighlights(segments, { session: session(), now: NOW });
    const second = rankHighlights(segments, { session: session(), now: NOW });
    expect(first).toEqual(second);
    expect(first[0]?.startMs).toBe(qp);
    expect(first[0]?.text).toContain('housing program');
    expect(first.some((highlight) => highlight.text.startsWith('Order, please'))).toBe(false);
    // The near-identical QP line is collapsed.
    expect(first.filter((highlight) => highlight.text.includes('housing program'))).toHaveLength(1);
  });

  it('caps the list and keeps a stable id per segment', () => {
    const topics = ['housing', 'health', 'climate', 'taxes', 'jobs', 'trade', 'defence', 'immigration',
      'education', 'transport', 'energy', 'agriculture', 'fisheries', 'justice', 'policing', 'arts',
      'sports', 'tourism', 'science', 'pensions'];
    const many = Array.from({ length: 20 }, (_, index) => segment(qp + index * 10_000, qp + index * 10_000 + 9_000,
      `The minister should explain the government policy on ${topics[index]} and the budget for families in Canada.`, { seq: index + 1 }));
    const ranked = rankHighlights(many, { session: session(), now: NOW, limit: 8 });
    expect(ranked).toHaveLength(8);
    expect(new Set(ranked.map((highlight) => highlight.id)).size).toBe(8);
  });

  it('marks only the newest segment inside the write grace as provisional', () => {
    const ranked = rankHighlights([
      segment(0, 50_000, 'A closed passage about the economy and jobs.', { seq: 1, createdAt: NOW - 60_000 }),
      segment(60_000, 110_000, 'A provisional passage about the economy and jobs today.', { seq: 2, createdAt: NOW - 5_000 }),
    ], { session: session(), now: NOW });
    expect(ranked.find((highlight) => highlight.id.endsWith(':2'))?.provisional).toBe(true);
    expect(ranked.find((highlight) => highlight.id.endsWith(':1'))?.provisional).toBe(false);
  });

  it('uses ASR confidence to order passages without hiding low-confidence ones', () => {
    const qp = 20 * 60_000;
    const high = segment(qp, qp + 60_000,
      'A high-confidence statement about housing, the budget, and the cost of rents in Canada.', { seq: 1, confidence: 'high' });
    const low = segment(qp + 120_000, qp + 240_000,
      'A long low-confidence transcript about housing, the budget, the cost of rents, families, and the economy in Canada today.', { seq: 2, confidence: 'low' });
    const ranked = rankHighlights([low, high], { session: session(), now: NOW });
    expect(ranked[0]?.id.endsWith(':1')).toBe(true);
    expect(ranked.some((highlight) => highlight.id.endsWith(':2'))).toBe(true);
    expect(ranked.every((highlight) => highlight.transcript === 'asr')).toBe(true);
  });

  it('scores procedural chatter below a substantive answer', () => {
    expect(passageScore('Order, please. The House will now proceed.', true))
      .toBeLessThan(passageScore('The minister should explain why the housing program is failing families across the country.', true));
  });
});

describe('seek URLs', () => {
  it('keeps the official player URL valid and seeks with a media fragment', () => {
    const linked = seekUrl(PLAYER, 872_000);
    expect(linked).toBe(`${PLAYER}#t=872`);
    expect(officialPlayerUrl(linked)).toBe(linked);
    expect(new URL(linked).hash).toBe('#t=872');
  });

  it('formats the player clock', () => {
    expect(clockFromMs(872_000)).toBe('00:14:32');
    expect(clockFromMs(3_723_000)).toBe('01:02:03');
  });
});

describe('ETag and new-item marks', () => {
  it('is stable for the same version key and changes with the key', async () => {
    const first = await etagFor('date|sessions|1|2|3');
    expect(await etagFor('date|sessions|1|2|3')).toBe(first);
    expect(await etagFor('date|sessions|1|2|4')).not.toBe(first);
    expect(ifNoneMatchMatches(first, first)).toBe(true);
    expect(ifNoneMatchMatches(`W/"other", ${first}`, first)).toBe(true);
    expect(ifNoneMatchMatches('*', first)).toBe(true);
    expect(ifNoneMatchMatches('W/"other"', first)).toBe(false);
  });

  it('marks only passages that were not in the previous snapshot', () => {
    const previous = ['a:fl:1', 'a:fl:2'];
    expect(newHighlightIds(previous, [{ id: 'a:fl:2' }, { id: 'a:fl:3' }])).toEqual(['a:fl:3']);
  });
});

describe('follow/pause interaction', () => {
  it('pauses when the reader scrolls up and never resumes by itself', () => {
    expect(followAfterScroll({ following: true, scrollTop: 900, scrollHeight: 1000, clientHeight: 100 })).toBe(true);
    expect(followAfterScroll({ following: true, scrollTop: 500, scrollHeight: 1000, clientHeight: 100 })).toBe(false);
    expect(followAfterScroll({ following: false, scrollTop: 900, scrollHeight: 1000, clientHeight: 100 })).toBe(false);
  });

  it('does not auto-scroll under reduced motion or when the document is hidden', () => {
    expect(shouldAutoScroll({ following: true, reducedMotion: false, documentHidden: false })).toBe(true);
    expect(shouldAutoScroll({ following: true, reducedMotion: true, documentHidden: false })).toBe(false);
    expect(shouldAutoScroll({ following: true, reducedMotion: false, documentHidden: true })).toBe(false);
  });
});

describe('Toronto wall clock', () => {
  it('parses ParlVu local strings with the EST offset', () => {
    expect(torontoWallToMs('2026-12-09T14:00:00')).toBe(Date.parse('2026-12-09T19:00:00Z'));
    expect(torontoWallToMs('2026-07-09T14:00:00')).toBe(Date.parse('2026-07-09T18:00:00Z'));
  });
});
