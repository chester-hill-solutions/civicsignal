import { describe, expect, it } from 'vitest';
import { policyEventWorkflowKey } from '../src/web/policy-file-workflow.server';

describe('policy-file event workflow keys', () => {
  it('keys states deterministically by file id and event position', () => {
    expect(policyEventWorkflowKey('policy-file-a', 1)).toBe('policy-file-a:1');
    expect(policyEventWorkflowKey('policy-file-a', 12)).toBe('policy-file-a:12');
    expect(policyEventWorkflowKey('policy-file-a', 1)).not.toBe(policyEventWorkflowKey('policy-file-a', 2));
    expect(policyEventWorkflowKey('policy-file-a', 1)).not.toBe(policyEventWorkflowKey('policy-file-b', 1));
  });
});
