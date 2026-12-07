import { describe, expect, it } from 'vitest';
import { workspaceDestinations, workspaceProcurementHref } from '../services/home/app/workspace-copy';

describe('workspace rail destinations', () => {
  it('puts procurement in the rail in reading order', () => {
    const keys = workspaceDestinations('ws-1', { canManageMembers: true }).map(item => item.key);
    expect(keys).toEqual(['overview', 'calendar', 'files', 'watchlist', 'sources', 'briefings', 'procurement', 'members']);
    expect(keys.indexOf('procurement')).toBeGreaterThan(keys.indexOf('briefings'));
    expect(keys).not.toContain('records');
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
