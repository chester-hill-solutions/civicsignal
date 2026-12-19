import { useContext, useId } from 'react';
import { ExternalLink, SlidersHorizontal } from 'lucide-react';
import { data, Form, isRouteErrorResponse, Link, useLocation, UNSAFE_DataRouterNavigationContext } from 'react-router';
import { RequestInputError } from '../../../../src/http';
import { createPolicyFiles } from '../../../../src/web/policy-files.server';
import { parseWorkspaceWatchlistFilters, workspaceWatchCheckStates, type WorkspaceWatch, type WorkspaceWatchlistFilters } from '../../../../src/web/workspace-watchlist';
import { readWorkspaceWatchlist } from '../../../../src/web/workspace-watchlist.server';
import { Button } from '../../components/ui/button';
import { NativeSelect } from '../../components/ui/native-select';
import { WorkspaceEmpty } from '../../components/ui/workspace-empty';
import { Table, TableBody, TableCell, TableHead, TableHeader, TableRow } from '../../components/ui/table';
import { appEnv } from '../env.server';
import { workspaceGazetteRequest } from '../workspace-gazette.server';
import { workspaceStatuteRequest } from '../workspace-statute.server';
import { languageFromParams, localeHref, useAppLanguage } from '../root';
import { policyFileHref, policyGazetteHref, policyWatchHref, workspaceFilesHref, workspaceWatchlistHref } from '../workspace-paths';
import { WatchStateBadge } from '../watch-presentation';
import { watchTime } from '../watch-state-copy';
import { summarizeWorkspaceWatch, workspaceWatchCopy } from '../workspace-watch-copy';
import { workspaceReadError } from '../workspace.server';
import { resolvedWorkspace, workspaceGate } from '../middleware.server';
import type { Route } from './+types/workspace-watchlist';

type Language = keyof typeof workspaceWatchCopy;

export async function loader({ context, url }: Route.LoaderArgs) {
  const env = context.get(appEnv);
  const gate = workspaceGate(context);
  const { userId, workspaceId, database, headers } = gate;
  const resolved = resolvedWorkspace(gate);
  const after = url.searchParams.get('after') ?? undefined;
  const filters = parseWorkspaceWatchlistFilters(url.searchParams);
  try {
    const actor = { userId, workspaceId };
    const gazetteAvailable = Boolean(await workspaceGazetteRequest(env, gate));
    const statuteAvailable = Boolean(await workspaceStatuteRequest(env, workspaceId));
    const result = await readWorkspaceWatchlist(database, actor, { after, filters }, resolved);
    // The state filter above matched the stored state. When a capability is
    // unavailable the displayed state is still downgraded, as before.
    const items = result.items.map(item => {
      const canCheck = item.kind === 'provision' ? statuteAvailable : gazetteAvailable;
      return !canCheck && item.state === 'watching' ? { ...item, state: 'saved-not-watching' as const } : item;
    });
    const files = (await createPolicyFiles(database).list(actor, resolved)).files;
    return data({ ...result, items, files, after, filters, gazetteAvailable, statuteAvailable }, { headers });
  } catch (error) {
    if (error instanceof RequestInputError) throw new Response(null, { status: error.status, headers });
    return workspaceReadError(error, headers);
  }
}

export function headers({ loaderHeaders }: Route.HeadersArgs) { return loaderHeaders; }
export function meta({ location }: Route.MetaArgs) {
  const language = languageFromParams(new URLSearchParams(location.search));
  return [{ title: `${workspaceWatchCopy[language].heading} · CivicSignal` }];
}

function watchlistHref(path: string, language: Language, filters: WorkspaceWatchlistFilters, after?: string) {
  const params = new URLSearchParams();
  if (language === 'fr') params.set('lang', 'fr');
  if (filters.kind) params.set('kind', filters.kind);
  if (filters.state) params.set('state', filters.state);
  if (filters.fileId) params.set('file', filters.fileId);
  if (after) params.set('after', after);
  const query = params.toString();
  return query ? `${path}?${query}` : path;
}

