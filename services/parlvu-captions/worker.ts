/**
 * ParlVu caption capture worker.
 *
 * One implementation of capture (services/parlvu-captions/capture.ts), two
 * triggers:
 * - `scheduled`: weekdays in the sitting band; discovers today's ParlVu events
 *   and starts a live workflow each. This is the "nobody watching" path.
 * - `POST /capture`: bearer-gated ops trigger for a backfill or a replay.
 *
 * It deliberately serves no transcript: the read surface belongs to the
 * surface team and reads D1/R2 directly (docs/parlvu/06-captions.md).
 */
import { WorkflowEntrypoint, type WorkflowEvent, type WorkflowStep } from 'cloudflare:workers';
import { z } from 'zod';
import { captureDeps, captureStep, coverage, readRun, startRun, torontoLocalEpoch, type CaptureEnv, type RunMode } from './capture';
import { expectedAtFor, recordCaptureHeartbeat, type CaptureHeartbeatOutcome } from './heartbeat';
import { pruneExpiredTranscripts } from './retention';
import { captureOrder, fetchTodayEvents, inSittingWindow, torontoClock } from './schedule';

const params = z.object({
  eventId: z.string().regex(/^\d+$/u),
  eventDate: z.string().regex(/^\d{4}-\d{2}-\d{2}$/u),
  track: z.enum(['fl', 'en', 'fr']).default('fl'),
  mode: z.enum(['backfill', 'live']).default('backfill'),
});
type Params = z.infer<typeof params>;

interface Env extends CaptureEnv {
  CAPTURE: Workflow<Params>;
  CAPTIONS_TRIGGER?: string;
  CAPTIONS_MAX_LIVE?: string;
  /** pipeline-control ledger (outcome rows only; pipeline_heartbeats is not written here). */
  PIPELINE_LEDGER_DB?: D1Database;
}

const LIVE_STEP_MS = 4 * 60_000;
const LIVE_POLL_MS = 10_000;
const BACKFILL_BATCH = 120;

async function sleep(ms: number) {
  await new Promise((resolve) => setTimeout(resolve, ms));
}

/**
 * The one ASR kill switch. There is one ASR path, so a second ASR-specific
 * flag would be the same switch under another name; PARLVU_CAPTIONS gates the
 * cron, the ops triggers and startRun.
 */
function captureEnabled(env: Env): boolean {
  return env.PARLVU_CAPTIONS === 'on';
}

export class CaptionCapture extends WorkflowEntrypoint<Env, Params> {
  async run(event: WorkflowEvent<Params>, step: WorkflowStep) {
    const input = params.parse(event.payload);
    const deps = captureDeps(this.env);
    const stored = await step.do('start', async () => {
      // Opportunistic, bounded retention: a capture start already touches this
      // store, so expired transcript text is pruned here too.
      await pruneExpiredTranscripts(this.env);
      return startRun(this.env, {
        contentEntityId: input.eventId,
        eventDate: input.eventDate,
        track: input.track,
        mode: input.mode,
      }, deps);
    });

    const closeAt = torontoLocalEpoch(`${input.eventDate}T20:45:00`);
    let published = 0;
    let done = false;

    for (let slice = 0; slice < 90 && !done; slice++) {
      const result = await step.do(`capture-${slice}`, {
        retries: { limit: 2, delay: '10 seconds', backoff: 'linear' },
        timeout: '10 minutes',
      }, async () => {
        const started = Date.now();
        let stepPublished = 0;
        let stepDone = false;
        let lastSequence: number | null = stored.lastSequence;
        let error: string | null = null;
        const budgetMs = input.mode === 'live' ? LIVE_STEP_MS : 60_000;
        while (Date.now() - started < budgetMs) {
          const outcome = await captureStep(this.env, stored.id, {
            limit: input.mode === 'live' ? 40 : BACKFILL_BATCH,
            live: input.mode === 'live',
            concurrency: 5,
          }, deps);
          stepPublished += outcome.published;
          lastSequence = outcome.lastSequence;
          error = outcome.error;
          if (outcome.done) { stepDone = true; break; }
          if (outcome.failed > 0) break;
          if (input.mode !== 'live') break;
          await sleep(LIVE_POLL_MS);
        }
        const current = await readRun(this.env, stored.id);
        return { published: stepPublished, done: stepDone, error, lastSequence, status: current?.status ?? 'running' };
      });

      published += result.published;
      done = result.done || result.status === 'complete';
      if (input.mode === 'live') {
        if (Date.now() > closeAt) break;
        if (!done) await step.sleep(`pause-${slice}`, '5 seconds');
      }
    }

    const final = await coverage(this.env, stored.id);
    return {
      runId: stored.id,
      mode: input.mode,
      published,
      done,
      segments: final?.segments ?? 0,
      audioMs: final?.audioMs ?? 0,
      speechMs: final?.speechMs ?? 0,
      publishedThroughMs: final?.publishedThroughMs ?? 0,
      firstPublishedAt: final?.firstPublishedAt ?? null,
      vttKey: final?.run.vttKey ?? null,
    };
  }
}

