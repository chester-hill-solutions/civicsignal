export const workspaceRolesCopy = {
  en: { owner: 'Owner', admin: 'Admin', member: 'Member', viewer: 'Viewer' },
  fr: { owner: 'Propriétaire', admin: 'Administrateur', member: 'Membre', viewer: 'Lecteur' },
};

export const workspaceHref = (id: string) => `/workspaces/${encodeURIComponent(id)}`;
export const workspaceCalendarHref = (id: string) => `${workspaceHref(id)}/calendar`;
export const workspaceWatchlistHref = (id: string) => `${workspaceHref(id)}/watchlist`;
export const workspaceSourceRecordsHref = (id: string) => `${workspaceHref(id)}/records`;
export const workspaceSourcesHref = (id: string) => `${workspaceHref(id)}/sources`;
export const workspaceBriefingsHref = (id: string) => `${workspaceHref(id)}/briefings`;
export const workspaceProcurementHref = (id: string) => `${workspaceHref(id)}/procurement`;
export const workspaceFilesHref = (id: string) => `${workspaceHref(id)}/files`;
export const policySetupHref = (id: string) => `${workspaceFilesHref(id)}/setup`;
export const policyFileHref = (workspaceId: string, fileId: string) => `${workspaceFilesHref(workspaceId)}/${encodeURIComponent(fileId)}`;
export const policyBriefHref = (workspaceId: string, fileId: string) => `${policyFileHref(workspaceId, fileId)}/brief`;
export const savedBriefsHref = (workspaceId: string, fileId: string) => `${policyFileHref(workspaceId, fileId)}/briefs`;
export const savedBriefHref = (workspaceId: string, fileId: string, briefId: string) => `${savedBriefsHref(workspaceId, fileId)}/${encodeURIComponent(briefId)}`;
export const policyFileSettingsHref = (workspaceId: string, fileId: string) => `${policyFileHref(workspaceId, fileId)}/settings`;
export const policyWatchHref = (workspaceId: string, fileId: string) => `${policyFileHref(workspaceId, fileId)}/watch`;
export const policyGazetteHref = (workspaceId: string, fileId: string) => `${policyFileHref(workspaceId, fileId)}/gazette`;
/** B1 pointer only: opening it still requires signed-in entitlement to the file. */
export const policyFileShareHref = (token: string) => `/workspaces/share/${encodeURIComponent(token)}`;

export type WorkspaceDestination =
  | 'overview' | 'calendar' | 'files' | 'watchlist' | 'records' | 'sources' | 'briefings' | 'procurement' | 'members';

/**
 * The workspace rail in reading order. Pure so the destination set (including
 * procurement) is pinned by a test without rendering React.
 */
export function workspaceDestinations(workspaceId: string, options: { canManageMembers?: boolean } = {}) {
  const path = workspaceHref(workspaceId);
  return [
    { key: 'overview' as const, href: path },
    { key: 'calendar' as const, href: workspaceCalendarHref(workspaceId) },
    { key: 'files' as const, href: workspaceFilesHref(workspaceId) },
    { key: 'watchlist' as const, href: workspaceWatchlistHref(workspaceId) },
    // 'records' is no longer a destination: /records redirects to /sources. The
    // WorkspaceDestination member stays because the rail icon map is keyed by it.
    { key: 'sources' as const, href: workspaceSourcesHref(workspaceId) },
    { key: 'briefings' as const, href: workspaceBriefingsHref(workspaceId) },
    { key: 'procurement' as const, href: workspaceProcurementHref(workspaceId) },
    ...(options.canManageMembers ? [{ key: 'members' as const, href: `${path}/members` }] : []),
  ];
}
