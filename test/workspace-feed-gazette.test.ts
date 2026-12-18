import { readFileSync } from 'node:fs';
import { Miniflare } from 'miniflare';
import { afterAll, beforeAll, describe, expect, it, vi } from 'vitest';
import type { Env } from '../src/types';
import { prepareWorkspaceFeed, WORKSPACE_FEED_PATH } from '../src/routes/workspace-feed';
import { createPolicyGazette } from '../src/web/policy-gazette.server';
import { createPolicySetups } from '../src/web/policy-setup.server';
import { readPolicyFileFeed } from '../src/web/policy-file-feed.server';
import { defaultFeedCoverage, type FeedCoverage, type FeedRecord } from '../src/web/policy-file-feed';
import { testD1 } from './helpers/d1';
import { applyHomeAuthMigrations } from './helpers/home-migrations';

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

type FeedCoveragePayload = { source: string; state: string; note?: string;
  languages?: Partial<Record<'en' | 'fr', { state: string; reason?: string; coverageThrough?: string | null }>> };

async function feedWithEnv(env: Env, query: string) {
  const prepare = prepareWorkspaceFeed(new URL('https://example.test' + WORKSPACE_FEED_PATH + '?' + query));
  if (!prepare) throw new Error('feed route did not match');
  return await prepare(env, 'workspace-a')() as {
    records: Array<{ recordKey: string; source: string; title: string; excerpt?: string;
      meta: Record<string, unknown> & { officialUrl?: string }; reader: { contentState: string } }>;
    coverage: FeedCoveragePayload[];
    hiddenExclusionCount: number;
  };
}

async function feed(db: D1Database, query: string) {
  return await feedWithEnv({ GAZETTE_PREVIEW: 'on', GAZETTE_DB: db } as Env, query);
}

function checkedCoverage(): FeedCoverage[] {
  return defaultFeedCoverage().map(item => ({ ...item, state: 'covered' as const,
    languages: {
      en: { state: 'checked' as const, reason: 'configured-checked' as const },
      fr: { state: 'checked' as const, reason: 'configured-checked' as const },
    } }));
}

