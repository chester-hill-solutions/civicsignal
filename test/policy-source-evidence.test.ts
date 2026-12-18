import { Miniflare } from 'miniflare';
import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import { BILLS_CANADA } from '../src/corpora/policies';
import { CONSULTATION_ATTRIBUTIONS, CONSULTATION_DATASET_URL, CONSULTATION_LICENCE, CONSULTATION_LICENCE_URL } from '../src/corpora/consultations';
import { assemblePolicyBrief, policyBriefFingerprint, policyBriefSourceKey } from '../src/web/policy-brief';
import { createPolicyFiles } from '../src/web/policy-files.server';
import { createSavedPolicyBriefs } from '../src/web/policy-saved-briefs.server';
import { createPolicyGazette } from '../src/web/policy-gazette.server';
import { readPolicyFileFeed } from '../src/web/policy-file-feed.server';
import { createPolicyFileCriteria } from '../src/web/policy-criteria.server';
import { sourceFeedEventKeyV1 } from '../services/home/app/workspace-gazette.server';
import { createEvidenceProofs, type BillEvidenceInput, type PolicySourceEvidenceInput } from '../src/web/policy-evidence.server';
import type { FeedRecord } from '../src/web/policy-file-feed';
import { applyHomeAuthMigrations } from './helpers/home-migrations';

const fileId = 'c0d0a500-0d54-4f4a-9c92-8f5746db0f15';
const alternateFileId = 'd1d1b611-1e65-40a5-a1a3-9f6857ec1026';
const workspaceId = 'source-evidence-workspace';
const otherWorkspaceId = 'source-evidence-other-workspace';
const secret = 'source-evidence-test-secret-that-is-long-enough';
const owner = { workspaceId, userId: 'owner', fileId };
const writer = { ...owner, userId: 'writer' };
const viewer = { ...owner, userId: 'viewer' };
const alternateFile = { ...owner, fileId: alternateFileId };
const otherWorkspace = { ...owner, workspaceId: otherWorkspaceId, userId: 'other-owner' };

const committee: PolicySourceEvidenceInput = {
  source: 'committee', sourceId: 'house-envi-meeting-123', language: 'en', kind: 'meeting',
  title: 'ENVI meeting 123', citation: 'ENVI meeting 123',
  officialUrl: 'https://www.ourcommons.ca/DocumentViewer/en/45-1/ENVI/meeting-123',
  sourceDate: '2026-12-10', excerpt: null,
};
const hansard: PolicySourceEvidenceInput = {
  source: 'hansard', sourceId: 'hansard:en:45-1-174:13741495', language: 'en', kind: 'Speech',
  title: 'The Deputy Speaker', citation: 'House of Commons Debates, sitting 174',
  officialUrl: 'https://www.ourcommons.ca/DocumentViewer/en/45-1/house/sitting-174#Int-13741495',
  sourceDate: '2026-12-01', chamber: 'house', speaker: 'The Deputy Speaker',
  excerpt: 'The measure takes effect today.',
};
const hansardMetadata = { ...hansard, excerpt: null };

const bill: BillEvidenceInput = {
  source: 'bill', session: '45-1', key: 's-2', legisInfoId: 22, language: 'en',
  officialUrl: 'https://www.parl.ca/legisinfo/en/bill/45-1/s-2',
  title: 'An Act respecting an example', status: 'At second reading in the Senate', firstReadingDate: '2025-05-28',
};
const billFr: BillEvidenceInput = {
  ...bill, language: 'fr', title: 'Loi concernant un exemple', status: 'À l’étape de la deuxième lecture au Sénat',
  officialUrl: 'https://www.parl.ca/legisinfo/fr/projet-de-loi/45-1/s-2',
};

