import { Fragment, Suspense, useContext, useEffect, useId, useRef, useState, type RefObject } from 'react';
import { Await, data, isRouteErrorResponse, Link, redirect, useLocation, UNSAFE_DataRouterNavigationContext } from 'react-router';
import { useFetcher } from 'react-router';
import { RequestInputError } from '../../../../src/http';
import { briefCheckTime } from '../../../../src/web/policy-brief';
import { markVisited, readWorkspaceOverview, type RecentWorkspaceWatch } from '../../../../src/web/workspace-overview.server';
import { parseWorkspaceInboxCursor, readWorkspaceInbox, reviewWorkspaceInboxShown, undoWorkspaceInboxReview } from '../../../../src/web/workspace-inbox.server';
import type { WorkspaceInbox, WorkspaceInboxFile, WorkspaceInboxItem,
  WorkspaceInboxLane, WorkspaceInboxReviewItem, WorkspaceInboxReviewUndoResult,
  WorkspaceInboxShownReviewResult } from '../../../../src/web/workspace-inbox.server';
import { WorkspaceAccessError } from '../../../../src/web/workspace-access.server';
import { encodeWorkspaceInboxCursor, type WorkspaceInboxCursor } from '../../../../src/web/workspace-inbox-cursor';
import { listAssignableMembers } from '../../../../src/web/policy-file-workflow.server';
import { appEnv } from '../env.server';
import { SectionHeader } from '../../components/ui/section-header';
import { StatusBadge } from '../../components/ui/status-badge';
import { WorkspaceEmpty } from '../../components/ui/workspace-empty';
import { watchStateTone } from '../workspace-state';
import { featureDenial, featureState, resolvedWorkspace, workspaceGate } from '../middleware.server';
import { historyEventKindLabel } from '../policy-file-feed-copy';
import { PolicyFileWorkflow } from '../policy-file-workflow';
import { isPolicyWorkflowIntent, runPolicyFileWorkflowIntent } from '../policy-file-workflow-actions.server';
import { setupCopy } from '../policy-setup-copy';
import { languageFromParams, localeHref, useAppLanguage } from '../root';
import { workspaceGazetteRequest } from '../workspace-gazette.server';
import { savedBriefCopy } from '../saved-brief-copy';
import { policyCriteriaEditHref, workspaceMonitoringCopy, workspaceOnboardingState,
  workspaceSourceDateLabel, workspaceSourceLabel, liveOverviewCopy, liveNowSession, workspaceLiveHref } from '../workspace-copy';
import { policyFileHref, policyGazetteHref, policySetupHref, policyWatchHref, savedBriefHref,
  workspaceBriefingsHref, workspaceFilesHref, workspaceWatchlistHref } from '../workspace-paths';
import { WorkspaceOnboardingNotice } from '../workspace-onboarding';
import { summarizeWorkspaceWatch, workspaceWatchCopy } from '../workspace-watch-copy';
import { WorkspaceDigestLink, WorkspaceDigestPreview, workspaceDigestCopy } from '../workspace-digest-preview';
import { loadCalendarLive } from '../calendar-live.server';
import { readWorkspaceForm, workspaceReadError } from '../workspace.server';
import type { Route } from './+types/workspace-home';

