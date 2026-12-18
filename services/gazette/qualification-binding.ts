import { z } from 'zod';
import { gazetteRecordId, parseGazetteRecordId, type GazetteIssueKey } from '../../src/corpora/gazette';
import { textSha256 } from '../../src/corpora/text-store';
import { canonicalJson } from '../../src/web/policy-source-evidence';
import { compareOfficialManifest } from '../../src/admin/qualification';
import { gazettePrefix } from './collections.generated';
import {
  GAZETTE_NATIVE_OCCURRENCE_SCOPE,
  gazetteIndependentManifestSchema,
  gazetteNativeOccurrenceBindingSchema,
  gazetteObservedIdExportSchema,
  isGazetteCronOccurrence,
  type GazetteNativeOccurrenceBinding,
  type GazetteObservedIdExport,
  type GazetteQualificationBasis,
} from './qualification';

export interface GazetteNativeQualificationEvidenceInput {
  readonly manifest?: unknown;
  readonly observedExport?: unknown;
  readonly receipt?: unknown;
}

const inputSchema = z.strictObject({
  manifest: gazetteIndependentManifestSchema.nullish(),
  observedExport: gazetteObservedIdExportSchema.nullish(),
  receipt: gazetteNativeOccurrenceBindingSchema.nullish(),
});

const requiredHostedArtifacts = Object.freeze([
  'independent-official-manifest',
  'language-specific-observed-export',
  'language-specific-scheduled-receipts',
] as const);

export type GazetteNativeReasonCode =
  | 'manifest-unavailable' | 'observed-export-unavailable' | 'receipt-unavailable'
  | 'invalid-input' | 'invalid-manifest' | 'invalid-observed-export' | 'invalid-binding'
  | 'manifest-scope-mismatch' | 'observed-export-scope-mismatch' | 'binding-scope-mismatch'
  | 'observed-export-window-mismatch' | 'binding-window-mismatch'
  | 'provenance-mismatch' | 'binding-run-mismatch'
  | 'binding-occurrence-mismatch' | 'binding-receipt-mismatch'
  | 'binding-report-mismatch' | 'binding-state-mismatch'
  | 'binding-manifest-ref-mismatch' | 'binding-observed-ref-mismatch'
  | 'binding-observation-mismatch' | 'binding-edition-count-mismatch'
  | 'aliased-evidence'
  | 'missing-official-records' | 'unexpected-observed-records';

type IssueWindow = GazetteNativeOccurrenceBinding['window'];
type Manifest = z.infer<typeof gazetteIndependentManifestSchema>;
type ObservedExport = z.infer<typeof gazetteObservedIdExportSchema>;
type Binding = GazetteNativeOccurrenceBinding;
type Ref = Binding['manifest'];

export interface GazetteNativeQualificationEvidenceSummary {
  readonly scope: typeof GAZETTE_NATIVE_OCCURRENCE_SCOPE;
  readonly state: 'unavailable' | 'mismatched' | 'missing-records' | 'complete-native-binding';
  readonly basis: GazetteQualificationBasis | null;
  readonly window: Readonly<IssueWindow> | null;
  readonly counts: Readonly<{ official: number; observed: number; missing: number; unexpected: number }> | null;
  readonly reasonCodes: readonly GazetteNativeReasonCode[];
  readonly requiredHostedArtifacts: typeof requiredHostedArtifacts;
}

function withoutComparison(
  state: 'unavailable' | 'mismatched',
  ...reasonCodes: GazetteNativeReasonCode[]
): GazetteNativeQualificationEvidenceSummary {
  return {
    scope: GAZETTE_NATIVE_OCCURRENCE_SCOPE, state, reasonCodes, requiredHostedArtifacts,
    basis: null, window: null, counts: null,
  };
}

function matchesScope(scope: Manifest['scope']): boolean {
  const expected = GAZETTE_NATIVE_OCCURRENCE_SCOPE;
  return scope.sourceId === expected.sourceId && scope.jobId === expected.jobId
    && scope.partition === expected.partition && scope.language === expected.language;
}

function matchesWindow(left: IssueWindow, right: IssueWindow): boolean {
  return left.volume === right.volume && left.issueNumber === right.issueNumber && left.issueDate === right.issueDate;
}

function sameRef(left: Ref, right: Ref): boolean {
  return left.key === right.key && left.sha256 === right.sha256 && left.bytes === right.bytes;
}

