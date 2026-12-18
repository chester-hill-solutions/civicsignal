import { readFile, readdir } from 'node:fs/promises';
import { Miniflare } from 'miniflare';
import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import { BILLS_CANADA } from '../src/corpora/policies';
import { assemblePolicyBrief, policyBriefFingerprint } from '../src/web/policy-brief';
import type { BillEvidenceInput } from '../src/web/policy-evidence.server';
import { createPolicyFiles } from '../src/web/policy-files.server';
import { createSavedPolicyBriefs } from '../src/web/policy-saved-briefs.server';
import { splitSqlStatements } from './helpers/home-migrations';

const owner = { workspaceId: 'bill-workspace', fileId: 'bill-file', userId: 'owner' };
const writer = { ...owner, userId: 'writer' };
const viewer = { ...owner, userId: 'viewer' };
const alternateFile = { ...owner, fileId: 'alternate-file' };
const alternateWorkspace = { ...owner, workspaceId: 'another-workspace' };
const secret = 'disposable-bill-evidence-test-secret-123';
const observedAt = '2026-12-01T00:00:00.000Z';
const bill: BillEvidenceInput = {
  source: 'bill', session: '45-1', key: 's-2', legisInfoId: 22, language: 'en',
  officialUrl: 'https://www.parl.ca/legisinfo/en/bill/45-1/s-2',
  title: 'An Act respecting an example', status: 'At second reading in the Senate', firstReadingDate: '2025-05-28',
};
const migration = '0025_policy_file_bill_evidence.sql';
const d1Timeout = 90_000;

