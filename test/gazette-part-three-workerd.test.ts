import { expect, it } from 'vitest';
import { build } from 'esbuild';
import { Miniflare } from 'miniflare';
import { mkdtemp, readFile, rm } from 'node:fs/promises';
import { join } from 'node:path';
import { tmpdir } from 'node:os';
import { prepareWorkspaceKey } from '../src/key-operations';

it.skipIf(process.env.CIVICSIGNAL_WORKERD_TESTS !== '1')('serves a verified Gazette Part III chapter through authenticated Workerd', async () => {
  const bundle = await build({ entryPoints: ['src/index.ts'], bundle: true, format: 'esm', platform: 'browser',
    target: 'es2022', external: ['node:*', 'cloudflare:*'], write: false });
  const directory = await mkdtemp(join(tmpdir(), 'civic-gazette-part-three-workerd-'));
  const name = 'gazette-part-three-preview';
  const privateReader = 'gazette-archive';
  const archive = { issue: { part: 'III', volume: 48, number: 1, nominalVolumeYear: 2025, publicationDate: '2026-04-10',
    pdfUrl: 'https://gazette.gc.ca/rp-pr/p3/2025/g3-04801.pdf', pdfSha256: 'a'.repeat(64),
    indexUrls: { en: 'https://gazette.gc.ca/rp-pr/p3/2025/index-eng.html', fr: 'https://gazette.gc.ca/rp-pr/p3/2025/index-fra.html' } },
  record: { statuteYear: 2025, chapter: 2, editions: {
    en: { title: 'One Canadian Economy Act', citation: 'S.C. 2025, c. 2', justiceUrl: 'https://laws-lois.justice.gc.ca/eng/AnnualStatutes/2025_2/index.html' },
    fr: { title: 'Loi sur l’unité de l’économie canadienne', citation: 'L.C. 2025, ch. 2', justiceUrl: 'https://laws-lois.justice.gc.ca/fra/LoisAnnuelles/2025_2/index.html' },
  } } };
  const backend = `export default { fetch(request) {
    const url = new URL(request.url);
    if (request.method !== 'GET' || url.pathname !== '/part-iii/citation' || url.searchParams.size !== 2 ||
        url.searchParams.get('statuteYear') !== '2025' || request.headers.has('authorization')) return new Response(null, { status: 500 });
    const chapter = url.searchParams.get('chapter');
    if (chapter === '99') return new Response(null, { status: 404 });
    if (chapter === '98') return new Response(null, { status: 503 });
    if (chapter === '97') return new Response('{}' + ' '.repeat(33 * 1024));
    const payload = ${JSON.stringify(archive)};
    if (chapter === '96') payload.record.editions.fr.justiceUrl = 'https://example.invalid/LOI';
    return Response.json(payload);
  } };`;
  const mf = new Miniflare({ telemetry: { enabled: false }, unsafeDevRegistryPath: join(directory, 'registry'),
    resourcePersistencePath: join(directory, 'state'), workers: [{ config: {
      name, compatibilityDate: '2026-10-22', compatibilityFlags: ['nodejs_compat'],
      env: { CIVIC_DB: { type: 'd1', id: 'local-gazette-test', dev: { remote: false } },
        API_KEY_USAGE: { type: 'durable-object', worker: name, exportName: 'ApiKeyUsageDO' },
        GAZETTE_PART_THREE_PREVIEW: { type: 'text', value: 'on' },
        GAZETTE_PART_THREE: { type: 'worker', worker: privateReader } },
      exports: { ApiKeyUsageDO: { type: 'durable-object', storage: 'sqlite' } },
      manifest: { mainModule: 'worker.js', modules: { 'worker.js': { type: 'esm', contents: bundle.outputFiles[0].text } } },
    } }, { config: { name: privateReader, compatibilityDate: '2026-10-22',
      manifest: { mainModule: 'archive.js', modules: { 'archive.js': { type: 'esm', contents: backend } } } } }] });
  try {
    const db = await mf.getD1Database('CIVIC_DB', name);
    const migration = (await Promise.all(['migrations/0005_workspace_auth.sql', 'migrations/0019_workspace_key_lifecycle.sql']
      .map(file => readFile(file, 'utf8')))).join('\n');
    const sql = migration.replace(/^--.*$/gmu, '').split(';').map(s => s.trim()).filter(Boolean);
    await db.batch(sql.map(statement => db.prepare(statement)));
    const key = prepareWorkspaceKey('part-three-preview', 'local fixture');
    await db.batch([
      db.prepare("INSERT INTO workspace (id) VALUES ('part-three-preview')"),
      db.prepare("INSERT INTO civic_workspace_billing (workspace_id,plan,fuse_limit) VALUES ('part-three-preview','free',1)"),
      db.prepare(key.sql),
    ]);
    const headers = { Authorization: 'Bearer ' + key.rawKey };
    const endpoint = 'https://local.invalid/api/gazette/part-iii';
    const send = (chapter: number) => mf.dispatchFetch(`${endpoint}?statuteYear=2025&chapter=${chapter}&language=fr`, { headers });
    expect((await mf.dispatchFetch(`${endpoint}?statuteYear=2025&chapter=2&language=fr`)).status).toBe(401);
    expect((await mf.dispatchFetch(`${endpoint}?statuteYear=2025&chapter=2&chapter=3`, { headers })).status).toBe(400);
    expect((await send(99)).status).toBe(404);
    for (const chapter of [98, 97, 96, 95]) {
      const response = await send(chapter);
      expect(response.status).toBe(503);
      expect(await response.json()).toMatchObject({ code: 'RETRIEVAL_UNAVAILABLE' });
    }
    const response = await send(2);
    expect(response.status).toBe(200);
    expect(await response.json()).toEqual({ item: { part: 'III', statuteYear: 2025, chapter: 2, language: 'fr',
      title: archive.record.editions.fr.title, citation: archive.record.editions.fr.citation,
      citationUrl: archive.record.editions.fr.justiceUrl, source: 'Government of Canada', redistribution: 'metadata-only',
      attribution: expect.stringContaining('Source: Canada Gazette, Government of Canada.') },
    coverage: { scope: 'latest-verified-issue', volume: 48, number: 1, nominalVolumeYear: 2025, publicationDate: '2026-04-10',
      gazetteIndexUrl: archive.issue.indexUrls.fr, gazettePdfUrl: archive.issue.pdfUrl } });
    expect((await send(2)).status).toBe(429);
  } finally {
    await mf.dispose();
    await rm(directory, { recursive: true, force: true });
  }
}, 20_000);
