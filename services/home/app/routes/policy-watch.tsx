import { useId } from 'react';
import { validateFormData } from '@chester-hill-solutions/validation';
import { data, Link, useFetcher } from 'react-router';
import { RequestInputError } from '../../../../src/http';
import { createPolicyFiles, PolicyFileError } from '../../../../src/web/policy-files.server';
import { publicationPredatesWatchWindow, sameWatchScope, watchCheckForm, watchCheckLimit, watchPeriods, watchWindow,
  type SavedWatchCheck, type WatchedProvision } from '../../../../src/web/policy-watch';
import { Button } from '../../components/ui/button';
import { NativeSelect } from '../../components/ui/native-select';
import { appEnv } from '../env.server';
import { FeatureDenied } from '../feature-denial';
import { featureDenial, featureMiddleware, requireFeature, workspaceGate } from '../middleware.server';
import { languageFromParams, localeHref, useAppLanguage } from '../root';
import { policyFileHref, policyWatchHref } from '../workspace-copy';
import { workspaceStatuteRequest, type WorkspaceRetrievalFailure } from '../workspace-statute.server';
import { checkWatchedProvision } from '../workspace-watch.server';
import { readWorkspaceForm, workspaceReadError, workspaceRequest } from '../workspace.server';
import type { Route } from './+types/policy-watch';

export const middleware: Route.MiddlewareFunction[] = [featureMiddleware('workspace.provision_watch')];

const copy = {
  en: {
    title: 'Followed provisions', empty: 'No followed provisions yet.', start: 'Follow a provision from Saved evidence in the policy file.',
    checkHeading: 'Review recorded changes', provision: 'Provision', period: 'Period', periods: { '1': 'Past 1 day', '7': 'Past 7 days', '30': 'Past 30 days' },
    charge: 'A successful check uses one workspace retrieval unit, including when results are empty or partial.',
    check: 'Check for changes', checking: 'Checking…', complete: 'Check completed.', partial: 'The check returned a partial result.',
    unavailable: 'The published change feed is unavailable.', inactive: 'Change checks are unavailable for this workspace.',
    invalid: 'Choose a followed provision and a supported period.', quota: 'This workspace has reached its retrieval allowance.',
    uncertain: 'The check could not be confirmed. It may have used a retrieval unit.', operation: 'Operation ID', month: 'Usage month',
    unrecorded: 'The check completed, but its result could not be saved.', recent: 'Last completed check', never: 'No completed check yet.',
    partialTitle: 'Partial results', first: 'Showing the first', matching: 'matching records.', results: 'Recorded changes',
    noChanges: 'No matching changes were recorded in this published feed window.',
    noUpdate: 'The latest publication predates this window.', window: 'Recording window', dataAsOf: 'Source data as of', revision: 'Revision',
    checkedAt: 'Checked', revised: 'Source revision date', recorded: 'Recorded in feed', open: 'Open official source',
    coverage: 'The feed records published corpus differences, including parser changes. It may miss changes between snapshots. Dates describe observations.',
    added: 'Added', changed: 'Changed', removed: 'Removed', en: 'English source', fr: 'French source',
  },
  fr: {
    title: 'Dispositions suivies', empty: 'Aucune disposition suivie pour le moment.', start: 'Suivez une disposition dans les sources enregistrées du dossier.',
    checkHeading: 'Consulter les changements enregistrés', provision: 'Disposition', period: 'Période', periods: { '1': 'Dernier jour', '7': '7 derniers jours', '30': '30 derniers jours' },
    charge: 'Une vérification réussie utilise une unité de consultation, même si les résultats sont vides ou partiels.',
    check: 'Vérifier les changements', checking: 'Vérification…', complete: 'Vérification terminée.', partial: 'La vérification a produit un résultat partiel.',
    unavailable: 'Le fil des changements publiés est indisponible.', inactive: 'Les vérifications sont indisponibles dans cet espace.',
    invalid: 'Choisissez une disposition suivie et une période proposée.', quota: 'Cet espace a atteint sa limite de consultations.',
    uncertain: 'La vérification n’a pas pu être confirmée. Elle a peut-être utilisé une unité de consultation.', operation: 'Identifiant de l’opération', month: 'Mois de facturation',
    unrecorded: 'La vérification est terminée, mais le résultat n’a pas pu être enregistré.', recent: 'Dernière vérification complète', never: 'Aucune vérification complète pour le moment.',
    partialTitle: 'Résultats partiels', first: 'Affichage des', matching: 'premiers enregistrements correspondants.', results: 'Changements enregistrés',
    noChanges: 'Aucun changement correspondant n’a été enregistré dans le fil publié pendant cette période.',
    noUpdate: 'La dernière publication est antérieure à cette période.', window: 'Période d’enregistrement', dataAsOf: 'Données source au', revision: 'Révision',
    checkedAt: 'Vérifié', revised: 'Date de révision de la source', recorded: 'Enregistré dans le fil', open: 'Ouvrir la source officielle',
    coverage: 'Le fil présente les différences enregistrées dans le corpus, y compris celles liées à son traitement. Des changements peuvent survenir entre les publications.',
    added: 'Ajout', changed: 'Modification', removed: 'Retrait', en: 'Source en anglais', fr: 'Source en français',
  },
};

