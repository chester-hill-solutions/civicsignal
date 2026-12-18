import { build } from 'esbuild';
import { Miniflare } from 'miniflare';
import { readFile } from 'node:fs/promises';
import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import { prepareWorkspaceKey } from '../src/key-operations';
import { feedResponseSchema } from '../src/web/policy-file-feed';
import { splitSqlStatements } from './helpers/home-migrations';

const name = 'workspace-feed-funding';
const path = 'https://local.invalid/api/workspace/feed';
const observedAt = '2026-12-17T15:15:26Z';
const workspace = prepareWorkspaceKey('funding-feed', 'local fixture');
const metered = prepareWorkspaceKey('funding-feed-metered', 'local fixture');
const auth = { Authorization: `Bearer ${workspace.rawKey}` };
const nsercIndexes = { en: 'https://nserc-crsng.canada.ca/en/funding/funding-opportunity', fr: 'https://nserc-crsng.canada.ca/fr/financement/possibilite-de-financement' };
const esdcIndexes = { en: 'https://www.canada.ca/en/employment-social-development/services/funding/programs.html', fr: 'https://www.canada.ca/fr/emploi-developpement-social/services/financement/programmes.html' };

describe.runIf(process.env.CIVICSIGNAL_WORKERD_TESTS === '1')('workspace funding feed in bundled Workerd', () => {
  let mf: Miniflare;

  beforeAll(async () => {
    const bundle = await build({ entryPoints: ['src/index.ts'], bundle: true, format: 'esm', platform: 'browser',
      target: 'es2022', external: ['node:*', 'cloudflare:*'], write: false });
    const output = bundle.outputFiles[0];
    if (!output) throw new Error('Expected a bundled worker');
    const contents = output.text;
    mf = new Miniflare({ telemetry: { enabled: false }, workers: [{ config: {
      name, compatibilityDate: '2026-10-22', compatibilityFlags: ['nodejs_compat'],
      env: {
        CIVIC_DB: { type: 'd1', id: name, dev: { remote: false } },
        FUNDING_PREVIEW: { type: 'text', value: 'on' },
        API_KEY_USAGE: { type: 'durable-object', worker: name, exportName: 'ApiKeyUsageDO' },
      },
      exports: { ApiKeyUsageDO: { type: 'durable-object', storage: 'sqlite' } },
      manifest: { mainModule: 'worker.js', modules: { 'worker.js': { type: 'esm', contents } } },
    } }] });
    const db = await mf.getD1Database('CIVIC_DB', name);
    for (const file of ['migrations/0005_workspace_auth.sql', 'migrations/0019_workspace_key_lifecycle.sql', 'preview/funding/migrations/0001_funding.sql']) {
      await db.batch(splitSqlStatements(await readFile(file, 'utf8')).map(sql => db.prepare(sql)));
    }
    const insertCatalogue = db.prepare('INSERT INTO funding_catalogues VALUES (?,?,?,?,?)');
    const insertEdition = db.prepare(`INSERT INTO funding_editions
      (source,id,language,revision,title,url,status,status_text,availability,sections_json,search_text)
      VALUES (?,?,?,?,?,?,?,?,?,?,?)`);
    const insertSection = db.prepare(`INSERT INTO funding_sections
      (source,id,language,section_index,field,heading,text,url,normalized_heading,normalized_text)
      VALUES (?,?,?,?,?,?,?,?,?,?)`);
    const sections = JSON.stringify([{ field: 'deadline', heading: 'Deadline',
      text: 'SECRET_TERMS_MARKER_OFFICIAL_DEADLINE March 1, 2027',
      url: 'https://nserc-crsng.canada.ca/en/funding-opportunity/applied-research' }]);
    await db.batch([
      db.prepare("INSERT INTO workspace (id) VALUES ('funding-feed'), ('funding-feed-metered')"),
      db.prepare(`INSERT INTO civic_workspace_billing (workspace_id,plan,fuse_limit)
        VALUES ('funding-feed','free',30), ('funding-feed-metered','free',1)`),
      db.prepare(workspace.sql),
      db.prepare(metered.sql),
      insertCatalogue.bind('nserc', observedAt, 'r-nserc', JSON.stringify(nsercIndexes), '[]'),
      insertCatalogue.bind('esdc', '2026-12-16T15:15:26Z', 'r-esdc', JSON.stringify(esdcIndexes), JSON.stringify([
        { language: 'en', id: null, url: esdcIndexes.en, reason: 'Publisher index gap fixture.' }])),
      insertEdition.bind('nserc', 'nserc-applied-research', 'en', 'r-nserc', 'Applied Research and Development grants',
        'https://nserc-crsng.canada.ca/en/funding-opportunity/applied-research-and-development-grants',
        'open', 'Open', 'published', sections, 'applied research and development grants'),
      insertEdition.bind('esdc', 'esdc-skills-success', 'en', 'r-esdc', 'Skills for Success',
        'https://www.canada.ca/en/employment-social-development/services/funding/skills-success.html',
        'closed', 'Not accepting applications', 'metadata-only', sections, 'skills for success'),
      insertSection.bind('nserc', 'nserc-applied-research', 'en', 0, 'deadline', 'Deadline',
        'SECRET_TERMS_MARKER_OFFICIAL_DEADLINE March 1, 2027',
        'https://nserc-crsng.canada.ca/en/funding-opportunity/applied-research', 'deadline',
        'secret_terms_marker_official_deadline march 1 2027'),
    ]);
  }, 20_000);

  afterAll(async () => { await mf?.dispose(); });

  async function feed(query: string, token = workspace.rawKey) {
    return (await mf.getWorker(name)).fetch(`${path}?${query}`, { headers: { Authorization: `Bearer ${token}` } });
  }

  it('serves metadata-only funding matches without text or derived deadlines', async () => {
    const response = await feed('termEn=applied&language=en');
    expect(response.status).toBe(200);
    const body = feedResponseSchema.parse(await response.json());
    expect(body.records).toHaveLength(1);
    expect(body.records[0]).toMatchObject({
      recordKey: 'funding:nserc-applied-research:en', source: 'funding', kind: 'funding',
      meta: { type: 'Funding opportunity', subtype: 'NSERC · Open', language: 'en',
        officialUrl: 'https://nserc-crsng.canada.ca/en/funding-opportunity/applied-research-and-development-grants' },
      reader: { contentState: 'metadata-only' },
    });
    expect(body.records[0]?.excerpt).toBeUndefined();
    expect(JSON.stringify(body.records))
      .not.toMatch(/SECRET_TERMS_MARKER|sections_json|evidenceProof|sourceKey|excerpt|revision|details_json|deadlineAt|deadlineDateISO|deadlineState|"consultation":/u);
    expect(JSON.stringify(body)).not.toMatch(/SECRET_TERMS_MARKER|sections_json|details_json/u);
    expect(body.coverage.find(item => item.source === 'funding')).toMatchObject({
      state: 'partial',
      note: expect.stringContaining('NSERC: retained catalogue observed 2026-12-17'),
      languages: {
        en: { state: 'partial', reason: 'metadata-only-gaps', coverageThrough: '2026-12-17' },
        fr: { state: 'not-configured', reason: 'missing-language-terms' },
      },
    });
    expect(body.coverage.every(item => item.languages?.en !== undefined && item.languages?.fr !== undefined)).toBe(true);
    expect(body.coverage.find(item => item.source === 'funding')?.note)
      .toContain('ESDC: retained catalogue observed 2026-12-16');
  });

  it('enforces workspace authentication, workspace headers and the retrieval fuse', async () => {
    const url = `${path}?termEn=applied&language=en`;
    expect((await mf.dispatchFetch(url)).status).toBe(401);
    const meteredHeaders = { Authorization: `Bearer ${metered.rawKey}` };
    expect((await mf.dispatchFetch(url, { headers: { ...meteredHeaders, 'X-CivicSignal-Workspace': 'funding-feed' } })).status).toBe(403);
    const allowed = await mf.dispatchFetch(url, { headers: { ...meteredHeaders, 'X-CivicSignal-Workspace': 'funding-feed-metered' } });
    expect(allowed.status).toBe(200);
    expect((await mf.dispatchFetch(url, { headers: meteredHeaders })).status).toBe(429);
  });
});
