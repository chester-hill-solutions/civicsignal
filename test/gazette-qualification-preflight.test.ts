import { spawnSync } from 'node:child_process';
import { createHash } from 'node:crypto';
import { linkSync, mkdtempSync, readFileSync, readdirSync, rmSync, symlinkSync, unlinkSync, writeFileSync } from 'node:fs';
import { join, relative } from 'node:path';
import { fileURLToPath } from 'node:url';
import { afterEach, beforeEach, describe, expect, it } from 'vitest';
import { canonicalJson } from '../src/web/policy-source-evidence';
import fixture from './fixtures/gazette/qualification-part-ii-en.json';
import boundFixture from './fixtures/gazette/qualification-part-ii-en-bound.json';
import {
  buildGazetteNativeOccurrenceBinding, type GazetteIndependentManifest, type GazetteNativeOccurrenceBinding,
  type GazetteObservedIdExport,
} from '../services/gazette/qualification';

const root = fileURLToPath(new URL('..', import.meta.url));
const script = 'scripts/gazette-qualification-preflight.ts';
const hostedStop = { hosted: 'STOP', hostedAuthorized: false };
type BoundPacket = {
  manifest: GazetteIndependentManifest;
  observedExport: GazetteObservedIdExport;
  receipt: GazetteNativeOccurrenceBinding;
};
const boundPacket = () => structuredClone(boundFixture.input) as unknown as BoundPacket;
let directory: string;
let files: { manifest: string; observed: string; receipt: string };

function cli(args = ['--manifest', files.manifest, '--observed', files.observed, '--receipt', files.receipt]) {
  const result = spawnSync(process.env.CIVICSIGNAL_BUN_BINARY ?? 'bun', ['--no-env-file', script, ...args], {
    cwd: root,
    encoding: 'utf8',
    env: { PATH: process.env.PATH },
    timeout: 5_000,
  });
  if (result.error) throw result.error;
  expect(result.stderr).toBe('');
  return result;
}

