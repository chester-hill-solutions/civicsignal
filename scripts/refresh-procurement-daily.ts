/**
 * Daily procurement refresh (W2-1): build the DND chain input from the
 * retained CanadaBuys archive, materialise it (local gate first; --remote
 * only on explicit request), and write a dated freshness receipt.
 *
 * Exit codes: 0 fresh (snapshot within the shared stale threshold), 3 stale, 2 step failure.
 * Lane: operator recorded exception until the hosted lane lands
 * (docs/product/procurement/DAILY-REFRESH.md).
 *
 *   bun scripts/refresh-procurement-daily.ts [--archive-date YYYY-MM-DD]
 *                                            [--remote] [--dry-run]
 */
import { spawnSync } from 'node:child_process';
import { existsSync, mkdirSync, readFileSync, readdirSync, writeFileSync } from 'node:fs';
import { join } from 'node:path';
import { PROCUREMENT_STALE_AFTER_HOURS, isProcurementStale, procurementAgeHours } from '../src/procurement/stale';

const ROOT = join(import.meta.dir, '..');
const ARCHIVE_ROOT = join(ROOT, 'data/corpus/canadabuys-procurement-links');

function etStamp(now: Date): { date: string; label: string } {
  const date = new Intl.DateTimeFormat('en-CA', { timeZone: 'America/Toronto', year: 'numeric', month: '2-digit', day: '2-digit' }).format(now);
  const time = new Intl.DateTimeFormat('en-CA', { timeZone: 'America/Toronto', hour: '2-digit', minute: '2-digit', hour12: false }).format(now);
  return { date, label: time + ' ' + date + ' America/Toronto' };
}

function latestArchiveDate(): string | null {
  if (!existsSync(ARCHIVE_ROOT)) return null;
  const dates = readdirSync(ARCHIVE_ROOT).filter(name => /^\d{4}-\d{2}-\d{2}$/.test(name)).sort();
  return dates.at(-1) ?? null;
}

interface StepRecord { name: string; ok: boolean; durationMs: number; detail?: string }

function runStep(name: string, command: string, argv: string[]): StepRecord {
  const started = Date.now();
  const result = spawnSync(command, argv, { cwd: ROOT, encoding: 'utf8', maxBuffer: 64 * 1024 * 1024 });
  const ok = result.status === 0;
  return { name, ok, durationMs: Date.now() - started,
    detail: ok ? undefined : String(result.stderr ?? result.stdout ?? '').trim().slice(-500) };
}

interface MaterializeReceipt {
  mode?: string;
  idempotent?: boolean | null;
  archive?: { sha256?: string; observedAt?: string };
  expected?: Record<string, number>;
  runs?: Array<{ counts?: Record<string, number> }>;
  lastGood?: { generation?: number } | null;
}

