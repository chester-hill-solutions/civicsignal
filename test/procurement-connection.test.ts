import { readFile, readdir } from 'node:fs/promises';
import { createRequire } from 'node:module';
import type { DatabaseSync as SqliteDatabase, StatementSync } from 'node:sqlite';
import { resolve } from 'node:path';
import { describe, expect, it } from 'vitest';
import { assertProcurementMigrationBoundary, procurementStoreStatus, PROCUREMENT_TABLES } from '../src/procurement/connection';
import type { ProcurementDatabase, ProcurementSqlValue, ProcurementStatement } from '../src/procurement/store';
import { admitProtectedSourceSchema } from '../scripts/lib/protected-state-schema';

const { DatabaseSync } = createRequire(import.meta.url)('node:sqlite') as { DatabaseSync: typeof SqliteDatabase };

class SqliteStatement implements ProcurementStatement {
  constructor(private readonly statement: StatementSync, private readonly values: ProcurementSqlValue[] = []) {}
  bind(...values: ProcurementSqlValue[]) { return new SqliteStatement(this.statement, values); }
  async first<T = Record<string, unknown>>() { return (this.statement.get(...this.values) ?? null) as T | null; }
  async all<T = Record<string, unknown>>() { return { results: this.statement.all(...this.values) as T[] }; }
  async run() { const result = this.statement.run(...this.values); return { meta: { changes: Number(result.changes) } }; }
}

class SqliteAdapter implements ProcurementDatabase {
  constructor(private readonly db: SqliteDatabase) {}
  prepare(sql: string) { return new SqliteStatement(this.db.prepare(sql)); }
}

async function jsonc(path: string): Promise<Record<string, unknown>> {
  const text = await readFile(new URL(path, import.meta.url), 'utf8');
  return JSON.parse(text) as Record<string, unknown>;
}

describe('procurement store connection', () => {
  it('binds PROCUREMENT_DB to the existing civicsignal D1, not a new database', async () => {
    const config = await jsonc('../services/home/wrangler.jsonc');
    const databases = config.d1_databases as Array<{ binding: string; database_name: string; database_id: string; migrations_dir?: string }>;
    const procurement = databases.find(entry => entry.binding === 'PROCUREMENT_DB');
    expect(procurement).toMatchObject({
      database_name: 'civicsignal',
      database_id: '8056b1a0-f858-4f89-a332-91f7f350eb7b',
      migrations_dir: '../../migrations',
    });
    expect(databases.filter(entry => entry.binding === 'PROCUREMENT_DB')).toHaveLength(1);
  });

  it('reports a ready local store and leaves a corpus sentinel untouched', async () => {
    const sqlite = new DatabaseSync(':memory:');
    sqlite.exec('CREATE TABLE statute_sections (id TEXT PRIMARY KEY, text TEXT);');
    sqlite.prepare('INSERT INTO statute_sections VALUES (?, ?)').run('c1', 'corpus');
    const migration = await readFile(new URL('../migrations/0011_procurement.sql', import.meta.url), 'utf8');
    const workspace = await readFile(new URL('../migrations/0012_procurement_workspace.sql', import.meta.url), 'utf8');
    const events = await readFile(new URL('../migrations/0013_procurement_events.sql', import.meta.url), 'utf8');
    const generations = await readFile(new URL('../migrations/0016_procurement_generations.sql', import.meta.url), 'utf8');
    expect(() => assertProcurementMigrationBoundary(migration)).not.toThrow();
    expect(() => assertProcurementMigrationBoundary(workspace)).not.toThrow();
    expect(() => assertProcurementMigrationBoundary(events)).not.toThrow();
    expect(() => assertProcurementMigrationBoundary(generations)).not.toThrow();
    sqlite.exec(migration);
    sqlite.exec(workspace);
    sqlite.exec(events);
    sqlite.exec(generations);
    const status = await procurementStoreStatus(new SqliteAdapter(sqlite));
    expect(status.ready).toBe(true);
    expect(status.missing).toEqual([]);
    expect(status.tables.sort()).toEqual([...PROCUREMENT_TABLES].sort());
    expect(sqlite.prepare('SELECT text FROM statute_sections WHERE id=?').get('c1')).toEqual({ text: 'corpus' });
    sqlite.close();
  });

  it('rejects a procurement migration that touches a corpus table', () => {
    expect(() => assertProcurementMigrationBoundary('DROP TABLE statute_sections;')).toThrow(/corpus table/);
    expect(() => assertProcurementMigrationBoundary('CREATE TABLE corpus_copy (id TEXT);')).toThrow(/non-procurement table/);
    expect(() => assertProcurementMigrationBoundary('DELETE FROM hansard_speeches;')).toThrow(/corpus table/);
    expect(() => assertProcurementMigrationBoundary('ALTER TABLE corpus_state ADD COLUMN x TEXT;')).toThrow(/corpus table/);
  });

  it('pins the full shared schema through the additive procurement generation migration', async () => {
    const actual = new DatabaseSync(':memory:');
    const reference = new DatabaseSync(':memory:');
    try {
      const migrations = (await readdir(resolve('migrations'))).filter(name => name.endsWith('.sql')).sort();
      for (const migration of migrations) actual.exec(await readFile(resolve('migrations', migration), 'utf8'));
      const admitted = admitProtectedSourceSchema(actual, reference, resolve('migrations'));
      expect(admitted.profile).toBe('migrations-through-0021');
      expect(admitted.inventory.objects.find(object => object.name === 'procurement_chains')?.columns
        ?.map(column => column['name'])).toContain('canonical_chain_id');
    } finally {
      actual.close();
      reference.close();
    }
  });
});
