import { z } from 'zod';
import {
  CONSULTATION_DATASET_URL, CONSULTATION_LICENCE, CONSULTATION_LICENCE_URL,
  consultationAttribution, consultationLicenceMetadata, consultationMetadataIdPattern,
  consultationSourceLinkKinds, consultationSourceLinkIsValid, isSafeConsultationHttpsUrl,
} from '../corpora/consultations';
import { hansardCitation, hansardPolicy, hansardSpeechIdentity } from '../corpora/hansard';
import { detailsByCollection, keyPattern, ParliamentEdition, ParliamentLanguage, ParliamentSession } from '../corpora/parliament-catalogue';
import { BILLS_CANADA } from '../corpora/policies';
import { billEvidenceOfficialUrl, billEvidenceSourceId, canonicalJson, metadataFingerprintV1, type PolicyEvidenceAnchor,
  type PolicyEvidenceSource, type PolicyRevisionBasis } from './policy-source-evidence';

const officialStatutesOrigin = 'https://laws-lois.justice.gc.ca';
const domain = 'civicsignal-policy-file-evidence-v2';
const maxProofAgeMs = 30 * 60_000;
export const maxEvidenceProofLength = 16_384;
const encoder = new TextEncoder();

export function isOfficialStatutesUrl(value: string) {
  try {
    const url = new URL(value);
    return url.origin === officialStatutesOrigin && !url.username && !url.password;
  } catch {
    return false;
  }
}

function isOfficialCommitteeUrl(value: string) {
  try {
    const url = new URL(value);
    return url.protocol === 'https:' && !url.username && !url.password && [
      'ourcommons.ca', 'www.ourcommons.ca', 'sencanada.ca', 'www.sencanada.ca', 'parl.ca', 'www.parl.ca', 'lop.parl.ca',
    ].includes(url.hostname);
  } catch {
    return false;
  }
}

const identity = z.string().min(1).max(160).refine(value => value === value.trim() && !/[\u0000-\u001f]/u.test(value));
const sourceId = z.string().trim().min(1).max(500).refine(value => !/[\u0000-\u001f]/u.test(value));
const nativeRevisionId = z.string().trim().min(1).max(500).refine(value => !/[\u0000-\u001f]/u.test(value)).nullable().optional();
const nativeDigest = z.string().regex(/^[a-f0-9]{64}$/u).nullable().optional();
const statuteInput = z.strictObject({
  source: z.literal('statute').optional(), sourceId: z.string().min(1).max(240),
  act: z.string().min(1).max(200), section: z.string().min(1).max(60), language: z.enum(['en', 'fr']),
  citation: z.string().min(1).max(240), sourceUrl: z.string().max(1500).refine(isOfficialStatutesUrl),
  attribution: z.string().min(1).max(500), excerpt: z.string().max(1800).nullable(),
  nativeRevisionId, nativeDigest,
});
const billLabel = z.string().min(1).max(1000).refine(value => value === value.trim());
const billMetadata = z.strictObject({
  session: ParliamentSession,
  key: ParliamentEdition.shape.key.max(500).regex(keyPattern('bills')),
  legisInfoId: detailsByCollection.bills.shape.legisInfoId,
  // Catalogue status can be the localized title when LEGISinfo has no status label.
  status: billLabel,
  firstReadingDate: ParliamentEdition.shape.date,
});
const billInput = billMetadata.extend({
  source: z.literal('bill'), language: ParliamentLanguage,
  title: billLabel,
  // Compare the raw URL against the catalogue route; URL parsing normalizes
  // whitespace, case and dot segments that must not stand in for that route.
  officialUrl: z.string().min(1).max(1500),
  excerpt: z.null().optional(), anchors: z.null().optional(),
});
/** Exact metadata from one trusted bills catalogue edition and its session. */
export type BillEvidenceInput = z.infer<typeof billInput>;

const consultationText = (max: number) => z.string().min(1).max(max)
  .refine(value => value === value.trim() && !/[\u0000-\u001f]/u.test(value));