function validRefKey(ref: Ref, folder: 'reports' | 'manifests'): boolean {
  return ref.key === `${gazettePrefix}/${folder}/${ref.sha256}.json`;
}

function validRecordIds(ids: readonly string[], key: GazetteIssueKey): boolean {
  return new Set(ids).size === ids.length && ids.every(id => {
    const identity = parseGazetteRecordId(id);
    return identity !== undefined && id === gazetteRecordId(key, identity.sourceToken);
  });
}

async function canonicalRef(value: unknown, key?: string): Promise<Ref> {
  const bytes = Uint8Array.from(new TextEncoder().encode(canonicalJson(value)));
  const sha256 = await textSha256(bytes);
  return { key: key ?? `${gazettePrefix}/reports/${sha256}.json`, sha256, bytes: bytes.byteLength };
}

function invalidInputReason(field: PropertyKey | undefined): GazetteNativeReasonCode {
  switch (field) {
    case 'manifest': return 'invalid-manifest';
    case 'observedExport': return 'invalid-observed-export';
    case 'receipt': return 'invalid-binding';
    default: return 'invalid-input';
  }
}

function issueKeyFor(window: IssueWindow): GazetteIssueKey {
  return { ...window, part: 'II', language: GAZETTE_NATIVE_OCCURRENCE_SCOPE.language };
}

function observedEditionMatchesExport(observed: ObservedExport): boolean {
  const { window, edition } = observed;
  return edition.part === 'II' && edition.language === GAZETTE_NATIVE_OCCURRENCE_SCOPE.language
    && edition.issueDate === window.issueDate && edition.volume === window.volume
    && edition.issueNumber === window.issueNumber;
}

async function bindingMismatch(manifest: Manifest, observed: ObservedExport, binding: Binding): Promise<GazetteNativeReasonCode | null> {
  const { window, basis, events } = manifest;
  const { observation } = binding;
  const { occurrence } = binding;
  const { nativeReceipt } = occurrence;

  if (!matchesWindow(observed.window, window)) return 'observed-export-window-mismatch';
  if (!matchesWindow(binding.window, window) || !matchesWindow(observation.window, window)) return 'binding-window-mismatch';

  if (observed.basis !== basis || binding.basis !== basis || observation.basis !== basis
      || observed.artifactId === manifest.artifactId
      || binding.artifactId === manifest.artifactId
      || binding.artifactId === observed.artifactId) {
    return 'provenance-mismatch';
  }

  if (binding.runId !== occurrence.instanceId || observed.runId !== occurrence.instanceId
      || observation.runId !== occurrence.instanceId) {
    return 'binding-run-mismatch';
  }

  if (!isGazetteCronOccurrence(occurrence.scheduledTime)
      || occurrence.instanceId !== `gazette-${occurrence.scheduledTime}`
      || occurrence.receiptKey !== `${gazettePrefix}/runs/${occurrence.instanceId}.json`
      || occurrence.receipt.key !== occurrence.receiptKey
      || occurrence.trigger !== 'cron'
      || occurrence.cron !== '0 15 * * SAT') {
    return 'binding-occurrence-mismatch';
  }

  if (nativeReceipt.scheduledTime !== occurrence.scheduledTime
      || nativeReceipt.instanceId !== occurrence.instanceId
      || nativeReceipt.receiptKey !== occurrence.receiptKey
      || nativeReceipt.receiptKey !== `${gazettePrefix}/runs/${nativeReceipt.instanceId}.json`) {
    return 'binding-receipt-mismatch';
  }
  if (!validRefKey(nativeReceipt.report, 'reports')) return 'binding-report-mismatch';
  if (!validRefKey(nativeReceipt.state, 'manifests')) return 'binding-state-mismatch';
  if (nativeReceipt.inputState && !validRefKey(nativeReceipt.inputState, 'manifests')) return 'binding-state-mismatch';
  const receiptRef = await canonicalRef(nativeReceipt, occurrence.receiptKey);
  if (!sameRef(occurrence.receipt, receiptRef)) {
    return 'binding-receipt-mismatch';
  }

  const [manifestRef, observedRef] = await Promise.all([
    canonicalRef(manifest),
    canonicalRef(observed),
  ]);
  if (!sameRef(binding.manifest, manifestRef)) return 'binding-manifest-ref-mismatch';
  if (!sameRef(binding.observedExport, observedRef) || !sameRef(observation.observedExport, observedRef)) {
    return 'binding-observed-ref-mismatch';
  }
  if (!sameRef(observation.observedExport, binding.observedExport)
      || observation.edition.part !== observed.edition.part
      || observation.edition.language !== observed.edition.language
      || observation.edition.issueDate !== observed.edition.issueDate
      || observation.edition.volume !== observed.edition.volume
      || observation.edition.issueNumber !== observed.edition.issueNumber
      || observation.edition.recordCount !== observed.edition.recordCount
      || observation.edition.contentSha256 !== observed.edition.contentSha256
      || observation.edition.parserVersion !== observed.edition.parserVersion
      || observation.edition.importedAt !== observed.edition.importedAt) {
    return 'binding-observation-mismatch';
  }

  const refs: Ref[] = [
    binding.manifest,
    binding.observedExport,
    occurrence.receipt,
    nativeReceipt.report,
    nativeReceipt.state,
    ...(nativeReceipt.inputState ? [nativeReceipt.inputState] : []),
  ];
  const keys = new Set(refs.map(ref => ref.key));
  const digests = new Set(refs.map(ref => ref.sha256));
  if (keys.size !== refs.length || digests.size !== refs.length) return 'aliased-evidence';

  const issueKey = issueKeyFor(window);
  const officialIds = events.map(event => event.id);
  if (!validRecordIds(officialIds, issueKey) || events.some(event => event.date !== window.issueDate)) {
    return 'invalid-manifest';
  }
  if (!observedEditionMatchesExport(observed)) return 'invalid-observed-export';
  if (!validRecordIds(observed.recordIds, issueKey)) return 'invalid-observed-export';
  if (observed.edition.recordCount !== observed.recordIds.length) return 'binding-edition-count-mismatch';
  return null;
}