export const copy = {
  en: {
    title: 'Inbox', description: 'Unread changes and coverage gaps across the policy files you can read.',
    pageUnavailableTitle: 'Inbox unavailable',
    pageUnavailable: 'This view could not load. Your saved files, briefs and watchlist are unchanged. Try again.',
    deniedTitle: 'Workspace unavailable', denied: 'This workspace or page is not available to your account.',
    backToWorkspaces: 'Your workspaces',
    inbox: 'Activity', reviewed: 'Reviewed', reviewing: 'Marking…', markedReviewed: 'Marked as reviewed.',
    firstVisit: 'First visit', firstVisitDetail: 'No earlier visit to compare.',
    loadingActivity: 'Loading activity…', activityUnavailable: 'Activity could not load.', retry: 'Retry',
    newSince: (total: number) => total === 0 ? 'Nothing new since your last visit'
      : total === 1 ? '1 new since your last visit' : total + ' new since your last visit',
    newBreakdown: (counts: { checks: number; briefs: number; files: number }) => [
      counts.checks ? counts.checks + ' ' + (counts.checks === 1 ? 'check' : 'checks') : null,
      counts.briefs ? counts.briefs + ' ' + (counts.briefs === 1 ? 'brief' : 'briefs') : null,
      counts.files ? counts.files + ' ' + (counts.files === 1 ? 'file' : 'files') : null,
    ].filter(Boolean).join(' · '),
    needAction: (count: number) => count === 1 ? '1 item needs action' : count + ' items need action',
    flagged: (count: number) => count === 1 ? '1 flagged item' : count + ' flagged items',
    draftBriefs: (count: number) => count === 1 ? '1 draft brief' : count + ' draft briefs',
    watch: 'Recently updated', watchLink: 'Open Watchlist', noWatched: 'No watch entries are saved yet.',
    noChecks: 'No completed checks yet.', noChecksUnavailable: 'No completed checks can run while Gazette checks are unavailable.',
    unreadable: 'No recent saved check results could be read.', partial: 'Some recent saved check results are unavailable.',
    watchSummary: (count: number, flags: number, available: boolean) => count + ' saved' + (flags ? ' · ' + flags + ' flagged' : '') + ' · ' + (available ? 'checks available' : 'checks unavailable'),
    loadingWatch: 'Loading recent checks…', watchUnavailable: 'Recent checks could not load.',
    briefings: 'Recent briefings', briefingLink: 'View all briefings', noBriefs: 'No briefings have been saved yet. Saved briefs appear here after someone prepares and saves one from a policy file.',
    draftAttention: (count: number) => count === 1 ? '1 draft brief needs attention' : count + ' draft briefs need attention',
    loadingBriefs: 'Loading recent briefings…', briefsUnavailable: 'Recent briefings could not load.',
    files: 'Recent policy files', fileLink: 'View all policy files', noFiles: 'No policy files yet.', create: 'Create a policy file', created: 'Created',
    loadingFiles: 'Loading recent policy files…', filesUnavailable: 'Recent policy files could not load.',
    unread: 'Unread changes', showAll: 'Show all policy files',
    unreadSummary: (total: number, files: number) => total + ' unread ' + (total === 1 ? 'change' : 'changes') + ' across ' + files + ' ' + (files === 1 ? 'file' : 'files'),
    unreadEmpty: 'No unread changes in stored observations. This does not mean nothing changed at a source: changes appear only after configured checks record them, and coverage may be incomplete. Review coverage below.',
    unreadForYou: 'Unread for you',
    reviewGroupLabel: 'Mark shown changes read',
    reviewShownLabel: (count: number) => count === 1 ? 'Mark 1 shown change read for me'
      : 'Mark ' + count + ' shown changes read for me',
    reviewPending: 'Marking shown changes read…',
    reviewOnlyShown: (count: number) => 'Applies only to the ' + count + ' ' + (count === 1 ? 'change' : 'changes') + ' shown on this page, not other pages or the whole file. This changes only your personal read state, not shared workflow; new or later changes stay unread, and you can undo.',
    reviewUnavailable: 'Reviewing shown changes is temporarily unavailable. Unread state remains personal to you, and this view does not mean nothing changed at a source.',
    reviewSuccess: (newlyRead: number, alreadyRead: number) => newlyRead === 0
      ? 'All ' + alreadyRead + ' shown ' + (alreadyRead === 1 ? 'change was' : 'changes were') + ' already read for you. Nothing new was marked.'
      : 'Marked ' + newlyRead + ' shown ' + (newlyRead === 1 ? 'change' : 'changes') + ' read for you'
        + (alreadyRead > 0 ? '; ' + alreadyRead + ' ' + (alreadyRead === 1 ? 'was' : 'were') + ' already read' : '')
        + '. This changes only your read state.',
    reviewError: 'Couldn’t mark the shown changes read. Nothing was changed. Try again.',
    reviewErrorUnavailable: 'Reviewing shown changes is temporarily unavailable. Nothing was changed. Your shown changes are still here; try again.',
    reviewUndoLabel: 'Undo',
    reviewUndoAria: 'Undo marking these shown changes read',
    reviewUndoing: 'Undoing…',
    reviewUndone: (restoredCount: number) => restoredCount === 0
      ? 'Review undone; those changes were already read by your earlier receipt.'
      : 'Undid review: ' + restoredCount + ' ' + (restoredCount === 1 ? 'change is' : 'changes are') + ' unread again for you.',
    reviewUndoAlready: 'Review was already undone. No further changes were made.',
    reviewUndoNotFound: 'That review could not be found for your account. Nothing was changed.',
    reviewUndoInvalid: 'Couldn’t undo that review. Nothing was changed. Try again.',
    reviewUndoUnavailable: 'Undoing a review is temporarily unavailable. Nothing was changed; try again.',
    pageSummary: (shown: number, total: number) => 'Showing ' + shown + ' of ' + total + ' unread ' + (total === 1 ? 'change' : 'changes') + '.',
    pageSummaryLater: (shown: number, total: number) => 'Showing ' + shown + ' unread ' + (shown === 1 ? 'change' : 'changes') + ' on this page · ' + total + ' unread ' + (total === 1 ? 'change' : 'changes') + ' in total.',
    paginationLabel: 'Unread inbox pages',
    nextPage: 'Next page',
    newestUnread: 'Newest unread',
    cursorEmpty: 'This page has no remaining unread changes. Some unread changes may be on earlier pages.',
    invalidCursor: 'This inbox page link is not valid. Showing the newest unread changes.',
    pageLoaded: (count: number) => 'Page loaded: ' + count + ' unread ' + (count === 1 ? 'change' : 'changes') + '.',
    filesNotOnPage: (count: number) => count === 1 ? '1 unread file is not shown on this page.' : count + ' unread files are not shown on this page.',
    fileUnread: (count: number) => count + ' unread ' + (count === 1 ? 'change' : 'changes'),
    fileCountUnavailable: 'This file has unread changes; its total is outside the bounded file list.',
    filesPreviewBound: (shown: number, total: number) => 'Showing ' + shown + ' of ' + total + ' readable files. Unread totals above cover all readable files; this file list is bounded.',
    assignmentsBound: 'Shared assignment, backup, due date and resolution are temporarily unavailable. This inbox’s unread state is personal to you; no shared owner, backup or resolution is shown.',
    assignmentsShared: 'Shared assignment, backup, due date and resolution are available on each item below. They are shared with other readers and separate from your personal unread state.',
    published: 'Source-reported date',
    fileLabel: 'File', sourceLabel: 'Source', languageLabel: 'Language', firstObserved: 'First observed',
    unknownSource: 'Other source', unreadListLabel: 'Unread changes by policy file',
    languages: { en: 'English', fr: 'French', unknown: 'Language unknown' },
    coverage: 'Coverage gaps', coverageLink: 'Open policy files',
    coverageSummary: (gaps: number, unchecked: number, unmonitored: number, unknown: number) => gaps + ' with failed, partial or incomplete configured coverage · ' + unchecked + ' configured, no successful check yet · ' + unmonitored + ' not monitored · ' + unknown + ' unknown',
    coveragePreviewBound: (shown: number, total: number, truncated: boolean) => 'Coverage counts below reflect ' + shown + ' of ' + total + ' readable files.' + (truncated ? ' Some lane or criteria data exceeded the bounded read, so affected coverage is marked unknown.' : ''),
    coverageBoundary: 'Coverage comes only from stored source observations. A saved or published date is not proof that a source was checked.',
    coverageNoFiles: 'No policy files are readable yet, so there are no monitoring criteria or stored coverage observations to show.',
    coverageNone: 'No coverage gap is recorded in the stored observations for these files.',
    coveragePreviewIncomplete: 'No gap is recorded among the files in this bounded view; other readable files are outside it.',
    coverageStates: { success: 'Last check succeeded', gap: 'Coverage gap', 'not-checked': 'Configured, no successful check yet', 'not-monitored': 'Not monitored — no source or language configured', unknown: 'Coverage unknown' },
    laneStates: { success: 'Last check succeeded', partial: 'Last check partial — coverage not confirmed', failed: 'Last check failed', 'not-checked': 'No check recorded' },
    laneUnfinished: 'The run did not confirm coverage through',
    laneCoverageThrough: (value: string) => 'Coverage through ' + value,
    laneGaps: (count: number) => count + ' recorded ' + (count === 1 ? 'gap' : 'gaps'),
    noLanes: 'No source or language is configured for this file.',
    noLanesYet: 'No source lane is recorded yet for the configured language.',
    lanesUnavailable: 'Source or language details are incomplete in the bounded coverage read.',
    configuredLanguages: (languages: Array<'en' | 'fr'>) => 'Monitoring configured for ' + languages.map(language => language === 'en' ? 'English' : 'French').join(' and ') + '.',
    unconfiguredLanguages: (languages: Array<'en' | 'fr'>) => languages.map(language => language === 'en' ? 'English' : 'French').join(' and ') + ' ' + (languages.length === 1 ? 'is' : 'are') + ' not configured for monitoring.',
    missingLanguages: (languages: Array<'en' | 'fr'>) => languages.map(language => language === 'en' ? 'English' : 'French').join(' and ') + ' ' + (languages.length === 1 ? 'is' : 'are') + ' configured but never successfully checked.',
    addTerms: 'Edit monitoring terms on this file',
    lastSuccess: (value: string) => 'Last successful check ' + value,
    secondaryTitle: 'More in this workspace',
    secondaryDescription: 'Recent policy files, briefings and watch updates are kept below your inbox and coverage.',
  },
  fr: {
    title: 'Boîte de réception', description: 'Changements non lus et lacunes de couverture dans les dossiers que vous pouvez consulter.',
    pageUnavailableTitle: 'Boîte de réception indisponible',
    pageUnavailable: 'Cette vue n’a pas pu être chargée. Vos dossiers, notes de breffage et liste de veille enregistrés sont inchangés. Réessayez.',
    deniedTitle: 'Espace de travail inaccessible', denied: 'Cet espace de travail ou cette page n’est pas accessible avec votre compte.',
    backToWorkspaces: 'Vos espaces de travail',
    inbox: 'Activité', reviewed: 'Examiné', reviewing: 'En cours…', markedReviewed: 'Marqué comme examiné.',
    firstVisit: 'Première visite', firstVisitDetail: 'Aucune visite antérieure à comparer.',
    loadingActivity: 'Chargement de l’activité…', activityUnavailable: 'L’activité n’a pas pu être chargée.', retry: 'Réessayer',
    newSince: (total: number) => total === 0 ? 'Rien de nouveau depuis votre dernière visite'
      : total === 1 ? '1 nouveauté depuis votre dernière visite' : total + ' nouveautés depuis votre dernière visite',
    newBreakdown: (counts: { checks: number; briefs: number; files: number }) => [
      counts.checks ? counts.checks + ' ' + (counts.checks === 1 ? 'vérification' : 'vérifications') : null,
      counts.briefs ? counts.briefs + ' ' + (counts.briefs === 1 ? 'note' : 'notes') : null,
      counts.files ? counts.files + ' ' + (counts.files === 1 ? 'dossier' : 'dossiers') : null,
    ].filter(Boolean).join(' · '),
    needAction: (count: number) => count === 1 ? '1 élément à traiter' : count + ' éléments à traiter',
    flagged: (count: number) => count === 1 ? '1 élément signalé' : count + ' éléments signalés',
    draftBriefs: (count: number) => count === 1 ? '1 note en brouillon' : count + ' notes en brouillon',
    watch: 'Mis à jour récemment', watchLink: 'Ouvrir la liste de veille', noWatched: 'Aucune entrée de veille n’est enregistrée pour le moment.',
    noChecks: 'Aucune vérification complète pour le moment.', noChecksUnavailable: 'Aucune vérification complète ne peut être exécutée tant que les vérifications de la Gazette sont indisponibles.',
    unreadable: 'Aucun résultat récent enregistré n’a pu être lu.', partial: 'Certains résultats récents enregistrés sont indisponibles.',
    watchSummary: (count: number, flags: number, available: boolean) => count + ' enregistrées' + (flags ? ' · ' + flags + ' signalées' : '') + ' · ' + (available ? 'vérifications disponibles' : 'vérifications indisponibles'),
    loadingWatch: 'Chargement des vérifications récentes…', watchUnavailable: 'Les vérifications récentes n’ont pas pu être chargées.',
    briefings: 'Notes de breffage récentes', briefingLink: 'Voir toutes les notes', noBriefs: 'Aucune note de breffage enregistrée pour le moment. Les notes enregistrées apparaissent ici après leur préparation à partir d’un dossier.',
    draftAttention: (count: number) => count === 1 ? '1 note en brouillon à revoir' : count + ' notes en brouillon à revoir',
    loadingBriefs: 'Chargement des notes récentes…', briefsUnavailable: 'Les notes récentes n’ont pas pu être chargées.',
    files: 'Dossiers récents', fileLink: 'Voir tous les dossiers', noFiles: 'Aucun dossier pour le moment.', create: 'Créer un dossier', created: 'Créé le',
    loadingFiles: 'Chargement des dossiers récents…', filesUnavailable: 'Les dossiers récents n’ont pas pu être chargés.',
    unread: 'Changements non lus', showAll: 'Voir tous les dossiers',
    unreadSummary: (total: number, files: number) => total + ' ' + (total === 1 ? 'changement non lu' : 'changements non lus') + ' dans ' + files + ' ' + (files === 1 ? 'dossier' : 'dossiers'),
    unreadEmpty: 'Aucun changement non lu dans les observations enregistrées. Cela ne signifie pas que rien n’a changé à la source : les changements n’apparaissent qu’après leur consignation par les vérifications configurées, et la couverture peut être incomplète. Consultez la couverture ci-dessous.',
    unreadForYou: 'Non lu pour vous',
    reviewGroupLabel: 'Marquer les changements affichés comme lus',
    reviewShownLabel: (count: number) => count === 1 ? 'Marquer 1 changement affiché comme lu pour moi'
      : 'Marquer ' + count + ' changements affichés comme lus pour moi',
    reviewPending: 'Marquage des changements affichés comme lus…',
    reviewOnlyShown: (count: number) => 'S’applique seulement ' + (count === 1 ? 'au ' + count + ' changement affiché sur cette page' : 'aux ' + count + ' changements affichés sur cette page') + ', et non aux autres pages ni au dossier entier. Cela change uniquement votre état de lecture personnel, pas le flux de travail partagé; les changements nouveaux ou ultérieurs restent non lus, et vous pouvez annuler.',
    reviewUnavailable: 'La révision des changements affichés est temporairement indisponible. L’état non lu demeure personnel et cette vue ne signifie pas que rien n’a changé à la source.',
    reviewSuccess: (newlyRead: number, alreadyRead: number) => newlyRead === 0
      ? (alreadyRead === 1 ? 'Le changement affiché était déjà lu pour vous. Rien de nouveau n’a été marqué.'
        : 'Les ' + alreadyRead + ' changements affichés étaient déjà lus pour vous. Rien de nouveau n’a été marqué.')
      : 'Marqué ' + newlyRead + ' ' + (newlyRead === 1 ? 'changement affiché comme lu' : 'changements affichés comme lus') + ' pour vous'
        + (alreadyRead > 0 ? '; ' + alreadyRead + (alreadyRead === 1 ? ' était déjà lu' : ' étaient déjà lus') : '')
        + '. Cela change uniquement votre état de lecture.',
    reviewError: 'Impossible de marquer les changements affichés comme lus. Rien n’a été modifié. Réessayez.',
    reviewErrorUnavailable: 'La révision des changements affichés est temporairement indisponible. Rien n’a été modifié. Vos changements affichés sont toujours là; réessayez.',
    reviewUndoLabel: 'Annuler',
    reviewUndoAria: 'Annuler le marquage de ces changements affichés comme lus',
    reviewUndoing: 'Annulation…',
    reviewUndone: (restoredCount: number) => restoredCount === 0
      ? 'Révision annulée; ces changements étaient déjà lus par votre reçu précédent.'
      : 'Révision annulée : ' + restoredCount + ' ' + (restoredCount === 1 ? 'changement est de nouveau non lu' : 'changements sont de nouveau non lus') + ' pour vous.',
    reviewUndoAlready: 'La révision avait déjà été annulée. Aucune autre modification n’a été apportée.',
    reviewUndoNotFound: 'Cette révision est introuvable pour votre compte. Rien n’a été modifié.',
    reviewUndoInvalid: 'Impossible d’annuler cette révision. Rien n’a été modifié. Réessayez.',
    reviewUndoUnavailable: 'L’annulation d’une révision est temporairement indisponible. Rien n’a été modifié; réessayez.',
    pageSummary: (shown: number, total: number) => 'Affichage de ' + shown + ' sur ' + total + ' ' + (total === 1 ? 'changement non lu' : 'changements non lus') + '.',
    pageSummaryLater: (shown: number, total: number) => 'Affichage de ' + shown + ' ' + (shown === 1 ? 'changement non lu' : 'changements non lus') + ' sur cette page · ' + total + ' ' + (total === 1 ? 'changement non lu' : 'changements non lus') + ' au total.',
    paginationLabel: 'Pages des changements non lus',
    nextPage: 'Page suivante',
    newestUnread: 'Non lus les plus récents',
    cursorEmpty: 'Cette page ne contient plus de changements non lus. Des changements non lus peuvent se trouver sur des pages précédentes.',
    invalidCursor: 'Ce lien de page de la boîte de réception n’est pas valide. Affichage des changements non lus les plus récents.',
    pageLoaded: (count: number) => 'Page chargée : ' + count + ' ' + (count === 1 ? 'changement non lu' : 'changements non lus') + '.',
    filesNotOnPage: (count: number) => count === 1 ? '1 dossier comportant des changements non lus n’est pas affiché sur cette page.' : count + ' dossiers comportant des changements non lus ne sont pas affichés sur cette page.',
    fileUnread: (count: number) => count + ' ' + (count === 1 ? 'changement non lu' : 'changements non lus'),
    fileCountUnavailable: 'Ce dossier contient des changements non lus; son total se trouve hors de la liste de dossiers limitée.',
    filesPreviewBound: (shown: number, total: number) => 'Affichage de ' + shown + ' des ' + total + ' dossiers consultables. Les comptes non lus ci-dessus couvrent tous les dossiers consultables; cette liste de dossiers est limitée.',
    assignmentsBound: 'L’attribution partagée d’un responsable et d’un suppléant, l’échéance et la résolution sont temporairement indisponibles. L’état non lu de cette boîte de réception est personnel; aucun responsable, suppléant ni résultat partagé n’est affiché.',
    assignmentsShared: 'L’attribution partagée d’un responsable et d’un suppléant, l’échéance et la résolution sont disponibles pour chaque élément ci-dessous. Elles sont partagées avec les autres lecteurs et distinctes de votre état non lu personnel.',
    published: 'Date déclarée par la source',
    fileLabel: 'Dossier', sourceLabel: 'Source', languageLabel: 'Langue', firstObserved: 'Première observation',
    unknownSource: 'Autre source', unreadListLabel: 'Changements non lus par dossier',
    languages: { en: 'Anglais', fr: 'Français', unknown: 'Langue inconnue' },
    coverage: 'Lacunes de couverture', coverageLink: 'Ouvrir les dossiers',
    coverageSummary: (gaps: number, unchecked: number, unmonitored: number, unknown: number) => gaps + ' avec couverture configurée échouée, partielle ou incomplète · ' + unchecked + ' configurés, aucune vérification réussie à ce jour · ' + unmonitored + ' non surveillés · ' + unknown + ' inconnus',
    coveragePreviewBound: (shown: number, total: number, truncated: boolean) => 'Les comptes de couverture ci-dessous portent sur ' + shown + ' des ' + total + ' dossiers consultables.' + (truncated ? ' Certaines données de sources ou de critères dépassent la lecture limitée; la couverture concernée est indiquée comme inconnue.' : ''),
    coverageBoundary: 'La couverture provient uniquement des observations de sources enregistrées. Une date enregistrée ou publiée ne prouve pas qu’une source a été contrôlée.',
    coverageNoFiles: 'Aucun dossier n’est encore consultable; il n’y a donc aucun critère de surveillance ni aucune observation de couverture enregistrée à afficher.',
    coverageNone: 'Aucune lacune de couverture n’est enregistrée dans les observations conservées pour ces dossiers.',
    coveragePreviewIncomplete: 'Aucune lacune n’est enregistrée parmi les dossiers de cet aperçu limité; d’autres dossiers consultables n’y figurent pas.',
    coverageStates: { success: 'Dernière vérification réussie', gap: 'Lacune de couverture', 'not-checked': 'Configuré, aucune vérification réussie à ce jour', 'not-monitored': 'Non surveillé — aucune source ni langue configurée', unknown: 'Couverture inconnue' },
    laneStates: { success: 'Dernière vérification réussie', partial: 'Dernière vérification partielle — aucune confirmation d’absence de nouveautés', failed: 'Échec de la dernière vérification', 'not-checked': 'Aucune vérification enregistrée' },
    laneUnfinished: 'La passe n’a pas confirmé la couverture',
    laneCoverageThrough: (value: string) => 'Couverture jusqu’au ' + value,
    laneGaps: (count: number) => count + ' ' + (count === 1 ? 'lacune enregistrée' : 'lacunes enregistrées'),
    noLanes: 'Aucune source ni langue n’est configurée pour ce dossier.',
    noLanesYet: 'Aucune voie source n’est encore enregistrée pour la langue configurée.',
    lanesUnavailable: 'Les détails des sources ou des langues sont incomplets dans la lecture de couverture limitée.',
    configuredLanguages: (languages: Array<'en' | 'fr'>) => 'Surveillance configurée pour ' + languages.map(language => language === 'en' ? 'l’anglais' : 'le français').join(' et ') + '.',
    unconfiguredLanguages: (languages: Array<'en' | 'fr'>) => languages.map(language => language === 'en' ? 'L’anglais' : 'Le français').join(' et ') + ' ' + (languages.length === 1 ? 'n’est pas configuré' : 'ne sont pas configurés') + ' pour la surveillance.',
    missingLanguages: (languages: Array<'en' | 'fr'>) => languages.map(language => language === 'en' ? 'L’anglais' : 'Le français').join(' et ') + ' ' + (languages.length === 1 ? 'est configuré, mais aucune vérification réussie n’a encore été enregistrée' : 'sont configurés, mais aucune vérification réussie n’a encore été enregistrée') + '.',
    addTerms: 'Modifier les termes de surveillance de ce dossier',
    lastSuccess: (value: string) => 'Dernière vérification réussie ' + value,
    secondaryTitle: 'Plus dans cet espace de travail',
    secondaryDescription: 'Les dossiers récents, les notes de breffage et la mise à jour de la veille sont conservés sous votre boîte de réception et votre couverture.',
  },
};