const consultationCoreFields = {
  id: z.string().min(1).max(500).regex(consultationMetadataIdPattern),
  ownerOrg: consultationText(200),
  registrationNumber: consultationText(100),
  language: z.enum(['en', 'fr']),
  title: consultationText(500),
  issuer: consultationText(300),
  statusCode: z.string().regex(/^[A-Z]{1,3}$/u),
  status: consultationText(200),
  startDate: z.iso.date().nullable(),
  endDate: z.iso.date().nullable(),
  officialUrl: z.string().min(1).max(1500).refine(isSafeConsultationHttpsUrl),
  sourceLinkKind: z.enum(consultationSourceLinkKinds),
  sourceLinkGap: z.boolean(),
  observedAt: z.iso.datetime({ offset: true }),
  revision: z.number().int().nonnegative(),
  firstObservedAt: z.iso.datetime({ offset: true }),
};
function refineConsultationLink(value: { officialUrl: string; sourceLinkKind: string; sourceLinkGap: boolean }, ctx: z.RefinementCtx) {
  if (!consultationSourceLinkIsValid(value)) {
    ctx.addIssue({ code: 'custom', path: ['officialUrl'],
      message: 'Consultation evidence requires an official HTTPS profile or the gap-flagged portal dataset fallback.' });
  }
}
const consultationInput = z.strictObject({
  source: z.literal('consultation'),
  ...consultationCoreFields,
  excerpt: z.null().optional(), anchors: z.null().optional(),
}).superRefine(refineConsultationLink);
/** Exact metadata-only Open Dialogue consultations catalogue edition. */
export type ConsultationEvidenceInput = z.infer<typeof consultationInput>;
const consultationMetadataSchema = z.strictObject({
  ...consultationCoreFields,
  attribution: z.string().min(1).max(1600),
  licence: z.literal(CONSULTATION_LICENCE),
  licenceUrl: z.literal(CONSULTATION_LICENCE_URL),
  datasetUrl: z.literal(CONSULTATION_DATASET_URL),
}).superRefine(refineConsultationLink);
type ConsultationEvidenceMetadata = z.infer<typeof consultationMetadataSchema>;

function consultationCitation(metadata: Pick<ConsultationEvidenceMetadata, 'registrationNumber' | 'title'>) {
  return `Consultation ${metadata.registrationNumber} — ${metadata.title}`;
}

function consultationStableProjection(metadata: ConsultationEvidenceMetadata) {
  return {
    id: metadata.id, ownerOrg: metadata.ownerOrg, registrationNumber: metadata.registrationNumber,
    language: metadata.language, title: metadata.title, issuer: metadata.issuer,
    statusCode: metadata.statusCode, status: metadata.status,
    startDate: metadata.startDate, endDate: metadata.endDate,
    officialUrl: metadata.officialUrl, sourceLinkKind: metadata.sourceLinkKind, sourceLinkGap: metadata.sourceLinkGap,
    attribution: metadata.attribution, licence: metadata.licence, licenceUrl: metadata.licenceUrl,
    datasetUrl: metadata.datasetUrl,
  };
}

async function consultationFingerprint(metadata: ConsultationEvidenceMetadata) {
  return metadataFingerprintV1('consultation', consultationStableProjection(metadata));
}

