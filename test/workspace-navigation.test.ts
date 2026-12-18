import { describe, expect, it } from 'vitest';
import { policyCriteriaEditHref, policyFileHref, policySetupHref, workspaceDestinationLabels, workspaceDestinations, workspaceFeedHref, workspaceProcurementHref } from '../services/home/app/workspace-copy';

describe('workspace rail destinations', () => {
  it('puts procurement in the rail in reading order', () => {
    const keys = workspaceDestinations('ws-1', { canManageMembers: true }).map(item => item.key);
    expect(keys).toEqual(['overview', 'feed', 'calendar', 'files', 'watchlist', 'sources', 'briefings', 'procurement', 'members']);
    expect(keys.indexOf('procurement')).toBeGreaterThan(keys.indexOf('briefings'));
    expect(keys).not.toContain('records');
  });

  it('adds the feed destination in reading order with EN/FR labels', () => {
    const item = workspaceDestinations('ws-1').find(destination => destination.key === 'feed');
    expect(item?.href).toBe('/workspaces/ws-1/feed');
    expect(item?.href).toBe(workspaceFeedHref('ws-1'));
    expect(workspaceDestinationLabels.en.feed).toBe('Feed');
    expect(workspaceDestinationLabels.fr.feed).toBe('Fil');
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