function failingGazetteDb(db: D1Database, shouldFail: (query: string, values: readonly unknown[]) => boolean): D1Database {
  class Wrapped {
    constructor(readonly query: string, readonly values: readonly unknown[]) {}
    bind(...values: unknown[]) { return new Wrapped(this.query, values); }
    all() {
      if (shouldFail(this.query, this.values)) return Promise.reject(new Error('simulated gazette component failure'));
      return db.prepare(this.query).bind(...(this.values as (string | number)[])).all();
    }
    first(column?: string) {
      if (shouldFail(this.query, this.values)) return Promise.reject(new Error('simulated gazette component failure'));
      const statement = db.prepare(this.query).bind(...(this.values as (string | number)[]));
      return column === undefined ? statement.first() : statement.first(column);
    }
    run() {
      if (shouldFail(this.query, this.values)) return Promise.reject(new Error('simulated gazette component failure'));
      return db.prepare(this.query).bind(...(this.values as (string | number)[])).run();
    }
  }
  return { prepare: (query: string) => new Wrapped(query, []) } as unknown as D1Database;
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
    expect(gazette?.languages).toEqual({
      en: { state: 'partial', reason: 'partial-source-window', coverageThrough: '2026-11-20' },
      fr: { state: 'partial', reason: 'partial-source-window', coverageThrough: '2026-11-20' },
    });
  });

  it('says no matches honestly and distinguishes an empty range and a missing range', async () => {
    const none = await feed(gazetteDb(), 'termEn=zztopic&gazetteSince=2026-11-16&gazetteUntil=2026-11-20');
    expect(none.records).toEqual([]);
    expect(none.coverage.find(item => item.source === 'gazette')?.note).toContain('No exact-term matches');
    expect(none.coverage.find(item => item.source === 'gazette')?.languages).toEqual({
      en: { state: 'partial', reason: 'partial-source-window', coverageThrough: '2026-11-20' },
      fr: { state: 'not-configured', reason: 'missing-language-terms' },
    });
    const empty = await feed(gazetteDb(), 'termEn=cosmetic&gazetteSince=2026-01-01&gazetteUntil=2026-01-07');
    const emptyCoverage = empty.coverage.find(item => item.source === 'gazette');
    expect(emptyCoverage?.state).toBe('unavailable');
    expect(emptyCoverage?.note).toContain('No regular Gazette Parts I–II editions were published');
    expect(emptyCoverage?.note).toContain('No extra editions were published between 2026-01-01 and 2026-01-07');
    expect(emptyCoverage?.note).toContain('No supplement editions in persisted coverage between 2026-01-01 and 2026-01-07');
    expect(emptyCoverage?.languages).toEqual({
      en: { state: 'partial', reason: 'partial-source-window', coverageThrough: '2026-01-07' },
      fr: { state: 'not-configured', reason: 'missing-language-terms' },
    });
    const unbounded = await feed(gazetteDb(), 'termEn=cosmetic');
    expect(unbounded.records).toEqual([]);
    expect(unbounded.coverage.find(item => item.source === 'gazette')?.note)
      .toContain('not checked: no bounded date range supplied');
    expect(unbounded.coverage.find(item => item.source === 'gazette')?.languages).toEqual({
      en: { state: 'not-checked', reason: 'no-observation' },
      fr: { state: 'not-configured', reason: 'missing-language-terms' },
    });
  });

  it('reports preview, storage, range, success and failure cells per language', async () => {
    const disabled = await feedWithEnv({} as Env, windowQuery);
    expect(disabled.coverage.find(item => item.source === 'gazette')?.languages).toEqual({
      en: { state: 'not-connected', reason: 'preview-disabled' },
      fr: { state: 'not-connected', reason: 'preview-disabled' },
    });

    const missingStorage = await feedWithEnv({ GAZETTE_PREVIEW: 'on' } as Env, windowQuery);
    expect(missingStorage.coverage.find(item => item.source === 'gazette')?.languages).toEqual({
      en: { state: 'unavailable', reason: 'storage-unavailable' },
      fr: { state: 'unavailable', reason: 'storage-unavailable' },
    });

    const noRange = await feedWithEnv({ GAZETTE_PREVIEW: 'on', GAZETTE_DB: gazetteDb() } as Env,
      'termEn=cosmetic&termFr=cosm%C3%A9tique&language=en');
    expect(noRange.coverage.find(item => item.source === 'gazette')?.languages).toEqual({
      en: { state: 'not-checked', reason: 'no-observation' },
      fr: { state: 'not-checked', reason: 'no-observation' },
    });

    const noTerms = await feed(gazetteDb(), 'gazetteSince=2026-11-16&gazetteUntil=2026-11-20');
    expect(noTerms.coverage.find(item => item.source === 'gazette')?.languages).toEqual({
      en: { state: 'not-configured', reason: 'missing-language-terms' },
      fr: { state: 'not-configured', reason: 'missing-language-terms' },
    });

    // One language failing must not affect the other language's cell.
    const frenchFailed = await feedWithEnv({
      GAZETTE_PREVIEW: 'on',
      GAZETTE_DB: failingGazetteDb(gazetteDb(), (_query, values) => values.includes('fr')),
    } as Env, windowQuery);
    expect(frenchFailed.records.length).toBeGreaterThan(0);
    expect(frenchFailed.coverage.find(item => item.source === 'gazette')?.languages).toEqual({
      en: { state: 'partial', reason: 'partial-source-window', coverageThrough: '2026-11-20' },
      fr: { state: 'failed', reason: 'failed-attempt' },
    });

    // A failed component fails that language honestly even when regular editions succeeded.
    const componentFailed = await feedWithEnv({
      GAZETTE_PREVIEW: 'on',
      GAZETTE_DB: failingGazetteDb(gazetteDb(), (query, values) =>
        query.includes('gazette_extra_records') && values.includes('en')),
    } as Env, windowQuery);
    expect(componentFailed.coverage.find(item => item.source === 'gazette')?.languages).toEqual({
      en: { state: 'failed', reason: 'failed-attempt' },
      fr: { state: 'partial', reason: 'partial-source-window', coverageThrough: '2026-11-20' },
    });
  });

  it('applies conflicting language exclusions only to their configured language lane', async () => {
    const terms = 'termEn=cosmetic&termFr=cosm%C3%A9tique'
      + '&exclusionsEn=Cosmetics%20guidance&exclusionsFr=aucun';
    const range = '&gazetteSince=2026-11-16&gazetteUntil=2026-11-20';
    const en = await feed(gazetteDb(), terms + '&language=en' + range);
    const fr = await feed(gazetteDb(), terms + '&language=fr' + range);
    expect(en.records.map(record => record.title)).toContain('Mise a jour des cosmetiques');
    expect(en.records.map(record => record.title)).not.toContain('Cosmetics guidance update');
    expect(fr.records.map(record => record.recordKey).sort()).toEqual(en.records.map(record => record.recordKey).sort());
    expect(fr.records.map(record => record.title).sort()).toEqual(en.records.map(record => record.title).sort());
  });

  it('does not infer a missing explicit term language', async () => {
    const range = '&gazetteSince=2026-11-16&gazetteUntil=2026-11-20';
    const enByEn = await feed(gazetteDb(), 'termEn=cosmetic&language=en' + range);
    const enByFr = await feed(gazetteDb(), 'termEn=cosmetic&language=fr' + range);
    const frByEn = await feed(gazetteDb(), 'termFr=cosm%C3%A9tique&language=en' + range);
    const frByFr = await feed(gazetteDb(), 'termFr=cosm%C3%A9tique&language=fr' + range);

    expect(enByFr.records.map(record => record.recordKey).sort()).toEqual(enByEn.records.map(record => record.recordKey).sort());
    expect(frByFr.records.map(record => record.recordKey).sort()).toEqual(frByEn.records.map(record => record.recordKey).sort());
    for (const result of [enByEn, enByFr]) {
      expect(result.records.length).toBeGreaterThan(0);
      expect(result.records.every(record => record.meta.language === 'en')).toBe(true);
      expect(result.records.map(record => record.title)).not.toContain('Mise a jour des cosmetiques');
      const note = result.coverage.find(item => item.source === 'gazette')?.note ?? '';
      expect(note).toContain('(en, exact term)');
      expect(note).not.toContain('(en/fr, exact term)');
    }
    for (const result of [frByEn, frByFr]) {
      expect(result.records.length).toBeGreaterThan(0);
      expect(result.records.every(record => record.meta.language === 'fr')).toBe(true);
      expect(result.records.map(record => record.title)).not.toContain('Cosmetics guidance update');
      const note = result.coverage.find(item => item.source === 'gazette')?.note ?? '';
      expect(note).toContain('(fr, exact term)');
      expect(note).not.toContain('(en/fr, exact term)');
    }
  });

  it('searches question-only terms in the detected language, independent of interface language', async () => {
    const enByEn = await feed(gazetteDb(), 'question=guidance&language=en&gazetteSince=2026-11-16&gazetteUntil=2026-11-20');
    const enByFr = await feed(gazetteDb(), 'question=guidance&language=fr&gazetteSince=2026-11-16&gazetteUntil=2026-11-20');
    const frByEn = await feed(gazetteDb(), 'question=cosm%C3%A9tique&language=en&gazetteSince=2026-11-16&gazetteUntil=2026-11-20');
    const frByFr = await feed(gazetteDb(), 'question=cosm%C3%A9tique&language=fr&gazetteSince=2026-11-16&gazetteUntil=2026-11-20');

    for (const result of [enByEn, enByFr]) {
      const english = result.records.find(record => record.title === 'Cosmetics guidance update');
      expect(english?.recordKey).toBe('gazette:gazette:pii:en:2026-11-18:v160:n23:inside');
      expect(english?.meta.officialUrl).toBe('https://gazette.gc.ca/rp-pr/p2/2026/2026-11-18/html/inside-eng.html');
      expect(result.records.map(record => record.title)).not.toContain('Mise a jour des cosmetiques');
      expect(result.records.every(record => record.meta.language === 'en')).toBe(true);
      const note = result.coverage.find(item => item.source === 'gazette')?.note ?? '';
      expect(note).toContain('(en, exact term)');
      expect(note).not.toContain('(en/fr, exact term)');
    }
    for (const result of [frByEn, frByFr]) {
      const french = result.records.find(record => record.title === 'Mise a jour des cosmetiques');
      expect(french?.recordKey).toBe('gazette:gazette:pii:fr:2026-11-18:v160:n23:inside');
      expect(french?.meta.officialUrl).toBe('https://gazette.gc.ca/rp-pr/p2/2026/2026-11-18/html/inside-fra.html');
      expect(result.records.map(record => record.title)).not.toContain('Cosmetics guidance update');
      expect(result.records.every(record => record.meta.language === 'fr')).toBe(true);
      const note = result.coverage.find(item => item.source === 'gazette')?.note ?? '';
      expect(note).toContain('(fr, exact term)');
      expect(note).not.toContain('(en/fr, exact term)');
    }
  });

  it('applies question-only exclusions from the detected term language only', async () => {
    const english = await feed(gazetteDb(), 'question=guidance&exclusionsEn=Cosmetics%20guidance'
      + '&exclusionsFr=aucun&gazetteSince=2026-11-16&gazetteUntil=2026-11-20');
    expect(english.records.map(record => record.title)).not.toContain('Cosmetics guidance update');
    expect(english.hiddenExclusionCount).toBeGreaterThan(0);

    const french = await feed(gazetteDb(), 'question=cosm%C3%A9tique&exclusionsEn=Mise%20a%20jour%20des%20cosmetiques'
      + '&gazetteSince=2026-11-16&gazetteUntil=2026-11-20');
    expect(french.records.map(record => record.title)).toContain('Mise a jour des cosmetiques');

    const frenchExcluded = await feed(gazetteDb(), 'question=cosm%C3%A9tique&exclusionsFr=Mise%20a%20jour%20des%20cosmetiques'
      + '&gazetteSince=2026-11-16&gazetteUntil=2026-11-20');
    expect(frenchExcluded.records.map(record => record.title)).not.toContain('Mise a jour des cosmetiques');
    expect(frenchExcluded.hiddenExclusionCount).toBeGreaterThan(0);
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
  // A document date is evidence, not a monitoring check.
  expect(feedResult.checkedAt).toBe(feedResult.observation.lastSuccessAt);
  expect(feedResult.checkedAt).not.toBeNull();
  expect(feedResult.observation).toMatchObject({ outcome: 'partial', attemptedAt: expect.any(String),
    lastSuccessAt: expect.any(String),
    latestDocumentAt: '2026-11-18', monitoredLanguages: ['en', 'fr'] });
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

  async function setFeedQuestion(question: string) {
    const setup = await createPolicySetups(db).readFileSetup({ ...owner, fileId });
    if (!setup) throw new Error('expected confirmed setup');
    await db.prepare('UPDATE policy_file_setup SET draft_json=?1 WHERE workspace_id=?2 AND id=?3')
      .bind(JSON.stringify({ ...setup.draft, question }), owner.workspaceId, fileId).run();
  }

  beforeAll(async () => {
    const name = 'workspace-feed-gazette-test';
    worker = new Miniflare({ telemetry: { enabled: false }, workers: [{ config: {
      name, compatibilityDate: '2026-10-22', env: { DB: { type: 'd1', id: name, dev: { remote: false } } },
      manifest: { mainModule: 'worker.js', modules: { 'worker.js': {
        type: 'esm', contents: 'export default { fetch() { return new Response(null); } };',
      } } },
    } }] });
    db = await worker.getD1Database('DB', name);
    await applyHomeAuthMigrations(db);
    await db.batch([
      db.prepare("INSERT INTO workspace(id,name) VALUES ('gazfeed','Gazette feed')"),
      db.prepare("INSERT INTO user(id,name,email,email_verified) VALUES ('owner','Owner','owner@example.test',1),('viewer','Viewer','viewer@example.test',1)"),
      db.prepare("INSERT INTO workspace_member(id,workspace_id,user_id,role_id) VALUES ('owner-gf','gazfeed','owner','owner'),('viewer-gf','gazfeed','viewer','viewer')"),
    ]);
    const setups = createPolicySetups(db);
    const draftId = crypto.randomUUID();
    const draft = { title: 'Cosmetics', question: 'cosmetics regulation', termEn: 'cosmetic',
      termFr: 'cosmétique', exclusionsEn: ['advertising'], exclusionsFr: ['publicité'] };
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

  it('sends both configured language criteria and records one shared success scope', async () => {
    await setFeedQuestion('M01 shared success scope');
    const covered: FeedCoverage[] = checkedCoverage();
    const successAt = '2026-12-01T12:00:00.000Z';
    const response = (checkedAt: string | null, coverage: FeedCoverage[] = covered) => Response.json({ records: [], coverage,
      hiddenExclusionCount: 0, checkedAt });
    const call = (request: (path: string, query: Record<string, string | number>) => Promise<Response>) =>
      readPolicyFileFeed(db, { ...owner, fileId }, { language: 'en', committeeRequest: request });
    let sent: Record<string, string | number> = {};
    const failedBeforeSuccess = await call(async () => new Response('unavailable', { status: 503 }));
    expect(failedBeforeSuccess.rows.some(row => row.meta.dateISO === '2026-11-18')).toBe(true);
    expect(failedBeforeSuccess.observation).toMatchObject({ outcome: 'failed', lastSuccessAt: null,
      coverageThrough: null, latestDocumentAt: '2026-11-18', monitoredLanguages: ['en', 'fr'] });
    const success = await call(async (_path, query) => { sent = query; return response(successAt); });
    expect(sent).toMatchObject({ termEn: 'cosmetic', termFr: 'cosmétique', exclusionsEn: 'advertising', exclusionsFr: 'publicité' });
    expect(success.observation).toMatchObject({ outcome: 'success', attemptedAt: expect.any(String), lastSuccessAt: expect.any(String),
      coverageThrough: null, monitoredLanguages: ['en', 'fr'] });
    expect(success.observation.lastSuccessAt).not.toBe(successAt);
    expect(Date.parse(success.observation.lastSuccessAt ?? '')).toBeGreaterThanOrEqual(
      Date.parse(success.observation.attemptedAt ?? ''));
    const frCheckedAt = '2026-12-01T12:01:00.000Z';
    const frView = await readPolicyFileFeed(db, { ...owner, fileId }, { language: 'fr',
      committeeRequest: async () => response(frCheckedAt) });
    expect(frView.observation.lastSuccessAt).not.toBe(frCheckedAt);
  }, 15_000);

  it('keeps partial success through later failed retrievals', async () => {
    await setFeedQuestion('M01 partial retention scope');
    const covered: FeedCoverage[] = checkedCoverage();
    const response = (checkedAt: string | null, coverage: FeedCoverage[] = covered) => Response.json({ records: [], coverage,
      hiddenExclusionCount: 0, checkedAt });
    const call = (request: (path: string, query: Record<string, string | number>) => Promise<Response>) =>
      readPolicyFileFeed(db, { ...owner, fileId }, { language: 'en', committeeRequest: request });
    const partialCoverage = covered.map(item => item.source === 'gazette'
      ? { ...item, state: 'partial' as const,
        languages: {
          en: { state: 'partial' as const, reason: 'partial-source-window' as const },
          fr: { state: 'partial' as const, reason: 'partial-source-window' as const },
        } }
      : item);
    const staleCheckedAt = '2001-01-01T00:00:00.000Z';
    const partial = await call(async () => response(staleCheckedAt, partialCoverage));
    expect(partial.observation).toMatchObject({ outcome: 'partial', attemptedAt: expect.any(String),
      lastSuccessAt: expect.any(String) });
    expect(partial.observation.lastSuccessAt).not.toBe(staleCheckedAt);
    const partialSuccessAt = partial.observation.lastSuccessAt;
    const failed = await call(async () => new Response('unavailable', { status: 503 }));
    expect(failed.observation).toMatchObject({ outcome: 'failed', attemptedAt: expect.any(String),
      lastSuccessAt: partialSuccessAt });
    expect(failed.checkedAt).toBeNull();
    for (const request of [
      async () => { throw new Error('timeout'); },
      async () => new Response('{not-json', { status: 200 }),
    ]) {
      const unavailable = await call(request);
      expect(unavailable.observation).toMatchObject({ outcome: 'failed', attemptedAt: expect.any(String),
        lastSuccessAt: partialSuccessAt });
      expect(unavailable.checkedAt).toBeNull();
    }
  }, 15_000);

  it('does not infer success for unavailable sources and isolates changed and question-only scopes', async () => {
    const covered: FeedCoverage[] = checkedCoverage();
    const response = (checkedAt: string | null, coverage: FeedCoverage[] = covered) => Response.json({ records: [], coverage,
      hiddenExclusionCount: 0, checkedAt });
    const call = (request: (path: string, query: Record<string, string | number>) => Promise<Response>) =>
      readPolicyFileFeed(db, { ...owner, fileId }, { language: 'en', committeeRequest: request });
    await setFeedQuestion('M01 unavailable-source retention scope');
    const initialSuccess = await call(async () => response('2001-01-01T00:00:00.000Z'));
    const historicalLastSuccessAt = initialSuccess.observation.lastSuccessAt;
    const allUnavailable = await call(async () => response('2026-12-03T12:00:00.000Z',
      defaultFeedCoverage().map(item => ({ ...item, state: 'unavailable' as const }))));
    expect(allUnavailable.checkedAt).toBeNull();
    expect(allUnavailable.observation).toMatchObject({ outcome: 'unknown', lastSuccessAt: historicalLastSuccessAt,
      coverageThrough: null });

    const setup = await createPolicySetups(db).readFileSetup({ ...owner, fileId });
    if (!setup) throw new Error('expected confirmed setup');
    await db.prepare('UPDATE policy_file_setup SET draft_json=?1 WHERE workspace_id=?2 AND id=?3')
      .bind(JSON.stringify({ ...setup.draft, question: 'changed rule scope' }), owner.workspaceId, fileId).run();
    const changedScope = await call(async () => new Response('unavailable', { status: 503 }));
    expect(changedScope.observation).toMatchObject({ outcome: 'failed', lastSuccessAt: null,
      monitoredLanguages: ['en', 'fr'] });

    const questionSetup = await createPolicySetups(db).readFileSetup({ ...owner, fileId });
    if (!questionSetup) throw new Error('expected confirmed setup');
    await db.prepare('UPDATE policy_file_setup SET draft_json=?1 WHERE workspace_id=?2 AND id=?3')
      .bind(JSON.stringify({ ...questionSetup.draft, question: 'Cosmetics guidance', termEn: '', termFr: '',
        exclusionsEn: ['guidance'], exclusionsFr: ['publicité'] }), owner.workspaceId, fileId).run();
    let questionQuery: Record<string, string | number> = {};
    const questionObservation = await readPolicyFileFeed(db, { ...owner, fileId }, {
      language: 'fr', committeeRequest: async (_path, query) => { questionQuery = query; return new Response('unavailable', { status: 503 }); },
    });
    expect(questionQuery).toMatchObject({ question: 'Cosmetics guidance', termEn: '', termFr: '',
      exclusionsEn: 'guidance', exclusionsFr: 'publicité' });
    expect(questionObservation.observation).toMatchObject({ outcome: 'failed', monitoredLanguages: ['en'] });
  }, 15_000);

  it('persists partial success at local response-body completion, not the attempt or remote check time', async () => {
    await setFeedQuestion('M01 partial completion timestamp scope');
    const partialCoverage: FeedCoverage[] = defaultFeedCoverage().map(item => item.source === 'gazette'
      ? { ...item, state: 'partial' as const }
      : { ...item, state: 'unavailable' as const });
    const payload = JSON.stringify({ records: [], coverage: partialCoverage, hiddenExclusionCount: 0,
      checkedAt: '2001-01-01T00:00:00.000Z' });
    let finishBody!: () => void;
    const body = new ReadableStream<Uint8Array>({
      start(controller) {
        finishBody = () => {
          controller.enqueue(new TextEncoder().encode(payload));
          controller.close();
        };
      },
    });
    let signalRequest!: () => void;
    const requestStarted = new Promise<void>(resolve => { signalRequest = resolve; });
    const pending = readPolicyFileFeed(db, { ...owner, fileId }, { language: 'en', committeeRequest: async () => {
      signalRequest();
      return new Response(body, { headers: { 'content-type': 'application/json' } });
    } });
    await requestStarted;
    await new Promise<void>(resolve => setTimeout(resolve, 25));
    const bodyCompletionTime = Date.now();
    finishBody();
    const result = await pending;
    const parsedAt = Date.now();

    expect(result.observation).toMatchObject({ outcome: 'partial', attemptedAt: expect.any(String),
      lastSuccessAt: expect.any(String), monitoredLanguages: ['en'] });
    expect(result.checkedAt).toBe(result.observation.lastSuccessAt);
    expect(result.checkedAt).not.toBe('2001-01-01T00:00:00.000Z');
    expect(result.weekChange.checkedAt).toBe(result.checkedAt);
    expect(Date.parse(result.observation.lastSuccessAt ?? ''))
      .toBeGreaterThan(Date.parse(result.observation.attemptedAt ?? ''));
    expect(Date.parse(result.observation.lastSuccessAt ?? '')).toBeGreaterThanOrEqual(bodyCompletionTime);
    expect(Date.parse(result.observation.lastSuccessAt ?? '')).toBeLessThanOrEqual(parsedAt);
    const persisted = await db.prepare(`SELECT outcome,last_success_at AS lastSuccessAt
      FROM policy_file_feed_observation WHERE workspace_id=?1 AND file_id=?2 AND last_success_at=?3`)
      .bind(owner.workspaceId, fileId, result.observation.lastSuccessAt)
      .first<{ outcome: string; lastSuccessAt: string | null }>();
    expect(persisted).toMatchObject({ outcome: 'partial', lastSuccessAt: result.observation.lastSuccessAt });
  }, 15_000);

  it('returns unknown without a request while retaining success across EN and FR views', async () => {
    await setFeedQuestion('M01 no-request observation scope');
    const covered: FeedCoverage[] = checkedCoverage();
    const response = (checkedAt: string) => Response.json({ records: [], coverage: covered,
      hiddenExclusionCount: 0, checkedAt });
    const success = await readPolicyFileFeed(db, { ...owner, fileId }, { language: 'en',
      committeeRequest: async () => response('2001-01-01T00:00:00.000Z') });
    expect(success.observation.outcome).toBe('success');
    const historicalLastSuccessAt = success.observation.lastSuccessAt;
    expect(historicalLastSuccessAt).toBeTruthy();

    const noAdapterFr = await readPolicyFileFeed(db, { ...owner, fileId }, { language: 'fr' });
    expect(noAdapterFr.observation).toMatchObject({ outcome: 'unknown', attemptedAt: null,
      lastSuccessAt: historicalLastSuccessAt, monitoredLanguages: ['en'] });

    const failed = await readPolicyFileFeed(db, { ...owner, fileId }, { language: 'fr',
      committeeRequest: async () => new Response('unavailable', { status: 503 }) });
    expect(failed.observation).toMatchObject({ outcome: 'failed', lastSuccessAt: historicalLastSuccessAt });
    expect(failed.observation.attemptedAt).toEqual(expect.any(String));

    const noAdapterEn = await readPolicyFileFeed(db, { ...owner, fileId }, { language: 'en' });
    expect(noAdapterEn.observation).toMatchObject({ outcome: 'unknown', attemptedAt: null,
      lastSuccessAt: historicalLastSuccessAt, monitoredLanguages: ['en'] });
  }, 15_000);

  it('keeps newer verified success when older failed and partial requests complete later', async () => {
    await setFeedQuestion('M01 stale completion ordering scope');
    const baseTime = new Date('2038-05-06T07:08:09.000Z');
    vi.useFakeTimers({ now: baseTime });
    try {
      const fullCoverage: FeedCoverage[] = checkedCoverage();
      const partialCoverage: FeedCoverage[] = defaultFeedCoverage().map(item => item.source === 'gazette'
        ? { ...item, state: 'partial' as const }
        : { ...item, state: 'unavailable' as const });
      const gate = <T,>() => {
        let resolve!: (value: T) => void;
        const promise = new Promise<T>(done => { resolve = done; });
        return { promise, resolve };
      };
      const failStarted = gate<void>();
      const partialStarted = gate<void>();
      const successStarted = gate<void>();
      const failResponse = gate<Response>();
      const partialResponse = gate<Response>();
      const successResponse = gate<Response>();

      const failedAttempt = readPolicyFileFeed(db, { ...owner, fileId }, { language: 'en',
        committeeRequest: async () => { failStarted.resolve(undefined); return failResponse.promise; } });
      await failStarted.promise;
      const partialAttempt = readPolicyFileFeed(db, { ...owner, fileId }, { language: 'en',
        committeeRequest: async () => { partialStarted.resolve(undefined); return partialResponse.promise; } });
      await partialStarted.promise;
      const newerSuccess = readPolicyFileFeed(db, { ...owner, fileId }, { language: 'en',
        committeeRequest: async () => { successStarted.resolve(undefined); return successResponse.promise; } });
      await successStarted.promise;

      const newerSuccessTime = new Date(baseTime.getTime() + 2_000).toISOString();
      vi.setSystemTime(new Date(newerSuccessTime));
      successResponse.resolve(Response.json({ records: [], coverage: fullCoverage, hiddenExclusionCount: 0,
        checkedAt: newerSuccessTime }));
      const verified = await newerSuccess;
      expect(verified.observation).toMatchObject({ outcome: 'success', attemptedAt: baseTime.toISOString(),
        lastSuccessAt: newerSuccessTime });

      failResponse.resolve(new Response('unavailable', { status: 503 }));
      const staleFailure = await failedAttempt;
      partialResponse.resolve(Response.json({ records: [], coverage: partialCoverage, hiddenExclusionCount: 0,
        checkedAt: '2001-01-01T00:00:00.000Z' }));
      const stalePartial = await partialAttempt;
      expect(staleFailure.observation).toMatchObject({ outcome: 'success', attemptedAt: baseTime.toISOString(),
        lastSuccessAt: newerSuccessTime });
      expect(stalePartial.observation).toMatchObject({ outcome: 'success', attemptedAt: baseTime.toISOString(),
        lastSuccessAt: newerSuccessTime });

      const persisted = await db.prepare(`SELECT outcome,attempted_at AS attemptedAt,last_success_at AS lastSuccessAt
        FROM policy_file_feed_observation WHERE workspace_id=?1 AND file_id=?2 AND last_success_at=?3`)
        .bind(owner.workspaceId, fileId, newerSuccessTime)
        .first<{ outcome: string; attemptedAt: string; lastSuccessAt: string }>();
      expect(persisted).toMatchObject({ outcome: 'success', attemptedAt: baseTime.toISOString(),
        lastSuccessAt: newerSuccessTime });
    } finally {
      vi.useRealTimers();
    }
  }, 30_000);

  it('fails closed without writing when asked to save a legacy live record', async () => {
    const gazette = createPolicyGazette(db);
    const input = {
      recordId: 'gazette:pii:en:2026-11-18:v160:n23:live1', title: 'Live record to save',
      citationUrl: 'https://gazette.gc.ca/rp-pr/p2/2026/2026-11-18/html/live1-eng.html',
      part: 'II' as const, publicationDate: '2026-11-18',
    };
    await expect(gazette.saveLiveReference({ ...viewer, fileId }, input)).rejects.toMatchObject({ status: 403 });
    await expect(gazette.saveLiveReference({ ...owner, fileId }, input)).rejects.toMatchObject({ status: 400 });
    await expect(gazette.saveLiveReference({ ...owner, fileId }, input)).rejects.toMatchObject({ status: 400 });
    const refs = await gazette.references({ ...viewer, fileId });
    expect(refs.filter(ref => ref.citation === 'Live record to save')).toHaveLength(0);
    await expect(gazette.saveLiveReference({ ...owner, fileId }, { ...input,
      citationUrl: 'https://example.test/not-gazette' })).rejects.toMatchObject({ status: 400 });
    expect((await gazette.references({ ...viewer, fileId })).filter(ref => ref.citation === 'Live record to save')).toHaveLength(0);
  }, 15_000);
});
