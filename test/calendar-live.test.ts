import { createRequire } from 'node:module';
import type { ComponentType } from 'react';
import { afterAll, beforeAll, describe, expect, it, vi } from 'vitest';
import archivedSitting from './fixtures/parlvu/live-2026-12-08.json';
import { displayStatus, houseSittingOn, liveCopy, liveState, loadCalendarLive, mapLiveResponse, type CalendarLive, type LiveSession } from '../services/home/app/calendar-live.server';
import { workspaceApiRequest, workspaceLiveRequest } from '../services/home/app/workspace-api.server';
import { testD1 } from './helpers/d1';
import { applyHomeAuthMigrations } from './helpers/home-migrations';

const auth = testD1({ schema: '' });
beforeAll(() => applyHomeAuthMigrations(auth.db));
afterAll(auth.close);

// Home installs its own React tree. Render with that copy so the route's JSX
// and this test share one renderer.
const homeRequire = createRequire(new URL('../services/home/package.json', import.meta.url));
const { createElement } = homeRequire('react') as typeof import('react');
const { renderToStaticMarkup } = homeRequire('react-dom/server') as typeof import('react-dom/server');

type CalendarLiveProps = { live: CalendarLive; language: 'en' | 'fr'; scheduledToday: boolean };
const calendarRoute = await vi.importActual('../services/home/app/routes/workspace-calendar.tsx') as {
  LiveProceedings: ComponentType<CalendarLiveProps>;
};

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
          status: 'live', live: true, stale: false, playerUrl: player, lastSeenAt: 0, hansard: null },
        { id: adjournedSession.id, title: 'ETHI Meeting No. 64', venue: 'Room 225 - Wellington',
          scheduledStartAt: '2026-12-07T09:00:00', actualStartAt: '2026-12-07T09:04:00', actualEndAt: '2026-12-07T10:31:00',
          status: 'adjourned', live: false, stale: true, playerUrl: adjournedPlayer, lastSeenAt: 0, hansard: null },
      ],
    });
  });

  it('maps the archived 2026-12-08 sitting body to twelve ended sessions', () => {
    const mapped = mapLiveResponse(archivedSitting);
    if (mapped.state !== 'ready') throw new Error('Expected the archived sitting to map.');
    expect(mapped.sessions).toHaveLength(12);
    expect(mapped.sessions[0]).toMatchObject({
      id: '46265:2026-12-08', title: 'HoC Sitting No. 181', venue: 'West Block - Chamber',
      status: 'adjourned', live: false, stale: true, hansard: null,
    });
    expect(mapped.sessions.map((session) => session.title)).toContain('OGGO Meeting No. 64');
    for (const session of mapped.sessions) {
      expect(session.playerUrl).toMatch(/^https:\/\/parlvu\.parl\.gc\.ca\/Harmony\/en\/PowerBrowser\/PowerBrowserV2\?fk=\d+$/u);
      expect(displayStatus(session)).toBe('adjourned');
      expect(liveState(session)).toBe('ended-awaiting-hansard');
    }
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
  it('requests exactly /api/parlvu/live with the configured feed key', async () => {
    const fetch = vi.fn(async (input: RequestInfo | URL) => {
      const request = new Request(input);
      const url = new URL(request.url);
      expect(url.pathname).toBe('/api/parlvu/live');
      expect(url.search).toBe('');
      expect(request.headers.get('authorization')).toBe(`Bearer ${fakeKey}`);
      return Response.json({ fetchedAt: 1, sessions: [] });
    });
    await expect(loadCalendarLive(envFor(fetch))).resolves.toEqual({ state: 'ready', sessions: [] });
    expect(fetch).toHaveBeenCalledTimes(1);
  });

  it('separates the workspace-scoped lookup from the public live feed', () => {
    const fetch = vi.fn();
    const env = { CIVICSIGNAL_API: { fetch }, WORKSPACE_STATUTE_LOOKUP_ID: 'pilot-workspace', WORKSPACE_STATUTE_LOOKUP_KEY: fakeKey };
    // The pilot lookup stays bound to its issuing workspace.
    expect(workspaceApiRequest(env, 'another-workspace')).toBeNull();
    // The live feed is authenticated but not workspace-scoped; every signed-in
    // workspace can read it with the one configured credential.
    expect(workspaceLiveRequest(env)).not.toBeNull();
  });

  it('does not call the API without a usable feed credential', async () => {
    const fetch = vi.fn();
    await expect(loadCalendarLive({ CIVICSIGNAL_API: { fetch } })).resolves.toEqual({ state: 'unavailable' });
    await expect(loadCalendarLive({ CIVICSIGNAL_API: { fetch }, WORKSPACE_STATUTE_LOOKUP_KEY: 'not a valid key' }))
      .resolves.toEqual({ state: 'unavailable' });
    expect(fetch).not.toHaveBeenCalled();
  });

  it('uses CIVICSIGNAL_API_URL for local dev without a service binding', async () => {
    const fetch = vi.fn(async (input: RequestInfo | URL) => {
      const request = new Request(input);
      expect(request.url).toBe('http://127.0.0.1:8787/api/parlvu/live');
      expect(request.headers.get('origin')).toBeNull();
      expect(request.headers.get('authorization')).toBe(`Bearer ${fakeKey}`);
      return Response.json({ fetchedAt: 1, sessions: [] });
    });
    vi.stubGlobal('fetch', fetch);
    try {
      await expect(loadCalendarLive({ CIVICSIGNAL_API_URL: 'http://127.0.0.1:8787', WORKSPACE_STATUTE_LOOKUP_KEY: fakeKey }))
        .resolves.toEqual({ state: 'ready', sessions: [] });
      expect(fetch).toHaveBeenCalledTimes(1);
    } finally {
      vi.unstubAllGlobals();
    }
  });

  it.each([
    ['401 from the API', () => Promise.resolve(new Response(null, { status: 401 }))],
    ['501 while the preview is off', () => Promise.resolve(Response.json({ code: 'UNSUPPORTED_COVERAGE' }, { status: 501 }))],
    ['500 from the API', () => Promise.resolve(new Response(null, { status: 500 }))],
    ['429 from the API', () => Promise.resolve(new Response(null, { status: 429 }))],
    ['a malformed JSON body', () => Promise.resolve(new Response('not json', { status: 200 }))],
    ['a transport timeout', () => Promise.reject(new DOMException('The operation timed out.', 'TimeoutError'))],
  ])('maps %s to unavailable', async (_name, reply) => {
    const fetch = vi.fn(reply);
    await expect(loadCalendarLive(envFor(fetch))).resolves.toEqual({ state: 'unavailable' });
    expect(fetch).toHaveBeenCalledTimes(1);
  });
});