type Language = keyof typeof copy;
type LoaderData = Route.ComponentProps['loaderData'];
type Overview = Extract<LoaderData, { workspace: object }>;
type Deferred = Overview['deferred'];
type Workspace = Overview['workspace'];

export async function loader({ context, url, params }: Route.LoaderArgs) {
  const gate = workspaceGate(context);
  const { headers, database } = gate;
  try {
    const user = { id: gate.userId };
    const actor = { userId: user.id, workspaceId: params.workspaceId };
    if (url.searchParams.get('digest') === 'preview' && !featureDenial(context, 'workspace.core')) {
      const { digestPreview, files, fileCount, filesTruncated, coverageTruncated } =
        await readWorkspaceInbox(database, actor, { includeDigestPreview: true });
      const coverage = { files: files.map(({ id, title, coverage }) => ({ id, title, coverage })),
        fileCount, filesTruncated, coverageTruncated };
      return data({ workspaceId: actor.workspaceId, digestPreview, coverage }, { headers });
    }
    const env = context.get(appEnv);
    const gazetteAvailable = Boolean(await workspaceGazetteRequest(env, gate));
    const resolved = resolvedWorkspace(gate);
    const overview = await readWorkspaceOverview(database, actor, { gazetteAvailable }, resolved);
    const assignableMembers = overview.workspace.canWritePolicy
      ? await listAssignableMembers(database, actor, resolved).catch(() => [])
      : [];
    const afterToken = url.searchParams.get('after');
    let cursor: WorkspaceInboxCursor | null = null;
    let inboxAfter: string | null = null;
    let inboxCursorInvalid = false;
    if (afterToken !== null) {
      try {
        cursor = parseWorkspaceInboxCursor(afterToken, actor.workspaceId);
        inboxAfter = afterToken;
      } catch {
        inboxCursorInvalid = true;
      }
    }
    // The detailed inbox streams beside the overview batch so a slow secondary
    // read cannot block first paint; the rejection is surfaced by <Await>.
    const inbox = cursor ? readWorkspaceInbox(database, actor, { cursor }) : readWorkspaceInbox(database, actor);
    inbox.catch(() => undefined);
    // The "Live now" entry is a positive affordance only: it streams beside the
    // overview batch, and a denied gate, preview off, unavailable feed or stale
    // signal all resolve to unavailable, which renders nothing.
    const live = featureState(context, 'workspace.parlvu').allowed && env.PARLVU_PREVIEW === 'on'
      ? loadCalendarLive(env)
      : Promise.resolve({ state: 'unavailable' } as const);
    return data({
      workspace: overview.workspace, gazetteAvailable: overview.gazetteAvailable,
      visitBaseline: overview.visitBaseline, deferred: { ...overview.deferred, live },
      inbox, assignableMembers, inboxAfter, inboxCursorInvalid,
    }, { headers });
  } catch (error) {
    return workspaceReadError(error, headers);
  }
}

