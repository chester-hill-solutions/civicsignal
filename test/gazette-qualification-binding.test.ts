import { describe, expect, it } from 'vitest';
import { GAZETTE_QUALIFICATION_SCOPE } from '../src/admin/gazette-qualification-evidence';
import {
  GAZETTE_NATIVE_OCCURRENCE_SCOPE,
  buildGazetteNativeOccurrenceBinding,
  gazetteArtifactRef,
  type GazetteIndependentManifest,
  type GazetteNativeOccurrenceBinding,
  type GazetteObservedIdExport,
} from '../services/gazette/qualification';
import { projectGazetteNativeOccurrenceEvidence } from '../services/gazette/qualification-binding';
import fixture from './fixtures/gazette/qualification-part-ii-en-bound.json';

type Packet = {
  manifest: GazetteIndependentManifest;
  observedExport: GazetteObservedIdExport;
  receipt: GazetteNativeOccurrenceBinding;
};

const packet = () => structuredClone(fixture.input) as unknown as Packet;

async function rebound(input: Packet): Promise<Packet> {
  const observedRef = await gazetteArtifactRef(input.observedExport);
  const observation = {
    ...input.receipt.observation,
    observedExport: observedRef,
    edition: structuredClone(input.observedExport.edition),
  };
  input.receipt = await buildGazetteNativeOccurrenceBinding({
    artifactId: input.receipt.artifactId,
    basis: input.manifest.basis,
    manifest: input.manifest,
    observedExport: input.observedExport,
    occurrence: {
      scheduledTime: input.receipt.occurrence.scheduledTime,
      instanceId: input.receipt.occurrence.instanceId,
      receiptKey: input.receipt.occurrence.receiptKey,
      nativeReceipt: input.receipt.occurrence.nativeReceipt,
    },
    observation,
  });
  return input;
}

