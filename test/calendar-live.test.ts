import { describe, expect, it, vi } from 'vitest';
import { displayStatus, houseSittingOn, liveCopy, liveState, loadCalendarLive, mapLiveResponse, type LiveSession } from '../services/home/app/calendar-live.server';

const workspace = 'test-parlvu-workspace';
const fakeKey = 'test-only-parlvu-key';
const player = 'https://parlvu.parl.gc.ca/Harmony/en/PowerBrowser/PowerBrowserV2?fk=13721525';
const adjournedPlayer = 'https://parlvu.parl.gc.ca/Harmony/en/PowerBrowser/PowerBrowserV2?fk=13721600';

/** The API row carries more than the UI keeps; the fixture mirrors the wire shape. */
type SessionFixture = LiveSession & {
  contentEntityId: string; eventDate: string; channelKind: string;
  mediaStartAt: string | null; mediaEndAt: string | null; streams: unknown[]; superseded: boolean;
};

const liveSession: SessionFixture = {
  id: '46229:2026-12-07', contentEntityId: '46229', eventDate: '2026-12-07',
  title: 'HoC Sitting No. 180', venue: 'West Block - Chamber', channelKind: 'chamber',
  playerUrl: player, status: 'live', live: true, stale: false,
  mediaStartAt: '2026-12-07T11:00:56', mediaEndAt: null,
  scheduledStartAt: '2026-12-07T11:00:00', actualStartAt: '2026-12-07T11:00:56', actualEndAt: null,
  lastSeenAt: 0, streams: [],
  superseded: false, hansard: null,
};

const adjournedSession: SessionFixture = {
  ...liveSession, id: '46300:2026-12-07', title: 'ETHI Meeting No. 64', venue: 'Room 225 - Wellington',
  playerUrl: adjournedPlayer, status: 'adjourned', live: false, stale: true,
  scheduledStartAt: '2026-12-07T09:00:00', actualStartAt: '2026-12-07T09:04:00', actualEndAt: '2026-12-07T10:31:00',
};

const hansardCitationUrl = 'https://www.ourcommons.ca/DocumentViewer/en/45-1/house/sitting-180/hansard';

const hansardSession: SessionFixture = {
  ...liveSession, superseded: true,
  hansard: { chamber: 'house', sittingId: '45-1-180', sittingDate: '2026-12-07', language: 'en', citationUrl: hansardCitationUrl },
};

function envFor(fetch: (input: RequestInfo | URL) => Promise<Response>) {
  return { CIVICSIGNAL_API: { fetch }, WORKSPACE_STATUTE_LOOKUP_ID: workspace, WORKSPACE_STATUTE_LOOKUP_KEY: fakeKey };
}

describe('calendar live mapping', () => {
  it('maps a 200 body with a live and an adjourned session, keeping both clocks', () => {
    expect(mapLiveResponse({ fetchedAt: 1, sessions: [liveSession, adjournedSession] })).toEqual({
      state: 'ready',
      sessions: [
        { id: liveSession.id, title: liveSession.title, venue: 'West Block - Chamber',
          scheduledStartAt: '2026-12-07T11:00:00', actualStartAt: '2026-12-07T11:00:56', actualEndAt: null,
          status: 'live', live: true, stale: false, playerUrl: player, lastSeenAt: 0, hansard: null },
        { id: adjournedSession.id, title: 'ETHI Meeting No. 64', venue: 'Room 225 - Wellington',
          scheduledStartAt: '2026-12-07T09:00:00', actualStartAt: '2026-12-07T09:04:00', actualEndAt: '2026-12-07T10:31:00',
          status: 'adjourned', live: false, stale: true, playerUrl: adjournedPlayer, lastSeenAt: 0, hansard: null },
      ],
    });
  });

  it('never presents a stale live signal as live', () => {
    const first = (body: unknown): LiveSession => {
      const mapped = mapLiveResponse(body);
      if (mapped.state !== 'ready' || !mapped.sessions[0]) throw new Error('Expected a ready session.');
      return mapped.sessions[0];
    };
    const stale = first({ sessions: [{ ...liveSession, live: false, stale: true }] });
    expect(stale).toMatchObject({ status: 'live', live: false, stale: true });
    expect(displayStatus(stale)).toBe('unknown');
    const fresh = first({ sessions: [liveSession] });
    expect(fresh).toMatchObject({ status: 'live', live: true, stale: false });
    expect(displayStatus(fresh)).toBe('live');
    expect(displayStatus({ status: 'adjourned', live: false })).toBe('adjourned');
    expect(displayStatus({ status: 'unknown', live: false })).toBe('unknown');
  });

  it('carries the Hansard edition identity and citation once superseded', () => {
    expect(mapLiveResponse({ fetchedAt: 1, sessions: [hansardSession] })).toEqual({
      state: 'ready',
      sessions: [{
        id: hansardSession.id, title: hansardSession.title, venue: 'West Block - Chamber',
        scheduledStartAt: '2026-12-07T11:00:00', actualStartAt: '2026-12-07T11:00:56', actualEndAt: null,
        status: 'live', live: true, stale: false, playerUrl: player, lastSeenAt: 0,
        hansard: hansardSession.hansard,
      }],
    });
  });

  it('derives the four states, never leaving a stale signal live', () => {
    expect(liveState(liveSession)).toBe('live');
    expect(liveState(adjournedSession)).toBe('ended-awaiting-hansard');
    expect(liveState({ ...liveSession, status: 'unknown', actualEndAt: '2026-12-07T13:00:00' })).toBe('ended-awaiting-hansard');
    expect(liveState({ ...liveSession, live: false })).toBe('unknown');
    expect(liveState({ ...liveSession, stale: true })).toBe('unknown');
    expect(liveState(hansardSession)).toBe('hansard-published');
    expect(displayStatus(hansardSession)).toBe('unknown');
  });

  it('knows when the published House calendar shows a sitting', () => {
    const days = [
      { date: '2026-12-07', house: 'scheduled' },
      { date: '2026-12-08', house: 'tabling' },
      { date: '2026-12-09', house: 'not-scheduled' },
    ];
    expect(houseSittingOn(days, '2026-12-07')).toBe(true);
    expect(houseSittingOn(days, '2026-12-08')).toBe(true);
    expect(houseSittingOn(days, '2026-12-09')).toBe(false);
    expect(houseSittingOn(days, '2026-12-10')).toBe(false);
  });

  it('keeps an explicit empty list distinct from unavailable', () => {
    expect(mapLiveResponse({ fetchedAt: 1, sessions: [] })).toEqual({ state: 'ready', sessions: [] });
  });

  it.each([
    ['a missing sessions array', { fetchedAt: 1 }],
    ['a non-array sessions value', { sessions: 'none' }],
    ['a session with no title', { sessions: [{ ...liveSession, title: '' }] }],
    ['a session with an unknown status', { sessions: [{ ...liveSession, status: 'later' }] }],
    ['a session with a non-string time', { sessions: [{ ...liveSession, scheduledStartAt: 11 }] }],
    ['a session with a non-official player URL', { sessions: [{ ...liveSession, playerUrl: 'https://example.test/player?fk=1' }] }],
    ['a superseded session without an edition', { sessions: [{ ...liveSession, superseded: true }] }],
    ['an edition without the superseded flag', { sessions: [{ ...liveSession, hansard: hansardSession.hansard }] }],
    ['a session with a non-official Hansard citation', { sessions: [{ ...hansardSession,
      hansard: { ...hansardSession.hansard, citationUrl: 'https://example.test/hansard' } }] }],
    ['a session with no last seen time', { sessions: [{ ...liveSession, lastSeenAt: null }] }],
  ])('treats %s as unavailable, never as no meetings', (_name, body) => {
    expect(mapLiveResponse(body)).toEqual({ state: 'unavailable' });
  });
});

