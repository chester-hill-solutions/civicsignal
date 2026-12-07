import { describe, expect, it } from 'vitest';
import {
  classifyHeartbeat, heartbeatArgs, heartbeatExitCode, HEARTBEAT_DATABASE_ID, HEARTBEAT_QUERY, parseHeartbeatOutput,
} from '../scripts/check-pipeline-heartbeat';
import { HEARTBEAT_STALE_MINUTES } from '../src/admin/pipeline-ledger';

const NOW = Date.parse('2026-12-07T12:00:00Z');
const MINUTE = 60_000;
const at = (minutesAgo: number) => NOW - minutesAgo * MINUTE;
const stored = (minutesAgo: number) => ({ at: at(minutesAgo), tick_count: 7, script_name: 'civicsignal-stage-pipeline-control' });
const iso = (ms: number) => new Date(ms).toISOString();

describe('pipeline heartbeat dead-man check', () => {
  it('parses the cf D1 envelope into the newest heartbeat row', () => {
    const output = JSON.stringify([{ results: [stored(5)], success: true, meta: { rows_written: 0, changed_db: false } }]);
    expect(parseHeartbeatOutput(output)).toEqual({
      at: at(5), tickCount: 7, scriptName: 'civicsignal-stage-pipeline-control',
    });
  });

  it('parses plain row arrays and result wrappers', () => {
    expect(parseHeartbeatOutput(JSON.stringify([stored(3)]))).toMatchObject({ at: at(3), tickCount: 7 });
    expect(parseHeartbeatOutput(JSON.stringify({ result: [{ results: [stored(4)] }] }))).toMatchObject({ at: at(4) });
    expect(parseHeartbeatOutput(JSON.stringify({ results: [stored(6)] }))).toMatchObject({ at: at(6) });
    expect(parseHeartbeatOutput(JSON.stringify([{ results: [{ at: String(at(2)), tick_count: '9' }] }])))
      .toEqual({ at: at(2), tickCount: 9, scriptName: null });
  });

  it('treats non-JSON, an empty result and a row without a usable at as unreadable', () => {
    expect(parseHeartbeatOutput('cf: command failed')).toBeNull();
    expect(parseHeartbeatOutput(JSON.stringify([{ results: [], success: true }]))).toBeNull();
    expect(parseHeartbeatOutput(JSON.stringify([{ tick_count: 3 }]))).toBeNull();
    expect(parseHeartbeatOutput(JSON.stringify([{ results: [{ at: 'not a time' }] }]))).toBeNull();
  });

  it('is not stale for a fresh heartbeat', () => {
    expect(classifyHeartbeat(parseHeartbeatOutput(JSON.stringify([stored(5)])), NOW))
      .toEqual({ at: iso(at(5)), ageMinutes: 5, stale: false });
  });

  it('is stale once the heartbeat is older than 20 minutes', () => {
    expect(HEARTBEAT_STALE_MINUTES).toBe(20);
    expect(classifyHeartbeat({ at: at(20), tickCount: 1, scriptName: null }, NOW))
      .toMatchObject({ ageMinutes: 20, stale: false });
    expect(classifyHeartbeat({ at: at(21), tickCount: 1, scriptName: null }, NOW))
      .toMatchObject({ ageMinutes: 21, stale: true });
  });

  it('is stale when there is no heartbeat', () => {
    expect(classifyHeartbeat(null, NOW)).toEqual({ at: null, ageMinutes: null, stale: true });
  });

  it('exits non-zero on stale or unreadable output and zero when fresh', () => {
    expect(heartbeatExitCode(JSON.stringify([stored(5)]), NOW)).toBe(0);
    expect(heartbeatExitCode(JSON.stringify([stored(21)]), NOW)).toBe(1);
    expect(heartbeatExitCode(JSON.stringify([{ results: [] }]), NOW)).toBe(1);
    expect(heartbeatExitCode('not json', NOW)).toBe(1);
  });

  it('reads with cf d1 query only, against the pipeline-control database', () => {
    expect(heartbeatArgs()).toEqual(['d1', 'query', HEARTBEAT_DATABASE_ID, '--sql', HEARTBEAT_QUERY]);
    expect(HEARTBEAT_DATABASE_ID).toBe('5e5fc4d7-2e83-4059-b163-69698e2b5af4');
    expect(HEARTBEAT_QUERY).toMatch(/^SELECT /u);
    expect(HEARTBEAT_QUERY).not.toMatch(/\b(INSERT|UPDATE|DELETE|DROP|ALTER|ATTACH|PRAGMA|REPLACE|CREATE)\b/iu);
  });
});