describe('calendar live panel states', () => {
  const render = (live: CalendarLive, scheduledToday = false) =>
    renderToStaticMarkup(createElement(calendarRoute.LiveProceedings, { live, language: 'en', scheduledToday }));

  it('renders the archived sitting with status and official player links', () => {
    const mapped = mapLiveResponse(archivedSitting);
    const html = render(mapped);
    expect(html.match(/class="workspace-calendar-live-item"/gu)).toHaveLength(12);
    expect(html).toContain('HoC Sitting No. 181');
    expect(html).toContain('Awaiting Hansard');
    expect(html).toContain('https://parlvu.parl.gc.ca/Harmony/en/PowerBrowser/PowerBrowserV2?fk=');
    expect(html).toContain('Watch on ParlVu');
    expect(html).toContain('href="/en/parlvu/46265%3A2026-12-08"');
    expect(html).toContain('Caption page');
  });

  it('renders empty as an empty day, with the scheduled variant kept distinct', () => {
    const empty = mapLiveResponse({ fetchedAt: 1, sessions: [] });
    expect(render(empty)).toContain('No live proceedings are listed today.');
    expect(render(empty, true)).toContain('The House is scheduled to sit today, but no live proceedings are listed yet.');
  });

  it('renders unavailable as unavailable', () => {
    const html = render({ state: 'unavailable' });
    expect(html).toContain('Live information is unavailable right now.');
    expect(html).not.toContain('No live proceedings are listed today.');
  });

  it('keeps one Ottawa-time meta line and compact live rows with status and links', () => {
    const html = render({ state: 'ready', sessions: [liveSession] });
    expect(html.match(/id="calendar-live-timezone"/gu)).toHaveLength(1);
    expect(html).toContain('Ottawa time');
    expect(html).toContain('ParlVu live feed');
    expect(html).toContain('class="workspace-calendar-live-links"');
    expect(html).toContain('data-status="live"');
    // A live row does not repeat a source strip beside the primary status.
    expect(html).not.toContain('workspace-calendar-live-source');
  });

  it('keeps the ended status label primary and records the source detail once', () => {
    const html = render({ state: 'ready', sessions: [adjournedSession] });
    expect(html).toContain('Awaiting Hansard');
    expect(html).toContain('ParlVu is the only record so far');
    expect(html).toContain('checked');
    expect(html).not.toContain('Ended - awaiting Hansard - ParlVu is the only record so far');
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