function reconcileRecordIds(manifest: Manifest, recordIds: readonly string[]): GazetteNativeQualificationEvidenceSummary {
  const { window, basis, events } = manifest;
  const missing = compareOfficialManifest({
    source: GAZETTE_NATIVE_OCCURRENCE_SCOPE.sourceId,
    language: GAZETTE_NATIVE_OCCURRENCE_SCOPE.language,
    eventTypes: ['instrument'],
    dateRange: { from: window.issueDate, through: window.issueDate },
    events,
  }, new Set(recordIds));
  if (!missing) return withoutComparison('mismatched', 'invalid-manifest');

  const unexpected = recordIds.length - (events.length - missing.length);
  const reasonCodes: GazetteNativeReasonCode[] = [];
  if (missing.length) reasonCodes.push('missing-official-records');
  if (unexpected) reasonCodes.push('unexpected-observed-records');
  return {
    scope: GAZETTE_NATIVE_OCCURRENCE_SCOPE,
    state: missing.length ? 'missing-records' : unexpected ? 'mismatched' : 'complete-native-binding',
    basis,
    window,
    counts: { official: events.length, observed: recordIds.length, missing: missing.length, unexpected },
    reasonCodes,
    requiredHostedArtifacts,
  };
}

/**
 * Validate a native-occurrence-bound packet offline. Successful comparison
 * remains local evidence only: it does not authenticate R2 objects or the
 * publisher and never promotes the lane out of hosted STOP.
 */
export async function projectGazetteNativeOccurrenceEvidence(
  input?: GazetteNativeQualificationEvidenceInput | null,
): Promise<GazetteNativeQualificationEvidenceSummary> {
  const packet = inputSchema.safeParse(input ?? {});
  if (!packet.success) return withoutComparison('mismatched', invalidInputReason(packet.error.issues[0]?.path[0]));

  const { manifest, observedExport, receipt } = packet.data;
  if (manifest && !matchesScope(manifest.scope)) return withoutComparison('mismatched', 'manifest-scope-mismatch');
  if (observedExport && !matchesScope(observedExport.scope)) return withoutComparison('mismatched', 'observed-export-scope-mismatch');
  if (receipt && !matchesScope(receipt.scope)) return withoutComparison('mismatched', 'binding-scope-mismatch');

  if (!manifest || !observedExport || !receipt) {
    const reasons: GazetteNativeReasonCode[] = [];
    if (!manifest) reasons.push('manifest-unavailable');
    if (!observedExport) reasons.push('observed-export-unavailable');
    if (!receipt) reasons.push('receipt-unavailable');
    return withoutComparison('unavailable', ...reasons);
  }

  const mismatch = await bindingMismatch(manifest, observedExport, receipt);
  return mismatch ? withoutComparison('mismatched', mismatch) : reconcileRecordIds(manifest, observedExport.recordIds);
}
