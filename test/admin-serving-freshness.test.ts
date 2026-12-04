import { describe, expect, it, vi } from 'vitest';
import { manifestUrl, readServingSnapshot } from '../services/home/app/admin-data.server';
import type { SourceHeadSend } from '../src/ingest/source-head';

const revision = '855cdfc65207a6906c414e09a77d7f93267c5356';
const at = '2026-12-03T16:00:00.000Z';
const now = () => new Date(at);
const serving = { revision, rowCount: 277666, asOf: '2026-11-16', lastRunAt: '2026-12-01T00:47:45.069Z' };
const gitMediaType = 'application/x-git-upload-pack-advertisement';

function published(sha = revision) {
  return { async fetch(request: Request) {
    expect(request.url).toBe(manifestUrl);
    expect(request.redirect).toBe('manual');
    return Response.json({ coverage: [{ corpusId: 'statutes-canada', ...serving, revision: sha }] });
  } };
}

function packet(payload: string) {
  const size = new TextEncoder().encode(payload).byteLength + 4;
  return size.toString(16).padStart(4, '0') + payload;
}

function advertisement(...lines: string[]) {
  return packet('# service=git-upload-pack\n') + '0000' + lines.map(packet).join('') + '0000';
}

function gitResponse(body: BodyInit, headers: Record<string, string> = {}) {
  return new Response(body, { headers: { 'content-type': gitMediaType, ...headers } });
}

function sourceHead(sha = revision) {
  return gitResponse(advertisement(
    `${'a'.repeat(40)} HEAD\0symref=HEAD:refs/heads/main multi_ack\n`,
    `${'b'.repeat(40)} refs/heads/café\n`,
    `${sha} refs/heads/main\n`,
  ));
}

describe('Production statutes freshness', () => {
  it('compares the exact advertised main reference with the complete serving revision without claiming a source commit date', async () => {
    const send = vi.fn<SourceHeadSend>(async (url, init) => {
      expect(url).toBe('https://github.com/justicecanada/laws-lois-xml.git/info/refs?service=git-upload-pack');
      expect(init.method).toBe('GET');
      expect(init.redirect).toBe('manual');
      expect(init).toMatchObject({ cache: 'no-store' });
      expect(init.signal).toBeInstanceOf(AbortSignal);
      const headers = new Headers(init.headers);
      expect(headers.get('git-protocol')).toBe('version=0');
      expect(headers.get('accept')).toBe(gitMediaType);
      expect(headers.has('authorization')).toBe(false);
      return sourceHead();
    });
    expect(await readServingSnapshot(published(), { send, now })).toEqual({
      ...serving, observedAt: at, freshness: { status: 'current', reason: 'head-matches', checkedAt: at,
        source: { revision, observedAt: at } },
    });
    expect(send).toHaveBeenCalledTimes(1);
  });

  it('reports a different exact SHA as stale while preserving the known publication', async () => {
    const upstream = 'c'.repeat(40);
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
    ['HEAD or a similar branch without exact main', () => gitResponse(advertisement(`${revision} HEAD\n`, `${revision} refs/heads/main-alternate\n`))],
    ['duplicate main', () => gitResponse(advertisement(`${revision} refs/heads/main\n`, `${revision} refs/heads/main\n`))],
    ['zero object ID', () => gitResponse(advertisement(`${'0'.repeat(40)} refs/heads/main\n`))],
    ['malformed bytes', () => gitResponse(Uint8Array.of(0xff, 0xff, 0xff, 0xff))],
    ['truncated final flush', () => gitResponse(advertisement(`${revision} refs/heads/main\n`).slice(0, -1))],
    ['data after final flush', () => gitResponse(advertisement(`${revision} refs/heads/main\n`) + '0000')],
    ['wrong service', () => gitResponse(packet('# service=git-receive-pack\n') + '0000' + packet(`${revision} refs/heads/main\n`) + '0000')],
    ['non-Git media type', () => gitResponse(advertisement(`${revision} refs/heads/main\n`), { 'content-type': 'text/html' })],
  ])('rejects an unverified advertisement with %s', async (_failure, respond) => {
    const send = vi.fn(async () => respond());
    expect(await readServingSnapshot(published(), { send, now })).toEqual({ ...serving, observedAt: at,
      freshness: { status: 'unknown', reason: 'invalid-response', checkedAt: at, source: null } });
    expect(send).toHaveBeenCalledTimes(1);
  });

  it.each([
    ['http-refused', () => new Response('private detail', { status: 503 })],
    ['redirect-refused', () => new Response(null, { status: 302, headers: { Location: 'https://other.example/source' } })],
    ['transport', () => { throw new Error('private detail'); }],
  ])('preserves the known publication and reports upstream %s as unknown', async (reason, respond) => {
    const send = vi.fn(async () => respond());
    expect(await readServingSnapshot(published(), { send, now })).toEqual({ ...serving, observedAt: at,
      freshness: { status: 'unknown', reason, checkedAt: at, source: null } });
    expect(send).toHaveBeenCalledTimes(1);
  });

  it.each([true, false])('cancels an oversized response (declared length %s)', async advertised => {
    const maximumBytes = 64 * 1024;
    const cancel = vi.fn();
    const pull = vi.fn((controller: ReadableStreamDefaultController<Uint8Array>) => {
      controller.enqueue(new Uint8Array(maximumBytes + 1));
    });
    const body = new ReadableStream({ pull, cancel }, { highWaterMark: 0 });
    const headers: Record<string, string> = advertised ? { 'content-length': String(maximumBytes + 1) } : {};
    const send = async () => gitResponse(body, headers);
    expect(await readServingSnapshot(published(), { send, now })).toMatchObject({
      freshness: { status: 'unknown', reason: 'response-too-large', source: null },
    });
    expect(pull).toHaveBeenCalledTimes(advertised ? 0 : 1);
    expect(cancel).toHaveBeenCalledTimes(1);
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

  it('applies the three-second deadline even after headers and cancels a stalled response stream', async () => {
    const cancel = vi.fn();
    const source = new ReadableStream({
      pull: () => new Promise<void>(() => {}),
      cancel,
    });
    const send = vi.fn<SourceHeadSend>(async () => gitResponse(source));
    vi.useFakeTimers();
    try {
      const result = readServingSnapshot(published(), { send, now });
      await vi.advanceTimersByTimeAsync(2999);
      expect(send.mock.calls[0]?.[1].signal?.aborted).toBe(false);
      await vi.advanceTimersByTimeAsync(1);
      expect(await result).toEqual({ ...serving, observedAt: at,
        freshness: { status: 'unknown', reason: 'timeout', checkedAt: at, source: null } });
      expect(send.mock.calls[0]?.[1].signal?.aborted).toBe(true);
      expect(cancel).toHaveBeenCalledTimes(1);
    } finally {
      vi.useRealTimers();
    }
  });

  it('retains the original successful observation time and never reuses an expired observation after failure', async () => {
    const send = vi.fn()
      .mockResolvedValueOnce(sourceHead())
      .mockResolvedValueOnce(sourceHead('c'.repeat(40)))
      .mockResolvedValueOnce(new Response(null, { status: 503 }));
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
      const unavailable = '2026-12-03T16:02:00.000Z';
      expect(await readServingSnapshot(published(), { now: () => new Date(unavailable) })).toMatchObject({
        observedAt: unavailable, freshness: { checkedAt: unavailable, status: 'unknown', source: null },
      });
      expect(send).toHaveBeenCalledTimes(3);
    } finally {
      vi.unstubAllGlobals();
    }
  });
});
