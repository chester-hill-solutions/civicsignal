import { z } from 'zod';

export const FundingSource = z.enum(['nserc', 'esdc']);
export const FundingLanguage = z.enum(['en', 'fr']);
export const FundingStatus = z.enum(['open', 'closed', 'upcoming', 'ongoing', 'invitation-only', 'unknown']);
export const FundingAvailability = z.enum(['published', 'metadata-only']);
export const FundingSectionField = z.enum(['overview', 'eligibility', 'partners', 'amount', 'deadline', 'status', 'other']);
const httpsUrl = z.url({ protocol: /^https$/ });

export const FundingSection = z.strictObject({
  field: FundingSectionField,
  heading: z.string().min(1),
  text: z.string().min(1).describe('Publisher text. Retain cited terms even when the publisher does not publish their exact definitions.'),
  url: httpsUrl.describe('Citation for this section.'),
});

export const FundingEdition = z.strictObject({
  id: z.string().regex(/^(nserc|esdc)-[a-z0-9]+(?:-[a-z0-9]+)*$/),
  revision: z.string().min(1).optional(),
  language: FundingLanguage,
  title: z.string().trim().min(1),
  url: httpsUrl,
  status: FundingStatus,
  statusText: z.string().nullable(),
  sections: FundingSection.array(),
  availability: FundingAvailability,
});

export const FundingGap = z.strictObject({ language: FundingLanguage, id: z.string().nullable(), url: httpsUrl, reason: z.string().min(1) });
export const FundingInventory = z.strictObject({
  source: FundingSource,
  observedAt: z.iso.datetime({ offset: true }),
  indexes: z.strictObject({ en: httpsUrl, fr: httpsUrl }),
  sources: z.strictObject({ url: httpsUrl, resolvedUrl: httpsUrl, sha256: z.string().regex(/^[a-f0-9]{64}$/),
    bytes: z.number().int().nonnegative(), etag: z.string().nullable(), lastModified: z.string().nullable() }).array().optional(),
  records: FundingEdition.omit({ revision: true }).array(),
  gaps: FundingGap.array(),
}).superRefine((inventory, ctx) => {
  for (const [index, record] of inventory.records.entries()) {
    if (!record.id.startsWith(inventory.source + '-')) ctx.addIssue({ code: 'custom', path: ['records', index, 'id'], message: 'Record id must use its inventory source prefix.' });
  }
});

export const FundingRights = z.strictObject({
  attribution: z.string().trim().min(1),
  licence: z.string().trim().min(1),
  licenceUrl: httpsUrl,
  conditions: z.array(z.string().trim().min(1)).min(1),
  metadataOnly: z.literal(true),
  nonCommercialOnly: z.literal(true),
  commercialUse: z.literal('not-approved'),
});

export const FundingCatalogueCoverage = z.strictObject({
  source: FundingSource,
  observedAt: z.iso.datetime({ offset: true }),
  revision: z.string().min(1),
  rights: FundingRights,
  indexes: z.strictObject({ en: httpsUrl, fr: httpsUrl }),
  gaps: FundingGap.array(),
  records: z.number().int().nonnegative(),
  recordsPerLanguage: z.strictObject({
    en: z.strictObject({ total: z.number().int().nonnegative(), searchable: z.number().int().nonnegative(), metadataOnly: z.number().int().nonnegative() }),
    fr: z.strictObject({ total: z.number().int().nonnegative(), searchable: z.number().int().nonnegative(), metadataOnly: z.number().int().nonnegative() }),
  }),
});

/** Public D-08 metadata-only edition: no sections, programme terms, snippets or excerpts. */
export const FundingMetadataEdition = z.strictObject({
  id: FundingEdition.shape.id,
  revision: z.string().min(1).optional(),
  language: FundingLanguage,
  title: FundingEdition.shape.title,
  url: httpsUrl,
  status: FundingStatus,
  statusText: z.string().nullable(),
  availability: FundingAvailability,
});
export const FundingSearchHit = z.strictObject({
  id: FundingMetadataEdition.shape.id,
  revision: z.string().min(1),
  language: FundingLanguage,
  title: FundingMetadataEdition.shape.title,
  url: httpsUrl,
  status: FundingStatus,
  statusText: z.string().nullable(),
  availability: FundingAvailability,
});
export const FundingSearchResponse = z.strictObject({
  source: FundingSource,
  observedAt: z.iso.datetime({ offset: true }),
  revision: z.string().min(1),
  rights: FundingRights,
  items: FundingSearchHit.array(),
  nextOffset: z.number().int().nonnegative().nullable(),
});
export const FundingLookupResponse = z.strictObject({
  source: FundingSource,
  observedAt: z.iso.datetime({ offset: true }),
  revision: z.string().min(1),
  rights: FundingRights,
  item: FundingMetadataEdition.nullable(),
});
export const FundingVersion = z.strictObject({
  observedAt: z.iso.datetime({ offset: true }),
  revision: z.string().min(1),
  event: z.enum(['added', 'changed', 'removed']),
  edition: FundingMetadataEdition,
});
export const FundingVersionsResponse = z.strictObject({
  source: FundingSource,
  id: FundingMetadataEdition.shape.id,
  language: FundingLanguage,
  observedAt: z.iso.datetime({ offset: true }),
  revision: z.string().min(1),
  rights: FundingRights,
  items: FundingVersion.array(),
  nextOffset: z.number().int().nonnegative().nullable(),
});

export type FundingEdition = z.infer<typeof FundingEdition>;
export type FundingMetadataEdition = z.infer<typeof FundingMetadataEdition>;
export type FundingRights = z.infer<typeof FundingRights>;
export type FundingSource = z.infer<typeof FundingSource>;
export type FundingInventory = z.infer<typeof FundingInventory>;
