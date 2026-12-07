import { describe, expect, it } from 'vitest';
import { headWithRateLimitRetry, sourceHeadRetryDelay, SourceHeadError,
  SOURCE_HEAD_RATE_LIMIT_MAX_WAIT_MS } from '../src/ingest/source-head';
import { sourceHeaders } from '../services/snapshot/qualification-source';

const now = 1_796_000_000_000;
const rateLimited = (reset?: number) => new SourceHeadError('primary-rate-limit', 403,
  { remaining: 0, limit: 60, ...(reset === undefined ? {} : { reset }) });

describe('authenticated source head', () => {
  it('sends a bearer token only when one is configured', () => {
    expect(sourceHeaders('secret-token')).toMatchObject({ authorization: 'Bearer secret-token' });
    expect(sourceHeaders()).not.toHaveProperty('authorization');
    expect(sourceHeaders(undefined)).toMatchObject({ accept: 'application/vnd.github+json' });
  });
});

describe('primary rate limit retry', () => {
  it('waits until reset plus bounded jitter, then retries', async () => {
    const reset = Math.floor(now / 1000) + 120;
    const sleeps: { name: string; ms: number }[] = [];
    let calls = 0;
    const result = await headWithRateLimitRetry(async () => {
      calls++;
      if (calls === 1) throw rateLimited(reset);
      return 'revision';
    }, async (name, ms) => { sleeps.push({ name, ms }); }, { now: () => now, jitter: () => 5_000 });
    expect(result).toBe('revision');
    expect(calls).toBe(2);
    expect(sleeps).toHaveLength(1);
    expect(sleeps[0]?.name).toContain('rate limit');
    expect(sleeps[0]?.ms).toBe(125_000);
  });

  it('fails with the same code after the bounded attempts', async () => {
    const sleeps: number[] = [];
    let calls = 0;
    await expect(headWithRateLimitRetry(async () => {
      calls++;
      throw rateLimited(Math.floor(now / 1000) + 60);
    }, async (_name, ms) => { sleeps.push(ms); }, { now: () => now, jitter: () => 0 }))
      .rejects.toMatchObject({ code: 'primary-rate-limit', status: 403 });
    expect(calls).toBe(3);
    expect(sleeps).toEqual([60_000, 60_000]);
  });

  it('does not retry an ordinary 403', async () => {
    const sleeps: number[] = [];
    let calls = 0;
    await expect(headWithRateLimitRetry(async () => {
      calls++;
      throw new SourceHeadError('http-refused', 403, { remaining: 42, reset: Math.floor(now / 1000) + 60 });
    }, async (_name, ms) => { sleeps.push(ms); }, { now: () => now })).rejects.toMatchObject({ code: 'http-refused' });
    expect(calls).toBe(1);
    expect(sleeps).toEqual([]);
  });

  it('does not retry a rate limit without a reset', async () => {
    let calls = 0;
    await expect(headWithRateLimitRetry(async () => { calls++; throw rateLimited(); },
      async () => { throw new Error('must not sleep'); }, { now: () => now }))
      .rejects.toMatchObject({ code: 'primary-rate-limit' });
    expect(calls).toBe(1);
  });

  it('caps the wait and treats a past reset as one second', () => {
    expect(sourceHeadRetryDelay(rateLimited(Math.floor(now / 1000) + 10_000), now, 0))
      .toBe(SOURCE_HEAD_RATE_LIMIT_MAX_WAIT_MS);
    expect(sourceHeadRetryDelay(rateLimited(Math.floor(now / 1000) - 10), now, 0)).toBe(1_000);
    expect(sourceHeadRetryDelay(new SourceHeadError('timeout'), now, 0)).toBe(-1);
  });
});
