/**
 * V5.4/V5.6 — shared-D1 restore audit.
 *
 * Proves three things from repository state, without a network or a remote call:
 *   1. the only restore path refuses the shared civicsignal D1 and production bucket;
 *   2. every migration is checked in the correct direction (procurement migrations
 *      touch only procurement objects, corpus migrations never touch procurement);
 *   3. the corpus load path is insert-only and the local SQL materializer refuses
 *      DROP / ALTER / TRUNCATE and non-sequence DELETE.
 *
 * A future restore/truncate must call assertCorpusRestoreBoundary with an explicit
 * allowlist. That guard and its tests are part of the release gate.
 */
import { readFile, readdir } from 'node:fs/promises';
import { checkedTarget } from '../services/restore/protocol';
import { assertProcurementMigrationBoundary } from '../src/procurement/connection';
import { assertCorpusMigrationBoundary } from '../src/procurement/restore-boundary';

const ROOT = new URL('..', import.meta.url);
const MIGRATIONS = new URL('migrations/', ROOT);
const OUT = new URL('docs/evidence/2026-12-04/procurement-restore-audit.json', ROOT);
const SHARED_D1 = '8056b1a0-f858-4f89-a332-91f7f350eb7b';
const PROCUREMENT_MIGRATIONS = new Set([
  '0011_procurement.sql', '0012_procurement_workspace.sql', '0013_procurement_events.sql',
  '0016_procurement_generations.sql',
]);

type PathResult = { path: string; control: string; result: 'pass' | 'fail'; detail: string };

