import { describe, expect, it } from 'vitest';
import {
  CONSULTATION_ATTRIBUTIONS, CONSULTATION_DATASET_URL, CONSULTATION_LICENCE,
  CONSULTATION_LICENCE_URL, consultationAttribution,
} from '../src/corpora/consultations';
import { createEvidenceProofs, type ConsultationEvidenceInput, type PolicySourceEvidenceInput } from '../src/web/policy-evidence.server';
import { metadataFingerprintV1, policyBriefSourceKey } from '../src/web/policy-source-evidence';

const secret = 'consultation-evidence-test-secret-that-is-long-enough';
const owner = { workspaceId: 'consultation-workspace', userId: 'owner', fileId: 'consultation-file' };
const writer = { ...owner, userId: 'writer' };
const alternateFile = { ...owner, fileId: 'alternate-file' };
const otherWorkspace = { ...owner, workspaceId: 'other-workspace', userId: 'other-owner' };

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
const consultationFr: ConsultationEvidenceInput = {
  ...consultation, language: 'fr',
  title: 'Consultation préliminaire sur le règlement de la phase 2 relatif à l’accessibilité des technologies numériques',
  officialUrl: 'https://www.canada.ca/fr/emploi-developpement-social/programmes/canada-accessible/consultation-phase-two.html',
};
const fallback: ConsultationEvidenceInput = {
  ...consultation,
  id: 'ic_C-0058',
  ownerOrg: 'ic',
  registrationNumber: 'C-0058',
  title: 'Consultation on Enabling the Responsible Adoption of Artificial Intelligence',
  issuer: 'Innovation, Science and Economic Development Canada',
  statusCode: 'C',
  status: 'Closed',
  startDate: '2018-11-21',
  endDate: '2018-11-23',
  officialUrl: CONSULTATION_DATASET_URL,
  sourceLinkKind: 'missing',
  sourceLinkGap: true,
};

