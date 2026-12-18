import { useId } from 'react';
import { data, Link } from 'react-router';
import { briefCheckTime } from '../../../../src/web/policy-brief';
import { readWorkspaceOverview, type RecentWorkspaceWatch } from '../../../../src/web/workspace-overview.server';
import { readWorkspaceInbox, type WorkspaceInbox, type WorkspaceInboxFile, type WorkspaceInboxItem,
  type WorkspaceInboxLane } from '../../../../src/web/workspace-inbox.server';
import { appEnv } from '../env.server';
import { featureDenial, workspaceGate } from '../middleware.server';
import { historyEventKindLabel } from '../policy-file-feed-copy';
import { setupCopy } from '../policy-setup-copy';
import { languageFromParams, localeHref, useAppLanguage } from '../root';
import { workspaceGazetteRequest } from '../workspace-gazette.server';
import { savedBriefCopy } from '../saved-brief-copy';
import { policyCriteriaEditHref, policyFileHref, policyGazetteHref, policySetupHref, policyWatchHref, savedBriefHref,
  workspaceBriefingsHref, workspaceFilesHref, workspaceMonitoringCopy, workspaceOnboardingState,
  workspaceWatchlistHref } from '../workspace-copy';
import { WorkspaceOnboardingNotice } from '../workspace-onboarding';
import { summarizeWorkspaceWatch, workspaceWatchCopy } from '../workspace-watch-copy';
import { WorkspaceDigestLink, WorkspaceDigestPreview, workspaceDigestCopy } from '../workspace-digest-preview';

import { workspaceReadError, workspaceRequest } from '../workspace.server';
import type { Route } from './+types/workspace-home';

