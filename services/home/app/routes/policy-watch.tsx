import { useContext, useId } from 'react';
import { validateFormData } from '@chester-hill-solutions/validation';
import { data, isRouteErrorResponse, Link, useFetcher, useLocation, UNSAFE_DataRouterNavigationContext } from 'react-router';
import { RequestInputError } from '../../../../src/http';
import { createPolicyFiles, PolicyFileError } from '../../../../src/web/policy-files.server';
import { publicationPredatesWatchWindow, sameWatchScope, watchCheckForm, watchCheckLimit, watchPeriods, watchWindow,
  type SavedWatchCheck, type WatchedProvision } from '../../../../src/web/policy-watch';
import { Button } from '../../components/ui/button';
import { NativeSelect } from '../../components/ui/native-select';
import { appEnv } from '../env.server';
import { FeatureDenied } from '../feature-denial';
import { featureDenial, featureMiddleware, requireFeature, resolvedWorkspace, workspaceGate } from '../middleware.server';
import { policyFileTabLabels } from '../policy-file-copy';
import { WatchResultText } from '../watch-presentation';
import { watchTime } from '../watch-state-copy';
import { languageFromParams, localeHref, useAppLanguage } from '../root';
import { policyFileHref, policyWatchHref } from '../workspace-paths';
import { workspaceStatuteRequest, type WorkspaceRetrievalFailure } from '../workspace-statute.server';
import { checkWatchedProvision } from '../workspace-watch.server';
import { readWorkspaceForm, workspaceReadError } from '../workspace.server';
import type { Route } from './+types/policy-watch';

export const middleware: Route.MiddlewareFunction[] = [featureMiddleware('workspace.provision_watch')];

export const copy = {
  en: {
    title: policyFileTabLabels.en.watch, empty: 'No followed provisions yet.', start: 'Follow a provision from Saved evidence in the policy file.',
    loading: 'Loading followed provisions…', unavailableTitle: 'Followed provisions unavailable',
    loadError: 'Followed provisions could not load. Your watches and saved checks are unchanged. Try again.',
    deniedTitle: 'Workspace unavailable', denied: 'This policy file watch view is not available to your account.',
    backToWorkspaces: 'Your workspaces', retry: 'Retry', openEvidence: 'Open saved evidence',
    checkHeading: 'Review recorded changes', provision: 'Provision', period: 'Period', periods: { '1': 'Past 1 day', '7': 'Past 7 days', '30': 'Past 30 days' },
    charge: 'A successful check uses one workspace retrieval unit, including when results are empty or partial.',
    check: 'Check for changes', checking: 'Checking…', complete: 'Check completed.', partial: 'The check returned a partial result.',
    unavailable: 'The published change feed is unavailable.', inactive: 'Change checks are unavailable for this workspace.',
    invalid: 'Choose a followed provision and a supported period.', quota: 'This workspace has reached its retrieval allowance.',
    uncertain: 'The check could not be confirmed. It may have used a retrieval unit.', operation: 'Operation ID', month: 'Usage month',
    unrecorded: 'The check completed, but its result could not be saved.', recent: 'Last completed check',
    partialTitle: 'Partial results', first: 'Showing the first', matching: 'matching records.', results: 'Recorded changes',
    window: 'Recording window', dataAsOf: 'Source data as of', revision: 'Revision', details: 'Check details',
    checkedAt: 'Checked', revised: 'Source revision date', recorded: 'Recorded in feed', open: 'Open official source',
    coverage: 'The feed records published corpus differences, including parser changes. It may miss changes between snapshots. Dates describe observations.',
    added: 'Added', changed: 'Changed', removed: 'Removed', en: 'English source', fr: 'French source',
  },
  fr: {
    title: policyFileTabLabels.fr.watch, empty: 'Aucune disposition suivie pour le moment.', start: 'Suivez une disposition dans les sources enregistrées du dossier.',
    loading: 'Chargement des dispositions suivies…', unavailableTitle: 'Dispositions suivies indisponibles',
    loadError: 'Les dispositions suivies n’ont pas pu être chargées. Vos veilles et vérifications enregistrées sont inchangées. Réessayez.',
    deniedTitle: 'Espace de travail inaccessible', denied: 'Cette vue de veille du dossier n’est pas accessible avec votre compte.',
    backToWorkspaces: 'Vos espaces de travail', retry: 'Réessayer', openEvidence: 'Ouvrir les sources enregistrées',
    checkHeading: 'Consulter les changements enregistrés', provision: 'Disposition', period: 'Période', periods: { '1': 'Dernier jour', '7': '7 derniers jours', '30': '30 derniers jours' },
    charge: 'Une vérification réussie utilise une unité de consultation, même si les résultats sont vides ou partiels.',
    check: 'Vérifier les changements', checking: 'Vérification…', complete: 'Vérification terminée.', partial: 'La vérification a produit un résultat partiel.',
    unavailable: 'Le fil des changements publiés est indisponible.', inactive: 'Les vérifications sont indisponibles dans cet espace.',
    invalid: 'Choisissez une disposition suivie et une période proposée.', quota: 'Cet espace a atteint sa limite de consultations.',
    uncertain: 'La vérification n’a pas pu être confirmée. Elle a peut-être utilisé une unité de consultation.', operation: 'Identifiant de l’opération', month: 'Mois de facturation',
    unrecorded: 'La vérification est terminée, mais le résultat n’a pas pu être enregistré.', recent: 'Dernière vérification complète',
    partialTitle: 'Résultats partiels', first: 'Affichage des', matching: 'premiers enregistrements correspondants.', results: 'Changements enregistrés',
    window: 'Période d’enregistrement', dataAsOf: 'Données source au', revision: 'Révision', details: 'Détails de la vérification',
    checkedAt: 'Vérifié', revised: 'Date de révision de la source', recorded: 'Enregistré dans le fil', open: 'Ouvrir la source officielle',
    coverage: 'Le fil présente les différences enregistrées dans le corpus, y compris celles liées à son traitement. Des changements peuvent survenir entre les publications.',
    added: 'Ajout', changed: 'Modification', removed: 'Retrait', en: 'Source en anglais', fr: 'Source en français',
  },
};

