import { data, Link } from 'react-router';
import { createBriefAccess } from '../../../../src/web/brief-access.server';
import { createPolicyBriefs } from '../../../../src/web/policy-briefs.server';
import { createSavedPolicyBriefs } from '../../../../src/web/policy-saved-briefs.server';
import { PolicyFileError } from '../../../../src/web/policy-files.server';
import { buttonVariants } from '../../components/ui/button';
import { StatusBadge } from '../../components/ui/status-badge';
import { appEnv } from '../env.server';
import { FeatureDenied } from '../feature-denial';
import { featureDenial, featureMiddleware, workspaceGate } from '../middleware.server';
import { languageFromParams, localeHref, useAppLanguage } from '../root';
import { formatSavedBriefTime, savedBriefCopy } from '../saved-brief-copy';
import { briefEditorHref, policyBriefHref, savedBriefHref, savedBriefsHref } from '../workspace-copy';
import { workspaceReadError, workspaceRequest } from '../workspace.server';
import type { Route } from './+types/policy-saved-briefs';

export const middleware: Route.MiddlewareFunction[] = [featureMiddleware('workspace.brief')];

/** One cursor per group (they page different tables), both kept in the URL. */
type Cursors = { authored?: string; before?: string };

function pageHref(base: string, cursors: Cursors) {
  const search = new URLSearchParams();
  if (cursors.authored) search.set('authored', cursors.authored);
  if (cursors.before) search.set('before', cursors.before);
  const query = search.toString();
  return query ? `${base}${base.includes('?') ? '&' : '?'}${query}` : base;
}

export async function loader({ context, request, url, params }: Route.LoaderArgs) {
  const denied = featureDenial(context, 'workspace.brief');
  if (denied) return data({ denied, workspaceId: params.workspaceId }, { headers: workspaceGate(context).headers });
  const { user, database, headers } = await workspaceRequest(context.get(appEnv), request, url);
  const actor = { ...params, userId: user.id };
  const before = url.searchParams.get('before') ?? undefined;
  const authored = url.searchParams.get('authored') ?? undefined;
  try {
    // The access helper decides the capability; the repositories decide which
    // rows a viewer may see (finals only). This route never filters by role.
    const { workspace, file, canWrite } = await createBriefAccess(database).access(actor);
    const [authoredPage, savedPage] = await Promise.all([
      createPolicyBriefs(database).list(actor, authored),
      createSavedPolicyBriefs(database).list(actor, before),
    ]);
    return data({ workspaceId: workspace.id, file, canWrite, before, authored, denied: null,
      authoredBriefs: authoredPage.briefs, authoredNextCursor: authoredPage.nextCursor,
      briefs: savedPage.briefs, nextCursor: savedPage.nextCursor }, { headers });
  } catch (error) {
    if (error instanceof PolicyFileError) throw new Response(null, { status: error.status, headers });
    return workspaceReadError(error, headers);
  }
}

export function headers({ loaderHeaders }: Route.HeadersArgs) { return loaderHeaders; }

export function meta({ location }: Route.MetaArgs) {
  return [{ title: `${savedBriefCopy[languageFromParams(new URLSearchParams(location.search))].title} · CivicSignal` }];
}

const touchLink = 'inline-flex min-h-11 items-center underline underline-offset-4';

export default function PolicySavedBriefs({ loaderData }: Route.ComponentProps) {
  const language = useAppLanguage();
  const t = savedBriefCopy[language];
  if (loaderData.denied) return <FeatureDenied decision={loaderData.denied} title={t.title} language={language} level="h2" />;
  const { workspaceId, file, canWrite, authoredBriefs, authored, authoredNextCursor, briefs, before, nextCursor } = loaderData;
  const listHref = localeHref(savedBriefsHref(workspaceId, file.id), language);
  return <>
    <h2 id="saved-briefs-title" className="policy-file-page-title">{t.title}</h2>
    {canWrite && <div className="policy-file-header-actions">
      <Link to={localeHref(policyBriefHref(workspaceId, file.id), language)} data-slot="button"
        className={buttonVariants({ size: 'touch' })}>{t.newBrief}</Link>
    </div>}
    <section className="workspace-section" aria-labelledby="authored-briefs-title">
      <h3 id="authored-briefs-title">{t.authored}</h3>
      {authoredBriefs.length ? <ul className="workspace-list policy-saved-brief-list">
        {authoredBriefs.map(brief => <li key={brief.id}>
          <Link to={localeHref(briefEditorHref(workspaceId, file.id, brief.id), language)}>{brief.title}</Link>
          <p className="muted">
            <StatusBadge status={brief.status}>{t[brief.status]}</StatusBadge>{' '}
            <StatusBadge tone="muted">{t.languages[brief.language]}</StatusBadge>{' '}
            · {t.version(brief.currentVersion)} · {t.updated}{' '}
            <time dateTime={new Date(brief.updatedAt).toISOString()}>{formatSavedBriefTime(brief.updatedAt, language)}</time>
            {' '}· {t.authoredBy(brief.author)}
          </p>
        </li>)}
      </ul> : <p className="muted">{t.authoredEmpty}</p>}
      {(authored || authoredNextCursor) && <div className="policy-file-actions">
        {authored && <Link className={touchLink} to={pageHref(listHref, { before })}>{t.first}</Link>}
        {authoredNextCursor && <Link className={touchLink} to={pageHref(listHref, { authored: authoredNextCursor, before })}>{t.next}</Link>}
      </div>}
    </section>
    <section className="workspace-section" aria-labelledby="saved-snapshots-title">
      <h3 id="saved-snapshots-title">{t.snapshots}</h3>
      {briefs.length ? <ul className="workspace-list policy-saved-brief-list">
        {briefs.map(brief => <li key={brief.id}>
          <Link to={localeHref(savedBriefHref(workspaceId, file.id, brief.id), language)}>{brief.firstLine || brief.title}</Link>
          <p className="muted">{t.counts(brief.sourceCount, brief.noteCount)} ·{' '}
            <time dateTime={new Date(brief.savedAt).toISOString()}>{formatSavedBriefTime(brief.savedAt, language)}</time>
            {' '}· {t.authorship(brief.author)} · {t[brief.language]}</p>
        </li>)}
      </ul> : <p className="muted">{t.empty}</p>}
      {(before || nextCursor) && <div className="policy-file-actions">
        {before && <Link className={touchLink} to={pageHref(listHref, { authored })}>{t.first}</Link>}
        {nextCursor && <Link className={touchLink} to={pageHref(listHref, { authored, before: nextCursor })}>{t.next}</Link>}
      </div>}
    </section>
  </>;
}
