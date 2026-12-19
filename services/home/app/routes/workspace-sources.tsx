import { useContext } from 'react';
import { getIntParam, getStringParam } from '@chester-hill-solutions/search-params';
import { data, Form, isRouteErrorResponse, Link, useLocation, UNSAFE_DataRouterNavigationContext } from 'react-router';
import { ExternalLink } from 'lucide-react';
import { readWorkspaceSources, workspaceLibraryMaxPage, workspaceLibraryPageSize } from '../../../../src/web/workspace-library.server';
import { Button } from '../../components/ui/button';
import { Input } from '../../components/ui/input';
import { NativeSelect } from '../../components/ui/native-select';
import { WorkspaceEmpty } from '../../components/ui/workspace-empty';
import { appEnv } from '../env.server';
import { languageFromParams, localeHref, useAppLanguage } from '../root';
import { formatSavedBriefTime } from '../saved-brief-copy';
import { policyFileHref, workspaceFilesHref, workspaceSourcesHref } from '../workspace-paths';
import { WorkspaceLibraryPagination } from '../workspace-library';
import { readWorkspaceSourceRecordsPanel, submitWorkspaceSourceRecords } from '../workspace-source-records.server';
import { WorkspaceSourceRecordsLookup, workspaceSourceRecordsCopy } from './workspace-source-records';
import { workspaceReadError } from '../workspace.server';
import { resolvedWorkspace, workspaceGate } from '../middleware.server';
import type { Route } from './+types/workspace-sources';

const maxQueryLength = 160;
export const copy = {
  en: {
    title: 'Sources', description: 'Search saved sources or look up a federal provision to save evidence.',
    loading: 'Loading saved sources…', unavailableTitle: 'Sources unavailable',
    loadError: 'Sources could not load. Your saved sources and policy files are unchanged. Try again.',
    deniedTitle: 'Workspace unavailable', denied: 'This workspace or page is not available to your account.',
    backToWorkspaces: 'Your workspaces', retry: 'Retry',
    lookup: 'Look up a provision', library: 'Saved sources',
    query: 'Citation, title or policy file', type: 'Source type', all: 'All types', search: 'Search', reset: 'Clear filters',
    provision: 'Federal provision', gazette: 'Canada Gazette', official: 'Official record',
    en: 'English source', fr: 'French source', saved: 'Saved', noResults: 'No saved sources match these filters.',
    empty: 'Open a policy file to find and save source evidence.', readEmpty: 'Your team hasn’t saved any sources yet.',
    emptyPage: 'There are no more saved sources on this page.', files: 'Browse policy files',
    sourceType: 'Source type', sourceLanguage: 'Source language', savedOn: 'Saved',
    range: (start: number, end: number) => `Showing ${start}–${end}`,
  },
  fr: {
    title: 'Sources', description: 'Recherchez dans les sources enregistrées ou recherchez une disposition fédérale à enregistrer comme preuve.',
    loading: 'Chargement des sources enregistrées…', unavailableTitle: 'Sources indisponibles',
    loadError: 'Les sources n’ont pas pu être chargées. Vos sources enregistrées et vos dossiers sont inchangés. Réessayez.',
    deniedTitle: 'Espace de travail inaccessible', denied: 'Cet espace de travail ou cette page n’est pas accessible avec votre compte.',
    backToWorkspaces: 'Vos espaces de travail', retry: 'Réessayer',
    lookup: 'Rechercher une disposition', library: 'Sources enregistrées',
    query: 'Référence, titre ou dossier', type: 'Type de source', all: 'Tous les types', search: 'Rechercher', reset: 'Effacer les filtres',
    provision: 'Disposition fédérale', gazette: 'Gazette du Canada', official: 'Document officiel',
    en: 'Source en anglais', fr: 'Source en français', saved: 'Enregistré', noResults: 'Aucune source enregistrée ne correspond à ces filtres.',
    empty: 'Ouvrez un dossier pour trouver et enregistrer des sources.', readEmpty: 'Votre équipe n’a enregistré aucune source pour le moment.',
    emptyPage: 'Cette page ne contient plus de sources enregistrées.', files: 'Parcourir les dossiers',
    sourceType: 'Type de source', sourceLanguage: 'Langue de la source', savedOn: 'Enregistré',
    range: (start: number, end: number) => `Résultats ${start} à ${end}`,
  },
};

