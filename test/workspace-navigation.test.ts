import { describe, expect, it } from 'vitest';
import { policyCriteriaEditHref, policyFileHref, policyFileTabActive, policyFileTabs, policySetupHref, workspaceDestinationGroup, workspaceDestinationLabels, workspaceDestinations, workspaceFeedHref, workspaceProcurementHref } from '../services/home/app/workspace-copy';
import { workspaceKeysHref } from '../services/home/app/workspace-paths';

describe('workspace rail destinations', () => {
  it('puts Feed first and keeps Inbox available second in reading order', () => {
    const keys = workspaceDestinations('ws-1', { canManageMembers: true }).map(item => item.key);
    expect(keys).toEqual(['feed', 'overview', 'calendar', 'files', 'watchlist', 'sources', 'briefings', 'procurement', 'members']);
    expect(keys[0]).toBe('feed');
    expect(keys.indexOf('overview')).toBe(1);
    expect(keys.indexOf('procurement')).toBeGreaterThan(keys.indexOf('briefings'));
    expect(keys).not.toContain('records');
  });

  it('adds the feed destination first in reading order with EN/FR labels while Inbox stays labelled', () => {
    const destinations = workspaceDestinations('ws-1');
    const item = destinations.find(destination => destination.key === 'feed');
    expect(destinations[0]?.key).toBe('feed');
    expect(item?.href).toBe('/workspaces/ws-1/feed');
    expect(item?.href).toBe(workspaceFeedHref('ws-1'));
    expect(workspaceDestinationLabels.en.feed).toBe('Feed');
    expect(workspaceDestinationLabels.fr.feed).toBe('Fil');
    expect(workspaceDestinationLabels.en.overview).toBe('Inbox');
    expect(workspaceDestinationLabels.fr.overview).toBe('Boîte de réception');
  });

  it('groups the four daily monitoring destinations first and keeps every other link in the secondary disclosure', () => {
    const keys = workspaceDestinations('ws-1', { canManageMembers: true, canManageKeys: true }).map(item => item.key);
    const primary = keys.filter(key => workspaceDestinationGroup(key) === 'monitoring');
    const secondary = keys.filter(key => workspaceDestinationGroup(key) === 'more');
    expect(primary).toEqual(['feed', 'overview', 'files', 'briefings']);
    expect(secondary).toEqual(['calendar', 'watchlist', 'sources', 'procurement', 'members', 'keys']);
    // Every destination stays reachable; grouping only classifies, it never drops a link.
    expect([...primary, ...secondary].sort()).toEqual([...keys].sort());
    expect(new Set(keys).size).toBe(keys.length);
  });

  it('links procurement to the workspace procurement watch', () => {
    const item = workspaceDestinations('ws-1').find(destination => destination.key === 'procurement');
    expect(item?.href).toBe('/workspaces/ws-1/procurement');
    expect(item?.href).toBe(workspaceProcurementHref('ws-1'));
  });

  it('encodes the workspace id and hides members without the manage role', () => {
    const destinations = workspaceDestinations('ws / 1', { canManageMembers: false });
    expect(destinations.every(destination => destination.href.startsWith('/workspaces/ws%20%2F%201'))).toBe(true);
    expect(destinations.map(destination => destination.key)).not.toContain('members');
  });

  it('shows Keys for a manager only when the deployment enables key management', () => {
    const rail = (options: { canManageMembers?: boolean; canManageKeys?: boolean }) =>
      workspaceDestinations('ws-1', options).map(item => item.key);
    // Manager with WORKSPACE_API_KEYS=on.
    const manager = workspaceDestinations('ws-1', { canManageMembers: true, canManageKeys: true });
    expect(manager.map(item => item.key))
      .toEqual(['feed', 'overview', 'calendar', 'files', 'watchlist', 'sources', 'briefings', 'procurement', 'members', 'keys']);
    expect(manager.find(item => item.key === 'keys')?.href).toBe('/workspaces/ws-1/keys');
    // A member never sees it, even when the flag is on.
    expect(rail({ canManageMembers: false, canManageKeys: true })).not.toContain('keys');
    // A manager does not see it while the flag is off.
    expect(rail({ canManageMembers: true, canManageKeys: false })).not.toContain('keys');
    expect(rail({ canManageMembers: true })).not.toContain('keys');
    expect(workspaceKeysHref('ws / 1')).toBe('/workspaces/ws%20%2F%201/keys');
  });
});

