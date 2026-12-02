import { createHash } from 'node:crypto';
import type { WorkflowStep } from 'cloudflare:workers';
import { expect, it, vi } from 'vitest';
import { z } from 'zod';
import { refSchema } from '../services/federal-register/inventory';
import { runArchiveRefresh } from '../services/weekly-archive/refresh';

const base = 'weekly/library-fixture';

function objectRef(folder: string, body: string) {
  const sha256 = createHash('sha256').update(body).digest('hex');
  return { key: `${base}/${folder}/${sha256}.json`, sha256, bytes: Buffer.byteLength(body) };
}

it('preserves the archive head when a completed report names a different workspace', async () => {
  const previousBody = '{"workspace":"previous"}';
  const previous = objectRef('manifests', previousBody);
  const claimed = objectRef('manifests', '{"workspace":"claimed"}');
  const actualBody = '{"workspace":"actual"}';
  const actual = objectRef('manifests', actualBody);
  const reportBody = JSON.stringify({ complete: true, workspace: claimed });
  const report = objectRef('reports', reportBody);
  const id = ({ scheduledTime }: { scheduledTime: number }) => `library-${scheduledTime}`;
  const receiptKey = `${base}/runs/library-1.json`;
  const head = JSON.stringify({ instanceId: 'library-1', scheduledTime: 1, receiptKey, status: 'complete', state: previous });
  const objects = new Map([
    [`${base}/latest-complete.json`, head], [previous.key, previousBody], [actual.key, actualBody],
    [claimed.key, '{"workspace":"claimed"}'], [report.key, reportBody],
  ]);
  const put = vi.fn();
  const bucket = {
    put,
    async get(key: string) {
      const body = objects.get(key);
      if (body === undefined) return null;
      const bytes = new TextEncoder().encode(body);
      return { etag: key, size: bytes.length, json: async () => JSON.parse(body), arrayBuffer: async () => bytes.buffer };
    },
  };
  const step = { do: (_name: string, run: () => unknown) => run() };
  const destroy = vi.fn(async () => {});
  const runtime = {
    destroy,
    async fetch(url: string, init?: RequestInit) {
      if (url.endsWith('/start')) {
        const request = new Request(url, init);
        expect(request.headers.get('Content-Type')).toBe('application/json');
        expect(await request.json()).toEqual({ instanceId: 'library-2', scheduledTime: 2, inputState: previous });
        return new Response(null, { status: 202 });
      }
      return Response.json({ status: 'complete', instanceId: 'library-2', report, state: actual });
    },
  };
  await expect(runArchiveRefresh(step as unknown as WorkflowStep, bucket as unknown as R2Bucket, runtime, { scheduledTime: 2 }, {
    id, base, label: 'Library summaries', schema: z.object({ scheduledTime: z.number() }),
    report: z.object({ complete: z.literal(true), workspace: refSchema }), verifyReportWorkspace: true,
  })).rejects.toThrow('The Library summaries report pins a different workspace.');
  expect(put).not.toHaveBeenCalled();
  expect(destroy).toHaveBeenCalledOnce();
});