describe('Gazette Part II English native occurrence binding', () => {
  it('accepts a fully bound synthetic packet only as local evidence', async () => {
    const input = packet();
    const result = await projectGazetteNativeOccurrenceEvidence(input);
    expect(GAZETTE_NATIVE_OCCURRENCE_SCOPE).toEqual(GAZETTE_QUALIFICATION_SCOPE);
    expect(result).toEqual({
      scope: GAZETTE_QUALIFICATION_SCOPE,
      state: 'complete-native-binding',
      basis: 'synthetic-fixture',
      window: input.manifest.window,
      counts: { official: 2, observed: 2, missing: 0, unexpected: 0 },
      reasonCodes: [],
      requiredHostedArtifacts: [
        'independent-official-manifest', 'language-specific-observed-export', 'language-specific-scheduled-receipts',
      ],
    });
    const text = JSON.stringify(result);
    for (const privateValue of [
      input.manifest.artifactId, input.observedExport.artifactId, input.receipt.artifactId,
      input.receipt.occurrence.instanceId, input.receipt.occurrence.receipt.sha256,
      input.receipt.manifest.sha256, input.receipt.observedExport.sha256, ...input.observedExport.recordIds,
    ]) expect(text).not.toContain(privateValue);
  });

  it('defaults to unavailable and never infers a receipt or counts', async () => {
    const expected = {
      scope: GAZETTE_QUALIFICATION_SCOPE, state: 'unavailable', basis: null, window: null, counts: null,
      reasonCodes: ['manifest-unavailable', 'observed-export-unavailable', 'receipt-unavailable'],
    };
    expect(await projectGazetteNativeOccurrenceEvidence()).toMatchObject(expected);
    expect(await projectGazetteNativeOccurrenceEvidence(null)).toMatchObject(expected);
    const { manifest, observedExport, receipt } = packet();
    expect(await projectGazetteNativeOccurrenceEvidence({ manifest, observedExport })).toMatchObject({
      state: 'unavailable', reasonCodes: ['receipt-unavailable'],
    });
    expect(await projectGazetteNativeOccurrenceEvidence({ receipt })).toMatchObject({
      state: 'unavailable', reasonCodes: ['manifest-unavailable', 'observed-export-unavailable'],
    });
  });

  it('reports missing and unexpected observed identities against the bound export', async () => {
    const missing = packet();
    missing.manifest.events.push({
      id: 'gazette:pii:en:2026-04-22:v160:n8:sor-64', date: '2026-04-22', eventType: 'instrument',
    });
    const missingResult = await projectGazetteNativeOccurrenceEvidence(await rebound(missing));
    expect(missingResult).toMatchObject({
      state: 'missing-records', reasonCodes: ['missing-official-records'],
      counts: { official: 3, observed: 2, missing: 1, unexpected: 0 },
    });

    const unexpected = packet();
    unexpected.observedExport.recordIds.push('gazette:pii:en:2026-04-22:v160:n8:test-unexpected');
    unexpected.observedExport.edition.recordCount = 3;
    const unexpectedResult = await projectGazetteNativeOccurrenceEvidence(await rebound(unexpected));
    expect(unexpectedResult).toMatchObject({
      state: 'mismatched', reasonCodes: ['unexpected-observed-records'],
      counts: { official: 2, observed: 3, missing: 0, unexpected: 1 },
    });
  });

  it('fails closed for scope, window, provenance, run and occurrence mismatches', async () => {
    const cases: Array<[string, (input: Packet) => void, string]> = [
      ['manifest language', input => { input.manifest.scope.language = 'fr'; }, 'manifest-scope-mismatch'],
      ['observed partition', input => { input.observedExport.scope.partition = 'extra'; }, 'observed-export-scope-mismatch'],
      ['binding source', input => { input.receipt.scope.sourceId = 'gazette-part-i'; }, 'binding-scope-mismatch'],
      ['observed window', input => { input.observedExport.window.issueNumber += 1; }, 'observed-export-window-mismatch'],
      ['binding window', input => { input.receipt.window.issueDate = '2026-04-23'; }, 'binding-window-mismatch'],
      ['binding basis', input => { input.receipt.basis = 'native-occurrence'; }, 'provenance-mismatch'],
      ['observed basis', input => { input.observedExport.basis = 'detached-local-replay'; }, 'provenance-mismatch'],
      ['shared artifact id', input => { input.receipt.artifactId = input.manifest.artifactId; }, 'provenance-mismatch'],
      ['same manifest and export id', input => { input.observedExport.artifactId = input.manifest.artifactId; }, 'provenance-mismatch'],
      ['binding run id', input => { input.receipt.runId = 'gazette-other'; }, 'binding-run-mismatch'],
      ['observed run id', input => { input.observedExport.runId = 'gazette-other'; }, 'binding-run-mismatch'],
      ['observation run id', input => { input.receipt.observation.runId = 'gazette-other'; }, 'binding-run-mismatch'],
      ['manual occurrence time', input => {
        input.receipt.occurrence.scheduledTime += 60_000;
      }, 'binding-occurrence-mismatch'],
      ['wrong instance id', input => {
        input.receipt.occurrence.instanceId = 'gazette-123';
        input.receipt.runId = 'gazette-123';
        input.observedExport.runId = 'gazette-123';
        input.receipt.observation.runId = 'gazette-123';
      }, 'binding-occurrence-mismatch'],
      ['wrong receipt key', input => { input.receipt.occurrence.receiptKey = 'weekly/gazette/runs/other.json'; }, 'binding-occurrence-mismatch'],
      ['wrong receipt ref key', input => {
        input.receipt.occurrence.receipt.key = 'weekly/gazette/runs/other.json';
      }, 'binding-occurrence-mismatch'],
      ['receipt envelope mismatch', input => {
        input.receipt.occurrence.nativeReceipt.scheduledTime += 60_000;
      }, 'binding-receipt-mismatch'],
      ['receipt digest mismatch', input => {
        input.receipt.occurrence.receipt.sha256 = '0'.repeat(64);
      }, 'binding-receipt-mismatch'],
      ['report ref folder', input => {
        const ref = input.receipt.occurrence.nativeReceipt.report;
        input.receipt.occurrence.nativeReceipt.report = { ...ref, key: `weekly/gazette/manifests/${ref.sha256}.json` };
      }, 'binding-report-mismatch'],
      ['state ref folder', input => {
        const ref = input.receipt.occurrence.nativeReceipt.state;
        input.receipt.occurrence.nativeReceipt.state = { ...ref, key: `weekly/gazette/reports/${ref.sha256}.json` };
      }, 'binding-state-mismatch'],
      ['input state ref folder', input => {
        const ref = input.receipt.occurrence.nativeReceipt.inputState!;
        input.receipt.occurrence.nativeReceipt.inputState = { ...ref, key: `weekly/gazette/reports/${ref.sha256}.json` };
      }, 'binding-state-mismatch'],
      ['manifest ref digest', input => { input.receipt.manifest.sha256 = '0'.repeat(64); }, 'binding-manifest-ref-mismatch'],
      ['observed export ref digest', input => { input.receipt.observedExport.sha256 = '0'.repeat(64); }, 'binding-observed-ref-mismatch'],
      ['observation export ref', input => {
        input.receipt.observation.observedExport = { ...input.receipt.observation.observedExport, sha256: '0'.repeat(64) };
      }, 'binding-observed-ref-mismatch'],
      ['observation edition', input => {
        input.receipt.observation.edition.importedAt = '2026-04-26 00:00:00';
      }, 'binding-observation-mismatch'],
    ];
    for (const [label, mutate, reason] of cases) {
      const input = packet();
      mutate(input);
      const result = await projectGazetteNativeOccurrenceEvidence(input);
      expect(result, label).toMatchObject({ state: 'mismatched', basis: null, counts: null, window: null, reasonCodes: [reason] });
    }
  });

  it('rejects invalid edition counts, identities and canonical record IDs after rebinding', async () => {
    const count = packet();
    count.observedExport.edition.recordCount = 3;
    expect(await projectGazetteNativeOccurrenceEvidence(await rebound(count))).toMatchObject({
      state: 'mismatched', reasonCodes: ['binding-edition-count-mismatch'],
    });

    const identity = packet();
    identity.observedExport.edition.issueDate = '2026-04-23';
    expect(await projectGazetteNativeOccurrenceEvidence(await rebound(identity))).toMatchObject({
      state: 'mismatched', reasonCodes: ['invalid-observed-export'],
    });

    const ids = packet();
    ids.observedExport.recordIds[0] = 'gazette:pii:en:2026-04-22:v160:n8:SOR-66';
    expect(await projectGazetteNativeOccurrenceEvidence(await rebound(ids))).toMatchObject({
      state: 'mismatched', reasonCodes: ['invalid-observed-export'],
    });

    const foreign = packet();
    foreign.observedExport.recordIds[0] = 'gazette:pii:fr:2026-04-22:v160:n8:sor-66';
    expect(await projectGazetteNativeOccurrenceEvidence(await rebound(foreign))).toMatchObject({
      state: 'mismatched', reasonCodes: ['invalid-observed-export'],
    });

    const duplicate = packet();
    duplicate.observedExport.recordIds = [duplicate.observedExport.recordIds[0]!, duplicate.observedExport.recordIds[0]!];
    expect(await projectGazetteNativeOccurrenceEvidence(await rebound(duplicate))).toMatchObject({
      state: 'mismatched', reasonCodes: ['invalid-observed-export'],
    });
  });

  it('rejects aliased archive references and malformed or missing evidence', async () => {
    const stateAlias = packet();
    stateAlias.receipt.occurrence.nativeReceipt.inputState = structuredClone(stateAlias.receipt.occurrence.nativeReceipt.state);
    expect(await projectGazetteNativeOccurrenceEvidence(await rebound(stateAlias))).toMatchObject({
      state: 'mismatched', reasonCodes: ['aliased-evidence'],
    });

    const reportAlias = packet();
    reportAlias.receipt.occurrence.nativeReceipt.report = structuredClone(reportAlias.receipt.observedExport);
    expect(await projectGazetteNativeOccurrenceEvidence(await rebound(reportAlias))).toMatchObject({
      state: 'mismatched', reasonCodes: ['aliased-evidence'],
    });

    const missingRef = packet();
    delete (missingRef.receipt.occurrence as Partial<Packet['receipt']['occurrence']>).receipt;
    expect(await projectGazetteNativeOccurrenceEvidence(missingRef)).toMatchObject({
      state: 'mismatched', reasonCodes: ['invalid-binding'], counts: null,
    });

    const missingEdition = packet();
    delete (missingEdition.observedExport as Partial<Packet['observedExport']>).edition;
    expect(await projectGazetteNativeOccurrenceEvidence(missingEdition)).toMatchObject({
      state: 'mismatched', reasonCodes: ['invalid-observed-export'], counts: null,
    });

    const missingEvents = packet();
    missingEvents.manifest.events = [];
    expect(await projectGazetteNativeOccurrenceEvidence(missingEvents)).toMatchObject({
      state: 'mismatched', reasonCodes: ['invalid-manifest'], counts: null,
    });

    const badReceipt = packet();
    (badReceipt.receipt.occurrence.nativeReceipt as { status: string }).status = 'degraded';
    expect(await projectGazetteNativeOccurrenceEvidence(badReceipt)).toMatchObject({
      state: 'mismatched', reasonCodes: ['invalid-binding'], counts: null,
    });
  });
});
