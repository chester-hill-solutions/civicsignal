import { expect, it } from 'vitest';
import { verifyChunkedFile } from '../services/dat-05/archive';
import { probe, pruneReleaseChunks, readPointer, readRelease, releasePrefix, retain } from '../services/dat-05/release';
import { latestRelease } from '../services/dat-05/hydat';
import { directoryListing, hydatFixture, padZip, zipOf } from './helpers/hydat-fixture';
import { memoryR2 } from './helpers/r2';

interface PublisherOptions {
  listing?: string;
  head?: (id: string) => { contentLength?: number; etag?: string | null; lastModified?: string | null };
  range?: boolean;
  serve?: (id: string) => Uint8Array | null;
}

function archiveResponse(request: Request, bytes: Uint8Array, range: string | null, headers: Headers,
  rangeEnabled: boolean): Response {
  if (request.method === 'HEAD') return new Response(null, { status: 200, headers });
  if (!range || !rangeEnabled) return new Response(bytes, { status: 200, headers });
  const [, from, to] = /bytes=(\d+)-(\d*)/.exec(range) ?? [];
  const start = Number(from);
  const end = to ? Number(to) : bytes.byteLength - 1;
  const slice = bytes.slice(start, end + 1);
  headers.set('content-range', `bytes ${start}-${end}/${bytes.byteLength}`);
  headers.set('content-length', String(slice.byteLength));
  return new Response(slice, { status: 206, headers });
}

function publisher(releases: Record<string, Uint8Array>, options: PublisherOptions = {}) {
  const calls: { method: string; url: string; range: string | null }[] = [];
  const fetchImpl = (async (input: string | URL | Request, init?: RequestInit) => {
    const request = input instanceof Request ? input : new Request(String(input), init);
    const url = request.url;
    const range = request.headers.get('range');
    calls.push({ method: request.method, url, range });
    const match = /Hydat_sqlite3_(20\d{6})\.zip$/.exec(url);
    if (!match) {
      const newest = Object.keys(releases).sort().at(-1) ?? '20261019';
      return new Response(options.listing ?? directoryListing(newest), { status: 200 });
    }
    const id = match[1] ?? '';
    const bytes = options.serve ? options.serve(id) : releases[id];
    if (!bytes) return new Response('missing', { status: 404 });
    const head = options.head?.(id) ?? {};
    const length = head.contentLength ?? bytes.byteLength;
    const headers = new Headers({ 'content-length': String(length), 'accept-ranges': options.range === false ? 'none' : 'bytes' });
    if (head.etag !== null) headers.set('etag', head.etag ?? `"${id}-${length}"`);
    if (head.lastModified !== null) headers.set('last-modified', head.lastModified ?? 'Thu, 29 Oct 2026 11:49:11 GMT');
    return archiveResponse(request, bytes, range, headers, options.range !== false);
  }) as typeof fetch;
  return { fetchImpl, calls };
}

const release = (id: string, variant?: string) => {
  const date = `${id.slice(0, 4)}-${id.slice(4, 6)}-${id.slice(6, 8)}`;
  return zipOf('Hydat.sqlite3', hydatFixture({ release: date, ...(variant ? { variant } : {}) }));
};

const zipGet = (calls: { method: string; url: string; range: string | null }[]) =>
  calls.filter(call => call.method === 'GET' && call.range === null && call.url.endsWith('.zip')).length;

async function objectText(bucket: R2Bucket, key: string): Promise<string> {
  const object = await bucket.get(key);
  if (!object) throw new Error(`Missing object: ${key}`);
  return object.text();
}

it('probes the publisher directory and skips an unchanged release id without moving payload bytes', async () => {
  const archive = memoryR2();
  const bytes = release('20261019');
  const { fetchImpl, calls } = publisher({ 20261019: bytes });
  const first = await probe(archive.bucket, fetchImpl, latestRelease);
  expect(first).toMatchObject({ releaseId: '20261019', retained: null, changed: true });
  await retain(archive.bucket, { releaseId: '20261019', url: first.url, fetchImpl, now: () => '2026-12-08T00:00:00.000Z' });
  expect(await readPointer(archive.bucket)).toMatchObject({ releaseId: '20261019' });

  const writes = archive.writes().length;
  calls.length = 0;
  const second = await probe(archive.bucket, fetchImpl, latestRelease);
  expect(second).toMatchObject({ releaseId: '20261019', retained: '20261019', changed: false, confirmed: true });
  const again = await retain(archive.bucket, { releaseId: '20261019', url: second.url, fetchImpl, now: () => '2026-12-08T00:00:00.000Z' });
  expect(again).toMatchObject({ status: 'unchanged', releaseId: '20261019', replaced: false, pruned: [] });
  // The probe reads only HTTP identity and the zip's central directory.
  expect(zipGet(calls)).toBe(0);
  expect(archive.writes().length).toBe(writes);
});