const copy = {
  en: {
    title: 'Inbox', description: 'Unread changes and coverage gaps across the policy files you can read.',
    watch: 'Recently updated', watchLink: 'Open Watchlist', noWatched: 'No watch entries are saved yet.',
    noChecks: 'No completed checks yet.', noChecksUnavailable: 'No completed checks can run while Gazette checks are unavailable.',
    unreadable: 'No recent saved check results could be read.', partial: 'Some recent saved check results are unavailable.',
    watchSummary: (count: number, flags: number, available: boolean) => `${count} saved${flags ? ` · ${flags} flagged` : ''} · ${available ? 'checks available' : 'checks unavailable'}`,
    briefings: 'Recent briefings', briefingLink: 'View all briefings', noBriefs: 'No briefings have been saved yet. Saved briefs appear here after someone prepares and saves one from a policy file.',
    files: 'Recent policy files', fileLink: 'View all policy files', noFiles: 'No policy files yet.', create: 'Create a policy file', created: 'Created',
    unread: 'Unread changes', showAll: 'Show all policy files',
    unreadSummary: (total: number, files: number) => `${total} unread ${total === 1 ? 'change' : 'changes'} across ${files} ${files === 1 ? 'file' : 'files'}`,
    unreadEmpty: 'No unread changes in stored observations. This does not mean nothing changed at a source: changes appear only after configured checks record them, and coverage may be incomplete. Review coverage below.',
    unreadForYou: 'Unread for you',
    previewBound: (shown: number, limit: number, total: number) => `Showing the latest ${shown} of ${total} unread changes; this preview is capped at ${limit} items until durable inbox paging lands (M05).`,
    fileUnread: (count: number) => `${count} unread ${count === 1 ? 'change' : 'changes'}`,
    fileOutsidePreview: 'More unread changes in this file are outside the bounded preview. Open the file to read its durable history.',
    fileCountUnavailable: 'This file has unread changes in the preview; its total is outside the bounded file list.',
    filesPreviewBound: (shown: number, total: number) => `Showing ${shown} of ${total} readable files. Unread totals above cover all readable files; this file list is bounded.`,
    assignmentsBound: 'Owner and backup assignment are not available yet. This inbox is personal to you; no owner or backup is shown.',
    published: 'Source-reported date',
    coverage: 'Coverage gaps', coverageLink: 'Open policy files',
    coverageSummary: (gaps: number, unchecked: number, unmonitored: number, unknown: number) => `${gaps} with failed, partial or incomplete configured coverage · ${unchecked} configured, no successful check yet · ${unmonitored} not monitored · ${unknown} unknown`,
    coveragePreviewBound: (shown: number, total: number, truncated: boolean) => `Coverage counts below reflect ${shown} of ${total} readable files.${truncated ? ' Some lane or criteria data exceeded the bounded read, so affected coverage is marked unknown.' : ''}`,
    coverageBoundary: 'Coverage comes only from stored source observations. A saved or published date is not proof that a source was checked.',
    coverageNoFiles: 'No policy files are readable yet, so there are no monitoring criteria or stored coverage observations to show.',
    coverageNone: 'No coverage gap is recorded in the stored observations for these files.',
    coveragePreviewIncomplete: 'No gap is recorded among the files in this bounded view; other readable files are outside it.',
    coverageStates: { success: 'Last check succeeded', gap: 'Coverage gap', 'not-checked': 'Configured, no successful check yet', 'not-monitored': 'Not monitored — no source or language configured', unknown: 'Coverage unknown' },
    laneStates: { success: 'Last check succeeded', partial: 'Last check partial — coverage not confirmed', failed: 'Last check failed', 'not-checked': 'No check recorded' },
    laneUnfinished: 'The run did not confirm coverage through',
    laneCoverageThrough: (value: string) => `Coverage through ${value}`,
    laneGaps: (count: number) => `${count} recorded ${count === 1 ? 'gap' : 'gaps'}`,
    noLanes: 'No source or language is configured for this file.',
    noLanesYet: 'No source lane is recorded yet for the configured language.',
    lanesUnavailable: 'Source or language details are incomplete in the bounded coverage read.',
    configuredLanguages: (languages: Array<'en' | 'fr'>) => `Monitoring configured for ${languages.map(language => language === 'en' ? 'English' : 'French').join(' and ')}.`,
    unconfiguredLanguages: (languages: Array<'en' | 'fr'>) => `${languages.map(language => language === 'en' ? 'English' : 'French').join(' and ')} ${languages.length === 1 ? 'is' : 'are'} not configured for monitoring.`,
    missingLanguages: (languages: Array<'en' | 'fr'>) => `${languages.map(language => language === 'en' ? 'English' : 'French').join(' and ')} ${languages.length === 1 ? 'is' : 'are'} configured but never successfully checked.`,
    addTerms: 'Edit monitoring terms on this file',
    lastSuccess: (value: string) => `Last successful check ${value}`,
    secondaryTitle: 'More in this workspace',
    secondaryDescription: 'Recent policy files, briefings and watch updates are kept below your inbox and coverage.',
  },
  fr: {
    title: 'Boîte de réception', description: 'Changements non lus et lacunes de couverture dans les dossiers que vous pouvez consulter.',
    watch: 'Mis à jour récemment', watchLink: 'Ouvrir la liste de veille', noWatched: 'Aucune entrée de veille n’est enregistrée pour le moment.',
    noChecks: 'Aucune vérification complète pour le moment.', noChecksUnavailable: 'Aucune vérification complète ne peut être exécutée tant que les vérifications de la Gazette sont indisponibles.',
    unreadable: 'Aucun résultat récent enregistré n’a pu être lu.', partial: 'Certains résultats récents enregistrés sont indisponibles.',
    watchSummary: (count: number, flags: number, available: boolean) => `${count} enregistrées${flags ? ` · ${flags} signalées` : ''} · ${available ? 'vérifications disponibles' : 'vérifications indisponibles'}`,
    briefings: 'Notes de breffage récentes', briefingLink: 'Voir toutes les notes', noBriefs: 'Aucune note de breffage enregistrée pour le moment. Les notes enregistrées apparaissent ici après leur préparation à partir d’un dossier.',
    files: 'Dossiers récents', fileLink: 'Voir tous les dossiers', noFiles: 'Aucun dossier pour le moment.', create: 'Créer un dossier', created: 'Créé le',
    unread: 'Changements non lus', showAll: 'Voir tous les dossiers',
    unreadSummary: (total: number, files: number) => `${total} ${total === 1 ? 'changement non lu' : 'changements non lus'} dans ${files} ${files === 1 ? 'dossier' : 'dossiers'}`,
    unreadEmpty: 'Aucun changement non lu dans les observations enregistrées. Cela ne signifie pas que rien n’a changé à la source : les changements n’apparaissent qu’après leur consignation par les vérifications configurées, et la couverture peut être incomplète. Consultez la couverture ci-dessous.',
    unreadForYou: 'Non lu pour vous',
    previewBound: (shown: number, limit: number, total: number) => `Affichage des ${shown} changements non lus les plus récents sur ${total}; cet aperçu est limité à ${limit} éléments jusqu’à la pagination durable de la boîte de réception (M05).`,
    fileUnread: (count: number) => `${count} ${count === 1 ? 'changement non lu' : 'changements non lus'}`,
    fileOutsidePreview: 'D’autres changements non lus dans ce dossier se trouvent hors de l’aperçu limité. Ouvrez le dossier pour consulter son historique durable.',
    fileCountUnavailable: 'Ce dossier contient des changements non lus dans l’aperçu; son total se trouve hors de la liste de dossiers limitée.',
    filesPreviewBound: (shown: number, total: number) => `Affichage de ${shown} des ${total} dossiers consultables. Les comptes non lus ci-dessus couvrent tous les dossiers consultables; cette liste de dossiers est limitée.`,
    assignmentsBound: 'L’attribution d’un responsable et d’un suppléant n’est pas encore disponible. Cette boîte de réception est personnelle; aucun responsable ni suppléant n’est affiché.',
    published: 'Date déclarée par la source',
    coverage: 'Lacunes de couverture', coverageLink: 'Ouvrir les dossiers',
    coverageSummary: (gaps: number, unchecked: number, unmonitored: number, unknown: number) => `${gaps} avec couverture configurée échouée, partielle ou incomplète · ${unchecked} configurés, aucune vérification réussie à ce jour · ${unmonitored} non surveillés · ${unknown} inconnus`,
    coveragePreviewBound: (shown: number, total: number, truncated: boolean) => `Les comptes de couverture ci-dessous portent sur ${shown} des ${total} dossiers consultables.${truncated ? ' Certaines données de sources ou de critères dépassent la lecture limitée; la couverture concernée est indiquée comme inconnue.' : ''}`,
    coverageBoundary: 'La couverture provient uniquement des observations de sources enregistrées. Une date enregistrée ou publiée ne prouve pas qu’une source a été contrôlée.',
    coverageNoFiles: 'Aucun dossier n’est encore consultable; il n’y a donc aucun critère de surveillance ni aucune observation de couverture enregistrée à afficher.',
    coverageNone: 'Aucune lacune de couverture n’est enregistrée dans les observations conservées pour ces dossiers.',
    coveragePreviewIncomplete: 'Aucune lacune n’est enregistrée parmi les dossiers de cet aperçu limité; d’autres dossiers consultables n’y figurent pas.',
    coverageStates: { success: 'Dernière vérification réussie', gap: 'Lacune de couverture', 'not-checked': 'Configuré, aucune vérification réussie à ce jour', 'not-monitored': 'Non surveillé — aucune source ni langue configurée', unknown: 'Couverture inconnue' },
    laneStates: { success: 'Dernière vérification réussie', partial: 'Dernière vérification partielle — aucune confirmation d’absence de nouveautés', failed: 'Échec de la dernière vérification', 'not-checked': 'Aucune vérification enregistrée' },
    laneUnfinished: 'La passe n’a pas confirmé la couverture',
    laneCoverageThrough: (value: string) => `Couverture jusqu’au ${value}`,
    laneGaps: (count: number) => `${count} ${count === 1 ? 'lacune enregistrée' : 'lacunes enregistrées'}`,
    noLanes: 'Aucune source ni langue n’est configurée pour ce dossier.',
    noLanesYet: 'Aucune voie source n’est encore enregistrée pour la langue configurée.',
    lanesUnavailable: 'Les détails des sources ou des langues sont incomplets dans la lecture de couverture limitée.',
    configuredLanguages: (languages: Array<'en' | 'fr'>) => `Surveillance configurée pour ${languages.map(language => language === 'en' ? 'l’anglais' : 'le français').join(' et ')}.`,
    unconfiguredLanguages: (languages: Array<'en' | 'fr'>) => `${languages.map(language => language === 'en' ? 'L’anglais' : 'Le français').join(' et ')} ${languages.length === 1 ? 'n’est pas configuré' : 'ne sont pas configurés'} pour la surveillance.`,
    missingLanguages: (languages: Array<'en' | 'fr'>) => `${languages.map(language => language === 'en' ? 'L’anglais' : 'Le français').join(' et ')} ${languages.length === 1 ? 'est configuré, mais aucune vérification réussie n’a encore été enregistrée' : 'sont configurés, mais aucune vérification réussie n’a encore été enregistrée'}.`,
    addTerms: 'Modifier les termes de surveillance de ce dossier',
    lastSuccess: (value: string) => `Dernière vérification réussie ${value}`,
    secondaryTitle: 'Plus dans cet espace de travail',
    secondaryDescription: 'Les dossiers récents, les notes de breffage et la mise à jour de la veille sont conservés sous votre boîte de réception et votre couverture.',
  },
};

