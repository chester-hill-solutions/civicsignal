export const workspaceRolesCopy = {
  en: { owner: 'Owner', admin: 'Admin', member: 'Member', viewer: 'Viewer' },
  fr: { owner: 'Propriétaire', admin: 'Administrateur', member: 'Membre', viewer: 'Lecteur' },
};

export const workspaceHref = (id: string) => `/workspaces/${encodeURIComponent(id)}`;
export const policyFileHref = (workspaceId: string, fileId: string) => `${workspaceHref(workspaceId)}/files/${encodeURIComponent(fileId)}`;
export const policyBriefHref = (workspaceId: string, fileId: string) => `${policyFileHref(workspaceId, fileId)}/brief`;
export const policyWatchHref = (workspaceId: string, fileId: string) => `${policyFileHref(workspaceId, fileId)}/watch`;
export const policyGazetteHref = (workspaceId: string, fileId: string) => `${policyFileHref(workspaceId, fileId)}/gazette`;
