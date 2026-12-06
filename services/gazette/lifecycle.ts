import { z } from 'zod';
import { gazettePrefix } from './collections.generated';

const hash = z.string().regex(/^[a-f0-9]{64}$/u);
const isoDate = z.iso.date();
const officialUrl = z.url({ protocol: /^https$/u });
const localized = <T extends z.ZodType>(value: T) => z.object({ en: value, fr: value });
const scope = gazettePrefix;

const counts = z.object({
  officialFinals: z.number().int().nonnegative(), impactStatements: z.number().int().nonnegative(),
  commencementClauses: z.number().int().nonnegative(), verifiedProposals: z.number().int().nonnegative(),
});

const statutory = z.object({
  declared: localized(z.array(z.string().regex(/^(?:SI|TR)\/[0-9]{4}-[1-9][0-9]*$/u))),
  complete: z.boolean(), verified: z.literal(false),
  source: z.literal('annual-index declaration; article verification stays in the yearly statutory archive'),
});

const issue = z.object({
  issueDate: isoDate, volume: z.number().int().positive(), issueNumber: z.number().int().positive(),
  manifestSha256: hash, byLanguage: localized(counts), statutoryInstruments: statutory,
});

const proposal = z.object({
  issueDate: isoDate, titles: localized(z.string().min(1).max(4000)),
  citationUrl: localized(officialUrl), basis: z.string().min(1).max(120),
});

export const lifecycleRecord = z.object({
  id: z.string().regex(/^SOR\/[0-9]{4}-[1-9][0-9]*$/u), issueDate: isoDate, registeredAt: isoDate,
  titles: localized(z.string().min(1).max(4000)), citationUrl: localized(officialUrl),
  impactAnalysis: localized(z.boolean()), commencementClauses: localized(z.number().int().nonnegative()),
  proposalStatus: z.enum(['no-supported-prepublication-reference', 'unresolved-part-one-reference',
    'exemption-discussed', 'verified-bilingual-proposal']),
  proposal: proposal.nullable(),
}).refine(({ proposalStatus, proposal: link }) =>
  (proposalStatus === 'verified-bilingual-proposal') === (link !== null),
  'A verified lifecycle proposal must carry its bilingual Part I link.');

export const lifecycleDocument = z.object({
  schemaVersion: z.literal(1),
  collection: z.literal('gazette-regulatory-lifecycle-incremental'),
  scope: z.string().min(1).max(400), generatedAt: z.iso.datetime({ offset: true }),
  window: z.object({ since: isoDate, through: isoDate, newIssues: z.array(isoDate),
    remainingInWindow: z.number().int().nonnegative(), maxIssues: z.number().int().positive().max(20) }),
  checkpoint: z.object({ lastVerifiedIssue: isoDate, lastVerifiedManifestSha256: hash,
    issuesVerified: z.number().int().positive(), verifiedProposals: z.number().int().nonnegative() }),
  coverage: z.object({
    complete: z.boolean(), issues: z.number().int().positive(), firstIssue: isoDate, lastIssue: isoDate,
    byLanguage: localized(counts),
    statutoryInstruments: z.object({ declared: z.number().int().nonnegative(), verified: z.literal(false), complete: z.boolean() }),
  }),
  issues: z.array(issue).min(1),
  records: z.array(lifecycleRecord),
}).refine(({ issues, records }) => records.length === issues.reduce((total, row) => total + row.byLanguage.en.officialFinals, 0),
  'The lifecycle records do not match the official issue counts.');

export const lifecycleOutcome = z.discriminatedUnion('complete', [
  z.object({
    complete: z.literal(true), status: z.enum(['verified', 'unchanged']),
    report: z.object({ key: z.string(), sha256: hash, bytes: z.number().int().positive() }).refine(
      ({ key, sha256 }) => key === `${scope}/reports/${sha256}.json`, 'Unexpected lifecycle report key.'),
    window: z.object({ since: isoDate, through: isoDate, newIssues: z.array(isoDate),
      remainingInWindow: z.number().int().nonnegative(), maxIssues: z.number().int().positive().max(20) }),
    checkpoint: z.object({ lastVerifiedIssue: isoDate, lastVerifiedManifestSha256: hash,
      issuesVerified: z.number().int().positive(), verifiedProposals: z.number().int().nonnegative() }),
    coverage: z.object({ complete: z.boolean(), issues: z.number().int().positive(), firstIssue: isoDate, lastIssue: isoDate,
      byLanguage: localized(counts), statutoryInstruments: z.object({ declared: z.number().int().nonnegative(),
        verified: z.literal(false), complete: z.boolean() }) }),
  }),
  z.object({ complete: z.literal(false), status: z.literal('degraded'),
    reason: z.string().min(1).max(2200), lastVerified: z.record(z.string(), z.unknown()).nullable() }),
]);