describe('Gazette qualification preflight CLI', () => {
  beforeEach(() => {
    directory = mkdtempSync(join(root, '.gazette-preflight-test-'));
    files = {
      manifest: join(directory, 'manifest.json'),
      observed: join(directory, 'observed.json'),
      receipt: join(directory, 'receipt.json'),
    };
    writeFileSync(files.manifest, JSON.stringify(fixture.input.manifest));
    writeFileSync(files.observed, JSON.stringify(fixture.input.observedExport));
    writeFileSync(files.receipt, JSON.stringify(fixture.input.receipt));
  });

  afterEach(() => {
    rmSync(directory, { recursive: true });
  });

  it('gives an evidence-only GO for the split synthetic fixture without modifying or exposing input', () => {
    const paths = Object.values(files);
    const before = paths.map(path => readFileSync(path));
    const result = cli([
      '--manifest', relative(root, files.manifest),
      '--observed', relative(root, files.observed),
      '--receipt', relative(root, files.receipt),
    ]);
    expect(result.status).toBe(0);
    expect(JSON.parse(result.stdout)).toEqual({
      ...hostedStop,
      scope: { type: 'qualification', sourceId: 'gazette-part-ii', jobId: 'gazette.refresh', partition: 'regular', language: 'en' },
      localEvidence: 'GO',
      state: 'complete-local-replay',
      basis: 'synthetic-fixture',
      counts: { official: 2, observed: 2, missing: 0, unexpected: 0 },
      window: fixture.input.manifest.window,
      reasonCodes: [],
      requiredHostedArtifacts: [
        'independent-official-manifest', 'language-specific-observed-export', 'language-specific-scheduled-receipts',
      ],
    });
    for (const hidden of [
      ...paths, fixture.input.manifest.artifactId, fixture.input.observedExport.artifactId,
      fixture.input.receipt.runId, fixture.input.receipt.manifestSha256, fixture.input.receipt.observedExportSha256,
      ...fixture.input.observedExport.recordIds,
    ]) {
      expect(result.stdout).not.toContain(hidden);
    }
    expect(paths.map(path => readFileSync(path))).toEqual(before);
    expect(readdirSync(directory).sort()).toEqual(['manifest.json', 'observed.json', 'receipt.json']);
  });

  it('reports missing official IDs for a digest-bound reduction of the synthetic export', () => {
    const observed = { ...fixture.input.observedExport, recordIds: fixture.input.observedExport.recordIds.slice(0, 1) };
    const receipt = {
      ...fixture.input.receipt,
      observedExportSha256: createHash('sha256').update(canonicalJson(observed)).digest('hex'),
    };
    writeFileSync(files.observed, JSON.stringify(observed));
    writeFileSync(files.receipt, JSON.stringify(receipt));
    const result = cli();
    expect(result.status).toBe(1);
    expect(JSON.parse(result.stdout)).toMatchObject({
      ...hostedStop,
      localEvidence: 'STOP',
      state: 'missing-records',
      counts: { official: 2, observed: 1, missing: 1, unexpected: 0 },
      reasonCodes: ['missing-official-records'],
    });
  });

  it('reports mismatched evidence without counts when an export changes after the receipt', () => {
    writeFileSync(files.observed, JSON.stringify({
      ...fixture.input.observedExport, recordIds: fixture.input.observedExport.recordIds.slice(0, 1),
    }));
    const result = cli();
    expect(result.status).toBe(1);
    expect(JSON.parse(result.stdout)).toMatchObject({
      ...hostedStop, localEvidence: 'STOP', state: 'mismatched',
      counts: null, reasonCodes: ['receipt-observed-export-digest-mismatch'],
    });
  });

  it('reports a missing receipt file as unavailable evidence', () => {
    unlinkSync(files.receipt);
    const result = cli();
    expect(result.status).toBe(1);
    expect(JSON.parse(result.stdout)).toMatchObject({
      ...hostedStop, localEvidence: 'STOP', state: 'unavailable',
      counts: null, reasonCodes: ['receipt-unavailable'],
    });
  });

  it.each([
    ['scheduled', { ...fixture.input.receipt, kind: 'scheduled' }],
    ['native-shaped', { status: 'complete', instanceId: fixture.input.receipt.runId, editions: [] }],
  ])('does not accept a %s receipt as local', (_kind, receipt) => {
    writeFileSync(files.receipt, JSON.stringify(receipt));
    const result = cli();
    expect(result.status).toBe(1);
    expect(JSON.parse(result.stdout)).toMatchObject({
      ...hostedStop, localEvidence: 'STOP', state: 'mismatched', counts: null, reasonCodes: ['invalid-receipt'],
    });
  });

  it('requires all three flags and rejects extra or repeated flags without echoing their values', () => {
    const partial = ['--manifest', files.manifest, '--observed', files.observed];
    const complete = [...partial, '--receipt', files.receipt];
    for (const args of [partial, [...complete, '--receipt', files.receipt], [...complete, '--promote']]) {
      const result = cli(args);
      expect(result.status).toBe(2);
      expect(JSON.parse(result.stdout)).toMatchObject({
        ...hostedStop, localEvidence: 'STOP', error: { usage: expect.stringContaining('--receipt <file>') },
      });
      expect(result.stdout).not.toContain(directory);
    }
  });

  it.each(['https://invalid.example/manifest.json', 'file:///manifest.json', '//example/manifest.json', '../manifest.json', '-'])(
    'rejects unsafe path %s without opening it',
    path => {
      const result = cli(['--manifest', path, '--observed', files.observed, '--receipt', files.receipt]);
      expect(result.status).toBe(2);
      expect(JSON.parse(result.stdout)).toMatchObject({
        ...hostedStop, localEvidence: 'STOP', error: { input: 'manifest', code: 'unsafe-path' },
      });
    },
  );

  it('rejects directories, symlinks, hard links and a FIFO', () => {
    const symlink = join(directory, 'symlink.json');
    const hardlink = join(directory, 'hardlink.json');
    const fifo = join(directory, 'pipe.json');
    const dirlink = join(directory, 'dirlink');
    symlinkSync(files.receipt, symlink);
    symlinkSync(directory, dirlink);
    linkSync(files.receipt, hardlink);
    expect(spawnSync('mkfifo', [fifo], { cwd: root }).status).toBe(0);
    for (const [path, code] of [
      [directory, 'not-regular-file'],
      [symlink, 'not-regular-file'],
      [hardlink, 'not-regular-file'],
      [fifo, 'not-regular-file'],
      [join(dirlink, 'receipt.json'), 'unsafe-path'],
    ]) {
      const result = cli(['--manifest', files.manifest, '--observed', files.observed, '--receipt', path]);
      expect(result.status).toBe(2);
      expect(JSON.parse(result.stdout)).toMatchObject({
        ...hostedStop, localEvidence: 'STOP', error: { input: 'receipt', code },
      });
    }
  });

  it.each([
    ['malformed JSON', '{"sensitive-payload":', 'invalid-json'],
    ['malformed UTF-8', Buffer.from([0x22, 0xff, 0x22]), 'invalid-json'],
    ['oversized input', ' '.repeat(512 * 1024 + 1), 'too-large'],
  ])('fails closed for %s without echoing payloads or paths', (_kind, contents, code) => {
    writeFileSync(files.observed, contents);
    const result = cli();
    expect(result.status).toBe(2);
    expect(JSON.parse(result.stdout)).toMatchObject({
      ...hostedStop, localEvidence: 'STOP', error: { input: 'observedExport', code },
    });
    expect(result.stdout).not.toContain(directory);
    expect(result.stdout).not.toContain('sensitive-payload');
  });
});

