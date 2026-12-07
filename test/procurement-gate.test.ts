import { describe, expect, it } from 'vitest';
import { procurementGateHref, procurementGateReturnTarget, procurementWorkspaceHref, safeProcurementReturnTo } from '../src/procurement/gate';

describe('procurement gate handoff', () => {
  it('preserves the exact record and anchor through the sign-in entry', () => {
    const returnTo = '/en/record/pchain%3Aw0107-275641#c4';
    const href = procurementGateHref('watch', returnTo);
    const url = new URL(href, 'https://civicsignal.test');
    expect(url.pathname).toBe('/procurement');
    expect(url.searchParams.get('intent')).toBe('watch');
    expect(url.searchParams.get('returnTo')).toBe(returnTo);
  });

  it('rejects external and control-character return targets', () => {
    expect(safeProcurementReturnTo('https://evil.test')).toBeNull();
    expect(safeProcurementReturnTo('//evil.test')).toBeNull();
    expect(safeProcurementReturnTo('/en/record/x\n')).toBeNull();
    expect(safeProcurementReturnTo('/fr/record/x#watch')).toBe('/fr/record/x#watch');
  });

  it('recovers the record anchor a procurement gate is holding for "Not now"', () => {
    const returnTo = '/en/record/pchain%3Aw0107-275641#c4';
    const gate = procurementGateHref('watch', returnTo);
    expect(procurementGateReturnTarget(gate)).toBe(returnTo);
    expect(procurementGateReturnTarget('/workspaces/ws1/procurement')).toBeNull();
    expect(procurementGateReturnTarget('/procurement?intent=watch&returnTo=' + encodeURIComponent('https://evil.test'))).toBeNull();
  });

  it('maps each intent to its gated workspace view', () => {
    expect(procurementWorkspaceHref('ws 1', 'watch')).toBe('/workspaces/ws%201/procurement');
    expect(procurementWorkspaceHref('ws1', 'alerts')).toBe('/workspaces/ws1/procurement/alerts');
    expect(procurementWorkspaceHref('ws1', 'organization-watch')).toBe('/workspaces/ws1/procurement/organization');
    expect(procurementWorkspaceHref('ws1', 'brief-create')).toBe('/workspaces/ws1/procurement/briefs/new');
  });
});