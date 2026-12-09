import { expect, it } from 'vitest';
import { probe, readPointer, releasePrefix, retain } from '../services/dat-05/release';
import { latestRelease } from '../services/dat-05/hydat';
import { directoryListing, hydatFixture, zipOf } from './helpers/hydat-fixture';
import { memoryR2 } from './helpers/r2';

function publisher(releases: Record<string, Uint8Array>, listing?: string) {
  const calls: string[] = [];
  const fetchImpl = (async (input: string | URL | Request) => {
    const url = String(input);
    calls.push(url);
    const match = /Hydat_sqlite3_(20\d{6})\.zip$/.exec(url);
    if (match) {
      const bytes = releases[match[1] ?? ''];
      if (!bytes) return new Response('missing', { status: 404 });
      return new Response(bytes, { status: 200 });
    }
    const newest = Object.keys(releases).sort().at(-1) ?? '20261019';
    return new Response(listing ?? directoryListing(newest), { status: 200 });
  }) as typeof fetch;
  return { fetchImpl, calls };
}

const release = (id: string) => {
  const date = `${id.slice(0, 4)}-${id.slice(4, 6)}-${id.slice(6, 8)}`;
  return zipOf('Hydat.sqlite3', hydatFixture({ release: date }));
};

it('probes the publisher directory and skips an unchanged release id without moving payload bytes', async () => {
  const archive = memoryR2();
  const bytes = release('20261019');
  const { fetchImpl } = publisher({ 20261019: bytes });
  const first = await probe(archive.bucket, fetchImpl, latestRelease);
  expect(first).toMatchObject({ releaseId: '20261019', retained: null, changed: true });
  await retain(archive.bucket, { releaseId: '20261019', url: first.url, fetchImpl, now: () => '2026-12-08T00:00:00.000Z' });
  expect(await readPointer(archive.bucket)).toMatchObject({ releaseId: '20261019' });

  const writes = archive.writes().length;
  const second = await probe(archive.bucket, fetchImpl, latestRelease);
  expect(second).toMatchObject({ releaseId: '20261019', retained: '20261019', changed: false });
  const again = await retain(archive.bucket, { releaseId: '20261019', url: second.url, fetchImpl, now: () => '2026-12-08T00:00:00.000Z' });
  expect(again).toMatchObject({ status: 'unchanged', releaseId: '20261019', pruned: [] });
  expect(archive.writes().length).toBe(writes);
});

it('retains the zip and the member as content-addressed chunks and gates the release', async () => {
  const archive = memoryR2();
  const bytes = release('20261019');
  const { fetchImpl } = publisher({ 20261019: bytes });
  const result = await retain(archive.bucket, { releaseId: '20261019', url: 'https://example.invalid/Hydat_sqlite3_20261019.zip',
    fetchImpl, now: () => '2026-12-08T00:00:00.000Z' });
  expect(result.status).toBe('retained');
  const object = await archive.bucket.get(`${releasePrefix('20261019')}/release.json`);
  if (!object) throw new Error('release.json was not retained');
  const manifest = await object.json<{ member: { bytes: number; sha256: string; chunks: { key: string }[] };
    zip: { chunks: { key: string }[] }; releaseDate: string; internalRelease: string }>();
  expect(manifest.member.bytes).toBeGreaterThan(0);
  expect(manifest.member.sha256).toMatch(/^[0-9a-f]{64}$/);
  expect(manifest.releaseDate).toBe('2026-10-19');
  expect(manifest.internalRelease).toBe('2026-10-19 07:27:03.999');
  for (const chunk of [...manifest.zip.chunks, ...manifest.member.chunks]) {
    expect(archive.keys()).toContain(chunk.key);
  }
});

it('keeps the latest two dated releases and prunes older zip and package objects', async () => {
  const archive = memoryR2();
  const releases = { 20261019: release('20261019'), 20261116: release('20261116'), 20261214: release('20261214') };
  for (const id of Object.keys(releases).sort()) {
    const { fetchImpl } = publisher(releases, directoryListing(id));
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