type Language = keyof typeof copy;
type CheckResponse = { state: 'complete' | 'invalid' | 'unrecorded' } | { state: 'partial'; check: SavedWatchCheck }
  | WorkspaceRetrievalFailure;

export async function loader({ context, params }: Route.LoaderArgs) {
  const gate = workspaceGate(context);
  const denied = featureDenial(context, 'workspace.provision_watch');
  if (denied) return data({ denied, workspaceId: gate.workspaceId }, { headers: gate.headers });
  const env = context.get(appEnv);
  const { database, headers } = gate;
  try {
    const page = await createPolicyFiles(database).readWatches(
      { userId: gate.userId, workspaceId: gate.workspaceId, fileId: params.fileId }, resolvedWorkspace(gate));
    return data({ ...page, canCheck: page.workspace.canWritePolicy && Boolean(await workspaceStatuteRequest(env, params.workspaceId)),
      denied: null }, { headers });
  } catch (error) {
    if (error instanceof PolicyFileError) throw new Response(null, { status: error.status, headers });
    return workspaceReadError(error, headers);
  }
}

export async function action({ context, request, params }: Route.ActionArgs) {
  requireFeature(context, 'workspace.provision_watch');
  if (request.method !== 'POST') throw new Response(null, { status: 405, headers: { Allow: 'POST' } });
  const env = context.get(appEnv);
  const gate = workspaceGate(context);
  const { database, headers } = gate;
  const files = createPolicyFiles(database);
  try {
    const parsed = await validateFormData(watchCheckForm, await readWorkspaceForm(request));
    if (!parsed.success) return data<CheckResponse>({ state: 'invalid' }, { status: 400, headers });
    const { watchId, days } = parsed.data;
    const actor = { userId: gate.userId, workspaceId: gate.workspaceId, fileId: params.fileId, watchId };
    const scope = await files.watchForCheck(actor);
    const fetchChanges = await workspaceStatuteRequest(env, actor.workspaceId);
    if (!fetchChanges) return data<CheckResponse>({ state: 'unavailable' }, { status: 503, headers });
    const startedAt = Date.now();
    const result = await checkWatchedProvision(fetchChanges, scope, watchWindow(days, startedAt));
    if (result.state === 'complete') {
      const stored = await files.recordWatchCheck({ ...actor, startedAt, result: result.check }).catch(() => false);
      return data<CheckResponse>({ state: stored ? 'complete' : 'unrecorded' }, { headers });
    }
    await files.watchForCheck(actor);
    return data<CheckResponse>(result, { headers });
  } catch (error) {
    if (error instanceof RequestInputError) return data<CheckResponse>({ state: 'invalid' }, { status: error.status, headers });
    if (error instanceof PolicyFileError) throw new Response(null, { status: error.status, headers });
    return workspaceReadError(error, headers);
  }
}