type Language = keyof typeof copy;
type CheckResponse = { state: 'complete' | 'invalid' | 'unrecorded' } | { state: 'partial'; check: SavedWatchCheck }
  | WorkspaceRetrievalFailure;

export async function loader({ context, request, url, params }: Route.LoaderArgs) {
  const denied = featureDenial(context, 'workspace.provision_watch');
  if (denied) return data({ denied, workspaceId: params.workspaceId }, { headers: workspaceGate(context).headers });
  const env = context.get(appEnv);
  const { user, database, headers } = await workspaceRequest(env, request, url);
  try {
    const page = await createPolicyFiles(database).readWatches({ userId: user.id, workspaceId: params.workspaceId, fileId: params.fileId });
    return data({ ...page, canCheck: page.workspace.canWritePolicy && Boolean(await workspaceStatuteRequest(env, params.workspaceId)),
      denied: null }, { headers });
  } catch (error) {
    if (error instanceof PolicyFileError) throw new Response(null, { status: error.status, headers });
    return workspaceReadError(error, headers);
  }
}

export async function action({ context, request, url, params }: Route.ActionArgs) {
  requireFeature(context, 'workspace.provision_watch');
  if (request.method !== 'POST') throw new Response(null, { status: 405, headers: { Allow: 'POST' } });
  const env = context.get(appEnv);
  const { user, database, headers } = await workspaceRequest(env, request, url);
  const files = createPolicyFiles(database);
  try {
    const parsed = await validateFormData(watchCheckForm, await readWorkspaceForm(request));
    if (!parsed.success) return data<CheckResponse>({ state: 'invalid' }, { status: 400, headers });
    const { watchId, days } = parsed.data;
    const actor = { userId: user.id, workspaceId: params.workspaceId, fileId: params.fileId, watchId };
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

function useUtcFormat(language: Language) {
  const format = new Intl.DateTimeFormat(language === 'fr' ? 'fr-CA' : 'en-CA', {
    month: 'short', day: 'numeric', year: 'numeric', hour: 'numeric', minute: '2-digit', timeZone: 'UTC', timeZoneName: 'short',
  });
  const date = new Intl.DateTimeFormat(language === 'fr' ? 'fr-CA' : 'en-CA', { dateStyle: 'medium', timeZone: 'UTC' });
  return (value: string) => <time dateTime={value}>{(value.length === 10 ? date : format).format(new Date(value))}</time>;
}

function ChangeCheck({ check, language }: { check: SavedWatchCheck; language: Language }) {
  const t = copy[language];
  const time = useUtcFormat(language);
  return <div className="watch-check-result">
    <p className="muted">{t.checkedAt} {time(check.checkedAt)}</p>
    <p>{t.window} {time(check.recordedWindow.since)} – {time(check.recordedWindow.until)}</p>
    <p>{t.dataAsOf} {time(check.coverage.asOf)} · {t.revision} <code>{check.coverage.revision.slice(0, 8)}</code></p>
    {check.items.length ? <ul className="watch-events" aria-label={t.results}>{check.items.map(item => <li key={item.id}>
      <strong>{t[item.change]}</strong>
      <p>{t.revised} {time(item.occurredAt)} · {t.recorded} {time(item.recordedAt)}</p>
      {item.sourceUrl && <a href={item.sourceUrl} target="_blank" rel="noopener noreferrer">{t.open}</a>}
    </li>)}</ul> : <p>{publicationPredatesWatchWindow(check) ? t.noUpdate : t.noChanges}</p>}
    <p className="muted">{t.coverage}</p>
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
  return <section className="workspace-section" aria-labelledby={`${id}-title`}>
    <h2 id={`${id}-title`}>{t.checkHeading}</h2>
    <fetcher.Form method="post" action={destination} className="workspace-form" aria-labelledby={`${id}-title`}
      onSubmit={event => { if (busy) event.preventDefault(); }}>
      <label htmlFor={`${id}-provision`}>{t.provision}</label>
      <NativeSelect id={`${id}-provision`} name="watchId" size="touch" required>
        {watches.map(watch => <option key={watch.id} value={watch.id} lang={watch.language}>{watch.citation}</option>)}
      </NativeSelect>
      <label htmlFor={`${id}-period`}>{t.period}</label>
      <NativeSelect id={`${id}-period`} name="days" defaultValue="7" size="touch" required>
        {watchPeriods.map(period => <option key={period} value={period}>{t.periods[period]}</option>)}
      </NativeSelect>
      <p className="muted">{t.charge}</p>
      <Button type="submit" size="touch" aria-disabled={busy || undefined}>{busy ? t.checking : t.check}</Button>
    </fetcher.Form>
    <p role="status">{result && t[result.state]}{result?.state === 'uncertain' && <>
      {result.operationId && <> {t.operation} <code>{result.operationId}</code></>}
      {result.month && <> · {t.month} <code>{result.month}</code></>}
    </>}</p>
    {partial && <div className="watch-card">
      <h3>{t.partialTitle}</h3>
      {partialWatch && <p lang={partialWatch.language}>{partialWatch.citation}</p>}
      <p>{t.first} {watchCheckLimit} {t.matching}</p><ChangeCheck check={partial} language={language} />
    </div>}
  </section>;
}

export default function PolicyWatch({ loaderData }: Route.ComponentProps) {
  const language = useAppLanguage();
  if (loaderData.denied) return <FeatureDenied decision={loaderData.denied} title={copy[language].title} language={language} />;
  const { workspace, file, watches, canCheck } = loaderData;
  const t = copy[language];
  return <section className="workspace-page policy-file" aria-labelledby="watch-title">
    <header className="workspace-file-heading">
      <Link to={localeHref(policyFileHref(workspace.id, file.id), language)}>{file.title}</Link>
      <h1 id="watch-title">{t.title}</h1>
    </header>
    {watches.length ? <div className="watch-grid" data-checker={canCheck || undefined}>
      {canCheck && <WatchForm language={language} watches={watches} destination={localeHref(policyWatchHref(workspace.id, file.id), language)} />}
      <section className="workspace-section" aria-labelledby="watch-results-title">
        <h2 id="watch-results-title">{t.recent}</h2>
        {!canCheck && workspace.canWritePolicy && <p className="muted">{t.inactive}</p>}
        {watches.map(watch => <article className="watch-card" key={watch.id}>
          <div><h3 lang={watch.language}><a href={watch.sourceUrl} target="_blank" rel="noopener noreferrer">{watch.citation}</a></h3><p className="muted">{t[watch.language]}</p></div>
          {watch.lastCheck ? <ChangeCheck check={watch.lastCheck} language={language} /> : <p className="muted">{t.never}</p>}
        </article>)}
      </section>
    </div> : <div className="workspace-section"><p>{t.empty}</p>{workspace.canWritePolicy && <p className="muted">{t.start}</p>}</div>}
  </section>;
}
