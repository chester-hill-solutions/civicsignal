/**
 * Workspace and policy-file URL builders.
 *
 * Pure path concerns only: no copy, no locale handling, no React. UI copy and
 * tab/rail helpers live in workspace-copy.ts.
 */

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
