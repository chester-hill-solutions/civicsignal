import { createHash } from 'node:crypto';
import { describe, expect, it } from 'vitest';
import {
  GAZETTE_QUALIFICATION_SCOPE, projectGazetteQualificationEvidence,
} from '../src/admin/gazette-qualification-evidence';
import { canonicalJson } from '../src/web/policy-source-evidence';
import fixture from './fixtures/gazette/qualification-part-ii-en.json';
import fixtureIssues from './fixtures/gazette/week.json';

const packet = () => structuredClone(fixture.input);
const digest = (value: unknown) => createHash('sha256').update(canonicalJson(value)).digest('hex');
type Packet = ReturnType<typeof packet>;

describe('Gazette Part II English local qualification evidence', () => {
  it('defaults to unavailable with no inferred issue, counts or receipt', async () => {
    const expected = {
      scope: GAZETTE_QUALIFICATION_SCOPE, state: 'unavailable', basis: null, window: null, counts: null,
      reasonCodes: ['manifest-unavailable', 'observed-export-unavailable', 'receipt-unavailable'],
      requiredHostedArtifacts: [
        'independent-official-manifest', 'language-specific-observed-export', 'language-specific-scheduled-receipts',
      ],
    };
    expect(await projectGazetteQualificationEvidence()).toEqual(expected);
    expect(await projectGazetteQualificationEvidence(null)).toEqual(expected);
    expect(await projectGazetteQualificationEvidence({ receipt: null })).toEqual(expected);
    expect(GAZETTE_QUALIFICATION_SCOPE).toEqual({
      type: 'qualification', sourceId: 'gazette-part-ii', jobId: 'gazette.refresh', partition: 'regular', language: 'en',
    });
  });

  it('reconciles the checked-in compact fixture but exposes only a synthetic local result', async () => {
    const input = packet();
    const result = await projectGazetteQualificationEvidence(input);
    expect(result).toMatchObject({
      state: 'complete-local-replay', basis: 'synthetic-fixture', reasonCodes: [],
      counts: { official: 2, observed: 2, missing: 0, unexpected: 0 },
    });
    expect(fixtureIssues.issues).toContainEqual({
      ...result.window, part: 'II', language: 'en', file: 'part-ii-en.html',
    });
    for (const privateValue of [
      input.manifest.artifactId, input.observedExport.artifactId, input.receipt.runId,
      input.receipt.manifestSha256, input.receipt.observedExportSha256, ...input.observedExport.recordIds,
    ]) {
      expect(JSON.stringify(result)).not.toContain(privateValue);
    }
    expect(result.requiredHostedArtifacts).toContain('language-specific-scheduled-receipts');
  });

  it('requires all three artifacts; a missing receipt never becomes a zero-miss result', async () => {
    const { manifest, observedExport, receipt } = packet();
    expect(await projectGazetteQualificationEvidence({ manifest, observedExport })).toMatchObject({
      state: 'unavailable', reasonCodes: ['receipt-unavailable'], counts: null, window: null,
    });
    expect(await projectGazetteQualificationEvidence({ receipt })).toMatchObject({
      state: 'unavailable', reasonCodes: ['manifest-unavailable', 'observed-export-unavailable'],
    });
  });

  it.each([1, 0])('reconciles a bound export with %i observed records', async count => {
    const input = packet();
    input.observedExport.recordIds = input.observedExport.recordIds.slice(0, count);
    input.receipt.observedExportSha256 = digest(input.observedExport);
    expect(await projectGazetteQualificationEvidence(input)).toMatchObject({
      state: 'missing-records', reasonCodes: ['missing-official-records'],
      counts: { official: 2, observed: count, missing: 2 - count, unexpected: 0 },
    });
  });

  it('compares actual identities even when the totals match', async () => {
    const input = packet();
    input.observedExport.recordIds[0] = 'gazette:pii:en:2026-04-22:v160:n8:test-unexpected';
    input.receipt.observedExportSha256 = digest(input.observedExport);
    expect(await projectGazetteQualificationEvidence(input)).toMatchObject({
      state: 'missing-records', reasonCodes: ['missing-official-records', 'unexpected-observed-records'],
      counts: { official: 2, observed: 2, missing: 1, unexpected: 1 },
    });
  });

  it('rejects out-of-manifest extras even if every expected ID appears', async () => {
    const input = packet();
    input.observedExport.recordIds.push('gazette:pii:en:2026-04-22:v160:n8:test-unexpected');
    input.receipt.observedExportSha256 = digest(input.observedExport);
    expect(await projectGazetteQualificationEvidence(input)).toMatchObject({
      state: 'mismatched', reasonCodes: ['unexpected-observed-records'],
      counts: { official: 2, observed: 3, missing: 0, unexpected: 1 },
    });
  });

  it.each<[string, (input: Packet) => void, string]>([
    ['French receipt', input => { input.receipt.scope.language = 'fr'; }, 'receipt-scope-mismatch'],
    ['Part I receipt', input => { input.receipt.scope.sourceId = 'gazette-part-i'; }, 'receipt-scope-mismatch'],
    ['supplement receipt', input => { input.receipt.scope.partition = 'supplement'; }, 'receipt-scope-mismatch'],
    ['different job', input => { input.receipt.scope.jobId = 'gazette.other'; }, 'receipt-scope-mismatch'],
    ['different date', input => { input.receipt.window.issueDate = '2026-04-23'; }, 'receipt-window-mismatch'],
    ['different issue', input => { input.receipt.window.issueNumber += 1; }, 'receipt-window-mismatch'],
    ['different volume', input => { input.receipt.window.volume += 1; }, 'receipt-window-mismatch'],
    ['different export window', input => { input.observedExport.window.issueNumber += 1; }, 'observed-export-window-mismatch'],
    ['different export scope', input => { input.observedExport.scope.language = 'fr'; }, 'observed-export-scope-mismatch'],
    ['different manifest scope', input => { input.manifest.scope.partition = 'extra'; }, 'manifest-scope-mismatch'],
    ['other run', input => { input.receipt.runId = 'another-local-replay'; }, 'receipt-run-mismatch'],
    ['other basis', input => { input.receipt.basis = 'detached-local-replay'; }, 'provenance-mismatch'],
    ['same manifest/export provenance ID', input => { input.observedExport.artifactId = input.manifest.artifactId; }, 'provenance-mismatch'],
    ['stale manifest hash', input => { input.receipt.manifestSha256 = 'a'.repeat(64); }, 'receipt-manifest-digest-mismatch'],
    ['stale record artifact hash', input => { input.receipt.observedExportSha256 = 'a'.repeat(64); }, 'receipt-observed-export-digest-mismatch'],
    ['same IDs in a substituted export', input => { input.observedExport.artifactId = 'another-artifact'; }, 'receipt-observed-export-digest-mismatch'],
    ['changed manifest body', input => { input.manifest.events.pop(); }, 'receipt-manifest-digest-mismatch'],
    ['changed record artifact', input => { input.observedExport.recordIds.pop(); }, 'receipt-observed-export-digest-mismatch'],
    ['impossible date', input => { input.receipt.window.issueDate = '2026-02-30'; }, 'invalid-receipt'],
    ['missing manifest date', input => { input.manifest.events[0].date = ''; }, 'invalid-manifest'],
    ['manifest event on another day', input => { input.manifest.events[0].date = '2026-04-23'; }, 'invalid-manifest'],
    ['empty manifest', input => { input.manifest.events = []; }, 'invalid-manifest'],
    ['duplicate manifest IDs', input => { input.manifest.events.push(input.manifest.events[0]); }, 'invalid-manifest'],
    ['duplicate export IDs', input => { input.observedExport.recordIds.push(input.observedExport.recordIds[0]); }, 'invalid-observed-export'],
    ['oversized record export', input => { input.observedExport.recordIds = Array<string>(513).fill('unused'); }, 'invalid-observed-export'],
  ])('fails closed for %s', async (_label, mutate, reason) => {
    const input = packet();
    mutate(input);
    expect(await projectGazetteQualificationEvidence(input)).toMatchObject({
      state: 'mismatched', basis: null, counts: null, window: null, reasonCodes: [reason],
    });
  });

  it.each([
    'gazette:pii:fr:2026-04-22:v160:n8:sor-66',
    'gazette:pi:en:2026-04-22:v160:n8:sor-66',
    'gazette:pii:en:2026-04-22:v160:n9:sor-66',
    'gazette:pii:en:2026-04-22:v160:n8:SOR-66',
  ])('rejects foreign or noncanonical ID %s even with a matching receipt digest', async recordId => {
    const input = packet();
    input.observedExport.recordIds[0] = recordId;
    input.receipt.observedExportSha256 = digest(input.observedExport);
    expect(await projectGazetteQualificationEvidence(input)).toMatchObject({
      state: 'mismatched', reasonCodes: ['invalid-observed-export'], counts: null,
    });
  });

  it('rejects scheduled and job-level receipts, caller counters and settings fallbacks', async () => {
    const input = packet();
    const scheduled = { ...input, receipt: { ...input.receipt, kind: 'scheduled', completedAt: '2026-04-25T15:10:00Z' } };
    const jobLevel = { ...input, receipt: { job: 'gazette.refresh', outcome: 'succeeded', runId: input.receipt.runId } };
    const counters = { ...input, observedExport: { ...input.observedExport, officialRecordCount: 2 } };
    const configured = { ...input, receipt: null, settings: { configurationStatus: 'configured' } };
    expect(await projectGazetteQualificationEvidence(scheduled)).toMatchObject({ reasonCodes: ['invalid-receipt'], counts: null });
    expect(await projectGazetteQualificationEvidence(jobLevel)).toMatchObject({ reasonCodes: ['invalid-receipt'], counts: null });
    expect(await projectGazetteQualificationEvidence(counters)).toMatchObject({ reasonCodes: ['invalid-observed-export'], counts: null });
    expect(await projectGazetteQualificationEvidence(configured)).toMatchObject({ reasonCodes: ['invalid-input'], counts: null });
  });
});
