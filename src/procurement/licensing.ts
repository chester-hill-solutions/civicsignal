import { z } from 'zod';
import type { CorpusPolicy } from '@chester-hill-solutions/corpus';

/**
 * Procurement source policies and the public-emission gate.
 *
 * The licence register is the written fact. This module is the enforcement point
 * for the procurement route: a public response cannot emit a source that is not
 * in the signed D-08 scope, cannot omit attribution, and cannot omit the retrieval
 * date. FIN-16 stays on the private-validation path.
 */

export const procurementSourceIds = ['fin-13', 'fin-14', 'fin-15', 'fin-16'] as const;
export type ProcurementSourceId = typeof procurementSourceIds[number];

export type ProcurementPolicy = CorpusPolicy & {
  sourceId: ProcurementSourceId;
  signedAt: string | null;
  publicEmission: 'allowed' | 'private-only';
  requireRetrievalDate: boolean;
};

const attribution = 'Source: CanadaBuys, Public Services and Procurement Canada. Open Government Licence – Canada.';

export const PROCUREMENT_POLICIES: ProcurementPolicy[] = [
  {
    id: 'fin-13', sourceId: 'fin-13',
    title: 'CanadaBuys tender notices and amendments',
    publisher: 'Public Services and Procurement Canada (CanadaBuys)',
    licence: 'Open Government Licence – Canada',
    licenceUrl: 'https://open.canada.ca/en/open-government-licence-canada',
    redistribution: 'open', attribution,
    conditions: ['Retrieval date and source URL accompany every row.', 'This is not the official version of the record.'],
    excerptMaxChars: 0, allowFullText: true, requireSourceLink: true,
    signedAt: '2026-12-04', publicEmission: 'allowed', requireRetrievalDate: true,
  },
  {
    id: 'fin-14', sourceId: 'fin-14',
    title: 'Notices of planned procurement and ACANs',
    publisher: 'Public Services and Procurement Canada (CanadaBuys)',
    licence: 'Open Government Licence – Canada',
    licenceUrl: 'https://open.canada.ca/en/open-government-licence-canada',
    redistribution: 'open', attribution,
    conditions: ['Retrieval date and source URL accompany every row.', 'This is not the official version of the record.'],
    excerptMaxChars: 0, allowFullText: true, requireSourceLink: true,
    signedAt: '2026-12-04', publicEmission: 'allowed', requireRetrievalDate: true,
  },
  {
    id: 'fin-15', sourceId: 'fin-15',
    title: 'CanadaBuys award notices and contract history',
    publisher: 'Public Services and Procurement Canada (CanadaBuys)',
    licence: 'Open Government Licence – Canada',
    licenceUrl: 'https://open.canada.ca/en/open-government-licence-canada',
    redistribution: 'open', attribution,
    conditions: ['Retrieval date and source URL accompany every row.', 'No totals across award notices, contract history and proactive disclosure.', 'This is not the official version of the record.'],
    excerptMaxChars: 0, allowFullText: true, requireSourceLink: true,
    signedAt: '2026-12-04', publicEmission: 'allowed', requireRetrievalDate: true,
  },
  {
    id: 'fin-16', sourceId: 'fin-16',
    title: 'Proactive contract disclosures',
    publisher: 'Public Services and Procurement Canada (CanadaBuys)',
    licence: 'Open Government Licence – Canada',
    licenceUrl: 'https://open.canada.ca/en/open-government-licence-canada',
    redistribution: 'open', attribution,
    conditions: ['Private validation only in M1.', 'Contains personal information; no public emission until a new D-08 and PII review.'],
    excerptMaxChars: 0, allowFullText: false, requireSourceLink: true,
    signedAt: null, publicEmission: 'private-only', requireRetrievalDate: true,
  },
];

export const PROCUREMENT_POLICY_BY_ID = new Map(PROCUREMENT_POLICIES.map(policy => [policy.sourceId, policy]));

export class ProcurementLicenceViolation extends Error {
  constructor(readonly sourceId: string, readonly code:
    'SOURCE_NOT_PUBLIC' | 'MISSING_ATTRIBUTION' | 'MISSING_RETRIEVAL_DATE' | 'MISSING_SOURCE_LINK') {
    super(`Public procurement emission blocked for ${sourceId}: ${code}`);
    this.name = 'ProcurementLicenceViolation';
  }
}

