import { build } from 'esbuild';
import { mkdtemp, rm } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { Miniflare } from 'miniflare';
import { expect, it, vi } from 'vitest';

// The scheduled handler is the only place the occurrence identity is minted.
// Cloudflare delivers cron events with sub-minute jitter, so the fixture
// records the instance id the handler asks the Workflow to create.
const fixture = `
import worker from './services/institution-coverage/worker';
import { WorkflowEntrypoint } from 'cloudflare:workers';

export class StubCoverage extends WorkflowEntrypoint {
  async run(event, step) {
    await step.do('record the occurrence', () => this.env.RECEIPTS.put(
      \`created/\${event.instanceId}.json\`, JSON.stringify(event.payload)));
    return { instanceId: event.instanceId };
  }
}

export default worker;
`;

it.skipIf(process.env.CIVICSIGNAL_WORKERD_TESTS !== '1')(
  'floors a jittered cron delivery to the calendar occurrence the registry renders', async () => {
    const bundle = await build({ stdin: { contents: fixture, resolveDir: process.cwd(), loader: 'ts' }, bundle: true,
      format: 'esm', platform: 'browser', target: 'es2022', external: ['node:*', 'cloudflare:*'], write: false });
    const directory = await mkdtemp(join(tmpdir(), 'institution-coverage-workerd-'));
    const name = 'institution-coverage-local';
    const mf = new Miniflare({ unsafeTriggerHandlers: true, telemetry: { enabled: false },
      unsafeDevRegistryPath: join(directory, 'registry'), resourcePersistencePath: join(directory, 'state'),
      workers: [{ config: { name, compatibilityDate: '2026-10-22', compatibilityFlags: ['nodejs_compat'],
        env: {
          COVERAGE: { type: 'workflow', name: 'coverage', worker: name, exportName: 'StubCoverage' },
          RECEIPTS: { type: 'r2', name: 'receipts', dev: { remote: false } },
        },
        exports: { StubCoverage: { type: 'workflow', name: 'coverage' } },
        manifest: { mainModule: 'worker.js', modules: { 'worker.js': { type: 'esm', contents: bundle.outputFiles[0].text } } },
      } }],
    });
    try {
      const bucket = await mf.getR2Bucket('RECEIPTS', name);
      const address = await mf.ready;
      // A real delivery: the cron minute plus the seconds of dispatch jitter.
      const delivered = Date.parse('2026-12-05T16:00:38Z');
      const occurrence = Date.parse('2026-12-05T16:00:00Z');
      const response = await fetch(new URL(`/cdn-cgi/local/scheduled?cron=0+16+*+*+SAT&time=${delivered}&format=json`, address));
      expect(await response.json()).toMatchObject({ outcome: 'ok' });
      await vi.waitFor(async () => {
        expect(await bucket.get(`created/institution-coverage-${occurrence}.json`)).not.toBeNull();
      }, { timeout: 8000, interval: 250 });
      const receipt = await bucket.get(`created/institution-coverage-${occurrence}.json`);
      expect(await receipt?.json()).toEqual({ scheduledTime: occurrence, mode: 'refresh' });
      expect(await bucket.get(`created/institution-coverage-${delivered}.json`)).toBeNull();
    } finally {
      await mf.dispose();
      await rm(directory, { recursive: true, force: true });
    }
  }, 20000);
