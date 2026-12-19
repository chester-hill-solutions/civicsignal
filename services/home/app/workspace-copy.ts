import type { CalendarWeek } from '../../../src/web/workspace-calendar';
import type { CalendarLive, LiveSession } from './calendar-live';
import { localeHref } from './language-path';
import { watchTime } from './watch-state-copy';
import { workspaceFeedCopy } from './workspace-feed-copy';
import { briefEditorHref, policyFileHref, policyFileSettingsHref, policyGazetteHref, policySetupHref, policyWatchHref,
  savedBriefHref, savedBriefsHref, workspaceBriefingsHref, workspaceCalendarHref, workspaceFilesHref, workspaceHref,
  workspaceKeysHref, workspaceProcurementHref, workspaceSourceRecordsHref, workspaceSourcesHref, workspaceWatchlistHref }
  from './workspace-paths';

export {
  briefEditorHref, policyFileHref, policyFileSettingsHref, policyGazetteHref, policySetupHref, policyWatchHref,
  savedBriefHref, savedBriefsHref, workspaceBriefingsHref, workspaceCalendarHref, workspaceFilesHref, workspaceHref,
  workspaceKeysHref, workspaceProcurementHref, workspaceSourceRecordsHref, workspaceSourcesHref, workspaceWatchlistHref,
};

export const workspaceFeedHref = (id: string) => `${workspaceHref(id)}/feed`;

/** One localized source label for inbox and digest rows, with an honest unknown fallback. */
export function workspaceSourceLabel(source: string, language: 'en' | 'fr', fallback: string) {
  const labels = workspaceFeedCopy[language].sourceLabels as Record<string, string | undefined>;
  return labels[source] ?? fallback;
}

/** Format a source-reported date without inventing a day or time when precision is lower. */
export function workspaceSourceDateLabel(
  date: { value: string; precision: 'instant' | 'day' | 'month' | 'year' }, language: 'en' | 'fr',
) {
  if (date.precision === 'year') return date.value;
  if (date.precision === 'month' && /^\d{4}-\d{2}$/u.test(date.value)) {
    const parsed = new Date(`${date.value}-01T00:00:00Z`);
    if (!Number.isNaN(parsed.getTime())) {
      return new Intl.DateTimeFormat(language === 'fr' ? 'fr-CA' : 'en-CA',
        { year: 'numeric', month: 'long', timeZone: 'UTC' }).format(parsed);
    }
  }
  return watchTime(date.value, language);
}

/** In-place criteria editor on an existing policy file, preserving the home UI locale. */
export const policyCriteriaEditHref = (workspaceId: string, fileId: string, language: 'en' | 'fr' = 'en') => {
  const query = new URLSearchParams({ criteria: 'edit' });
  if (language === 'fr') query.set('lang', 'fr');
  return `${policyFileHref(workspaceId, fileId)}?${query.toString()}`;
};

export const workspaceRolesCopy: Record<'en' | 'fr', Record<string, string>> = {
  en: { owner: 'Owner', admin: 'Admin', member: 'Member', viewer: 'Viewer' },
  fr: { owner: 'Propriétaire', admin: 'Administrateur', member: 'Membre', viewer: 'Lecteur' },
};

export function workspaceRoleLabel(language: 'en' | 'fr', role: string) {
  return workspaceRolesCopy[language][role] ?? role;
}

export type WorkspaceDestination =
  | 'overview' | 'feed' | 'calendar' | 'files' | 'watchlist' | 'records' | 'sources' | 'briefings' | 'procurement' | 'members' | 'keys';

export type WorkspaceDestinationGroup = 'monitoring' | 'more';

/**
 * Four daily monitoring destinations stay visible in the rail; Calendar,
 * Watchlist, Saved sources, Procurement, Members and API keys sit in the quiet
 * secondary disclosure instead of competing with them.
 */
export function workspaceDestinationGroup(key: WorkspaceDestination): WorkspaceDestinationGroup {
  return key === 'feed' || key === 'overview' || key === 'files' || key === 'briefings' ? 'monitoring' : 'more';
}