function WatchlistFilters({ path, language, filters, files }: {
  path: string; language: Language; filters: WorkspaceWatchlistFilters; files: { id: string; title: string }[];
}) {
  const t = workspaceWatchCopy[language];
  const activeCount = [filters.kind, filters.state, filters.fileId].filter(Boolean).length;
  const active = activeCount > 0;
  return <details className="workspace-watchlist-filters" open={active || undefined}>
    <summary>
      <SlidersHorizontal aria-hidden="true" size={16} />
      <span>{t.filters}</span>
      {activeCount > 0 && <span className="workspace-watchlist-filter-count">{activeCount}</span>}
    </summary>
    <search>
      <Form className="workspace-source-form workspace-watchlist-filter-form" method="get" action={path} aria-label={t.filterTitle}>
        {language === 'fr' && <input type="hidden" name="lang" value="fr" />}
        <div>
          <label htmlFor="watchlist-kind">{t.filterKind}</label>
          <NativeSelect key={filters.kind ?? ''} id="watchlist-kind" name="kind" defaultValue={filters.kind ?? ''} size="touch">
            <option value="">{t.allKinds}</option>
            <option value="provision">{t.provision}</option>
            <option value="gazette">{t.gazette}</option>
          </NativeSelect>
        </div>
        <div>
          <label htmlFor="watchlist-state">{t.filterState}</label>
          <NativeSelect key={filters.state ?? ''} id="watchlist-state" name="state" defaultValue={filters.state ?? ''} size="touch">
            <option value="">{t.allStates}</option>
            {workspaceWatchCheckStates.map(value => <option key={value} value={value}>{t.checkStates[value]}</option>)}
          </NativeSelect>
        </div>
        <div>
          <label htmlFor="watchlist-file">{t.filterFile}</label>
          <NativeSelect key={filters.fileId ?? ''} id="watchlist-file" name="file" defaultValue={filters.fileId ?? ''} size="touch">
            <option value="">{t.allFiles}</option>
            {files.map(file => <option key={file.id} value={file.id}>{file.title}</option>)}
          </NativeSelect>
        </div>
        <Button type="submit" size="touch">{t.apply}</Button>
        {active && <Link to={localeHref(path, language)}>{t.reset}</Link>}
      </Form>
    </search>
  </details>;
}

function WatchlistRow({ entry, language, workspaceId, canCheck }: {
  entry: WorkspaceWatch; language: Language; workspaceId: string; canCheck: boolean;
}) {
  const t = workspaceWatchCopy[language];
  const id = useId();
  const fileHref = policyFileHref(workspaceId, entry.file.id);
  const detailHref = entry.kind === 'provision' ? policyWatchHref(workspaceId, entry.file.id) : policyGazetteHref(workspaceId, entry.file.id);
  const checkedAt = 'checkedAt' in entry.result ? entry.result.checkedAt : null;
  const checked = checkedAt ? watchTime(checkedAt, language) : null;
  const followed = entry.followedAt === null ? null : watchTime(entry.followedAt, language);
  return <TableRow>
    <TableCell data-label={t.columns.term}>
      <div className="workspace-watchlist-term">
        <Link to={localeHref(detailHref, language)} id={`${id}-watch`} lang={entry.language}
          className="workspace-watchlist-ellipsis" title={entry.title}
          aria-labelledby={`${id}-watch ${id}-file`}>{entry.title}</Link>
        <span className="workspace-watchlist-meta">
          <span>{t[entry.kind]} · {t[entry.language]}</span>
          <span aria-hidden="true">·</span>
          {entry.sourceUrl
            ? <a href={entry.sourceUrl} target="_blank" rel="noopener noreferrer"
                aria-label={`${t.officialRecord} · ${entry.title}`}>{t.officialRecord}<ExternalLink size={12} aria-hidden="true" /></a>
            : <span>{t.noSource}</span>}
        </span>
      </div>
    </TableCell>
    <TableCell data-label={t.columns.file}>
      <Link id={`${id}-file`} to={localeHref(fileHref, language)} className="workspace-watchlist-ellipsis"
        title={entry.file.title}>{entry.file.title}</Link>
    </TableCell>
    <TableCell data-label={t.columns.state}><WatchStateBadge state={entry.state} language={language} /></TableCell>
    <TableCell data-label={t.columns.checked}>
      {checkedAt && checked
        ? <time dateTime={checkedAt}>{checked}</time>
        : <span className="workspace-watchlist-muted">{t.notChecked}</span>}
      {entry.followedAt !== null && followed && <span className="workspace-watchlist-meta">
        {t.followed} <time dateTime={new Date(entry.followedAt).toISOString()}>{followed}</time>
      </span>}
    </TableCell>
    <TableCell data-label={t.columns.result}>
      <span className="workspace-watchlist-result">
        {summarizeWorkspaceWatch(entry.result, t, { state: entry.state, canCheck })}
      </span>
    </TableCell>
  </TableRow>;
}