const MAX_SHOWN_REVIEW_ITEMS = 50;
const MAX_REVIEW_ID_LENGTH = 200;

function parseShownReviewItems(form: FormData): WorkspaceInboxReviewItem[] | null {
  const fileIds = form.getAll('fileId');
  const positions = form.getAll('position');
  const eventIds = form.getAll('eventId');
  if (fileIds.length < 1 || fileIds.length > MAX_SHOWN_REVIEW_ITEMS
    || positions.length !== fileIds.length || eventIds.length !== fileIds.length) return null;
  const items: WorkspaceInboxReviewItem[] = [];
  for (let index = 0; index < fileIds.length; index += 1) {
    const fileId = fileIds[index];
    const rawPosition = positions[index];
    const eventId = eventIds[index];
    if (typeof fileId !== 'string' || typeof rawPosition !== 'string' || typeof eventId !== 'string') return null;
    if (!/^\d+$/u.test(rawPosition)) return null;
    const position = Number(rawPosition);
    if (!Number.isSafeInteger(position) || position < 1) return null;
    items.push({ fileId, position, eventId });
  }
  return items;
}

function parseReviewId(form: FormData): string | null {
  const values = form.getAll('reviewId');
  if (values.length !== 1) return null;
  const [value] = values;
  if (typeof value !== 'string' || value.length === 0 || value.length > MAX_REVIEW_ID_LENGTH || value.trim().length === 0) return null;
  return value;
}

function shownReviewStatus(state: WorkspaceInboxShownReviewResult['state']) {
  return state === 'invalid' ? 400 : state === 'unavailable' ? 503 : 200;
}

function undoReviewStatus(state: WorkspaceInboxReviewUndoResult['state']) {
  return state === 'invalid' ? 400 : state === 'unavailable' ? 503 : state === 'not-found' ? 404 : 200;
}

export async function action({ context, request, url }: Route.ActionArgs) {
  if (request.method !== 'POST') throw new Response(null, { status: 405, headers: { Allow: 'POST' } });
  const gate = workspaceGate(context);
  const { headers, database } = gate;
  let form: FormData;
  try { form = await readWorkspaceForm(request); }
  catch (error) {
    const status = error instanceof RequestInputError ? error.status : 400;
    return data(null, { status, headers });
  }
  const intent = form.get('intent');
  if (typeof intent === 'string' && isPolicyWorkflowIntent(intent)) {
    return runPolicyFileWorkflowIntent({
      intent, form, database, headers,
      actor: { workspaceId: gate.workspaceId, userId: gate.userId },
      resolved: resolvedWorkspace(gate),
    });
  }
  if (intent === 'review-shown') {
    const items = parseShownReviewItems(form);
    if (!items) return data<WorkspaceInboxShownReviewResult>({ state: 'invalid' }, { status: 400, headers });
    const actor = { workspaceId: gate.workspaceId, userId: gate.userId };
    try {
      const result = await reviewWorkspaceInboxShown(database, actor, { items });
      return data(result, { status: shownReviewStatus(result.state), headers });
    } catch (error) {
      if (error instanceof RequestInputError) return data<WorkspaceInboxShownReviewResult>({ state: 'invalid' }, { status: 400, headers });
      if (error instanceof WorkspaceAccessError) return workspaceReadError(error, headers);
      return data<WorkspaceInboxShownReviewResult>({ state: 'unavailable' }, { status: 503, headers });
    }
  }
  if (intent === 'undo-review') {
    const reviewId = parseReviewId(form);
    if (!reviewId) return data<WorkspaceInboxReviewUndoResult>({ state: 'invalid' }, { status: 400, headers });
    const actor = { workspaceId: gate.workspaceId, userId: gate.userId };
    try {
      const result = await undoWorkspaceInboxReview(database, actor, reviewId);
      return data(result, { status: undoReviewStatus(result.state), headers });
    } catch (error) {
      if (error instanceof RequestInputError) return data<WorkspaceInboxReviewUndoResult>({ state: 'invalid' }, { status: 400, headers });
      if (error instanceof WorkspaceAccessError) return workspaceReadError(error, headers);
      return data<WorkspaceInboxReviewUndoResult>({ state: 'unavailable' }, { status: 503, headers });
    }
  }
  // Only the Reviewed action moves the visit baseline; a page load never does.
  if (intent !== 'review') return data(null, { status: 400, headers });
  try {
    // The write keeps its own requireWorkspace; only the extra auth call is gone.
    await markVisited(database, { userId: gate.userId, workspaceId: gate.workspaceId }, new Date().toISOString());
  } catch (error) {
    if (error instanceof RequestInputError) return data(null, { status: error.status, headers });
    return workspaceReadError(error, headers);
  }
  // Back to the same page, keeping the language path and any query.
  return redirect(url.pathname + url.search, { headers });
}

export function headers({ loaderHeaders, parentHeaders }: Route.HeadersArgs) {
  return parentHeaders.has('Cache-Control') ? parentHeaders : loaderHeaders;
}

export function meta({ location }: Route.MetaArgs) {
  const params = new URLSearchParams(location.search);
  const language = languageFromParams(params);
  const title = params.get('digest') === 'preview' ? workspaceDigestCopy[language].title : copy[language].title;
  return [{ title: title + ' · CivicSignal' }];
}

function LinkedSectionHeader({ id, title, link }: {
  id: string; title: string; link?: { label: string; target: string };
}) {
  return <SectionHeader id={id} title={title}
    action={link && <Link to={link.target}>{link.label}</Link>} />;
}

// Streaming placeholders reserve height and say what is loading; the text is polite,
// not assertive, because a secondary panel arriving late is not an emergency.
function PanelLoading({ message }: { message: string }) {
  return <div className="workspace-home-panel-loading" role="status" aria-live="polite">
    <p>{message}</p>
    <span className="workspace-home-skeleton" aria-hidden="true" />
    <span className="workspace-home-skeleton" aria-hidden="true" />
  </div>;
}

function PanelError({ message, retry }: { message: string; retry: string }) {
  const location = useLocation();
  return <div className="workspace-home-panel-error" role="alert">
    <p>{message}</p>
    <a href={location.pathname + location.search}>{retry}</a>
  </div>;
}

// The live read is secondary, so it streams: the entry appears only after the
// API confirms a fresh live session, and nothing renders for offline, stale or
// unavailable reads. The polite fallback reserves no space and says what it is
// checking.
function LiveNow({ live, workspace, language }: {
  live: Deferred['live']; workspace: Workspace; language: Language;
}) {
  const t = liveOverviewCopy[language];
  return <Suspense fallback={<p className="workspace-home-live-loading" role="status" aria-live="polite">{t.loading}</p>}>
    <Await resolve={live} errorElement={null}>
      {status => {
        const session = liveNowSession(status);
        return session ? <section className="workspace-home-live" aria-labelledby="home-live">
          <h2 id="home-live">{t.liveNow}</h2>
          <p className="workspace-home-live-title">{session.title}</p>
          <p className="workspace-home-live-detail">{t.detail}</p>
          <Link className="workspace-home-live-link" to={workspaceLiveHref(workspace.id, session.id, language)}>{t.watch}</Link>
        </section> : null;
      }}
    </Await>
  </Suspense>;
}