describe('calendar live transport', () => {
  it('requests exactly /api/parlvu/live with the workspace bearer key', async () => {
    const fetch = vi.fn(async (input: RequestInfo | URL) => {
      const request = new Request(input);
      const url = new URL(request.url);
      expect(url.pathname).toBe('/api/parlvu/live');
      expect(url.search).toBe('');
      expect(request.headers.get('authorization')).toBe(`Bearer ${fakeKey}`);
      return Response.json({ fetchedAt: 1, sessions: [] });
    });
    await expect(loadCalendarLive(envFor(fetch), workspace)).resolves.toEqual({ state: 'ready', sessions: [] });
    expect(fetch).toHaveBeenCalledTimes(1);
  });

  it('does not call the API without a usable workspace binding', async () => {
    const fetch = vi.fn();
    await expect(loadCalendarLive({ CIVICSIGNAL_API: { fetch }, WORKSPACE_STATUTE_LOOKUP_ID: workspace }, workspace))
      .resolves.toEqual({ state: 'unavailable' });
    await expect(loadCalendarLive(envFor(fetch), 'another-workspace')).resolves.toEqual({ state: 'unavailable' });
    expect(fetch).not.toHaveBeenCalled();
  });

  it.each([
    ['501 while the preview is off', () => Promise.resolve(Response.json({ code: 'UNSUPPORTED_COVERAGE' }, { status: 501 }))],
    ['500 from the API', () => Promise.resolve(new Response(null, { status: 500 }))],
    ['429 from the API', () => Promise.resolve(new Response(null, { status: 429 }))],
    ['a malformed JSON body', () => Promise.resolve(new Response('not json', { status: 200 }))],
    ['a transport timeout', () => Promise.reject(new DOMException('The operation timed out.', 'TimeoutError'))],
  ])('maps %s to unavailable', async (_name, reply) => {
    const fetch = vi.fn(reply);
    await expect(loadCalendarLive(envFor(fetch), workspace)).resolves.toEqual({ state: 'unavailable' });
    expect(fetch).toHaveBeenCalledTimes(1);
  });
});

describe('calendar live copy', () => {
  it('keeps the EN and FR keys in parity', () => {
    expect(Object.keys(liveCopy.en).sort()).toEqual(Object.keys(liveCopy.fr).sort());
    expect(Object.keys(liveCopy.en.status).sort()).toEqual(Object.keys(liveCopy.fr.status).sort());
    expect(Object.keys(liveCopy.en.state).sort()).toEqual(Object.keys(liveCopy.fr.state).sort());
    expect(Object.keys(liveCopy.en.stateLabel).sort()).toEqual(Object.keys(liveCopy.fr.stateLabel).sort());
  });
});
