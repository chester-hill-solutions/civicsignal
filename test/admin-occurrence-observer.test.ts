import { describe, expect, it, vi } from 'vitest';
import { readAdminOverview } from '../src/admin/monitoring';
import { createStagingPublicationObserver } from '../src/admin/occurrence-observer';
import { monitoredStagingPublications } from '../src/admin/publication-monitoring';

const accountId = 'a'.repeat(32);
const token = 'test-only-publications-metadata-token';
const workflow = 'civicsignal-stage-publications';
const cihr = 'cihr-funding-opportunities';
const notices = 'health-canada-notices-of-compliance';
const canadaBuys = 'canadabuys-tender-notices';
const expectedAt = '2026-12-03T14:30:00.000Z';
const scheduledTime = Date.parse(expectedAt);
const checkedAt = '2026-12-03T15:58:00.000Z';
const calendarPath = `/workers/scripts/${workflow}/schedules`;
const instanceId = (collection: string, time: number) => `publication-${collection}-${time}`;
const instancePath = (collection: string, time: number) => `/workflows/${workflow}/instances/${instanceId(collection, time)}`;
const apiBase = `/client/v4/accounts/${accountId}`;

function calendar(modifiedOn: string | null = '2026-12-03T13:45:00.000Z') {
  return Response.json({ success: true, result: { schedules: [
    { cron: '0 17 * * SUN' },
    { cron: '30 14 * * *', created_on: '2026-11-29T14:30:00.000Z', modified_on: modifiedOn },
  ] } });
}

function instance(collection = cihr, time = scheduledTime, overrides: Record<string, unknown> = {}) {
  return Response.json({ success: true, result: {
    params: { collection, scheduledTime: time },
    queued: new Date(time + 2492).toISOString(), end: new Date(time + 34338).toISOString(),
    status: 'complete', trigger: { source: 'binding' },
    ...overrides,
  } });
}

function notFound(message = 'workflows.api.error.instance.not_found') {
  return Response.json({ success: false, errors: [{ code: 10400, message }] }, { status: 404 });
}

function observerFor(response: (path: string, url: URL) => Response | Promise<Response>) {
  const send = vi.fn(async (target: string, init: RequestInit) => {
    const url = new URL(target);
    expect(url.origin).toBe('https://api.cloudflare.com');
    expect(url.pathname.startsWith(apiBase)).toBe(true);
    expect(init).toMatchObject({ method: 'GET', credentials: 'omit', redirect: 'manual' });
    expect(new Headers(init.headers).get('Authorization')).toBe(`Bearer ${token}`);
    expect(init.signal).toBeInstanceOf(AbortSignal);
    const path = url.pathname.slice(apiBase.length);
    if (path.startsWith('/workflows/')) expect(url.search).toBe('?simple=true');
    return response(path, url);
  });
  const observe = createStagingPublicationObserver({ accountId, token, send });
  if (!observe) throw new Error('Test observer configuration was invalid.');
  return { observe, send };
}

const query = {
  collection: cihr, environment: 'staging' as const, checkedAt,
  retainedAttempt: { instanceId: instanceId(cihr, scheduledTime), scheduledTime },
};