function InboxStrip({ inbox, visitBaseline, workspace, language }: {
  inbox: Deferred['inbox']; visitBaseline: string | null; workspace: Workspace; language: Language;
}) {
  const t = copy[language];
  // Static/declarative router renders have no data-router navigation context;
  // treat them as idle instead of throwing from useNavigation().
  const navigation = useContext(UNSAFE_DataRouterNavigationContext)?.navigation;
  const reviewing = navigation?.state !== undefined && navigation.state !== 'idle'
    && navigation.formData?.get('intent') === 'review';
  const [announced, setAnnounced] = useState(false);
  const wasReviewing = useRef(false);
  useEffect(() => {
    // Announce only the transition back to idle after a Reviewed submission;
    // the region starts empty so a first paint never announces anything.
    if (reviewing) setAnnounced(false);
    else if (wasReviewing.current) setAnnounced(true);
    wasReviewing.current = reviewing;
  }, [reviewing]);
  const watchlist = localeHref(workspaceWatchlistHref(workspace.id), language);
  const briefings = localeHref(workspaceBriefingsHref(workspace.id), language);
  return <section className="workspace-home-inbox" aria-labelledby="home-inbox">
    <div className="workspace-home-inbox-head">
      <h2 id="home-inbox">{t.inbox}</h2>
      <form method="post" className="workspace-home-review">
        <input type="hidden" name="intent" value="review" />
        <button type="submit" disabled={reviewing}>{reviewing ? t.reviewing : t.reviewed}</button>
      </form>
    </div>
    {visitBaseline === null && <p className="workspace-home-inbox-baseline">
      <strong>{t.firstVisit}</strong> <span>{t.firstVisitDetail}</span>
    </p>}
    <Suspense fallback={<p className="workspace-home-inbox-loading" role="status" aria-live="polite">{t.loadingActivity}</p>}>
      <Await resolve={inbox} errorElement={<PanelError message={t.activityUnavailable} retry={t.retry} />}>
        {activity => {
          const fresh = activity.newSinceVisit.checks + activity.newSinceVisit.briefs + activity.newSinceVisit.files;
          const urgent = activity.flagCount + activity.draftBriefCount;
          return <>
            {visitBaseline !== null && <p className="workspace-home-inbox-new">
              {t.newSince(fresh)}
              {fresh > 0 && <span className="workspace-home-inbox-breakdown"> · {t.newBreakdown(activity.newSinceVisit)}</span>}
            </p>}
            {urgent > 0 && <p className="workspace-home-inbox-action">
              <span>{t.needAction(urgent)}</span>
              {activity.flagCount > 0 && <Link to={watchlist}>{t.flagged(activity.flagCount)}</Link>}
              {activity.draftBriefCount > 0 && <Link to={briefings}>{t.draftBriefs(activity.draftBriefCount)}</Link>}
            </p>}
          </>;
        }}
      </Await>
    </Suspense>
    {announced && <p className="sr-only" role="status">{t.markedReviewed}</p>}
  </section>;
}

type RecentWatchOverview = {
  recentChecks: RecentWorkspaceWatch[]; hasWatchedItems: boolean; hasUnavailableChecks: boolean; gazetteAvailable: boolean;
};

// One ordered decision keeps the empty copy distinct: none watched, checks cannot run
// (Gazette off), saved results could not be read, or nothing has completed yet.
function recentWatchEmptyState(overview: RecentWatchOverview) {
  if (overview.recentChecks.length > 0) return null;
  if (!overview.hasWatchedItems) return 'noWatched' as const;
  if (!overview.gazetteAvailable) return 'noChecksUnavailable' as const;
  if (overview.hasUnavailableChecks) return 'unreadable' as const;
  return 'noChecks' as const;
}

function recentWatchShowsPartial(overview: RecentWatchOverview) {
  return overview.recentChecks.length > 0 && overview.hasUnavailableChecks;
}

function RecentWatchRow({ entry, language, workspaceId, gazetteAvailable }: {
  entry: RecentWorkspaceWatch; language: Language; workspaceId: string; gazetteAvailable: boolean;
}) {
  const t = workspaceWatchCopy[language];
  const id = useId();
  const detail = entry.kind === 'provision' ? policyWatchHref(workspaceId, entry.file.id) : policyGazetteHref(workspaceId, entry.file.id);
  const stateLabel = entry.state === 'not-watching-exclusions' ? t.excluded : t.states[entry.state];
  return <li className="workspace-editorial-row">
    <div>
      <h3 className="workspace-editorial-title">
        <Link to={localeHref(detail, language)} lang={entry.language} aria-describedby={id}>{entry.title}</Link>
      </h3>
      <p className="workspace-editorial-meta workspace-home-watch-meta" id={id}>
        <Link to={localeHref(policyFileHref(workspaceId, entry.file.id), language)}>{entry.file.title}</Link>
        <span>{t[entry.kind]} · {t[entry.language]}</span>
      </p>
    </div>
    <div className="workspace-home-watch-result">
      <p>{summarizeWorkspaceWatch(entry.result, t, { state: entry.state, canCheck: gazetteAvailable })}</p>
      <p className="workspace-editorial-meta">
        <StatusBadge tone={watchStateTone[entry.state]}>{stateLabel}</StatusBadge>{' · '}
        {t.checked}{' '}
        <time dateTime={entry.result.checkedAt}>{briefCheckTime(entry.result.checkedAt, language)}</time>
      </p>
    </div>
  </li>;
}

function RecentWatch({ checks, inbox, gazetteAvailable, workspace, language }: {
  checks: Deferred['checks']; inbox: Deferred['inbox']; gazetteAvailable: boolean; workspace: Workspace; language: Language;
}) {
  const t = copy[language];
  return <section className="workspace-home-watch workspace-surface-section" aria-labelledby="home-updated">
    <SectionHeader id="home-updated" title={t.watch}
      action={<Link to={localeHref(workspaceWatchlistHref(workspace.id), language)}>{t.watchLink}</Link>} />
    <Suspense fallback={<PanelLoading message={t.loadingWatch} />}>
      <Await resolve={inbox} errorElement={<PanelError message={t.watchUnavailable} retry={t.retry} />}>
        {activity => <>
          {/* Watch summary text uses t.watchSummary(watchCount, flagCount, gazetteAvailable) for the counts below. */}
          <p className="workspace-watch-summary">{t.watchSummary(activity.watchCount, activity.flagCount, gazetteAvailable)}</p>
          <Suspense fallback={<PanelLoading message={t.loadingWatch} />}>
            <Await resolve={checks} errorElement={<PanelError message={t.watchUnavailable} retry={t.retry} />}>
              {recentChecks => {
                const signals = {
                  recentChecks, hasWatchedItems: activity.hasWatchedItems,
                  hasUnavailableChecks: activity.hasUnavailableChecks, gazetteAvailable,
                };
                const empty = recentWatchEmptyState(signals);
                return <>
                  {recentChecks.length ? <ul className="workspace-editorial-list" role="list">
                    {recentChecks.map(entry => <RecentWatchRow key={JSON.stringify([entry.kind, entry.file.id, entry.id])}
                      entry={entry} language={language} workspaceId={workspace.id} gazetteAvailable={gazetteAvailable} />)}
                  </ul> : empty && <WorkspaceEmpty title={t[empty]} />}
                  {recentWatchShowsPartial(signals) && <p className="workspace-editorial-meta">{t.partial}</p>}
                </>;
              }}
            </Await>
          </Suspense>
        </>}
      </Await>
    </Suspense>
  </section>;
}

function RecentBriefings({ briefs, inbox, workspace, language }: {
  briefs: Deferred['briefs']; inbox: Deferred['inbox']; workspace: Workspace; language: Language;
}) {
  const t = copy[language];
  const briefCopy = savedBriefCopy[language];
  const briefings = localeHref(workspaceBriefingsHref(workspace.id), language);
  return <section className="workspace-surface-section" aria-labelledby="home-briefings">
    <SectionHeader id="home-briefings" title={t.briefings} action={<Link to={briefings}>{t.briefingLink}</Link>} />
    <Suspense fallback={null}>
      <Await resolve={inbox} errorElement={<PanelError message={t.briefsUnavailable} retry={t.retry} />}>
        {activity => activity.draftBriefCount > 0
          ? <p className="workspace-home-brief-drafts"><Link to={briefings}>{t.draftAttention(activity.draftBriefCount)}</Link></p>
          : null}
      </Await>
    </Suspense>
    <Suspense fallback={<PanelLoading message={t.loadingBriefs} />}>
      <Await resolve={briefs} errorElement={<PanelError message={t.briefsUnavailable} retry={t.retry} />}>
        {recentBriefs => recentBriefs.length ? <ul className="workspace-editorial-list" role="list">{recentBriefs.map(brief => {
          const date = new Intl.DateTimeFormat(language === 'fr' ? 'fr-CA' : 'en-CA', { day: 'numeric', month: 'short' })
            .format(brief.savedAt);
          const href = localeHref(savedBriefHref(workspace.id, brief.fileId, brief.id), language);
          return <li className="workspace-editorial-row" key={JSON.stringify([brief.fileId, brief.id])}>
            <div>
              <h3 className="workspace-editorial-title">
                <Link to={href} aria-label={(brief.firstLine || brief.title) + ' · ' + date}>{brief.firstLine || brief.title}</Link>
              </h3>
              <p className="workspace-editorial-meta">{briefCopy.counts(brief.sourceCount, brief.noteCount)} · {date}</p>
            </div>
          </li>;
        })}</ul> : <WorkspaceEmpty title={t.noBriefs} />}
      </Await>
    </Suspense>
  </section>;
}

