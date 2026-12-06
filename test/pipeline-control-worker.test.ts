import { afterEach, describe, expect, it, vi } from 'vitest';
import { reconcileInstance, type Env } from '../services/pipeline-control/worker';
import type { JobFile } from '../services/pipeline-control/registry';

const job = { target: { service: 'svc', binding: 'B', workflow: 'my-workflow', class: 'C' } } as unknown as JobFile;
const authed = { CF_API_TOKEN: 'token', CF_ACCOUNT_ID: 'acct' } as unknown as Env;

afterEach(() => { vi.unstubAllGlobals(); });

describe('reconcileInstance (exact Workflow-instance GET)', () => {
  it('reports unreachable without credentials and never fetches', async () => {
    const fetchSpy = vi.fn(async () => new Response('{}'));
    vi.stubGlobal('fetch', fetchSpy);
    await expect(reconcileInstance({} as Env, job, 'inst-1')).resolves.toBe('unreachable');
    expect(fetchSpy).not.toHaveBeenCalled();
  });

  it('maps a confirmed 404 to missing and passes status through lowercased', async () => {
    vi.stubGlobal('fetch', vi.fn(async () => new Response('{}', { status: 404 })));
    await expect(reconcileInstance(authed, job, 'inst-1')).resolves.toBe('missing');
    vi.stubGlobal('fetch', vi.fn(async () => Response.json({ result: { status: 'Complete' } })));
    await expect(reconcileInstance(authed, job, 'inst-1')).resolves.toBe('complete');
  });

  it('throws on transport failure so the tick records unreachable-unknown', async () => {
    vi.stubGlobal('fetch', vi.fn(async () => new Response('no', { status: 500 })));
    await expect(reconcileInstance(authed, job, 'inst-1')).rejects.toThrow('HTTP 500');
  });
});