const sourceInput = z.discriminatedUnion('source', [
  billInput,
  consultationInput,
  z.strictObject({
    source: z.literal('committee'), sourceId, language: z.enum(['en', 'fr']), kind: z.string().min(1).max(80),
    title: z.string().trim().min(1).max(1000), citation: z.string().trim().min(1).max(1000),
    officialUrl: z.string().max(1500).refine(isOfficialCommitteeUrl), sourceDate: z.string().max(80).nullable().optional(),
    excerpt: z.string().max(400).nullable().optional(),
    anchors: z.array(z.object({ kind: z.literal('committee-passage'), sourceId, position: z.number().int().nonnegative(),
      location: z.string().max(300).nullable(), start: z.number().int().nonnegative(), end: z.number().int().positive() })).max(1).nullable().optional(),
    /** Set only by a server-side rights check; the current default is no permission. */
    excerptPermission: z.literal('explicitly-permitted').optional(),
    nativeRevisionId, nativeDigest,
  }),
  z.strictObject({
    source: z.literal('hansard'), sourceId, language: z.enum(['en', 'fr']), kind: z.string().min(1).max(80),
    title: z.string().trim().min(1).max(500), citation: z.string().trim().min(1).max(1000),
    officialUrl: z.string().max(1500), sourceDate: z.string().max(80).nullable().optional(),
    chamber: z.enum(['house', 'senate']), speaker: z.string().trim().min(1).max(300),
    excerpt: z.string().max(400).nullable().optional(), nativeRevisionId, nativeDigest,
  }),
]);

const anchor = z.discriminatedUnion('kind', [
  z.object({ kind: z.literal('statute-section'), sourceId: z.string().min(1).max(240), section: z.string().min(1).max(60),
    start: z.number().int().nonnegative().optional(), end: z.number().int().nonnegative().optional() }),
  z.object({ kind: z.literal('hansard-intervention'), sourceId, start: z.number().int().nonnegative(), end: z.number().int().positive() }),
  z.object({ kind: z.literal('committee-passage'), sourceId, position: z.number().int().nonnegative(),
    location: z.string().max(300).nullable(), start: z.number().int().nonnegative(), end: z.number().int().positive() }),
]);

const resolvedEvidence = z.discriminatedUnion('source', [
  z.strictObject({
    source: z.literal('bill'), sourceId: z.string().min(1).max(500), language: ParliamentLanguage, kind: z.literal('bill'),
    title: billInput.shape.title, citation: z.string().min(1).max(1000),
    sourceUrl: billInput.shape.officialUrl, officialUrl: billInput.shape.officialUrl,
    sourceDate: billMetadata.shape.firstReadingDate, chamber: z.null(), speaker: z.null(),
    attribution: z.literal(BILLS_CANADA.attribution), excerpt: z.null(), anchors: z.null(),
    revisionId: z.string().regex(/^[a-f0-9]{64}$/u), revisionBasis: z.literal('metadata-fingerprint-v1'),
    observedAt: z.iso.datetime(), observationId: z.uuid(), metadataJson: z.string().max(8192),
  }),
  z.strictObject({
    source: z.literal('consultation'), sourceId: z.string().min(1).max(500), language: z.enum(['en', 'fr']),
    kind: z.literal('consultation'), title: z.string().min(1).max(500), citation: z.string().min(1).max(1000),
    sourceUrl: z.string().min(1).max(1500).refine(isSafeConsultationHttpsUrl),
    officialUrl: z.string().min(1).max(1500).refine(isSafeConsultationHttpsUrl),
    sourceDate: z.iso.date().nullable(), chamber: z.null(), speaker: z.null(),
    attribution: z.string().min(1).max(1600), excerpt: z.null(), anchors: z.null(),
    revisionId: z.string().regex(/^[a-f0-9]{64}$/u), revisionBasis: z.literal('metadata-fingerprint-v1'),
    observedAt: z.iso.datetime(), observationId: z.uuid(), metadataJson: z.string().max(8192),
  }),
  z.strictObject({
    source: z.literal('statute'), sourceId: z.string().min(1).max(240), act: z.string().min(1).max(200),
    section: z.string().min(1).max(60), language: z.enum(['en', 'fr']), citation: z.string().min(1).max(240),
    sourceUrl: z.string().max(1500).refine(isOfficialStatutesUrl), officialUrl: z.string().max(1500).refine(isOfficialStatutesUrl),
    attribution: z.string().min(1).max(500), excerpt: z.string().max(1800).nullable(), anchors: z.array(anchor).max(2).nullable(),
    revisionId: z.string().min(1).max(500), revisionBasis: z.enum(['source-native-revision-id', 'source-native-digest', 'metadata-fingerprint-v1', 'legacy-metadata-fingerprint-v1']),
    observedAt: z.iso.datetime(), observationId: z.uuid(),
  }),
  z.strictObject({
    source: z.literal('committee'), sourceId, language: z.enum(['en', 'fr']), kind: z.string().min(1).max(80),
    title: z.string().min(1).max(1000), citation: z.string().min(1).max(1000),
    sourceUrl: z.string().max(1500), officialUrl: z.string().max(1500), sourceDate: z.string().max(80).nullable(),
    chamber: z.null(), speaker: z.null(),
    attribution: z.string().min(1).max(500), excerpt: z.string().max(400).nullable(), anchors: z.array(anchor).max(1).nullable(),
    revisionId: z.string().min(1).max(500), revisionBasis: z.enum(['source-native-revision-id', 'source-native-digest', 'metadata-fingerprint-v1']),
    observedAt: z.iso.datetime(), observationId: z.uuid(), metadataJson: z.string().max(8192),
  }),
  z.strictObject({
    source: z.literal('hansard'), sourceId, language: z.enum(['en', 'fr']), kind: z.string().min(1).max(80),
    title: z.string().min(1).max(500), citation: z.string().min(1).max(1000),
    sourceUrl: z.string().max(1500), officialUrl: z.string().max(1500), sourceDate: z.string().max(80).nullable(),
    chamber: z.enum(['house', 'senate']), speaker: z.string().min(1).max(300),
    attribution: z.string().min(1).max(500), excerpt: z.string().max(400).nullable(), anchors: z.array(anchor).max(1).nullable(),
    revisionId: z.string().min(1).max(500), revisionBasis: z.enum(['source-native-revision-id', 'source-native-digest', 'metadata-fingerprint-v1']),
    observedAt: z.iso.datetime(), observationId: z.uuid(), metadataJson: z.string().max(8192),
  }),
]);