export function headers({ loaderHeaders, actionHeaders }: Route.HeadersArgs) {
  return actionHeaders.has('Cache-Control') ? actionHeaders : loaderHeaders;
}

export function meta({ location }: Route.MetaArgs) {
  return [{ title: `${copy[languageFromParams(new URLSearchParams(location.search))].title} · CivicSignal` }];
}

function ChangeCheck({ check, language }: { check: SavedWatchCheck; language: Language }) {
  const t = copy[language];
  const time = (value: string) => <time dateTime={value}>{watchTime(value, language)}</time>;
  return <div className="watch-check-result">
    <p className="muted">{t.checkedAt} {time(check.checkedAt)}</p>
    {check.items.length ? <ul className="watch-events" aria-label={t.results}>{check.items.map(item => <li key={item.id}>
      <p className="watch-event-head">
        <strong>{t[item.change]}</strong>
        {item.sourceUrl && <a href={item.sourceUrl} target="_blank" rel="noopener noreferrer">{t.open}</a>}
      </p>
      <p className="muted workspace-watch-event-meta">{t.revised} {time(item.occurredAt)} · {t.recorded} {time(item.recordedAt)}</p>
    </li>)}</ul> : <WatchResultText state={publicationPredatesWatchWindow(check) ? 'predates' : 'quiet'} language={language} />}
    <details className="watch-check-details">
      <summary>{t.details}</summary>
      <div className="watch-check-details-body">
        <p>{t.window} {time(check.recordedWindow.since)} – {time(check.recordedWindow.until)}</p>
        <p>{t.dataAsOf} {time(check.coverage.asOf)} · {t.revision} <code>{check.coverage.revision.slice(0, 8)}</code></p>
      </div>
    </details>
  </div>;
}

function WatchForm({ language, watches, destination }: { language: Language; watches: WatchedProvision[]; destination: string }) {
  const t = copy[language];
  const id = useId();
  const fetcher = useFetcher<CheckResponse>();
  const busy = fetcher.state !== 'idle';
  const result = busy ? undefined : fetcher.data;
  const partial = result?.state === 'partial' ? result.check : null;
  const partialWatch = partial && watches.find(watch => sameWatchScope(partial.scope, watch));
  const alert = result && ['invalid', 'quota', 'uncertain', 'unavailable', 'inactive'].includes(result.state);
  return <section className="workspace-section policy-watch-check" aria-labelledby={`${id}-title`}>
    <h3 id={`${id}-title`}>{t.checkHeading}</h3>
    <fetcher.Form method="post" action={destination} className="workspace-form policy-watch-form" aria-labelledby={`${id}-title`}
      aria-busy={busy || undefined} onSubmit={event => { if (busy) event.preventDefault(); }}>
      <label htmlFor={`${id}-provision`}>{t.provision}</label>
      <NativeSelect id={`${id}-provision`} name="watchId" size="touch" required>
        {watches.map(watch => <option key={watch.id} value={watch.id} lang={watch.language}>{watch.citation}</option>)}
      </NativeSelect>
      <label htmlFor={`${id}-period`}>{t.period}</label>
      <NativeSelect id={`${id}-period`} name="days" defaultValue="7" size="touch" required>
        {watchPeriods.map(period => <option key={period} value={period}>{t.periods[period]}</option>)}
      </NativeSelect>
      <p className="muted policy-watch-charge">{t.charge}</p>
      <Button type="submit" size="touch" aria-disabled={busy || undefined}>{busy ? t.checking : t.check}</Button>
    </fetcher.Form>
    {result && <p role={alert ? 'alert' : 'status'}>{t[result.state]}{result.state === 'uncertain' && <>
      {result.operationId && <> {t.operation} <code>{result.operationId}</code></>}
      {result.month && <> · {t.month} <code>{result.month}</code></>}
    </>}</p>}
    {partial && <div className="policy-watch-partial">
      <h4>{t.partialTitle}</h4>
      {partialWatch && <p lang={partialWatch.language}>{partialWatch.citation}</p>}
      <p>{t.first} {watchCheckLimit} {t.matching}</p><ChangeCheck check={partial} language={language} />
    </div>}
  </section>;
}

