import { readFile, readdir } from 'node:fs/promises';
import { Miniflare } from 'miniflare';
import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import {
  CONSULTATION_ATTRIBUTIONS, CONSULTATION_DATASET_URL, CONSULTATION_LICENCE,
  CONSULTATION_LICENCE_URL,
} from '../src/corpora/consultations';
import { BILLS_CANADA } from '../src/corpora/policies';
import { assemblePolicyBrief, policyBriefFingerprint } from '../src/web/policy-brief';
import type { ConsultationEvidenceInput } from '../src/web/policy-evidence.server';
import { createPolicyFiles } from '../src/web/policy-files.server';
import { createSavedPolicyBriefs } from '../src/web/policy-saved-briefs.server';
import { splitSqlStatements } from './helpers/home-migrations';

const migration = '0029_policy_file_consultation_evidence.sql';
const workspaceId = 'consultation-workspace';
const otherWorkspaceId = 'consultation-other-workspace';
const fileId = 'consultation-file';
const alternateFileId = 'consultation-alternate-file';
const directFileId = 'consultation-direct-file';
const owner = { workspaceId, fileId, userId: 'owner' };
const writer = { ...owner, userId: 'writer' };
const viewer = { ...owner, userId: 'viewer' };
const alternateFile = { ...owner, fileId: alternateFileId };
const alternateWorkspace = { ...owner, workspaceId: otherWorkspaceId, userId: 'other-owner' };
const secret = 'disposable-consultation-evidence-test-secret-123';
const observedAt = '2026-12-01T00:00:00.000Z';
const consultation: ConsultationEvidenceInput = {
  source: 'consultation',
  id: 'esdc-edsc_C-1235757',
  ownerOrg: 'esdc-edsc',
  registrationNumber: 'C-1235757',
  language: 'en',
  title: 'Early Engagement on Phase 2 Digital Technologies Accessibility Regulations',
  issuer: 'Employment and Social Development Canada',
  statusCode: 'O',
  status: 'Open – Accepting Input',
  startDate: '2026-10-27',
  endDate: '2027-01-29',
  officialUrl: 'https://www.canada.ca/en/employment-social-development/programs/accessible-canada/consultation-phase-two.html',
  sourceLinkKind: 'official',
  sourceLinkGap: false,
  observedAt: '2026-11-24T12:00:00.000Z',
  revision: 1,
  firstObservedAt: '2026-10-27T12:00:00.000Z',
};
const directMetadata = {
  id: 'direct-org_C-1',
  ownerOrg: 'direct-org',
  registrationNumber: 'C-1',
  language: 'en',
  title: 'Direct consultation metadata',
  issuer: 'Direct Department',
  statusCode: 'O',
  status: 'Open',
  startDate: '2026-01-01',
  endDate: '2026-12-31',
  officialUrl: CONSULTATION_DATASET_URL,
  sourceLinkKind: 'missing',
  sourceLinkGap: true,
  observedAt: '2026-11-24T12:00:00.000Z',
  revision: 1,
  firstObservedAt: '2026-01-01T12:00:00.000Z',
  attribution: CONSULTATION_ATTRIBUTIONS.en,
  licence: CONSULTATION_LICENCE,
  licenceUrl: CONSULTATION_LICENCE_URL,
  datasetUrl: CONSULTATION_DATASET_URL,
};
const d1Timeout = 120_000;