export async function loader({ context, url }: Route.LoaderArgs) {
  const env = context.get(appEnv);
  const gate = workspaceGate(context);
  const { userId, workspaceId, database, headers } = gate;
  const resolved = resolvedWorkspace(gate);
  const query = getStringParam(url.searchParams, 'q').slice(0, maxQueryLength);
  const type = getStringParam(url.searchParams, 'type');
  const kind = type === 'gazette' || type === 'provision' ? type : null;
  const page = getIntParam(url.searchParams, 'page', { min: 1, max: workspaceLibraryMaxPage }) ?? 1;
  const filters = { query, kind, page } satisfies Parameters<typeof readWorkspaceSources>[2];
  try {
    const [library, panel] = await Promise.all([
      readWorkspaceSources(database, { userId, workspaceId }, filters, resolved),
      readWorkspaceSourceRecordsPanel({ env, database, userId, workspaceId, url, resolved }),
    ]);
    return data({ ...library, ...panel, ...filters, start: (page - 1) * workspaceLibraryPageSize + 1 }, { headers });
  } catch (error) {
    return workspaceReadError(error, headers);
  }
}

export function action(args: Route.ActionArgs) { return submitWorkspaceSourceRecords(args); }

export function headers({ loaderHeaders, actionHeaders }: Route.HeadersArgs) {
  // Lookup and save responses carry private/no-store headers; keep them over the library loader's.
  return actionHeaders.has('Cache-Control') ? actionHeaders : loaderHeaders;
}

export function meta({ location }: Route.MetaArgs) {
  return [{ title: `${copy[languageFromParams(new URLSearchParams(location.search))].title} · CivicSignal` }];
}

function SourcesSearch({ path, language, query, kind }: {
  path: string; language: keyof typeof copy; query: string; kind: 'gazette' | 'provision' | null;
}) {
  const t = copy[language];
  return <search>
    <Form className="workspace-source-form" method="get" action={path}>
      {language === 'fr' && <input type="hidden" name="lang" value="fr" />}
      <div>
        <label htmlFor="saved-source-query">{t.query}</label>
        <Input key={query} id="saved-source-query" type="search" name="q" defaultValue={query} maxLength={maxQueryLength}
          size="touch" enterKeyHint="search" autoCorrect="off" autoCapitalize="none" spellCheck={false} />
      </div>
      <div>
        <label htmlFor="saved-source-type">{t.type}</label>
        <NativeSelect key={kind} id="saved-source-type" name="type" defaultValue={kind ?? ''} size="touch">
          <option value="">{t.all}</option><option value="provision">{t.provision}</option><option value="gazette">{t.gazette}</option>
        </NativeSelect>
      </div>
      <Button type="submit" size="touch">{t.search}</Button>
      {(query || kind) && <Link to={localeHref(path, language)}>{t.reset}</Link>}
    </Form>
  </search>;
}

function SourceList({ items, language, workspaceId }: {
  items: Route.ComponentProps['loaderData']['items']; language: keyof typeof copy; workspaceId: string;
}) {
  const t = copy[language];
  return <ul className="workspace-editorial-list">{items.map(source => {
    const fileHref = `${localeHref(policyFileHref(workspaceId, source.fileId), language)}${source.kind === 'provision' ? '#policy-evidence-title' : ''}`;
    const kindLabel = source.part ? `${t.gazette} ${source.part}` : t[source.kind];
    return <li className="workspace-editorial-row workspace-source-row" key={JSON.stringify([source.kind, source.fileId, source.id, source.language])}>
      <div className="workspace-source-row-body">
        <h3 className="workspace-editorial-title" lang={source.language}>{source.label}</h3>
        <p className="workspace-source-attribution">
          <span><span className="sr-only">{t.sourceType}: </span>{kindLabel}</span>
          <span aria-hidden="true">·</span>
          <span><span className="sr-only">{t.sourceLanguage}: </span>{t[source.language]}</span>
          <span aria-hidden="true">·</span>
          <span>{t.savedOn} <time dateTime={new Date(source.savedAt).toISOString()}>{formatSavedBriefTime(source.savedAt, language)}</time></span>
        </p>
      </div>
      <div className="workspace-editorial-actions workspace-source-actions">
        <Link to={fileHref}>{source.fileTitle}</Link>
        <a className="workspace-source-official" href={source.sourceUrl} target="_blank" rel="noopener noreferrer"
          aria-label={`${t.official} · ${source.label}`}>
          {t.official}<ExternalLink size={14} aria-hidden="true" />
        </a>
      </div>
    </li>;
  })}</ul>;
}