type Language = keyof typeof copy;
type Overview = Extract<Route.ComponentProps['loaderData'], { workspace: object }>;

export async function loader({ context, request, url, params }: Route.LoaderArgs) {
  const { user, database, headers } = await workspaceRequest(context.get(appEnv), request, url);
  try {
    const actor = { userId: user.id, workspaceId: params.workspaceId };
    if (url.searchParams.get('digest') === 'preview' && !featureDenial(context, 'workspace.core')) {
      const { digestPreview, files, fileCount, filesTruncated, coverageTruncated } =
        await readWorkspaceInbox(database, actor, { includeDigestPreview: true });
      const coverage = { files: files.map(({ id, title, coverage }) => ({ id, title, coverage })),
        fileCount, filesTruncated, coverageTruncated };
      return data({ workspaceId: actor.workspaceId, digestPreview, coverage }, { headers });
    }
    const gazetteAvailable = Boolean(await workspaceGazetteRequest(context.get(appEnv), workspaceGate(context)));
    const [overview, inbox] = await Promise.all([
      readWorkspaceOverview(database, actor, { gazetteAvailable }),
      readWorkspaceInbox(database, actor),
    ]);
    return data({ ...overview, inbox }, { headers });
  } catch (error) {
    return workspaceReadError(error, headers);
  }
}