describe('Gazette qualification preflight CLI native occurrence binding', () => {
  beforeEach(() => {
    directory = mkdtempSync(join(root, '.gazette-preflight-test-'));
    files = {
      manifest: join(directory, 'manifest.json'),
      observed: join(directory, 'observed.json'),
      receipt: join(directory, 'receipt.json'),
    };
    const input = boundPacket();
    writeFileSync(files.manifest, JSON.stringify(input.manifest));
    writeFileSync(files.observed, JSON.stringify(input.observedExport));
    writeFileSync(files.receipt, JSON.stringify(input.receipt));
  });

  afterEach(() => {
    rmSync(directory, { recursive: true });
  });

  it('accepts a fully bound synthetic native-occurrence packet while keeping hosted STOP', () => {
    const paths = Object.values(files);
    const before = paths.map(path => readFileSync(path));
    const result = cli();
    expect(result.status).toBe(0);
    expect(JSON.parse(result.stdout)).toEqual({
      ...hostedStop,
      scope: { type: 'qualification', sourceId: 'gazette-part-ii', jobId: 'gazette.refresh', partition: 'regular', language: 'en' },
      localEvidence: 'GO',
      state: 'complete-native-binding',
      basis: 'synthetic-fixture',
      counts: { official: 2, observed: 2, missing: 0, unexpected: 0 },
      window: boundFixture.input.manifest.window,
      reasonCodes: [],
      requiredHostedArtifacts: [
        'independent-official-manifest', 'language-specific-observed-export', 'language-specific-scheduled-receipts',
      ],
    });
    for (const hidden of [
      ...paths, boundFixture.input.manifest.artifactId, boundFixture.input.observedExport.artifactId,
      boundFixture.input.receipt.artifactId, boundFixture.input.receipt.occurrence.instanceId,
      boundFixture.input.receipt.occurrence.receipt.sha256, boundFixture.input.receipt.manifest.sha256,
      boundFixture.input.receipt.observedExport.sha256, ...boundFixture.input.observedExport.recordIds,
    ]) {
      expect(result.stdout).not.toContain(hidden);
    }
    expect(paths.map(path => readFileSync(path))).toEqual(before);
    expect(readdirSync(directory).sort()).toEqual(['manifest.json', 'observed.json', 'receipt.json']);
  });

  it('reports mismatched evidence without counts when the bound issue window changes', () => {
    const input = boundPacket();
    input.receipt.window.volume += 1;
    writeFileSync(files.receipt, JSON.stringify(input.receipt));
    const result = cli();
    expect(result.status).toBe(1);
    expect(JSON.parse(result.stdout)).toMatchObject({
      ...hostedStop, localEvidence: 'STOP', state: 'mismatched', basis: null, window: null,
      counts: null, reasonCodes: ['binding-window-mismatch'],
    });
  });

  it('reports a missing observed export as unavailable for a bound packet', () => {
    unlinkSync(files.observed);
    const result = cli();
    expect(result.status).toBe(1);
    expect(JSON.parse(result.stdout)).toMatchObject({
      ...hostedStop, localEvidence: 'STOP', state: 'unavailable', counts: null, window: null,
      reasonCodes: ['observed-export-unavailable'],
    });
  });

  it('rejects a bound packet whose native receipt aliases its input and current state', async () => {
    const input = boundPacket();
    input.receipt.occurrence.nativeReceipt.inputState = structuredClone(input.receipt.occurrence.nativeReceipt.state);
    input.receipt = await buildGazetteNativeOccurrenceBinding({
      artifactId: input.receipt.artifactId,
      basis: input.receipt.basis,
      manifest: input.manifest,
      observedExport: input.observedExport,
      occurrence: {
        scheduledTime: input.receipt.occurrence.scheduledTime,
        instanceId: input.receipt.occurrence.instanceId,
        receiptKey: input.receipt.occurrence.receiptKey,
        nativeReceipt: input.receipt.occurrence.nativeReceipt,
      },
      observation: input.receipt.observation,
    });
    writeFileSync(files.receipt, JSON.stringify(input.receipt));
    const result = cli();
    expect(result.status).toBe(1);
    expect(JSON.parse(result.stdout)).toMatchObject({
      ...hostedStop, localEvidence: 'STOP', state: 'mismatched', counts: null, reasonCodes: ['aliased-evidence'],
    });
  });
});
