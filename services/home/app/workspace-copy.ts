export const workspaceRolesCopy: Record<'en' | 'fr', Record<string, string>> = {
  en: { owner: 'Owner', admin: 'Admin', member: 'Member', viewer: 'Viewer' },
  fr: { owner: 'Propriétaire', admin: 'Administrateur', member: 'Membre', viewer: 'Lecteur' },
};

export function workspaceRoleLabel(language: 'en' | 'fr', role: string) {
  return workspaceRolesCopy[language][role] ?? role;
}

export const workspaceHref = (id: string) => `/workspaces/${encodeURIComponent(id)}`;
export const workspaceFeedHref = (id: string) => `${workspaceHref(id)}/feed`;
export const workspaceCalendarHref = (id: string) => `${workspaceHref(id)}/calendar`;
export const workspaceWatchlistHref = (id: string) => `${workspaceHref(id)}/watchlist`;
export const workspaceSourceRecordsHref = (id: string) => `${workspaceHref(id)}/records`;
export const workspaceSourcesHref = (id: string) => `${workspaceHref(id)}/sources`;
export const workspaceBriefingsHref = (id: string) => `${workspaceHref(id)}/briefings`;
export const workspaceProcurementHref = (id: string) => `${workspaceHref(id)}/procurement`;
export const workspaceFilesHref = (id: string) => `${workspaceHref(id)}/files`;
export const policySetupHref = (id: string) => `${workspaceFilesHref(id)}/setup`;
export const policyFileHref = (workspaceId: string, fileId: string) => `${workspaceFilesHref(workspaceId)}/${encodeURIComponent(fileId)}`;
/** In-place criteria editor on an existing policy file, preserving the home UI locale. */
export const policyCriteriaEditHref = (workspaceId: string, fileId: string, language: 'en' | 'fr' = 'en') => {
  const query = new URLSearchParams({ criteria: 'edit' });
  if (language === 'fr') query.set('lang', 'fr');
  return `${policyFileHref(workspaceId, fileId)}?${query.toString()}`;
};
export const policyBriefHref = (workspaceId: string, fileId: string) => `${policyFileHref(workspaceId, fileId)}/brief`;
export const savedBriefsHref = (workspaceId: string, fileId: string) => `${policyFileHref(workspaceId, fileId)}/briefs`;
export const savedBriefHref = (workspaceId: string, fileId: string, briefId: string) => `${savedBriefsHref(workspaceId, fileId)}/${encodeURIComponent(briefId)}`;
export const policyWatchHref = (workspaceId: string, fileId: string) => `${policyFileHref(workspaceId, fileId)}/watch`;
export const policyGazetteHref = (workspaceId: string, fileId: string) => `${policyFileHref(workspaceId, fileId)}/gazette`;
/** B1 pointer only: opening it still requires signed-in entitlement to the file. */
export const policyFileShareHref = (token: string) => `/workspaces/share/${encodeURIComponent(token)}`;

export type WorkspaceDestination =
  | 'overview' | 'feed' | 'calendar' | 'files' | 'watchlist' | 'records' | 'sources' | 'briefings' | 'procurement' | 'members';

/**
 * Rail labels in reading order. The home destination keeps the `overview` key and
 * `/workspaces/:id` href because links and route tests pin them, but after M17 the
 * surface there is the authorized-files inbox, so the visible label says so instead
 * of promising a second, overlapping overview.
 */
export const workspaceDestinationLabels: Record<'en' | 'fr', Record<WorkspaceDestination, string>> = {
  en: {
    overview: 'Inbox', feed: 'Feed', calendar: 'Calendar', files: 'Policy files', watchlist: 'Watchlist',
    records: 'Source records', sources: 'Saved sources', briefings: 'Briefings',
    procurement: 'Procurement', members: 'Members',
  },
  fr: {
    overview: 'Boîte de réception', feed: 'Fil', calendar: 'Calendrier', files: 'Dossiers', watchlist: 'Liste de veille',
    records: 'Documents sources', sources: 'Sources enregistrées', briefings: 'Notes de breffage',
    procurement: 'Approvisionnement', members: 'Membres',
  },
};

/**
 * The workspace rail in reading order. Pure so the destination set (including
 * procurement) is pinned by a test without rendering React.
 */
