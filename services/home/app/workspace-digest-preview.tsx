import { useId } from 'react';
import { Link } from 'react-router';
import type { WorkspaceInbox, WorkspaceInboxFile, WorkspaceInboxLane } from '../../../src/web/workspace-inbox.server';
import { buttonVariants } from '../components/ui/button';
import { StatusBadge } from '../components/ui/status-badge';
import { WorkspaceEmpty } from '../components/ui/workspace-empty';
import { localeHref, type AppLanguage } from './language-path';
import { historyEventKindLabel } from './policy-file-feed-copy';
import { policyFileHref, policySetupHref, workspaceFilesHref, workspaceHref,
  workspaceSourceDateLabel, workspaceSourceLabel } from './workspace-copy';
import { watchTime } from './watch-state-copy';

export const workspaceDigestCopy = {
  en: {
    title: 'Digest preview', open: 'Open digest preview', back: 'Back to inbox',
    intro: 'Only eligible unread changes from stored source observations appear here. Changes kept only in history or added by backfill are excluded. Nothing is scheduled or sent.',
    previewBoundary: 'Preview only: no email, notification or scheduled digest is sent. Unread changes are personal to you, and opening this preview does not mark anything as read.',
    changes: 'Source changes', empty: 'No source changes qualify for this preview.',
    emptyDetail: 'Nothing in stored observations qualifies for this preview yet. Opening the policy files shows their durable history and monitoring coverage.',
    openFiles: 'Open policy files', unreadForYou: 'Unread for you',
    unavailable: 'Source changes are temporarily unavailable for this preview.',
    unavailableTitle: 'Digest preview unavailable',
    pageUnavailable: 'The digest preview could not load. Your saved files, briefs and watchlist are unchanged. Try again.',
    retry: 'Retry',
    limit: (limit: number) => `This preview is limited to ${limit} changes.`,
    truncated: 'More changes qualify than can be shown here. Open the policy files to review their history.',
    source: 'Source', unknownSource: 'Other source', sourceDate: 'Source-reported date', observed: 'First observed',
    sourceRecord: 'Source record ID', revision: 'Source revision',
    sourceLink: 'Open source', sourceMissing: 'Source link unavailable', edition: 'Source edition',
    editions: { en: 'English', fr: 'French', unknown: 'Language unknown' },
    groupSummary: (count: number, sources: string) => `${count} ${count === 1 ? 'source change' : 'source changes'} · ${sources}`,
    coverageLabel: 'Coverage', coverageUnlisted: 'Coverage not shown in this preview',
    coverage: 'Monitoring coverage', reviewSetup: 'Review monitoring setup',
    boundary: 'Coverage reflects stored source observations. The absence of changes does not establish coverage.',
    noCoverage: 'No stored coverage observations are available in this view.',
    noGaps: 'No specific gap is shown in the stored observations for the listed files.',
    coverageLimited: 'Coverage information is incomplete in this preview.',
    filesBound: (shown: number, total: number) => `Coverage is shown for ${shown} of ${total} readable files.`,
    fileStates: { success: 'Last check succeeded', gap: 'Coverage gap', 'not-checked': 'Not checked yet', 'not-monitored': 'Not monitored', unknown: 'Coverage unknown' },
    laneStates: { success: 'Check did not confirm coverage', partial: 'Partial check', failed: 'Failed check', 'not-checked': 'No check recorded' },
    laneGaps: (count: number) => `${count} recorded ${count === 1 ? 'gap' : 'gaps'}`,
    missing: 'Configured editions without a completed check',
  },
  fr: {
    title: 'Aperçu du récapitulatif', open: 'Ouvrir l’aperçu du récapitulatif', back: 'Retour à la boîte de réception',
    intro: 'Seuls les changements non lus admissibles issus d’observations enregistrées figurent ici. Les changements conservés uniquement dans l’historique ou ajoutés rétroactivement sont exclus. Rien n’est planifié ni envoyé.',
    previewBoundary: 'Aperçu seulement : aucun courriel, avis ni récapitulatif planifié n’est envoyé. Les changements non lus sont personnels; ouvrir cet aperçu ne marque rien comme lu.',
    changes: 'Changements signalés par les sources', empty: 'Aucun changement signalé par les sources ne répond aux critères de cet aperçu.',
    emptyDetail: 'Aucun élément des observations enregistrées ne répond encore aux critères de cet aperçu. Ouvrir les dossiers montre leur historique durable et leur couverture de surveillance.',
    openFiles: 'Ouvrir les dossiers', unreadForYou: 'Non lu pour vous',
    unavailable: 'Les changements signalés par les sources sont temporairement indisponibles dans cet aperçu.',
    unavailableTitle: 'Aperçu du récapitulatif indisponible',
    pageUnavailable: 'L’aperçu du récapitulatif n’a pas pu être chargé. Vos dossiers, notes de breffage et liste de veille enregistrés sont inchangés. Réessayez.',
    retry: 'Réessayer',
    limit: (limit: number) => `Cet aperçu est limité à ${limit} changements.`,
    truncated: 'D’autres changements répondent aux critères de cet aperçu. Ouvrez les dossiers pour consulter leur historique.',
    source: 'Source', unknownSource: 'Autre source', sourceDate: 'Date déclarée par la source', observed: 'Première observation',
    sourceRecord: 'Identifiant du document source', revision: 'Révision de la source',
    sourceLink: 'Ouvrir la source', sourceMissing: 'Lien vers la source indisponible', edition: 'Édition de la source',
    editions: { en: 'Anglais', fr: 'Français', unknown: 'Langue inconnue' },
    groupSummary: (count: number, sources: string) => `${count} ${count === 1 ? 'changement signalé par la source' : 'changements signalés par la source'} · ${sources}`,
    coverageLabel: 'Couverture', coverageUnlisted: 'Couverture non affichée dans cet aperçu',
    coverage: 'Couverture de la veille', reviewSetup: 'Vérifier la configuration de la veille',
    boundary: 'La couverture repose sur les observations enregistrées des sources. L’absence de changements ne confirme pas la couverture.',
    noCoverage: 'Aucune observation de couverture enregistrée n’est disponible dans cette vue.',
    noGaps: 'Les observations enregistrées n’indiquent aucune lacune précise pour les dossiers affichés.',
    coverageLimited: 'Les renseignements sur la couverture sont incomplets dans cet aperçu.',
    filesBound: (shown: number, total: number) => `La couverture affichée concerne ${shown} des ${total} dossiers consultables.`,
    fileStates: { success: 'Dernière vérification réussie', gap: 'Lacune de couverture', 'not-checked': 'Pas encore vérifié', 'not-monitored': 'Non surveillé', unknown: 'Couverture inconnue' },
    laneStates: { success: 'La vérification n’a pas confirmé la couverture', partial: 'Vérification partielle', failed: 'Échec de la vérification', 'not-checked': 'Aucune vérification enregistrée' },
    laneGaps: (count: number) => `${count} ${count === 1 ? 'lacune enregistrée' : 'lacunes enregistrées'}`,
    missing: 'Éditions configurées sans vérification complète',
  },
};