export type EvidenceActor = { workspaceId: string; fileId: string; userId: string };
export type PolicySourceEvidenceInput = z.infer<typeof statuteInput> | z.infer<typeof sourceInput>;
export type VerifiedPolicySourceEvidence = z.infer<typeof resolvedEvidence>;
export type ResolvedPolicySourceEvidenceInput = VerifiedPolicySourceEvidence extends infer Evidence
  ? Evidence extends { source: string } ? Omit<Evidence, 'observedAt' | 'observationId'> : never
  : never;
/** Compatibility input type for the existing signed statute-proof API. */
export type PolicySourceEvidence = z.infer<typeof statuteInput>;
export type SavedPolicyEvidence = Pick<import('./policy-source-evidence').PolicyEvidenceReference,
  'sourceId' | 'language' | 'citation' | 'sourceUrl'> &
  Partial<Pick<import('./policy-source-evidence').PolicyEvidenceReference,
    'source' | 'revisionId' | 'revisionBasis' | 'officialUrl' | 'excerpt' | 'anchors' | 'attribution'>> & {
      observedAt: string; savedAt: number; author: string | null; watchId?: string | null;
      act?: string; section?: string;
    };
export type EvidenceProofOptions = {
  evidenceSecret?: string;
  evidenceClock?: () => number;
  /**
   * Committee excerpts are disabled unless an explicit server-owned rights
   * decision is supplied. No current committee source is configured here.
   */
  committeeExcerptPermitted?: (sourceId: string) => boolean;
};

