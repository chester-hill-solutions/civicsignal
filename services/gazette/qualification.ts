import { z } from 'zod';
import { GazetteIssueSchema } from '../../src/corpora/gazette';
import { textSha256 } from '../../src/corpora/text-store';
import { canonicalJson } from '../../src/web/policy-source-evidence';
import { refSchema } from '../federal-register/inventory';
import { occurrence } from '../weekly-archive/refresh';
import { gazettePrefix } from './collections.generated';

/** The only qualification lane this producer/binding seam may bind. */
export const GAZETTE_NATIVE_OCCURRENCE_SCOPE = Object.freeze({
  type: 'qualification',
  sourceId: 'gazette-part-ii',
  jobId: 'gazette.refresh',
  partition: 'regular',
  language: 'en',
} as const);

export const GAZETTE_OCCURRENCE_CRON = '0 15 * * SAT' as const;

const MAX_RECORDS = 512;
const label = z.string().regex(/^[a-z0-9][a-z0-9._-]{0,127}$/u);
const recordId = z.string().min(1).max(128);
const sha256 = z.string().regex(/^[a-f0-9]{64}$/u);

const scopeSchema = z.strictObject({
  type: z.literal('qualification'),
  sourceId: label,
  jobId: label,
  partition: label,
  language: z.enum(['en', 'fr']),
});

const windowSchema = GazetteIssueSchema.pick({ volume: true, issueNumber: true, issueDate: true });
const basisSchema = z.enum(['synthetic-fixture', 'detached-local-replay', 'native-occurrence']);
export type GazetteQualificationBasis = z.infer<typeof basisSchema>;

function boundedRecords<Item extends z.ZodType>(item: Item) {
  return z.custom<unknown[]>(value => Array.isArray(value) && value.length <= MAX_RECORDS).pipe(z.array(item));
}

export const gazetteIndependentManifestSchema = z.strictObject({
  version: z.literal(1),
  scope: scopeSchema,
  window: windowSchema,
  basis: basisSchema,
  kind: z.literal('independent-manifest'),
  artifactId: label,
  events: boundedRecords(z.strictObject({
    id: recordId,
    date: GazetteIssueSchema.shape.issueDate,
    eventType: z.literal('instrument'),
  })).refine(events => events.length > 0),
});

export const gazetteObservedEditionRowSchema = z.strictObject({
  part: z.literal('II'),
  language: z.literal('en'),
  issueDate: GazetteIssueSchema.shape.issueDate,
  volume: GazetteIssueSchema.shape.volume,
  issueNumber: GazetteIssueSchema.shape.issueNumber,
  recordCount: z.number().int().nonnegative(),
  contentSha256: sha256,
  parserVersion: z.string().min(1).max(64),
  importedAt: z.string().min(1).max(64),
});

export const gazetteObservedIdExportSchema = z.strictObject({
  version: z.literal(1),
  scope: scopeSchema,
  window: windowSchema,
  basis: basisSchema,
  kind: z.literal('observed-id-export'),
  artifactId: label,
  runId: label,
  edition: gazetteObservedEditionRowSchema,
  recordIds: boundedRecords(recordId),
});

/** The exact-lane observation the Gazette container pins in an occurrence report. */
export const gazetteIssueObservationSchema = z.strictObject({
  schemaVersion: z.literal(1),
  kind: z.literal('native-issue-observation'),
  complete: z.literal(true),
  scope: scopeSchema,
  window: windowSchema,
  basis: basisSchema,
  runId: label,
  observedExport: refSchema,
  edition: gazetteObservedEditionRowSchema,
});

export const gazetteIssueObservationUnavailableSchema = z.strictObject({
  schemaVersion: z.literal(1),
  kind: z.literal('native-issue-observation'),
  complete: z.literal(false),
  scope: scopeSchema,
  reason: z.string().min(1).max(1000),
});

export const gazetteOccurrenceObservationReportSchema = z.discriminatedUnion('complete', [
  gazetteIssueObservationSchema,
  gazetteIssueObservationUnavailableSchema,
]);

export const gazetteNativeReceiptSchema = z.strictObject({
  schemaVersion: z.literal(1),
  scheduledTime: occurrence,
  instanceId: z.string().min(1).max(128),
  receiptKey: z.string().min(1).max(200),
  status: z.literal('complete'),
  state: refSchema,
  inputState: refSchema.nullish(),
  report: refSchema,
});