function RecentFiles({ files, workspace, language, showSetup }: {
  files: Deferred['files']; workspace: Workspace; language: Language; showSetup: boolean;
}) {
  const t = copy[language];
  const fileList = localeHref(workspaceFilesHref(workspace.id), language);
  const canStart = workspace.canWritePolicy && showSetup;
  const formatter = new Intl.DateTimeFormat(language === 'fr' ? 'fr-CA' : 'en-CA', { dateStyle: 'medium', timeZone: 'America/Toronto' });
  return <section className="workspace-surface-section" aria-labelledby="home-policy-files">
    <SectionHeader id="home-policy-files" title={t.files} action={<Link to={fileList}>{t.fileLink}</Link>} />
    <Suspense fallback={<PanelLoading message={t.loadingFiles} />}>
      <Await resolve={files} errorElement={<PanelError message={t.filesUnavailable} retry={t.retry} />}>
        {recentFiles => recentFiles.length ? <ul className="workspace-editorial-list" role="list">{recentFiles.map(file => <li className="workspace-editorial-row" key={file.id}>
          <div>
            <h3 className="workspace-editorial-title"><Link to={localeHref(policyFileHref(workspace.id, file.id), language)}>{file.title}</Link></h3>
            <p className="workspace-editorial-meta">{t.created}{' '}
              <time dateTime={new Date(file.createdAt).toISOString()}>{formatter.format(file.createdAt)}</time>
            </p>
          </div>
        </li>)}</ul> : <WorkspaceEmpty title={t.noFiles}
          action={canStart ? <Link to={localeHref(policySetupHref(workspace.id), language)}>{setupCopy[language].setupLink}</Link> : undefined} />}
      </Await>
    </Suspense>
  </section>;
}

function inboxDate(value: string, language: Language) {
  const date = new Date(value);
  if (Number.isNaN(date.getTime())) return value;
  return new Intl.DateTimeFormat(language === 'fr' ? 'fr-CA' : 'en-CA', {
    dateStyle: 'medium', timeStyle: 'short', timeZone: 'America/Toronto',
  }).format(date);
}

function groupItemsByFile(items: WorkspaceInboxItem[]) {
  const groups = new Map<string, WorkspaceInboxItem[]>();
  for (const item of items) {
    const group = groups.get(item.fileId);
    if (group) group.push(item);
    else groups.set(item.fileId, [item]);
  }
  return groups;
}

/** Set or clear the opaque inbox page cursor while preserving every other query parameter. */
export function inboxPageHref(location: { pathname: string; search: string }, after?: string | null) {
  const params = new URLSearchParams(location.search);
  if (after) params.set('after', after);
  else params.delete('after');
  const query = params.toString();
  return location.pathname + (query ? '?' + query : '');
}

type InboxReviewCopy = typeof copy['en'];
type InboxReviewFeedback =
  | { kind: 'review-success'; newlyRead: number; alreadyRead: number; reviewId: string }
  | { kind: 'review-error'; message: string }
  | { kind: 'undo-status'; message: string }
  | { kind: 'undo-error'; message: string }
  | null;

function inboxReviewFeedback(latest: 'review' | 'undo' | null,
  reviewData: WorkspaceInboxShownReviewResult | undefined,
  undoData: WorkspaceInboxReviewUndoResult | undefined,
  t: InboxReviewCopy): InboxReviewFeedback {
  if (latest === 'review' && reviewData?.state === 'success') {
    return { kind: 'review-success', newlyRead: reviewData.newlyReadCount, alreadyRead: reviewData.alreadyReadCount, reviewId: reviewData.reviewId };
  }
  if (latest === 'review' && reviewData) {
    return { kind: 'review-error', message: reviewData.state === 'unavailable' ? t.reviewErrorUnavailable : t.reviewError };
  }
  if (latest !== 'undo' || !undoData) return null;
  if (undoData.state === 'undone' || undoData.state === 'already-undone') {
    return { kind: 'undo-status', message: undoData.state === 'undone' ? t.reviewUndone(undoData.restoredCount) : t.reviewUndoAlready };
  }
  const message = undoData.state === 'unavailable' ? t.reviewUndoUnavailable
    : undoData.state === 'not-found' ? t.reviewUndoNotFound : t.reviewUndoInvalid;
  return { kind: 'undo-error', message };
}

function reviewButtonLabel(reviewPending: boolean, count: number, t: InboxReviewCopy) {
  return reviewPending ? t.reviewPending : t.reviewShownLabel(count);
}

function undoButtonLabel(undoPending: boolean, t: InboxReviewCopy) {
  return undoPending ? t.reviewUndoing : t.reviewUndoLabel;
}

function undoButtonAria(undoPending: boolean, t: InboxReviewCopy) {
  return undoPending ? t.reviewUndoing : t.reviewUndoAria;
}

function initialInboxReviewIntent(reviewData: WorkspaceInboxShownReviewResult | undefined,
  undoData: WorkspaceInboxReviewUndoResult | undefined): 'review' | 'undo' | null {
  if (undoData) return 'undo';
  return reviewData ? 'review' : null;
}

function InboxReviewShown({ inbox, destination, language, headingRef }: {
  inbox: WorkspaceInbox; destination: string; language: Language;
  headingRef: RefObject<HTMLHeadingElement | null>;
}) {
  const t = copy[language];
  const reviewFetcher = useFetcher<WorkspaceInboxShownReviewResult>({ key: 'inbox-review-shown' });
  const undoFetcher = useFetcher<WorkspaceInboxReviewUndoResult>({ key: 'inbox-review-undo' });
  const [latest, setLatest] = useState<'review' | 'undo' | null>(
    () => initialInboxReviewIntent(reviewFetcher.data, undoFetcher.data));
  const lastUndo = useRef(undoFetcher.data);
  useEffect(() => {
    if (undoFetcher.data === lastUndo.current) return;
    lastUndo.current = undoFetcher.data;
    if (undoFetcher.data?.state === 'undone' || undoFetcher.data?.state === 'already-undone') {
      headingRef.current?.focus();
    }
  }, [undoFetcher.data, headingRef]);
  useEffect(() => {
    // Keep the failed/successful review feedback and the pending Undo form visible
    // until the undo result arrives; only then switch the announced outcome.
    if (undoFetcher.data) setLatest('undo');
  }, [undoFetcher.data]);
  const reviewPending = reviewFetcher.state !== 'idle';
  const undoPending = undoFetcher.state !== 'idle';
  const feedback = inboxReviewFeedback(latest, reviewFetcher.data, undoFetcher.data, t);
  const count = inbox.items.length;
  return <div className="workspace-home-inbox-review">
    {!inbox.reviewAvailable && <p className="workspace-editorial-meta workspace-home-bound-note">
      {t.reviewUnavailable}
    </p>}
    {inbox.reviewAvailable && count > 0 && <reviewFetcher.Form method="post" action={destination}
      className="workspace-home-inbox-review-form" onSubmit={() => setLatest('review')}>
      <fieldset className="workspace-home-inbox-review-group">
        <legend className="workspace-home-inbox-review-legend">{t.reviewGroupLabel}</legend>
        <p className="workspace-editorial-meta workspace-home-inbox-review-note">{t.reviewOnlyShown(count)}</p>
        <input type="hidden" name="intent" value="review-shown" />
        {inbox.items.map(item => <Fragment key={item.eventId}>
          <input type="hidden" name="fileId" value={item.fileId} />
          <input type="hidden" name="position" value={String(item.position)} />
          <input type="hidden" name="eventId" value={item.eventId} />
        </Fragment>)}
        <button type="submit" disabled={reviewPending}>
          {reviewButtonLabel(reviewPending, count, t)}
        </button>
      </fieldset>
    </reviewFetcher.Form>}
    {feedback?.kind === 'review-success' && <div className="workspace-home-inbox-review-feedback">
      <p role="status" aria-live="polite">
        {t.reviewSuccess(feedback.newlyRead, feedback.alreadyRead)}
      </p>
      {feedback.reviewId && <undoFetcher.Form method="post" action={destination}
        className="workspace-home-inbox-undo">
        <input type="hidden" name="intent" value="undo-review" />
        <input type="hidden" name="reviewId" value={feedback.reviewId} />
        <button type="submit" disabled={undoPending} aria-label={undoButtonAria(undoPending, t)}>
          {undoButtonLabel(undoPending, t)}
        </button>
      </undoFetcher.Form>}
    </div>}
    {feedback?.kind === 'review-error' && <p className="workspace-home-inbox-review-alert" role="alert">
      {feedback.message}
    </p>}
    {feedback?.kind === 'undo-status' && <p className="workspace-home-inbox-review-status" role="status" aria-live="polite">
      {feedback.message}
    </p>}
    {feedback?.kind === 'undo-error' && <p className="workspace-home-inbox-review-alert" role="alert">
      {feedback.message}
    </p>}
  </div>;
}

function InboxItem({ item, workspaceId, language, workflowAvailable, canWrite, assignableMembers, destination }: {
  item: WorkspaceInboxItem; workspaceId: string; language: Language; workflowAvailable: boolean;
  canWrite: boolean; assignableMembers: Awaited<ReturnType<typeof listAssignableMembers>>;
  destination: string;
}) {
  const t = copy[language];
  const id = useId();
  const href = localeHref(policyFileHref(workspaceId, item.fileId), language) + '#policy-file-event-' + item.position;
  const eventLabel = historyEventKindLabel(item.eventKind, language) + ' · #' + item.position;
  const sourceName = workspaceSourceLabel(item.source, language, t.unknownSource);
  const date = item.sourceDate;
  const visibleDate = date ? workspaceSourceDateLabel(date, language) : null;
  return <li className="workspace-editorial-row">
    <div>
      <h4 className="workspace-editorial-title">
        <Link to={href} aria-describedby={id}>{historyEventKindLabel(item.eventKind, language)}</Link>
      </h4>
      <p className="workspace-inbox-item-state"><StatusBadge tone="action">{t.unreadForYou}</StatusBadge></p>
      <dl className="workspace-inbox-meta" id={id}>
        <div><dt>{t.fileLabel}</dt><dd>{item.fileTitle}</dd></div>
        <div><dt>{t.sourceLabel}</dt><dd>{sourceName}</dd></div>
        <div><dt>{t.languageLabel}</dt><dd lang={item.language === 'unknown' ? undefined : item.language}>{t.languages[item.language]}</dd></div>
        {date && visibleDate && <div><dt>{t.published}</dt><dd>{date.precision === 'year' ? visibleDate
          : <time dateTime={date.value}>{visibleDate}</time>}</dd></div>}
        <div><dt>{t.firstObserved}</dt><dd><time dateTime={item.firstObservedAt}>{inboxDate(item.firstObservedAt, language)}</time></dd></div>
      </dl>
      <PolicyFileWorkflow language={language} available={workflowAvailable} state={item.workflow ?? null}
        fileId={item.fileId} eventId={item.eventId} position={item.position} eventLabel={eventLabel}
        canWrite={canWrite} assignableMembers={assignableMembers} destination={destination} />
    </div>
  </li>;
}

