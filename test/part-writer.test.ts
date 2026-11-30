import { createHash } from 'node:crypto';
import { mkdtempSync, readFileSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { afterEach, describe, expect, it } from 'vitest';
import { manifestFor, writeManifest, writeParts } from '../scripts/lib/part-writer';
import { indexKey, parseManifest, SNAPSHOT_PARSER_VERSION } from '../src/ingest/snapshot-format';

const dirs: string[] = [];

function out(): string {
  const dir = mkdtempSync(join(tmpdir(), 'civicsignal-part-writer-'));
  dirs.push(dir);
  return dir;
}

afterEach(() => {
  for (const dir of dirs.splice(0)) rmSync(dir, { recursive: true, force: true });
});

const commit = 'a'.repeat(40);
const date = '2026-11-16';

/** Build a small snapshot the way `scripts/build-snapshot.ts` does. */
function build(partBytes = 40) {
  const root = out();
  const written = writeParts({
    out: root,
    commit,
    partBytes,
    lines: [`{"id":"acts-en-1","fp":"${'b'.repeat(32)}"}\n`, `{"id":"acts-en-2","fp":"${'c'.repeat(32)}"}\n`],
  });
  const entries = [
    { id: 'acts-en-1', fp: 'b'.repeat(32) },
    { id: 'acts-en-2', fp: 'c'.repeat(32) },
  ];
  const indexPath = join(root, indexKey(commit, SNAPSHOT_PARSER_VERSION));
  writeFileSync(indexPath, `${entries.map((entry) => JSON.stringify(entry)).join('\n')}\n`);
  const manifest = manifestFor({ out: root, commit, date, rows: written, partBytes, entries });
  const path = writeManifest(root, manifestEntry(manifest));
  return { root, manifest, path, entries };
}

/** The manifest without its format field, as `writeManifest` expects it. */
function manifestEntry(manifest: ReturnType<typeof manifestFor>) {
  const { format: _format, ...rest } = manifest;
  return rest;
}

describe('the local snapshot writer', () => {
  it('writes the parser identity the pinned pipeline requires', () => {
    const { manifest } = build();
    expect(manifest.parser).toBe(SNAPSHOT_PARSER_VERSION);
    expect(manifest.index.key).toBe(`snapshots/${SNAPSHOT_PARSER_VERSION}/${commit}.index.jsonl`);
    expect(manifest.index.digest).toMatch(/^[a-f0-9]{32}$/u);
    expect(manifest.index.sha256).toMatch(/^[a-f0-9]{64}$/u);
  });

  it('hashes every part and namespaces every part key', () => {
    const { manifest } = build();
    expect(manifest.rows.parts.length).toBeGreaterThan(1);
    for (const part of manifest.rows.parts) {
      expect(part.key.startsWith(`snapshots/${SNAPSHOT_PARSER_VERSION}/`)).toBe(true);
      expect(part.sha256).toMatch(/^[a-f0-9]{64}$/u);
    }
  });

  it('produces a manifest the format parser accepts', () => {
    const { path } = build();
    const parsed = parseManifest(readFileSync(path, 'utf8'));
    expect(parsed.commit).toBe(commit);
    expect(parsed.date).toBe(date);
    expect(parsed.rows.count).toBe(2);
  });

  it('hashes the index bytes that were written', () => {
    const { root, manifest } = build();
    const digestOfFile = createHash('sha256')
      .update(readFileSync(join(root, manifest.index.key)))
      .digest('hex');
    expect(manifest.index.sha256).toBe(digestOfFile);
  });
});
