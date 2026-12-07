#!/usr/bin/env bun
/**
 * Independent dead-man check for the pipeline-control heartbeat.
 *
 * The tick worker writes pipeline_heartbeats; this check runs OUTSIDE that
 * worker and only reads the newest row. It never imports the worker, and it is
 * strictly read-only: one SELECT through `cf d1 query`, no wrangler, no writes.
 *
 *     bun scripts/check-pipeline-heartbeat.ts
 *
 * The command was discovered with `cf cli search "execute D1 query"`
 * (`cf d1 query <database-id> --sql <sql>`; `cf schema d1 query` is the same
 * POST .../d1/database/{database_id}/query). Output is the cf JSON envelope.
 * Prints {at, ageMinutes, stale} and exits 0 only for a fresh heartbeat; a
 * stale heartbeat and an unreadable answer both exit 1.
 */
import { execFileSync } from 'node:child_process';
import { heartbeatReading } from '../src/admin/pipeline-ledger';

/** pipeline-control D1 database (services/pipeline-control/wrangler.jsonc). */
export const HEARTBEAT_DATABASE_ID = '5e5fc4d7-2e83-4059-b163-69698e2b5af4';
/** The one statement this check issues: the newest heartbeat row. */
export const HEARTBEAT_QUERY = 'SELECT at, tick_count, script_name FROM pipeline_heartbeats ORDER BY at DESC LIMIT 1';

const ACCOUNT_ID = process.env.CLOUDFLARE_ACCOUNT_ID ?? 'ad5ec479b9a421faa2ed06c3d1c2b23a';

export interface HeartbeatRow {
  at: number;
  tickCount: number | null;
  scriptName: string | null;
}

export interface HeartbeatVerdict {
  at: string | null;
  ageMinutes: number | null;
  stale: boolean;
}

function epochMs(value: unknown): number | null {
  if (typeof value === 'number') return Number.isFinite(value) ? value : null;
  if (typeof value !== 'string' || value.trim() === '') return null;
  const numeric = Number(value);
  if (Number.isFinite(numeric)) return numeric;
  const parsed = Date.parse(value);
  return Number.isFinite(parsed) ? parsed : null;
}

function countOf(value: unknown): number | null {
  if (typeof value === 'number') return Number.isFinite(value) ? value : null;
  if (typeof value === 'string' && value.trim() !== '' && Number.isFinite(Number(value))) return Number(value);
  return null;
}

/** Candidate row objects in any cf/D1 envelope: a plain row array,
 * `[{results: [...], success, meta}]`, or `{result: ...}` wrappers. */
function rowsOf(value: unknown): Array<Record<string, unknown>> {
  if (Array.isArray(value)) return value.flatMap(rowsOf);
  if (value === null || typeof value !== 'object') return [];
  const record = value as Record<string, unknown>;
  if ('at' in record) return [record];
  return ['result', 'results'].flatMap(key => (key in record ? rowsOf(record[key]) : []));
}

/** Parse cf JSON. Anything without a usable `at` is unreadable (null), never
 * a fresh heartbeat: the dead-man check fails closed. */
export function parseHeartbeatOutput(output: string): HeartbeatRow | null {
  let parsed: unknown;
  try {
    parsed = JSON.parse(output.replace(/\u001b\[[0-9;]*m/gu, ''));
  } catch {
    return null;
  }
  for (const record of rowsOf(parsed)) {
    const at = epochMs(record.at);
    if (at === null) continue;
    return {
      at,
      tickCount: countOf(record.tick_count),
      scriptName: typeof record.script_name === 'string' ? record.script_name : null,
    };
  }
  return null;
}

/** Age and staleness of the parsed row; absent or unreadable is stale. */
export function classifyHeartbeat(row: HeartbeatRow | null, now: number): HeartbeatVerdict {
  const reading = heartbeatReading(row?.at ?? null, now);
  return { at: reading.at, ageMinutes: reading.ageMinutes, stale: reading.stale };
}

/** The process exit code: 0 only when the heartbeat is fresh. */
export function heartbeatExitCode(output: string, now: number): number {
  return classifyHeartbeat(parseHeartbeatOutput(output), now).stale ? 1 : 0;
}

/** The exact read-only cf invocation, kept separate so it can be asserted. */
export function heartbeatArgs(database = HEARTBEAT_DATABASE_ID): string[] {
  return ['d1', 'query', database, '--sql', HEARTBEAT_QUERY];
}

export function readHeartbeatOutput(database = HEARTBEAT_DATABASE_ID): string {
  return execFileSync('cf', heartbeatArgs(database), {
    encoding: 'utf8',
    env: { ...process.env, CLOUDFLARE_ACCOUNT_ID: ACCOUNT_ID },
  });
}

if (import.meta.main) {
  let output = '';
  try {
    output = readHeartbeatOutput();
  } catch (error) {
    console.error(`check-pipeline-heartbeat: ${error instanceof Error ? error.message : String(error)}`);
  }
  const verdict = classifyHeartbeat(parseHeartbeatOutput(output), Date.now());
  console.log(JSON.stringify(verdict));
  process.exitCode = verdict.stale ? 1 : 0;
}