type DigestPreview = NonNullable<WorkspaceInbox['digestPreview']>;
type DigestItem = DigestPreview['groups'][number]['items'][number];
type InboxCoverage = Pick<WorkspaceInbox, 'fileCount' | 'filesTruncated' | 'coverageTruncated'> & {
  files: Pick<WorkspaceInboxFile, 'id' | 'title' | 'coverage'>[];
};
type CoverageFile = InboxCoverage['files'][number];
const navigationClass = buttonVariants({ variant: 'outline', size: 'touch', className: 'max-w-full whitespace-normal text-center' });

function digestTarget(workspaceId: string, language: AppLanguage) {
  const pathname = workspaceHref(workspaceId);
  const search = new URLSearchParams({ digest: 'preview' });
  if (language === 'fr') search.set('lang', language);
  return { pathname, search: `?${search}` };
}

/** The exact read-only preview URL, also used by the retry link after a failed preview load. */
export function workspaceDigestPreviewHref(workspaceId: string, language: AppLanguage) {
  const target = digestTarget(workspaceId, language);
  return `${target.pathname}${target.search}`;
}

export function WorkspaceDigestLink({ workspaceId, language }: { workspaceId: string; language: AppLanguage }) {
  const target = digestTarget(workspaceId, language);
  return <Link to={target} data-slot="button"
    className={navigationClass}>{workspaceDigestCopy[language].open}</Link>;
}

function SourceEdition({ edition, language }: { edition: DigestItem['language']; language: AppLanguage }) {
  const t = workspaceDigestCopy[language];
  return <>{t.edition}: {t.editions[edition]}</>;
}