export function procurementPolicyFor(sourceId: ProcurementSourceId): ProcurementPolicy {
  const policy = PROCUREMENT_POLICY_BY_ID.get(sourceId);
  if (!policy) throw new ProcurementLicenceViolation(sourceId, 'SOURCE_NOT_PUBLIC');
  return policy;
}

export function assertPublicProcurementPolicy(policy: ProcurementPolicy): void {
  if (policy.publicEmission !== 'allowed') throw new ProcurementLicenceViolation(policy.sourceId, 'SOURCE_NOT_PUBLIC');
  if (policy.attribution.trim().length < 10) throw new ProcurementLicenceViolation(policy.sourceId, 'MISSING_ATTRIBUTION');
  if (!policy.requireRetrievalDate) throw new ProcurementLicenceViolation(policy.sourceId, 'MISSING_RETRIEVAL_DATE');
  if (!policy.requireSourceLink) throw new ProcurementLicenceViolation(policy.sourceId, 'MISSING_SOURCE_LINK');
}

export type PublicProcurementItemInput = {
  sourceId: ProcurementSourceId;
  recordId: string;
  title: string;
  citationUrl: string;
  retrievalDate: string;
  attribution?: string;
};

export const publicProcurementItemSchema = z.strictObject({
  sourceId: z.enum(procurementSourceIds),
  recordId: z.string().trim().min(1),
  title: z.string().trim().min(1),
  citationUrl: z.url({ protocol: /^https$/ }),
  retrievalDate: z.iso.date(),
  attribution: z.string().trim().min(10),
  licence: z.string().trim().min(1),
  public: z.literal(true),
});
export type PublicProcurementItem = z.infer<typeof publicProcurementItemSchema>;

export function emitPublicProcurementItems(inputs: PublicProcurementItemInput[]): PublicProcurementItem[] {
  return inputs.map(emitPublicProcurementItem);
}

export const privateProcurementItemSchema = publicProcurementItemSchema.extend({
  public: z.literal(false),
});
export type PrivateProcurementItem = z.infer<typeof privateProcurementItemSchema>;

function retrievalDate(value: string, sourceId: string): string {
  if (!/^\d{4}-\d{2}-\d{2}$/.test(value)) throw new ProcurementLicenceViolation(sourceId, 'MISSING_RETRIEVAL_DATE');
  return value;
}

export function emitPublicProcurementItem(input: PublicProcurementItemInput): PublicProcurementItem {
  const policy = procurementPolicyFor(input.sourceId);
  assertPublicProcurementPolicy(policy);
  const attributionValue = (input.attribution ?? policy.attribution).trim();
  if (attributionValue.length < 10) throw new ProcurementLicenceViolation(input.sourceId, 'MISSING_ATTRIBUTION');
  return publicProcurementItemSchema.parse({
    sourceId: input.sourceId,
    recordId: input.recordId,
    title: input.title,
    citationUrl: input.citationUrl,
    retrievalDate: retrievalDate(input.retrievalDate, input.sourceId),
    attribution: attributionValue,
    licence: policy.licence,
    public: true,
  });
}

/**
 * Private validation keeps FIN-16 available. It is deliberately a different
 * function and a different output shape: `public: false`, never returned from the
 * public route.
 */
export function emitPrivateValidationItem(input: PublicProcurementItemInput): PrivateProcurementItem {
  const policy = procurementPolicyFor(input.sourceId);
  const attributionValue = (input.attribution ?? policy.attribution).trim();
  if (attributionValue.length < 10) throw new ProcurementLicenceViolation(input.sourceId, 'MISSING_ATTRIBUTION');
  if (!policy.requireSourceLink) throw new ProcurementLicenceViolation(input.sourceId, 'MISSING_SOURCE_LINK');
  return privateProcurementItemSchema.parse({
    sourceId: input.sourceId,
    recordId: input.recordId,
    title: input.title,
    citationUrl: input.citationUrl,
    retrievalDate: retrievalDate(input.retrievalDate, input.sourceId),
    attribution: attributionValue,
    licence: policy.licence,
    public: false,
  });
}