/**
 * Rail labels in reading order. Feed is the primary workspace destination; the
 * Inbox keeps the `overview` key and `/workspaces/:id` href because links and
 * route tests pin them, and stays clearly available as a secondary destination.
 */
export const workspaceDestinationLabels: Record<'en' | 'fr', Record<WorkspaceDestination, string>> = {
  en: {
    overview: 'Inbox', feed: 'Feed', calendar: 'Calendar', files: 'Policy files', watchlist: 'Watchlist',
    records: 'Source records', sources: 'Saved sources', briefings: 'Briefings',
    procurement: 'Procurement', members: 'Members', keys: 'API keys',
  },
  fr: {
    overview: 'Boîte de réception', feed: 'Fil', calendar: 'Calendrier', files: 'Dossiers', watchlist: 'Liste de veille',
    records: 'Documents sources', sources: 'Sources enregistrées', briefings: 'Notes de breffage',
    procurement: 'Approvisionnement', members: 'Membres', keys: 'Clés API',
  },
};

/**
 * The workspace rail in reading order. Pure so the destination set (including
 * feed and procurement) is pinned by a test without rendering React.
 *
 * Keys is a manager surface and appears only when the viewer manages the
 * workspace and the deployment enables key management (WORKSPACE_API_KEYS=on).
 */
export function workspaceDestinations(workspaceId: string,
  options: { canManageMembers?: boolean; canManageKeys?: boolean } = {}) {
  const path = workspaceHref(workspaceId);
  return [
    { key: 'feed' as const, href: workspaceFeedHref(workspaceId) },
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
  const filePath = briefsHref.replace(/\/briefs$/, '');
  return pathname === `${filePath}/brief` || pathname.startsWith(`${filePath}/brief/`);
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

/**
 * The Live surface href. The session id is a query value, so URLSearchParams
 * encodes it exactly once; the workspace id goes through workspaceHref.
 */
export function workspaceLiveHref(workspaceId: string, sessionId?: string, language: 'en' | 'fr' = 'en') {
  const query = new URLSearchParams();
  if (sessionId) query.set('session', sessionId);
  if (language === 'fr') query.set('lang', 'fr');
  const search = query.toString();
  return `${workspaceHref(workspaceId)}/live${search ? `?${search}` : ''}`;
}

/**
 * The first session the Overview "Live now" entry may link to. The API's
 * `live` flag already means a fresh page signal, so a stale or adjourned row
 * never matches; an unavailable read is never turned into an empty list.
 */
export function liveNowSession(live: CalendarLive): LiveSession | null {
  return live.state === 'ready' ? live.sessions.find(session => session.live) ?? null : null;
}

/** Bilingual copy for the Overview live entry; hidden whenever no session is live. */
export const liveOverviewCopy = {
  en: {
    liveNow: 'Live now',
    detail: 'A sitting is in progress. Follow it in the live surface.',
    watch: 'Watch the live proceedings',
    loading: 'Checking for live proceedings…',
  },
  fr: {
    liveNow: 'En direct',
    detail: 'Une séance est en cours. Suivez-la dans la surface en direct.',
    watch: 'Regarder la séance en direct',
    loading: 'Vérification des séances en direct…',
  },
} as const;

/**
 * The next date the published House calendar marks as sitting, scanning week
 * by week from the week containing today and bounded to `weeks` so a quiet or
 * unsupported year returns null instead of scanning forever. The reader is
 * injected because this module is shared with the client shell and must not
 * pull the calendar data into every page.
 */
export function nextSittingDate(read: (week?: string) => CalendarWeek, weeks = 26): string | null {
  let calendar = read();
  const { today } = calendar;
  for (let scanned = 0; scanned < weeks; scanned += 1) {
    const day = calendar.days.find(entry => entry.date >= today && entry.house === 'scheduled');
    if (day) return day.date;
    if (!calendar.next) return null;
    calendar = read(calendar.next);
  }
  return null;
}
