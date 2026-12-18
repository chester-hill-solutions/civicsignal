import { afterAll, beforeAll, describe, expect, it, vi } from 'vitest';
import { displayStatus, liveCopy, loadCalendarLive, mapLiveResponse, type LiveSession } from '../services/home/app/calendar-live.server';
import { testD1 } from './helpers/d1';
import { applyHomeAuthMigrations } from './helpers/home-migrations';

const auth = testD1({ schema: '' });
beforeAll(() => applyHomeAuthMigrations(auth.db));
afterAll(auth.close);

const workspace = 'test-parlvu-workspace';
const fakeKey = 'test-only-parlvu-key';
const player = 'https://parlvu.parl.gc.ca/Harmony/en/PowerBrowser/PowerBrowserV2?fk=13721525';
const adjournedPlayer = 'https://parlvu.parl.gc.ca/Harmony/en/PowerBrowser/PowerBrowserV2?fk=13721600';

const liveSession = {
  id: '46229:2026-12-07', contentEntityId: '46229', eventDate: '2026-12-07',
  title: 'HoC Sitting No. 180', venue: 'West Block - Chamber', channelKind: 'chamber',
  playerUrl: player, status: 'live', live: true, stale: false,
  mediaStartAt: '2026-12-07T11:00:56', mediaEndAt: null,
  scheduledStartAt: '2026-12-07T11:00:00', actualStartAt: '2026-12-07T11:00:56', actualEndAt: null,
  lastSeenAt: 0, streams: [],
};

const adjournedSession = {
  ...liveSession, id: '46300:2026-12-07', title: 'ETHI Meeting No. 64', venue: 'Room 225 - Wellington',
  playerUrl: adjournedPlayer, status: 'adjourned', live: false, stale: true,
  scheduledStartAt: '2026-12-07T09:00:00', actualStartAt: '2026-12-07T09:04:00', actualEndAt: '2026-12-07T10:31:00',
};

function envFor(fetch: (input: RequestInfo | URL) => Promise<Response>) {
  return { APP_AUTH_DB: auth.db, CIVICSIGNAL_API: { fetch }, WORKSPACE_STATUTE_LOOKUP_ID: workspace, WORKSPACE_STATUTE_LOOKUP_KEY: fakeKey,
    WORKSPACE_GATE_OVERRIDES: JSON.stringify({ workspaces: { [workspace]: { features: { 'workspace.parlvu': true } } } }) };
}

describe('calendar live mapping', () => {
  it('maps a 200 body with a live and an adjourned session, keeping both clocks', () => {
    expect(mapLiveResponse({ fetchedAt: 1, sessions: [liveSession, adjournedSession] })).toEqual({
      state: 'ready',
      sessions: [
        { id: liveSession.id, title: liveSession.title, venue: 'West Block - Chamber',
          scheduledStartAt: '2026-12-07T11:00:00', actualStartAt: '2026-12-07T11:00:56', actualEndAt: null,
          status: 'live', live: true, stale: false, playerUrl: player },
        { id: adjournedSession.id, title: 'ETHI Meeting No. 64', venue: 'Room 225 - Wellington',
          scheduledStartAt: '2026-12-07T09:00:00', actualStartAt: '2026-12-07T09:04:00', actualEndAt: '2026-12-07T10:31:00',
          status: 'adjourned', live: false, stale: true, playerUrl: adjournedPlayer },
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
  });
});