export default function WorkspaceWatchlist({ loaderData: { workspace, items, files, after, next,
  filters, gazetteAvailable, statuteAvailable } }: Route.ComponentProps) {
  const language = useAppLanguage();
  const t = workspaceWatchCopy[language];
  const path = workspaceWatchlistHref(workspace.id);
  const filtered = Boolean(filters.kind || filters.state || filters.fileId);
  const navigation = useContext(UNSAFE_DataRouterNavigationContext)?.navigation;
  const loading = navigation?.state === 'loading' || navigation?.state === 'submitting';
  return <section className="workspace-surface workspace-watchlist-surface" aria-labelledby="watchlist-title" aria-busy={loading || undefined}>
    <header className="workspace-surface-header"><div>
      <h1 id="watchlist-title">{t.heading}</h1>
      <p className="workspace-surface-description">{t.description}</p>
    </div></header>
    {loading && <p className="workspace-watchlist-loading" role="status">{t.loading}</p>}
    {!gazetteAvailable && <div className="workspace-notice" role="status"><p>{t.capabilityUnavailable}</p></div>}
    <WatchlistFilters path={path} language={language} filters={filters} files={files} />
    {items.length ? <div className="workspace-watchlist"><Table aria-label={t.items}>
      <TableHeader><TableRow>
        <TableHead scope="col">{t.columns.term}</TableHead>
        <TableHead scope="col">{t.columns.file}</TableHead>
        <TableHead scope="col">{t.columns.state}</TableHead>
        <TableHead scope="col">{t.columns.checked}</TableHead>
        <TableHead scope="col">{t.columns.result}</TableHead>
      </TableRow></TableHeader>
      <TableBody>
        {items.map(entry => <WatchlistRow key={JSON.stringify([entry.file.id, entry.kind, entry.id])}
          entry={entry} language={language} workspaceId={workspace.id}
          canCheck={entry.kind === 'provision' ? statuteAvailable : gazetteAvailable} />)}
      </TableBody>
    </Table></div> : <WorkspaceEmpty title={filtered ? t.emptyFiltered : after ? t.emptyPage : t.empty}
      action={filtered ? <Link to={localeHref(path, language)}>{t.reset}</Link>
        : <Link to={localeHref(workspaceFilesHref(workspace.id), language)}>{t.files}</Link>} />}
    {workspace.canWritePolicy && <details className="workspace-watchlist-add">
      <summary>{t.addTitle}</summary>
      <div className="workspace-watchlist-add-body">
        <p className="muted">{t.addDescription}</p>
        {files.length ? <ul className="workspace-editorial-list" role="list">
          {files.map(file => <li className="workspace-editorial-row" key={file.id}>
            <h3 className="workspace-editorial-title">
              <Link to={localeHref(policyFileHref(workspace.id, file.id), language)}>{file.title}</Link>
            </h3>
            <div className="workspace-editorial-actions">
              <Link to={localeHref(policyGazetteHref(workspace.id, file.id), language)}>{t.addGazette}</Link>
            </div>
          </li>)}
        </ul> : <WorkspaceEmpty title={t.addNoFiles}
          action={<Link to={localeHref(workspaceFilesHref(workspace.id), language)}>{t.createFile}</Link>} />}
      </div>
    </details>}
    {(after || next) && <nav className="workspace-surface-controls" aria-label={t.pages}>
      {after && <Link to={watchlistHref(path, language, filters)}>{t.first}</Link>}
      {next && <Link to={watchlistHref(path, language, filters, next)} rel="next">{t.next}</Link>}
    </nav>}
  </section>;
}

export function ErrorBoundary({ error }: { error: unknown }) {
  const language = useAppLanguage();
  const location = useLocation();
  const t = workspaceWatchCopy[language];
  const denied = isRouteErrorResponse(error) && [403, 404].includes(error.status);
  if (denied) {
    return <section className="workspace-surface workspace-surface-error" role="alert" aria-labelledby="watchlist-error-title">
      <h1 id="watchlist-error-title">{t.deniedTitle}</h1>
      <p>{t.denied}</p>
      <Link to={localeHref('/workspaces', language)}>{t.backToWorkspaces}</Link>
    </section>;
  }
  return <section className="workspace-surface workspace-surface-error" role="alert" aria-labelledby="watchlist-error-title">
    <h1 id="watchlist-error-title">{t.unavailableTitle}</h1>
    <p>{t.loadError}</p>
    <a href={location.pathname + location.search}>{t.retry}</a>
  </section>;
}