export const gazetteNativeOccurrenceBindingSchema = z.strictObject({
  version: z.literal(1),
  scope: scopeSchema,
  window: windowSchema,
  basis: basisSchema,
  kind: z.literal('native-occurrence-binding'),
  artifactId: label,
  outcome: z.literal('succeeded'),
  runId: label,
  occurrence: z.strictObject({
    scheduledTime: occurrence,
    instanceId: label,
    receiptKey: z.string().min(1).max(200),
    trigger: z.literal('cron'),
    cron: z.literal(GAZETTE_OCCURRENCE_CRON),
    receipt: refSchema,
    nativeReceipt: gazetteNativeReceiptSchema,
  }),
  observation: gazetteIssueObservationSchema,
  manifest: refSchema,
  observedExport: refSchema,
});

export type GazetteIndependentManifest = z.infer<typeof gazetteIndependentManifestSchema>;
export type GazetteObservedIdExport = z.infer<typeof gazetteObservedIdExportSchema>;
export type GazetteIssueObservation = z.infer<typeof gazetteIssueObservationSchema>;
export type GazetteNativeReceipt = z.infer<typeof gazetteNativeReceiptSchema>;
export type GazetteNativeOccurrenceBinding = z.infer<typeof gazetteNativeOccurrenceBindingSchema>;

export function isGazetteCronOccurrence(ms: number): boolean {
  const date = new Date(ms);
  return Number.isFinite(date.getTime()) && date.getUTCDay() === 6 && date.getUTCHours() === 15
    && date.getUTCMinutes() === 0 && date.getUTCSeconds() === 0 && date.getUTCMilliseconds() === 0;
}

async function canonicalRef(value: unknown, folder: 'reports' | 'manifests' | 'runs', suffix = '.json') {
  const bytes = Uint8Array.from(new TextEncoder().encode(canonicalJson(value)));
  const digest = await textSha256(bytes);
  const key = folder === 'runs'
    ? `${gazettePrefix}/runs/${(value as { instanceId?: unknown }).instanceId}${suffix}`
    : `${gazettePrefix}/${folder}/${digest}${suffix}`;
  return { key, sha256: digest, bytes: bytes.byteLength };
}

/** Content-addressed reference for a report-side JSON artifact in the Gazette archive. */
export async function gazetteArtifactRef(value: unknown) {
  return canonicalRef(value, 'reports');
}

/**
 * Build a native-occurrence binding locally. The independent manifest is a
 * caller-supplied artifact; this helper never derives official IDs from intake
 * records, never writes an archive receipt and never marks a lane qualified.
 */
export async function buildGazetteNativeOccurrenceBinding(input: {
  artifactId: string;
  basis: GazetteQualificationBasis;
  manifest: GazetteIndependentManifest;
  observedExport: GazetteObservedIdExport;
  occurrence: {
    scheduledTime: number;
    instanceId: string;
    receiptKey: string;
    nativeReceipt: GazetteNativeReceipt;
  };
  observation: GazetteIssueObservation;
}): Promise<GazetteNativeOccurrenceBinding> {
  const manifest = gazetteIndependentManifestSchema.parse(input.manifest);
  const observedExport = gazetteObservedIdExportSchema.parse(input.observedExport);
  const nativeReceipt = gazetteNativeReceiptSchema.parse(input.occurrence.nativeReceipt);
  const observation = gazetteIssueObservationSchema.parse(input.observation);
  const [manifestRef, observedRef, receiptRef] = await Promise.all([
    gazetteArtifactRef(manifest),
    gazetteArtifactRef(observedExport),
    canonicalRef(nativeReceipt, 'runs'),
  ]);
  return gazetteNativeOccurrenceBindingSchema.parse({
    version: 1,
    scope: manifest.scope,
    window: manifest.window,
    basis: input.basis,
    kind: 'native-occurrence-binding',
    artifactId: input.artifactId,
    outcome: 'succeeded',
    runId: input.occurrence.instanceId,
    occurrence: {
      scheduledTime: input.occurrence.scheduledTime,
      instanceId: input.occurrence.instanceId,
      receiptKey: input.occurrence.receiptKey,
      trigger: 'cron',
      cron: GAZETTE_OCCURRENCE_CRON,
      receipt: receiptRef,
      nativeReceipt,
    },
    observation,
    manifest: manifestRef,
    observedExport: observedRef,
  });
}