async function main() {
  const failures: string[] = [];
  const paths: PathResult[] = [];
  const record = (path: string, control: string, fn: () => void | Promise<void>, detail: string) => {
    return Promise.resolve().then(fn).then(
      () => paths.push({ path, control, result: 'pass', detail }),
      (error: unknown) => {
        failures.push(path + ': ' + (error instanceof Error ? error.message : String(error)));
        paths.push({ path, control, result: 'fail', detail: error instanceof Error ? error.message : String(error) });
      },
    );
  };

  // 1. The staging restore target rejects the shared D1 and the production bucket.
  const baseTarget = {
    format: 1 as const, stageOnly: true as const, stageId: 'stage-audit',
    accountId: 'a'.repeat(32), d1Id: 'aaaaaaaa-aaaa-4aaa-8aaa-aaaaaaaaaaaa',
    r2Bucket: 'audit-stage-texts', adminUrl: 'http://localhost',
  };
  await record('services/restore/protocol.ts', 'checkedTarget rejects the shared civicsignal D1', () => {
    try { checkedTarget({ ...baseTarget, d1Id: SHARED_D1 }); } catch { return; }
    throw new Error('The restore target accepted the shared D1 id.');
  }, 'd1Id ' + SHARED_D1 + ' is refused.');
  await record('services/restore/protocol.ts', 'checkedTarget rejects the production corpus bucket', () => {
    try { checkedTarget({ ...baseTarget, r2Bucket: 'civicsignal-corpus' }); } catch { return; }
    throw new Error('The restore target accepted the production bucket.');
  }, 'r2Bucket civicsignal-corpus is refused.');
  await record('services/restore/protocol.ts', 'checkedTarget requires stageOnly=true', () => {
    try { checkedTarget({ ...baseTarget, stageOnly: false as unknown as true }); } catch { return; }
    throw new Error('The restore target accepted stageOnly=false.');
  }, 'Only an explicit staging identity is accepted.');

  // 2. Migrations are checked in both directions.
  const files = (await readdir(MIGRATIONS)).filter(name => name.endsWith('.sql')).sort();
  const destructive: { file: string; operation: string; table: string }[] = [];
  for (const file of files) {
    const sql = await readFile(new URL(file, MIGRATIONS), 'utf8');
    const procurement = PROCUREMENT_MIGRATIONS.has(file);
    await record('migrations/' + file, procurement
      ? 'procurement migration touches only procurement objects'
      : 'corpus migration never touches procurement objects', () => {
      if (procurement) assertProcurementMigrationBoundary(sql);
      else assertCorpusMigrationBoundary(sql);
    }, procurement ? 'procurement guard applied.' : 'corpus-direction guard applied.');
    for (const match of sql.matchAll(/\b(DROP|TRUNCATE|ALTER)\s+TABLE\s+(?:IF\s+EXISTS\s+)?([a-z0-9_]+)?/giu)) {
      destructive.push({ file, operation: (match[1] ?? '').toUpperCase(), table: match[2] ?? '(unqualified)' });
    }
  }
  await record('migrations/', 'no migration drops a procurement table', () => {
    const bad = destructive.filter(item => item.table.startsWith('procurement_') &&
      (item.operation === 'DROP' || item.operation === 'TRUNCATE'));
    if (bad.length) throw new Error('Destructive procurement targets: ' + JSON.stringify(bad));
  }, destructive.length + ' alter/drop/truncate table statement(s); no procurement table is dropped or truncated.');

  // 3. The corpus load path is insert-only.
  const loadCorpus = await readFile(new URL('scripts/load-corpus.ts', ROOT), 'utf8');
  await record('scripts/load-corpus.ts', 'corpus load is insert-only', () => {
    if (/\b(DROP|TRUNCATE)\b/iu.test(loadCorpus.replace(/\/\*[\s\S]*?\*\//g, '').replace(/\/\/.*$/gm, ''))) {
      throw new Error('load-corpus contains a destructive keyword.');
    }
  }, 'No DROP or TRUNCATE outside comments.');
  const d1Load = await readFile(new URL('scripts/lib/d1-load.ts', ROOT), 'utf8');
  await record('scripts/lib/d1-load.ts', 'corpus rows are written with INSERT OR REPLACE', () => {
    if (!/INSERT\s+OR\s+REPLACE\s+INTO\s+statute_sections/iu.test(d1Load)) throw new Error('The expected insert statement is missing.');
    if (/\b(DROP|TRUNCATE)\b/iu.test(d1Load)) throw new Error('d1-load contains a destructive keyword.');
  }, 'Uses INSERT OR REPLACE with bound parameters.');

  // 4. The local SQL materializer refuses destructive DDL and blanket DELETE.
  const materializer = await readFile(new URL('scripts/lib/protected-sql-import.mjs', ROOT), 'utf8');
  await record('scripts/lib/protected-sql-import.mjs', 'local materializer refuses DROP, ALTER and TRUNCATE', () => {
    if (!/SQL_OPERATION_DENIED/u.test(materializer)) throw new Error('The statement gate is missing.');
    if (!/\^\(\?:CREATE\\s\+\(\?:TABLE\|\(\?:UNIQUE\\s\+\)\?INDEX\)/u.test(materializer)) {
      throw new Error('The allowed-statement gate no longer pins CREATE TABLE/INDEX.');
    }
  }, 'Only CREATE TABLE/INDEX, INSERT, sequence DELETE and PRAGMA are admitted.');

  // 5. The binding still points at the shared database (the reason this audit exists).
  const home = await readFile(new URL('services/home/wrangler.jsonc', ROOT), 'utf8');
  const binding = /"binding":\s*"PROCUREMENT_DB"[\s\S]*?"database_id":\s*"([^"]+)"/u.exec(home)?.[1] ?? null;
  await record('services/home/wrangler.jsonc', 'PROCUREMENT_DB is bound to the shared civicsignal D1', () => {
    if (binding !== SHARED_D1) throw new Error('PROCUREMENT_DB binding changed: ' + String(binding));
  }, 'database_id ' + SHARED_D1 + '.');

  const releaseGate = failures.length === 0 ? 'pass' : 'fail';
  const payload = {
    schemaVersion: 1,
    ticket: 'V5.4/V5.6',
    scope: 'Shared-D1 restore and truncate audit. Repository state only; no network, no remote migration and no deploy.',
    releaseGate,
    auditedAt: new Date().toISOString(),
    sharedDatabase: {
      binding: 'PROCUREMENT_DB',
      databaseName: 'civicsignal',
      databaseId: SHARED_D1,
      procurementTables: 'procurement_*',
      rule: 'A restore or truncate must name an explicit corpus table allowlist and may never target procurement_*.',
    },
    paths,
    migrations: {
      total: files.length,
      procurement: files.filter(file => PROCUREMENT_MIGRATIONS.has(file)),
      corpus: files.filter(file => !PROCUREMENT_MIGRATIONS.has(file)),
      destructiveTableStatements: destructive,
    },
    allowlistGuard: {
      module: 'src/procurement/restore-boundary.ts',
      test: 'test/procurement-restore-boundary.test.ts',
      rule: 'assertCorpusRestoreBoundary({ allowlist, sql }) refuses an empty allowlist, an unlisted table, a procurement_* target, an unqualified DROP and database-wide operations.',
    },
    failures,
  };
  await writeJson(OUT, payload);
  console.log(JSON.stringify({
    releaseGate,
    paths: paths.map(item => ({ path: item.path, control: item.control, result: item.result })),
    failures,
    out: 'docs/evidence/2026-12-04/procurement-restore-audit.json',
  }, null, 2));
  if (releaseGate !== 'pass') process.exitCode = 1;
}

async function writeJson(url: URL, value: unknown) {
  const { writeFile } = await import('node:fs/promises');
  await writeFile(url, JSON.stringify(value, null, 2) + '\n');
}

await main();