describe('Admin publication occurrence observations', () => {
  it('uses a single deployed calendar read and exact parameter-matched native evidence only for the three eligible archive lanes', async () => {
    const { observe, send } = observerFor(path => {
      if (path === calendarPath) return calendar();
      if (path === instancePath(cihr, scheduledTime)) return instance(cihr);
      if (path === instancePath(notices, scheduledTime)) return instance(notices);
      if (path === instancePath(canadaBuys, scheduledTime)) return instance(canadaBuys);
      throw new Error('Unexpected request.');
    });
    const result = await readAdminOverview({ now: new Date(checkedAt), observeOccurrence: observe });
    expect(send).toHaveBeenCalledTimes(4);
    const existingIds = ['FIN-07', 'FIN-13', 'REG-16'];
    const existing = result.pipelines.filter(pipeline => existingIds.includes(pipeline.id));
    expect(existing).toHaveLength(3);
    for (const pipeline of existing) {
      expect(pipeline).toMatchObject({
        schedule: { state: 'verified', expectedAt },
        latestAttempt: { trigger: 'scheduled', finishedAt: '2026-12-03T14:30:34.338Z', status: 'unknown' },
        lastVerifiedArchive: null,
      });
    }
    const expanded = result.pipelines.filter(pipeline => !existingIds.includes(pipeline.id));
    expect(expanded).toHaveLength(monitoredStagingPublications.length - existingIds.length);
    for (const pipeline of expanded) {
      expect(pipeline).toMatchObject({ schedule: { state: 'unknown', expectedAt: null }, latestAttempt: null });
    }
    const additional = monitoredStagingPublications.filter(publication => !existingIds.includes(publication.id));
    for (const publication of additional) {
      await expect(observe({ ...query, collection: publication.collection })).resolves.toBeNull();
    }
    expect(send).toHaveBeenCalledTimes(4);
  });

  it('avoids a repeated metadata read when the R2 pointer is the admitted instance', async () => {
    const { observe, send } = observerFor(path => path === calendarPath ? calendar() : instance());
    const result = await observe(query);
    expect(send).toHaveBeenCalledTimes(2);
    expect(result).toMatchObject({ attempt: { trigger: 'binding' }, schedule: { state: 'found', expectedAt: scheduledTime } });
  });

  it('distinguishes a newer manual attempt and leaves the admitted schedule separately verified', async () => {
    const later = scheduledTime + 30_000;
    const { observe } = observerFor(path => {
      if (path === calendarPath) return calendar();
      if (path === instancePath(cihr, scheduledTime)) return instance();
      return instance(cihr, later, { trigger: { source: 'api' } });
    });
    const result = await observe({ ...query, retainedAttempt: { instanceId: instanceId(cihr, later), scheduledTime: later } });
    expect(result).toMatchObject({
      attempt: { trigger: 'api', scheduledTime: later },
      schedule: { state: 'found', expectedAt: scheduledTime, run: { trigger: 'binding' } },
    });
  });

  it('does not accept an API-triggered instance as schedule evidence even at the exact ID', async () => {
    const { observe } = observerFor(path => {
      if (path === calendarPath) return calendar();
      return instance(path.includes(cihr) ? cihr : notices, scheduledTime, { trigger: { source: 'api' } });
    });
    const { pipelines } = await readAdminOverview({ now: new Date(checkedAt), observeOccurrence: observe });
    expect(pipelines[0]).toMatchObject({ schedule: { state: 'unknown', expectedAt }, latestAttempt: { trigger: 'manual' } });
  });

  it.each([
    ['2026-12-03T15:29:59.999Z', null],
    ['2026-12-03T15:30:00.000Z', { state: 'missing', expectedAt: scheduledTime, instanceId: instanceId(cihr, scheduledTime) }],
  ])('uses an authoritative instance 404 only after the one-hour grace at %s', async (time, expected) => {
    const { observe } = observerFor(path => path === calendarPath ? calendar() : notFound());
    await expect(observe({ ...query, checkedAt: time })).resolves.toEqual({ attempt: null, schedule: expected });
  });

  it.each([
    ['permission denial', () => new Response(null, { status: 403 })],
    ['redirect', () => Response.redirect('https://example.com/untrusted-redirect')],
    ['unrelated 404', () => notFound('workflows.api.error.workflow.not_found')],
    ['unreadable JSON', () => new Response('{')],
    ['oversized metadata', () => new Response('x'.repeat(65 * 1024))],
    ['mismatched payload', () => instance(notices)],
    ['missing finish time', () => instance(cihr, scheduledTime, { end: null })],
    ['finish after observation', () => instance(cihr, scheduledTime, { end: '2026-12-03T18:00:00.000Z' })],
  ])('leaves trigger and absence unknown when an exact read returns %s', async (_label, reply) => {
    const { observe } = observerFor(path => path === calendarPath ? calendar() : reply());
    await expect(observe(query)).resolves.toEqual({ attempt: null, schedule: null });
  });

  it('can verify the trigger for an active run with no end time', async () => {
    const { observe } = observerFor(path => path === calendarPath ? calendar()
      : instance(cihr, scheduledTime, { status: 'running', end: null }));
    expect(await observe(query)).toMatchObject({ attempt: { trigger: 'binding', state: 'running', finishedAt: null },
      schedule: { state: 'found' } });
  });

  it.each([
    ['unreadable calendar', () => new Response(null, { status: 403 })],
    ['unproven prior schedule', () => calendar('2026-12-03T14:16:00.000Z')],
    ['incomplete deployed schedule metadata', () => calendar(null)],
  ])('does not extrapolate a checked-in cron when the provider returns %s', async (_label, reply) => {
    const { observe, send } = observerFor(path => path === calendarPath ? reply() : instance());
    expect(await observe(query)).toMatchObject({ attempt: { trigger: 'binding' }, schedule: null });
    await expect(observe({ ...query, retainedAttempt: null })).resolves.toEqual({ attempt: null, schedule: null });
    expect(send).toHaveBeenCalledTimes(2);
  });

  it('does not look up arbitrary IDs or collections and is disabled without scoped credentials', async () => {
    const { observe, send } = observerFor(path => {
      expect(path).toBe(calendarPath);
      return new Response(null, { status: 403 });
    });
    const disallowed = await observe({ ...query, collection: 'orders-in-council' });
    expect(disallowed).toBeNull();
    expect(send).not.toHaveBeenCalled();
    expect(createStagingPublicationObserver({ accountId, send })).toBeUndefined();
    expect(createStagingPublicationObserver({ accountId: 'invalid/path', token, send })).toBeUndefined();
    expect(createStagingPublicationObserver({ accountId, token: 'secret\r\nOther: header', send })).toBeUndefined();
    const unsafeId = await observe({ ...query, retainedAttempt: { instanceId: '../../../other-resource', scheduledTime } });
    expect(unsafeId).toEqual({ attempt: null, schedule: null });
    expect(send).toHaveBeenCalledOnce();
  });

  it('aborts a stalled provider request and preserves Unknown', async () => {
    vi.useFakeTimers();
    try {
      const send = vi.fn(async (_url: string, init: RequestInit) => new Promise<Response>((_, reject) => {
        init.signal?.addEventListener('abort', () => reject(new Error('Aborted')), { once: true });
      }));
      const observe = createStagingPublicationObserver({ accountId, token, send });
      const pending = observe?.({ ...query, retainedAttempt: null });
      await vi.advanceTimersByTimeAsync(3_000);
      await expect(pending).resolves.toEqual({ attempt: null, schedule: null });
      expect(send).toHaveBeenCalledOnce();
    } finally {
      vi.useRealTimers();
    }
  });
});
