import { data, Link } from 'react-router';
import { createPolicyFiles, PolicyFileError } from '../../../../src/web/policy-files.server';
import { createSavedPolicyBriefs } from '../../../../src/web/policy-saved-briefs.server';
import { appEnv } from '../env.server';
import { FeatureDenied } from '../feature-denial';
import { featureDenial, featureMiddleware, workspaceGate } from '../middleware.server';
import { languageFromParams, localeHref, useAppLanguage } from '../root';
import { formatSavedBriefTime, savedBriefCopy } from '../saved-brief-copy';
import { savedBriefHref, savedBriefsHref } from '../workspace-copy';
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
    return data({ workspaceId: workspace.id, file, before, denied: null, ...page }, { headers });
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
  if (loaderData.denied) return <FeatureDenied decision={loaderData.denied} title={savedBriefCopy[language].list} language={language} level="h2" />;
  const { workspaceId, file, briefs, before, nextCursor } = loaderData;
  const t = savedBriefCopy[language];
  const listHref = localeHref(savedBriefsHref(workspaceId, file.id), language);
  return <>
    <h2 id="saved-briefs-title" className="policy-file-page-title">{t.list}</h2>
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
  </>;
}
