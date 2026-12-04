import { validateFormData } from '@chester-hill-solutions/validation';
import { data, Link } from 'react-router';
import { RequestInputError } from '../../../../src/http';
import { createPolicyFiles, PolicyFileError } from '../../../../src/web/policy-files.server';
import { createPolicyGazette } from '../../../../src/web/policy-gazette.server';
import { gazetteSaveForm, gazetteTermsForm, gazetteWatchForm } from '../../../../src/web/policy-gazette';
import { appEnv } from '../env.server';
import { GazetteLanes, GazetteTerms, type GazetteResponse } from '../policy-gazette-view';
import { localeHref, useAppLanguage } from '../root';
import { policyBriefHref, policyFileHref, policyGazetteHref } from '../workspace-copy';
import { checkGazetteLane, workspaceGazetteRequest } from '../workspace-gazette.server';
import { readWorkspaceForm, workspaceReadError, workspaceRequest } from '../workspace.server';
import type { Route } from './+types/policy-gazette';

const copy = {
  en: { title: 'Canada Gazette', brief: 'Prepare brief', empty: 'No Gazette watch terms have been saved.', review: 'Gazette editions',
    inactive: 'Gazette checks are unavailable in this workspace.', source: 'Checks use Gazette titles and registration numbers.' },
  fr: { title: 'Gazette du Canada', brief: 'Préparer une note de breffage', empty: 'Aucun terme de veille de la Gazette n’a été enregistré.', review: 'Éditions de la Gazette',
    inactive: 'Les vérifications de la Gazette sont indisponibles dans cet espace.', source: 'Les vérifications portent sur les titres et les numéros d’enregistrement de la Gazette.' },
};

export async function loader({ context, request, url, params }: Route.LoaderArgs) {
  const env = context.get(appEnv);
  const { user, database, headers } = await workspaceRequest(env, request, url);
  try {
    const page = await createPolicyGazette(database).read({ userId: user.id, workspaceId: params.workspaceId, fileId: params.fileId });
    return data({ ...page, canCheck: page.workspace.canWritePolicy && Boolean(workspaceGazetteRequest(env, params.workspaceId)) }, { headers });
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

export async function action({ context, request, url, params }: Route.ActionArgs) {
  if (request.method !== 'POST') throw new Response(null, { status: 405, headers: { Allow: 'POST' } });
  const env = context.get(appEnv);
  const { user, database, headers } = await workspaceRequest(env, request, url);
  const actor = { userId: user.id, workspaceId: params.workspaceId, fileId: params.fileId };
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

export function meta() { return [{ title: 'Canada Gazette · CivicSignal' }]; }

export default function PolicyGazette({ loaderData: { workspace, file, watches, savedKeys, canCheck } }: Route.ComponentProps) {
  const language = useAppLanguage();
  const t = copy[language];
  const destination = localeHref(policyGazetteHref(workspace.id, file.id), language);
  return <section className="workspace-page policy-file" aria-labelledby="gazette-title">
    <header className="workspace-file-heading">
      <Link to={localeHref(policyFileHref(workspace.id, file.id), language)}>{file.title}</Link>
      <h1 id="gazette-title">{t.title}</h1>
      {workspace.canWritePolicy && savedKeys.length > 0 && <div className="policy-file-actions">
        <Link to={localeHref(policyBriefHref(workspace.id, file.id), language)}>{t.brief}</Link>
      </div>}
    </header>
    <div className="watch-grid" data-checker={workspace.canWritePolicy || undefined}>
      {workspace.canWritePolicy && <GazetteTerms language={language} destination={destination} watches={watches} />}
      <section className="workspace-section" aria-labelledby="gazette-review-title">
        <h2 id="gazette-review-title">{t.review}</h2>
        <p className="muted">{t.source}</p>
        {!canCheck && workspace.canWritePolicy && <p>{t.inactive}</p>}
        {watches.length ? <GazetteLanes language={language} destination={destination} watches={watches} savedKeys={savedKeys}
          canCheck={canCheck} canSave={workspace.canWritePolicy} /> : <p className="muted">{t.empty}</p>}
      </section>
    </div>
  </section>;
}
