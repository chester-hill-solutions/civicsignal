import { Suspense } from 'react';
import { Await, data, Link, useRevalidator } from 'react-router';
import { createBriefAccess, type BriefAccess, type BriefActor } from '../../../../src/web/brief-access.server';
import { createPolicyBriefs, type PolicyBriefSummary } from '../../../../src/web/policy-briefs.server';
import { createSavedPolicyBriefs, type SavedPolicyBriefSummary } from '../../../../src/web/policy-saved-briefs.server';
import { PolicyFileError } from '../../../../src/web/policy-files.server';
import { Button, buttonVariants } from '../../components/ui/button';
import { StatusBadge } from '../../components/ui/status-badge';
import { appEnv } from '../env.server';
import { FeatureDenied } from '../feature-denial';
import { featureDenial, featureMiddleware, resolvedWorkspace, workspaceGate } from '../middleware.server';
import { languageFromParams, localeHref, useAppLanguage } from '../root';
import { formatSavedBriefTime, savedBriefCopy } from '../saved-brief-copy';
import { briefEditorHref, policyBriefHref, savedBriefHref, savedBriefsHref } from '../workspace-paths';
import { workspaceReadError } from '../workspace.server';
import type { Route } from './+types/policy-saved-briefs';

export const middleware: Route.MiddlewareFunction[] = [featureMiddleware('workspace.brief')];

/** One cursor per group (they page different tables), both kept in the URL. */
export type BriefListCursors = { authored?: string; before?: string };

type AuthoredPage = { briefs: PolicyBriefSummary[]; nextCursor: string | null };
type SnapshotPage = { briefs: SavedPolicyBriefSummary[]; nextCursor: string | null };

/**
 * Every read the list loader performs, injected. The route passes the access
 * helper and both repositories; tests pass fakes, so the streaming contract is
 * proven without D1.
 */
export type BriefListReads = {
  access: (actor: BriefActor) => Promise<BriefAccess>;
  authored: (actor: BriefActor, cursor?: string) => Promise<AuthoredPage>;
  snapshots: (actor: BriefActor, cursor?: string) => Promise<SnapshotPage>;
};

export type BriefListData = {
  access: BriefAccess;
  deferred: { authored: Promise<AuthoredPage>; snapshots: Promise<SnapshotPage> };
};

/**
 * Assembles the list loader's data per the Suspense standard
 * (https://reactrouter.com/how-to/suspense): only access - which decides the
 * file and the write capability - is awaited. Both list pages then stream
 * inside their own <Await> boundary, one per D2 group, each read with its own
 * cursor. A list read that rejects belongs to its <Await errorElement>; the
 * Node unhandledRejection handler in entry.server covers an early rejection.
 */
export async function loadBriefLists(actor: BriefActor, cursors: BriefListCursors, reads: BriefListReads): Promise<BriefListData> {
  const access = await reads.access(actor);
  const authored = reads.authored(actor, cursors.authored);
  const snapshots = reads.snapshots(actor, cursors.before);
  return { access, deferred: { authored, snapshots } };
}

function pageHref(base: string, cursors: BriefListCursors) {
  const search = new URLSearchParams();
  if (cursors.authored) search.set('authored', cursors.authored);
  if (cursors.before) search.set('before', cursors.before);
  const query = search.toString();
  return query ? `${base}${base.includes('?') ? '&' : '?'}${query}` : base;
}