export function headers({ loaderHeaders, parentHeaders }: Route.HeadersArgs) {
  return parentHeaders.has('Cache-Control') ? parentHeaders : loaderHeaders;
}

export function meta({ location }: Route.MetaArgs) {
  const params = new URLSearchParams(location.search);
  const language = languageFromParams(params);
  const title = params.get('digest') === 'preview' ? workspaceDigestCopy[language].title : copy[language].title;
  return [{ title: `${title} · CivicSignal` }];
}

function SectionHeader({ id, title, link }: { id: string; title: string; link?: { label: string; target: string } }) {
  return <header className="workspace-home-section-header">
    <h2 id={id}>{title}</h2>
    {link && <Link to={link.target}>{link.label}</Link>}
  </header>;
}

type RecentWatchOverview = Pick<Overview, 'recentChecks' | 'hasWatchedItems' | 'hasUnavailableChecks' | 'gazetteAvailable'>;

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
        <span className="watch-state" data-state={entry.state}>{stateLabel}</span>{' · '}
        {t.checked}{' '}
        <time dateTime={entry.result.checkedAt}>{briefCheckTime(entry.result.checkedAt, language)}</time>
      </p>
    </div>
  </li>;
}

function RecentWatch({ overview, language }: { overview: Overview; language: Language }) {
  const { workspace, recentChecks, watchCount, flagCount, gazetteAvailable } = overview;
  const t = copy[language];
  const empty = recentWatchEmptyState(overview);
  return <section className="workspace-home-watch workspace-surface-section" aria-labelledby="home-updated">
    <SectionHeader id="home-updated" title={t.watch} link={{ label: t.watchLink, target: localeHref(workspaceWatchlistHref(workspace.id), language) }} />
    <p className="workspace-watch-summary">{t.watchSummary(watchCount, flagCount, gazetteAvailable)}</p>
    {recentChecks.length ? <ul className="workspace-editorial-list" role="list">
      {recentChecks.map(entry => <RecentWatchRow key={JSON.stringify([entry.kind, entry.file.id, entry.id])}
        entry={entry} language={language} workspaceId={workspace.id} gazetteAvailable={gazetteAvailable} />)}
    </ul> : empty && <p className="workspace-surface-empty">{t[empty]}</p>}
    {recentWatchShowsPartial(overview) && <p className="workspace-editorial-meta">{t.partial}</p>}
  </section>;
}

