import type { ProcurementDatabase } from './store';

/**
 * The procurement tables share the civicsignal D1 database.
 *
 * Two isolation rules follow, and are tested in `test/procurement-connection.test.ts`:
 *
 * 1. Every procurement table is in the `procurement_` namespace; procurement
 *    indexes use `idx_procurement_`.
 * 2. Migration 0011 may create only procurement tables/indexes and may not
 *    DROP, ALTER or DELETE a corpus table.
 *
 * A corpus restore or truncate must use an explicit corpus table allowlist. A
 * blanket drop/truncate of the shared database would take procurement with it.
 */

export const PROCUREMENT_TABLE_PREFIX = 'procurement_';
export const PROCUREMENT_INDEX_PREFIX = 'idx_procurement_';

export const PROCUREMENT_TABLES = [
  'procurement_sources',
  'procurement_chains',
  'procurement_chain_roles',
  'procurement_chain_editions',
  'procurement_chain_changes',
  'procurement_chain_awards',
  'procurement_chain_proactive',
  'procurement_watches',
  'procurement_review_state',
  'procurement_events',
  'procurement_briefs',
  'procurement_materialization',
  'procurement_generations',
] as const;

export type ProcurementStoreStatus = {
  ready: boolean;
  tables: string[];
  missing: string[];
};

export async function procurementStoreStatus(db: ProcurementDatabase): Promise<ProcurementStoreStatus> {
  const result = await db.prepare(`SELECT name FROM sqlite_master
    WHERE type='table' AND name LIKE '${PROCUREMENT_TABLE_PREFIX}%' ORDER BY name`).all<{ name: string }>();
  const tables = result.results.map(row => String(row.name));
  const missing = PROCUREMENT_TABLES.filter(table => !tables.includes(table));
  return { ready: missing.length === 0, tables, missing };
}

export function assertProcurementMigrationBoundary(sql: string): void {
  const body = sql.replace(/--.*$/gm, '').replace(/\/\*[\s\S]*?\*\//g, '');
  for (const match of body.matchAll(/CREATE\s+TABLE\s+(?:IF\s+NOT\s+EXISTS\s+)?([a-z0-9_]+)/gi)) {
    const name = match[1];
    if (!name || !name.startsWith(PROCUREMENT_TABLE_PREFIX)) {
      throw new Error(`Procurement migration may not create non-procurement table ${name}.`);
    }
  }
  for (const match of body.matchAll(/CREATE\s+(?:UNIQUE\s+)?INDEX\s+(?:IF\s+NOT\s+EXISTS\s+)?([a-z0-9_]+)/gi)) {
    const name = match[1];
    if (!name || !name.startsWith(PROCUREMENT_INDEX_PREFIX)) {
      throw new Error(`Procurement migration may not create non-procurement index ${name}.`);
    }
  }
  for (const match of body.matchAll(/(?:DROP|ALTER)\s+TABLE\s+(?:IF\s+EXISTS\s+)?([a-z0-9_]+)/gi)) {
    const name = match[1];
    if (!name || !name.startsWith(PROCUREMENT_TABLE_PREFIX)) {
      throw new Error(`Procurement migration may not alter or drop corpus table ${name}.`);
    }
  }
  for (const match of body.matchAll(/DELETE\s+FROM\s+([a-z0-9_]+)/gi)) {
    const name = match[1];
    if (!name || !name.startsWith(PROCUREMENT_TABLE_PREFIX)) {
      throw new Error(`Procurement migration may not delete from corpus table ${name}.`);
    }
  }
}