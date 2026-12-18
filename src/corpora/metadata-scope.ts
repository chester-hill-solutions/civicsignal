import type { CorpusPolicy } from '@chester-hill-solutions/corpus';
import { CONSULTATION_DATASET_URL, isMetadataChangedField } from './consultations';
import { CONSULTATIONS_CANADA, FUNDING_CANADA } from './policies';

/**
 * D-08 metadata-only emission gate for the funding and consultations previews.
 *
 * Both scopes were signed by the product owner on 2026-12-18 as metadata-only
 * pre-alpha/public use. Funding metadata is non-commercial only under the
 * Canada.ca Terms and conditions (no OGL claim). Consultations catalogue
 * metadata is under the Open Government Licence - Canada with prose, outcome
 * reports, participation notices and submissions excluded.
 *
 * The gate fails closed: a missing policy, missing rights block, missing
 * observation date, or any excluded field key stops the response instead of
 * letting an excerpt leak.
 */

export class MetadataScopeViolation extends Error {
  readonly code = 'METADATA_SCOPE_VIOLATION';
  readonly source: string;
  readonly field: string;

  constructor(source: string, field: string) {
    super(`Metadata-only scope for ${source} forbids emitting "${field}".`);
    this.name = 'MetadataScopeViolation';
    this.source = source;
    this.field = field;
  }
}

const deniedKeys = new Set([
  'sections', 'sections_json', 'sectionsJson',
  'snippet', 'snippets', 'match',
  'description', 'descriptions',
  'rationale', 'audience', 'target_participants_and_audience', 'targetParticipantsAndAudience',
  'outcome', 'outcomes', 'reportUrl', 'report_url', 'reportAvailableOnline',
  'report_link_en', 'report_link_fr', 'reportLink', 'reportLinkEn', 'reportLinkFr', 'reportUrlEn', 'reportUrlFr',
  'participationNotices', 'notices', 'notice', 'quote', 'quotes',
  'submissions', 'submission', 'submittedComments', 'comments',
  'excerpt', 'excerpts', 'body', 'terms', 'programTerms', 'programmeTerms', 'fullText', 'full_text',
  'awards', 'recipients',
  'profile', 'unwrapped', 'published',
]);

function isRecord(value: unknown): value is Record<string, unknown> {
  return typeof value === 'object' && value !== null && !Array.isArray(value);
}

function policyForMetadataScope(id: string): CorpusPolicy {
  const policy = [FUNDING_CANADA, CONSULTATIONS_CANADA].find(candidate => candidate.id === id);
  if (!policy) throw new MetadataScopeViolation(id, 'policy');
  return policy;
}

export function assertMetadataOnlyPolicy(policy: CorpusPolicy): void {
  if (policy.redistribution !== 'metadata-only' || policy.allowFullText || policy.excerptMaxChars !== 0
    || !policy.requireSourceLink) {
    throw new MetadataScopeViolation(policy.id, 'redistribution');
  }
  if (!policy.attribution.trim() || !policy.licence.trim() || !/^https:\/\//.test(policy.licenceUrl)) {
    throw new MetadataScopeViolation(policy.id, 'rights');
  }
  if (!policy.conditions.some(condition => condition.includes('2026-12-18'))) {
    throw new MetadataScopeViolation(policy.id, 'signedDecision');
  }
}

export function fundingRights() {
  const policy = policyForMetadataScope(FUNDING_CANADA.id);
  assertMetadataOnlyPolicy(policy);
  return {
    attribution: policy.attribution,
    licence: policy.licence,
    licenceUrl: policy.licenceUrl,
    conditions: [...policy.conditions],
    metadataOnly: true as const,
    nonCommercialOnly: true as const,
    commercialUse: 'not-approved' as const,
  };
}

export function consultationRights() {
  const policy = policyForMetadataScope(CONSULTATIONS_CANADA.id);
  assertMetadataOnlyPolicy(policy);
  return {
    attribution: policy.attribution,
    licence: policy.licence,
    licenceUrl: policy.licenceUrl,
    datasetUrl: CONSULTATION_DATASET_URL,
    conditions: [...policy.conditions],
    metadataOnly: true as const,
  };
}

function visit(value: unknown, source: string, path: string): void {
  if (Array.isArray(value)) {
    value.forEach((entry, index) => visit(entry, source, `${path}[${index}]`));
    return;
  }
  if (!isRecord(value)) return;
  for (const [key, child] of Object.entries(value)) {
    if (deniedKeys.has(key)) throw new MetadataScopeViolation(source, path ? `${path}.${key}` : key);
    if (key === 'changedFields' && Array.isArray(child)) {
      for (const field of child) {
        if (typeof field !== 'string' || !isMetadataChangedField(field)) {
          throw new MetadataScopeViolation(source, `${path}.${key}`);
        }
      }
      continue;
    }
    visit(child, source, path ? `${path}.${key}` : key);
  }
}

export function assertNoExcludedFields(value: unknown, source: string): void {
  let emitted: unknown;
  try {
    emitted = JSON.parse(JSON.stringify(value));
  } catch {
    throw new MetadataScopeViolation(source, 'serialization');
  }
  visit(emitted, source, '');
}

/** Fail-closed gate for every funding/consultations metadata response. */
export function assertMetadataOnlyResponse(policyId: string, value: unknown): void {
  const policy = policyForMetadataScope(policyId);
  assertMetadataOnlyPolicy(policy);
  if (!isRecord(value)) throw new MetadataScopeViolation(policyId, 'response');
  if (typeof value.observedAt !== 'string' || !value.observedAt) {
    throw new MetadataScopeViolation(policyId, 'observedAt');
  }
  if (!isRecord(value.rights)) throw new MetadataScopeViolation(policyId, 'rights');
  for (const field of ['attribution', 'licence', 'licenceUrl'] as const) {
    const fieldValue = value.rights[field];
    if (typeof fieldValue !== 'string' || !fieldValue.trim()) {
      throw new MetadataScopeViolation(policyId, `rights.${field}`);
    }
  }
  if (!/^https:\/\//.test(String(value.rights.licenceUrl))) {
    throw new MetadataScopeViolation(policyId, 'rights.licenceUrl');
  }
  assertNoExcludedFields(value, policyId);
}