function encode(bytes: Uint8Array) {
  return btoa(String.fromCharCode(...bytes)).replace(/\+/gu, '-').replace(/\//gu, '_').replace(/=+$/u, '');
}

function decode(value: string) {
  return Uint8Array.from(atob(value.replace(/-/gu, '+').replace(/_/gu, '/')), char => char.charCodeAt(0));
}

async function deriveSigningKey(secret: string) {
  const base = await crypto.subtle.importKey('raw', encoder.encode(secret), 'HKDF', false, ['deriveKey']);
  return crypto.subtle.deriveKey({ name: 'HKDF', hash: 'SHA-256', salt: new Uint8Array(32), info: encoder.encode(domain) },
    base, { name: 'HMAC', hash: 'SHA-256' }, false, ['sign', 'verify']);
}

function revisionIdentity(source: PolicyEvidenceSource, nativeRevisionId: string | null | undefined,
  nativeDigestValue: string | null | undefined): { revisionId: string; revisionBasis:
    Extract<PolicyRevisionBasis, 'source-native-revision-id' | 'source-native-digest' | 'metadata-fingerprint-v1'> } {
  if (nativeRevisionId) return { revisionId: nativeRevisionId, revisionBasis: 'source-native-revision-id' };
  if (nativeDigestValue) return { revisionId: nativeDigestValue, revisionBasis: 'source-native-digest' };
  return { revisionId: '', revisionBasis: 'metadata-fingerprint-v1' };
}

function billIdentity({ session, key }: z.infer<typeof billMetadata>, language: BillEvidenceInput['language']) {
  const label = language === 'fr' ? 'Projet de loi' : 'Bill';
  return { sourceId: billEvidenceSourceId(session, key), officialUrl: billEvidenceOfficialUrl(session, key, language),
    citation: `${label} ${key.toUpperCase()} (${session})` };
}

function billFingerprint(metadata: z.infer<typeof billMetadata>, evidence: Pick<BillEvidenceInput, 'language' | 'title' | 'officialUrl'> & {
  sourceId: string; citation: string;
}) {
  const { sourceId, language, title, officialUrl, citation } = evidence;
  return metadataFingerprintV1('bill', { ...metadata, sourceId, language, title, officialUrl, citation });
}

async function validateSourcePolicy(evidence: VerifiedPolicySourceEvidence, options: EvidenceProofOptions) {
  if (evidence.source === 'bill') {
    const metadata = billMetadata.safeParse(JSON.parse(evidence.metadataJson));
    if (!metadata.success || canonicalJson(metadata.data) !== evidence.metadataJson) return false;
    const { sourceId, officialUrl, citation } = billIdentity(metadata.data, evidence.language);
    return evidence.sourceId === sourceId && evidence.officialUrl === officialUrl && evidence.sourceUrl === officialUrl
      && evidence.citation === citation && evidence.sourceDate === metadata.data.firstReadingDate
      && evidence.revisionId === await billFingerprint(metadata.data, evidence);
  }
  if (evidence.source === 'consultation') {
    let raw: unknown;
    try { raw = JSON.parse(evidence.metadataJson); } catch { return false; }
    const parsed = consultationMetadataSchema.safeParse(raw);
    if (!parsed.success || canonicalJson(parsed.data) !== evidence.metadataJson) return false;
    const metadata = parsed.data;
    const attribution = consultationAttribution(metadata.language);
    return metadata.attribution === attribution
      && evidence.sourceId === metadata.id && evidence.language === metadata.language
      && evidence.title === metadata.title && evidence.officialUrl === metadata.officialUrl
      && evidence.sourceUrl === metadata.officialUrl && evidence.sourceDate === metadata.startDate
      && evidence.citation === consultationCitation(metadata)
      && evidence.attribution === attribution
      && evidence.excerpt === null && evidence.anchors === null
      && evidence.revisionBasis === 'metadata-fingerprint-v1'
      && evidence.revisionId === await consultationFingerprint(metadata);
  }
  if (evidence.source === 'statute') {
    if (evidence.excerpt === null) return evidence.anchors === null;
    return Boolean(evidence.anchors?.some(item => item.kind === 'statute-section'
      && item.sourceId === evidence.sourceId && item.section === evidence.section
      && Number.isSafeInteger(item.start) && Number.isSafeInteger(item.end)
      && (item.end ?? 0) - (item.start ?? 0) === evidence.excerpt!.length));
  }
  if (evidence.source === 'committee') {
    const permitted = Boolean(options.committeeExcerptPermitted?.(evidence.sourceId));
    return evidence.excerpt === null ? evidence.anchors === null
      : permitted && evidence.excerpt.length <= 400 && Boolean(evidence.anchors?.some(item =>
        item.kind === 'committee-passage' && item.sourceId === evidence.sourceId && item.start >= 0
        && item.end <= evidence.excerpt!.length && item.start < item.end && item.end - item.start === evidence.excerpt!.length));
  }
  // Current Hansard policy is cite-only metadata for this save path: a short
  // excerpt cap is not permission to retain transcript text.
  return evidence.excerpt === null && evidence.anchors === null;
}

async function resolveInput(input: PolicySourceEvidenceInput, issuedAt: number,
  options: EvidenceProofOptions): Promise<VerifiedPolicySourceEvidence | null> {
  const parsedStatute = statuteInput.safeParse(input);
  if (parsedStatute.success) {
    const value = parsedStatute.data;
    const source = 'statute' as const;
    const identity = revisionIdentity(source, value.nativeRevisionId, value.nativeDigest);
    if (!identity.revisionId) identity.revisionId = await metadataFingerprintV1(source, {
      sourceId: value.sourceId, language: value.language, act: value.act, section: value.section,
      citation: value.citation, officialUrl: value.sourceUrl,
    });
    const anchors: PolicyEvidenceAnchor[] | null = value.excerpt === null ? null : [{ kind: 'statute-section',
      sourceId: value.sourceId, section: value.section, start: 0, end: value.excerpt.length }];
    return { source, sourceId: value.sourceId, act: value.act, section: value.section, language: value.language,
      citation: value.citation, sourceUrl: value.sourceUrl, officialUrl: value.sourceUrl, attribution: value.attribution,
      excerpt: value.excerpt, anchors, ...identity, observedAt: new Date(issuedAt).toISOString(), observationId: crypto.randomUUID() };
  }

  const parsedSource = sourceInput.safeParse(input);
  if (!parsedSource.success) return null;
  const value = parsedSource.data;
  if (value.source === 'bill') {
    const { language, title, session, key, legisInfoId, status, firstReadingDate } = value;
    const metadata = { session, key, legisInfoId, status, firstReadingDate };
    const identity = billIdentity(metadata, language);
    if (value.officialUrl !== identity.officialUrl) return null;
    return { source: 'bill', ...identity, language, title, kind: 'bill', sourceUrl: identity.officialUrl,
      sourceDate: firstReadingDate, chamber: null, speaker: null, attribution: BILLS_CANADA.attribution,
      excerpt: null, anchors: null, revisionBasis: 'metadata-fingerprint-v1',
      revisionId: await billFingerprint(metadata, { ...identity, language, title }),
      observedAt: new Date(issuedAt).toISOString(), observationId: crypto.randomUUID(), metadataJson: canonicalJson(metadata) };
  }
  if (value.source === 'consultation') {
    const licence = consultationLicenceMetadata(value.language);
    const metadata = consultationMetadataSchema.parse({
      id: value.id, ownerOrg: value.ownerOrg, registrationNumber: value.registrationNumber,
      language: value.language, title: value.title, issuer: value.issuer,
      statusCode: value.statusCode, status: value.status,
      startDate: value.startDate, endDate: value.endDate,
      officialUrl: value.officialUrl, sourceLinkKind: value.sourceLinkKind, sourceLinkGap: value.sourceLinkGap,
      observedAt: value.observedAt, revision: value.revision, firstObservedAt: value.firstObservedAt,
      ...licence,
    });
    return { source: 'consultation', sourceId: value.id, language: value.language, kind: 'consultation',
      title: value.title, citation: consultationCitation(metadata), sourceUrl: value.officialUrl,
      officialUrl: value.officialUrl, sourceDate: value.startDate, chamber: null, speaker: null,
      attribution: licence.attribution, excerpt: null, anchors: null,
      revisionId: await consultationFingerprint(metadata), revisionBasis: 'metadata-fingerprint-v1',
      observedAt: new Date(issuedAt).toISOString(), observationId: crypto.randomUUID(),
      metadataJson: canonicalJson(metadata) };
  }
  let sourceUrl = value.officialUrl;
  let excerpt = value.excerpt ?? null;
  let anchors: PolicyEvidenceAnchor[] | null = null;
  let attribution = 'Source: Parliament of Canada official committee record.';

  if (value.source === 'hansard') {
    if (excerpt !== null) return null;
    const identity = hansardSpeechIdentity(value.sourceId);
    const cited = hansardCitation(value.officialUrl, value.chamber);
    if (!identity || identity.language !== value.language || identity.chamber !== value.chamber || !cited ||
        value.sourceDate?.trim() === '') return null;
    sourceUrl = cited.href;
    attribution = hansardPolicy(identity.chamber).attribution;
  } else {
    if (!isOfficialCommitteeUrl(value.officialUrl)) return null;
    if (excerpt !== null) {
      const permitted = value.excerptPermission === 'explicitly-permitted' &&
        Boolean(options.committeeExcerptPermitted?.(value.sourceId));
      if (!permitted || !excerpt.trim() || !value.anchors?.length) return null;
      anchors = value.anchors.map(item => ({ ...item }));
      if (anchors.some(item => item.sourceId !== value.sourceId || (item.end ?? 0) > excerpt!.length ||
          (item.start ?? 0) >= (item.end ?? 0))) return null;
    }
  }

  const revision = revisionIdentity(value.source, value.nativeRevisionId, value.nativeDigest);
  if (!revision.revisionId) revision.revisionId = await metadataFingerprintV1(value.source, {
    sourceId: value.sourceId, language: value.language, kind: value.kind, title: value.title,
    citation: value.citation, officialUrl: sourceUrl, sourceDate: value.sourceDate ?? null,
    ...(value.source === 'hansard' ? { chamber: value.chamber, speaker: value.speaker } : {}),
  });
  const metadata = value.source === 'hansard'
    ? { sourceId: value.sourceId, kind: value.kind, title: value.title, speaker: value.speaker,
      chamber: value.chamber, sourceDate: value.sourceDate ?? null }
    : { sourceId: value.sourceId, kind: value.kind, title: value.title, sourceDate: value.sourceDate ?? null };
  const common = {
    sourceId: value.sourceId, language: value.language, kind: value.kind, title: value.title,
    citation: value.citation, sourceUrl, officialUrl: sourceUrl, sourceDate: value.sourceDate ?? null,
    attribution, excerpt, anchors, ...revision, observedAt: new Date(issuedAt).toISOString(),
    observationId: crypto.randomUUID(), metadataJson: canonicalJson(metadata),
  };
  const result: VerifiedPolicySourceEvidence = value.source === 'hansard'
    ? { source: 'hansard', ...common, chamber: value.chamber, speaker: value.speaker }
    : { source: 'committee', ...common, chamber: null, speaker: null };
  return result;
}

type EvidenceReceipt = EvidenceActor & { issuedAt: number; evidence: VerifiedPolicySourceEvidence };
const evidenceReceipt = z.strictObject({
  workspaceId: identity, fileId: identity, userId: identity,
  issuedAt: z.number().int().nonnegative().max(4_102_444_800_000), evidence: resolvedEvidence,
});

export function createEvidenceProofs({ evidenceSecret, evidenceClock = Date.now, ...options }: EvidenceProofOptions = {}) {
  const secret = evidenceSecret?.trim();
  let cachedKey: Promise<CryptoKey> | undefined;
  const key = () => secret && secret.length >= 32 ? cachedKey ??= deriveSigningKey(secret) : null;

  async function sign({ workspaceId, fileId, userId }: EvidenceActor, evidence: VerifiedPolicySourceEvidence, issuedAt: number) {
    try {
      const receipt: EvidenceReceipt = { workspaceId, fileId, userId, issuedAt, evidence };
      const parsed = evidenceReceipt.safeParse(receipt);
      const signingKey = await key();
      if (!parsed.success || !signingKey || !await validateSourcePolicy(parsed.data.evidence, options)) return null;
      const payload = encode(encoder.encode(JSON.stringify(parsed.data)));
      const signature = await crypto.subtle.sign('HMAC', signingKey, encoder.encode(payload));
      const proof = `${payload}.${encode(new Uint8Array(signature))}`;
      return proof.length <= maxEvidenceProofLength ? proof : null;
    } catch {
      return null;
    }
  }

  async function issue(actor: EvidenceActor, input: PolicySourceEvidenceInput): Promise<string | null> {
    try {
      const actorIdentity = { workspaceId: actor.workspaceId, fileId: actor.fileId, userId: actor.userId };
      if (![actorIdentity.workspaceId, actorIdentity.fileId, actorIdentity.userId].every(value => identity.safeParse(value).success)) return null;
      const issuedAt = evidenceClock();
      const evidence = await resolveInput(input, issuedAt, options);
      return evidence ? sign(actorIdentity, evidence, issuedAt) : null;
    } catch {
      return null;
    }
  }

  /** Re-sign an exact server-loaded revision without recomputing its identity. */
  async function issueResolved(actor: EvidenceActor, input: ResolvedPolicySourceEvidenceInput) {
    try {
      const issuedAt = evidenceClock();
      const evidence = resolvedEvidence.safeParse({ ...input,
        observedAt: new Date(issuedAt).toISOString(), observationId: crypto.randomUUID() });
      return evidence.success ? sign(actor, evidence.data, issuedAt) : null;
    } catch {
      return null;
    }
  }

  async function verify(actor: EvidenceActor, proof: string): Promise<VerifiedPolicySourceEvidence | null> {
    if (typeof proof !== 'string' || proof.length > maxEvidenceProofLength || !/^[\w-]+\.[\w-]{43}$/u.test(proof)) return null;
    try {
      const signingKey = await key();
      if (!signingKey) return null;
      const [payload, signature] = proof.split('.');
      const encodedSignature = decode(signature);
      if (encode(encodedSignature) !== signature ||
          !await crypto.subtle.verify('HMAC', signingKey, encodedSignature, encoder.encode(payload))) return null;
      const receipt = evidenceReceipt.safeParse(JSON.parse(new TextDecoder('utf-8', { fatal: true, ignoreBOM: false }).decode(decode(payload))));
      if (!receipt.success) return null;
      const { workspaceId, fileId, userId, issuedAt, evidence } = receipt.data;
      const age = evidenceClock() - issuedAt;
      if (workspaceId !== actor.workspaceId || fileId !== actor.fileId || userId !== actor.userId ||
          !Number.isFinite(age) || age < 0 || age > maxProofAgeMs || !await validateSourcePolicy(evidence, options)) return null;
      return evidence;
    } catch {
      return null;
    }
  }

  async function selectExcerpt(actor: EvidenceActor, proof: string, selection: { start: number; end: number } | null) {
    const evidence = await verify(actor, proof);
    if (!evidence || evidence.excerpt === null) return null;
    const selected = selection === null ? null : evidence.excerpt.slice(selection.start, selection.end);
    if (selection !== null && (!Number.isSafeInteger(selection.start) || !Number.isSafeInteger(selection.end) ||
        selection.start < 0 || selection.end <= selection.start || selection.end > evidence.excerpt.length || !selected?.trim())) return null;
    let anchors: PolicyEvidenceAnchor[] | null = null;
    if (selected !== null && evidence.anchors) {
      anchors = evidence.anchors.map(item => item.kind === 'statute-section'
        ? { ...item, start: selection!.start, end: selection!.end }
        : { ...item, start: item.start + selection!.start, end: item.start + selection!.end });
    }
    const updated = { ...evidence, excerpt: selected, anchors, observedAt: new Date(evidenceClock()).toISOString(), observationId: crypto.randomUUID() };
    return sign(actor, updated, evidenceClock());
  }

  return { issue, issueResolved, verify, selectExcerpt };
}