function InboxFileGroup({ file, items, workspaceId, language, workflowAvailable, canWrite, assignableMembers, destination }: {
  file: WorkspaceInboxFile | undefined; items: WorkspaceInboxItem[]; workspaceId: string; language: Language;
  workflowAvailable: boolean; canWrite: boolean;
  assignableMembers: Awaited<ReturnType<typeof listAssignableMembers>>; destination: string;
}) {
  const t = copy[language];
  const firstItem = items[0];
  if (!firstItem) return null;
  const fileId = file?.id ?? firstItem.fileId;
  const fileTitle = file?.title ?? firstItem.fileTitle;
  const headingId = useId();
  return <li className="workspace-editorial-row">
    <div>
      <h3 id={headingId} className="workspace-editorial-title">
        <Link to={localeHref(policyFileHref(workspaceId, fileId), language)}>{fileTitle}</Link>
      </h3>
      <p className="workspace-editorial-meta workspace-inbox-file-count">{file ? t.fileUnread(file.unreadCount) : t.fileCountUnavailable}</p>
      <ul className="workspace-editorial-list" role="list" aria-labelledby={headingId}>
        {items.map(item => <InboxItem key={item.eventId} item={item} workspaceId={workspaceId} language={language}
          workflowAvailable={workflowAvailable} canWrite={canWrite} assignableMembers={assignableMembers}
          destination={destination} />)}
      </ul>
    </div>
  </li>;
}

function InboxPageSummary({ inbox, onCursorPage, language }: {
  inbox: WorkspaceInbox; onCursorPage: boolean; language: Language;
}) {
  const t = copy[language];
  if (inbox.items.length === 0) return null;
  return <p className="workspace-editorial-meta workspace-home-inbox-page-summary">
    {onCursorPage ? t.pageSummaryLater(inbox.items.length, inbox.unreadTotal) : t.pageSummary(inbox.items.length, inbox.unreadTotal)}
  </p>;
}

function InboxCursorAlert({ inboxCursorInvalid, newestHref, language }: {
  inboxCursorInvalid: boolean; newestHref: string; language: Language;
}) {
  const t = copy[language];
  if (!inboxCursorInvalid) return null;
  return <div className="workspace-home-inbox-alert" role="alert">
    <p>{t.invalidCursor}</p>
    <Link to={newestHref}>{t.newestUnread}</Link>
  </div>;
}

function UnreadInboxEntries({ inbox, groups, filesById, workspaceId, language, canWrite, assignableMembers,
  destination, onCursorPage, newestHref }: {
  inbox: WorkspaceInbox; groups: Map<string, WorkspaceInboxItem[]>; filesById: Map<string, WorkspaceInboxFile>;
  workspaceId: string; language: Language; canWrite: boolean;
  assignableMembers: Awaited<ReturnType<typeof listAssignableMembers>>; destination: string;
  onCursorPage: boolean; newestHref: string;
}) {
  const t = copy[language];
  if (inbox.items.length > 0) return <ul className="workspace-editorial-list" role="list" aria-label={t.unreadListLabel}>
    {[...groups.entries()].map(([fileId, items]) => <InboxFileGroup key={fileId} file={filesById.get(fileId)} items={items}
      workspaceId={workspaceId} language={language} workflowAvailable={inbox.workflowAvailable}
      canWrite={canWrite} assignableMembers={assignableMembers} destination={destination} />)}
  </ul>;
  return onCursorPage
    ? <WorkspaceEmpty title={t.cursorEmpty} action={<Link to={newestHref}>{t.newestUnread}</Link>} />
    : <WorkspaceEmpty title={t.unreadEmpty} />;
}

function InboxPager({ onCursorPage, newestHref, nextHref, language }: {
  onCursorPage: boolean; newestHref: string; nextHref: string | null; language: Language;
}) {
  const t = copy[language];
  if (!nextHref && !onCursorPage) return null;
  return <nav className="workspace-home-inbox-pager" aria-label={t.paginationLabel}>
    {onCursorPage && <Link to={newestHref}>{t.newestUnread}</Link>}
    {nextHref && <Link to={nextHref} rel="next">{t.nextPage}</Link>}
  </nav>;
}

export function UnreadInbox({ inbox, workspaceId, language, canWrite, assignableMembers, inboxAfter, inboxCursorInvalid }: {
  inbox: WorkspaceInbox; workspaceId: string; language: Language; canWrite: boolean;
  assignableMembers: Awaited<ReturnType<typeof listAssignableMembers>>;
  inboxAfter: string | null; inboxCursorInvalid: boolean;
}) {
  const t = copy[language];
  const location = useLocation();
  const destination = inboxCursorInvalid ? inboxPageHref(location, null) : location.pathname + location.search;
  // Static/declarative router renders have no data-router navigation context;
  // treat them as idle instead of throwing from useNavigation().
  const navigation = useContext(UNSAFE_DataRouterNavigationContext)?.navigation;
  const currentAfter = new URLSearchParams(location.search).get('after');
  const inboxPageLoading = navigation?.state !== undefined && navigation.state !== 'idle'
    && navigation.location?.pathname === location.pathname
    && new URLSearchParams(navigation.location.search).get('after') !== currentAfter;
  const headingRef = useRef<HTMLHeadingElement>(null);
  const previousAfter = useRef(inboxAfter);
  const [pageAnnouncement, setPageAnnouncement] = useState<{ count: number; page: string | null } | null>(null);
  useEffect(() => {
    // Focus and announce only after a page transition, never on the initial paint.
    if (previousAfter.current === inboxAfter) return;
    previousAfter.current = inboxAfter;
    setPageAnnouncement({ count: inbox.items.length, page: inboxAfter });
    // The app shell focuses the page h1 on search changes; follow it on the next
    // frame so the Inbox heading keeps focus and reading position for the new page.
    let frame = requestAnimationFrame(() => {
      frame = requestAnimationFrame(() => headingRef.current?.focus());
    });
    return () => cancelAnimationFrame(frame);
  }, [inboxAfter, inbox.items.length]);
  const groups = groupItemsByFile(inbox.items);
  const filesById = new Map(inbox.files.map(file => [file.id, file]));
  const unreadFilesNotOnPage = Math.max(0, inbox.unreadFileCount - groups.size);
  const onCursorPage = inboxAfter !== null;
  const newestHref = inboxPageHref(location, null);
  const nextHref = inbox.nextCursor ? inboxPageHref(location, encodeWorkspaceInboxCursor(inbox.nextCursor)) : null;
  return <section className="workspace-surface-section workspace-home-watch" aria-labelledby="home-unread"
    aria-busy={inboxPageLoading || undefined}>
    <header className="workspace-home-inbox-section-head">
      <h2 id="home-unread" className="workspace-home-inbox-heading" ref={headingRef} tabIndex={-1}>{t.unread}</h2>
      <Link to={localeHref(workspaceFilesHref(workspaceId), language)}>{t.showAll}</Link>
    </header>
    {pageAnnouncement && <p key={pageAnnouncement.page ?? 'newest'} className="sr-only" role="status">{t.pageLoaded(pageAnnouncement.count)}</p>}
    <InboxCursorAlert inboxCursorInvalid={inboxCursorInvalid} newestHref={newestHref} language={language} />
    <p className="workspace-watch-summary workspace-home-summary">{t.unreadSummary(inbox.unreadTotal, inbox.unreadFileCount)}</p>
    <InboxPageSummary inbox={inbox} onCursorPage={onCursorPage} language={language} />
    <InboxReviewShown inbox={inbox} destination={destination} language={language} headingRef={headingRef} />
    <UnreadInboxEntries inbox={inbox} groups={groups} filesById={filesById} workspaceId={workspaceId} language={language}
      canWrite={canWrite} assignableMembers={assignableMembers} destination={destination}
      onCursorPage={onCursorPage} newestHref={newestHref} />
    {unreadFilesNotOnPage > 0 && <p className="workspace-editorial-meta workspace-home-bound-note">
      {t.filesNotOnPage(unreadFilesNotOnPage)}
      {onCursorPage && <> <Link to={newestHref}>{t.newestUnread}</Link></>}
    </p>}
    <InboxPager onCursorPage={onCursorPage} newestHref={newestHref} nextHref={nextHref} language={language} />
    {inbox.filesTruncated && <p className="workspace-editorial-meta workspace-home-bound-note">{t.filesPreviewBound(inbox.files.length, inbox.fileCount)}</p>}
    <p className={inbox.workflowAvailable ? 'workspace-editorial-meta' : 'workspace-editorial-meta workspace-home-bound-note'}>{inbox.workflowAvailable ? t.assignmentsShared : t.assignmentsBound}</p>
  </section>;
}

