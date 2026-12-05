import { data, Link } from 'react-router';
import { createPolicyGazette } from '../../../../src/web/policy-gazette.server';
import { PolicyFileError } from '../../../../src/web/policy-files.server';
import { createPolicyFileShares } from '../../../../src/web/policy-file-share.server';
import { readPolicyFileFeed } from '../../../../src/web/policy-file-feed.server';
import { appEnv } from '../env.server';
import { PolicyFileEvidence } from '../policy-file-evidence';
import { CivicSignalShell, languageFromParams, localeHref, useAppLanguage } from '../root';
import { policyFileHref } from '../workspace-copy';
import { workspaceApiRequest } from '../workspace-api.server';
import { workspaceReadError, workspaceRequest } from '../workspace.server';
import type { Route } from './+types/policy-file-share';

const copy = {
  en: {
    title: 'Shared preview', membersOnly: 'Members only · read-only',
    expires: (date: string) => `This preview expires on ${date}.`,
    unavailable: 'This share is unavailable. It may have expired or been revoked, or this account is not entitled to this file.',
    notes: 'Shared notes', emptyNotes: 'No notes yet.', former: 'Former user',
    evidence: 'Saved sources', feed: 'Feed',
    openFile: 'Open this file', openSource: 'Official source',
    gazetteRefs: 'Saved Gazette references',
  },
  fr: {
    title: 'Aperçu partagé', membersOnly: 'Membres seulement · lecture seule',
    expires: (date: string) => `Cet aperçu expire le ${date}.`,
    unavailable: 'Ce partage est indisponible. Il a peut-être expiré ou été révoqué, ou ce compte n’a pas accès à ce dossier.',
    notes: 'Notes partagées', emptyNotes: 'Aucune note pour le moment.', former: 'Ancien compte',
    evidence: 'Sources enregistrées', feed: 'Fil',
    openFile: 'Ouvrir ce dossier', openSource: 'Source officielle',
    gazetteRefs: 'Références de la Gazette enregistrées',
  },
};

function formatDate(value: number, language: 'en' | 'fr') {
  return new Intl.DateTimeFormat(language === 'fr' ? 'fr-CA' : 'en-CA', {
    dateStyle: 'medium', timeStyle: 'short', timeZone: 'America/Toronto',
  }).format(value);
}

/**
 * B1 member-only preview: /workspaces/share/:token
 *
 * The token is only a pointer. This loader requires a signed-in, verified
 * user (unauthenticated visitors are sent to sign-in and returned here) and
 * then re-checks entitlement to this exact file inside resolve(). There is
 * no workspace or file list, no editing form and no cross-file search on
 * this route; entitled views are audited. Non-member links are B2.
 */
export async function loader({ context, request, url, params }: Route.LoaderArgs) {
  const env = context.get(appEnv);
  const { user, headers, database } = await workspaceRequest(env, request, url);
  const language = languageFromParams(url.searchParams);
  try {
    const resolved = await createPolicyFileShares(database).resolve(params.token, user.id);
    const actor = { workspaceId: resolved.workspaceId, fileId: resolved.fileId, userId: user.id };
    const [feed, gazette] = await Promise.all([
      readPolicyFileFeed(database, actor, {
        committeeRequest: workspaceApiRequest(env, resolved.workspaceId) ?? undefined, language,
      }).catch(() => null),
      createPolicyGazette(database).references(actor).catch(() => []),
    ]);
    const { record } = resolved;
    return data({
      file: record.file, notes: record.notes, evidence: record.evidence,
      expiresAt: resolved.share.expiresAt, workspaceId: resolved.workspaceId, fileId: resolved.fileId,
      feedRows: (feed?.rows ?? []).slice(0, 20).map(row => ({
        recordKey: row.recordKey, source: row.source, title: row.title,
        date: row.meta.date, officialUrl: row.meta.officialUrl, saved: row.saved,
      })),
      coverage: feed?.coverage ?? [],
      gazetteRefs: gazette.map(ref => ({
        sourceId: ref.sourceId, citation: ref.citation, sourceUrl: ref.sourceUrl,
        part: ref.gazette.part, publicationDate: ref.gazette.publicationDate,
      })),
    }, { headers: { ...Object.fromEntries(headers), 'X-Robots-Tag': 'noindex, nofollow' } });
  } catch (error) {
    if (error instanceof PolicyFileError) throw new Response(null, { status: error.status, headers });
    return workspaceReadError(error, headers);
  }
}