it('writes an advisory ledger row after a verified receipt', async () => {
  const previousBody = '{"workspace":"previous"}';
  const previous = objectRef('manifests', previousBody);
  const actualBody = '{"workspace":"actual"}';
  const actual = objectRef('manifests', actualBody);
  const reportBody = JSON.stringify({ complete: true, workspace: actual });
  const report = objectRef('reports', reportBody);
  const id = ({ scheduledTime }: { scheduledTime: number }) => `library-${scheduledTime}`;
  const receiptKey = `${base}/runs/library-3.json`;
  const head = JSON.stringify({ instanceId: 'library-2', scheduledTime: 2, receiptKey: `${base}/runs/library-2.json`, status: 'complete', state: previous });
  const objects = new Map([
    [`${base}/latest-complete.json`, head], [previous.key, previousBody], [actual.key, actualBody], [report.key, reportBody],
  ]);
  const put = vi.fn(async (_key: string, _body?: unknown) => ({}));
  const bucket = {
    put,
    async get(key: string) {
      const body = objects.get(key);
      if (body === undefined) return null;
      const bytes = new TextEncoder().encode(body);
      return { etag: key, size: bytes.length, json: async () => JSON.parse(body), arrayBuffer: async () => bytes.buffer };
    },
  };
  const step = { do: (_name: string, run: () => unknown) => run() };
  const runtime = {
    destroy: vi.fn(async () => {}),
    async fetch(url: string) {
      if (url.endsWith('/start')) return new Response(null, { status: 202 });
      return Response.json({ status: 'complete', instanceId: 'library-3', report, state: actual });
    },
  };
  const pointer = await runArchiveRefresh(step as unknown as WorkflowStep, bucket as unknown as R2Bucket, runtime, { scheduledTime: 3 }, {
    id, base, label: 'Library summaries', schema: z.object({ scheduledTime: z.number() }),
    report: z.object({ complete: z.literal(true), workspace: refSchema }), verifyReportWorkspace: true,
  });
  expect(pointer.status).toBe('complete');
  const ledger = put.mock.calls.find(([key]) => key === 'weekly/ledger/library-3.json');
  expect(ledger).toBeDefined();
  expect(JSON.parse(String(ledger?.[1]))).toMatchObject({
    service: 'Library summaries', instanceId: 'library-3', status: 'complete', receiptKey,
  });
});

it('cold-starts a collection with no previous workspace or bootstrap', async () => {
  const actualBody = '{"workspace":"first"}';
  const actual = objectRef('manifests', actualBody);
  const reportBody = JSON.stringify({ complete: true, workspace: actual });
  const report = objectRef('reports', reportBody);
  const id = ({ scheduledTime }: { scheduledTime: number }) => `library-${scheduledTime}`;
  const objects = new Map([[actual.key, actualBody], [report.key, reportBody]]);
  const put = vi.fn(async (_key: string, _body?: unknown) => ({}));
  const bucket = {
    put,
    async get(key: string) {
      const body = objects.get(key);
      if (body === undefined) return null;
      const bytes = new TextEncoder().encode(body);
      return { etag: key, size: bytes.length, json: async () => JSON.parse(body), arrayBuffer: async () => bytes.buffer };
    },
  };
  const step = { do: (_name: string, run: () => unknown) => run() };
  const runtime = {
    destroy: vi.fn(async () => {}),
    async fetch(url: string, init?: RequestInit) {
      if (url.endsWith('/start')) {
        expect(await new Request(url, init).json()).toMatchObject({ instanceId: 'library-4', inputState: null });
        return new Response(null, { status: 202 });
      }
      return Response.json({ status: 'complete', instanceId: 'library-4', report, state: actual });
    },
  };
  const pointer = await runArchiveRefresh(step as unknown as WorkflowStep, bucket as unknown as R2Bucket, runtime, { scheduledTime: 4 }, {
    id, base, label: 'Library summaries', schema: z.object({ scheduledTime: z.number() }),
    report: z.object({ complete: z.literal(true), workspace: refSchema }), verifyReportWorkspace: true, coldStart: true,
  });
  expect(pointer.status).toBe('complete');
});

it('still refuses a cold start when the service has not opted in', async () => {
  const bucket = { put: vi.fn(), async get() { return null; } };
  const step = { do: (_name: string, run: () => unknown) => run() };
  const runtime = { destroy: vi.fn(async () => {}), async fetch() { return new Response(null, { status: 202 }); } };
  await expect(runArchiveRefresh(step as unknown as WorkflowStep, bucket as unknown as R2Bucket, runtime, { scheduledTime: 5 }, {
    id: ({ scheduledTime }: { scheduledTime: number }) => `library-${scheduledTime}`, base, label: 'Library summaries',
    schema: z.object({ scheduledTime: z.number() }), report: z.object({ complete: z.literal(true) }),
  })).rejects.toThrow('A verified bootstrap manifest is required.');
});
