import { describe, expect, it } from 'vitest';
import { nextAction, parseStatusOutput, renderStatus, statusQuery, type StatusRow } from '../services/pipeline-control/scripts/status';

const row: StatusRow = {
  job: 'publications.statcan-daily', family: 'DAT-01', expected_at: Date.parse('2026-12-08T17:45:00Z'),
  status: 'complete', start_result: 'created', workflow_state: 'complete', receipt_state: 'verified',
  next_action: 'await owner receipt; confirm workflow completion', reason_code: 'start-created',
  instance_id: 'publication-statcan-daily-1796751900000',
  receipt_key: 'weekly/publication-statcan-daily/runs/publication-statcan-daily-1796751900000.json',
  starts_enabled: '1', kill_switch: '0', family_starts_enabled: 1, family_kill_switch: 0,
};

describe('operator status view', () => {
  it('renders the decision fields for the newest occurrence', () => {
    const text = renderStatus([row]);
    expect(text).toContain('expected 2026-12-08T17:45:00Z');
    expect(text).toContain('started: yes');
    expect(text).toContain('workflow state: complete');
    expect(text).toContain('receipt state: verified');
    expect(text).toContain('next action: none');
    expect(text).toContain('authority: starts_enabled=1 kill_switch=0');
  });

  const ruleCases: { name: string; patch: Partial<StatusRow>; expected: string }[] = [
    { name: 'queued/unknown', patch: { workflow_state: 'queued', receipt_state: 'unknown' },
      expected: 'await owner receipt; confirm workflow completion' },
    { name: 'complete/verified', patch: { workflow_state: 'complete', receipt_state: 'verified' }, expected: 'none' },
    { name: 'failed/absent', patch: { workflow_state: 'errored', receipt_state: 'absent' },
      expected: 'investigate the failed occurrence with the owner; backfill allowed' },
    { name: 'starting/none', patch: { status: 'starting', start_result: 'none', workflow_state: 'unknown', receipt_state: 'unknown' },
      expected: 'wait for the control plane to start it; check the authority line if it stays starting' },
  ];
  it.each(ruleCases)('next action rule: $name', ({ patch, expected }) => {
    expect(nextAction({ ...row, ...patch })).toBe(expected);
  });

  it('falls back to the recorded next action when no rule matches', () => {
    expect(nextAction({ ...row, workflow_state: 'paused', receipt_state: 'degraded', next_action: 'owner note' }))
      .toBe('owner note');
  });

  it('says no row instead of rendering an empty block', () => {
    expect(renderStatus([])).toBe('no ledger row for that family');
  });

  it('parses the cf envelope and fails closed on junk', () => {
    expect(parseStatusOutput(JSON.stringify([{ results: [row] }]))).toEqual([row]);
    expect(parseStatusOutput('not json')).toEqual([]);
    expect(parseStatusOutput(JSON.stringify([{ results: 'no' }]))).toEqual([]);
  });

  it('quotes the family in SQL', () => {
    expect(statusQuery("DAT-01' OR 1=1", 5)).toContain("DAT-01'' OR 1=1");
  });
});
