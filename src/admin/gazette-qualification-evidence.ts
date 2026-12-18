import { z } from 'zod';
import { GazetteIssueSchema, gazetteRecordId, parseGazetteRecordId, type GazetteIssueKey } from '../corpora/gazette';
import { textSha256 } from '../corpora/text-store';
import { canonicalJson } from '../web/policy-source-evidence';
import { compareOfficialManifest } from './qualification';
import type { QualificationSettingScope } from './settings';

export const GAZETTE_QUALIFICATION_SCOPE = Object.freeze({
  type: 'qualification',
  sourceId: 'gazette-part-ii',
  jobId: 'gazette.refresh',
  partition: 'regular',
  language: 'en',
} as const satisfies QualificationSettingScope);

const MAX_RECORDS = 512;
const label = z.string().regex(/^[a-z0-9][a-z0-9._-]{0,127}$/u);
const recordId = z.string().min(1).max(128);
const scopeSchema = z.strictObject({
  type: z.literal('qualification'),
  sourceId: label,
  jobId: label,
  partition: label,
  language: z.enum(['en', 'fr']),
});

// The evidence window is exactly one issue and its publication day.
const windowSchema = GazetteIssueSchema.pick({ volume: true, issueNumber: true, issueDate: true });
const artifactFields = {
  version: z.literal(1),
  scope: scopeSchema,
  window: windowSchema,
  basis: z.enum(['synthetic-fixture', 'detached-local-replay']),
};

function boundedRecords<Item extends z.ZodType>(item: Item) {
  // Reject overlarge input before traversing its entries.
  return z.custom<unknown[]>(value => Array.isArray(value) && value.length <= MAX_RECORDS).pipe(z.array(item));
}

const eventType = 'instrument';
const manifestSchema = z.strictObject({
  ...artifactFields,
  kind: z.literal('independent-manifest'),
  artifactId: label,
  events: boundedRecords(z.strictObject({
    id: recordId,
    date: GazetteIssueSchema.shape.issueDate,
    eventType: z.literal(eventType),
  })).refine(events => events.length > 0),
});
const observedExportSchema = z.strictObject({
  ...artifactFields,
  kind: z.literal('observed-id-export'),
  artifactId: label,
  runId: label,
  recordIds: boundedRecords(recordId),
});
const sha256 = z.string().regex(/^[a-f0-9]{64}$/u);
const receiptSchema = z.strictObject({
  ...artifactFields,
  kind: z.literal('local-replay-receipt'),
  outcome: z.literal('succeeded'),
  runId: label,
  manifestSha256: sha256,
  observedExportSha256: sha256,
});

const inputSchema = z.strictObject({
  manifest: manifestSchema.nullish(),
  observedExport: observedExportSchema.nullish(),
  receipt: receiptSchema.nullish(),
});
export interface GazetteQualificationEvidenceInput {
  readonly manifest?: unknown;
  readonly observedExport?: unknown;
  readonly receipt?: unknown;
}

const requiredHostedArtifacts = Object.freeze([
  'independent-official-manifest',
  'language-specific-observed-export',
  'language-specific-scheduled-receipts',
] as const);

type ReasonCode =
  | 'manifest-unavailable' | 'observed-export-unavailable' | 'receipt-unavailable'
  | 'invalid-input' | 'invalid-manifest' | 'invalid-observed-export' | 'invalid-receipt'
  | 'manifest-scope-mismatch' | 'observed-export-scope-mismatch' | 'receipt-scope-mismatch'
  | 'observed-export-window-mismatch' | 'receipt-window-mismatch' | 'provenance-mismatch'
  | 'receipt-run-mismatch' | 'receipt-manifest-digest-mismatch' | 'receipt-observed-export-digest-mismatch'
  | 'missing-official-records' | 'unexpected-observed-records';

type IssueWindow = z.infer<typeof windowSchema>;
type Manifest = z.infer<typeof manifestSchema>;
type ObservedExport = z.infer<typeof observedExportSchema>;
type Receipt = z.infer<typeof receiptSchema>;

export interface GazetteQualificationEvidenceSummary {
  readonly scope: typeof GAZETTE_QUALIFICATION_SCOPE;
  readonly state: 'unavailable' | 'mismatched' | 'missing-records' | 'complete-local-replay';
  readonly basis: Manifest['basis'] | null;
  readonly window: Readonly<IssueWindow> | null;
  /** Computed only for a digest-bound reconciliation; zero is an actual count. */
  readonly counts: Readonly<{ official: number; observed: number; missing: number; unexpected: number }> | null;
  readonly reasonCodes: readonly ReasonCode[];
  readonly requiredHostedArtifacts: typeof requiredHostedArtifacts;
}

function matchesScope(scope: Manifest['scope']): boolean {
  const expected = GAZETTE_QUALIFICATION_SCOPE;
  return scope.sourceId === expected.sourceId && scope.jobId === expected.jobId
    && scope.partition === expected.partition && scope.language === expected.language;
}

function matchesWindow(left: IssueWindow, right: IssueWindow): boolean {
  return left.volume === right.volume && left.issueNumber === right.issueNumber && left.issueDate === right.issueDate;
}