it('retains the zip and the member as content-addressed chunks, records the source identity and gates the release', async () => {
  const archive = memoryR2();
  const bytes = release('20261019');
  const { fetchImpl } = publisher({ 20261019: bytes });
  const result = await retain(archive.bucket, { releaseId: '20261019', url: 'https://example.invalid/Hydat_sqlite3_20261019.zip',
    fetchImpl, now: () => '2026-12-08T00:00:00.000Z' });
  expect(result.status).toBe('retained');
  const manifest = await readRelease(archive.bucket, '20261019');
  expect(manifest.member.bytes).toBeGreaterThan(0);
  expect(manifest.member.sha256).toMatch(/^[0-9a-f]{64}$/);
  expect(manifest.releaseDate).toBe('2026-10-19');
  expect(manifest.internalRelease).toBe('2026-10-19 07:27:03.999');
  expect(manifest.source).toMatchObject({ contentLength: bytes.byteLength, etag: '"20261019-' + bytes.byteLength + '"' });
  for (const chunk of [...manifest.zip.chunks, ...manifest.member.chunks]) {
    expect(archive.keys()).toContain(chunk.key);
  }
});

it('re-ingests and replaces a silent revision when the id is unchanged but the member bytes moved', async () => {
  const archive = memoryR2();
  const oldZip = release('20261019');
  const newZip = release('20261019', 'revised');
  const length = Math.max(oldZip.byteLength, newZip.byteLength);
  const releases: Record<string, Uint8Array> = { 20261019: padZip(oldZip, length) };
  const { fetchImpl } = publisher(releases);
  const url = 'https://example.invalid/Hydat_sqlite3_20261019.zip';
  await retain(archive.bucket, { releaseId: '20261019', url,
    fetchImpl, now: () => '2026-12-08T00:00:00.000Z' });
  const before = await readRelease(archive.bucket, '20261019');
  const oldChunk = before.member.chunks[0]?.key ?? '';

  // Same id, same length, same ETag and Last-Modified: only the bytes differ.
  releases['20261019'] = padZip(newZip, length);
  const probed = await probe(archive.bucket, fetchImpl, latestRelease);
  expect(probed).toMatchObject({ releaseId: '20261019', retained: '20261019', changed: true });
  const replaced = await retain(archive.bucket, { releaseId: '20261019', url,
    fetchImpl, now: () => '2026-12-08T01:00:00.000Z' });
  expect(replaced).toMatchObject({ status: 'retained', releaseId: '20261019', replaced: true });

  const after = await readRelease(archive.bucket, '20261019');
  expect(after.member.sha256).not.toBe(before.member.sha256);
  expect(after.zip.sha256).not.toBe(before.zip.sha256);
  // Nothing was deleted: the superseded member chunks are still readable.
  expect(archive.keys()).toContain(oldChunk);
  expect(await readPointer(archive.bucket)).toMatchObject({ releaseId: '20261019', retainedAt: '2026-12-08T01:00:00.000Z' });
});

it('leaves the old release intact when a re-ingest fails midway', async () => {
  const archive = memoryR2();
  const good = release('20261019');
  const releases: Record<string, Uint8Array> = { 20261019: good };
  const { fetchImpl } = publisher(releases);
  const url = 'https://example.invalid/Hydat_sqlite3_20261019.zip';
  await retain(archive.bucket, { releaseId: '20261019', url,
    fetchImpl, now: () => '2026-12-08T00:00:00.000Z' });
  const before = await readRelease(archive.bucket, '20261019');
  const receipt = await objectText(archive.bucket, `${releasePrefix('20261019')}/release.json`);

  // The publisher now serves a shorter, truncated archive under the same id.
  releases['20261019'] = good.slice(0, Math.floor(good.byteLength / 2));
  const probed = await probe(archive.bucket, fetchImpl, latestRelease);
  expect(probed.changed).toBe(true);
  await expect(retain(archive.bucket, { releaseId: '20261019', url,
    fetchImpl, now: () => '2026-12-08T01:00:00.000Z' })).rejects.toThrow();

  const after = await readRelease(archive.bucket, '20261019');
  expect(after.member.sha256).toBe(before.member.sha256);
  for (const chunk of before.member.chunks) expect(archive.keys()).toContain(chunk.key);
  expect(await objectText(archive.bucket, `${releasePrefix('20261019')}/release.json`)).toBe(receipt);
});

