import { Link } from 'react-router';
import type { WorkspaceInbox, WorkspaceInboxFile, WorkspaceInboxLane } from '../../../src/web/workspace-inbox.server';
import { buttonVariants } from '../components/ui/button';
import { Empty, EmptyDescription } from '../components/ui/empty';
import { localeHref, type AppLanguage } from './language-path';
import { historyEventKindLabel } from './policy-file-feed-copy';
import { policyFileHref, policySetupHref, workspaceHref } from './workspace-copy';

export const workspaceDigestCopy = {
  en: {
    title: 'Digest preview', open: 'Open digest preview', back: 'Back to inbox',
    intro: 'Only eligible unread changes from stored source observations appear here. Changes kept only in history or added by backfill are excluded. Nothing is scheduled or sent.',
    changes: 'Source changes', empty: 'No source changes qualify for this preview.',
    unavailable: 'Source changes are temporarily unavailable for this preview.',
    limit: (limit: number) => `This preview is limited to ${limit} changes.`,
    truncated: 'More changes qualify than can be shown here. Open the policy files to review their history.',
    sourceDate: 'Source-reported date', observed: 'First observed', revision: 'Revision',
    sourceLink: 'Open source', sourceMissing: 'Source link unavailable', edition: 'Source edition',
    editions: { en: 'English', fr: 'French', unknown: 'Language unknown' },
    coverage: 'Monitoring coverage', reviewSetup: 'Review monitoring setup',
    boundary: 'Coverage reflects stored source observations. The absence of changes does not establish coverage.',
    noCoverage: 'No stored coverage observations are available in this view.',
    noGaps: 'No specific gap is shown in the stored observations for the listed files.',
    coverageLimited: 'Coverage information is incomplete in this preview.',
    filesBound: (shown: number, total: number) => `Coverage is shown for ${shown} of ${total} readable files.`,
    fileStates: { gap: 'Coverage gap', 'not-checked': 'Not checked yet', 'not-monitored': 'Not monitored', unknown: 'Coverage unknown' },
    laneStates: { success: 'Check did not confirm coverage', partial: 'Partial check', failed: 'Failed check', 'not-checked': 'No check recorded' },
    laneGaps: (count: number) => `${count} recorded ${count === 1 ? 'gap' : 'gaps'}`,
    missing: 'Configured editions without a completed check',
  },
  fr: {
    title: 'Aperçu du récapitulatif', open: 'Ouvrir l’aperçu du récapitulatif', back: 'Retour à la boîte de réception',
    intro: 'Seuls les changements non lus admissibles issus d’observations enregistrées figurent ici. Les changements conservés uniquement dans l’historique ou ajoutés rétroactivement sont exclus. Rien n’est planifié ni envoyé.',
    changes: 'Changements signalés par les sources', empty: 'Aucun changement signalé par les sources ne répond aux critères de cet aperçu.',
    unavailable: 'Les changements signalés par les sources sont temporairement indisponibles dans cet aperçu.',
    limit: (limit: number) => `Cet aperçu est limité à ${limit} changements.`,
    truncated: 'D’autres changements répondent aux critères de cet aperçu. Ouvrez les dossiers pour consulter leur historique.',
    sourceDate: 'Date déclarée par la source', observed: 'Première observation', revision: 'Révision',
    sourceLink: 'Ouvrir la source', sourceMissing: 'Lien vers la source indisponible', edition: 'Édition de la source',
    editions: { en: 'Anglais', fr: 'Français', unknown: 'Langue inconnue' },
    coverage: 'Couverture de la veille', reviewSetup: 'Vérifier la configuration de la veille',
    boundary: 'La couverture repose sur les observations enregistrées des sources. L’absence de changements ne confirme pas la couverture.',
    noCoverage: 'Aucune observation de couverture enregistrée n’est disponible dans cette vue.',
    noGaps: 'Les observations enregistrées n’indiquent aucune lacune précise pour les dossiers affichés.',
    coverageLimited: 'Les renseignements sur la couverture sont incomplets dans cet aperçu.',
    filesBound: (shown: number, total: number) => `La couverture affichée concerne ${shown} des ${total} dossiers consultables.`,
    fileStates: { gap: 'Lacune de couverture', 'not-checked': 'Pas encore vérifié', 'not-monitored': 'Non surveillé', unknown: 'Couverture inconnue' },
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
const navigationClass = buttonVariants({ variant: 'outline', size: 'touch', className: 'max-w-full whitespace-normal text-center' });

export function WorkspaceDigestLink({ workspaceId, language }: { workspaceId: string; language: AppLanguage }) {
  const pathname = workspaceHref(workspaceId);
  const search = new URLSearchParams({ digest: 'preview' });
  if (language === 'fr') search.set('lang', language);
  return <Link to={{ pathname, search: `?${search}` }} data-slot="button"
    className={navigationClass}>{workspaceDigestCopy[language].open}</Link>;
}

function SourceEdition({ edition, language }: { edition: DigestItem['language']; language: AppLanguage }) {
  const t = workspaceDigestCopy[language];
  return <>{t.edition}: {t.editions[edition]}</>;
}

function DigestEvent({ item, fileHref, language }: { item: DigestItem; fileHref: string; language: AppLanguage }) {
  const t = workspaceDigestCopy[language];
  const [pathname, locale] = fileHref.split('?');
  const params = new URLSearchParams(locale);
  params.set('historyCursor', JSON.stringify(item.historyCursor));
  const historyHref = `${pathname}?${params}#policy-file-event-${item.position}`;
  const date = item.sourceDate;
  return <li className="workspace-editorial-row">
    <div className="min-w-0 break-words">
      <h4 className="workspace-editorial-title">
        <Link to={historyHref}>{historyEventKindLabel(item.eventKind, language)} · {item.nativeId}</Link>
      </h4>
      <p className="workspace-editorial-meta">{item.source} · <SourceEdition edition={item.language} language={language} />
        {' · '}{t.revision}: <code>{item.revisionFingerprint}</code></p>
      <p className="workspace-editorial-meta">
        {date && <>{t.sourceDate}: {date.precision === 'year' ? date.value : <time dateTime={date.value}>{date.value}</time>} · </>}
        {t.observed}: <time dateTime={item.firstObservedAt}>{item.firstObservedAt}</time>
      </p>
      <p className="workspace-editorial-meta">
        {item.sourceUrl ? <a href={item.sourceUrl} hrefLang={item.language === 'unknown' ? undefined : item.language}>
          {t.sourceLink}: {item.nativeId}
        </a> : t.sourceMissing}
      </p>
    </div>
  </li>;
}

function LaneGap({ lane, language }: { lane: WorkspaceInboxLane; language: AppLanguage }) {
  const t = workspaceDigestCopy[language];
  return <li className="workspace-editorial-meta">
    {lane.source} · <SourceEdition edition={lane.language} language={language} /> · {lane.partition} · {t.laneStates[lane.state]}
    {lane.knownGapCount > 0 && <> · {t.laneGaps(lane.knownGapCount)}</>}
  </li>;
}

function DigestCoverage({ coverage, limited, workspaceId, language }: {
  coverage: InboxCoverage; limited: boolean; workspaceId: string; language: AppLanguage;
}) {
  const t = workspaceDigestCopy[language];
  const hasObservations = coverage.files.some(file => file.coverage.lanes.some(lane => lane.lastObservationAt !== null));
  const filesWithGaps = coverage.files.filter(file => file.coverage.state !== 'success');
  const coverageLimited = limited || coverage.filesTruncated || coverage.coverageTruncated;
  return <section className="workspace-surface-section workspace-home-watch">
    <header className="workspace-home-section-header">
      <h2>{t.coverage}</h2>
      <Link to={localeHref(policySetupHref(workspaceId), language)}>{t.reviewSetup}</Link>
    </header>
    <p className="workspace-editorial-meta">{t.boundary}</p>
    {coverageLimited && <p className="workspace-editorial-meta">{t.coverageLimited}</p>}
    {coverage.filesTruncated && <p className="workspace-editorial-meta">{t.filesBound(coverage.files.length, coverage.fileCount)}</p>}
    {!hasObservations && <p className="workspace-surface-empty">{t.noCoverage}</p>}
    {hasObservations && !coverageLimited && filesWithGaps.length === 0 && <p className="workspace-surface-empty">{t.noGaps}</p>}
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
  return <section className="workspace-surface" aria-labelledby="workspace-digest-title">
    <header className="workspace-surface-header">
      <div>
        <h1 id="workspace-digest-title">{t.title}</h1>
        <p className="workspace-surface-description">{t.intro}</p>
      </div>
      <Link to={localeHref(workspaceHref(workspaceId), language)} data-slot="button"
        className={navigationClass}>{t.back}</Link>
    </header>
    <section className="workspace-surface-section workspace-home-watch">
      <header className="workspace-home-section-header"><h2>{t.changes}</h2></header>
      {ready && <p className="workspace-editorial-meta">{t.limit(preview.limit)} {preview.truncated && t.truncated}</p>}
      {ready && preview.groups.length > 0 ? <ul className="workspace-editorial-list" role="list">
        {preview.groups.map(group => {
          const fileHref = localeHref(policyFileHref(workspaceId, group.fileId), language);
          return <li className="workspace-editorial-row" key={group.fileId}>
            <div className="min-w-0">
              <h3 className="workspace-editorial-title"><Link to={fileHref}>{group.fileTitle}</Link></h3>
              <ul className="workspace-editorial-list" role="list">
                {group.items.map(item => <DigestEvent key={item.eventId} item={item} fileHref={fileHref} language={language} />)}
              </ul>
            </div>
          </li>;
        })}
      </ul> : <Empty><EmptyDescription>{ready ? t.empty : t.unavailable}</EmptyDescription></Empty>}
    </section>
    <DigestCoverage coverage={coverage} limited={preview?.coverageLimited ?? false} workspaceId={workspaceId} language={language} />
  </section>;
}
