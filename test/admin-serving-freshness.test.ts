import { describe, expect, it, vi } from 'vitest';
import { manifestUrl, readServingSnapshot } from '../services/home/app/admin-data.server';
import type { SourceHeadSend } from '../src/ingest/source-head';

const revision = '855cdfc65207a6906c414e09a77d7f93267c5356';
const sourceTime = '2026-11-16T11:23:00Z';
const at = '2026-12-03T16:00:00.000Z';
const now = () => new Date(at);
const serving = { revision, rowCount: 277666, asOf: '2026-11-16', lastRunAt: '2026-12-01T00:47:45.069Z' };

function published(sha = revision) {
  return { async fetch(request: Request) {
    expect(request.url).toBe(manifestUrl);
    expect(request.redirect).toBe('manual');
    return Response.json({ coverage: [{ corpusId: 'statutes-canada', ...serving, revision: sha }] });
  } };
}

function sourceHead(sha = revision, date = sourceTime) {
  return Response.json([{ sha, commit: { committer: { date } } }]);
}

describe('Production statutes freshness', () => {
  it('matches the complete serving revision against one anonymous Justice source head observation', async () => {
    const send = vi.fn<SourceHeadSend>(async (url, init) => {
      expect(url).toBe('https://api.github.com/repos/justicecanada/laws-lois-xml/commits?sha=main&per_page=1');
      expect(init.method).toBe('GET');
      expect(init.redirect).toBe('manual');
      expect(init.signal).toBeInstanceOf(AbortSignal);
      expect(new Headers(init.headers).has('Authorization')).toBe(false);
      return sourceHead();
    });
    expect(await readServingSnapshot(published(), { send, now })).toEqual({
      ...serving, observedAt: at, freshness: { status: 'current', reason: 'head-matches', checkedAt: at,
        source: { revision, commitDate: '2026-11-16', observedAt: at } },
    });
    expect(send).toHaveBeenCalledTimes(1);
  });

  it('reports a different exact SHA as stale even when publication and source dates match', async () => {
    const upstream = 'b'.repeat(40);
    const send = async () => sourceHead(upstream);
    expect(await readServingSnapshot(published(), { send, now })).toMatchObject({
      ...serving, freshness: { status: 'stale', reason: 'head-differs', source: { revision: upstream } },
    });
  });

  it('does not equate an abbreviated serving SHA with a matching upstream prefix', async () => {
    const send = async () => sourceHead();
    expect(await readServingSnapshot(published(revision.slice(0, 8)), { send, now })).toMatchObject({
      revision: revision.slice(0, 8), freshness: { status: 'unknown', reason: 'incomplete-serving-revision', source: { revision } },
    });
  });

  it.each([
    ['invalid-response', () => sourceHead('bad-response')],
    ['invalid-response', () => sourceHead(revision, '2026-02-30T00:00:00Z')],
    ['http-refused', () => new Response('private detail', { status: 503 })],
    ['redirect-refused', () => new Response(null, { status: 302, headers: { Location: 'https://other.example/source' } })],
    ['primary-rate-limit', () => new Response(null, { status: 429, headers: { 'x-ratelimit-remaining': '0' } })],
  ])('preserves the known publication and reports upstream %s as unknown', async (reason, respond) => {
    const send = vi.fn(async () => respond());
    expect(await readServingSnapshot(published(), { send, now })).toEqual({ ...serving, observedAt: at,
      freshness: { status: 'unknown', reason, checkedAt: at, source: null } });
    expect(send).toHaveBeenCalledTimes(1);
  });

  it('makes no source request if the serving manifest cannot identify a single published statutes entry', async () => {
    const send = vi.fn<SourceHeadSend>();
    const ambiguous = { fetch: async () => Response.json({ coverage: [
      { corpusId: 'statutes-canada', ...serving }, { corpusId: 'statutes-canada', ...serving },
    ] }) };
    expect(await readServingSnapshot(ambiguous, { send, now })).toBeNull();
    expect(await readServingSnapshot(undefined, { send, now })).toBeNull();
    expect(send).not.toHaveBeenCalled();
  });

  it('applies a three-second Admin deadline and preserves serving after it expires', async () => {
    const deadline = new AbortController();
    const timeout = vi.spyOn(AbortSignal, 'timeout')
      .mockReturnValueOnce(new AbortController().signal).mockReturnValueOnce(deadline.signal);
    const send: SourceHeadSend = async (_url, { signal }) => new Promise((_resolve, reject) => {
      signal?.addEventListener('abort', () => reject(signal.reason), { once: true });
      queueMicrotask(() => deadline.abort());
    });
    try {
      expect(await readServingSnapshot(published(), { send, now })).toEqual({ ...serving, observedAt: at,
        freshness: { status: 'unknown', reason: 'timeout', checkedAt: at, source: null } });
      expect(timeout).toHaveBeenNthCalledWith(2, 3000);
    } finally {
      timeout.mockRestore();
    }
  });

  it('retains the original successful observation time during a cache hit and refreshes after a minute', async () => {
    const send = vi.fn().mockResolvedValueOnce(sourceHead()).mockResolvedValueOnce(sourceHead('c'.repeat(40)));
    vi.stubGlobal('fetch', send);
    try {
      await readServingSnapshot(published(), { now });
      const later = '2026-12-03T16:00:30.000Z';
      expect(await readServingSnapshot(published(), { now: () => new Date(later) })).toMatchObject({
        observedAt: later, freshness: { checkedAt: later, status: 'current', source: { observedAt: at } },
      });
      const expired = '2026-12-03T16:01:00.000Z';
      expect(await readServingSnapshot(published(), { now: () => new Date(expired) })).toMatchObject({
        observedAt: expired, freshness: { checkedAt: expired, status: 'stale', source: { observedAt: expired } },
      });
      expect(send).toHaveBeenCalledTimes(2);
    } finally {
      vi.unstubAllGlobals();
    }
  });
});