export async function loader({ context, url, params }: Route.LoaderArgs) {
  const gate = workspaceGate(context);
  const denied = featureDenial(context, 'workspace.brief');
  if (denied) return data({ denied, workspaceId: gate.workspaceId }, { headers: gate.headers });
  const { database, headers } = gate;
  const resolved = resolvedWorkspace(gate);
  const actor = { ...params, userId: gate.userId };
  const before = url.searchParams.get('before') ?? undefined;
  const authored = url.searchParams.get('authored') ?? undefined;
  try {
    // The access helper decides the capability; the repositories decide which
    // rows a viewer may see (finals only). This route never filters by role.
    const briefAccess = createBriefAccess(database);
    const briefs = createPolicyBriefs(database);
    const savedBriefs = createSavedPolicyBriefs(database);
    const { access, deferred } = await loadBriefLists(actor, { authored, before }, {
      access: briefActor => briefAccess.access(briefActor, resolved),
      // brief-list.test.ts pins these two call shapes; threading the resolved
      // workspace here would change an existing expectation, so it stays out.
      authored: (briefActor, cursor) => briefs.list(briefActor, cursor),
      snapshots: (fileActor, cursor) => savedBriefs.list(fileActor, cursor),
    });
    const { workspace, file, canWrite } = access;
    return data({ workspaceId: workspace.id, file, canWrite, before, authored, denied: null, deferred }, { headers });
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

function ListReadError({ message, retry }: { message: string; retry: string }) {
  const revalidator = useRevalidator();
  const busy = revalidator.state !== 'idle';
  return <div className="workspace-notice" role="alert">
    <p>{message}</p>
    <Button type="button" size="touch" variant="outline" pending={busy}
      onPress={() => revalidator.revalidate()}>{retry}</Button>
  </div>;
}

export default function PolicySavedBriefs({ loaderData }: Route.ComponentProps) {
  const language = useAppLanguage();
  const t = savedBriefCopy[language];
  if (loaderData.denied) return <FeatureDenied decision={loaderData.denied} title={t.title} language={language} level="h2" />;
  const { workspaceId, file, canWrite, authored, before, deferred } = loaderData;
  const listHref = localeHref(savedBriefsHref(workspaceId, file.id), language);
  return <>
    <h2 id="saved-briefs-title" className="policy-file-page-title">{t.title}</h2>
    {canWrite && <div className="policy-file-header-actions">
      <Link to={localeHref(policyBriefHref(workspaceId, file.id), language)} data-slot="button"
        className={buttonVariants({ size: 'touch' })}>{t.newBrief}</Link>
    </div>}
    <section className="workspace-section" aria-labelledby="authored-briefs-title">
      <h3 id="authored-briefs-title">{t.authored}</h3>
      <Suspense fallback={<p className="muted" aria-live="polite">{t.authoredLoading}</p>}>
        <Await resolve={deferred.authored} errorElement={<ListReadError message={t.authoredUnavailable} retry={t.retry} />}>
          {page => <>
            {page.briefs.length ? <ul className="workspace-list policy-saved-brief-list" aria-labelledby="authored-briefs-title">
              {page.briefs.map(brief => <li key={brief.id}>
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
            {(authored || page.nextCursor) && <div className="policy-file-actions">
              {authored && <Link className={touchLink} to={pageHref(listHref, { before })}>{t.first}</Link>}
              {page.nextCursor && <Link className={touchLink} to={pageHref(listHref, { authored: page.nextCursor, before })}>{t.next}</Link>}
            </div>}
          </>}
        </Await>
      </Suspense>
    </section>
    <section className="workspace-section" aria-labelledby="saved-snapshots-title">
      <h3 id="saved-snapshots-title">{t.snapshots}</h3>
      <Suspense fallback={<p className="muted" aria-live="polite">{t.snapshotsLoading}</p>}>
        <Await resolve={deferred.snapshots} errorElement={<ListReadError message={t.snapshotsUnavailable} retry={t.retry} />}>
          {page => <>
            {page.briefs.length ? <ul className="workspace-list policy-saved-brief-list" aria-labelledby="saved-snapshots-title">
              {page.briefs.map(brief => <li key={brief.id}>
                <Link to={localeHref(savedBriefHref(workspaceId, file.id, brief.id), language)}>{brief.firstLine || brief.title}</Link>
                <p className="muted">{t.counts(brief.sourceCount, brief.noteCount)} ·{' '}
                  <time dateTime={new Date(brief.savedAt).toISOString()}>{formatSavedBriefTime(brief.savedAt, language)}</time>
                  {' '}· {t.authorship(brief.author)} · {t[brief.language]}</p>
              </li>)}
            </ul> : <p className="muted">{t.empty}</p>}
            {(before || page.nextCursor) && <div className="policy-file-actions">
              {before && <Link className={touchLink} to={pageHref(listHref, { authored })}>{t.first}</Link>}
              {page.nextCursor && <Link className={touchLink} to={pageHref(listHref, { authored, before: page.nextCursor })}>{t.next}</Link>}
            </div>}
          </>}
        </Await>
      </Suspense>
    </section>
  </>;
}