export function workspaceDestinations(workspaceId: string, options: { canManageMembers?: boolean } = {}) {
  const path = workspaceHref(workspaceId);
  return [
    { key: 'overview' as const, href: path },
    { key: 'feed' as const, href: workspaceFeedHref(workspaceId) },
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

/** Shared first-run and quiet-state copy so every empty surface says the same thing. */
export const workspaceMonitoringCopy = {
  en: {
    scopeBody: 'CivicSignal monitors the policy files your team creates: it checks saved source records and the Gazette watch terms configured for each file, then records source-reported changes from stored observations. It does not monitor sources your team has not configured, and quiet or empty surfaces reflect only stored data and coverage.',
    quietBoundary: 'An empty inbox, a quiet file, or no saved records does not mean nothing changed at a source. It means no matching change is stored for your access yet; coverage depends on configured criteria and completed source checks.',
    firstRunTitle: 'Set up monitoring in this workspace',
    firstRunBody: 'No policy files are readable for you in this workspace yet, so there are no monitoring criteria, saved records, or unread changes to show. Start by setting up a policy file; you will choose its watch terms during setup.',
    noCriteriaTitle: 'No monitoring criteria configured yet',
    noCriteriaBody: 'Policy files exist, but none has monitoring terms or source coverage configured. CivicSignal records changes only for configured criteria and stored source observations; add terms to a file to start monitoring.',
    noEventsTitle: 'No changes recorded in stored observations yet',
    noEventsBody: 'No source-reported changes are stored yet for the readable files. An empty inbox does not mean nothing changed at a source: it means no matching change has been recorded yet, and coverage depends on configured criteria and completed source checks.',
    criteriaCta: 'Edit monitoring terms',
    reviewSetupCta: 'Review monitoring setup',
    viewerReadOnly: 'You have read-only access to this workspace. Only a member with policy-file writer access can set up a policy file or change monitoring criteria.',
    readOnlyTerms: 'Read-only access: only a writer can edit monitoring terms.',
    filesEmptyTitle: 'No policy files yet',
    filesEmptyBody: 'No policy files are readable in this workspace yet, so no monitoring criteria, source records, or changes have been stored for them.',
    filesWriterHint: 'Use the setup action in this page header to create the first policy file and its monitoring criteria.',
    briefingsEmptyTitle: 'No briefings have been saved in this workspace yet.',
    briefingsEmptyBody: 'Briefings are saved from a policy file after someone prepares and saves one. No briefing has been saved from a readable policy file yet; an empty list does not mean nothing changed at a source.',
  },
  fr: {
    scopeBody: 'CivicSignal surveille les dossiers que votre équipe crée : il vérifie les documents sources enregistrés et les termes de veille de la Gazette configurés pour chaque dossier, puis consigne les changements déclarés par les sources à partir des observations enregistrées. Il ne surveille pas les sources que votre équipe n’a pas configurées, et les vues vides ou silencieuses reflètent uniquement les données et la couverture enregistrées.',
    quietBoundary: 'Une boîte de réception vide, un dossier silencieux ou l’absence de documents enregistrés ne signifie pas que rien n’a changé à la source. Cela signifie qu’aucun changement correspondant n’est encore enregistré pour votre accès; la couverture dépend des critères configurés et des vérifications terminées.',
    firstRunTitle: 'Configurer la surveillance dans cet espace de travail',
    firstRunBody: 'Aucun dossier n’est encore consultable pour vous dans cet espace de travail; il n’y a donc aucun critère de surveillance, document enregistré ni changement non lu à afficher. Commencez par configurer un dossier; vous choisirez ses termes de veille pendant la configuration.',
    noCriteriaTitle: 'Aucun critère de surveillance configuré',
    noCriteriaBody: 'Des dossiers existent, mais aucun n’a de termes de veille ni de couverture de sources configurés. CivicSignal consigne uniquement les changements liés aux critères configurés et aux observations enregistrées; ajoutez des termes à un dossier pour commencer la surveillance.',
    noEventsTitle: 'Aucun changement enregistré dans les observations conservées',
    noEventsBody: 'Aucun changement déclaré par les sources n’est encore enregistré pour les dossiers consultables. Une boîte de réception vide ne signifie pas que rien n’a changé à la source : cela signifie qu’aucun changement correspondant n’a encore été consigné, et la couverture dépend des critères configurés et des vérifications terminées.',
    criteriaCta: 'Modifier les termes de surveillance',
    reviewSetupCta: 'Vérifier la configuration de la surveillance',
    viewerReadOnly: 'Vous disposez d’un accès en lecture seule à cet espace de travail. Seul un membre autorisé à modifier les dossiers peut configurer un dossier ou modifier les critères de surveillance.',
    readOnlyTerms: 'Accès en lecture seule : seul un rédacteur peut modifier les termes de surveillance.',
    filesEmptyTitle: 'Aucun dossier pour le moment',
    filesEmptyBody: 'Aucun dossier n’est encore consultable dans cet espace de travail; aucun critère de surveillance, document source ni changement n’a donc été enregistré pour eux.',
    filesWriterHint: 'Utilisez l’action de configuration dans l’en-tête de cette page pour créer le premier dossier et ses critères de surveillance.',
    briefingsEmptyTitle: 'Aucune note de breffage n’a été enregistrée dans cet espace de travail.',
    briefingsEmptyBody: 'Les notes de breffage sont enregistrées à partir d’un dossier après leur préparation. Aucune note n’a encore été enregistrée à partir d’un dossier consultable; une liste vide ne signifie pas que rien n’a changé à la source.',
  },
};

export type WorkspaceOnboardingState = 'first-run' | 'no-criteria' | 'no-events' | 'ready';

type OnboardingInboxFile = {
  latestEventAt: string | null;
  coverage: { configuredLanguages: readonly unknown[]; lanes: readonly unknown[] };
};

/**
 * Pick the honest empty-state guidance for the inbox. Bounded reads never claim a
 * workspace-wide "no criteria" or "no events" state because files may be outside them.
 */
export function workspaceOnboardingState(input: {
  fileCount: number;
  unreadTotal: number;
  files: readonly OnboardingInboxFile[];
  truncated: boolean;
}): WorkspaceOnboardingState {
  if (input.fileCount === 0) return 'first-run';
  if (input.unreadTotal > 0) return 'ready';
  if (input.truncated || input.files.length === 0) return 'ready';
  if (input.files.every(file => file.coverage.configuredLanguages.length === 0 && file.coverage.lanes.length === 0)) {
    return 'no-criteria';
  }
  if (input.files.every(file => file.latestEventAt === null)) return 'no-events';
  return 'ready';
}