describe('bill evidence proofs', () => {
  it('signs exact metadata with one edition identity and a stable per-record fingerprint', async () => {
    let now = Date.parse('2026-12-01T00:00:00Z');
    const proofs = createEvidenceProofs({ evidenceSecret: secret, evidenceClock: () => now });
    const first = (await proofs.verify(owner, (await proofs.issue(owner, bill))!))!;
    expect(first).toMatchObject({ source: 'bill', sourceId: '45-1/s-2', language: 'en', kind: 'bill',
      citation: 'Bill S-2 (45-1)', officialUrl: bill.officialUrl, sourceUrl: bill.officialUrl, title: bill.title,
      sourceDate: bill.firstReadingDate, excerpt: null, anchors: null, attribution: BILLS_CANADA.attribution,
      revisionBasis: 'metadata-fingerprint-v1', revisionId: expect.stringMatching(/^[a-f0-9]{64}$/u),
    });
    expect(JSON.parse(first.source === 'bill' ? first.metadataJson : '')).toEqual({
      session: '45-1', key: 's-2', legisInfoId: 22, status: bill.status, firstReadingDate: bill.firstReadingDate,
    });
    now += 60_000;
    const repeated = (await proofs.verify(owner, (await proofs.issue(owner, { ...bill, excerpt: null, anchors: null }))!))!;
    expect(policyBriefSourceKey(repeated)).toBe(policyBriefSourceKey(first));
    expect(repeated.observedAt).not.toBe(first.observedAt);
    expect(repeated.observationId).not.toBe(first.observationId);

    for (const edition of [
      billFr, { ...bill, legisInfoId: 23 }, { ...bill, title: 'Corrected title' }, { ...bill, status: bill.title },
      { ...bill, firstReadingDate: null },
    ]) {
      const revised = (await proofs.verify(owner, (await proofs.issue(owner, edition))!))!;
      expect(revised.sourceId).toBe(first.sourceId);
      expect(revised.revisionId).not.toBe(first.revisionId);
    }
  });

  it('fails closed on malformed inputs, other actors, different files and workspaces, and stale or tampered proofs', async () => {
    let now = Date.parse('2026-12-01T00:00:00Z');
    const proofs = createEvidenceProofs({ evidenceSecret: secret, evidenceClock: () => now });
    for (const invalid of [
      { legisInfoId: 0 }, { legisInfoId: 1.5 }, { legisInfoId: Number.MAX_SAFE_INTEGER + 1 }, { legisInfoId: '22' },
      { session: '0-1' }, { session: '44-1' }, { key: 'S-2' }, { key: 's-3' }, { language: 'fr' },
      { officialUrl: `${bill.officialUrl}/text` }, { officialUrl: `${bill.officialUrl}?view=all` },
      { officialUrl: `${bill.officialUrl}#overview` }, { officialUrl: ` ${bill.officialUrl}` },
      { officialUrl: bill.officialUrl.replace('www.parl.ca', 'example.test') },
      { firstReadingDate: '2025-02-30' }, { firstReadingDate: undefined }, { status: ' ' }, { status: ` ${bill.status}` },
      { excerpt: '' }, { anchors: [] }, { summary: 'Bill text' }, { text: 'Bill text' }, { spans: [] },
      { observedAt: '2026-12-01T00:00:00Z' }, { revisionId: 'a'.repeat(64) }, { citation: 'Forged citation' },
      { sourceEvent: {} }, { stage: 'reading' }, { attribution: 'Untrusted attribution' },
    ]) {
      expect(await proofs.issue(owner, { ...bill, ...invalid } as BillEvidenceInput), JSON.stringify(invalid)).toBeNull();
    }
    const proof = (await proofs.issue(owner, billFr))!;
    expect(await proofs.verify(owner, proof)).toMatchObject({ citation: 'Projet de loi S-2 (45-1)', officialUrl: billFr.officialUrl });
    for (const actor of [writer, alternateFile, { ...owner, workspaceId: otherWorkspaceId }]) {
      expect(await proofs.verify(actor, proof)).toBeNull();
    }
    expect(await proofs.issue({ ...owner, fileId: ` ${fileId}` }, bill)).toBeNull();
    expect(await proofs.selectExcerpt(owner, proof, { start: 0, end: 1 })).toBeNull();
    expect(await proofs.selectExcerpt(owner, proof, null)).toBeNull();
    const [payload, signature] = proof.split('.');
    expect(await proofs.verify(owner, `${payload}.${signature[0] === 'a' ? 'b' : 'a'}${signature.slice(1)}`)).toBeNull();
    expect(await createEvidenceProofs().verify(owner, proof)).toBeNull();
    now += 30 * 60_000 + 1;
    expect(await proofs.verify(owner, proof)).toBeNull();
  });

  it('revalidates the bill contract before signing pre-resolved evidence and when verifying a signed receipt', async () => {
    const now = Date.parse('2026-12-01T00:00:00Z');
    const proofs = createEvidenceProofs({ evidenceSecret: secret, evidenceClock: () => now });
    const proof = (await proofs.issue(owner, bill))!;
    const evidence = await proofs.verify(owner, proof);
    if (evidence?.source !== 'bill') throw new Error('Expected verified bill evidence');
    const { observedAt, observationId, ...resolved } = evidence;
    expect(await proofs.issueResolved(owner, resolved)).not.toBeNull();

    // Sign malformed old receipts with the disposable test key so verification
    // has to reject their contract rather than their signature.
    const encoder = new TextEncoder();
    const base = await crypto.subtle.importKey('raw', encoder.encode(secret), 'HKDF', false, ['deriveKey']);
    const key = await crypto.subtle.deriveKey({ name: 'HKDF', hash: 'SHA-256', salt: new Uint8Array(32),
      info: encoder.encode('civicsignal-policy-file-evidence-v2') }, base,
    { name: 'HMAC', hash: 'SHA-256', length: 256 }, false, ['sign']);
    for (const invalid of [
      { sourceId: '45-1/s-9' }, { sourceDate: null }, { sourceUrl: `${bill.officialUrl}/text` },
      { citation: 'Untrusted citation' }, { attribution: 'Untrusted attribution' }, { excerpt: 'Retained bill text' },
      { anchors: [] }, { revisionId: 'f'.repeat(64) }, { revisionBasis: 'source-native-revision-id' },
      { metadataJson: JSON.stringify({ ...JSON.parse(evidence.metadataJson), summary: 'Retained text' }) },
      { metadataJson: '[]' }, { metadataJson: 'malformed' },
    ]) {
      const badEvidence = { ...resolved, ...invalid };
      expect(await proofs.issueResolved(owner, badEvidence as typeof resolved)).toBeNull();
      const payload = Buffer.from(JSON.stringify({ ...owner, issuedAt: now,
        evidence: { ...badEvidence, observedAt, observationId } })).toString('base64url');
      const signature = await crypto.subtle.sign('HMAC', key, encoder.encode(payload));
      expect(await proofs.verify(owner, `${payload}.${Buffer.from(signature).toString('base64url')}`)).toBeNull();
    }
  });
});

function feedRecord(input: Partial<FeedRecord> & Pick<FeedRecord, 'recordKey' | 'source' | 'kind' | 'title' | 'meta'>): FeedRecord {
  return { ...input, matchReasons: input.matchReasons ?? ['term'], hiddenExclusionCount: 0,
    flags: input.flags ?? [], saved: false, tracked: false, reader: input.reader ?? { path: '', contentState: 'metadata-only' } };
}