function authorized(request: Request, env: Env): boolean {
  const header = request.headers.get('authorization') ?? '';
  const token = header.startsWith('Bearer ') ? header.slice(7) : '';
  return Boolean(env.CAPTIONS_TRIGGER) && token === env.CAPTIONS_TRIGGER;
}

/** Returns the refusal for a request, or null when it may proceed. */
function deny(request: Request, url: URL, env: Env): Response | null {
  if (!authorized(request, env)) return new Response('forbidden', { status: 403 });
  // Ops triggers honor the same kill switch as the cron: with capture off,
  // neither endpoint may create a Workflow.
  if (request.method === 'POST' && (url.pathname === '/capture' || url.pathname === '/capture-day')
    && !captureEnabled(env)) {
    return Response.json({ error: 'ParlVu caption capture is disabled (PARLVU_CAPTIONS).' }, { status: 503 });
  }
  return null;
}

async function trigger(env: Env, input: Params): Promise<{ id: string; created: boolean; state: string }> {
  // Workflow instance ids allow letters, digits and dashes only.
  const stable = `${input.eventDate}-${input.eventId}-${input.track}`;
  // One live writer per run: a fresh run row means another instance is on it.
  // A stale one (5 minutes without progress) is a crash and may be replaced.
  try {
    const row = await env.CAPTIONS_DB.prepare('SELECT status, updated_at FROM caption_run WHERE id = ?')
      .bind(`${input.eventId}:${input.eventDate}:${input.track}`)
      .first<{ status: string; updated_at: number }>();
    if (row?.status === 'complete') return { id: stable, created: false, state: 'complete' };
    // A bounded capture failure is terminal for the day; an operator resets it.
    if (row?.status === 'failed') return { id: stable, created: false, state: 'failed' };
    if (row && (row.status === 'running' || row.status === 'pending') && Date.now() - row.updated_at < 300_000) {
      return { id: stable, created: false, state: 'capturing' };
    }
  } catch {
    // No run row yet.
  }
  try {
    const existing = await env.CAPTURE.get(stable);
    const status = await existing.status();
    if (!['errored', 'terminated', 'complete'].includes(status.status)) {
      return { id: stable, created: false, state: status.status };
    }
    if (status.status === 'complete') return { id: stable, created: false, state: 'complete' };
  } catch {
    // No instance yet for this event.
  }
  // A failed attempt before the stream exists retries in a 5-minute bucket: the
  // next cron tick after the stream comes up, not fifteen minutes later.
  const id = `${stable}-${Math.floor(Date.now() / 300_000)}`;
  try {
    const instance = await env.CAPTURE.create({ id, params: input });
    return { id: instance.id, created: true, state: 'queued' };
  } catch (error) {
    return { id, created: false, state: `create-failed: ${error instanceof Error ? error.message : 'unknown'}` };
  }
}

