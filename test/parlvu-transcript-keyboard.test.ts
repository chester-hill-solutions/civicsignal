/**
 * The transcript's keyboard path and bounded first page.
 *
 * The repo has no DOM harness, so the panel is rendered with react-dom/server
 * (the pattern section-header.test.ts uses) and focus movement is tested
 * through the pure rovingNext helper. One tab stop for all line links is the
 * property: 1,098 anchors in the tab order was the 2026-12-13 UAT finding.
 */
import { createRequire } from 'node:module';
import type { ComponentType } from 'react';
import { describe, expect, it, vi } from 'vitest';
import type { ParlvuCaptionSegment } from '../src/parlvu/captions';
import type { CaptionReadView } from '../src/parlvu/captions.server';

const homeRequire = createRequire(new URL('../services/home/package.json', import.meta.url));
const { createElement } = homeRequire('react') as typeof import('react');
const { renderToStaticMarkup } = homeRequire('react-dom/server') as typeof import('react-dom/server');

interface TranscriptModule {
  TranscriptPanel: ComponentType<Record<string, unknown>>;
  rovingNext: (current: number, key: string, count: number) => number | null;
  fetchEarlierSegments: (url: string, current: readonly ParlvuCaptionSegment[]) => Promise<ParlvuCaptionSegment[] | null>;
}

const transcript = await vi.importActual('../services/home/app/parlvu-transcript.tsx') as TranscriptModule;

const SESSION = '46265:2026-12-08';
const TOTAL = 1_098;
const START = 598;
const PLAYER = 'https://parlvu.parl.gc.ca/Harmony/en/PowerBrowser/PowerBrowserV2/20261208/-1/46265';

function sitting(): ParlvuCaptionSegment[] {
  return Array.from({ length: TOTAL }, (_, index) => ({
    startMs: index * 3_000,
    endMs: index * 3_000 + 2_900,
    text: `Passage ${index}: a full sentence of machine-transcribed text.`,
  }));
}

type ReadyRead = Extract<CaptionReadView, { state: 'ready' }>;

function pageRead(overrides: Partial<ReadyRead> = {}): ReadyRead {
  const track = { language: 'fl' as const, status: 'complete' as const, updatedAt: 1 };
  return {
    state: 'ready',
    tracks: [track],
    language: 'fl',
    track,
    transcript: {
      schemaVersion: 1, sessionId: SESSION, language: 'fl', status: 'ready', source: 'asr',
      unofficial: true, generatedAt: 1,
      coverage: {
        transcribedMs: 3_294_000, publishedThroughMs: 3_294_000, audioMs: 3_294_000,
        partial: false, complete: true, runStatus: 'complete',
      },
      segments: sitting().slice(START),
    },
    vttSource: 'generated',
    window: { start: START, total: TOTAL },
    requested: null,
    available: ['fl'],
    ...overrides,
  };
}

const session = { status: 'adjourned' as const, live: false, stale: true, actualEndAt: null, hansard: null };

function render(overrides: Record<string, unknown> = {}): string {
  return renderToStaticMarkup(createElement(transcript.TranscriptPanel, {
    read: pageRead(), toggle: [], activeTrack: 'fl', playerUrl: PLAYER,
    session, timelineStartMs: null, nowMs: Date.parse('2026-12-09T16:00:00Z'), uiLanguage: 'en',
    ...overrides,
  }));
}

function lineLinks(html: string): string[] {
  return html.match(/<a class="parlvu-segment-time"[^>]*>/gu) ?? [];
}