function RecentBriefings({ overview, language }: { overview: Overview; language: Language }) {
  const { workspace, recentBriefs } = overview;
  const t = copy[language];
  const briefCopy = savedBriefCopy[language];
  return <section className="workspace-surface-section" aria-labelledby="home-briefings">
    <SectionHeader id="home-briefings" title={t.briefings} link={{ label: t.briefingLink, target: localeHref(workspaceBriefingsHref(workspace.id), language) }} />
    {recentBriefs.length ? <ul className="workspace-editorial-list" role="list">{recentBriefs.map(brief => {
      const date = new Intl.DateTimeFormat(language === 'fr' ? 'fr-CA' : 'en-CA', { day: 'numeric', month: 'short' })
        .format(brief.savedAt);
      const href = localeHref(savedBriefHref(workspace.id, brief.fileId, brief.id), language);
      return <li className="workspace-editorial-row" key={JSON.stringify([brief.fileId, brief.id])}>
        <div>
          <h3 className="workspace-editorial-title">
            <Link to={href} aria-label={`${brief.firstLine || brief.title} · ${date}`}>{brief.firstLine || brief.title}</Link>
          </h3>
          <p className="workspace-editorial-meta">{briefCopy.counts(brief.sourceCount, brief.noteCount)} · {date}</p>
        </div>
      </li>;
    })}</ul> : <p className="workspace-surface-empty">{t.noBriefs}</p>}
  </section>;
}

