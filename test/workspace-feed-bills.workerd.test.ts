import { build } from 'esbuild';
import { Miniflare } from 'miniflare';
import { readFile } from 'node:fs/promises';
import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import { prepareWorkspaceKey } from '../src/key-operations';
import { normalizeForSearch } from '../src/text';
import { feedResponseSchema } from '../src/web/policy-file-feed';
import { splitSqlStatements } from './helpers/home-migrations';

const name = 'workspace-feed-bills';
const disabledName = 'workspace-feed-bills-disabled';
const path = 'https://local.invalid/api/workspace/feed';
const observedAt = '2026-11-27T12:00:00.000Z'; // Controlled fixture observation.
const firstReadingDate = '2025-06-06'; // Controlled fixture date, not a claim about C-5.
const workspace = prepareWorkspaceKey('bill-feed', 'local fixture');
const metered = prepareWorkspaceKey('bill-feed-metered', 'local fixture');
const auth = { Authorization: `Bearer ${workspace.rawKey}` };

// C-5's native ID and bilingual official URLs are attested in
// docs/evidence/2026-11-27/library-legislative-summaries.json (C-5 editions).
// All fixture titles and statuses below are controlled, not source claims.
const editions = {
  en: { title: 'Free Trade and Labour Mobility', status: 'Controlled fixture status EN',
    officialUrl: 'https://www.parl.ca/legisinfo/en/bill/45-1/c-5' },
  fr: { title: 'Libre-échange et mobilité de la main-d’œuvre', status: 'Statut du scénario de test FR',
    officialUrl: 'https://www.parl.ca/legisinfo/fr/projet-de-loi/45-1/c-5' },
};

