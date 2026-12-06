import { readFile, readdir } from 'node:fs/promises';
import { readFileSync } from 'node:fs';
import { Miniflare } from 'miniflare';
import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import type { Env } from '../src/types';
import { prepareWorkspaceFeed, WORKSPACE_FEED_PATH } from '../src/routes/workspace-feed';
import { createPolicyGazette } from '../src/web/policy-gazette.server';
import { createPolicySetups } from '../src/web/policy-setup.server';
import { readPolicyFileFeed } from '../src/web/policy-file-feed.server';
import type { FeedRecord } from '../src/web/policy-file-feed';
import { testD1 } from './helpers/d1';

const gazetteSchema = [
  readFileSync('preview/gazette/migrations/0001_gazette.sql', 'utf8'),
  readFileSync('preview/gazette/migrations/0002_gazette_extras.sql', 'utf8'),
  readFileSync('preview/gazette/migrations/0003_gazette_supplements.sql', 'utf8'),
].join('\n');

const fixtureSql = [
  "INSERT INTO gazette_editions VALUES ('I','en','2026-11-14',160,46,1,'h','p1','2026-11-01');",
  "INSERT INTO gazette_editions VALUES ('I','fr','2026-11-14',160,46,1,'h','p1','2026-11-01');",
  "INSERT INTO gazette_editions VALUES ('II','en','2026-11-18',160,23,2,'h','p1','2026-11-01');",
  "INSERT INTO gazette_editions VALUES ('II','fr','2026-11-18',160,23,1,'h','p1','2026-11-01');",
  "INSERT INTO gazette_editions VALUES ('I','en','2026-11-21',160,47,1,'h','p1','2026-11-01');",
  "INSERT INTO gazette_editions VALUES ('I','fr','2026-11-21',160,47,1,'h','p1','2026-11-01');",
  "INSERT INTO gazette_notices VALUES ('gazette:pi:en:2026-11-14:v160:n46:boundarybefore','I','en','2026-11-14',160,46,'notice','Cosmetic boundary before','https://gazette.gc.ca/rp-pr/p1/2026/2026-11-14/html/boundarybefore-eng.html',NULL,NULL,'2026-12-01',NULL,'cosmetic boundary');",
  "INSERT INTO gazette_notices VALUES ('gazette:pi:en:2026-11-21:v160:n47:boundaryafter','I','en','2026-11-21',160,47,'notice','Cosmetic boundary after','https://gazette.gc.ca/rp-pr/p1/2026/2026-11-21/html/boundaryafter-eng.html',NULL,NULL,NULL,NULL,'cosmetic boundary');",
  "INSERT INTO gazette_instruments VALUES ('gazette:pii:en:2026-11-18:v160:n23:inside','II','en','2026-11-18',160,23,'instrument','Cosmetics guidance update','https://gazette.gc.ca/rp-pr/p2/2026/2026-11-18/html/inside-eng.html','SOR/2026-9','2026-11-17','2026-12-05',NULL,'cosmetics guidance');",
  "INSERT INTO gazette_instruments VALUES ('gazette:pii:fr:2026-11-18:v160:n23:inside','II','fr','2026-11-18',160,23,'instrument','Mise a jour des cosmetiques','https://gazette.gc.ca/rp-pr/p2/2026/2026-11-18/html/inside-fra.html','DORS/2026-9','2026-11-17',NULL,NULL,'cosmetiques guidance');",
  "INSERT INTO gazette_instruments VALUES ('gazette:pii:en:2026-11-18:v160:n23:other','II','en','2026-11-18',160,23,'instrument','Fisheries notice','https://gazette.gc.ca/rp-pr/p2/2026/2026-11-18/html/other-eng.html',NULL,NULL,NULL,NULL,'fisheries');",
  "INSERT INTO gazette_extra_editions VALUES ('I','en','2026-11-19',160,3,1,'h','p1','2026-11-01');",
  "INSERT INTO gazette_extra_records VALUES ('gazette:extra:pi:en:2026-11-19:v160:x3:extra','extra','I','en','2026-11-19',160,3,'notice','Cosmetic extra','https://gazette.gc.ca/rp-pr/p1/2026/2026-11-19-x3/html/extra-eng.html',NULL,NULL,NULL,NULL,'cosmetic extra');",
  "INSERT INTO gazette_supplement_records VALUES ('gazette:supplement:pii:en:2026-11-18:v160:s1:sor-2026-9','en','2026-11-18',160,1,'{\"part\":\"II\",\"language\":\"en\",\"issueDate\":\"2026-11-18\",\"volume\":160,\"supplementNumber\":1,\"id\":\"gazette:supplement:pii:en:2026-11-18:v160:s1:sor-2026-9\",\"editionType\":\"supplement\",\"kind\":\"instrument\",\"parentIssueNumber\":23,\"title\":\"Cosmetics supplement regulations\",\"registrationNumber\":\"SOR/2026-9\",\"registrationDate\":\"2026-11-17\",\"citationUrl\":\"https://gazette.gc.ca/rp-pr/p2/2026/2026-11-18/html/sor-dors9-eng.html\",\"pdfUrl\":\"https://gazette.gc.ca/rp-pr/p2/2026/2026-11-18/pdf/g2-16023sup.pdf\",\"regularIssueReferences\":[{\"issueDate\":\"2026-11-25\",\"issueNumber\":24,\"citationUrl\":\"https://gazette.gc.ca/rp-pr/p2/2026/2026-11-25/html/sor-dors9-eng.html\"}]}','cosmetics supplement regulations');",
].join('\n');