function RecentFiles({ overview, language }: { overview: Overview; language: Language }) {
  const { workspace, recentFiles } = overview;
  const t = copy[language];
  const fileList = localeHref(workspaceFilesHref(workspace.id), language);
  // A first-run workspace has one primary setup action in the onboarding notice.
  const canStart = recentFiles.length === 0 && workspace.canWritePolicy && overview.inbox.fileCount > 0;
  const formatter = new Intl.DateTimeFormat(language === 'fr' ? 'fr-CA' : 'en-CA', { dateStyle: 'medium', timeZone: 'America/Toronto' });
  return <section className="workspace-surface-section" aria-labelledby="home-policy-files">
    <SectionHeader id="home-policy-files" title={t.files} link={canStart ? undefined : { label: t.fileLink, target: fileList }} />
    {recentFiles.length ? <ul className="workspace-editorial-list" role="list">{recentFiles.map(file => <li className="workspace-editorial-row" key={file.id}>
      <div>
        <h3 className="workspace-editorial-title"><Link to={localeHref(policyFileHref(workspace.id, file.id), language)}>{file.title}</Link></h3>
        <p className="workspace-editorial-meta">{t.created}{' '}
          <time dateTime={new Date(file.createdAt).toISOString()}>{formatter.format(file.createdAt)}</time>
        </p>
      </div>
    </li>)}</ul> : <div className="workspace-surface-empty">
      <p>{t.noFiles}</p>
      {canStart && <Link to={localeHref(policySetupHref(workspace.id), language)}>{setupCopy[language].setupLink}</Link>}
    </div>}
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

function InboxItem({ item, workspaceId, language }: {
  item: WorkspaceInboxItem; workspaceId: string; language: Language;
}) {
  const t = copy[language];
  const id = useId();
  const href = `${localeHref(policyFileHref(workspaceId, item.fileId), language)}#policy-file-event-${item.position}`;
  return <li className="workspace-editorial-row">
    <div>
      <h4 className="workspace-editorial-title">
        <Link to={href} aria-describedby={id}>{historyEventKindLabel(item.eventKind, language)}</Link>
      </h4>
      <p className="workspace-editorial-meta" id={id}>
        <span>{item.fileTitle}</span>{' · '}
        <span>{item.source}</span>{' · '}
        <span lang={item.language === 'unknown' ? undefined : item.language}>{item.language.toUpperCase()}</span>
        {item.sourceDate && <>{' · '}{t.published}{' '}<time dateTime={item.sourceDate.value}>{item.sourceDate.value}</time></>}
      </p>
      <p className="workspace-editorial-meta">{t.unreadForYou}</p>
    </div>
  </li>;
}

function InboxFileGroup({ file, items, workspaceId, language }: {
  file: WorkspaceInboxFile | undefined; items: WorkspaceInboxItem[]; workspaceId: string; language: Language;
}) {
  const t = copy[language];
  const firstItem = items[0];
  if (!file && !firstItem) return null;
  const fileId = file?.id ?? firstItem!.fileId;
  const fileTitle = file?.title ?? firstItem!.fileTitle;
  return <li className="workspace-editorial-row">
    <div>
      <h3 className="workspace-editorial-title">
        <Link to={localeHref(policyFileHref(workspaceId, fileId), language)}>{fileTitle}</Link>
      </h3>
      <p className="workspace-editorial-meta">{file ? t.fileUnread(file.unreadCount) : t.fileCountUnavailable}</p>
      {items.length ? <ul className="workspace-editorial-list" role="list">
        {items.map(item => <InboxItem key={item.eventId} item={item} workspaceId={workspaceId} language={language} />)}
      </ul> : <p className="workspace-editorial-meta">{t.fileOutsidePreview}</p>}
    </div>
  </li>;
}

function UnreadInbox({ inbox, workspaceId, language }: {
  inbox: WorkspaceInbox; workspaceId: string; language: Language;
}) {
  const t = copy[language];
  const groups = groupItemsByFile(inbox.items);
  const files = inbox.files.filter(file => file.unreadCount > 0);
  const visibleFileIds = new Set(inbox.files.map(file => file.id));
  const previewOnlyFileIds = [...groups.keys()].filter(fileId => !visibleFileIds.has(fileId));
  return <section className="workspace-surface-section workspace-home-watch" aria-labelledby="home-inbox">
    <SectionHeader id="home-inbox" title={t.unread}
      link={{ label: t.showAll, target: localeHref(workspaceFilesHref(workspaceId), language) }} />
    <p className="workspace-watch-summary">{t.unreadSummary(inbox.unreadTotal, inbox.unreadFileCount)}</p>
    {files.length || previewOnlyFileIds.length ? <ul className="workspace-editorial-list" role="list">
      {files.map(file => <InboxFileGroup key={file.id} file={file} items={groups.get(file.id) ?? []}
        workspaceId={workspaceId} language={language} />)}
      {previewOnlyFileIds.map(fileId => <InboxFileGroup key={fileId} file={undefined} items={groups.get(fileId) ?? []}
        workspaceId={workspaceId} language={language} />)}
    </ul> : <p className="workspace-surface-empty">{t.unreadEmpty}</p>}
    {inbox.filesTruncated && <p className="workspace-editorial-meta">{t.filesPreviewBound(inbox.files.length, inbox.fileCount)}</p>}
    {inbox.items.length > 0 && <p className="workspace-editorial-meta">{t.previewBound(inbox.items.length, inbox.limit, inbox.unreadTotal)}</p>}
    <p className="workspace-editorial-meta">{t.assignmentsBound}</p>
  </section>;
}

function laneLine(lane: WorkspaceInboxLane, language: Language) {
  const t = copy[language];
  const parts = [`${lane.source} ${lane.language.toUpperCase()}`, t.laneStates[lane.state]];
  if (lane.state === 'success' && !lane.runComplete) parts.push(t.laneUnfinished);
  if (lane.lastObservationAt) parts.push(inboxDate(lane.lastObservationAt, language));
  if (lane.coverageThrough) parts.push(t.laneCoverageThrough(lane.coverageThrough));
  if (lane.knownGapCount > 0) parts.push(t.laneGaps(lane.knownGapCount));
  return parts.join(' · ');
}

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
        <span className="watch-state" data-state={coverage.state}>{t.coverageStates[coverage.state]}</span>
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
    <SectionHeader id="home-coverage" title={t.coverage}
      link={{ label: t.coverageLink, target: localeHref(workspaceFilesHref(workspaceId), language) }} />
    <p className="workspace-watch-summary">{t.coverageSummary(gapCount, notCheckedCount, notMonitoredCount, unknownCount)}</p>
    {(inbox.filesTruncated || inbox.coverageTruncated) && <p className="workspace-editorial-meta">
      {t.coveragePreviewBound(inbox.files.length, inbox.fileCount, inbox.coverageTruncated)}
    </p>}
    <p className="workspace-editorial-meta">{t.coverageBoundary}</p>
    {files.length ? <ul className="workspace-editorial-list" role="list">
      {files.map(file => <CoverageRow key={file.id} file={file} workspaceId={workspaceId} language={language} canWrite={canWrite} />)}
    </ul> : <p className="workspace-surface-empty">
      {inbox.fileCount === 0 ? t.coverageNoFiles
        : inbox.filesTruncated || inbox.coverageTruncated ? t.coveragePreviewIncomplete : t.coverageNone}
    </p>}
  </section>;
}