function validRecordIds(ids: readonly string[], key: GazetteIssueKey): boolean {
  return new Set(ids).size === ids.length && ids.every(id => {
    const identity = parseGazetteRecordId(id);
    return identity !== undefined && id === gazetteRecordId(key, identity.sourceToken);
  });
}

function withoutComparison(
  state: 'unavailable' | 'mismatched',
  ...reasonCodes: ReasonCode[]
): GazetteQualificationEvidenceSummary {
  return {
    scope: GAZETTE_QUALIFICATION_SCOPE, state, reasonCodes, requiredHostedArtifacts,
    basis: null, window: null, counts: null,
  };
}

function artifactDigest(artifact: Manifest | ObservedExport) {
  return textSha256(Uint8Array.from(new TextEncoder().encode(canonicalJson(artifact))));
}

function invalidInputReason(field: PropertyKey | undefined): ReasonCode {
  switch (field) {
    case 'manifest': return 'invalid-manifest';
    case 'observedExport': return 'invalid-observed-export';
    case 'receipt': return 'invalid-receipt';
    default: return 'invalid-input';
  }
}

async function localBindingMismatch(manifest: Manifest, observed: ObservedExport, receipt: Receipt): Promise<ReasonCode | null> {
  const { window, basis, events } = manifest;
  if (!matchesWindow(observed.window, window)) return 'observed-export-window-mismatch';
  if (!matchesWindow(receipt.window, window)) return 'receipt-window-mismatch';
  if (observed.basis !== basis || receipt.basis !== basis || observed.artifactId === manifest.artifactId) {
    return 'provenance-mismatch';
  }
  if (receipt.runId !== observed.runId) return 'receipt-run-mismatch';

  const issueKey: GazetteIssueKey = { ...window, part: 'II', language: GAZETTE_QUALIFICATION_SCOPE.language };
  const officialIds = events.map(event => event.id);
  if (!validRecordIds(officialIds, issueKey) || events.some(event => event.date !== window.issueDate)) {
    return 'invalid-manifest';
  }
  if (!validRecordIds(observed.recordIds, issueKey)) return 'invalid-observed-export';
  const [manifestDigest, observedDigest] = await Promise.all([artifactDigest(manifest), artifactDigest(observed)]);
  if (manifestDigest !== receipt.manifestSha256) return 'receipt-manifest-digest-mismatch';
  if (observedDigest !== receipt.observedExportSha256) return 'receipt-observed-export-digest-mismatch';
  return null;
}

function reconcileRecordIds({ window, basis, events }: Manifest, recordIds: readonly string[]): GazetteQualificationEvidenceSummary {
  const missing = compareOfficialManifest({
    source: GAZETTE_QUALIFICATION_SCOPE.sourceId,
    language: GAZETTE_QUALIFICATION_SCOPE.language,
    eventTypes: [eventType],
    dateRange: { from: window.issueDate, through: window.issueDate },
    events,
  }, new Set(recordIds));
  if (!missing) return withoutComparison('mismatched', 'invalid-manifest');

  const unexpected = recordIds.length - (events.length - missing.length);
  const reasonCodes: ReasonCode[] = [];
  if (missing.length) reasonCodes.push('missing-official-records');
  if (unexpected) reasonCodes.push('unexpected-observed-records');
  return {
    scope: GAZETTE_QUALIFICATION_SCOPE,
    state: missing.length ? 'missing-records' : unexpected ? 'mismatched' : 'complete-local-replay',
    basis,
    window,
    counts: { official: events.length, observed: recordIds.length, missing: missing.length, unexpected },
    reasonCodes,
    requiredHostedArtifacts,
  };
}

/**
 * Reconcile separately supplied local artifacts. Receipt digests are SHA-256 of
 * each versioned artifact's canonical JSON (sorted object keys, array order
 * preserved). They detect substitution or drift; they do not authenticate the
 * producer or convert a declaration of independence into official evidence.
 */
export async function projectGazetteQualificationEvidence(
  input?: GazetteQualificationEvidenceInput | null,
): Promise<GazetteQualificationEvidenceSummary> {
  const packet = inputSchema.safeParse(input ?? {});
  if (!packet.success) return withoutComparison('mismatched', invalidInputReason(packet.error.issues[0]?.path[0]));

  const { manifest, observedExport, receipt } = packet.data;
  if (manifest && !matchesScope(manifest.scope)) return withoutComparison('mismatched', 'manifest-scope-mismatch');
  if (observedExport && !matchesScope(observedExport.scope)) return withoutComparison('mismatched', 'observed-export-scope-mismatch');
  if (receipt && !matchesScope(receipt.scope)) return withoutComparison('mismatched', 'receipt-scope-mismatch');

  if (!manifest || !observedExport || !receipt) {
    const reasons: ReasonCode[] = [];
    if (!manifest) reasons.push('manifest-unavailable');
    if (!observedExport) reasons.push('observed-export-unavailable');
    if (!receipt) reasons.push('receipt-unavailable');
    return withoutComparison('unavailable', ...reasons);
  }

  const mismatch = await localBindingMismatch(manifest, observedExport, receipt);
  return mismatch ? withoutComparison('mismatched', mismatch) : reconcileRecordIds(manifest, observedExport.recordIds);
}