describe('roving transcript focus', () => {
  it('renders one bounded page with exactly one line link in the tab order', () => {
    const links = lineLinks(render());
    expect(links).toHaveLength(500);
    expect(links.filter((link) => link.includes('tabindex="0"'))).toHaveLength(1);
    expect(links.filter((link) => link.includes('tabindex="-1"'))).toHaveLength(499);
  });

  it('moves the roving stop with arrows and jumps to the edges', () => {
    expect(transcript.rovingNext(0, 'ArrowDown', 3)).toBe(1);
    expect(transcript.rovingNext(1, 'ArrowUp', 3)).toBe(0);
    expect(transcript.rovingNext(1, 'Home', 3)).toBe(0);
    expect(transcript.rovingNext(1, 'End', 3)).toBe(2);
    expect(transcript.rovingNext(2, 'ArrowDown', 3)).toBe(2);
    expect(transcript.rovingNext(0, 'ArrowUp', 3)).toBe(0);
    expect(transcript.rovingNext(9, 'ArrowDown', 3)).toBe(2);
    expect(transcript.rovingNext(0, 'Tab', 3)).toBeNull();
    expect(transcript.rovingNext(0, 'ArrowDown', 0)).toBeNull();
  });

  it('puts a skip link before the list and a focus target after it', () => {
    const html = render();
    const skipAt = html.indexOf('Skip transcript');
    const listAt = html.indexOf('class="parlvu-transcript-list"');
    const endAt = html.indexOf('End of transcript');
    expect(skipAt).toBeGreaterThan(-1);
    expect(listAt).toBeGreaterThan(skipAt);
    expect(endAt).toBeGreaterThan(listAt);
    const target = /<a class="parlvu-skip" href="#([^"]+)"/u.exec(html)?.[1];
    expect(target).toBeTruthy();
    expect(html).toContain(`id="${target}"`);
  });
});

describe('on-demand earlier lines', () => {
  it('fetches the remainder from the transcript endpoint and merges it once', async () => {
    const full = sitting();
    const original = globalThis.fetch;
    let seen: string | null = null;
    globalThis.fetch = (async (input: RequestInfo | URL) => {
      seen = String(input);
      return new Response(JSON.stringify({ segments: full }), {
        status: 200, headers: { 'content-type': 'application/json' },
      });
    }) as typeof fetch;
    try {
      const merged = await transcript.fetchEarlierSegments(
        'https://civicsignal.test/en/parlvu/x/transcript.json?track=fl', full.slice(START),
      );
      expect(seen).toBe('https://civicsignal.test/en/parlvu/x/transcript.json?track=fl');
      expect(merged).toHaveLength(TOTAL);
      expect(merged?.[0]?.text).toBe('Passage 0: a full sentence of machine-transcribed text.');
    } finally {
      globalThis.fetch = original;
    }
  });

  it('returns null instead of inventing lines when the endpoint fails', async () => {
    const original = globalThis.fetch;
    globalThis.fetch = (async () => new Response('unavailable', { status: 503 })) as typeof fetch;
    try {
      expect(await transcript.fetchEarlierSegments('https://civicsignal.test/transcript.json', [])).toBeNull();
    } finally {
      globalThis.fetch = original;
    }
  });
});

describe('reduced transcript chrome', () => {
  it('states the unofficial caveat once and keeps the official strip and data links', () => {
    const html = render({
      session: {
        status: 'adjourned', live: false, stale: true, actualEndAt: null,
        hansard: {
          chamber: 'house', sittingId: '45-1-181', sittingDate: '2026-12-08', language: 'en',
          citationUrl: 'https://www.ourcommons.ca/DocumentViewer/en/45-1/house/sitting-181/hansard',
        },
      },
    });
    expect(html.match(/Hansard is the official record/gu)).toHaveLength(1);
    expect(html).toContain('class="parlvu-transcript-caveat"');
    expect(html).toContain('class="parlvu-official"');
    expect(html).toContain('Open the official Hansard record');
    expect(html).not.toContain('parlvu-official-note');
    expect(html).toContain('class="parlvu-transcript-toolbar"');
    expect(html).toContain('class="parlvu-transcript-help"');
    expect(html).toContain('Scrolling the transcript pauses following');
    expect(html).toContain('class="parlvu-downloads"');
    expect(html).toContain('WebVTT');
    expect(html).toContain('JSON');
  });

  it('keeps transcript language options selectable with their current state', () => {
    const html = render({ toggle: ['en', 'fl'], activeTrack: 'en' });
    expect(html.match(/class="parlvu-language-option"/gu)).toHaveLength(2);
    expect(html).toContain('href="?track=en"');
    expect(html).toContain('href="?track=fl"');
    expect(html).toContain('aria-current="true"');
  });
});

describe('served-track notice', () => {
  it('says which track is served when the requested one is absent', () => {
    const base = pageRead();
    const enTrack = { language: 'en' as const, status: 'complete' as const, updatedAt: 2 };
    const html = render({
      activeTrack: 'en',
      read: pageRead({
        language: 'en', track: enTrack, tracks: [enTrack, base.tracks[0]],
        requested: 'fr', available: ['en', 'fl'],
        transcript: { ...base.transcript, language: 'en' },
      }),
    });
    expect(html).toContain('Requested French is not available. Showing English. Available: English, Floor.');
  });
});
