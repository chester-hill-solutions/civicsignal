import { readFileSync } from 'node:fs';
import { describe, expect, it } from 'vitest';

const route = readFileSync(new URL('../services/home/app/routes/policy-saved-brief.tsx', import.meta.url), 'utf8');
const core = readFileSync(new URL('../src/web/policy-brief-share.server.ts', import.meta.url), 'utf8');

describe('saved brief share runtime defaults adapter', () => {
  it('reads platform defaults first and uses them as the workspace seed', () => {
    const platformReadAt = route.indexOf("const platformDefaults = await settings.getDocument({ group: 'brief-sharing', scope: { type: 'platform' }, key: 'defaults' }");
    const workspaceReadAt = route.indexOf('const workspaceDefaults = await settings.getDocument({');
    expect(platformReadAt).toBeGreaterThanOrEqual(0);
    expect(workspaceReadAt).toBeGreaterThan(platformReadAt);

    const workspaceRead = route.slice(workspaceReadAt, route.indexOf('const [shares,', workspaceReadAt));
    expect(workspaceRead).toContain("group: 'brief-sharing', scope: { type: 'workspace', workspaceId: workspace.id }, key: 'defaults'");
    expect(workspaceRead).toContain('{ seed: platformDefaults.value }');
    expect(route).toContain('lifetimeDays: workspaceDefaults.value.lifetimeDays');
    expect(route).toContain('return workspaceReadError(error, headers)');
  });

  it('binds the effective lifetime as the initial value and keeps only the two permitted choices', () => {
    expect(route).toContain('defaultValue={String(lifetimeDays)}');
    const start = route.indexOf('name="lifetimeDays"');
    const lifetimeSelect = route.slice(start, route.indexOf('</NativeSelect>', start));
    expect([...lifetimeSelect.matchAll(/<option value="(\d+)">/gu)].map(match => match[1])).toEqual(['7', '30']);
  });

  it('keeps the existing internal and external capability checks and core lifetime guard', () => {
    expect(route).toContain("access.hasCapability({ workspaceId: workspace.id, userId: user.id }, 'workspace.brief.publish.internal')");
    expect(route).toContain("access.hasCapability({ workspaceId: workspace.id, userId: user.id }, 'workspace.brief.publish.external')");
    expect(route).toContain('const canPublish = canPublishInternal || canPublishExternal');
    expect(core).toContain("'workspace.brief.publish.external' : 'workspace.brief.publish.internal'");
    expect(core).toContain('const fixedLifetimes = new Set([7, 30])');
    expect(core).toContain('if (!fixedLifetimes.has(input.lifetimeDays)');
  });
});