function DigestEvent({ item, fileHref, language }: { item: DigestItem; fileHref: string; language: AppLanguage }) {
  const t = workspaceDigestCopy[language];
  const detailId = useId();
  const [pathname, locale] = fileHref.split('?');
  const params = new URLSearchParams(locale);
  params.set('historyCursor', JSON.stringify(item.historyCursor));
  const historyHref = `${pathname}?${params}#policy-file-event-${item.position}`;
  const date = item.sourceDate;
  const sourceName = workspaceSourceLabel(item.source, language, t.unknownSource);
  const visibleDate = date ? workspaceSourceDateLabel(date, language) : null;
  return <li className="workspace-editorial-row workspace-digest-event">
    <div className="min-w-0 break-words">
      <h4 className="workspace-editorial-title">
        <Link to={historyHref} aria-describedby={detailId}>{historyEventKindLabel(item.eventKind, language)}</Link>
      </h4>
      <p className="workspace-digest-item-state"><StatusBadge tone="action">{t.unreadForYou}</StatusBadge></p>
      <p className="workspace-editorial-meta workspace-digest-meta-row" id={detailId}>
        <span>{t.source}: {sourceName}</span>
        <span><SourceEdition edition={item.language} language={language} /></span>
        {date && <span>{t.sourceDate}: {date.precision === 'year' ? visibleDate : <time dateTime={date.value}>{visibleDate}</time>}</span>}
      </p>
      <p className="workspace-editorial-meta workspace-digest-meta-row">
        <span>{t.observed}: <time dateTime={item.firstObservedAt}>{watchTime(item.firstObservedAt, language)}</time></span>
        <span>{t.sourceRecord}: {item.nativeId}</span>
        <span>{t.revision}: <code>{item.revisionFingerprint}</code></span>
      </p>
      <p className="workspace-editorial-meta workspace-digest-source">
        {item.sourceUrl ? <a href={item.sourceUrl} hrefLang={item.language === 'unknown' ? undefined : item.language}
          aria-label={`${t.sourceLink}: ${item.nativeId}`} className="workspace-digest-source-link">
          {t.sourceLink}
        </a> : t.sourceMissing}
      </p>
    </div>
  </li>;
}

function LaneGap({ lane, language }: { lane: WorkspaceInboxLane; language: AppLanguage }) {
  const t = workspaceDigestCopy[language];
  return <li className="workspace-editorial-meta">
    {workspaceSourceLabel(lane.source, language, t.unknownSource)} · <SourceEdition edition={lane.language} language={language} /> · {t.laneStates[lane.state]}
    {lane.knownGapCount > 0 && <> · {t.laneGaps(lane.knownGapCount)}</>}
  </li>;
}

function DigestGroup({ group, fileHref, coverageFile, language }: {
  group: DigestPreview['groups'][number]; fileHref: string; coverageFile: CoverageFile | undefined; language: AppLanguage;
}) {
  const t = workspaceDigestCopy[language];
  const groupLabelId = useId();
  const sources = [...new Set(group.items.map(item => workspaceSourceLabel(item.source, language, t.unknownSource)))].join(', ');
  const coverageLabel = coverageFile ? t.fileStates[coverageFile.coverage.state] : t.coverageUnlisted;
  return <li className="workspace-editorial-row workspace-digest-group">
    <div className="min-w-0">
      <h3 className="workspace-editorial-title"><Link id={groupLabelId} to={fileHref}>{group.fileTitle}</Link></h3>
      <p className="workspace-editorial-meta workspace-digest-group-meta">
        {t.groupSummary(group.items.length, sources)}{' · '}{t.coverageLabel}: {coverageLabel}
      </p>
      <ul className="workspace-editorial-list" role="list" aria-labelledby={groupLabelId}>
        {group.items.map(item => <DigestEvent key={item.eventId} item={item} fileHref={fileHref} language={language} />)}
      </ul>
    </div>
  </li>;
}

