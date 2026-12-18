import { describe, expect, it } from 'vitest';
import {
  canadaBuysUrl, isProcurementRecordTarget, procurementBriefAddHref, procurementCatalogueHref, procurementGateHref,
  procurementGateReturnTarget, procurementLangHref, procurementSourceLink, procurementWorkspaceHref,
  procurementWorkspaceIdFromPath, procurementWorkspaceViewHref, safeProcurementCatalogueFrom, safeProcurementReturnTo,
} from '../src/procurement/gate';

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

  it('keeps lang=fr on every watch-page link', () => {
    expect(procurementWorkspaceViewHref('ws1', 'alerts', { lang: 'fr' })).toBe('/workspaces/ws1/procurement/alerts?lang=fr');
    expect(procurementWorkspaceViewHref('ws1', 'organization', { lang: 'fr' })).toBe('/workspaces/ws1/procurement/organization?lang=fr');
    expect(procurementWorkspaceViewHref('ws1', 'brief', { lang: 'fr' })).toBe('/workspaces/ws1/procurement/briefs/new?lang=fr');
    expect(procurementWorkspaceViewHref('ws1', 'watch', { lang: 'fr' })).toBe('/workspaces/ws1/procurement?lang=fr');
    expect(procurementWorkspaceViewHref('ws1', 'alerts', { lang: 'en' })).toBe('/workspaces/ws1/procurement/alerts');
  });

  it('carries the return target and the language together', () => {
    const returnTo = '/fr/record/pchain%3Aw0107-275641#watch';
    expect(procurementWorkspaceViewHref('ws 1', 'brief', { lang: 'fr', returnTo }))
      .toBe('/workspaces/ws%201/procurement/briefs/new?lang=fr&returnTo=' + encodeURIComponent(returnTo));
    expect(procurementWorkspaceViewHref('ws1', 'alerts', { returnTo: 'https://evil.test' }))
      .toBe('/workspaces/ws1/procurement/alerts');
  });

  it('adds French to internal links but never to external ones', () => {
    expect(procurementLangHref('/en/record/x#c4', 'fr')).toBe('/en/record/x?lang=fr#c4');
    expect(procurementLangHref('/en/record/x?a=1#c4', 'fr')).toBe('/en/record/x?a=1&lang=fr#c4');
    expect(procurementLangHref('/fr/record/pchain%3Aw0107-275641#watch', 'fr'))
      .toBe('/fr/record/pchain%3Aw0107-275641?lang=fr#watch');
    expect(procurementLangHref('/en/record/x', 'en')).toBe('/en/record/x');
    expect(procurementLangHref(canadaBuysUrl, 'fr')).toBe(canadaBuysUrl);
  });

  it('points the official source at the held record, or CanadaBuys and says which', () => {
    expect(procurementSourceLink('/en/record/pchain%3Aw0107-275641#c4'))
      .toEqual({ href: '/en/record/pchain%3Aw0107-275641#c4', kind: 'record' });
    expect(procurementSourceLink('/fr/record/pchain%3Aw0107-275641'))
      .toEqual({ href: '/fr/record/pchain%3Aw0107-275641', kind: 'record' });
    expect(procurementSourceLink('/')).toEqual({ href: canadaBuysUrl, kind: 'canadabuys' });
    expect(procurementSourceLink('/workspaces/ws1/procurement')).toEqual({ href: canadaBuysUrl, kind: 'canadabuys' });
    expect(procurementSourceLink(null)).toEqual({ href: canadaBuysUrl, kind: 'canadabuys' });
    expect(procurementSourceLink('https://evil.test')).toEqual({ href: canadaBuysUrl, kind: 'canadabuys' });
  });

  it('recognises a record target only for the public record routes', () => {
    expect(isProcurementRecordTarget('/en/record/pchain%3Aw0107-275641#c4')).toBe(true);
    expect(isProcurementRecordTarget('/fr/record/pchain%3Aw0107-275641')).toBe(true);
    expect(isProcurementRecordTarget('/')).toBe(false);
    expect(isProcurementRecordTarget('/workspaces/ws1/procurement')).toBe(false);
    expect(isProcurementRecordTarget('/en/records/x')).toBe(false);
    expect(isProcurementRecordTarget('https://civicsignal.test/en/record/x')).toBe(false);
    expect(isProcurementRecordTarget(null)).toBe(false);
  });

  it('reads the workspace id from a procurement workspace path', () => {
    expect(procurementWorkspaceIdFromPath('/workspaces/ws%201/procurement/alerts')).toBe('ws 1');
    expect(procurementWorkspaceIdFromPath('/workspaces/ws1/procurement')).toBe('ws1');
    expect(procurementWorkspaceIdFromPath('/workspaces/ws1/files')).toBeNull();
    expect(procurementWorkspaceIdFromPath('/en/record/x')).toBeNull();
  });

  it('links to the public catalogue with language and a safe workspace return context, never gate params', () => {
    const from = '/workspaces/ws1/procurement/alerts?lang=fr&returnTo=%2Ffr%2Frecord%2Fx%23watch';
    const href = procurementCatalogueHref({ lang: 'fr', from });
    const url = new URL(href, 'https://civicsignal.test');
    expect(url.pathname).toBe('/procurement');
    expect(url.searchParams.get('lang')).toBe('fr');
    expect(url.searchParams.get('from')).toBe(from);
    expect(url.searchParams.has('intent')).toBe(false);
    expect(url.searchParams.has('returnTo')).toBe(false);
    expect(procurementCatalogueHref()).toBe('/procurement');
    expect(procurementCatalogueHref({ lang: 'en' })).toBe('/procurement');
    // Unsafe or non-workspace return targets are dropped rather than emitted.
    expect(safeProcurementCatalogueFrom('/en/record/x')).toBeNull();
    expect(safeProcurementCatalogueFrom('https://evil.test/workspaces/ws1/procurement')).toBeNull();
    expect(safeProcurementCatalogueFrom('/workspaces/ws1/files')).toBeNull();
    expect(procurementCatalogueHref({ from: 'https://evil.test' })).toBe('/procurement');
    expect(procurementCatalogueHref({ from: '/workspaces/ws1/files' })).toBe('/procurement');
  });

  it('builds an add-to-brief link that encodes the chain, language and return target', () => {
    const returnTo = '/fr/record/pchain%3Aw0107-275641#watch';
    const href = procurementBriefAddHref('ws 1', 'pchain:w0107-275641', { lang: 'fr', returnTo });
    const url = new URL(href, 'https://civicsignal.test');
    expect(url.pathname).toBe('/workspaces/ws%201/procurement/briefs/new');
    expect(url.searchParams.get('add')).toBe('pchain:w0107-275641');
    expect(url.searchParams.get('lang')).toBe('fr');
    expect(url.searchParams.get('returnTo')).toBe(returnTo);
    expect(href).toContain('add=pchain%3Aw0107-275641');
    expect(procurementWorkspaceViewHref('ws1', 'alerts', { add: 'pchain:x' }))
      .toBe('/workspaces/ws1/procurement/alerts');
    expect(procurementWorkspaceViewHref('ws1', 'brief', { add: '  ' }))
      .toBe('/workspaces/ws1/procurement/briefs/new');
  });
});