describe('policy-file tab rail', () => {
  const base = '/workspaces/ws-1/files/file-1';

  it('lists the four reading tabs in order and adds Settings last for writers', () => {
    expect(policyFileTabs('ws-1', 'file-1', 'en').map(tab => tab.key))
      .toEqual(['file', 'briefs', 'watch', 'gazette']);
    expect(policyFileTabs('ws-1', 'file-1', 'en', { canWritePolicy: true }).map(tab => tab.key))
      .toEqual(['file', 'briefs', 'watch', 'gazette', 'settings']);
    expect(policyFileTabs('ws-1', 'file-1', 'en', { canWritePolicy: true }).map(tab => tab.href)).toEqual([
      base, `${base}/briefs`, `${base}/watch`, `${base}/gazette`, `${base}/settings`,
    ]);
  });

  it('localizes the hrefs the way the shell does (path segment or ?lang)', () => {
    expect(policyFileTabs('ws-1', 'file-1', 'fr')[0].href).toBe('/workspaces/ws-1/files/file-1?lang=fr');
    expect(policyFileTabActive(base, policyFileTabs('ws-1', 'file-1', 'fr')[0])).toBe(true);
  });

  it('marks only the exact index as File, and keeps a parent tab current on its children', () => {
    const tabs = policyFileTabs('ws-1', 'file-1', 'en', { canWritePolicy: true });
    const [file, briefs, watch, gazette, settings] = tabs;
    for (const tab of [file, briefs, watch, gazette, settings]) {
      expect(policyFileTabActive(tab.href, tab)).toBe(true);
      expect(policyFileTabActive(`${tab.href}/child`, tab)).toBe(tab.key !== 'file');
    }
    expect(policyFileTabActive(`${base}/briefs/brief-9`, briefs)).toBe(true);
    // /brief is a brief path and keeps the Briefs tab current (orientation finding, 2026-12-10).
    expect(policyFileTabActive(`${base}/brief`, briefs)).toBe(true);
    expect(policyFileTabActive(base, briefs)).toBe(false);
  });
});

describe('guided policy setup links', () => {
  it('points first-run setup actions at the existing guided setup route and encodes the workspace id', () => {
    expect(policySetupHref('ws-1')).toBe('/workspaces/ws-1/files/setup');
    expect(policySetupHref('ws / 1')).toBe('/workspaces/ws%20%2F%201/files/setup');
    expect(policySetupHref('ws-1')).not.toBe('/workspaces/ws-1/files');
  });
});

describe('policy criteria editor links', () => {
  it('links coverage and missing-language CTAs to the existing file criteria editor in the UI locale', () => {
    expect(policyCriteriaEditHref('ws-1', 'file-1')).toBe('/workspaces/ws-1/files/file-1?criteria=edit');
    expect(policyCriteriaEditHref('ws-1', 'file-1', 'en')).toBe(policyFileHref('ws-1', 'file-1') + '?criteria=edit');
    expect(policyCriteriaEditHref('ws-1', 'file-1', 'fr')).toBe('/workspaces/ws-1/files/file-1?criteria=edit&lang=fr');
    expect(policyCriteriaEditHref('ws / 1', 'file / 1', 'fr'))
      .toBe('/workspaces/ws%20%2F%201/files/file%20%2F%201?criteria=edit&lang=fr');
    expect(policyCriteriaEditHref('ws-1', 'file-1', 'fr')).not.toContain('/setup');
  });
});