describe.runIf(process.env.CIVICSIGNAL_WORKERD_TESTS === '1')('retained workspace bill feed in bundled Workerd', () => {
  let mf: Miniflare;

  beforeAll(async () => {
    const bundle = await build({ entryPoints: ['src/index.ts'], bundle: true, format: 'esm', platform: 'browser',
      target: 'es2022', external: ['node:*', 'cloudflare:*'], write: false });
    const contents = bundle.outputFiles[0]!.text;
    mf = new Miniflare({ telemetry: { enabled: false }, workers: [name, disabledName].map(worker => ({ config: {
      name: worker, compatibilityDate: '2026-10-22', compatibilityFlags: ['nodejs_compat'],
      env: {
        CIVIC_DB: { type: 'd1', id: name, dev: { remote: false } },
        API_KEY_USAGE: { type: 'durable-object', worker, exportName: 'ApiKeyUsageDO' },
        PARLIAMENT_CATALOGUE_PREVIEW: { type: 'text', value: worker === name ? 'on' : 'off' },
      },
      exports: { ApiKeyUsageDO: { type: 'durable-object', storage: 'sqlite' } },
      manifest: { mainModule: 'worker.js', modules: { 'worker.js': { type: 'esm', contents } } },
    } })) });
    const db = await mf.getD1Database('CIVIC_DB', name);
    for (const file of ['migrations/0005_workspace_auth.sql', 'migrations/0019_workspace_key_lifecycle.sql', 'preview/parliament/migrations/0001_catalogues.sql']) {
      await db.batch(splitSqlStatements(await readFile(file, 'utf8')).map(sql => db.prepare(sql)));
    }
    await db.batch([
      db.prepare("INSERT INTO workspace (id) VALUES ('bill-feed'), ('bill-feed-metered')"),
      db.prepare(`INSERT INTO civic_workspace_billing (workspace_id,plan,fuse_limit)
        VALUES ('bill-feed','free',30), ('bill-feed-metered','free',1)`),
      db.prepare(workspace.sql),
      db.prepare(metered.sql),
      db.prepare("INSERT INTO parliament_catalogues VALUES ('bills','45-1',?,?,4)").bind(observedAt, 'a'.repeat(64)),
      ...(['en', 'fr'] as const).flatMap(language => {
        const { title, status, officialUrl } = editions[language];
        const put = (key: string, rowTitle: string, url: string, date: string | null, legisInfoId: number, rowStatus: string) =>
          db.prepare(`INSERT INTO parliament_editions
            (collection,session,key,language,title,summary,date,url,search_text,details_json)
            VALUES ('bills','45-1',?,?,?,?,?,?,?,?)`).bind(key, language, rowTitle, rowStatus, date, url,
            normalizeForSearch([key, rowTitle, rowStatus].join(' ')), JSON.stringify({ kind: 'bill', legisInfoId, status: rowStatus }));
        return [
          put('c-5', title, officialUrl, firstReadingDate, 13547622, status),
          put('c-6', `${title} – Controlled fixture without a date`, officialUrl.replace('c-5', 'c-6'), null, 2, status),
          put('c-7', 'Mismatched citation fixture', officialUrl, firstReadingDate, 3, status),
          put('c-8', 'Title used as status fixture', officialUrl.replace('c-5', 'c-8'), firstReadingDate, 4, 'Title used as status fixture'),
        ];
      }),
    ]);
  }, 20_000);

  afterAll(async () => { await mf?.dispose(); });

  async function feed(query: string, worker = name) {
    const response = await (await mf.getWorker(worker)).fetch(`${path}?${query}`, { headers: auth });
    expect(response.status).toBe(200);
    return feedResponseSchema.parse(await response.json());
  }

  it('returns localized retained metadata, source-date semantics and truthful coverage', async () => {
    const { records, coverage } = await feed('termEn=labour&termFr=mobilite&language=fr'
      + '&gazetteSince=2026-11-16&gazetteUntil=2026-11-20');
    expect(records.map(record => record.recordKey)).toEqual([
      'bill:45-1/c-5:fr', 'bill:45-1/c-5:en', 'bill:45-1/c-6:fr', 'bill:45-1/c-6:en',
    ]);
    for (const [index, language] of (['fr', 'en'] as const).entries()) {
      const { title, status, officialUrl } = editions[language];
      expect(records[index]).toMatchObject({
        source: 'bill', kind: 'bill', title, matchReasons: ['term'],
        meta: { language, officialUrl, date: firstReadingDate, dateISO: firstReadingDate },
        bill: { session: '45-1', key: 'c-5', legisInfoId: 13547622, status, firstReadingDate },
        reader: { contentState: 'metadata-only' },
      });
    }
    expect(records[2]?.bill?.firstReadingDate).toBeNull();
    expect(records[2]?.meta.dateISO).toBeUndefined();
    const billCoverage = coverage.find(item => item.source === 'bill');
    expect(billCoverage).toMatchObject({ state: 'partial', note: expect.stringContaining('No live status check or exhaustive monitoring.') });
    expect(billCoverage?.note).toContain('FR: retained snapshot observed 2026-11-27.');
    expect(billCoverage?.note).toContain('EN: retained snapshot observed 2026-11-27.');
    expect(billCoverage?.languages).toEqual({
      en: { state: 'partial', reason: 'metadata-only-gaps', coverageThrough: '2026-11-27' },
      fr: { state: 'partial', reason: 'metadata-only-gaps', coverageThrough: '2026-11-27' },
    });
  });

  it('honors bounded results, configured languages, exclusions, session and exact terms', async () => {
    const limited = await feed('termEn=labour&termFr=mobilite&language=fr&limit=1');
    expect(limited.records.map(record => record.recordKey)).toEqual(['bill:45-1/c-5:fr']);

    const english = await feed('termEn=labour&language=fr&exclusionsEn=without%20a%20date');
    expect(english.records.map(record => record.recordKey)).toEqual(['bill:45-1/c-5:en']);
    expect(english.hiddenExclusionCount).toBe(1);

    expect((await feed('termFr=labour')).records).toEqual([]);
    expect((await feed('termEn=labour+migration')).records).toEqual([]);
    const otherSession = await feed('session=44-1&termEn=labour');
    expect(otherSession.records).toEqual([]);
    expect(otherSession.coverage.find(item => item.source === 'bill')).toMatchObject({ state: 'not-covered' });
  });

  it('fails closed for an invalid citation, missing source status and disabled or unsearched coverage', async () => {
    for (const term of ['mismatched', 'title+used']) {
      const result = await feed(`termEn=${term}`);
      expect(result.records).toEqual([]);
      expect(result.coverage.find(item => item.source === 'bill')?.note).toContain('lacked valid bill metadata');
    }
    const disabled = await feed('termEn=labour', disabledName);
    expect(disabled.records).toEqual([]);
    expect(disabled.coverage.find(item => item.source === 'bill')).toMatchObject({
      state: 'not-covered', note: expect.stringContaining('disabled'),
      languages: {
        en: { state: 'not-connected', reason: 'preview-disabled' },
        fr: { state: 'not-configured', reason: 'missing-language-terms' },
      },
    });
    const unsearched = await feed('');
    expect(unsearched.records).toEqual([]);
    expect(unsearched.checkedAt).toBeNull();
    expect(unsearched.coverage.find(item => item.source === 'bill')?.note).toContain('no watch term');
    expect(unsearched.coverage.every(item => item.languages?.en !== undefined && item.languages?.fr !== undefined)).toBe(true);
  });

  it('uses workspace authentication, workspace header checks and the retrieval fuse', async () => {
    const url = `${path}?termEn=labour`;
    const headers = { Authorization: `Bearer ${metered.rawKey}` };
    expect((await mf.dispatchFetch(url)).status).toBe(401);
    expect((await mf.dispatchFetch(url, { headers: { ...headers, 'X-CivicSignal-Workspace': 'bill-feed' } })).status).toBe(403);
    const allowed = await mf.dispatchFetch(url, { headers: { ...headers, 'X-CivicSignal-Workspace': 'bill-feed-metered' } });
    expect(allowed.status).toBe(200);
    const body = await allowed.json() as Record<string, unknown>;
    expect(body.records).toEqual(expect.arrayContaining([expect.objectContaining({ recordKey: 'bill:45-1/c-5:en' })]));
    expect(JSON.stringify(body)).not.toMatch(/evidenceProof|sourceKey|excerpt|revision|details_json/);
    expect((await mf.dispatchFetch(url, { headers })).status).toBe(429);
  });
});
