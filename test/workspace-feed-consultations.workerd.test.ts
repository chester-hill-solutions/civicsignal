import { build } from 'esbuild';
import { Miniflare } from 'miniflare';
import { readFileSync } from 'node:fs';
import { readFile } from 'node:fs/promises';
import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import { CONSULTATION_ATTRIBUTIONS, consultationFromRow, parseConsultationCsv, readConsultationDictionary } from '../src/corpora/consultations';
import { prepareWorkspaceKey } from '../src/key-operations';
import { feedResponseSchema } from '../src/web/policy-file-feed';
import { splitSqlStatements } from './helpers/home-migrations';

const name = 'workspace-feed-consultations';
const path = 'https://local.invalid/api/workspace/feed';
const observedAt = '2026-12-17T15:15:00.000Z';
const workspace = prepareWorkspaceKey('consultation-feed', 'local fixture');

describe.runIf(process.env.CIVICSIGNAL_WORKERD_TESTS === '1')('workspace consultations feed in bundled Workerd', () => {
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
        CONSULTATIONS_PREVIEW: { type: 'text', value: 'on' },
        API_KEY_USAGE: { type: 'durable-object', worker: name, exportName: 'ApiKeyUsageDO' },
      },
      exports: { ApiKeyUsageDO: { type: 'durable-object', storage: 'sqlite' } },
      manifest: { mainModule: 'worker.js', modules: { 'worker.js': { type: 'esm', contents } } },
    } }] });
    const db = await mf.getD1Database('CIVIC_DB', name);
    for (const file of ['migrations/0005_workspace_auth.sql', 'migrations/0019_workspace_key_lifecycle.sql', 'services/consultations/migrations/0001_consultations.sql']) {
      await db.batch(splitSqlStatements(await readFile(file, 'utf8')).map(sql => db.prepare(sql)));
    }
    const csvText = readFileSync('test/fixtures/consultations/catalogue.csv', 'utf8');
    const dictionary = readConsultationDictionary(JSON.parse(readFileSync('test/fixtures/consultations/schema.json', 'utf8')));
    const rows = parseConsultationCsv(csvText).rows;
    const revision = 'f'.repeat(64);
    const statements = [
      db.prepare("INSERT INTO workspace (id) VALUES ('consultation-feed')"),
      db.prepare("INSERT INTO civic_workspace_billing (workspace_id,plan,fuse_limit) VALUES ('consultation-feed','free',30)"),
      db.prepare(workspace.sql),
      db.prepare(`INSERT INTO consultations_catalogues
        (source, observed_at, revision, csv_sha256, schema_sha256, csv_source_json, schema_source_json, record_count)
        VALUES (?,?,?,?,?,?,?,?)`).bind('canada', observedAt, revision, 'a'.repeat(64), 'b'.repeat(64),
          '{}', '{}', rows.length),
    ];
    const insertItem = db.prepare(`INSERT INTO consultation_items
      (id, published_hash, facts_json, search_en, search_fr, first_observed_at, revision, removed_at, last_seen_before_removal)
      VALUES (?,?,?,?,?,?,?,?,?)`);
    const insertRevision = db.prepare(`INSERT INTO consultations_revisions
      (id, observed_at, revision, event, changed_fields_json, facts_json) VALUES (?,?,?,?,?,?)`);
    for (const row of rows) {
      const { facts, searchText } = consultationFromRow(row, dictionary, observedAt);
      const factsJson = JSON.stringify(facts);
      statements.push(
        insertItem.bind(facts.id, 'd'.repeat(64), factsJson, searchText.en, searchText.fr, observedAt, 1, null, null),
        insertRevision.bind(facts.id, observedAt, 1, 'added', '[]', factsJson),
      );
    }
    await db.batch(statements);
  }, 20_000);

  afterAll(async () => { await mf?.dispose(); });

  async function feed(query: string, token = workspace.rawKey) {
    return (await mf.getWorker(name)).fetch(`${path}?${query}`, { headers: { Authorization: `Bearer ${token}` } });
  }

  it('serves metadata-only consultation matches against the staging view schema', async () => {
    const response = await feed('termEn=phase%202&termFr=phase%202&language=fr');
    expect(response.status).toBe(200);
    const body = feedResponseSchema.parse(await response.json());
    const records = body.records.filter(record => record.source === 'consultation');
    expect(records.map(record => record.recordKey)).toEqual([
      'consultation:esdc-edsc_C-1235757:en', 'consultation:esdc-edsc_C-1235757:fr',
    ]);
    expect(records[0]).toMatchObject({
      source: 'consultation', kind: 'consultation',
      title: 'Early Engagement on Phase 2 Digital Technologies Accessibility Regulations (Accessible Canada Act)',
      meta: {
        type: 'Consultation', subtype: 'Employment and Social Development Canada · Open – Accepting Input',
        language: 'en', date: '2026-10-27', dateISO: '2026-10-27', body: CONSULTATION_ATTRIBUTIONS.en,
        deadline: '2027-01-29', deadlineState: 'stated', deadlineDateISO: '2027-01-29',
        officialUrl: 'https://www.canada.ca/en/employment-social-development/programs/accessible-canada/consultation-accessibility-regulations-information-communication-technologies-phase-two.html',
      },
      consultation: {
        id: 'esdc-edsc_C-1235757', ownerOrg: 'esdc-edsc', registrationNumber: 'C-1235757', language: 'en',
        title: 'Early Engagement on Phase 2 Digital Technologies Accessibility Regulations (Accessible Canada Act)',
        issuer: 'Employment and Social Development Canada', statusCode: 'O', status: 'Open – Accepting Input',
        startDate: '2026-10-27', endDate: '2027-01-29',
        officialUrl: 'https://www.canada.ca/en/employment-social-development/programs/accessible-canada/consultation-accessibility-regulations-information-communication-technologies-phase-two.html',
        sourceLinkKind: 'official', sourceLinkGap: false,
        observedAt, revision: 1, firstObservedAt: observedAt,
      },
      reader: { contentState: 'metadata-only' },
    });
    expect(Object.keys(records[0]?.consultation ?? {}).sort()).toEqual([
      'endDate', 'firstObservedAt', 'id', 'issuer', 'language', 'observedAt', 'officialUrl', 'ownerOrg',
      'registrationNumber', 'revision', 'sourceLinkGap', 'sourceLinkKind', 'startDate', 'status', 'statusCode', 'title',
    ]);
    expect(feedResponseSchema.safeParse({ ...body, records }).success).toBe(true);
    expect(JSON.stringify(records)).not.toMatch(/"evidenceProof"|"sourceKey"/u);
    expect(JSON.stringify(records))
      .not.toMatch(/Roundtable discussion|EN_MSC-Final-Report|reportUrl|report_available_online|facts_json|sections_json|excerpt|deadlineAt/u);
    expect(JSON.stringify(records))
      .not.toMatch(/"(?:description|rationale|audience|participationNotices|submissions|noticeText)":/u);
    const coverage = body.coverage.find(item => item.source === 'consultation');
    expect(coverage?.state).toBe('partial');
    expect(coverage?.languages).toEqual({
      en: { state: 'partial', reason: 'metadata-only-gaps', coverageThrough: '2026-12-17' },
      fr: { state: 'partial', reason: 'metadata-only-gaps', coverageThrough: '2026-12-17' },
    });
    expect(body.coverage.every(item => item.languages?.en !== undefined && item.languages?.fr !== undefined)).toBe(true);
    expect(coverage?.note).toContain('observed 2026-12-17T15:15:00.000Z');
    expect(coverage?.note).toContain(`revision ${'f'.repeat(64)}`);
    expect(coverage?.note).toContain('9 current records at observation');
  });

  it('requires workspace authentication for consultation records', async () => {
    const response = await mf.dispatchFetch(`${path}?termEn=accessibility&language=en`);
    expect(response.status).toBe(401);
  });
});
