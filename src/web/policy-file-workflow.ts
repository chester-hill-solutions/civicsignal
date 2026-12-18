/**
 * Shared policy-file event workflow shapes and keys.
 *
 * This module is client-safe (types and pure helpers only); the D1 store lives
 * in policy-file-workflow.server.ts and must never be imported by UI modules.
 */

export type PolicyWorkflowAction = 'assign' | 'resolve' | 'reopen';
export type PolicyWorkflowMember = { userId: string; name: string };
export type PolicyWorkflowPerson = { userId: string; name: string; eligible: boolean };
export type PolicyWorkflowHistoryEntry = {
  sequence: number; action: PolicyWorkflowAction; actor: PolicyWorkflowMember; createdAt: string;
  assignee: PolicyWorkflowPerson | null; backup: PolicyWorkflowPerson | null;
  dueDate: string | null; outcome: string | null;
};
export type PolicyEventWorkflowState = {
  eventId: string; position: number; status: 'open' | 'resolved';
  assignee: PolicyWorkflowPerson | null; backup: PolicyWorkflowPerson | null; dueDate: string | null;
  resolved: { outcome: string; actor: PolicyWorkflowMember; createdAt: string } | null;
  history: PolicyWorkflowHistoryEntry[]; historyTruncated: boolean;
};
export type PolicyWorkflowReadResult = { available: boolean; states: Record<string, PolicyEventWorkflowState> };
export type PolicyWorkflowRef = { fileId: string; eventId: string; position: number };

export function policyEventWorkflowKey(fileId: string, position: number): string {
  return `${fileId}:${position}`;
}