function gazetteDb() {
  const { db, sqlite } = testD1({ schema: gazetteSchema });
  sqlite.exec(fixtureSql);
  return db;
}

async function feed(db: D1Database, query: string) {
  const prepare = prepareWorkspaceFeed(new URL('https://example.test' + WORKSPACE_FEED_PATH + '?' + query));
  if (!prepare) throw new Error('feed route did not match');
  return await prepare({ GAZETTE_PREVIEW: 'on', GAZETTE_DB: db } as Env, 'workspace-a')() as {
    records: Array<{ source: string; title: string; excerpt?: string; meta: Record<string, unknown>; reader: { contentState: string } }>;
    coverage: Array<{ source: string; state: string; note?: string }>;
  };
}

const windowQuery = 'termEn=cosmetic&termFr=cosm%C3%A9tique&language=en&limit=20'
  + '&gazetteSince=2026-11-16&gazetteUntil=2026-11-20';

function expectGazetteDeadlineStates(records: Array<{ title: string; meta: Record<string, unknown> }>) {
  const metaOf = (title: string) => records.find(record => record.title === title)?.meta;
  expect(metaOf('Cosmetics guidance update')?.['deadlineState']).toBe('stated');
  expect(metaOf('Cosmetics guidance update')?.['deadlineDateISO']).toBe('2026-12-05');
  expect(metaOf('Cosmetics guidance update')?.['dateISO']).toBe('2026-11-18');
  expect(metaOf('Mise a jour des cosmetiques')?.['deadlineState']).toBe('not-stated');
  expect(metaOf('Mise a jour des cosmetiques')?.['deadline']).toBeUndefined();
  expect(metaOf('Mise a jour des cosmetiques')?.['dateISO']).toBe('2026-11-18');
  expect(metaOf('Cosmetic extra')?.['deadlineState']).toBe('not-stated');
  expect(metaOf('Cosmetics supplement regulations')?.['deadlineState']).toBeUndefined();
  expect(metaOf('Cosmetics supplement regulations')?.['dateISO']).toBe('2026-11-18');
}

