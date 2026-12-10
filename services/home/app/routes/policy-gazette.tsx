import { validateFormData } from '@chester-hill-solutions/validation';
import { data } from 'react-router';
import { RequestInputError } from '../../../../src/http';
import { createPolicyFiles, PolicyFileError } from '../../../../src/web/policy-files.server';
import { createPolicyGazette } from '../../../../src/web/policy-gazette.server';
import { createPolicySetups } from '../../../../src/web/policy-setup.server';
import { derivePolicyWatchStates, laneWatchStates } from '../../../../src/web/policy-watch-state';
import { gazetteSaveForm, gazetteTermsForm, gazetteWatchForm } from '../../../../src/web/policy-gazette';
import { appEnv } from '../env.server';
import { FeatureDenied } from '../feature-denial';
import { featureDenial, featureMiddleware, requireFeature, resolvedWorkspace, workspaceGate } from '../middleware.server';
import { GazetteLanes, GazetteTerms, type GazetteResponse } from '../policy-gazette-view';
import { policyFileTabLabels } from '../policy-file-copy';
import { languageFromParams, localeHref, useAppLanguage } from '../root';
import { policyGazetteHref } from '../workspace-paths';
import { checkGazetteLane, workspaceGazetteRequest } from '../workspace-gazette.server';
import { readWorkspaceForm, workspaceReadError } from '../workspace.server';
import type { Route } from './+types/policy-gazette';

export const middleware: Route.MiddlewareFunction[] = [featureMiddleware('workspace.gazette_watch')];

const copy = {
  en: { title: policyFileTabLabels.en.gazette, brief: 'Prepare brief', empty: 'No watch terms have been saved for this file.', review: 'Terms',
    inactive: 'Gazette checks are unavailable in this workspace. Saved terms are not being watched.' },
  fr: { title: policyFileTabLabels.fr.gazette, brief: 'Préparer une note de breffage', empty: 'Aucun terme de veille n’a été enregistré pour ce dossier.', review: 'Termes',
    inactive: 'Les vérifications de la Gazette sont indisponibles dans cet espace. Les termes enregistrés ne sont pas en veille.' },
};

export async function loader({ context, params }: Route.LoaderArgs) {
  const gate = workspaceGate(context);
  const denied = featureDenial(context, 'workspace.gazette_watch');
  if (denied) return data({ denied, workspaceId: gate.workspaceId }, { headers: gate.headers });
  const env = context.get(appEnv);
  const { database, headers } = gate;
  const resolved = resolvedWorkspace(gate);
  try {
    const actor = { userId: gate.userId, workspaceId: gate.workspaceId, fileId: params.fileId };
    const [page, setup] = await Promise.all([
      createPolicyGazette(database).read(actor, resolved),
      createPolicySetups(database).readFileSetup(actor, resolved),
    ]);
    const states = setup
      ? derivePolicyWatchStates(setup.draft, setup.confirmation.createdLocales, page.watches)
      : laneWatchStates(page.watches);
    return data({ ...page, states, canCheck: page.workspace.canWritePolicy && Boolean(workspaceGazetteRequest(env, params.workspaceId)),
      denied: null }, { headers });
  } catch (error) {
    if (error instanceof PolicyFileError) throw new Response(null, { status: error.status, headers });
    return workspaceReadError(error, headers);
  }
}

async function runCheck(gazette: ReturnType<typeof createPolicyGazette>, actor: Parameters<typeof gazette.acquire>[0],
  request: ReturnType<typeof workspaceGazetteRequest>): Promise<GazetteResponse> {
  if (!request) return { state: 'unavailable' };
  const lane = await gazette.acquire(actor, Date.now());
  if (!lane) return { state: 'busy' };
  const lease = { ...actor, leaseId: lane.leaseId };
  try {
    if (lane.needsBaseline) return { state: 'baselineRequired' };
    const result = await checkGazetteLane(request, { language: actor.language, term: lane.term, cursor: lane.cursor, baseline: lane.baseline });
    if (result.state !== 'saved') return result;
    const stored = await gazette.finish(lease, result.cursor, result.page).catch(() => false);
    return { state: stored ? 'pageSaved' : 'unrecorded' };
  } finally {
    await gazette.release(lease).catch(() => {});
  }
}

export async function action({ context, request, params }: Route.ActionArgs) {
  requireFeature(context, 'workspace.gazette_watch');
  if (request.method !== 'POST') throw new Response(null, { status: 405, headers: { Allow: 'POST' } });
  const env = context.get(appEnv);
  const gate = workspaceGate(context);
  const { database, headers } = gate;
  const actor = { userId: gate.userId, workspaceId: gate.workspaceId, fileId: params.fileId };
  const gazette = createPolicyGazette(database);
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
    const parsed = await validateFormData(gazetteWatchForm, form);
    if (!parsed.success || (intent !== 'check' && intent !== 'reset')) {
      return data<GazetteResponse>({ state: 'invalid' }, { status: 400, headers });
    }
    const lane = { ...actor, ...parsed.data };
    if (intent === 'reset') return data<GazetteResponse>({ state: await gazette.reset(lane, Date.now()) ? 'reset' : 'busy' }, { headers });
    return data<GazetteResponse>(await runCheck(gazette, lane, workspaceGazetteRequest(env, actor.workspaceId)), { headers });
  } catch (error) {
    if (error instanceof RequestInputError) return data<GazetteResponse>({ state: 'invalid' }, { status: error.status, headers });
    if (error instanceof PolicyFileError && error.code === 'already-submitted') return data<GazetteResponse>({ state: 'stale' }, { status: 409, headers });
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

export default function PolicyGazette({ loaderData }: Route.ComponentProps) {
  const language = useAppLanguage();
  if (loaderData.denied) return <FeatureDenied decision={loaderData.denied} title={copy[language].title} language={language} level="h2" />;
  const { workspace, file, watches, states, savedKeys, canCheck } = loaderData;
  const t = copy[language];
  const destination = localeHref(policyGazetteHref(workspace.id, file.id), language);
  return <>
    <h2 id="gazette-title" className="policy-file-page-title">{t.title}</h2>
    {!canCheck && <div className="workspace-notice" role="status"><p>{t.inactive}</p></div>}
    <div className="watch-grid" data-checker={workspace.canWritePolicy || undefined}>
      {workspace.canWritePolicy && <GazetteTerms language={language} destination={destination} watches={watches} states={states}
        disabled={!canCheck} />}
      <section className="workspace-section" aria-labelledby="gazette-review-title">
        <h3 id="gazette-review-title">{t.review}</h3>
        {states.length ? <GazetteLanes language={language} destination={destination} watches={watches} states={states} savedKeys={savedKeys}
          canCheck={canCheck} canSave={workspace.canWritePolicy} /> : <p className="muted">{t.empty}</p>}
      </section>
    </div>
  </>;
}
