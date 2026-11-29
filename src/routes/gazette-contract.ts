import { z } from 'zod';
import { GazetteMetadataSchema } from '../corpora/gazette';
import { GazetteExtraRecordSchema } from '../corpora/gazette-extra';
import { GazetteCorrectionSchema } from '../corpora/gazette-correction';
import { GazetteSupplementIssueSchema, GazetteSupplementRecordSchema } from '../corpora/gazette-supplement';
import { GazettePartThreeCitationIdentity, GazettePartThreeCitationQuery, GazettePartThreeEdition, GazettePartThreeIssue } from '../corpora/gazette-part-three';

export const GAZETTE_PATHS = { search: '/api/gazette', partThree: '/api/gazette/part-iii', corrections: '/api/gazette/corrections' } as const;
export const GAZETTE_OPENAPI_PATH = '/api/gazette/openapi.json';

const date = z.iso.date();
const issue = z.strictObject({
  issueDate: date,
  volume: z.number().int().positive(),
  issueNumber: z.number().int().positive(),
  recordCount: z.number().int().nonnegative(),
});

export const GazetteSearchSchema = z.strictObject({
  topic: z.string().trim().min(1).max(300).describe('Words or phrase matched against Gazette metadata.'),
  part: z.enum(['I', 'II']).optional().describe('Gazette part; omit to search both parts.'),
  language: z.enum(['en', 'fr']).describe('Language of the published edition.'),
  editionType: z.enum(['regular', 'extra', 'supplement']).optional().describe('Edition class. Omit to search regular editions.'),
  since: date.optional().describe('First publication date to include.'),
  until: date.optional().describe('Last publication date to include.'),
  limit: z.number().int().min(1).max(100).default(20).describe('Maximum number of records.'),
}).refine(({ since, until }) => !since || !until || since <= until, {
  path: ['until'], message: 'until must be on or after since.',
});

export const GazetteRecordSchema = GazetteMetadataSchema.extend({
  source: z.string().min(1),
  redistribution: z.literal('metadata-only'),
  attribution: z.string().min(1),
});

const partThreeLanguage = z.enum(['en', 'fr']);
export const GazettePartThreeRequestSchema = GazettePartThreeCitationQuery.extend({ language: partThreeLanguage });
export const GazettePartThreeResponseSchema = z.strictObject({
  item: GazetteRecordSchema.pick({ source: true, redistribution: true, attribution: true }).extend({
    part: GazettePartThreeIssue.shape.part,
    ...GazettePartThreeCitationIdentity.shape,
    language: partThreeLanguage,
    title: GazettePartThreeEdition.shape.title,
    citation: GazettePartThreeEdition.shape.citation,
    citationUrl: GazettePartThreeEdition.shape.justiceUrl,
  }),
  coverage: z.strictObject({
    scope: z.literal('latest-verified-issue'),
    volume: GazettePartThreeIssue.shape.volume,
    number: GazettePartThreeIssue.shape.number,
    nominalVolumeYear: GazettePartThreeIssue.shape.nominalVolumeYear,
    publicationDate: GazettePartThreeIssue.shape.publicationDate,
    gazetteIndexUrl: GazettePartThreeIssue.shape.indexUrls.shape.en,
    gazettePdfUrl: GazettePartThreeIssue.shape.pdfUrl,
  }),
});

export const GazetteCoverageSchema = z.strictObject({
  part: z.enum(['I', 'II']),
  language: z.enum(['en', 'fr']),
  available: z.boolean(),
  issues: z.array(issue),
});

export const GazetteExtraRecordResponseSchema = GazetteExtraRecordSchema.extend({
  source: z.string().min(1), redistribution: z.literal('metadata-only'), attribution: z.string().min(1),
});
export const GazetteExtraCoverageSchema = z.strictObject({
  editionType: z.literal('extra'), part: z.enum(['I', 'II']), language: z.enum(['en', 'fr']), available: z.boolean(),
  issues: z.array(z.strictObject({ issueDate: date, volume: z.number().int().positive(), extraNumber: z.number().int().positive(),
    recordCount: z.number().int().nonnegative() })),
});
export const GazetteExtraSearchResponseSchema = z.strictObject({
  items: z.array(GazetteExtraRecordResponseSchema).max(100), count: z.number().int().min(0).max(100),
  coverage: z.array(GazetteExtraCoverageSchema).min(1).max(2),
});
export const GazetteExtraLookupResponseSchema = z.strictObject({
  item: GazetteExtraRecordResponseSchema, coverage: GazetteExtraCoverageSchema,
});
export const GazetteSearchResponseSchema = z.strictObject({
  items: z.array(GazetteRecordSchema).max(100),
  count: z.number().int().min(0).max(100),
  coverage: z.array(GazetteCoverageSchema).min(1).max(2),
});