export function headers() {
  return { 'Cache-Control': 'private, no-store', 'X-Robots-Tag': 'noindex, nofollow' };
}

export function meta({ location }: Route.MetaArgs) {
  const language = languageFromParams(new URLSearchParams(location.search));
  return [
    { title: `${copy[language].title} · CivicSignal` },
    { name: 'robots', content: 'noindex, nofollow' },
  ];
}

export default function PolicyFileShare({ loaderData }: Route.ComponentProps) {
  const language = useAppLanguage();
  const t = copy[language];
  const time = language === 'fr' ? 'fr-CA' : 'en-CA';
  const date = new Intl.DateTimeFormat(time, { dateStyle: 'medium', timeStyle: 'short', timeZone: 'America/Toronto' });
  return <section className="workspace-page policy-file" aria-labelledby="shared-preview-title">
    <header className="workspace-file-heading">
      <p className="muted">{t.membersOnly} · {t.expires(formatDate(loaderData.expiresAt, language))}</p>
      <h1 id="shared-preview-title">{loaderData.file.title}</h1>
      <p><Link to={localeHref(policyFileHref(loaderData.workspaceId, loaderData.fileId), language)}>{t.openFile}</Link></p>
    </header>
    <section className="workspace-section" aria-labelledby="shared-feed-title">
      <h2 id="shared-feed-title">{t.feed}</h2>
      {loaderData.feedRows.length ? <ul className="workspace-list">
        {loaderData.feedRows.map(row => <li key={row.recordKey}>
          <p><strong>{row.title}</strong></p>
          <p className="muted">{row.source}{row.date ? ` · ${row.date}` : ''}{row.saved ? ' · ✓' : ''}</p>
          {row.officialUrl && <p><a href={row.officialUrl} target="_blank" rel="noopener noreferrer">{t.openSource}</a></p>}
        </li>)}
      </ul> : <p className="muted">{t.emptyNotes}</p>}
    </section>
    <PolicyFileEvidence language={language} evidence={loaderData.evidence} canFind={false}
      destination={policyFileHref(loaderData.workspaceId, loaderData.fileId)} />
    <section className="workspace-section" aria-labelledby="shared-notes-title">
      <h2 id="shared-notes-title">{t.notes}</h2>
      {loaderData.notes.length ? <ol className="workspace-list policy-notes">
        {loaderData.notes.map(note => <li key={note.id}>
          <p><strong>{note.author ?? t.former}</strong> <time dateTime={new Date(note.createdAt).toISOString()}>{date.format(note.createdAt)}</time></p>
          <p className="policy-note-body">{note.body}</p>
          {note.sourceUrl && note.citation && <p><a href={note.sourceUrl} target="_blank" rel="noopener noreferrer">{note.citation}</a></p>}
        </li>)}
      </ol> : <p className="muted">{t.emptyNotes}</p>}
    </section>
    {loaderData.gazetteRefs.length > 0 && <section className="workspace-section" aria-labelledby="shared-gazette-title">
      <h2 id="shared-gazette-title">{t.gazetteRefs}</h2>
      <ul className="workspace-list">
        {loaderData.gazetteRefs.map(ref => <li key={ref.sourceId}>
          <p><strong>{ref.citation}</strong></p>
          <p className="muted">Part {ref.part} · {ref.publicationDate}</p>
          <p><a href={ref.sourceUrl} target="_blank" rel="noopener noreferrer">{t.openSource}</a></p>
        </li>)}
      </ul>
    </section>}
  </section>;
}

export function ErrorBoundary() {
  const language = useAppLanguage();
  const t = copy[language];
  return <CivicSignalShell section="workspaces" signOut>
    <section className="workspace-page" aria-labelledby="shared-preview-error">
      <h1 id="shared-preview-error">{t.title}</h1>
      <p>{t.unavailable}</p>
    </section>
  </CivicSignalShell>;
}