it('prunes the zip chunks only after the member restores to its recorded hash', async () => {
  const archive = memoryR2();
  const bytes = release('20261019');
  const { fetchImpl } = publisher({ 20261019: bytes });
  await retain(archive.bucket, { releaseId: '20261019', url: 'https://example.invalid/Hydat_sqlite3_20261019.zip',
    fetchImpl, now: () => '2026-12-08T00:00:00.000Z' });
  const manifest = await readRelease(archive.bucket, '20261019');

  // A member that cannot restore is not pruned.
  const firstChunk = manifest.member.chunks[0]?.key ?? '';
  const saved = archive.objects.get(firstChunk);
  archive.objects.delete(firstChunk);
  await expect(pruneReleaseChunks(archive.bucket, '20261019', () => '2026-12-08T02:00:00.000Z'))
    .rejects.toThrow(/Missing retained chunk/);
  expect(archive.keys().some(key => key.includes('/zip/chunks/'))).toBe(true);
  if (saved) archive.objects.set(firstChunk, saved);

  const pruned = await pruneReleaseChunks(archive.bucket, '20261019', () => '2026-12-08T02:00:00.000Z');
  expect(pruned).toMatchObject({ releaseId: '20261019', zipBytes: manifest.zip.bytes, memberSha256: manifest.member.sha256 });
  expect(archive.keys().some(key => key.includes('/zip/chunks/'))).toBe(false);
  const after = await readRelease(archive.bucket, '20261019');
  expect(after.zipPruned).toBe(true);
  // Provenance is kept even though the chunks are gone.
  expect(after.zip).toMatchObject({ bytes: manifest.zip.bytes, sha256: manifest.zip.sha256 });
  expect(after.source).toMatchObject({ memberCrc32: expect.any(Number) });
  // The restore path that remains: the member replays exactly.
  expect(await verifyChunkedFile(archive.bucket, after.member)).toBe(after.member.sha256);
});

it('keeps the latest two dated releases and prunes older zip and package objects', async () => {
  const archive = memoryR2();
  const releases = { 20261019: release('20261019'), 20261116: release('20261116'), 20261214: release('20261214') };
  for (const id of Object.keys(releases).sort()) {
    const { fetchImpl } = publisher(releases, { listing: directoryListing(id) });
    const probed = await probe(archive.bucket, fetchImpl, latestRelease);
    expect(probed.releaseId).toBe(id);
    await retain(archive.bucket, { releaseId: id, url: probed.url, fetchImpl, now: () => '2026-12-08T00:00:00.000Z' });
  }
  const keys = archive.keys();
  expect(keys.some(key => key.startsWith(`${releasePrefix('20261019')}/`))).toBe(false);
  expect(keys.some(key => key.startsWith(`${releasePrefix('20261116')}/zip/chunks/`))).toBe(true);
  expect(keys.some(key => key.startsWith(`${releasePrefix('20261116')}/package/chunks/`))).toBe(true);
  expect(keys.some(key => key.startsWith(`${releasePrefix('20261214')}/`))).toBe(true);
  expect(await readPointer(archive.bucket)).toMatchObject({ releaseId: '20261214', releaseDate: '2026-12-14' });
});

it('rejects a release whose internal version date differs from its public id', async () => {
  const archive = memoryR2();
  const { fetchImpl } = publisher({ 20261116: zipOf('Hydat.sqlite3', hydatFixture({ release: '2026-10-19' })) });
  await expect(retain(archive.bucket, { releaseId: '20261116',
    url: 'https://example.invalid/Hydat_sqlite3_20261116.zip', fetchImpl, now: () => '2026-12-08T00:00:00.000Z' }))
    .rejects.toThrow(/internal version date/);
  expect(await readPointer(archive.bucket)).toBeNull();
});