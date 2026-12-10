import { getIntParam, getStringParam } from '@chester-hill-solutions/search-params';
import { data, Form, Link } from 'react-router';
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
import { workspaceReadError, workspaceRequest } from '../workspace.server';
import type { Route } from './+types/workspace-sources';

const maxQueryLength = 160;
const copy = {
  en: {
    title: 'Sources', description: 'Look up a federal provision, then find the sources saved to your policy files.',
    lookup: 'Look up a provision', library: 'Saved sources',
    query: 'Citation, title or policy file', type: 'Source type', all: 'All types', search: 'Search', reset: 'Clear filters',
    provision: 'Federal provision', gazette: 'Canada Gazette', official: 'Official record',
    en: 'English source', fr: 'French source', saved: 'Saved', noResults: 'No saved sources match these filters.',
    empty: 'Open a policy file to find and save source evidence.', readEmpty: 'Your team hasn’t saved any sources yet.',
    emptyPage: 'There are no more saved sources on this page.', files: 'Browse policy files',
    range: (start: number, end: number) => `Showing ${start}–${end}`,
  },
  fr: {
    title: 'Sources', description: 'Recherchez une disposition fédérale, puis retrouvez les sources enregistrées dans vos dossiers.',
    lookup: 'Rechercher une disposition', library: 'Sources enregistrées',
    query: 'Référence, titre ou dossier', type: 'Type de source', all: 'Tous les types', search: 'Rechercher', reset: 'Effacer les filtres',
    provision: 'Disposition fédérale', gazette: 'Gazette du Canada', official: 'Document officiel',
    en: 'Source en anglais', fr: 'Source en français', saved: 'Enregistré', noResults: 'Aucune source enregistrée ne correspond à ces filtres.',
    empty: 'Ouvrez un dossier pour trouver et enregistrer des sources.', readEmpty: 'Votre équipe n’a enregistré aucune source pour le moment.',
    emptyPage: 'Cette page ne contient plus de sources enregistrées.', files: 'Parcourir les dossiers',
    range: (start: number, end: number) => `Résultats ${start} à ${end}`,
  },
};

export async function loader({ context, request, url, params }: Route.LoaderArgs) {
  const env = context.get(appEnv);
  const { user, headers, database } = await workspaceRequest(env, request, url);
  const workspaceId = params.workspaceId;
  if (!workspaceId) throw new Response(null, { status: 404, headers });
  const query = getStringParam(url.searchParams, 'q').slice(0, maxQueryLength);
  const type = getStringParam(url.searchParams, 'type');
  const kind = type === 'gazette' || type === 'provision' ? type : null;
  const page = getIntParam(url.searchParams, 'page', { min: 1, max: workspaceLibraryMaxPage }) ?? 1;
  const filters = { query, kind, page } satisfies Parameters<typeof readWorkspaceSources>[2];
  try {
    const [library, panel] = await Promise.all([
      readWorkspaceSources(database, { userId: user.id, workspaceId }, filters),
      readWorkspaceSourceRecordsPanel({ env, database, userId: user.id, workspaceId, url }),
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
    return <li className="workspace-editorial-row" key={JSON.stringify([source.kind, source.fileId, source.id, source.language])}>
      <div>
        <h2 className="workspace-editorial-title" lang={source.language}>{source.label}</h2>
        <p className="workspace-editorial-meta">
          {source.part ? `${t.gazette} ${source.part}` : t[source.kind]} · {t[source.language]} · {t.saved}{' '}
          <time dateTime={new Date(source.savedAt).toISOString()}>{formatSavedBriefTime(source.savedAt, language)}</time>
        </p>
        <p className="workspace-editorial-meta"><Link to={fileHref}>{source.fileTitle}</Link></p>
      </div>
      <div className="workspace-editorial-actions">
        <a href={source.sourceUrl} target="_blank" rel="noopener noreferrer" aria-label={`${t.official} · ${source.label}`}>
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
  const unfiltered = !query && !kind;
  const emptyMessage = page > 1 ? t.emptyPage : unfiltered ? (canWritePolicy ? t.empty : t.readEmpty) : t.noResults;
  return <section className="workspace-surface" aria-labelledby="workspace-sources-title">
    <header className="workspace-surface-header">
      <div>
        <h1 id="workspace-sources-title">{t.title}</h1>
        <p className="workspace-surface-description">{t.description}</p>
      </div>
    </header>
    <section className="workspace-surface-section workspace-source-lookup" aria-labelledby="workspace-lookup-title">
      <h2 id="workspace-lookup-title">{t.lookup}</h2>
      {canWritePolicy && lookupAvailable
        ? <WorkspaceSourceRecordsLookup key={workspaceId} workspaceId={workspaceId} files={files} selectedFileId={selectedFileId} language={language} />
        : <div className="workspace-record-gate">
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