export default function WorkspaceHome({ loaderData: overview }: Route.ComponentProps) {
  const language = useAppLanguage();
  if ('digestPreview' in overview) {
    return <WorkspaceDigestPreview coverage={overview.coverage} preview={overview.digestPreview}
      workspaceId={overview.workspaceId} language={language} />;
  }
  const t = copy[language];
  const workspaceId = overview.workspace.id;
  const onboarding = workspaceOnboardingState({
    fileCount: overview.inbox.fileCount,
    unreadTotal: overview.inbox.unreadTotal,
    files: overview.inbox.files,
    truncated: overview.inbox.filesTruncated || overview.inbox.coverageTruncated,
  });
  return <section className="workspace-surface" aria-labelledby="workspace-home-title">
    <header className="workspace-surface-header"><div>
      <h1 id="workspace-home-title">{t.title}</h1>
      <p className="workspace-surface-description">{t.description}</p>
    </div><WorkspaceDigestLink workspaceId={workspaceId} language={language} /></header>
    {onboarding !== 'ready' && <WorkspaceOnboardingNotice kind={onboarding} language={language}
      workspaceId={workspaceId} canWrite={overview.workspace.canWritePolicy} firstFileId={overview.inbox.files[0]?.id} />}
    <UnreadInbox inbox={overview.inbox} workspaceId={workspaceId} language={language} />
    <CoverageGaps inbox={overview.inbox} workspaceId={workspaceId} language={language}
      canWrite={overview.workspace.canWritePolicy} />
    <section className="workspace-home-secondary" aria-labelledby="home-secondary-title">
      <header className="workspace-home-secondary-header">
        <h2 id="home-secondary-title">{t.secondaryTitle}</h2>
        <p>{t.secondaryDescription}</p>
      </header>
      <div className="workspace-home-layout">
        <RecentFiles overview={overview} language={language} />
        <div className="workspace-home-rail">
          <RecentBriefings overview={overview} language={language} />
          <RecentWatch overview={overview} language={language} />
        </div>
      </div>
    </section>
  </section>;
}