describe.runIf(process.env.CIVICSIGNAL_WORKERD_TESTS === '1')('bill evidence in disposable Workerd D1', () => {
  let worker: Miniflare;
  let db: D1Database;
  let files: ReturnType<typeof createPolicyFiles>;
  let previousRows: Awaited<ReturnType<typeof storedRows>>;

  async function applyMigration(filename: string) {
    const sql = await readFile(`services/home/auth-migrations/${filename}`, 'utf8');
    await db.batch(splitSqlStatements(sql).map(statement => db.prepare(statement)));
  }

  async function storedRows() {
    const results = await db.batch<{ source: string }>([
      db.prepare('SELECT * FROM policy_file_source_evidence ORDER BY source'),
      db.prepare('SELECT * FROM policy_file_source_evidence_observation ORDER BY source'),
    ]);
    return results.map(result => result.results);
  }

  beforeAll(async () => {
    const name = 'policy-bill-evidence-test';
    worker = new Miniflare({ telemetry: { enabled: false }, workers: [{ config: {
      name, compatibilityDate: '2026-10-22', env: { DB: { type: 'd1', id: name, dev: { remote: false } } },
      manifest: { mainModule: 'worker.js', modules: { 'worker.js': {
        type: 'esm', contents: 'export default { fetch() { return new Response(null); } };',
      } } },
    } }] });
    db = await worker.getD1Database('DB', name);
    const migrations = (await readdir('services/home/auth-migrations')).filter(name => name.endsWith('.sql')).sort();
    for (const filename of migrations.filter(name => name < migration)) await applyMigration(filename);
    await db.batch([
      db.prepare(`INSERT INTO workspace(id,name) VALUES
        ('bill-workspace','Bill workspace'), ('another-workspace','Another workspace')`),
      db.prepare(`INSERT INTO user(id,name,email,email_verified) VALUES
        ('owner','Owner','owner@example.test',1), ('writer','Writer','writer@example.test',1),
        ('viewer','Viewer','viewer@example.test',1)`),
      db.prepare(`INSERT INTO workspace_member(id,workspace_id,user_id,role_id) VALUES
        ('owner','bill-workspace','owner','owner'), ('writer','bill-workspace','writer','member'),
        ('viewer','bill-workspace','viewer','viewer'), ('other-owner','another-workspace','owner','owner')`),
      db.prepare(`INSERT INTO policy_file(workspace_id,id,title,created_by) VALUES
        ('bill-workspace','bill-file','Bills','owner'), ('bill-workspace','alternate-file','Alternate file','owner'),
        ('another-workspace','bill-file','Other workspace file','owner')`),
    ]);
    files = createPolicyFiles(db, { evidenceSecret: secret, evidenceClock: () => Date.parse(observedAt) });
    for (const source of [
      { source: 'committee', sourceId: 'legacy-committee', language: 'en', kind: 'meeting', title: 'Committee meeting',
        citation: 'Committee meeting', officialUrl: 'https://www.ourcommons.ca/DocumentViewer/en/45-1/ENVI/meeting-1' },
      { source: 'hansard', sourceId: 'hansard:en:45-1-174:13741495', language: 'en', kind: 'Speech', title: 'Hansard speech',
        citation: 'House of Commons Debates, sitting 174', chamber: 'house', speaker: 'The Deputy Speaker',
        officialUrl: 'https://www.ourcommons.ca/DocumentViewer/en/45-1/house/sitting-174#Int-13741495' },
    ] as const) {
      const issued = (await files.issueSourceEvidenceProof(owner, source))!;
      await files.saveSourceEvidence({ ...owner, proof: issued.proof });
    }
    const statute = (await files.issueEvidenceProof(owner, { sourceId: 'legacy-statute', language: 'en',
      act: 'Legacy Act', section: '1', citation: 'Legacy Act, s. 1', attribution: 'Justice Laws Website', excerpt: null,
      sourceUrl: 'https://laws-lois.justice.gc.ca/eng/acts/C-2/section-1.html' }))!;
    await files.saveEvidence({ ...owner, proof: statute });
    previousRows = await storedRows();
    await applyMigration(migration);
  }, d1Timeout);

  afterAll(async () => { await worker?.dispose(); }, 30_000);

  it('preserves old rows, indexes, foreign keys and append-only guards when upgrading populated tables', async () => {
    expect(previousRows.map(rows => rows.map(row => row.source))).toEqual([
      ['committee', 'hansard'], ['committee', 'hansard', 'statute'],
    ]);
    expect(await storedRows()).toEqual(previousRows);
    const tables = ['policy_file_source_evidence', 'policy_file_source_evidence_observation'];
    for (const table of tables) {
      const index = table.endsWith('_observation') ? `${table}_idx` : `${table}_recent_idx`;
      expect(await db.prepare(`PRAGMA index_list(${table})`).all()).toMatchObject({ results: expect.arrayContaining([
        expect.objectContaining({ name: index, origin: 'c' }), expect.objectContaining({ origin: 'pk' }),
      ]) });
      expect(await db.prepare(`PRAGMA foreign_key_list(${table})`).all()).toMatchObject({ results: expect.arrayContaining([
        expect.objectContaining({ table: 'workspace', from: 'workspace_id', to: 'id', on_delete: 'RESTRICT' }),
        expect.objectContaining({ table: 'policy_file', from: 'workspace_id', to: 'workspace_id', on_delete: 'CASCADE' }),
        expect.objectContaining({ table: 'policy_file', from: 'file_id', to: 'id', on_delete: 'CASCADE' }),
      ]) });
      await expect(db.prepare(`UPDATE ${table} SET observed_at='changed' WHERE source='committee'`).run()).rejects.toThrow('append-only');
      await expect(db.prepare(`DELETE FROM ${table} WHERE source='hansard'`).run()).rejects.toThrow('append-only');
    }
    expect((await db.prepare('PRAGMA foreign_key_check').all()).results).toEqual([]);
  }, d1Timeout);

  it('rejects direct bill inserts that would retain bill text, spans, stage data or non-metadata revision identities', async () => {
    const metadata = { session: bill.session, key: bill.key, legisInfoId: bill.legisInfoId,
      status: bill.status, firstReadingDate: bill.firstReadingDate };
    const insert = db.prepare(`INSERT INTO policy_file_source_evidence(
      workspace_id,file_id,source,source_id,revision_id,revision_basis,language,kind,title,citation,official_url,
      source_date,attribution,excerpt,anchors_json,metadata_json,observed_at)
      VALUES (?1,?2,'bill','45-1/s-2',?3,?4,'en','bill',?5,'Bill S-2 (45-1)',?6,?7,?8,?9,?10,?11,?12)`);
    const bindings = [owner.workspaceId, owner.fileId, 'a'.repeat(64), 'metadata-fingerprint-v1', bill.title, bill.officialUrl,
      bill.firstReadingDate, BILLS_CANADA.attribution] as const;
    for (const [excerpt, anchors, json] of [
      ['bill text', null, metadata], [null, '[]', metadata], [null, 'null', metadata],
      [null, null, { ...metadata, summary: 'Bill text' }], [null, null, { ...metadata, stage: 'invented' }],
      [null, null, { ...metadata, legisInfoId: 0 }], [null, null, { ...metadata, legisInfoId: '22' }],
      [null, null, { ...metadata, firstReadingDate: undefined }],
    ] as const) {
      await expect(insert.bind(...bindings, excerpt, anchors, JSON.stringify(json), observedAt).run())
        .rejects.toThrow('bill evidence must contain only catalogue metadata');
    }
    const [workspaceId, fileId, revisionId, , ...rest] = bindings;
    await expect(insert.bind(workspaceId, fileId, revisionId, 'source-native-revision-id', ...rest,
      null, null, JSON.stringify(metadata), observedAt).run()).rejects.toThrow('bill evidence must contain only catalogue metadata');
    await expect(insert.bind(workspaceId, 'missing-file', revisionId, 'metadata-fingerprint-v1', ...rest,
      null, null, JSON.stringify(metadata), observedAt).run()).rejects.toThrow('FOREIGN KEY');
    expect((await db.prepare(`SELECT count(*) AS count FROM policy_file_source_evidence WHERE source='bill'`).first()))
      .toEqual({ count: 0 });
  }, d1Timeout);

  it('saves exact bill revisions and observations idempotently and selects only the explicitly added revision', async () => {
    const first = (await files.issueSourceEvidenceProof(owner, bill))!;
    expect(first.sourceKey).toBe(JSON.stringify(['bill', '45-1/s-2', first.evidence.revisionId, 'metadata-fingerprint-v1', 'en']));
    const save = { ...owner, proof: first.proof, title: 'Forged title', excerpt: 'Untrusted text' };
    expect((await Promise.all([files.saveSourceEvidence(save), files.saveSourceEvidence(save)])).sort())
      .toEqual(['already-saved', 'saved']);
    expect(await files.addEvidenceToBrief(save)).toEqual({ state: 'already-saved', sourceKey: first.sourceKey });
    const reobserved = (await files.issueSourceEvidenceProof(owner, bill))!;
    expect(await files.saveSourceEvidence({ ...owner, proof: reobserved.proof })).toBe('already-saved');
    const updated = (await files.issueSourceEvidenceProof(owner, { ...bill, status: bill.title }))!;
    expect(await files.addEvidenceToBrief({ ...owner, proof: updated.proof })).toEqual({ state: 'saved', sourceKey: updated.sourceKey });
    expect((await db.prepare(`SELECT revision_id, count(*) AS count FROM policy_file_source_evidence_observation
      WHERE source='bill' GROUP BY revision_id`).all()).results).toEqual(expect.arrayContaining([
      { revision_id: first.evidence.revisionId, count: 2 }, { revision_id: updated.evidence.revisionId, count: 1 },
    ]));
    const evidence = (await files.typedEvidence(viewer)).filter(item => item.source === 'bill');
    expect(evidence).toHaveLength(2);
    const chosen = evidence.find(item => item.revisionId === updated.evidence.revisionId)!;
    expect(chosen).toMatchObject({ title: bill.title, officialUrl: bill.officialUrl, citation: 'Bill S-2 (45-1)',
      excerpt: null, anchors: null, attribution: BILLS_CANADA.attribution, metadata: {
        session: bill.session, key: bill.key, legisInfoId: bill.legisInfoId, status: bill.title, firstReadingDate: bill.firstReadingDate,
      } });
    expect(chosen.sourceEvent).toBeUndefined();
    const briefs = createSavedPolicyBriefs(db);
    expect(await briefs.resolveAddToBrief(owner, updated.sourceKey)).toBe(updated.sourceKey);
    const missingKey = JSON.stringify(['bill', '45-1/s-2', 'f'.repeat(64), 'metadata-fingerprint-v1', 'en']);
    await expect(briefs.resolveAddToBrief(owner, missingKey)).rejects.toMatchObject({ status: 409 });
    await expect(briefs.resolveAddToBrief(alternateFile, updated.sourceKey)).rejects.toMatchObject({ status: 409 });
    const preview = assemblePolicyBrief({ title: 'Bills', language: 'en', sources: [chosen], notes: [] });
    const operationId = crypto.randomUUID();
    await briefs.save({ ...owner, operationId, language: 'en', sourceKeys: [updated.sourceKey], noteIds: [], checkKeys: [],
      expectedFingerprint: await policyBriefFingerprint(preview.text) });
    const saved = await briefs.read({ ...viewer, briefId: operationId });
    expect(saved.snapshot.references.map(reference => reference.source.revisionId)).toEqual([updated.evidence.revisionId]);
  }, d1Timeout);

  it('requires current write access and the same actor, workspace and file for save and Add', async () => {
    const accessOnlyBill = { ...bill, key: 's-3', legisInfoId: 23, officialUrl: bill.officialUrl.replace(/s-2$/u, 's-3') };
    expect(await files.issueSourceEvidenceProof(viewer, accessOnlyBill)).toBeNull();
    expect(await files.issueSourceEvidenceProof({ ...writer, workspaceId: alternateWorkspace.workspaceId }, accessOnlyBill)).toBeNull();
    const issued = (await files.issueSourceEvidenceProof(writer, accessOnlyBill))!;
    for (const actor of [owner, { ...writer, fileId: alternateFile.fileId }, alternateWorkspace]) {
      await expect(files.saveSourceEvidence({ ...actor, proof: issued.proof })).rejects.toMatchObject({ status: 400 });
      await expect(files.addEvidenceToBrief({ ...actor, proof: issued.proof })).rejects.toMatchObject({ status: 400 });
    }
    await db.prepare(`UPDATE workspace_member SET role_id='viewer' WHERE id='writer'`).run();
    await expect(files.saveSourceEvidence({ ...writer, proof: issued.proof })).rejects.toMatchObject({ status: 403 });
    await expect(files.addEvidenceToBrief({ ...writer, proof: issued.proof })).rejects.toMatchObject({ status: 403 });
    const counts = await db.batch([
      db.prepare(`SELECT count(*) AS count FROM policy_file_source_evidence WHERE source='bill' AND source_id='45-1/s-3'`),
      db.prepare(`SELECT count(*) AS count FROM policy_file_source_evidence_observation WHERE source='bill' AND source_id='45-1/s-3'`),
    ]);
    expect(counts.map(result => result.results)).toEqual([[{ count: 0 }], [{ count: 0 }]]);
    expect(await files.typedEvidence(alternateWorkspace)).toEqual([]);
  }, d1Timeout);
});