function main(): number {
  const argv = process.argv.slice(2);
  const dateFlag = argv.indexOf('--archive-date');
  const archiveDate = dateFlag >= 0 ? argv[dateFlag + 1] : latestArchiveDate();
  const remote = argv.includes('--remote');
  const dryRun = argv.includes('--dry-run');
  const now = new Date();
  const et = etStamp(now);
  const steps: StepRecord[] = [];
  let observedAt: string | null = null;
  let materialize: MaterializeReceipt | null = null;

  const fail = (reason: string): number => {
    console.error(JSON.stringify({ ok: false, reason, archiveDate }));
    return 2;
  };

  if (!archiveDate) return fail('no archive date argument and no dated archive under data/corpus/canadabuys-procurement-links');
  const archivePath = join(ARCHIVE_ROOT, archiveDate, 'links-modern/consolidated.json');
  if (!existsSync(archivePath)) return fail('archive not found: ' + archivePath);

  steps.push(runStep('fixture-build', 'python3', ['scripts/build-procurement-dnd-fixture.py', '--archive-date', archiveDate]));
  if (!steps.at(-1)?.ok) return finish({ exitCode: 2, steps, archiveDate, observedAt, materialize, et, remote });

  mkdirSync(join(ROOT, 'tmp/procurement'), { recursive: true });
  const tmpReceipt = join(ROOT, 'tmp/procurement/refresh-receipt-' + archiveDate + '.json');
  const matArgv = ['scripts/materialize-procurement.ts', '--archive', archivePath, '--receipt', tmpReceipt, '--twice'];
  if (remote) matArgv.push('--remote');
  if (dryRun) matArgv.push('--dry-run');
  steps.push(runStep('materialize', 'bun', matArgv));
  if (existsSync(tmpReceipt)) materialize = JSON.parse(readFileSync(tmpReceipt, 'utf8')) as MaterializeReceipt;
  observedAt = materialize?.archive?.observedAt ?? null;
  if (!observedAt) {
    const consolidated = JSON.parse(readFileSync(archivePath, 'utf8')) as { observedAt?: string };
    observedAt = consolidated.observedAt ?? null;
  }
  if (!steps.at(-1)?.ok || !observedAt) return finish({ exitCode: 2, steps, archiveDate, observedAt, materialize, et, remote });
  const ageHours = procurementAgeHours(observedAt, now);
  // Boundary on the unrounded delta: stale iff age > the shared threshold.
  return finish({ exitCode: isProcurementStale(observedAt, now) ? 3 : 0, steps, archiveDate, observedAt, materialize, et, remote, ageHours });
}

interface RefreshOutcome {
  exitCode: number; steps: StepRecord[]; archiveDate: string; observedAt: string | null;
  materialize: MaterializeReceipt | null; et: { date: string; label: string }; remote: boolean; ageHours?: number;
}

function receiptState(exitCode: number): string {
  return exitCode === 2 ? 'failed' : exitCode === 3 ? 'stale' : 'fresh';
}

function gateText(state: string): string {
  return state === 'stale' ? 'V5.3 session one BLOCKED: snapshot older than ' + PROCUREMENT_STALE_AFTER_HOURS + 'h'
    : state === 'failed' ? 'refresh failed; see steps' : 'V5.3 freshness gate satisfied';
}

function snapshotOf(outcome: RefreshOutcome) {
  return { archiveDate: outcome.archiveDate, observedAt: outcome.observedAt, archiveSha256: outcome.materialize?.archive?.sha256 ?? null };
}

function countsOf(materialize: MaterializeReceipt | null): Record<string, number> | null {
  return materialize?.runs?.at(-1)?.counts ?? null;
}

function freshnessRecord(outcome: RefreshOutcome) {
  const { steps, materialize, et, remote, ageHours } = outcome;
  const state = receiptState(outcome.exitCode);
  return {
    schemaVersion: 1,
    kind: 'procurement-freshness',
    generatedAt: new Date().toISOString(),
    generatedAtEt: et.label,
    lane: 'operator-recorded-exception',
    mode: materialize?.mode ?? (remote ? 'remote' : 'local'),
    state,
    snapshot: snapshotOf(outcome),
    ageHours: ageHours ?? null,
    staleAfterHours: PROCUREMENT_STALE_AFTER_HOURS,
    gate: gateText(state),
    expected: materialize?.expected ?? null,
    counts: countsOf(materialize),
    idempotent: materialize?.idempotent ?? null,
    lastGoodGeneration: materialize?.lastGood?.generation ?? null,
    steps,
  };
}

function finish(outcome: RefreshOutcome): number {
  const record = freshnessRecord(outcome);
  const dir = join(ROOT, 'docs/evidence', outcome.et.date);
  mkdirSync(dir, { recursive: true });
  writeFileSync(join(dir, 'procurement-freshness.json'), JSON.stringify(record, null, 2) + '\n');
  console.log(JSON.stringify({ ok: outcome.exitCode === 0, state: record.state, ageHours: record.ageHours, receipt: 'docs/evidence/' + outcome.et.date + '/procurement-freshness.json' }));
  return outcome.exitCode;
}

process.exit(main());