export default {
  async scheduled(event: ScheduledController, env: Env) {
    // The ledger identity is the 5-minute cron bucket, not the dispatch time.
    const expectedAt = expectedAtFor(event.scheduledTime);
    // Retention is not capture: it runs on every tick, before the sitting
    // window and the kill switch, and never throws into the cron path.
    await pruneExpiredTranscripts(env);
    if (!captureEnabled(env)) {
      console.log(JSON.stringify({ at: 'parlvu-captions/cron', skip: 'capture-disabled' }));
      await recordCaptureHeartbeat(env.PIPELINE_LEDGER_DB, { expectedAt, outcome: 'skipped', reason: 'capture-disabled' });
      return;
    }
    const now = Date.now();
    if (!inSittingWindow(now)) {
      console.log(JSON.stringify({ at: 'parlvu-captions/cron', skip: 'outside-sitting-window' }));
      await recordCaptureHeartbeat(env.PIPELINE_LEDGER_DB, { expectedAt, outcome: 'skipped', reason: 'outside-sitting-window' });
      return;
    }
    const date = torontoClock(now).date;
    try {
      const { events, source } = await fetchTodayEvents(fetch, date);
      const ordered = captureOrder(events);
      const max = Math.max(1, Number(env.CAPTIONS_MAX_LIVE ?? '6'));
      const started = [];
      for (const event of ordered.slice(0, max)) {
        started.push({ event: event.id, ...(await trigger(env, { eventId: event.id, eventDate: date, track: 'fl', mode: 'live' } satisfies Params)) });
      }
      // A tick with events and no failed trigger really ran; a tick with no
      // events did no work. Partial trigger failure is degraded, never complete.
      const failures = started.filter((entry) => entry.state === 'failed' || entry.state.startsWith('create-failed'));
      const outcome: CaptureHeartbeatOutcome = events.length === 0 ? 'skipped'
        : failures.length === started.length ? 'failed'
          : failures.length > 0 ? 'degraded' : 'complete';
      const reason = events.length === 0 ? 'no-events'
        : outcome === 'failed' ? 'capture-failed'
          : outcome === 'degraded' ? 'capture-partial' : undefined;
      await recordCaptureHeartbeat(env.PIPELINE_LEDGER_DB, { expectedAt, outcome, reason });
      console.log(JSON.stringify({ at: 'parlvu-captions/cron', scheduledTime: event.scheduledTime, date, source, started }));
    } catch (error) {
      await recordCaptureHeartbeat(env.PIPELINE_LEDGER_DB, {
        expectedAt, outcome: 'failed', reason: 'capture-error',
        detail: error instanceof Error ? error.message : 'failed',
      });
      console.error(JSON.stringify({ at: 'parlvu-captions/cron', date, error: error instanceof Error ? error.message : 'failed' }));
      throw error;
    }
  },

  async fetch(request: Request, env: Env): Promise<Response> {
    const url = new URL(request.url);
    if (url.pathname === '/health') return Response.json({ ok: true });
    const refused = deny(request, url, env);
    if (refused) return refused;

    if (url.pathname === '/coverage' && request.method === 'GET') {
      const date = url.searchParams.get('date') ?? torontoClock(Date.now()).date;
      const { events } = await fetchTodayEvents(fetch, date);
      const runs = [];
      for (const event of events) {
        const stored = await readRun(env, `${event.id}:${date}:fl`);
        if (stored) runs.push(await coverage(env, stored.id));
      }
      return Response.json({ date, events, runs });
    }

    if (url.pathname === '/capture' && request.method === 'POST') {
      const parsed = params.safeParse(await request.json().catch(() => null));
      if (!parsed.success) return Response.json({ error: 'invalid capture input' }, { status: 400 });
      return Response.json(await trigger(env, parsed.data));
    }

    if (url.pathname === '/capture-day' && request.method === 'POST') {
      const body = await request.json().catch(() => ({})) as { date?: string; mode?: RunMode; max?: number };
      const date = body.date ?? torontoClock(Date.now()).date;
      const mode: RunMode = body.mode ?? 'backfill';
      const { events } = await fetchTodayEvents(fetch, date);
      const ordered = captureOrder(events).slice(0, body.max ?? events.length);
      const started = [];
      for (const event of ordered) {
        started.push({ event: event.id, ...(await trigger(env, { eventId: event.id, eventDate: date, track: 'fl', mode })) });
      }
      return Response.json({ date, mode, started });
    }

    return new Response('not found', { status: 404 });
  },
} satisfies ExportedHandler<Env>;