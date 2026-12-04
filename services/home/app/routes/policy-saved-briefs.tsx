import { data, Link } from 'react-router';
import { createPolicyFiles, PolicyFileError } from '../../../../src/web/policy-files.server';
import { createSavedPolicyBriefs } from '../../../../src/web/policy-saved-briefs.server';
import { appEnv } from '../env.server';
import { FeatureDenied } from '../feature-denial';
import { featureDenial, featureMiddleware, workspaceGate } from '../middleware.server';
import { languageFromParams, localeHref, useAppLanguage } from '../root';
import { formatSavedBriefTime, savedBriefCopy } from '../saved-brief-copy';
import { policyBriefHref, policyFileHref, savedBriefHref, savedBriefsHref } from '../workspace-copy';
import { workspaceReadError, workspaceRequest } from '../workspace.server';
import type { Route } from './+types/policy-saved-briefs';

export const middleware: Route.MiddlewareFunction[] = [featureMiddleware('workspace.brief')];

export async function loader({ context, request, url, params }: Route.LoaderArgs) {
  const denied = featureDenial(context, 'workspace.brief');
  if (denied) return data({ denied, workspaceId: params.workspaceId }, { headers: workspaceGate(context).headers });
  const { user, database, headers } = await workspaceRequest(context.get(appEnv), request, url);
  const actor = { ...params, userId: user.id };
  const before = url.searchParams.get('before') ?? undefined;
  try {
    const { workspace, file } = await createPolicyFiles(database).readFile(actor);
    const page = await createSavedPolicyBriefs(database).list(actor, before);
    return data({ workspaceId: workspace.id, canPrepare: workspace.canWritePolicy, file, before, denied: null, ...page }, { headers });
  } catch (error) {
    if (error instanceof PolicyFileError) throw new Response(null, { status: error.status, headers });
    return workspaceReadError(error, headers);
  }
}

export function headers({ loaderHeaders }: Route.HeadersArgs) { return loaderHeaders; }

export function meta({ location }: Route.MetaArgs) {
  return [{ title: `${savedBriefCopy[languageFromParams(new URLSearchParams(location.search))].list} · CivicSignal` }];
}

export default function PolicySavedBriefs({ loaderData }: Route.ComponentProps) {
  const language = useAppLanguage();
  if (loaderData.denied) return <FeatureDenied decision={loaderData.denied} title={savedBriefCopy[language].list} language={language} />;
  const { workspaceId, file, canPrepare, briefs, before, nextCursor } = loaderData;
  const t = savedBriefCopy[language];
  const listHref = localeHref(savedBriefsHref(workspaceId, file.id), language);
  return <section className="workspace-page policy-file" aria-labelledby="saved-briefs-title">
    <header className="workspace-file-heading">
      <Link to={localeHref(policyFileHref(workspaceId, file.id), language)}>{file.title}</Link>
      <h1 id="saved-briefs-title">{t.list}</h1>
      {canPrepare && <div className="policy-file-actions">
        <Link to={localeHref(policyBriefHref(workspaceId, file.id), language)}>{t.prepare}</Link>
      </div>}
    </header>
    <div className="workspace-section policy-brief-empty">
      {briefs.length ? <ul className="workspace-list policy-saved-brief-list">
        {briefs.map(brief => <li key={brief.id}>
          <Link to={localeHref(savedBriefHref(workspaceId, file.id, brief.id), language)}>{brief.firstLine || brief.title}</Link>
          <p className="muted">{t.counts(brief.sourceCount, brief.noteCount)} ·{' '}
            <time dateTime={new Date(brief.savedAt).toISOString()}>{formatSavedBriefTime(brief.savedAt, language)}</time>
            {' '}· {t.authorship(brief.author)} · {t[brief.language]}</p>
        </li>)}
      </ul> : <p className="muted">{t.empty}</p>}
      {(before || nextCursor) && <div className="policy-file-actions">
        {before && <Link to={listHref}>{t.first}</Link>}
        {nextCursor && <Link to={`${listHref}${language === 'fr' ? '&' : '?'}${new URLSearchParams({ before: nextCursor })}`}>{t.next}</Link>}
      </div>}
    </div>
  </section>;
}