describe.runIf(process.env.CIVICSIGNAL_WORKERD_TESTS === '1')('consultation evidence in disposable Workerd D1', () => {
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
      db.prepare('SELECT * FROM policy_file_source_evidence ORDER BY source, source_id'),
      db.prepare('SELECT * FROM policy_file_source_evidence_observation ORDER BY source, source_id, observation_id'),
    ]);
    return results.map(result => result.results);
  }

  beforeAll(async () => {
    const name = 'policy-consultation-evidence-test';
    worker = new Miniflare({ telemetry: { enabled: false }, workers: [{ config: {
      name, compatibilityDate: '2026-10-22', env: { DB: { type: 'd1', id: name, dev: { remote: false } } },
      manifest: { mainModule: 'worker.js', modules: { 'worker.js': {
        type: 'esm', contents: 'export default { fetch() { return new Response(null); } };',
      } } },
    } }] });
    db = await worker.getD1Database('DB', name);
    const migrations = (await readdir('services/home/auth-migrations')).filter(item => item.endsWith('.sql')).sort();
    for (const filename of migrations.filter(item => item < migration)) await applyMigration(filename);
    await db.batch([
      db.prepare(`INSERT INTO workspace(id,name) VALUES
        ('consultation-workspace','Consultation workspace'), ('consultation-other-workspace','Other workspace')`),
      db.prepare(`INSERT INTO user(id,name,email,email_verified) VALUES
        ('owner','Owner','owner@example.test',1), ('writer','Writer','writer@example.test',1),
        ('viewer','Viewer','viewer@example.test',1), ('other-owner','Other owner','other@example.test',1)`),
      db.prepare(`INSERT INTO workspace_member(id,workspace_id,user_id,role_id) VALUES
        ('owner','consultation-workspace','owner','owner'), ('writer','consultation-workspace','writer','member'),
        ('viewer','consultation-workspace','viewer','viewer'), ('other-owner-member','consultation-other-workspace','other-owner','owner')`),
      db.prepare(`INSERT INTO policy_file(workspace_id,id,title,created_by) VALUES
        ('consultation-workspace','consultation-file','Consultations','owner'),
        ('consultation-workspace','consultation-alternate-file','Alternate file','owner'),
        ('consultation-workspace','consultation-direct-file','Direct file','owner'),
        ('consultation-other-workspace','consultation-file','Other workspace file','owner')`),
    ]);
    files = createPolicyFiles(db, { evidenceSecret: secret, evidenceClock: () => Date.parse(observedAt) });
    for (const source of [
      { source: 'committee', sourceId: 'legacy-committee', language: 'en' as const, kind: 'meeting',
        title: 'Committee meeting', citation: 'Committee meeting',
        officialUrl: 'https://www.ourcommons.ca/DocumentViewer/en/45-1/ENVI/meeting-1' },
      { source: 'hansard', sourceId: 'hansard:en:45-1-174:13741495', language: 'en' as const, kind: 'Speech',
        title: 'Hansard speech', citation: 'House of Commons Debates, sitting 174', chamber: 'house' as const,
        speaker: 'The Deputy Speaker',
        officialUrl: 'https://www.ourcommons.ca/DocumentViewer/en/45-1/house/sitting-174#Int-13741495' },
      { source: 'bill', session: '45-1', key: 's-2', legisInfoId: 22, language: 'en' as const,
        officialUrl: 'https://www.parl.ca/legisinfo/en/bill/45-1/s-2',
        title: 'An Act respecting an example', status: 'At second reading in the Senate', firstReadingDate: '2025-05-28' },
    ] as const) {
      const issued = (await files.issueSourceEvidenceProof(owner, source))!;
      expect(issued).toBeTruthy();
      await files.saveSourceEvidence({ ...owner, proof: issued.proof });
    }
    const statute = (await files.issueEvidenceProof(owner, { sourceId: 'legacy-statute', language: 'en',
      act: 'Legacy Act', section: '1', citation: 'Legacy Act, s. 1', attribution: 'Justice Laws Website',
      excerpt: null, sourceUrl: 'https://laws-lois.justice.gc.ca/eng/acts/C-2/section-1.html' }))!;
    await files.saveEvidence({ ...owner, proof: statute });
    previousRows = await storedRows();
    await applyMigration(migration);
  }, d1Timeout);

  afterAll(async () => { await worker?.dispose(); }, 30_000);

  it('applies migration 0029 after all prior migrations, preserving rows, keys, indexes and append-only guards', async () => {
    expect(previousRows.map(rows => rows.map(row => row.source)))
      .toEqual([['bill', 'committee', 'hansard'], ['bill', 'committee', 'hansard', 'statute']]);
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
      await expect(db.prepare(`UPDATE ${table} SET observed_at='changed' WHERE source='committee'`).run())
        .rejects.toThrow('append-only');
      await expect(db.prepare(`DELETE FROM ${table} WHERE source='hansard'`).run()).rejects.toThrow('append-only');
    }
    expect((await db.prepare('PRAGMA foreign_key_check').all()).results).toEqual([]);

    const billInsert = db.prepare(`INSERT INTO policy_file_source_evidence(
      workspace_id,file_id,source,source_id,revision_id,revision_basis,language,kind,title,citation,official_url,
      source_date,attribution,excerpt,anchors_json,metadata_json,observed_at)
      VALUES (?1,?2,'bill','45-1/s-2',?3,'metadata-fingerprint-v1','en','bill',?4,'Bill S-2 (45-1)',?5,?6,?7,?8,?9,?10,?11)`);
    const billBindings = [workspaceId, fileId, 'a'.repeat(64), consultation.title,
      'https://www.parl.ca/legisinfo/en/bill/45-1/s-2', '2025-05-28', BILLS_CANADA.attribution] as const;
    await expect(billInsert.bind(...billBindings, 'Bill text', null,
      JSON.stringify({ session: '45-1', key: 's-2', legisInfoId: 22, status: 'Under consideration', firstReadingDate: '2025-05-28' }),
      observedAt).run()).rejects.toThrow('bill evidence must contain only catalogue metadata');
  }, d1Timeout);

  it('rejects direct consultation inserts with prose, spans, wrong kinds, extra metadata keys or mismatched identity', async () => {
    const insert = db.prepare(`INSERT INTO policy_file_source_evidence(
      workspace_id,file_id,source,source_id,revision_id,revision_basis,language,kind,title,citation,official_url,
      source_date,chamber,speaker,attribution,excerpt,anchors_json,metadata_json,observed_at)
      VALUES (?1,?2,'consultation',?3,?4,?5,?6,?7,?8,?9,?10,?11,?12,?13,?14,?15,?16,?17,?18)`);
    const base = {
      sourceId: directMetadata.id, revisionId: 'a'.repeat(64), revisionBasis: 'metadata-fingerprint-v1',
      language: directMetadata.language, kind: 'consultation', title: directMetadata.title,
      citation: 'Consultation C-1 — Direct consultation metadata', officialUrl: directMetadata.officialUrl,
      sourceDate: directMetadata.startDate, chamber: null as string | null, speaker: null as string | null,
      attribution: String(directMetadata.attribution), excerpt: null as string | null, anchors: null as string | null,
      metadata: directMetadata as Record<string, unknown>, observedAt,
    };
    const bind = (overrides: Partial<typeof base> = {}) => {
      const value = { ...base, ...overrides };
      return insert.bind(workspaceId, directFileId, value.sourceId, value.revisionId, value.revisionBasis,
        value.language, value.kind, value.title, value.citation, value.officialUrl, value.sourceDate,
        value.chamber, value.speaker, value.attribution, value.excerpt, value.anchors,
        JSON.stringify(value.metadata), value.observedAt);
    };
    const invalidCases: Array<Partial<typeof base>> = [
      { excerpt: 'Consultation notice text' },
      { anchors: '[]' },
      { chamber: 'house' },
      { speaker: 'A speaker' },
      { kind: 'bill' },
      { revisionBasis: 'source-native-revision-id' },
      { revisionId: 'a'.repeat(63) },
      { revisionId: 'A'.repeat(64) },
      { revisionId: 'g'.repeat(64) },
      { sourceId: 'direct-org_C-2' },
      { title: 'Mismatched title' },
      { language: 'fr' },
      { officialUrl: 'https://example.test/other' },
      { sourceDate: '2026-01-02' },
      { attribution: 'Mismatched attribution' },
      { metadata: { ...directMetadata, description: 'Description text' } },
      { metadata: { ...directMetadata, rationale: 'Rationale' } },
      { metadata: { ...directMetadata, targetParticipantsAndAudience: 'Audience' } },
      { metadata: { ...directMetadata, reportUrl: 'https://example.test/report.pdf' } },
      { metadata: { ...directMetadata, participationNotices: [] } },
      { metadata: { ...directMetadata, submissions: [] } },
      { metadata: { ...directMetadata, body: 'Body text' } },
      { metadata: { ...directMetadata, summary: 'Extra' } },
      { metadata: { ...directMetadata, licence: 'Forged licence' } },
      { metadata: { ...directMetadata, licenceUrl: 'https://example.test/licence' } },
      { metadata: { ...directMetadata, datasetUrl: 'https://example.test/dataset' } },
      { metadata: { ...directMetadata, sourceLinkGap: false } },
      { metadata: { ...directMetadata, sourceLinkKind: 'official' } },
      { metadata: { ...directMetadata, sourceLinkKind: 'official', sourceLinkGap: true } },
      { metadata: { ...directMetadata, language: 'fr' } },
      { metadata: { ...directMetadata, revision: '1' } },
      { metadata: { ...directMetadata, startDate: 20260101 } },
      { metadata: { ...directMetadata, licenceUrl: undefined } },
      { metadata: JSON.parse(JSON.stringify({ ...directMetadata, id: 'other_C-2' })) },
    ];
    for (const invalid of invalidCases) {
      await expect(bind(invalid).run(), JSON.stringify(invalid)).rejects.toThrow('consultation evidence must contain only catalogue metadata');
    }
    await expect(insert.bind(workspaceId, 'missing-file', base.sourceId, base.revisionId, base.revisionBasis,
      base.language, base.kind, base.title, base.citation, base.officialUrl, base.sourceDate,
      base.chamber, base.speaker, base.attribution, base.excerpt, base.anchors,
      JSON.stringify(base.metadata), base.observedAt).run()).rejects.toThrow('FOREIGN KEY');
    expect((await db.prepare("SELECT count(*) AS count FROM policy_file_source_evidence WHERE source='consultation'").first()))
      .toEqual({ count: 0 });

    await expect(bind().run()).resolves.toBeDefined();
    expect(await db.prepare("SELECT count(*) AS count FROM policy_file_source_evidence WHERE source='consultation'").first())
      .toEqual({ count: 1 });
  }, d1Timeout);

  it('accepts consultation observations only with the metadata fingerprint basis and keeps them append-only', async () => {
    const insert = db.prepare(`INSERT INTO policy_file_source_evidence_observation(
      workspace_id,file_id,source,source_id,revision_id,revision_basis,language,observation_id,observed_at)
      VALUES (?,?, 'consultation', ?, ?, ?, 'en', ?, ?)`);
    await expect(insert.bind(workspaceId, directFileId, directMetadata.id, 'a'.repeat(64), 'metadata-fingerprint-v1',
      '11111111-1111-4111-8111-111111111111', observedAt).run()).resolves.toBeDefined();
    await expect(insert.bind(workspaceId, directFileId, directMetadata.id, 'a'.repeat(64),
      'legacy-metadata-fingerprint-v1', '22222222-2222-4222-8222-222222222222', observedAt).run())
      .rejects.toThrow('CHECK');
    await expect(db.prepare(`UPDATE policy_file_source_evidence_observation SET observed_at='changed'
      WHERE source='consultation'`).run()).rejects.toThrow('append-only');
    await expect(db.prepare("DELETE FROM policy_file_source_evidence_observation WHERE source='consultation'").run())
      .rejects.toThrow('append-only');
  }, d1Timeout);

  it('saves exact consultation revisions and observations idempotently and selects only the added revision', async () => {
    const first = (await files.issueSourceEvidenceProof(owner, consultation))!;
    expect(first).not.toBeNull();
    expect(first.sourceKey).toBe(JSON.stringify([
      'consultation', consultation.id, first.evidence.revisionId, 'metadata-fingerprint-v1', 'en',
    ]));
    const save = { ...owner, proof: first.proof, title: 'Forged title', excerpt: 'Untrusted text',
      description: 'Forged description' };
    expect((await Promise.all([files.saveSourceEvidence(save), files.saveSourceEvidence(save)])).sort())
      .toEqual(['already-saved', 'saved']);
    expect(await files.addEvidenceToBrief(save)).toEqual({ state: 'already-saved', sourceKey: first.sourceKey });
    const savedRow = await db.prepare(`SELECT title, citation, official_url AS officialUrl, source_date AS sourceDate,
        chamber, speaker, attribution, excerpt, anchors_json AS anchorsJson, metadata_json AS metadataJson
      FROM policy_file_source_evidence WHERE workspace_id=?1 AND file_id=?2 AND source_id=?3`)
      .bind(workspaceId, fileId, consultation.id)
      .first<Record<string, unknown>>();
    expect(savedRow).toMatchObject({
      title: consultation.title, citation: 'Consultation C-1235757 — ' + consultation.title,
      officialUrl: consultation.officialUrl, sourceDate: consultation.startDate,
      chamber: null, speaker: null, attribution: CONSULTATION_ATTRIBUTIONS.en,
      excerpt: null, anchorsJson: null,
    });
    const storedMetadata = JSON.parse(String(savedRow?.metadataJson)) as Record<string, unknown>;
    expect(Object.keys(storedMetadata).sort()).toEqual([
      'attribution', 'datasetUrl', 'endDate', 'firstObservedAt', 'id', 'issuer', 'language', 'licence',
      'licenceUrl', 'observedAt', 'officialUrl', 'ownerOrg', 'registrationNumber', 'revision', 'sourceLinkGap',
      'sourceLinkKind', 'startDate', 'status', 'statusCode', 'title',
    ]);
    expect(JSON.stringify(savedRow)).not.toMatch(/"(?:description|rationale|reportUrl|participationNotices|submissions)":|Forged|Untrusted/iu);

    const reobserved = (await files.issueSourceEvidenceProof(owner, consultation))!;
    expect(await files.saveSourceEvidence({ ...owner, proof: reobserved.proof })).toBe('already-saved');
    const updated = (await files.issueSourceEvidenceProof(owner, {
      ...consultation, title: consultation.title + ' — updated status', status: 'Closed', statusCode: 'C',
      endDate: '2027-02-15', revision: 2,
    }))!;
    expect(updated.sourceKey).not.toBe(first.sourceKey);
    expect(await files.addEvidenceToBrief({ ...owner, proof: updated.proof }))
      .toEqual({ state: 'saved', sourceKey: updated.sourceKey });
    expect((await db.prepare(`SELECT revision_id FROM policy_file_source_evidence_observation
      WHERE source='consultation' AND source_id=?1 GROUP BY revision_id ORDER BY revision_id`)
      .bind(consultation.id).all<{ revision_id: string }>()).results.map(row => row.revision_id).sort())
      .toEqual([first.evidence.revisionId, updated.evidence.revisionId].sort());
    expect((await db.prepare(`SELECT count(*) AS count FROM policy_file_source_evidence_observation
      WHERE source='consultation' AND source_id=?1 AND revision_id=?`)
      .bind(consultation.id, first.evidence.revisionId).first())).toEqual({ count: 2 });

    const evidence = (await files.typedEvidence(viewer)).filter(item => item.source === 'consultation');
    expect(evidence).toHaveLength(2);
    const chosen = evidence.find(item => item.revisionId === updated.evidence.revisionId)!;
    expect(chosen).toMatchObject({
      source: 'consultation', sourceId: consultation.id, language: 'en', title: consultation.title + ' — updated status',
      citation: 'Consultation C-1235757 — ' + consultation.title + ' — updated status',
      officialUrl: consultation.officialUrl, sourceUrl: consultation.officialUrl, sourceDate: consultation.startDate,
      attribution: CONSULTATION_ATTRIBUTIONS.en, excerpt: null, anchors: null,
      revisionBasis: 'metadata-fingerprint-v1', metadata: {
        id: consultation.id, ownerOrg: consultation.ownerOrg, registrationNumber: consultation.registrationNumber,
        language: 'en', title: consultation.title + ' — updated status', issuer: consultation.issuer,
        statusCode: 'C', status: 'Closed', startDate: consultation.startDate, endDate: '2027-02-15',
        officialUrl: consultation.officialUrl, sourceLinkKind: 'official', sourceLinkGap: false,
        observedAt: consultation.observedAt, revision: 2, firstObservedAt: consultation.firstObservedAt,
        attribution: CONSULTATION_ATTRIBUTIONS.en, licence: CONSULTATION_LICENCE,
        licenceUrl: CONSULTATION_LICENCE_URL, datasetUrl: CONSULTATION_DATASET_URL,
      },
    });
    expect(chosen.sourceEvent).toBeUndefined();

    const briefs = createSavedPolicyBriefs(db);
    expect(await briefs.resolveAddToBrief(owner, updated.sourceKey)).toBe(updated.sourceKey);
    const missingKey = JSON.stringify(['consultation', consultation.id, 'f'.repeat(64), 'metadata-fingerprint-v1', 'en']);
    await expect(briefs.resolveAddToBrief(owner, missingKey)).rejects.toMatchObject({ status: 409 });
    await expect(briefs.resolveAddToBrief(alternateFile, updated.sourceKey)).rejects.toMatchObject({ status: 409 });

    const preview = assemblePolicyBrief({ title: 'Consultations', language: 'en', sources: [chosen], notes: [] });
    const operationId = crypto.randomUUID();
    await briefs.save({ ...owner, operationId, language: 'en', sourceKeys: [updated.sourceKey], noteIds: [], checkKeys: [],
      expectedFingerprint: await policyBriefFingerprint(preview.text) });
    const saved = await briefs.read({ ...viewer, briefId: operationId });
    expect(saved.snapshot.references.map(reference => reference.source.revisionId)).toEqual([updated.evidence.revisionId]);
    expect(saved.snapshot.references[0]?.source).toMatchObject({
      source: 'consultation', sourceId: consultation.id, language: 'en', excerpt: null,
      attribution: CONSULTATION_ATTRIBUTIONS.en,
    });
    expect(JSON.stringify(saved)).not.toMatch(/"(?:description|rationale|reportUrl|participationNotices|submissions)":/iu);
  }, d1Timeout);

  it('requires current write access and a proof bound to the same actor, workspace and file', async () => {
    const accessOnly = {
      ...consultation, id: 'esdc-edsc_C-1235758', registrationNumber: 'C-1235758',
      title: 'Second consultation metadata',
    };
    expect(await files.issueSourceEvidenceProof(viewer, accessOnly)).toBeNull();
    expect(await files.issueSourceEvidenceProof(
      { ...writer, workspaceId: otherWorkspaceId }, accessOnly)).toBeNull();
    const issued = (await files.issueSourceEvidenceProof(writer, accessOnly))!;
    for (const actor of [owner, { ...writer, fileId: alternateFileId }, alternateWorkspace]) {
      await expect(files.saveSourceEvidence({ ...actor, proof: issued.proof })).rejects.toMatchObject({ status: 400 });
      await expect(files.addEvidenceToBrief({ ...actor, proof: issued.proof })).rejects.toMatchObject({ status: 400 });
    }
    const tampered = `${issued.proof.slice(0, -1)}${issued.proof.endsWith('a') ? 'b' : 'a'}`;
    await expect(files.saveSourceEvidence({ ...writer, proof: tampered })).rejects.toMatchObject({ status: 400 });
    await db.prepare(`UPDATE workspace_member SET role_id='viewer' WHERE id='writer'`).run();
    try {
      await expect(files.saveSourceEvidence({ ...writer, proof: issued.proof })).rejects.toMatchObject({ status: 403 });
      await expect(files.addEvidenceToBrief({ ...writer, proof: issued.proof })).rejects.toMatchObject({ status: 403 });
      const counts = await db.batch([
        db.prepare(`SELECT count(*) AS count FROM policy_file_source_evidence
          WHERE source='consultation' AND source_id='esdc-edsc_C-1235758'`),
        db.prepare(`SELECT count(*) AS count FROM policy_file_source_evidence_observation
          WHERE source='consultation' AND source_id='esdc-edsc_C-1235758'`),
      ]);
      expect(counts.map(result => result.results)).toEqual([[{ count: 0 }], [{ count: 0 }]]);
      expect(await files.typedEvidence(alternateWorkspace)).toEqual([]);
    } finally {
      await db.prepare(`UPDATE workspace_member SET role_id='member' WHERE id='writer'`).run();
    }
  }, d1Timeout);
});
