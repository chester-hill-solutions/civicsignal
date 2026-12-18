import { validateFormData } from '@chester-hill-solutions/validation';
import { data, Link, redirect } from 'react-router';
import { RequestInputError } from '../../../../src/http';
import { createPolicyFiles, PolicyFileError } from '../../../../src/web/policy-files.server';
import { createPolicyGazette } from '../../../../src/web/policy-gazette.server';
import { createPolicySetups } from '../../../../src/web/policy-setup.server';
import { derivePolicyWatchStates, laneWatchStates } from '../../../../src/web/policy-watch-state';
import { gazetteSaveForm, gazetteTermsForm, gazetteWatchForm } from '../../../../src/web/policy-gazette';
import { appEnv } from '../env.server';
import { FeatureDenied } from '../feature-denial';
import { featureDenial, featureMiddleware, featureState, requireFeature, workspaceGate } from '../middleware.server';
import { GazetteLanes, GazetteTerms, type GazetteAddResponse, type GazetteResponse } from '../policy-gazette-view';
import { languageFromPath } from '../language-path';
import { languageFromParams, localeHref, useAppLanguage } from '../root';
import { policyBriefHref, policyFileHref, policyGazetteHref } from '../workspace-copy';
import { runGazetteManualCheck, workspaceGazetteRequest } from '../workspace-gazette.server';
import { readWorkspaceForm, workspaceReadError, workspaceRequest } from '../workspace.server';
import type { Route } from './+types/policy-gazette';

export const middleware: Route.MiddlewareFunction[] = [featureMiddleware('workspace.gazette_watch')];

const copy = {
  en: { title: 'Canada Gazette', brief: 'Prepare brief', empty: 'No watch terms have been saved for this file.', review: 'Terms',
    inactive: 'Gazette checks are unavailable in this workspace. Saved terms are not being watched.' },
  fr: { title: 'Gazette du Canada', brief: 'Préparer une note de breffage', empty: 'Aucun terme de veille n’a été enregistré pour ce dossier.', review: 'Termes',
    inactive: 'Les vérifications de la Gazette sont indisponibles dans cet espace. Les termes enregistrés ne sont pas en veille.' },
};

export function policyGazetteAddToBriefHref(url: URL, workspaceId: string, fileId: string, sourceKey: string) {
  const language = languageFromPath(url.pathname, url.searchParams);
  const target = new URL(localeHref(policyBriefHref(workspaceId, fileId), language), url);
  target.searchParams.set('add', sourceKey);
  return `${target.pathname}${target.search}`;
}

export async function loader({ context, request, url, params }: Route.LoaderArgs) {
  const denied = featureDenial(context, 'workspace.gazette_watch');
  if (denied) return data({ denied, workspaceId: params.workspaceId }, { headers: workspaceGate(context).headers });
  const env = context.get(appEnv);
  const { user, database, headers } = await workspaceRequest(env, request, url);
  try {
    const canBrief = featureState(context, 'workspace.brief').allowed;
    const actor = { userId: user.id, workspaceId: params.workspaceId, fileId: params.fileId };
    const [page, setup] = await Promise.all([
      createPolicyGazette(database).read(actor),
      createPolicySetups(database).readFileSetup(actor),
    ]);
    const states = setup
      ? derivePolicyWatchStates(setup.draft, setup.confirmation.createdLocales, page.watches)
      : laneWatchStates(page.watches);
    return data({ ...page, states, canBrief, canAddToBrief: canBrief && page.workspace.canWritePolicy,
      canCheck: page.workspace.canWritePolicy && Boolean(await workspaceGazetteRequest(env, workspaceGate(context))),
      denied: null }, { headers });
  } catch (error) {
    if (error instanceof PolicyFileError) throw new Response(null, { status: error.status, headers });
    return workspaceReadError(error, headers);
  }
}