function DigestCoverage({ coverage, limited, workspaceId, language }: {
  coverage: InboxCoverage; limited: boolean; workspaceId: string; language: AppLanguage;
}) {
  const t = workspaceDigestCopy[language];
  const hasObservations = coverage.files.some(file => file.coverage.lanes.some(lane => lane.lastObservationAt !== null));
  const filesWithGaps = coverage.files.filter(file => file.coverage.state !== 'success');
  const coverageLimited = limited || coverage.filesTruncated || coverage.coverageTruncated;
  return <section className="workspace-surface-section workspace-home-watch workspace-digest-coverage"
    aria-labelledby="workspace-digest-coverage-title">
    <header className="workspace-home-section-header">
      <h2 id="workspace-digest-coverage-title">{t.coverage}</h2>
      <Link to={localeHref(policySetupHref(workspaceId), language)}>{t.reviewSetup}</Link>
    </header>
    <p className="workspace-editorial-meta">{t.boundary}</p>
    {coverageLimited && <p className="workspace-editorial-meta">{t.coverageLimited}</p>}
    {coverage.filesTruncated && <p className="workspace-editorial-meta">{t.filesBound(coverage.files.length, coverage.fileCount)}</p>}
    {!hasObservations && <p className="workspace-editorial-meta workspace-digest-coverage-note">{t.noCoverage}</p>}
    {hasObservations && !coverageLimited && filesWithGaps.length === 0 && <p className="workspace-editorial-meta workspace-digest-coverage-note">{t.noGaps}</p>}
    {filesWithGaps.length > 0 && <ul className="workspace-editorial-list" role="list">
      {filesWithGaps.map(file => {
        const { state, lanes, missingLanguages } = file.coverage;
        const affectedLanes = lanes.filter(lane => lane.state !== 'success' || !lane.runComplete);
        return <li className="workspace-editorial-row" key={file.id}>
          <div>
            <h3 className="workspace-editorial-title"><Link to={localeHref(policyFileHref(workspaceId, file.id), language)}>
              {file.title}
            </Link></h3>
            {state !== 'success' && <p className="workspace-editorial-meta">{t.fileStates[state]}</p>}
            {affectedLanes.length > 0 && <ul className="workspace-editorial-list" role="list">
              {affectedLanes.map(lane => <LaneGap key={JSON.stringify([lane.source, lane.language, lane.partition])}
                lane={lane} language={language} />)}
            </ul>}
            {missingLanguages.length > 0 && <p className="workspace-editorial-meta">
              {t.missing}: {missingLanguages.map(edition => t.editions[edition]).join(', ')}
            </p>}
          </div>
        </li>;
      })}
    </ul>}
  </section>;
}

export function WorkspaceDigestPreview({ coverage, preview, workspaceId, language }: {
  coverage: InboxCoverage; preview: DigestPreview | undefined; workspaceId: string; language: AppLanguage;
}) {
  const t = workspaceDigestCopy[language];
  const ready = preview?.state === 'ready';
  const coverageByFile = new Map(coverage.files.map(file => [file.id, file]));
  const retryHref = workspaceDigestPreviewHref(workspaceId, language);
  return <section className="workspace-surface workspace-digest-preview" aria-labelledby="workspace-digest-title">
    <header className="workspace-surface-header">
      <div>
        <h1 id="workspace-digest-title">{t.title}</h1>
        <p className="workspace-surface-description">{t.intro}</p>
        <p className="workspace-digest-boundary">{t.previewBoundary}</p>
      </div>
      <Link to={localeHref(workspaceHref(workspaceId), language)} data-slot="button"
        className={navigationClass}>{t.back}</Link>
    </header>
    <section className="workspace-surface-section workspace-home-watch" aria-labelledby="workspace-digest-changes-title">
      <header className="workspace-home-section-header"><h2 id="workspace-digest-changes-title">{t.changes}</h2></header>
      {ready && <p className="workspace-editorial-meta">{t.limit(preview.limit)} {preview.truncated && t.truncated}</p>}
      {ready && preview.groups.length > 0 ? <ul className="workspace-editorial-list" role="list">
        {preview.groups.map(group => {
          const fileHref = localeHref(policyFileHref(workspaceId, group.fileId), language);
          return <DigestGroup key={group.fileId} group={group} fileHref={fileHref}
            coverageFile={coverageByFile.get(group.fileId)} language={language} />;
        })}
      </ul> : ready ? <WorkspaceEmpty title={t.empty} description={t.emptyDetail}
        action={<Link to={localeHref(workspaceFilesHref(workspaceId), language)}>{t.openFiles}</Link>} />
        : <div className="workspace-home-panel-error workspace-digest-unavailable" role="alert">
          <p>{t.unavailable}</p>
          <a href={retryHref}>{t.retry}</a>
        </div>}
    </section>
    <DigestCoverage coverage={coverage} limited={preview?.coverageLimited ?? false} workspaceId={workspaceId} language={language} />
  </section>;
}