describe.runIf(process.env.CIVICSIGNAL_WORKERD_TESTS === '1')('typed policy source evidence in disposable D1', () => {
  let worker: Miniflare;
  let db: D1Database;
  let files: ReturnType<typeof createPolicyFiles>;
  let briefs: ReturnType<typeof createSavedPolicyBriefs>;

  beforeAll(async () => {
    const name = 'policy-source-evidence-test';
    worker = new Miniflare({ telemetry: { enabled: false }, workers: [{ config: {
      name, compatibilityDate: '2026-10-22', env: { DB: { type: 'd1', id: name, dev: { remote: false } } },
      manifest: { mainModule: 'worker.js', modules: { 'worker.js': {
        type: 'esm', contents: 'export default { fetch() { return new Response(null); } };',
      } } },
    } }] });
    db = await worker.getD1Database('DB', name);
    await applyHomeAuthMigrations(db);
    await db.batch([
      db.prepare("INSERT INTO workspace(id,name) VALUES (?1,'Evidence'), (?2,'Other')").bind(workspaceId, otherWorkspaceId),
      db.prepare(`INSERT INTO user(id,name,email,email_verified) VALUES
        ('owner','Owner','owner@example.test',1), ('writer','Writer','writer@example.test',1),
        ('viewer','Viewer','viewer@example.test',1), ('other-owner','Other owner','other@example.test',1),
        ('deleting-actor','Deleting actor','deleting@example.test',1)`),
      db.prepare(`INSERT INTO workspace_member(id,workspace_id,user_id,role_id) VALUES
        ('owner-member',?1,'owner','owner'), ('writer-member',?1,'writer','member'), ('viewer-member',?1,'viewer','viewer'),
        ('deleting-member',?1,'deleting-actor','member'), ('other-member',?2,'other-owner','owner')`).bind(workspaceId, otherWorkspaceId),
      db.prepare(`INSERT INTO policy_file(workspace_id,id,title,created_by) VALUES
        (?1,?2,'Typed evidence','owner'), (?1,?3,'Alternate file','owner'), (?4,?2,'Other workspace','other-owner')`)
        .bind(workspaceId, fileId, alternateFileId, otherWorkspaceId),
    ]);
    files = createPolicyFiles(db, { evidenceSecret: secret });
    briefs = createSavedPolicyBriefs(db);
  }, 20_000);

  afterAll(async () => { await worker?.dispose(); });

  it('uses stable metadata identity, prefers native digest, and attaches repeated observations without inventing revisions', async () => {
    const first = await files.issueSourceEvidenceProof(owner, committee);
    const repeated = await files.issueSourceEvidenceProof(owner, committee);
    expect(first).not.toBeNull();
    expect(repeated).not.toBeNull();
    expect(first?.sourceKey).toBe(repeated?.sourceKey);
    expect(first?.evidence.revisionBasis).toBe('metadata-fingerprint-v1');
    expect(first?.evidence.revisionId).toMatch(/^[a-f0-9]{64}$/u);
    expect(first?.proof).not.toBe(repeated?.proof);
    expect(await files.saveSourceEvidence({ ...owner, proof: first!.proof })).toBe('saved');
    expect(await files.saveSourceEvidence({ ...owner, proof: repeated!.proof })).toBe('already-saved');

    const observations = await db.prepare(`SELECT COUNT(*) AS count FROM policy_file_source_evidence_observation
      WHERE workspace_id=?1 AND file_id=?2 AND source='committee' AND source_id=?3`)
      .bind(workspaceId, fileId, 'house-envi-meeting-123').first<{ count: number }>();
    expect(observations?.count).toBe(2);

    let clock = Date.parse('2026-12-01T00:00:00Z');
    const observedFiles = createPolicyFiles(db, { evidenceSecret: secret, evidenceClock: () => clock });
    const observedSource = { ...committee, sourceId: 'house-envi-observation-only' };
    const observationOne = await observedFiles.issueSourceEvidenceProof(owner, observedSource);
    clock += 60_000;
    const observationTwo = await observedFiles.issueSourceEvidenceProof(owner, observedSource);
    expect(observationOne?.evidence.observedAt).not.toBe(observationTwo?.evidence.observedAt);
    expect(observationOne?.sourceKey).toBe(observationTwo?.sourceKey);

    const changedMetadata = await files.issueSourceEvidenceProof(owner, { ...committee, title: 'ENVI meeting 123 — revised notice' });
    expect(changedMetadata?.sourceKey).not.toBe(first?.sourceKey);
    expect(changedMetadata?.evidence.revisionBasis).toBe('metadata-fingerprint-v1');

    const nativeDigest = await files.issueSourceEvidenceProof(owner, { ...hansardMetadata, nativeDigest: 'a'.repeat(64) });
    expect(nativeDigest?.evidence.revisionId).toBe('a'.repeat(64));
    expect(nativeDigest?.evidence.revisionBasis).toBe('source-native-digest');
    const nativeRevision = await files.issueSourceEvidenceProof(owner,
      { ...hansardMetadata, nativeRevisionId: 'transcript-revision-2', nativeDigest: 'b'.repeat(64) });
    expect(nativeRevision?.evidence.revisionId).toBe('transcript-revision-2');
    expect(nativeRevision?.evidence.revisionBasis).toBe('source-native-revision-id');
  }, 20_000);

  it('enforces rights, bounded anchored excerpts, and exact proof scope while ignoring forged client metadata', async () => {
    const committeeExcerpt = { ...committee, excerpt: 'A committee-published passage.',
      excerptPermission: 'explicitly-permitted' as const,
      anchors: [{ kind: 'committee-passage' as const, sourceId: committee.sourceId, position: 2,
        location: 'paragraph 4', start: 0, end: 30 }] };
    expect(await files.issueSourceEvidenceProof(owner, committeeExcerpt)).toBeNull();
    const permitted = createPolicyFiles(db, { evidenceSecret: secret, committeeExcerptPermitted: () => true });
    const committeeWithPermission = await permitted.issueSourceEvidenceProof(owner, committeeExcerpt);
    expect(committeeWithPermission?.evidence.excerpt).toBe('A committee-published passage.');
    expect(committeeWithPermission?.evidence.anchors?.[0]).toMatchObject({ kind: 'committee-passage', position: 2, start: 0, end: 30 });
    expect(await permitted.issueSourceEvidenceProof(owner, { ...committeeExcerpt, excerpt: 'x'.repeat(401),
      anchors: [{ ...committeeExcerpt.anchors[0]!, end: 401 }] })).toBeNull();

    expect(await files.issueSourceEvidenceProof(owner, hansard)).toBeNull();
    expect(await files.issueSourceEvidenceProof(owner, { ...hansard, excerpt: 'x'.repeat(401) })).toBeNull();
    const statuteExcerpt = { sourceId: 'acts-en-selected', act: 'Selected Act', section: '4', language: 'en' as const,
      citation: 'Selected Act, s. 4', sourceUrl: 'https://laws-lois.justice.gc.ca/eng/acts/C-4/section-4.html',
      attribution: 'Justice Laws Website', excerpt: 'The measure takes effect today.' };
    const statuteProof = await files.issueEvidenceProof(owner, statuteExcerpt);
    const selectedProof = await files.selectEvidenceExcerpt(owner, statuteProof!, { start: 4, end: 16 });
    expect(selectedProof).toBeTruthy();
    expect(await files.saveEvidence({ ...owner, proof: selectedProof! })).toBe('saved');
    const hansardProof = await files.issueSourceEvidenceProof(owner, hansardMetadata);
    expect(hansardProof?.evidence.excerpt).toBeNull();
    expect(hansardProof?.evidence.anchors).toBeNull();
    expect(await files.saveSourceEvidence({ ...owner, proof: hansardProof!.proof })).toBe('saved');
    const savedHansard = (await files.typedEvidence(owner)).find(item => item.source === 'hansard');
    expect(savedHansard).toMatchObject({ excerpt: null, anchors: null });
    const savedStatuteExcerpt = (await files.typedEvidence(owner)).find(item => item.sourceId === 'acts-en-selected');
    expect(savedStatuteExcerpt).toMatchObject({ excerpt: 'measure take',
      anchors: [{ kind: 'statute-section', section: '4', start: 4, end: 16 }] });
    const omittedStatute = { ...statuteExcerpt, sourceId: 'acts-en-omitted' };
    const omittedProof = await files.issueEvidenceProof(owner, omittedStatute);
    const omissionSelection = await files.selectEvidenceExcerpt(owner, omittedProof!, null);
    expect(omissionSelection).toBeTruthy();
    expect(await files.saveEvidence({ ...owner, proof: omissionSelection! })).toBe('saved');
    expect((await files.typedEvidence(owner)).find(item => item.sourceId === omittedStatute.sourceId))
      .toMatchObject({ excerpt: null, anchors: null });

    const proof = (await files.issueSourceEvidenceProof(owner, committee))!.proof;
    const tampered = `${proof.slice(0, -1)}${proof.endsWith('a') ? 'b' : 'a'}`;
    await expect(files.saveSourceEvidence({ ...owner, proof: tampered })).rejects.toMatchObject({ status: 400 });
    await expect(files.saveSourceEvidence({ ...alternateFile, proof })).rejects.toMatchObject({ status: 400 });
    await expect(files.saveSourceEvidence({ ...otherWorkspace, proof })).rejects.toMatchObject({ status: 400 });
    await expect(files.saveSourceEvidence({ ...writer, proof })).rejects.toMatchObject({ status: 400 });

    const forged = { ...owner, proof, title: 'Forged title', officialUrl: 'https://attacker.invalid/', excerpt: 'forged' };
    await files.saveSourceEvidence(forged);
    const savedCommittee = (await files.typedEvidence(owner)).find(item => item.source === 'committee');
    expect(savedCommittee).toMatchObject({ title: 'ENVI meeting 123', officialUrl: committee.officialUrl, excerpt: null });
  }, 20_000);

  it('denies a demoted writer without writing and keeps statute revisions and legacy projections distinct', async () => {
    const writerProof = await files.issueSourceEvidenceProof(writer, { ...committee, sourceId: 'house-hansard-test-9' });
    expect(writerProof).not.toBeNull();
    await db.prepare("UPDATE workspace_member SET role_id='viewer' WHERE id='writer-member'").run();
    try {
      await expect(files.saveSourceEvidence({ ...writer, proof: writerProof!.proof })).rejects.toMatchObject({ status: 403 });
      const count = await db.prepare(`SELECT COUNT(*) AS count FROM policy_file_source_evidence
        WHERE workspace_id=?1 AND file_id=?2 AND source_id='house-hansard-test-9'`).bind(workspaceId, fileId)
        .first<{ count: number }>();
      expect(count?.count).toBe(0);
    } finally {
      await db.prepare("UPDATE workspace_member SET role_id='member' WHERE id='writer-member'").run();
    }

    const statute = { sourceId: 'acts-en-9', act: 'Current Act', section: '9', language: 'en' as const,
      citation: 'Current Act, s. 9', sourceUrl: 'https://laws-lois.justice.gc.ca/eng/acts/C-9/section-9.html',
      attribution: 'Justice Laws Website', excerpt: 'First bounded text.' };
    const firstProof = await files.issueEvidenceProof(owner, statute);
    expect(firstProof).toBeTruthy();
    expect(await files.saveEvidence({ ...owner, proof: firstProof! })).toBe('saved');
    const laterProof = await files.issueEvidenceProof(owner, { ...statute, citation: 'Current Act, s. 9 — revised metadata', excerpt: 'Second bounded text.' });
    expect(laterProof).toBeTruthy();
    expect(await files.saveEvidence({ ...owner, proof: laterProof! })).toBe('saved');
    const statuteRows = (await files.typedEvidence(owner)).filter(item => item.source === 'statute' && item.sourceId === statute.sourceId);
    expect(statuteRows).toHaveLength(2);
    expect(new Set(statuteRows.map(item => item.revisionId)).size).toBe(2);
    expect(statuteRows.map(item => item.excerpt).sort()).toEqual(['First bounded text.', 'Second bounded text.']);

    await db.prepare(`INSERT INTO policy_file_evidence(workspace_id,file_id,corpus_id,source_id,language,act,section,
      citation,source_url,attribution,excerpt,observed_at) VALUES (?1,?2,'statutes-canada','acts-en-legacy','en',
      'Legacy Act','2','Legacy Act, s. 2','https://laws-lois.justice.gc.ca/eng/acts/C-2/section-2.html',
      'Justice Laws Website',NULL,'2026-12-01T00:00:00Z')`).bind(workspaceId, fileId).run();
    const legacy = (await files.typedEvidence(owner)).find(item => item.sourceId === 'acts-en-legacy');
    expect(legacy?.revisionBasis).toBe('legacy-metadata-fingerprint-v1');
    expect(legacy?.revisionId).toMatch(/^[a-f0-9]{64}$/u);
    const storedLegacy = await db.prepare(`SELECT revision_id AS revisionId, revision_basis AS revisionBasis
      FROM policy_file_evidence WHERE workspace_id=?1 AND file_id=?2 AND source_id='acts-en-legacy'`)
      .bind(workspaceId, fileId).first<{ revisionId: string | null; revisionBasis: string | null }>();
    expect(storedLegacy).toEqual({ revisionId: null, revisionBasis: null });
  }, 20_000);

  it('keeps immutable evidence/criteria actor identities after account deletion with no foreign-key violations', async () => {
    const deletingActor = { ...owner, userId: 'deleting-actor' };
    const committeeProof = await files.issueSourceEvidenceProof(deletingActor,
      { ...committee, sourceId: 'house-envi-delete-actor' });
    expect(committeeProof).toBeTruthy();
    await files.saveSourceEvidence({ ...deletingActor, proof: committeeProof!.proof });

    const statute = { sourceId: 'acts-en-delete-actor', act: 'Actor Retention Act', section: '1', language: 'en' as const,
      citation: 'Actor Retention Act, s. 1', sourceUrl: 'https://laws-lois.justice.gc.ca/eng/acts/C-1/section-1.html',
      attribution: 'Justice Laws Website', excerpt: null };
    const firstStatuteProof = await files.issueEvidenceProof(owner, statute);
    await files.saveEvidence({ ...owner, proof: firstStatuteProof! });
    const revisionProof = await files.issueEvidenceProof(deletingActor,
      { ...statute, citation: 'Actor Retention Act, s. 1 — metadata revision' });
    await files.saveEvidence({ ...deletingActor, proof: revisionProof! });

    const criteria = createPolicyFileCriteria(db);
    const prior = await criteria.read(deletingActor) ?? await criteria.seedLegacy(deletingActor);
    expect(prior).toBeTruthy();
    const changed = await criteria.save({ ...deletingActor, expectedRevisionId: prior!.revision.revisionId,
      expectedVersion: prior!.headVersion, operationId: crypto.randomUUID(), reason: 'Record actor retention.',
      criteria: { question: '', termEn: 'retained', termFr: '', exclusionsEn: [], exclusionsFr: [] } });
    const before = await db.batch([
      db.prepare(`SELECT saved_by AS actorId FROM policy_file_source_evidence
        WHERE workspace_id=?1 AND file_id=?2 AND source_id='house-envi-delete-actor'`)
        .bind(workspaceId, fileId),
      db.prepare(`SELECT saved_by AS actorId FROM policy_file_evidence_revision
        WHERE workspace_id=?1 AND file_id=?2 AND source_id='acts-en-delete-actor'`)
        .bind(workspaceId, fileId),
      db.prepare(`SELECT actor_user_id AS actorId FROM policy_file_criteria_revision
        WHERE workspace_id=?1 AND file_id=?2 AND revision_id=?3`)
        .bind(workspaceId, fileId, changed.revision.revisionId),
      db.prepare(`SELECT current_revision_id AS revisionId, version FROM policy_file_criteria_head
        WHERE workspace_id=?1 AND file_id=?2`).bind(workspaceId, fileId),
    ]);
    expect(before.map(result => result.results?.[0])).toEqual([
      { actorId: 'deleting-actor' }, { actorId: 'deleting-actor' }, { actorId: 'deleting-actor' },
      { revisionId: changed.revision.revisionId, version: changed.headVersion },
    ]);

    await db.prepare("DELETE FROM workspace_member WHERE workspace_id=?1 AND user_id='deleting-actor'")
      .bind(workspaceId).run();
    await db.prepare("DELETE FROM user WHERE id='deleting-actor'").run();
    await expect(db.prepare(`UPDATE policy_file_source_evidence SET saved_by=NULL
      WHERE workspace_id=?1 AND file_id=?2 AND source_id='house-envi-delete-actor'`).bind(workspaceId, fileId).run())
      .rejects.toThrow('append-only');
    await expect(db.prepare(`UPDATE policy_file_evidence_revision SET saved_by=NULL
      WHERE workspace_id=?1 AND file_id=?2 AND source_id='acts-en-delete-actor'`).bind(workspaceId, fileId).run())
      .rejects.toThrow('append-only');
    await expect(db.prepare(`UPDATE policy_file_criteria_revision SET actor_user_id=NULL
      WHERE workspace_id=?1 AND file_id=?2 AND revision_id=?3`)
      .bind(workspaceId, fileId, changed.revision.revisionId).run()).rejects.toThrow('append-only');
    const after = await db.batch([
      db.prepare(`SELECT saved_by AS actorId FROM policy_file_source_evidence
        WHERE workspace_id=?1 AND file_id=?2 AND source_id='house-envi-delete-actor'`)
        .bind(workspaceId, fileId),
      db.prepare(`SELECT saved_by AS actorId FROM policy_file_evidence_revision
        WHERE workspace_id=?1 AND file_id=?2 AND source_id='acts-en-delete-actor'`)
        .bind(workspaceId, fileId),
      db.prepare(`SELECT actor_user_id AS actorId FROM policy_file_criteria_revision
        WHERE workspace_id=?1 AND file_id=?2 AND revision_id=?3`)
        .bind(workspaceId, fileId, changed.revision.revisionId),
      db.prepare(`SELECT current_revision_id AS revisionId, version FROM policy_file_criteria_head
        WHERE workspace_id=?1 AND file_id=?2`).bind(workspaceId, fileId),
      db.prepare('PRAGMA foreign_key_check'),
    ]);
    expect(after.slice(0, 4).map(result => result.results?.[0])).toEqual(before.map(result => result.results?.[0]));
    expect(after[4]?.results).toEqual([]);
  }, 20_000);

  it('freezes exact source identity and text in v2 snapshots and reads legacy v1 snapshots unchanged', async () => {
    const first = await files.issueSourceEvidenceProof(owner, committee);
    const changed = await files.issueSourceEvidenceProof(owner, { ...committee, title: 'ENVI meeting 123 — later metadata' });
    await files.saveSourceEvidence({ ...owner, proof: first!.proof });
    const firstRef = (await files.typedEvidence(owner)).find(item => policyBriefSourceKey(item) === first!.sourceKey);
    expect(firstRef).toBeTruthy();
    const preview = assemblePolicyBrief({ title: 'Typed evidence', language: 'en', sources: [firstRef!], notes: [] });
    const operationId = crypto.randomUUID();
    const request = { operationId, language: 'en' as const, sourceKeys: [first!.sourceKey], noteIds: [], checkKeys: [],
      expectedFingerprint: await policyBriefFingerprint(preview.text) };
    expect(await briefs.save({ ...owner, ...request })).toEqual({ id: operationId, outcome: 'saved' });

    await files.saveSourceEvidence({ ...owner, proof: changed!.proof });
    expect(await briefs.resolveAddToBrief(owner, first!.sourceKey)).toBe(first!.sourceKey);
    const forgedRevisionKey = JSON.stringify(['committee', committee.sourceId, 'not-the-saved-revision',
      'metadata-fingerprint-v1', 'en']);
    await expect(briefs.resolveAddToBrief(owner, forgedRevisionKey)).rejects.toMatchObject({ status: 409 });
    const saved = await briefs.read({ ...viewer, briefId: operationId });
    expect(saved.text).toBe(preview.text);
    expect(saved.snapshot.references[0]?.source).toMatchObject({
      sourceId: committee.sourceId, revisionId: first!.evidence.revisionId, revisionBasis: 'metadata-fingerprint-v1',
      title: 'ENVI meeting 123', excerpt: null,
    });
    const stored = await db.prepare(`SELECT json_extract(snapshot_json,'$.snapshotVersion') AS version
      FROM policy_file_saved_brief WHERE workspace_id=?1 AND file_id=?2 AND id=?3`)
      .bind(workspaceId, fileId, operationId).first<{ version: number }>();
    expect(stored?.version).toBe(2);

    const legacyId = crypto.randomUUID();
    const legacySnapshot = { references: [{ number: 1, source: { sourceId: 'old-key', language: 'en',
      citation: 'Old reference', sourceUrl: 'https://www.ourcommons.ca/old' } }], notes: [], provisionChecks: [], skeleton: { sections: [] } };
    await db.prepare(`INSERT INTO policy_file_saved_brief(
        workspace_id,file_id,id,title,language,author_id,author_name,saved_at,request_fingerprint,copy_text,snapshot_json)
      VALUES (?1,?2,?3,'Typed evidence','en','owner','Owner',1,?4,'Old immutable copy',?5)`)
      .bind(workspaceId, fileId, legacyId, 'c'.repeat(64), JSON.stringify(legacySnapshot)).run();
    expect((await briefs.read({ ...viewer, briefId: legacyId })).snapshot).toEqual(legacySnapshot);
  }, 20_000);

  it('adds Gazette to a brief only through the exact durable event position and rejects unlinked legacy keys', async () => {
    const gazette = createPolicyGazette(db);
    const eventKey = 'e'.repeat(64);
    const version = crypto.randomUUID();
    const pageId = crypto.randomUUID();
    const position = 1;
    const nativeId = 'record-m15-gazette';
    const citationUrl = 'https://gazette.gc.ca/rp-pr/p2/2026/2026-04-22/html/sor-dors65-fra.html';
    const publicationDate = '2026-04-22';
    const label = 'Gazette M15 instrument';
    const editionId = '2026-4';
    const part = 'II' as const;
    const fingerprint = await sourceFeedEventKeyV1({ source: 'gazette', language: 'fr', recordId: nativeId,
      kind: 'added', publicationDate, citationUrl, editionId, part, label });
    const page = { term: 'règlement', language: 'fr', baseline: false, hasMore: false,
      checkedAt: '2026-12-01T00:00:00Z', editions: [
        { part: 'I', editionCount: 1, latest: publicationDate }, { part: 'II', editionCount: 1, latest: publicationDate },
      ], events: [{ eventKey, label, citationUrl, kind: 'added', part, editionId, publicationDate,
        observedAt: '2026-12-01T00:00:00Z', matches: { before: false, after: true }, durableIdentity: { position } }],
      attribution: 'Source: Canada Gazette.' };
    await db.batch([
      db.prepare(`INSERT INTO policy_file_gazette_watch(workspace_id,file_id,language,term,version,cursor,page_id,latest_page)
        VALUES (?1,?2,'fr','règlement',?3,'cursor',?4,?5)`)
        .bind(workspaceId, fileId, version, pageId, JSON.stringify(page)),
      db.prepare(`INSERT INTO policy_file_event(event_id,workspace_id,file_id,position,source,native_id,language,
          revision_fingerprint,event_kind,source_url,published_at,published_precision,first_observed_at,payload_json,provenance_json)
        VALUES (?1,?2,?3,?4,'gazette',?5,'fr',?6,'added',?7,?8,'day','2026-12-01T00:00:00Z',?9,?10)`)
        .bind(crypto.randomUUID(), workspaceId, fileId, position, nativeId, fingerprint, citationUrl, publicationDate,
          JSON.stringify({ citationUrl, editionId, label, part, publicationDate }), JSON.stringify({ adapter: 'source-feed-fingerprint-v1' })),
    ]);

    const added = await gazette.addReferenceToBrief({ ...owner, language: 'fr', version, pageId, eventKey });
    expect(added).toEqual({ state: 'saved', sourceKey: JSON.stringify([
      'gazette', nativeId, fingerprint, 'source-feed-metadata-fingerprint-v1', 'fr',
    ]) });
    expect(await gazette.addReferenceToBrief({ ...owner, language: 'fr', version, pageId, eventKey }))
      .toEqual({ state: 'already-saved', sourceKey: added.sourceKey });
    expect(await briefs.resolveAddToBrief(owner, added.sourceKey)).toBe(added.sourceKey);

    await db.prepare(`INSERT INTO policy_file_gazette_reference(
        workspace_id,file_id,event_key,language,label,source_url,part,kind,publication_date,observed_at)
      VALUES (?1,?2,?3,'fr','Legacy opaque Gazette key',?4,'II','added',?5,'2026-12-01T00:00:00Z')`)
      .bind(workspaceId, fileId, 'f'.repeat(64), citationUrl, publicationDate).run();
    const legacy = (await gazette.typedReferences(owner)).find(reference => reference.citation === 'Legacy opaque Gazette key');
    expect(legacy?.revisionBasis).toBe('legacy-opaque-gazette-key-metadata-fingerprint-v1');
    await expect(briefs.resolveAddToBrief(owner, policyBriefSourceKey(legacy!))).rejects.toMatchObject({ status: 400 });
    const referencesBeforeLegacySave = await db.prepare(`SELECT COUNT(*) AS count FROM policy_file_gazette_reference
      WHERE workspace_id=?1 AND file_id=?2`).bind(workspaceId, fileId).first<{ count: number }>();
    await expect(gazette.saveLiveReference(owner, { recordId: nativeId, title: 'Forged title',
      citationUrl: 'https://gazette.gc.ca/attacker.html', part, publicationDate })).rejects.toMatchObject({ status: 400 });
    const referencesAfterLegacySave = await db.prepare(`SELECT COUNT(*) AS count FROM policy_file_gazette_reference
      WHERE workspace_id=?1 AND file_id=?2`).bind(workspaceId, fileId).first<{ count: number }>();
    expect(referencesAfterLegacySave?.count).toBe(referencesBeforeLegacySave?.count);

    const noPointerEventKey = 'a'.repeat(64);
    const noPointerVersion = crypto.randomUUID();
    const noPointerPageId = crypto.randomUUID();
    const noPointerPage = { ...page, term: 'regulation', language: 'en', events: [{ eventKey: noPointerEventKey,
      label: 'No durable pointer', citationUrl: 'https://gazette.gc.ca/rp-pr/p2/2026/2026-04-22/html/sor-dors65-eng.html',
      kind: 'added', part, editionId, publicationDate, observedAt: '2026-12-01T00:00:00Z',
      matches: { before: false, after: true } }] };
    await db.prepare(`INSERT INTO policy_file_gazette_watch(workspace_id,file_id,language,term,version,cursor,page_id,latest_page)
      VALUES (?1,?2,'en','regulation',?3,'cursor',?4,?5)
      ON CONFLICT(workspace_id,file_id,language) DO UPDATE SET term=excluded.term,version=excluded.version,
        cursor=excluded.cursor,page_id=excluded.page_id,latest_page=excluded.latest_page,lease_id=NULL,lease_until=NULL`)
      .bind(workspaceId, fileId, noPointerVersion, noPointerPageId, JSON.stringify(noPointerPage)).run();
    await expect(gazette.saveReference({ ...owner, language: 'en', version: noPointerVersion,
      pageId: noPointerPageId, eventKey: noPointerEventKey })).rejects.toMatchObject({ status: 400 });
    const referencesAfterNoPointer = await db.prepare(`SELECT COUNT(*) AS count FROM policy_file_gazette_reference
      WHERE workspace_id=?1 AND file_id=?2`).bind(workspaceId, fileId).first<{ count: number }>();
    expect(referencesAfterNoPointer?.count).toBe(referencesBeforeLegacySave?.count);

    const feed = await readPolicyFileFeed(db, owner, { language: 'fr', criteria: {
      question: '', termEn: '', termFr: 'règlement', exclusionsEn: [], exclusionsFr: [],
    } });
    const linkedRow = feed.rows.find(row => row.recordKey === `gazette:${eventKey}:fr`);
    expect(linkedRow).toMatchObject({ sourceKey: added.sourceKey, gazetteEvent: { position, nativeId, revisionId: fingerprint, language: 'fr' } });
    expect(linkedRow?.evidenceProof).toBeUndefined();
    const legacyRow = feed.rows.find(row => row.recordKey === `gazette:${'f'.repeat(64)}:fr`);
    expect(legacyRow?.sourceKey).toBeUndefined();
    expect(legacyRow?.gazetteEvent).toBeUndefined();
  }, 20_000);

  it('attaches proofs only to server-resolved eligible feed rows, never notes or Gazette metadata', async () => {
    const noteId = crypto.randomUUID();
    await files.addNote({ ...owner, operationId: noteId, body: 'A private note about current policy.', citation: '', sourceUrl: '' });
    const records = [
      feedRecord({ recordKey: `committee:${committee.sourceId}:en`, source: 'committee', kind: 'meeting', title: committee.title,
        meta: { type: 'Meeting', language: 'en', officialUrl: committee.officialUrl } }),
      feedRecord({ recordKey: 'hansard:hansard:en:45-1-175:13741496', source: 'hansard', kind: 'Speech', title: 'The Deputy Speaker',
        excerpt: hansard.excerpt ?? undefined, meta: { type: 'Hansard speech', language: 'en', chamber: 'house', speaker: 'The Deputy Speaker',
          date: '2026-12-02', officialUrl: 'https://www.ourcommons.ca/DocumentViewer/en/45-1/house/sitting-175#Int-13741496' } }),
      feedRecord({ recordKey: 'gazette:regular-key:en', source: 'gazette', kind: 'added', title: 'Regulation',
        meta: { type: 'Gazette', language: 'en', officialUrl: 'https://gazette.gc.ca/rp-pr/p2/2026/test.html' } }),
    ];
    let sourceCalls = 0;
    const result = await readPolicyFileFeed(db, owner, { language: 'en', evidenceSecret: secret,
      criteria: { question: '', termEn: 'policy', termFr: '', exclusionsEn: [], exclusionsFr: [] },
      committeeRequest: async () => {
        sourceCalls += 1;
        return Response.json({ records, coverage: [{ source: 'committee', state: 'partial' }], hiddenExclusionCount: 0,
          checkedAt: null });
      } });
    expect(sourceCalls).toBe(1);
    const feedCommittee = result.rows.find(row => row.recordKey === `committee:${committee.sourceId}:en`);
    const feedHansard = result.rows.find(row => row.recordKey === 'hansard:hansard:en:45-1-175:13741496');
    const feedGazette = result.rows.find(row => row.recordKey === 'gazette:regular-key:en');
    expect(feedCommittee?.evidenceProof).toBeTruthy();
    expect(feedCommittee?.sourceKey).toMatch(/^\["committee"/u);
    expect(feedHansard?.evidenceProof).toBeTruthy();
    expect(feedHansard?.sourceKey).toMatch(/^\["hansard"/u);
    await files.saveSourceEvidence({ ...owner, proof: feedHansard!.evidenceProof! });
    expect((await files.typedEvidence(owner)).find(item => item.sourceId === 'hansard:en:45-1-175:13741496'))
      .toMatchObject({ excerpt: null, anchors: null });
    expect(feedGazette?.evidenceProof).toBeUndefined();
    expect(feedGazette?.sourceKey).toBeUndefined();
    const noteRow = result.rows.find(row => row.recordKey === `note:${noteId}`);
    expect(noteRow?.evidenceProof).toBeUndefined();
    expect(noteRow?.sourceKey).toBeUndefined();
    const storedStatute = (await files.read(owner)).evidence.find(item => item.sourceId === 'acts-en-selected');
    expect(storedStatute).toBeTruthy();
    expect(await files.issueSavedEvidenceProof(owner, storedStatute!)).toBeTruthy();
    const savedStatute = result.rows.find(row => row.recordKey === 'evidence:acts-en-selected:en');
    expect(savedStatute?.evidenceProof).toBeTruthy();
    expect(savedStatute?.sourceKey).toMatch(/^\["statute"/u);
    expect(await files.addEvidenceToBrief({ ...owner, proof: savedStatute!.evidenceProof! }))
      .toMatchObject({ state: 'already-saved', sourceKey: savedStatute?.sourceKey });
  }, 20_000);

  it('issues and saves consultation metadata-only feed proofs without descriptions or excerpts', async () => {
    const consultation: NonNullable<FeedRecord['consultation']> = {
      id: 'esdc-edsc_C-1235757', ownerOrg: 'esdc-edsc', registrationNumber: 'C-1235757', language: 'en',
      title: 'Accessibility technologies consultation', issuer: 'Employment and Social Development Canada',
      statusCode: 'O', status: 'Open', startDate: '2026-10-27', endDate: '2027-01-29',
      officialUrl: 'https://www.canada.ca/en/consultation.html', sourceLinkKind: 'official', sourceLinkGap: false,
      observedAt: '2026-11-24T12:00:00.000Z', revision: 1, firstObservedAt: '2026-10-27T12:00:00.000Z',
    };
    const record = feedRecord({
      recordKey: `consultation:${consultation.id}:en`, source: 'consultation', kind: 'consultation',
      title: consultation.title, consultation,
      meta: { type: 'Consultation', subtype: `${consultation.issuer} · ${consultation.status}`, language: 'en',
        body: CONSULTATION_ATTRIBUTIONS.en, date: '2026-10-27', dateISO: '2026-10-27',
        deadline: '2027-01-29', deadlineState: 'stated', deadlineDateISO: '2027-01-29',
        officialUrl: consultation.officialUrl },
      matchReasons: ['term'],
    });
    const result = await readPolicyFileFeed(db, owner, { language: 'en', evidenceSecret: secret,
      criteria: { question: '', termEn: 'accessibility', termFr: '', exclusionsEn: [], exclusionsFr: [] },
      committeeRequest: async () => Response.json({ records: [record], coverage: [{ source: 'consultation', state: 'partial' }],
        hiddenExclusionCount: 0, checkedAt: null }) });
    const row = result.rows.find(item => item.recordKey === record.recordKey);
    expect(row).toMatchObject({ source: 'consultation', consultation, reader: { contentState: 'metadata-only' } });
    expect(row?.evidenceProof).toBeTruthy();
    expect(row?.sourceKey).toMatch(/^\["consultation"/u);
    expect(row?.excerpt).toBeUndefined();

    const save = { ...owner, proof: row!.evidenceProof!, title: 'Forged title', description: 'Forged description',
      excerpt: 'Forged excerpt' };
    expect(await files.saveSourceEvidence(save)).toBe('saved');
    expect(await files.saveSourceEvidence(save)).toBe('already-saved');
    const saved = (await files.typedEvidence(owner)).find(item => item.source === 'consultation'
      && item.sourceId === consultation.id && item.language === 'en');
    expect(saved).toMatchObject({
      source: 'consultation', sourceId: consultation.id, language: 'en', title: consultation.title,
      citation: 'Consultation C-1235757 — ' + consultation.title, officialUrl: consultation.officialUrl,
      sourceUrl: consultation.officialUrl, sourceDate: consultation.startDate,
      attribution: CONSULTATION_ATTRIBUTIONS.en, excerpt: null, anchors: null,
      revisionBasis: 'metadata-fingerprint-v1',
      metadata: { ...consultation, attribution: CONSULTATION_ATTRIBUTIONS.en, licence: CONSULTATION_LICENCE,
        licenceUrl: CONSULTATION_LICENCE_URL, datasetUrl: CONSULTATION_DATASET_URL },
    });
    const briefs = createSavedPolicyBriefs(db);
    expect(await briefs.resolveAddToBrief(owner, row!.sourceKey!)).toBe(row!.sourceKey);
    const stored = await db.prepare(`SELECT title, excerpt, metadata_json AS metadataJson
      FROM policy_file_source_evidence WHERE workspace_id=?1 AND file_id=?2 AND source='consultation' AND source_id=?3`)
      .bind(workspaceId, fileId, consultation.id).first<Record<string, unknown>>();
    expect(stored).toMatchObject({ title: consultation.title, excerpt: null });
    expect(String(stored?.metadataJson)).not.toMatch(/"(?:description|rationale|reportUrl|participationNotices|submissions)":|Forged/iu);
  }, 20_000);
});
