import { localeHref } from './language-path';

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
export const workspaceKeysHref = (id: string) => `${workspaceHref(id)}/keys`;
export const workspaceFilesHref = (id: string) => `${workspaceHref(id)}/files`;
export const policySetupHref = (id: string) => `${workspaceFilesHref(id)}/setup`;
export const policyFileHref = (workspaceId: string, fileId: string) => `${workspaceFilesHref(workspaceId)}/${encodeURIComponent(fileId)}`;
export const policyBriefHref = (workspaceId: string, fileId: string) => `${policyFileHref(workspaceId, fileId)}/brief`;
export const savedBriefsHref = (workspaceId: string, fileId: string) => `${policyFileHref(workspaceId, fileId)}/briefs`;
export const savedBriefHref = (workspaceId: string, fileId: string, briefId: string) => `${savedBriefsHref(workspaceId, fileId)}/${encodeURIComponent(briefId)}`;
export const briefEditorHref = (workspaceId: string, fileId: string, briefId: string) => `${savedBriefHref(workspaceId, fileId, briefId)}/edit`;
export const policyFileSettingsHref = (workspaceId: string, fileId: string) => `${policyFileHref(workspaceId, fileId)}/settings`;
export const policyWatchHref = (workspaceId: string, fileId: string) => `${policyFileHref(workspaceId, fileId)}/watch`;
export const policyGazetteHref = (workspaceId: string, fileId: string) => `${policyFileHref(workspaceId, fileId)}/gazette`;
/** B1 pointer only: opening it still requires signed-in entitlement to the file. */
export const policyFileShareHref = (token: string) => `/workspaces/share/${encodeURIComponent(token)}`;

export type WorkspaceDestination =
  | 'overview' | 'calendar' | 'files' | 'watchlist' | 'records' | 'sources' | 'briefings' | 'procurement' | 'members' | 'keys';

/**
 * The workspace rail in reading order. Pure so the destination set (including
 * procurement) is pinned by a test without rendering React.
 *
 * Keys is a manager surface and appears only when the viewer manages the
 * workspace and the deployment enables key management (WORKSPACE_API_KEYS=on).
 */
export function workspaceDestinations(workspaceId: string,
  options: { canManageMembers?: boolean; canManageKeys?: boolean } = {}) {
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
    ...(options.canManageMembers && options.canManageKeys ? [{ key: 'keys' as const, href: workspaceKeysHref(workspaceId) }] : []),
  ];
}

export type PolicyFileTabKey = 'file' | 'briefs' | 'watch' | 'gazette' | 'settings';

/**
 * The policy-file tab rail in reading order. Settings is configuration, so it
 * is last and only offered to writers; everything else is a reading surface.
 * Hrefs go through localeHref so they follow the shell's language handling.
 */
export function policyFileTabs(workspaceId: string, fileId: string, language: 'en' | 'fr',
  options: { canWritePolicy?: boolean } = {}) {
  const href = (path: string) => localeHref(path, language);
  return [
    { key: 'file' as const, href: href(policyFileHref(workspaceId, fileId)) },
    { key: 'briefs' as const, href: href(savedBriefsHref(workspaceId, fileId)) },
    { key: 'watch' as const, href: href(policyWatchHref(workspaceId, fileId)) },
    { key: 'gazette' as const, href: href(policyGazetteHref(workspaceId, fileId)) },
    ...(options.canWritePolicy
      ? [{ key: 'settings' as const, href: href(policyFileSettingsHref(workspaceId, fileId)) }]
      : []),
  ];
}

/**
 * Brief paths that do not live under the Briefs tab href: the authored-brief
 * start page is /brief, a sibling of /briefs, so a prefix match cannot see it.
 */
function isBriefPath(pathname: string, briefsHref: string) {
  const fileHref = briefsHref.replace(/\/briefs$/, '');
  return pathname === `${fileHref}/brief` || pathname.startsWith(`${fileHref}/brief/`);
}

/**
 * The file tab is the index, so it matches exactly; every other tab owns its
 * child paths too (a saved brief is still under Saved briefs). The Briefs tab
 * also owns the brief start page and the brief editor, which are not children
 * of its href.
 */
export function policyFileTabActive(pathname: string, tab: { key: PolicyFileTabKey; href: string }) {
  // French may live in ?lang=fr rather than a path segment; pathname never has it.
  const href = tab.href.split('?')[0] ?? tab.href;
  if (tab.key === 'file') return pathname === href;
  if (tab.key === 'briefs') return pathname === href || pathname.startsWith(`${href}/`) || isBriefPath(pathname, href);
  return pathname === href || pathname.startsWith(`${href}/`);
}