export default function WorkspaceSources({ loaderData }: Route.ComponentProps) {
  const { items, query, kind, page, start, hasNext, workspaceId, canWritePolicy, lookupAvailable, files, selectedFileId } = loaderData;
  const language = useAppLanguage();
  const t = copy[language];
  const gate = workspaceSourceRecordsCopy[language];
  const path = workspaceSourcesHref(workspaceId);
  const navigation = useContext(UNSAFE_DataRouterNavigationContext)?.navigation;
  const loading = navigation?.state === 'loading' || navigation?.state === 'submitting';
  const unfiltered = !query && !kind;
  const emptyMessage = page > 1 ? t.emptyPage : unfiltered ? (canWritePolicy ? t.empty : t.readEmpty) : t.noResults;
  return <section className="workspace-surface workspace-sources-surface" aria-labelledby="workspace-sources-title" aria-busy={loading || undefined}>
    <header className="workspace-surface-header">
      <div>
        <h1 id="workspace-sources-title">{t.title}</h1>
        <p className="workspace-surface-description">{t.description}</p>
      </div>
    </header>
    {loading && <p className="workspace-source-loading" role="status">{t.loading}</p>}
    <section className="workspace-source-lookup" aria-labelledby="workspace-lookup-title">
      {canWritePolicy && lookupAvailable
        ? <details className="workspace-source-lookup-disclosure">
            <summary id="workspace-lookup-title">{t.lookup}</summary>
            <WorkspaceSourceRecordsLookup key={workspaceId} workspaceId={workspaceId} files={files} selectedFileId={selectedFileId} language={language} />
          </details>
        : <div className="workspace-record-gate">
            <h2 id="workspace-lookup-title">{t.lookup}</h2>
            <p>{canWritePolicy ? gate.gated : gate.forbidden}</p>
            <a href="#workspace-library">{gate.browseSaved}</a>
          </div>}
    </section>
    <section id="workspace-library" className="workspace-surface-section workspace-source-library" aria-labelledby="workspace-library-title">
      <h2 id="workspace-library-title">{t.library}</h2>
      <SourcesSearch path={path} language={language} query={query} kind={kind} />
      {items.length
        ? <p className="workspace-editorial-meta" role="status">{t.range(start, start + items.length - 1)}</p>
        : <div role="status"><WorkspaceEmpty title={emptyMessage} /></div>}
      {!items.length && page === 1 && <Link to={localeHref(workspaceFilesHref(workspaceId), language)}>{t.files}</Link>}
      {items.length > 0 && <SourceList items={items} language={language} workspaceId={workspaceId} />}
      <WorkspaceLibraryPagination path={path} language={language} page={page} hasNext={hasNext} filters={{ q: query || null, type: kind }} />
    </section>
  </section>;
}

export function ErrorBoundary({ error }: { error: unknown }) {
  const language = useAppLanguage();
  const location = useLocation();
  const t = copy[language];
  const denied = isRouteErrorResponse(error) && [403, 404].includes(error.status);
  if (denied) {
    return <section className="workspace-surface workspace-surface-error" role="alert" aria-labelledby="workspace-sources-error-title">
      <h1 id="workspace-sources-error-title">{t.deniedTitle}</h1>
      <p>{t.denied}</p>
      <Link to={localeHref('/workspaces', language)}>{t.backToWorkspaces}</Link>
    </section>;
  }
  return <section className="workspace-surface workspace-surface-error" role="alert" aria-labelledby="workspace-sources-error-title">
    <h1 id="workspace-sources-error-title">{t.unavailableTitle}</h1>
    <p>{t.loadError}</p>
    <a href={location.pathname + location.search}>{t.retry}</a>
  </section>;
}