describe('consultation evidence proofs', () => {
  it('signs exact metadata-only consultation fields with the shared OGL attribution and stable identity', async () => {
    let now = Date.parse('2026-12-01T00:00:00Z');
    const proofs = createEvidenceProofs({ evidenceSecret: secret, evidenceClock: () => now });
    const first = (await proofs.verify(owner, (await proofs.issue(owner, consultation))!))!;
    expect(first).toMatchObject({
      source: 'consultation', sourceId: consultation.id, language: 'en', kind: 'consultation',
      title: consultation.title, citation: 'Consultation C-1235757 — ' + consultation.title,
      officialUrl: consultation.officialUrl, sourceUrl: consultation.officialUrl,
      sourceDate: consultation.startDate, chamber: null, speaker: null,
      attribution: CONSULTATION_ATTRIBUTIONS.en, excerpt: null, anchors: null,
      revisionBasis: 'metadata-fingerprint-v1', revisionId: expect.stringMatching(/^[a-f0-9]{64}$/u),
    });
    if (first.source !== 'consultation') throw new Error('Expected consultation evidence');
    const metadata = JSON.parse(first.metadataJson) as Record<string, unknown>;
    expect(metadata).toEqual({
      id: consultation.id, ownerOrg: consultation.ownerOrg, registrationNumber: consultation.registrationNumber,
      language: 'en', title: consultation.title, issuer: consultation.issuer,
      statusCode: consultation.statusCode, status: consultation.status,
      startDate: consultation.startDate, endDate: consultation.endDate,
      officialUrl: consultation.officialUrl, sourceLinkKind: 'official', sourceLinkGap: false,
      observedAt: consultation.observedAt, revision: consultation.revision, firstObservedAt: consultation.firstObservedAt,
      attribution: CONSULTATION_ATTRIBUTIONS.en, licence: CONSULTATION_LICENCE,
      licenceUrl: CONSULTATION_LICENCE_URL, datasetUrl: CONSULTATION_DATASET_URL,
    });
    expect(Object.keys(metadata).sort()).toEqual([
      'attribution', 'datasetUrl', 'endDate', 'firstObservedAt', 'id', 'issuer', 'language', 'licence',
      'licenceUrl', 'observedAt', 'officialUrl', 'ownerOrg', 'registrationNumber', 'revision', 'sourceLinkGap',
      'sourceLinkKind', 'startDate', 'status', 'statusCode', 'title',
    ]);
    expect(first.metadataJson.length).toBeLessThanOrEqual(8192);

    // Observation timestamps, revision counter and firstObservedAt do not change the metadata identity.
    now += 60_000;
    const later = (await proofs.verify(owner, (await proofs.issue(owner, {
      ...consultation, observedAt: '2026-12-01T00:00:00.000Z', revision: 7, firstObservedAt: '2026-11-01T00:00:00.000Z',
    }))!))!;
    expect(later.revisionId).toBe(first.revisionId);
    expect(policyBriefSourceKey(later)).toBe(policyBriefSourceKey(first));
    expect(later.observedAt).not.toBe(first.observedAt);
    expect(later.observationId).not.toBe(first.observationId);
    expect(JSON.parse(later.source === 'consultation' ? later.metadataJson : '{}'))
      .toMatchObject({ revision: 7, observedAt: '2026-12-01T00:00:00.000Z' });

    // The stable fingerprint matches metadataFingerprintV1 over approved stable fields only.
    const expected = await metadataFingerprintV1('consultation', {
      id: consultation.id, ownerOrg: consultation.ownerOrg, registrationNumber: consultation.registrationNumber,
      language: consultation.language, title: consultation.title, issuer: consultation.issuer,
      statusCode: consultation.statusCode, status: consultation.status,
      startDate: consultation.startDate, endDate: consultation.endDate,
      officialUrl: consultation.officialUrl, sourceLinkKind: consultation.sourceLinkKind,
      sourceLinkGap: consultation.sourceLinkGap, attribution: CONSULTATION_ATTRIBUTIONS.en,
      licence: CONSULTATION_LICENCE, licenceUrl: CONSULTATION_LICENCE_URL, datasetUrl: CONSULTATION_DATASET_URL,
    });
    expect(first.revisionId).toBe(expected);
  });

  it('issues a gap-flagged portal dataset fallback and French attribution', async () => {
    const proofs = createEvidenceProofs({ evidenceSecret: secret });
    const fallbackEvidence = (await proofs.verify(owner, (await proofs.issue(owner, fallback))!))!;
    expect(fallbackEvidence).toMatchObject({
      source: 'consultation', sourceId: 'ic_C-0058', officialUrl: CONSULTATION_DATASET_URL,
      sourceUrl: CONSULTATION_DATASET_URL, attribution: CONSULTATION_ATTRIBUTIONS.en,
    });
    expect(JSON.parse(fallbackEvidence.source === 'consultation' ? fallbackEvidence.metadataJson : '{}'))
      .toMatchObject({ sourceLinkKind: 'missing', sourceLinkGap: true, officialUrl: CONSULTATION_DATASET_URL });
    const french = (await proofs.verify(owner, (await proofs.issue(owner, consultationFr))!))!;
    expect(french.attribution).toBe(consultationAttribution('fr'));
    expect(french).toMatchObject({ citation: 'Consultation C-1235757 — ' + consultationFr.title, language: 'fr' });
    expect(JSON.parse(french.source === 'consultation' ? french.metadataJson : '{}'))
      .toMatchObject({ language: 'fr', attribution: CONSULTATION_ATTRIBUTIONS.fr });
  });

  it('changes the revision identity when any approved metadata field changes', async () => {
    const proofs = createEvidenceProofs({ evidenceSecret: secret });
    const base = (await proofs.verify(owner, (await proofs.issue(owner, consultation))!))!;
    for (const changed of [
      { title: consultation.title + ' — corrected' },
      { status: 'Closed' },
      { statusCode: 'P' },
      { startDate: '2026-10-28' },
      { endDate: null },
      { issuer: 'Another department' },
      { ownerOrg: 'other-org', id: 'other-org_C-1235757' },
      { registrationNumber: 'C-1235758', id: 'esdc-edsc_C-1235758' },
      { officialUrl: consultation.officialUrl + '/updated' },
      { ...fallback },
      { language: 'fr', title: consultationFr.title, officialUrl: consultationFr.officialUrl },
    ] as const) {
      const input = { ...consultation, ...changed } as ConsultationEvidenceInput;
      const revised = (await proofs.verify(owner, (await proofs.issue(owner, input))!))!;
      expect(revised.revisionId, JSON.stringify(changed)).not.toBe(base.revisionId);
    }
  });

  it('fails closed on excluded prose, forged attribution, wrong link shapes and extra keys', async () => {
    const proofs = createEvidenceProofs({ evidenceSecret: secret });
    const rejected: Array<Record<string, unknown>> = [
      { description: 'Long description text' },
      { descriptions: ['Long description text'] },
      { rationale: 'Rationale text' },
      { targetParticipantsAndAudience: 'Audience text' },
      { audience: 'Audience text' },
      { reportUrl: 'https://example.test/report.pdf' },
      { reportContent: 'Report text' },
      { reportAvailableOnline: true },
      { participationNotices: [{ text: 'Notice text' }] },
      { submissions: [{ text: 'Submission' }] },
      { noticeText: 'Department notice text' },
      { body: 'Body text' },
      { text: 'Body text' },
      { excerpt: 'Body text' },
      { excerpt: '' },
      { anchors: [] },
      { chamber: 'house' },
      { speaker: 'A speaker' },
      { kind: 'bill' },
      { attribution: 'Forged attribution' },
      { licence: 'Forged licence' },
      { licenceUrl: 'https://example.test/licence' },
      { datasetUrl: 'https://example.test/dataset' },
      { sourceUrl: consultation.officialUrl },
      { citation: 'Forged citation' },
      { revisionId: 'a'.repeat(64) },
      { revisionBasis: 'source-native-revision-id' },
      { observedAt: 'not-a-date' },
      { firstObservedAt: 'not-a-date' },
      { revision: -1 },
      { revision: 1.5 },
      { id: 'NOT A CANONICAL ID' },
      { ownerOrg: ' ' },
      { registrationNumber: ' ' },
      { title: ' ' },
      { issuer: ' ' },
      { status: ' ' },
      { statusCode: 'open' },
      { startDate: '2026-02-30' },
      { officialUrl: 'http://www.canada.ca/en/consultation' },
      { officialUrl: 'https://user:pass@www.canada.ca/en/consultation' },
      { officialUrl: 'https://www.canada.ca/en/consultation with space' },
      { officialUrl: 'https://www.canada.ca/en/consultation\u0000' },
      { sourceLinkKind: 'official', sourceLinkGap: true },
      { sourceLinkKind: 'missing', sourceLinkGap: false },
      { sourceLinkKind: 'missing', sourceLinkGap: true },
      { sourceLinkKind: 'third-party-wrapper', sourceLinkGap: true,
        officialUrl: 'https://www.canada.ca/en/consultation' },
      { sourceLinkKind: 'official', sourceLinkGap: true, officialUrl: CONSULTATION_DATASET_URL },
      { sourceLinkKind: 'unparsable', sourceLinkGap: true, officialUrl: 'https://example.test/not-dataset' },
      { summary: 'Extra' }, { metadata: {} }, { profile: {} }, { published: '' }, { unwrapped: null },
    ];
    for (const invalid of rejected) {
      expect(await proofs.issue(owner, { ...consultation, ...invalid } as PolicySourceEvidenceInput),
        JSON.stringify(invalid)).toBeNull();
    }
    for (const invalid of [
      { source: 'bill' }, { source: 'statute' }, { source: undefined },
    ]) {
      expect(await proofs.issue(owner, { ...consultation, ...invalid } as PolicySourceEvidenceInput)).toBeNull();
    }
  });

  it('rejects tampered receipts, canonical metadata mismatches, stale proofs and cross-actor replays', async () => {
    let now = Date.parse('2026-12-01T00:00:00Z');
    const proofs = createEvidenceProofs({ evidenceSecret: secret, evidenceClock: () => now });
    const proof = (await proofs.issue(owner, consultation))!;
    const evidence = (await proofs.verify(owner, proof))!;
    if (evidence.source !== 'consultation') throw new Error('Expected consultation evidence');
    for (const actor of [writer, alternateFile, otherWorkspace]) {
      expect(await proofs.verify(actor, proof)).toBeNull();
    }
    expect(await proofs.selectExcerpt(owner, proof, { start: 0, end: 1 })).toBeNull();
    expect(await proofs.selectExcerpt(owner, proof, null)).toBeNull();
    const [payload, signature] = proof.split('.');
    expect(await proofs.verify(owner, payload + '.' + (signature[0] === 'a' ? 'b' : 'a') + signature.slice(1))).toBeNull();
    expect(await createEvidenceProofs().verify(owner, proof)).toBeNull();
    now += 30 * 60_000 + 1;
    expect(await proofs.verify(owner, proof)).toBeNull();

    now = Date.parse('2026-12-01T00:00:00Z');
    const fresh = (await proofs.issue(owner, consultation))!;
    const freshEvidence = (await proofs.verify(owner, fresh))!;
    if (freshEvidence.source !== 'consultation') throw new Error('Expected consultation evidence');
    const { observedAt, observationId, ...resolved } = freshEvidence;
    expect(await proofs.issueResolved(owner, resolved)).not.toBeNull();

    const encoder = new TextEncoder();
    const base = await crypto.subtle.importKey('raw', encoder.encode(secret), 'HKDF', false, ['deriveKey']);
    const key = await crypto.subtle.deriveKey({ name: 'HKDF', hash: 'SHA-256', salt: new Uint8Array(32),
      info: encoder.encode('civicsignal-policy-file-evidence-v2') }, base,
    { name: 'HMAC', hash: 'SHA-256', length: 256 }, false, ['sign']);
    const metadata = JSON.parse(freshEvidence.metadataJson) as Record<string, unknown>;
    const reordered = JSON.stringify({ ...metadata, extra: 'forged' });
    for (const invalid of [
      { sourceId: 'esdc-edsc_C-9999999' },
      { language: 'fr' },
      { title: 'Forged title' },
      { officialUrl: 'https://example.test/forged' },
      { sourceUrl: 'https://example.test/forged' },
      { citation: 'Forged citation' },
      { sourceDate: null },
      { sourceDate: '2026-10-28' },
      { attribution: 'Forged attribution' },
      { excerpt: 'Retained consultation text' },
      { anchors: [] },
      { chamber: 'house' },
      { speaker: 'A speaker' },
      { revisionId: 'f'.repeat(64) },
      { revisionBasis: 'source-native-revision-id' },
      { metadataJson: reordered },
      { metadataJson: JSON.stringify({ ...metadata, description: 'Forged description' }) },
      { metadataJson: JSON.stringify({ ...metadata, licence: 'Forged licence' }) },
      { metadataJson: JSON.stringify({ ...metadata, attribution: 'Forged attribution' }) },
      { metadataJson: JSON.stringify(metadata, null, 2) },
      { metadataJson: '[]' }, { metadataJson: 'malformed' },
    ]) {
      const badEvidence = { ...resolved, ...invalid };
      expect(await proofs.issueResolved(owner, badEvidence as typeof resolved), JSON.stringify(invalid)).toBeNull();
      const signedPayload = Buffer.from(JSON.stringify({ ...owner, issuedAt: now,
        evidence: { ...badEvidence, observedAt, observationId } })).toString('base64url');
      const badSignature = await crypto.subtle.sign('HMAC', key, encoder.encode(signedPayload));
      expect(await proofs.verify(owner,
        signedPayload + '.' + Buffer.from(badSignature).toString('base64url')), JSON.stringify(invalid)).toBeNull();
    }
  });
});