function laneLine(lane: WorkspaceInboxLane, language: Language) {
  const t = copy[language];
  const parts = [lane.source + ' ' + lane.language.toUpperCase(), t.laneStates[lane.state]];
  if (lane.state === 'success' && !lane.runComplete) parts.push(t.laneUnfinished);
  if (lane.lastObservationAt) parts.push(inboxDate(lane.lastObservationAt, language));
  if (lane.coverageThrough) parts.push(t.laneCoverageThrough(lane.coverageThrough));
  if (lane.knownGapCount > 0) parts.push(t.laneGaps(lane.knownGapCount));
  return parts.join(' · ');
}

const coverageTone = { success: 'ok', gap: 'danger', 'not-checked': 'warn', 'not-monitored': 'muted', unknown: 'warn' } as const;

function CoverageRow({ file, workspaceId, language, canWrite }: {
  file: WorkspaceInboxFile; workspaceId: string; language: Language; canWrite: boolean;
}) {
  const t = copy[language];
  const monitoring = workspaceMonitoringCopy[language];
  const { coverage } = file;
  const criteriaEditHref = policyCriteriaEditHref(workspaceId, file.id, language);
  const unconfiguredLanguages = coverage.state === 'unknown' ? []
    : (['en', 'fr'] as const).filter(code => !coverage.configuredLanguages.includes(code));
  return <li className="workspace-editorial-row">
    <div>
      <h3 className="workspace-editorial-title">
        <Link to={localeHref(policyFileHref(workspaceId, file.id), language)}>{file.title}</Link>
      </h3>
      <p className="workspace-editorial-meta">
        <StatusBadge tone={coverageTone[coverage.state]}>{t.coverageStates[coverage.state]}</StatusBadge>
        {coverage.lastSuccessAt && <>{' · '}{t.lastSuccess(inboxDate(coverage.lastSuccessAt, language))}</>}
      </p>
      {coverage.lanes.length ? <ul className="workspace-editorial-list" role="list">
        {coverage.lanes.map(lane => <li className="workspace-editorial-meta"
          key={JSON.stringify([lane.source, lane.language, lane.partition])}>{laneLine(lane, language)}</li>)}
      </ul> : <p className="workspace-editorial-meta">
        {coverage.state === 'unknown' ? t.lanesUnavailable : coverage.state === 'not-monitored' ? t.noLanes : t.noLanesYet}
      </p>}
      {coverage.state !== 'unknown' && coverage.configuredLanguages.length > 0 && <p className="workspace-editorial-meta">
        {t.configuredLanguages(coverage.configuredLanguages)}
      </p>}
      {coverage.state !== 'unknown' && unconfiguredLanguages.length > 0
        && (coverage.configuredLanguages.length > 0 || coverage.state !== 'not-monitored')
        && <p className="workspace-editorial-meta">{t.unconfiguredLanguages(unconfiguredLanguages)}</p>}
      {coverage.state !== 'unknown' && coverage.missingLanguages.length > 0 && <p className="workspace-editorial-meta">
        {t.missingLanguages(coverage.missingLanguages)}
      </p>}
      {canWrite
        ? <p className="workspace-editorial-meta"><Link to={criteriaEditHref}>{t.addTerms}</Link></p>
        : <p className="workspace-editorial-meta">{monitoring.readOnlyTerms}</p>}
    </div>
  </li>;
}

function CoverageGaps({ inbox, workspaceId, language, canWrite }: {
  inbox: WorkspaceInbox; workspaceId: string; language: Language; canWrite: boolean;
}) {
  const t = copy[language];
  const files = inbox.files.filter(file => file.coverage.state !== 'success');
  const gapCount = inbox.files.filter(file => file.coverage.state === 'gap').length;
  const notCheckedCount = inbox.files.filter(file => file.coverage.state === 'not-checked').length;
  const notMonitoredCount = inbox.files.filter(file => file.coverage.state === 'not-monitored').length;
  const unknownCount = inbox.files.filter(file => file.coverage.state === 'unknown').length;
  return <section className="workspace-surface-section workspace-home-watch" aria-labelledby="home-coverage">
    <LinkedSectionHeader id="home-coverage" title={t.coverage}
      link={{ label: t.coverageLink, target: localeHref(workspaceFilesHref(workspaceId), language) }} />
    <p className="workspace-watch-summary workspace-home-summary">{t.coverageSummary(gapCount, notCheckedCount, notMonitoredCount, unknownCount)}</p>
    {(inbox.filesTruncated || inbox.coverageTruncated) && <p className="workspace-editorial-meta workspace-home-bound-note">
      {t.coveragePreviewBound(inbox.files.length, inbox.fileCount, inbox.coverageTruncated)}
    </p>}
    <p className="workspace-editorial-meta workspace-home-boundary">{t.coverageBoundary}</p>
    {files.length ? <ul className="workspace-editorial-list" role="list">
      {files.map(file => <CoverageRow key={file.id} file={file} workspaceId={workspaceId} language={language} canWrite={canWrite} />)}
    </ul> : <WorkspaceEmpty title={inbox.fileCount === 0 ? t.coverageNoFiles
      : inbox.filesTruncated || inbox.coverageTruncated ? t.coveragePreviewIncomplete : t.coverageNone} />}
  </section>;
}

export default function WorkspaceHome({ loaderData }: Route.ComponentProps) {
  const language = useAppLanguage();
  if ('digestPreview' in loaderData) {
    return <WorkspaceDigestPreview coverage={loaderData.coverage} preview={loaderData.digestPreview}
      workspaceId={loaderData.workspaceId} language={language} />;
  }
  const t = copy[language];
  const workspaceId = loaderData.workspace.id;
  return <section className="workspace-surface" aria-labelledby="workspace-home-title">
    <header className="workspace-surface-header"><div>
      <h1 id="workspace-home-title">{t.title}</h1>
      <p className="workspace-surface-description">{t.description}</p>
    </div><WorkspaceDigestLink workspaceId={workspaceId} language={language} /></header>
    <LiveNow live={loaderData.deferred.live} workspace={loaderData.workspace} language={language} />
    <InboxStrip inbox={loaderData.deferred.inbox} visitBaseline={loaderData.visitBaseline}
      workspace={loaderData.workspace} language={language} />
    <Suspense fallback={<PanelLoading message={t.loadingActivity} />}>
      <Await resolve={loaderData.inbox} errorElement={<PanelError message={t.activityUnavailable} retry={t.retry} />}>
        {inbox => {
          const overview = { ...loaderData, inbox };
          const onboarding = workspaceOnboardingState({
            fileCount: overview.inbox.fileCount,
            unreadTotal: overview.inbox.unreadTotal,
            files: overview.inbox.files,
            truncated: overview.inbox.filesTruncated || overview.inbox.coverageTruncated,
          });
          const hasReadableFiles = overview.inbox.fileCount > 0;
          return <>
            {onboarding !== 'ready' && <WorkspaceOnboardingNotice kind={onboarding} language={language}
              workspaceId={workspaceId} canWrite={overview.workspace.canWritePolicy} firstFileId={overview.inbox.files[0]?.id} />}
            <UnreadInbox inbox={overview.inbox} workspaceId={workspaceId} language={language}
              canWrite={overview.workspace.canWritePolicy} assignableMembers={overview.assignableMembers}
              inboxAfter={loaderData.inboxAfter} inboxCursorInvalid={loaderData.inboxCursorInvalid} />
            <CoverageGaps inbox={overview.inbox} workspaceId={workspaceId} language={language}
              canWrite={overview.workspace.canWritePolicy} />
            <section className="workspace-home-secondary" aria-labelledby="home-secondary-title">
              <header className="workspace-home-secondary-header">
                <h2 id="home-secondary-title">{t.secondaryTitle}</h2>
                <p>{t.secondaryDescription}</p>
              </header>
              <div className="workspace-home-layout">
                <RecentFiles files={overview.deferred.files} workspace={overview.workspace} language={language}
                  showSetup={hasReadableFiles} />
                <div className="workspace-home-rail">
                  <RecentBriefings briefs={overview.deferred.briefs} inbox={overview.deferred.inbox}
                    workspace={overview.workspace} language={language} />
                  <RecentWatch checks={overview.deferred.checks} inbox={overview.deferred.inbox}
                    gazetteAvailable={overview.gazetteAvailable} workspace={overview.workspace} language={language} />
                </div>
              </div>
            </section>
          </>;
        }}
      </Await>
    </Suspense>
  </section>;
}

export function ErrorBoundary({ error }: { error: unknown }) {
  const language = useAppLanguage();
  const location = useLocation();
  const denied = isRouteErrorResponse(error) && [403, 404].includes(error.status);
  const digest = new URLSearchParams(location.search).get('digest') === 'preview';
  const t = copy[language];
  const digestCopy = workspaceDigestCopy[language];
  if (denied) {
    return <section className="workspace-surface workspace-surface-error" role="alert" aria-labelledby="workspace-home-error-title">
      <h1 id="workspace-home-error-title">{t.deniedTitle}</h1>
      <p>{t.denied}</p>
      <Link to={localeHref('/workspaces', language)}>{t.backToWorkspaces}</Link>
    </section>;
  }
  return <section className="workspace-surface workspace-surface-error" role="alert" aria-labelledby="workspace-home-error-title">
    <h1 id="workspace-home-error-title">{digest ? digestCopy.unavailableTitle : t.pageUnavailableTitle}</h1>
    <p>{digest ? digestCopy.pageUnavailable : t.pageUnavailable}</p>
    <a href={location.pathname + location.search}>{t.retry}</a>
  </section>;
}