describe('workspace feed live Gazette adapter', () => {
  it('checks regular, extra and supplement editions in the exact bounded range, metadata-only, excluding boundaries', async () => {
    const result = await feed(gazetteDb(), windowQuery);
    const gazette = result.coverage.find(item => item.source === 'gazette');
    expect(result.records.map(record => record.title).sort()).toEqual([
      'Cosmetic extra', 'Cosmetics guidance update', 'Cosmetics supplement regulations',
      'Mise a jour des cosmetiques',
    ]);
    for (const record of result.records) {
      expect(record.reader.contentState).toBe('metadata-only');
      expect(record.excerpt).toBeUndefined();
      expect(String(record.meta.officialUrl)).toMatch(/^https:\/\/gazette\.gc\.ca\//);
    }
    const english = result.records.find(record => record.title === 'Cosmetics guidance update');
    expect(english?.meta.subtype).toBe('Part II · Regular edition');
    expect(english?.meta.deadline).toBe('2026-12-05');
    expectGazetteDeadlineStates(result.records);
    const extra = result.records.find(record => record.title === 'Cosmetic extra');
    expect(extra?.meta.subtype).toBe('Part I · Extra edition');
    const supplement = result.records.find(record => record.title === 'Cosmetics supplement regulations');
    expect(supplement?.meta.subtype).toBe('Part II · Supplement');
    expect(gazette?.state).toBe('partial');
    expect(gazette?.note).toContain('2026-11-16 to 2026-11-20');
    expect(gazette?.note).toContain('Part I 0 edition(s), Part II 2 edition(s)');
    expect(gazette?.note).toContain('Extras checked: 1 edition(s), latest 2026-11-19');
    expect(gazette?.note).toContain('Supplements checked: 1 edition(s), latest 2026-11-18');
    expect(gazette?.note).toContain('Part III is not term-checked here');
  });

  it('says no matches honestly and distinguishes an empty range and a missing range', async () => {
    const none = await feed(gazetteDb(), 'termEn=zztopic&gazetteSince=2026-11-16&gazetteUntil=2026-11-20');
    expect(none.records).toEqual([]);
    expect(none.coverage.find(item => item.source === 'gazette')?.note).toContain('No exact-term matches');
    const empty = await feed(gazetteDb(), 'termEn=cosmetic&gazetteSince=2026-01-01&gazetteUntil=2026-01-07');
    const emptyCoverage = empty.coverage.find(item => item.source === 'gazette');
    expect(emptyCoverage?.state).toBe('unavailable');
    expect(emptyCoverage?.note).toContain('No regular Gazette Parts I–II editions were published');
    expect(emptyCoverage?.note).toContain('No extra editions were published between 2026-01-01 and 2026-01-07');
    expect(emptyCoverage?.note).toContain('No supplement editions in persisted coverage between 2026-01-01 and 2026-01-07');
    const unbounded = await feed(gazetteDb(), 'termEn=cosmetic');
    expect(unbounded.records).toEqual([]);
    expect(unbounded.coverage.find(item => item.source === 'gazette')?.note)
      .toContain('not checked: no bounded date range supplied');
  });

  it('rejects partial, inverted, impossible, and over-long ranges', () => {
    expect(() => prepareWorkspaceFeed(new URL('https://example.test' + WORKSPACE_FEED_PATH + '?termEn=x&gazetteSince=2026-11-16')))
      .toThrow(/both gazetteSince and gazetteUntil/);
    expect(() => prepareWorkspaceFeed(new URL('https://example.test' + WORKSPACE_FEED_PATH + '?termEn=x&gazetteSince=2026-11-20&gazetteUntil=2026-11-16')))
      .toThrow(/on or after/);
    expect(() => prepareWorkspaceFeed(new URL('https://example.test' + WORKSPACE_FEED_PATH + '?termEn=x&gazetteSince=2026-02-30&gazetteUntil=2026-03-01')))
      .toThrow(/real calendar dates/);
    expect(() => prepareWorkspaceFeed(new URL('https://example.test' + WORKSPACE_FEED_PATH + '?termEn=x&gazetteSince=2026-01-01&gazetteUntil=2026-06-01')))
      .toThrow(/at most 92 days/);
  });
});

function expectPhase5Feed(feedResult: Awaited<ReturnType<typeof readPolicyFileFeed>>, firstRow: FeedRecord | undefined) {
  // Phase-5: checkedAt falls back to the latest record date when the
  // preview check time is absent, and the week-change contract is present.
  expect(feedResult.checkedAt).toMatch(/^2026-11-18T00:00:00\.000Z$/u);
  expect(feedResult.reviewedAt).toBeNull();
  expect(feedResult.weekChange.contract).toBe('civicsignal.policy-file.week-change.v1');
  expect(feedResult.weekChange.coverage).toEqual(feedResult.coverage);
  expect(firstRow?.meta.dateISO).toBe('2026-11-18');
}

describe.runIf(process.env.CIVICSIGNAL_WORKERD_TESTS === '1')('saved Gazette references merge with the live feed without duplicates', () => {
  let worker: Miniflare;
  let db: D1Database;
  const owner = { workspaceId: 'gazfeed', userId: 'owner' };
  const viewer = { ...owner, userId: 'viewer' };
  let fileId = '';

  beforeAll(async () => {
    const name = 'workspace-feed-gazette-test';
    worker = new Miniflare({ telemetry: { enabled: false }, workers: [{ config: {
      name, compatibilityDate: '2026-10-22', env: { DB: { type: 'd1', id: name, dev: { remote: false } } },
      manifest: { mainModule: 'worker.js', modules: { 'worker.js': {
        type: 'esm', contents: 'export default { fetch() { return new Response(null); } };',
      } } },
    } }] });
    db = await worker.getD1Database('DB', name);
    const directory = 'services/home/auth-migrations';
    for (const file of (await readdir(directory)).filter(path => path.endsWith('.sql')).sort()) {
      const ddl = await readFile(directory + '/' + file, 'utf8');
      await db.batch(ddl.split(';').filter(statement => statement.trim()).map(statement => db.prepare(statement)));
    }
    await db.batch([
      db.prepare("INSERT INTO workspace(id,name) VALUES ('gazfeed','Gazette feed')"),
      db.prepare("INSERT INTO user(id,name,email,email_verified) VALUES ('owner','Owner','owner@example.test',1),('viewer','Viewer','viewer@example.test',1)"),
      db.prepare("INSERT INTO workspace_member(id,workspace_id,user_id,role_id) VALUES ('owner-gf','gazfeed','owner','owner'),('viewer-gf','gazfeed','viewer','viewer')"),
    ]);
    const setups = createPolicySetups(db);
    const draftId = crypto.randomUUID();
    const draft = { title: 'Cosmetics', question: 'cosmetics regulation', termEn: 'cosmetic',
      termFr: 'cosmétique', exclusionsEn: [], exclusionsFr: [] };
    await setups.save({ ...owner, draftId, expectedVersion: null, draft });
    const confirmed = await setups.confirm({ ...owner, draftId, expectedVersion: 1,
      gazetteAvailable: true, reviewedGazetteAvailable: true });
    fileId = confirmed.fileId;
    await db.prepare('INSERT INTO policy_file_gazette_reference('
        + 'workspace_id,file_id,event_key,language,label,source_url,part,kind,publication_date,observed_at) '
        + "VALUES ('gazfeed', ?, ?, 'en', 'Cosmetics guidance update', "
        + "'https://gazette.gc.ca/rp-pr/p2/2026/2026-11-18/html/inside-eng.html', 'II', 'added', '2026-11-18', '2026-11-19T00:00:00Z')")
      .bind(fileId, 'a'.repeat(64)).run();
  });
  afterAll(async () => { await worker?.dispose(); });

  it('keeps one saved row, enriches it from the live match, and supplies the bounded range', async () => {
    let seenQuery = '';
    const live = {
      recordKey: 'gazette:gazette:pii:en:2026-11-18:v160:n23:inside', source: 'gazette', kind: 'instrument',
      title: 'Cosmetics guidance update',
      meta: { type: 'Canada Gazette', subtype: 'Part II · Regular edition', date: '2026-11-18',
        language: 'en', deadline: '2026-12-05',
        officialUrl: 'https://gazette.gc.ca/rp-pr/p2/2026/2026-11-18/html/inside-eng.html' },
      matchReasons: ['term'], flags: [], saved: false, tracked: false,
      reader: { path: '', contentState: 'metadata-only' },
    };
    const feedResult = await readPolicyFileFeed(db, { ...owner, fileId }, {
      language: 'en',
      committeeRequest: async (path, query) => {
        seenQuery = path + '?' + new URLSearchParams(Object.fromEntries(Object.entries(query).map(([k, v]) => [k, String(v)]))).toString();
        return Response.json({ records: [live], coverage: [{ source: 'gazette', state: 'partial',
          note: 'Live Gazette regular Parts I–II checked 2026-11-16 to 2026-11-20' }],
          hiddenExclusionCount: 0, checkedAt: null });
      },
    });
    expect(seenQuery).toContain('gazetteSince=');
    expect(seenQuery).toContain('gazetteUntil=');
    const rows = feedResult.rows.filter(row => row.source === 'gazette' && row.title === 'Cosmetics guidance update');
    expect(rows).toHaveLength(1);
    expect(rows[0]).toMatchObject({ saved: true, meta: { deadline: '2026-12-05' } });
    expect(rows[0]?.matchReasons).toContain('term');
    expect(rows[0]?.matchReasons).toContain('saved');
    expect(feedResult.coverage.find(item => item.source === 'gazette')?.note).toContain('checked 2026-11-16');
    expectPhase5Feed(feedResult, rows[0]);
  });

  it('saves a live record once by deterministic reference identity', async () => {
    const gazette = createPolicyGazette(db);
    const input = {
      recordId: 'gazette:pii:en:2026-11-18:v160:n23:live1', title: 'Live record to save',
      citationUrl: 'https://gazette.gc.ca/rp-pr/p2/2026/2026-11-18/html/live1-eng.html',
      part: 'II' as const, publicationDate: '2026-11-18',
    };
    await expect(gazette.saveLiveReference({ ...viewer, fileId }, input)).rejects.toMatchObject({ status: 403 });
    expect(await gazette.saveLiveReference({ ...owner, fileId }, input)).toBe('saved');
    expect(await gazette.saveLiveReference({ ...owner, fileId }, input)).toBe('already-saved');
    const refs = await gazette.references({ ...viewer, fileId });
    expect(refs.filter(ref => ref.citation === 'Live record to save')).toHaveLength(1);
    await expect(gazette.saveLiveReference({ ...owner, fileId }, { ...input,
      citationUrl: 'https://example.test/not-gazette' })).rejects.toMatchObject({ status: 400 });
  });
});
