#!/usr/bin/env bun
/**
 * One-family operator view of the pipeline-control ledger.
 *
 *     bun services/pipeline-control/scripts/status.ts --family DAT-01
 *
 * Strictly read-only: one SELECT through `cf d1 query`, no wrangler, no writes.
 * It answers, for the newest occurrences of a family: when the occurrence was
 * expected, whether the control plane started it, the recorded Workflow and
 * receipt states, and what an operator should do next. The flags line shows
 * every gate that decides a start, so "why did it not start" is answered in the
 * same view.
 */
import { execFileSync } from 'node:child_process';
import { expectedTimes } from '../ledger';

/** pipeline-control D1 database (services/pipeline-control/wrangler.jsonc). */
export const STATUS_DATABASE_ID = '5e5fc4d7-2e83-4059-b163-69698e2b5af4';
const ACCOUNT_ID = process.env.CLOUDFLARE_ACCOUNT_ID ?? 'ad5ec479b9a421faa2ed06c3d1c2b23a';

export interface StatusRow {
  job: string;
  family: string;
  expected_at: number;
  status: string;
  start_result: string;
  workflow_state: string;
  receipt_state: string;
  next_action: string | null;
  reason_code: string | null;
  instance_id: string;
  receipt_key: string | null;
  starts_enabled: string | null;
  kill_switch: string | null;
  family_starts_enabled: number | null;
  family_kill_switch: number | null;
}

export const STATUS_COLUMNS = `r.job, r.family, r.expected_at, r.status, r.start_result,
  r.workflow_state, r.receipt_state, r.next_action, r.reason_code, r.instance_id,
  r.receipt_key,
  (SELECT value FROM pipeline_flags WHERE name = 'starts_enabled') AS starts_enabled,
  (SELECT value FROM pipeline_flags WHERE name = 'kill_switch') AS kill_switch,
  (SELECT starts_enabled FROM family_flags WHERE family = r.family) AS family_starts_enabled,
  (SELECT kill_switch FROM family_flags WHERE family = r.family) AS family_kill_switch`;

export function statusQuery(family: string, limit: number): string {
  return `SELECT ${STATUS_COLUMNS} FROM pipeline_runs r WHERE r.family = '${family.replaceAll("'", "''")}'
    ORDER BY r.expected_at DESC LIMIT ${Math.max(1, Math.trunc(limit))}`;
}

export function statusArgs(family: string, limit: number, database = STATUS_DATABASE_ID): string[] {
  return ['d1', 'query', database, '--sql', statusQuery(family, limit)];
}

/** Rows from the cf JSON envelope, or an empty list when it is unreadable. */
export function parseStatusOutput(output: string): StatusRow[] {
  let parsed: unknown;
  try {
    parsed = JSON.parse(output.replace(/\u001b\[[0-9;]*m/gu, ''));
  } catch {
    return [];
  }
  const first = Array.isArray(parsed) ? parsed[0] : parsed;
  const rows = (first as { results?: unknown } | null)?.results;
  return Array.isArray(rows) ? rows as StatusRow[] : [];
}

const startedText = (row: StatusRow) => row.start_result === 'created' ? 'yes'
  : row.start_result === 'attempted' ? 'attempted'
    : row.start_result === 'failed' ? 'no (start failed)' : 'no';

type ActionRow = Pick<StatusRow, 'status' | 'start_result' | 'workflow_state' | 'receipt_state' | 'next_action'>;

/** Ordered operator rules. The first matching rule wins, so the terminal
 * success is decided before the generic "still waiting" fallback. */
export const NEXT_ACTION_RULES: ReadonlyArray<{ when: string; match: (row: ActionRow) => boolean; action: string }> = [
  { when: 'workflow complete and receipt verified',
    match: row => row.workflow_state === 'complete' && row.receipt_state === 'verified',
    action: 'none' },
  { when: 'workflow failed or receipt terminal-absent',
    match: row => ['errored', 'terminated'].includes(row.workflow_state) || row.receipt_state === 'absent',
    action: 'investigate the failed occurrence with the owner; backfill allowed' },
  { when: 'occurrence claimed but not started',
    match: row => row.status === 'starting' && row.start_result === 'none',
    action: 'wait for the control plane to start it; check the authority line if it stays starting' },
  { when: 'started, workflow or receipt not yet classified',
    match: row => ['queued', 'unknown', 'running', 'waiting'].includes(row.workflow_state) || row.receipt_state === 'unknown',
    action: 'await owner receipt; confirm workflow completion' },
];

export function nextAction(row: ActionRow): string {
  return NEXT_ACTION_RULES.find(rule => rule.match(row))?.action ?? row.next_action ?? 'none recorded';
}

/** The operator-facing block. Text, not colour: every state is spelled out. */
export function renderStatus(rows: StatusRow[]): string {
  if (rows.length === 0) return 'no ledger row for that family';
  const lines: string[] = [];
  const head = rows[0] as StatusRow;
  lines.push(`family ${head.family} · ${rows.length} occurrence(s), newest first`);
  lines.push(`authority: starts_enabled=${head.starts_enabled ?? 'absent'} kill_switch=${head.kill_switch ?? 'absent'}`
    + ` · family[${head.family}] starts_enabled=${head.family_starts_enabled ?? 'absent'} kill_switch=${head.family_kill_switch ?? 'absent'}`);
  for (const row of rows) {
    const times = expectedTimes(row.expected_at);
    lines.push('');
    lines.push(`${row.job} · expected ${times.utc} (${times.local})`);
    lines.push(`  started: ${startedText(row)} (status=${row.status}, start_result=${row.start_result})`);
    lines.push(`  workflow state: ${row.workflow_state}`);
    lines.push(`  receipt state: ${row.receipt_state}`);
    lines.push(`  next action: ${nextAction(row)}`);
    lines.push(`  instance: ${row.instance_id}`);
    lines.push(`  receipt: ${row.receipt_key ?? 'none'}`);
    if (row.reason_code) lines.push(`  reason code: ${row.reason_code}`);
  }
  return lines.join('\n');
}

export function readStatusOutput(family: string, limit: number): string {
  return execFileSync('cf', statusArgs(family, limit), {
    encoding: 'utf8',
    env: { ...process.env, CLOUDFLARE_ACCOUNT_ID: ACCOUNT_ID },
  });
}

function argument(name: string): string | undefined {
  const index = process.argv.indexOf(name);
  return index > 0 ? process.argv[index + 1] : undefined;
}

if (import.meta.main) {
  const family = argument('--family');
  if (!family) {
    console.error('usage: bun services/pipeline-control/scripts/status.ts --family <FAMILY> [--limit N]');
    process.exitCode = 2;
  } else {
    const limit = Number(argument('--limit') ?? 5);
    let rows: StatusRow[] = [];
    try {
      rows = parseStatusOutput(readStatusOutput(family, Number.isFinite(limit) ? limit : 5));
    } catch (error) {
      console.error(`status: ${error instanceof Error ? error.message : String(error)}`);
    }
    console.log(renderStatus(rows));
    process.exitCode = rows.length === 0 ? 1 : 0;
  }
}
