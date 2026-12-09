import { readFileSync, readdirSync } from 'node:fs';
import { expect, it } from 'vitest';
import { activate, readRelease, retain, scanSeries, scanStations } from '../services/dat-05/release';
import { dailySeries, stationLookup } from '../services/dat-05/serving';
import { directoryListing, hydatFixture, stationId, zipOf } from './helpers/hydat-fixture';
import { memoryR2 } from './helpers/r2';
import { testD1 } from './helpers/d1';

const schema = readdirSync('services/dat-05/migrations').filter(name => name.endsWith('.sql')).sort()
  .map(name => readFileSync(`services/dat-05/migrations/${name}`, 'utf8')).join('\n');

async function ingest() {
  const archive = memoryR2();
  const zip = zipOf('Hydat.sqlite3', hydatFixture());
  const fetchImpl = (async (input: string | URL | Request) => String(input).endsWith('.zip')
    ? new Response(zip, { status: 200 })
    : new Response(directoryListing('20261019'), { status: 200 })) as typeof fetch;
  await retain(archive.bucket, { releaseId: '20261019', url: 'https://example.invalid/Hydat_sqlite3_20261019.zip',
    fetchImpl, now: () => '2026-12-08T00:00:00.000Z' });
  const manifest = await readRelease(archive.bucket, '20261019');
  const state = testD1({ schema });
  const stations = await scanStations(state.db, archive.bucket, manifest);
  const flow = await scanSeries(state.db, archive.bucket, manifest, 'flow');
  const level = await scanSeries(state.db, archive.bucket, manifest, 'level');
  const activated = await activate(state.db, manifest, stations, () => '2026-12-08T00:00:00.000Z');
  return { archive, state, manifest, stations, flow, level, activated };
}

it('ingests the station table and indexes each series by station and year', async () => {
  const { state, stations, flow, level, activated } = await ingest();
  try {
    expect(stations).toMatchObject({ rows: 8057, stations: 8057 });
    expect(flow).toMatchObject({ rows: 4, stations: 2, years: 4, days: 9, firstYear: 2023, lastYear: 2025 });
    expect(level).toMatchObject({ rows: 2, stations: 2, years: 2, days: 3 });
    expect(activated).toMatchObject({ revision: expect.stringMatching(/^20261019-[0-9a-f]{12}$/), active: true, pruned: [] });
    const row = state.sqlite.prepare('SELECT count(*) AS n FROM dat05_series WHERE revision = ?').get(activated.revision) as { n: number };
    expect(row.n).toBe(6);
    expect((state.sqlite.prepare('SELECT count(*) AS n FROM dat05_datasets WHERE active = 1').get() as { n: number }).n).toBe(1);
  } finally { state.close(); }
});

it('answers a station lookup from the serving database', async () => {
  const { state } = await ingest();
  try {
    const found = await stationLookup(state.db, stationId(0));
    expect(found).toMatchObject({
      release: { id: '20261019', date: '2026-10-19', internalRelease: '2026-10-19 07:27:03.999' },
      station: { id: stationId(0), name: 'Station 0', jurisdiction: 'BC', status: 'D', realTime: true },
      series: {
        flow: { firstYear: 2023, lastYear: 2025, years: 3, days: 6 },
        level: { firstYear: 2025, lastYear: 2025, years: 1, days: 2 },
      },
    });
    // A station without a hydrometric status serves the absence, not a made-up one.
    expect((await stationLookup(state.db, stationId(5)))?.station.status).toBeNull();
    expect(await stationLookup(state.db, '99ZZ999')).toBeNull();
  } finally { state.close(); }
});

it('answers a year-scoped daily series from the retained HYDAT', async () => {
  const { archive, state } = await ingest();
  try {
    const january = await dailySeries(state.db, archive.bucket, { station: stationId(0), series: 'flow', year: 2025 });
    expect(january?.days).toEqual([
      { date: '2025-01-01', value: 10.5, symbol: null },
      { date: '2025-01-02', value: 11, symbol: 'B' },
      { date: '2025-01-03', value: 12, symbol: null },
    ]);
    const leap = await dailySeries(state.db, archive.bucket, { station: stationId(0), series: 'flow', year: 2024 });
    expect(leap?.days.map(day => day.date)).toEqual(['2024-02-01', '2024-02-02']);
    // Year scoping: 2025 for station 1 is March only, never station 0's January.
    const other = await dailySeries(state.db, archive.bucket, { station: stationId(1), series: 'flow', year: 2025 });
    expect(other?.days.map(day => [day.date, day.value])).toEqual([
      ['2025-03-01', 40], ['2025-03-02', 41], ['2025-03-03', 42],
    ]);
    const levels = await dailySeries(state.db, archive.bucket, { station: stationId(1), series: 'level', year: 2025 });
    expect(levels?.days).toEqual([{ date: '2025-01-01', value: 3.5, symbol: 'B' }]);
    const empty = await dailySeries(state.db, archive.bucket, { station: stationId(1), series: 'flow', year: 2024 });
    expect(empty?.days).toEqual([]);
    expect(await dailySeries(state.db, archive.bucket, { station: '99ZZ999', series: 'flow', year: 2025 })).toBeNull();
  } finally { state.close(); }
});