export async function action({ context, request, url, params }: Route.ActionArgs) {
  requireFeature(context, 'workspace.gazette_watch');
  if (request.method !== 'POST') throw new Response(null, { status: 405, headers: { Allow: 'POST' } });
  const env = context.get(appEnv);
  const { user, database, headers } = await workspaceRequest(env, request, url);
  const actor = { userId: user.id, workspaceId: params.workspaceId, fileId: params.fileId };
  const gazette = createPolicyGazette(database);
  let addingToBrief = false;
  try {
    await createPolicyFiles(database).requireLookupAccess(actor);
    const form = await readWorkspaceForm(request);
    const intent = form.get('intent');
    if (intent === 'terms') {
      const parsed = await validateFormData(gazetteTermsForm, form);
      if (!parsed.success) return data<GazetteResponse>({ state: 'invalid' }, { status: 400, headers });
      await gazette.saveTerms(actor, { en: parsed.data.termEn, fr: parsed.data.termFr });
      return data<GazetteResponse>({ state: 'termsSaved' }, { headers });
    }
    if (intent === 'save-reference') {
      const parsed = await validateFormData(gazetteSaveForm, form);
      if (!parsed.success) return data<GazetteResponse>({ state: 'invalid' }, { status: 400, headers });
      await gazette.saveReference({ ...actor, ...parsed.data });
      return data<GazetteResponse>({ state: 'referenceSaved' }, { headers });
    }
    if (intent === 'add-reference-to-brief') {
      requireFeature(context, 'workspace.brief');
      addingToBrief = true;
      const parsed = await validateFormData(gazetteSaveForm, form);
      if (!parsed.success) return data<GazetteAddResponse>({ state: 'addFailed' }, { status: 400, headers });
      const added = await gazette.addReferenceToBrief({ ...actor, ...parsed.data });
      return redirect(policyGazetteAddToBriefHref(url, actor.workspaceId, actor.fileId, added.sourceKey), { headers });
    }
    const parsed = await validateFormData(gazetteWatchForm, form);
    if (!parsed.success || (intent !== 'check' && intent !== 'reset')) {
      return data<GazetteResponse>({ state: 'invalid' }, { status: 400, headers });
    }
    const lane = { ...actor, ...parsed.data };
    if (intent === 'reset') return data<GazetteResponse>({ state: await gazette.reset(lane, Date.now()) ? 'reset' : 'busy' }, { headers });
    return data<GazetteResponse>(await runGazetteManualCheck(database, gazette, lane,
      await workspaceGazetteRequest(env, workspaceGate(context))), { headers });
  } catch (error) {
    if (error instanceof Response) throw error;
    if (error instanceof RequestInputError) {
      return data<GazetteResponse | GazetteAddResponse>({ state: addingToBrief ? 'addFailed' : 'invalid' }, { status: error.status, headers });
    }
    if (error instanceof PolicyFileError && error.code === 'already-submitted') {
      return data<GazetteResponse | GazetteAddResponse>({ state: addingToBrief ? 'addFailed' : 'stale' }, { status: 409, headers });
    }
    if (error instanceof PolicyFileError && addingToBrief && error.code === 'invalid') {
      return data<GazetteAddResponse>({ state: 'addFailed' }, { status: error.status, headers });
    }
    if (error instanceof PolicyFileError) throw new Response(null, { status: error.status, headers });
    if (addingToBrief) return data<GazetteAddResponse>({ state: 'addFailed' }, { status: 503, headers });
    return workspaceReadError(error, headers);
  }
}

export function headers({ loaderHeaders, actionHeaders }: Route.HeadersArgs) {
  return actionHeaders.has('Cache-Control') ? actionHeaders : loaderHeaders;
}

export function meta({ location }: Route.MetaArgs) {
  return [{ title: `${copy[languageFromParams(new URLSearchParams(location.search))].title} · CivicSignal` }];
}

export default function PolicyGazette({ loaderData }: Route.ComponentProps) {
  const language = useAppLanguage();
  if (loaderData.denied) return <FeatureDenied decision={loaderData.denied} title={copy[language].title} language={language} />;
  const { workspace, file, watches, states, savedKeys, canCheck, canBrief, canAddToBrief } = loaderData;
  const t = copy[language];
  const destination = localeHref(policyGazetteHref(workspace.id, file.id), language);
  return <section className="workspace-page policy-file" aria-labelledby="gazette-title">
    <header className="workspace-file-heading">
      <Link to={localeHref(policyFileHref(workspace.id, file.id), language)}>{file.title}</Link>
      <h1 id="gazette-title">{t.title}</h1>
      {canBrief && workspace.canWritePolicy && <div className="policy-file-actions">
        <Link to={localeHref(policyBriefHref(workspace.id, file.id), language)}>{t.brief}</Link>
      </div>}
    </header>
    {!canCheck && <div className="workspace-notice" role="status"><p>{t.inactive}</p></div>}
    <div className="watch-grid" data-checker={workspace.canWritePolicy || undefined}>
      {workspace.canWritePolicy && <GazetteTerms language={language} destination={destination} watches={watches} states={states}
        disabled={!canCheck} />}
      <section className="workspace-section" aria-labelledby="gazette-review-title">
        <h2 id="gazette-review-title">{t.review}</h2>
        {states.length ? <GazetteLanes language={language} destination={destination} watches={watches} states={states} savedKeys={savedKeys}
          canCheck={canCheck} canSave={workspace.canWritePolicy} canAddToBrief={canAddToBrief} /> : <p className="muted">{t.empty}</p>}
      </section>
    </div>
  </section>;
}