export default function PolicyWatch({ loaderData }: Route.ComponentProps) {
  const language = useAppLanguage();
  if (loaderData.denied) return <FeatureDenied decision={loaderData.denied} title={copy[language].title} language={language} level="h2" />;
  const { workspace, file, watches, canCheck } = loaderData;
  const t = copy[language];
  const navigation = useContext(UNSAFE_DataRouterNavigationContext)?.navigation;
  const loading = navigation?.state === 'loading' || navigation?.state === 'submitting';
  const evidenceHref = `${localeHref(policyFileHref(workspace.id, file.id), language)}#policy-evidence-title`;
  return <div className="policy-watch-surface">
    <h2 id="watch-title" className="policy-file-page-title">{t.title}</h2>
    {loading && <p className="muted" role="status">{t.loading}</p>}
    {watches.length ? <div className="policy-watch-layout" data-checker={canCheck || undefined}>
      {canCheck && <WatchForm language={language} watches={watches} destination={localeHref(policyWatchHref(workspace.id, file.id), language)} />}
      <section className="workspace-section policy-watch-results" aria-labelledby="watch-results-title">
        <h3 id="watch-results-title">{t.recent}</h3>
        {!canCheck && workspace.canWritePolicy && <p className="muted">{t.inactive}</p>}
        <div className="policy-watch-list">
          {watches.map(watch => <article className="policy-watch-item" key={watch.id}>
            <div className="policy-watch-item-head">
              <h4 lang={watch.language}><a href={watch.sourceUrl} target="_blank" rel="noopener noreferrer">{watch.citation}</a></h4>
              <p className="muted">{t[watch.language]}</p>
            </div>
            {watch.lastCheck ? <ChangeCheck check={watch.lastCheck} language={language} /> : <WatchResultText state="never" language={language} className="muted" />}
          </article>)}
        </div>
        <p className="muted workspace-watch-caveat">{t.coverage}</p>
      </section>
    </div> : <div className="workspace-section policy-watch-empty"><p>{t.empty}</p>
      {workspace.canWritePolicy && <p className="muted">{t.start} <Link to={evidenceHref}>{t.openEvidence}</Link></p>}
    </div>}
  </div>;
}

export function ErrorBoundary({ error }: { error: unknown }) {
  const language = useAppLanguage();
  const location = useLocation();
  const t = copy[language];
  const denied = isRouteErrorResponse(error) && [403, 404].includes(error.status);
  if (denied) {
    return <section className="workspace-section workspace-surface-error" role="alert" aria-labelledby="policy-watch-error-title">
      <h2 id="policy-watch-error-title">{t.deniedTitle}</h2>
      <p>{t.denied}</p>
      <Link to={localeHref('/workspaces', language)}>{t.backToWorkspaces}</Link>
    </section>;
  }
  return <section className="workspace-section workspace-surface-error" role="alert" aria-labelledby="policy-watch-error-title">
    <h2 id="policy-watch-error-title">{t.unavailableTitle}</h2>
    <p>{t.loadError}</p>
    <a href={location.pathname + location.search}>{t.retry}</a>
  </section>;
}
