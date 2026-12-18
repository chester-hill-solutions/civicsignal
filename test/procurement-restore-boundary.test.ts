import { readFile, readdir } from 'node:fs/promises';
import { describe, expect, it } from 'vitest';
import { checkedTarget } from '../services/restore/protocol';
import { assertCorpusMigrationBoundary, assertCorpusRestoreBoundary } from '../src/procurement/restore-boundary';

const ROOT = new URL('..', import.meta.url);
const MIGRATIONS = new URL('migrations/', ROOT);

async function migrationFiles() {
  return (await readdir(MIGRATIONS)).filter(name => name.endsWith('.sql')).sort();
}

describe('shared-D1 restore boundary', () => {
  it('allows only an explicitly allowlisted corpus table', () => {
    expect(() => assertCorpusRestoreBoundary({
      allowlist: ['statute_sections', 'corpus_state'],
      sql: 'DELETE FROM statute_sections; DROP TABLE IF EXISTS corpus_state;',
    })).not.toThrow();
  });

  it('refuses a procurement table even when it is named in the allowlist', () => {
    expect(() => assertCorpusRestoreBoundary({
      allowlist: ['procurement_watches'],
      sql: 'DELETE FROM procurement_watches;',
    })).toThrow(/may not allowlist procurement table/);
  });

  it('refuses a destructive statement against an unlisted table', () => {
    expect(() => assertCorpusRestoreBoundary({
      allowlist: ['statute_sections'],
      sql: 'DROP TABLE hansard_speeches;',
    })).toThrow(/unlisted table/);
  });

  it('refuses an unqualified or database-wide destructive statement', () => {
    expect(() => assertCorpusRestoreBoundary({ allowlist: ['statute_sections'], sql: 'DROP TABLE;' }))
      .toThrow(/without an explicit table/);
    expect(() => assertCorpusRestoreBoundary({ allowlist: ['statute_sections'], sql: 'DROP DATABASE civicsignal;' }))
      .toThrow(/may not drop a database/);
    expect(() => assertCorpusRestoreBoundary({ allowlist: ['statute_sections'], sql: 'PRAGMA writable_schema=ON;' }))
      .toThrow(/schema directly/);
  });

  it('refuses an empty or malformed allowlist', () => {
    expect(() => assertCorpusRestoreBoundary({ allowlist: [], sql: 'DELETE FROM statute_sections;' }))
      .toThrow(/explicit, non-empty/);
    expect(() => assertCorpusRestoreBoundary({ allowlist: ['statute-sections'], sql: '' }))
      .toThrow(/Invalid table/);
  });

  it('keeps every corpus migration out of the procurement namespace', async () => {
    const files = await migrationFiles();
    const procurement = new Set([
      '0011_procurement.sql', '0012_procurement_workspace.sql', '0013_procurement_events.sql',
      '0016_procurement_generations.sql',
    ]);
    for (const file of files.filter(name => !procurement.has(name))) {
      const sql = await readFile(new URL(file, MIGRATIONS), 'utf8');
      expect(() => assertCorpusMigrationBoundary(sql), file).not.toThrow();
    }
  });

  it('keeps generation migration 0016 additive and data-preserving', async () => {
    const sql = await readFile(new URL('../migrations/0016_procurement_generations.sql', import.meta.url), 'utf8');
    expect(sql).toContain('ALTER TABLE procurement_chains ADD COLUMN generation_id TEXT');
    expect(sql).toContain('canonical_chain_id = chain_id');
    expect(sql).not.toMatch(/\b(?:DROP|TRUNCATE)\s+TABLE\s+procurement_/iu);
    expect(sql).not.toMatch(/\bDELETE\s+FROM\s+procurement_/iu);
  });

  it('cannot target the shared civicsignal D1 from the only restore path', () => {
    const target = {
      format: 1 as const, stageOnly: true as const, stageId: 'stage-audit',
      accountId: 'a'.repeat(32), d1Id: '8056b1a0-f858-4f89-a332-91f7f350eb7b',
      r2Bucket: 'audit-stage-texts', adminUrl: 'http://localhost',
    };
    expect(() => checkedTarget(target)).toThrow();
    expect(() => checkedTarget({ ...target, d1Id: 'aaaaaaaa-aaaa-4aaa-8aaa-aaaaaaaaaaaa', r2Bucket: 'civicsignal-corpus' })).toThrow();
    expect(() => checkedTarget({ ...target, stageOnly: false })).toThrow();
  });
});