export const GazetteLookupResponseSchema = z.strictObject({
  item: GazetteRecordSchema,
  coverage: GazetteCoverageSchema,
});
export const GazetteSupplementRecordResponseSchema = GazetteSupplementRecordSchema.extend({
  source: z.string().min(1), redistribution: z.literal('metadata-only'), attribution: z.string().min(1),
});
export const GazetteSupplementCoverageSchema = z.strictObject({
  part: z.literal('II'), editionType: z.literal('supplement'), language: z.enum(['en', 'fr']), available: z.literal(true),
  issues: z.array(GazetteSupplementIssueSchema.omit({ language: true, part: true }).extend({ recordCount: z.number().int().positive() })).min(1),
});
export const GazetteSupplementSearchResponseSchema = z.strictObject({
  items: z.array(GazetteSupplementRecordResponseSchema).max(100), count: z.number().int().min(0).max(100),
  coverage: z.tuple([GazetteSupplementCoverageSchema]),
});
export const GazetteSupplementLookupResponseSchema = z.strictObject({
  item: GazetteSupplementRecordResponseSchema, coverage: GazetteSupplementCoverageSchema,
});
export const GazetteAnySearchResponseSchema = z.union([GazetteSearchResponseSchema, GazetteExtraSearchResponseSchema, GazetteSupplementSearchResponseSchema]);
export const GazetteAnyLookupResponseSchema = z.union([GazetteLookupResponseSchema, GazetteExtraLookupResponseSchema, GazetteSupplementLookupResponseSchema]);
export const GazetteCorrectionRequestSchema = z.strictObject({
  registrationNumber: z.string().trim().max(24).regex(/^(?:SOR|DORS)\/\d{4}-[1-9]\d*$/iu)
    .describe('The published SOR or DORS registration number.'),
});
export const GazetteCorrectionResponseSchema = z.strictObject({
  registrationNumber: GazetteCorrectionSchema.shape.registrationNumber,
  items: z.array(GazetteCorrectionSchema).min(1), scope: z.literal('verified-corrections'),
  source: z.string().min(1), redistribution: z.literal('metadata-only'), attribution: z.string().min(1),
});

export const GAZETTE_ERROR_CODES = {
  400: ['INVALID_ARGUMENT'],
  401: ['KEY_REQUIRED', 'KEY_INVALID'],
  403: ['WRONG_KEY_KIND', 'CAPABILITY_REQUIRED', 'WORKSPACE_DISABLED'],
  404: ['NOT_FOUND'],
  405: ['METHOD_NOT_ALLOWED'],
  429: ['FUSE_EXCEEDED'],
  501: ['UNSUPPORTED_COVERAGE'],
  502: ['UPSTREAM_UNAVAILABLE'],
  503: ['AUTH_UNAVAILABLE', 'RETRIEVAL_UNAVAILABLE', 'USAGE_UNAVAILABLE'],
} as const;

export const GazetteErrorSchema = z.strictObject({
  code: z.enum(Object.values(GAZETTE_ERROR_CODES).flat()),
  error: z.string(),
  correlationId: z.string(),
  timestamp: z.number().int().optional(),
  retrieval: z.array(z.unknown()).max(0).optional(),
  count: z.number().int().optional(),
  limit: z.number().int().optional(),
  month: z.string().optional(),
  operationId: z.string().optional(),
  uncertain: z.boolean().optional(),
});

export type GazetteSearchRequest = z.output<typeof GazetteSearchSchema>;
export type GazetteRecordResponse = z.output<typeof GazetteRecordSchema>;
export type GazetteCoverage = z.output<typeof GazetteCoverageSchema>;
export type GazetteExtraCoverage = z.output<typeof GazetteExtraCoverageSchema>;
export type GazetteSearchResponse = z.output<typeof GazetteSearchResponseSchema>;
export type GazetteLookupResponse = z.output<typeof GazetteLookupResponseSchema>;
