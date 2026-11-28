import { createHash } from 'node:crypto';
import { mkdtemp, rm } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { build } from 'esbuild';
import { Miniflare } from 'miniflare';
import { expect, it } from 'vitest';
import { GazettePartThreeLookup } from '../src/corpora/gazette-part-three';

it.skipIf(process.env.CIVICSIGNAL_WORKERD_TESTS !== '1')('looks up Part III on the verified R2 head and retains the last verified issue', async () => {
  const directory = await mkdtemp(join(tmpdir(), 'civicsignal-part-three-provider-'));
  const bundle = await build({ stdin: { resolveDir: process.cwd(), contents: `
    import { partThreeCitation } from './services/gazette/part-three';
    export default { fetch: (request, env) => partThreeCitation(request, env.ARCHIVE) };
  ` }, bundle: true, format: 'esm', platform: 'browser', target: 'es2022', external: ['cloudflare:*', 'node:*'], write: false });
  const worker = bundle.outputFiles?.[0];
  if (!worker) throw new Error('The Gazette provider fixture did not bundle.');
  const name = 'gazette-citation-provider';
  const mf = new Miniflare({ telemetry: { enabled: false }, unsafeDevRegistryPath: join(directory, 'registry'),
    resourcePersistencePath: join(directory, 'state'), workers: [{ config: {
      name, compatibilityDate: '2026-10-22', compatibilityFlags: ['nodejs_compat'],
      env: { ARCHIVE: { type: 'r2', name: 'local-gazette-archive', dev: { remote: false } } },
      manifest: { mainModule: 'worker.js', modules: { 'worker.js': { type: 'esm', contents: worker.text } } },
    } }] });
  try {
    const bucket = await mf.getR2Bucket('ARCHIVE', name);
    const base = 'weekly/gazette';
    const hash = 'a'.repeat(64);
    const state = { key: `${base}/manifests/${hash}.json`, sha256: hash, bytes: 8 };
    const scheduledTime = 1795878000000;
    const instanceId = `gazette-${scheduledTime}`;
    const receiptKey = `${base}/runs/${instanceId}.json`;
    const head = { scheduledTime, instanceId, receiptKey, status: 'complete', state };
    const issue = { part: 'III', volume: 48, number: 1, publicationDate: '2026-04-10', nominalVolumeYear: 2025,
      pdfUrl: 'https://gazette.gc.ca/rp-pr/p3/2025/g3-04801.pdf', pdfSha256: '6'.repeat(64),
      indexUrls: { en: 'https://gazette.gc.ca/rp-pr/p3/2025/index-eng.html', fr: 'https://gazette.gc.ca/rp-pr/p3/2025/index-fra.html' } };
    const record = { statuteYear: 2025, chapter: 2, editions: {
      en: { title: 'One Canadian Economy Act', citation: 'S.C. 2025, c. 2', justiceUrl: 'https://laws-lois.justice.gc.ca/eng/AnnualStatutes/2025_2' },
      fr: { title: 'Loi sur l’unité de l’économie canadienne', citation: 'L.C. 2025, ch. 2', justiceUrl: 'https://laws-lois.justice.gc.ca/fra/LoisAnnuelles/2025_2' },
    } };
    const publication = { manifest: 'part-three/latest.json', manifestSha256: 'b'.repeat(64), issue, chapters: 1, sources: 5 };
    const publish = async (partThree: unknown) => {
      const bytes = Buffer.from(JSON.stringify({ partThree }));
      const sha256 = createHash('sha256').update(bytes).digest('hex');
      const key = `${base}/reports/${sha256}.json`;
      await bucket.put(key, bytes);
      await bucket.put(receiptKey, JSON.stringify({ ...head, schemaVersion: 1, report: { key, sha256, bytes: bytes.length } }));
      return { key, bytes };
    };
    const url = 'https://gazette.internal/part-iii/citation?statuteYear=2025&chapter=2';
    expect((await mf.dispatchFetch(url)).status).toBe(503);
    await bucket.put(`${base}/latest-complete.json`, JSON.stringify(head));
    await publish({ complete: true, status: 'unchanged', publication });
    expect((await mf.dispatchFetch(url)).status).toBe(503);
    const current = { ...publication, records: [record] };
    await publish({ complete: true, status: 'unchanged', publication: current });
    const match = await mf.dispatchFetch(url);
    expect(match.status).toBe(200);
    expect(GazettePartThreeLookup.parse(await match.json())).toEqual({ issue, record });
    expect((await mf.dispatchFetch(url.replace('chapter=2', 'chapter=3'))).status).toBe(404);
    expect((await mf.dispatchFetch(`${url}&chapter=2`)).status).toBe(400);

    const last = await publish({ complete: false, status: 'degraded', reason: 'Fixture publisher failure', lastVerified: current });
    expect(await (await mf.dispatchFetch(url)).json()).toEqual({ issue, record });
    await bucket.put(last.key, Buffer.alloc(last.bytes.length, 32));
    expect((await mf.dispatchFetch(url)).status).toBe(503);
  } finally {
    await mf.dispose();
    await rm(directory, { recursive: true, force: true });
  }
}, 20_000);
