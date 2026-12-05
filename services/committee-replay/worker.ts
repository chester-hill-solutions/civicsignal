import { Container, getContainer } from '@cloudflare/containers';
import { WorkflowEntrypoint, type WorkflowEvent, type WorkflowStep } from 'cloudflare:workers';
import { z } from 'zod';
import { textSha256 } from '../../src/corpora/text-store';
import { bytesFor, immutableText, refSchema } from '../federal-register/inventory';
import { archiveGateway, occurrence, runArchiveRefresh } from '../weekly-archive/refresh';
import { BASE, noticesPayload, noticesReport, payload, replayReport } from './schema';

export { ContainerProxy } from '@cloudflare/containers';

const noticesBase = 'weekly/committee-notices';
const chunkLimit = 16 * 1024 ** 2;
type Params = z.infer<typeof payload>;

interface Env {
  ARCHIVE: R2Bucket;
  RUNTIME: DurableObjectNamespace<CommitteeReplayRuntime>;
}
type Runtime = { fetch(input: string, init?: RequestInit): Promise<Response>; destroy(): Promise<void> };

const instance = ({ scheduledTime }: { scheduledTime: number }) => `committee-replay-${scheduledTime}`;

/** Notices keys are occurrence-scoped: state/head are mutable, objects and inventories content-addressed. */
const noticesGateway = async (request: Request, env: { ARCHIVE: R2Bucket }) => {
  const key = new URL(request.url).pathname.slice(1);
  if (!key.startsWith(noticesBase + '/')) return new Response(null, { status: 404 });
  const match = /^(committee-notices-\d+)\/(state\.json|latest\.json|sources\/objects\/([a-f0-9]{64})|sources\/inventories\/committee-notices\/([a-f0-9]{64})\.json)$/u
    .exec(key.slice(noticesBase.length + 1));
  if (!match) return new Response(null, { status: 404 });
  if (request.method === 'GET') {
    const object = await env.ARCHIVE.get(key);
    return object ? new Response(object.body, { headers: { 'Content-Length': String(object.size) } }) : new Response(null, { status: 404 });
  }
  if (request.method !== 'PUT') return new Response(null, { status: 405 });
  const bytes = Number(request.headers.get('Content-Length'));
  if (!Number.isInteger(bytes) || bytes <= 0 || bytes > chunkLimit) return new Response(null, { status: 413 });
  const body = new Uint8Array(await request.arrayBuffer());
  if (body.length !== bytes) return new Response(null, { status: 422 });
  const sha256 = match[3] ?? match[4];
  if (sha256) {
    if (await textSha256(body) !== sha256) return new Response(null, { status: 422 });
    const object = await env.ARCHIVE.put(key, body, { sha256, onlyIf: { etagDoesNotMatch: '*' } });
    if (!object) await bytesFor(env.ARCHIVE, { key, sha256, bytes });
    return new Response(null, { status: object ? 201 : 200 });
  }
  await env.ARCHIVE.put(key, body);
  return new Response(null, { status: 201 });
};

const progress = z.discriminatedUnion('status', [
  z.object({ status: z.literal('empty') }),
  z.object({ status: z.literal('running'), instanceId: z.string() }),
  z.object({ status: z.literal('failed'), instanceId: z.string(), reason: z.string().max(2600), report: refSchema.optional() }),
  z.object({ status: z.literal('complete'), instanceId: z.string(), report: refSchema }),
]);

export class CommitteeReplayRuntime extends Container<Env> {
  defaultPort = 8080;
  pingEndpoint = 'localhost/health';
  sleepAfter = '10m';
  enableInternet = true;
}
CommitteeReplayRuntime.outboundByHost = {
  'archive.committee-replay.internal': (request: Request, env: { ARCHIVE: R2Bucket }) =>
    new URL(request.url).pathname.startsWith('/' + noticesBase + '/')
      ? noticesGateway(request, env) : archiveGateway([BASE])(request, env),
};

async function runNotices(step: WorkflowStep, env: Env, runtime: Runtime, params: z.infer<typeof noticesPayload>) {
  const instanceId = instance(params);
  const request = { ...params, instanceId };
  const start = async () => {
    const response = await runtime.fetch('http://runtime/start', {
      method: 'POST', headers: { 'Content-Type': 'application/json' },
      body: new TextEncoder().encode(JSON.stringify(request)),
    });
    if (!response.ok) throw new Error(`The notices container returned HTTP ${response.status}: ${(await response.text()).slice(0, 250)}`);
  };
  await step.do('start the notices acquisition container', start);
  let result: Exclude<z.infer<typeof progress>, { status: 'empty' | 'running' }> | undefined;
  for (let poll = 0; poll < 90; poll++) {
    if (poll) await step.sleep(`wait for the notices container ${poll}`, '20 seconds');
    const observation = await step.do(`inspect the notices container ${poll}`, async () => {
      const response = await runtime.fetch('http://runtime/status');
      if (!response.ok) throw new Error('Could not read the notices container status.');
      const status = progress.parse(await response.json());
      if (status.status === 'empty') await start();
      else if (status.instanceId !== instanceId) throw new Error('The notices container reports a different occurrence.');
      return status;
    });
    if (observation.status === 'complete' || observation.status === 'failed') { result = observation; break; }
  }
  await step.do('release the notices acquisition container', () => runtime.destroy());
  const finished = result ?? { status: 'failed' as const, reason: 'The notices refresh exceeded the observation window.' };
  return step.do('verify the notices result and retain the occurrence receipt', async () => {
    const receiptKey = `${BASE}/runs/${instanceId}.json`;
    if (finished.status === 'failed') {
      const pointer = { instanceId, scheduledTime: params.scheduledTime, status: 'degraded' as const, receiptKey, reason: finished.reason };
      await immutableText(env.ARCHIVE, receiptKey, JSON.stringify({ schemaVersion: 1, ...pointer }), 'application/json');
      return pointer;
    }
    const report = finished.report;
    if (report.key !== `${BASE}/reports/${report.sha256}.json`) throw new Error('Unexpected notices report key.');
    const readback = JSON.parse(new TextDecoder().decode(await bytesFor(env.ARCHIVE, report)));
    noticesReport.parse(readback);
    const pointer = { instanceId, scheduledTime: params.scheduledTime, status: 'complete' as const, receiptKey, report };
    await immutableText(env.ARCHIVE, receiptKey, JSON.stringify({ schemaVersion: 1, ...pointer }), 'application/json');
    return pointer;
  });
}

export class CommitteeReplay extends WorkflowEntrypoint<Env, Params> {
  async run(event: WorkflowEvent<Params>, step: WorkflowStep) {
    const params = payload.parse(event.payload);
    const id = instance(params);
    if (event.instanceId !== id) throw new Error('Unexpected committee replay occurrence.');
    if (params.mode === 'notices') {
      return runNotices(step, this.env, getContainer(this.env.RUNTIME, id), params);
    }
    return runArchiveRefresh(step, this.env.ARCHIVE, getContainer(this.env.RUNTIME, id), params, {
      id: instance, base: BASE, label: 'committee archive replay',
      schema: z.object({ scheduledTime: occurrence, mode: z.literal('replay').optional() }),
      report: replayReport, maxPolls: 1080,
    });
  }
}

export default {} satisfies ExportedHandler<Env>;
