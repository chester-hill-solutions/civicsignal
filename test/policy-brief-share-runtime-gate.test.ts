import { readFileSync } from 'node:fs';
import { describe, expect, it } from 'vitest';

const recipientRoute = readFileSync(new URL('../services/home/app/routes/policy-brief-share.tsx', import.meta.url), 'utf8');

describe('M16 internal brief-share runtime gate boundary', () => {
  it('classifies before auth, then checks current membership and typed settings before resolving content', () => {
    const classifyAt = recipientRoute.indexOf('await shares.classify(token)');
    const authAt = recipientRoute.indexOf('await workspaceRequest(env, request, url)');
    const authorizeAt = recipientRoute.indexOf('await shares.authorizeInternal(token, { userId: session.user.id })');
    const workspaceAt = recipientRoute.indexOf('await session.access.requireWorkspace({ userId: session.user.id, workspaceId: authorized.workspaceId })');
    const gateAt = recipientRoute.indexOf('const gate = await resolveRuntimeGate(session.database, env, {');
    const gateCheckAt = recipientRoute.indexOf("if (!gate.features['workspace.brief'].allowed)");
    const resolveAt = recipientRoute.indexOf('await shares.resolve(token, { userId: session.user.id })');

    expect([classifyAt, authAt, authorizeAt, workspaceAt, gateAt, gateCheckAt, resolveAt]
      .every(position => position >= 0)).toBe(true);
    expect(classifyAt).toBeLessThan(authAt);
    expect(authAt).toBeLessThan(authorizeAt);
    expect(authorizeAt).toBeLessThan(workspaceAt);
    expect(workspaceAt).toBeLessThan(gateAt);
    expect(gateAt).toBeLessThan(gateCheckAt);
    expect(gateCheckAt).toBeLessThan(resolveAt);
    expect(recipientRoute).toContain('role: workspace.role');
    expect(recipientRoute).toContain('canWritePolicy: workspace.canWritePolicy');
    expect(recipientRoute).toContain('canManageMembers: workspace.canManageMembers');
    expect(recipientRoute).toContain('session.database');
    expect(recipientRoute).not.toContain('workspaceFeatureAllowed');
  });

  it('keeps external shares on their locked public projection without an internal gate or auth', () => {
    const externalBranch = recipientRoute.slice(recipientRoute.indexOf("if (audience === 'external')"), recipientRoute.indexOf('let session;'));
    expect(externalBranch).toContain('await shares.resolve(token)');
    expect(externalBranch).not.toContain('workspaceRequest');
    expect(externalBranch).not.toContain('authorizeInternal');
    expect(externalBranch).not.toContain('resolveRuntimeGate');
  });
});
