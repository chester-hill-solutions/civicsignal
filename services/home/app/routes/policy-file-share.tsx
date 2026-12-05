import { useEffect, useRef, useState } from 'react';
import { data, Link, useSearchParams } from 'react-router';
import { createPolicyGazette } from '../../../../src/web/policy-gazette.server';
import { createPolicySetups } from '../../../../src/web/policy-setup.server';
import { createPolicyFileShares } from '../../../../src/web/policy-file-share.server';
import { readPolicyFileFeed } from '../../../../src/web/policy-file-feed.server';
import { relevanceFor, type FeedRecord } from '../../../../src/web/policy-file-feed';
import type { ReaderRecord } from '../../../../src/web/policy-reader';
import { normalizeForSearch } from '../../../../src/text';
import { appEnv } from '../env.server';
import { PolicyFileEvidence } from '../policy-file-evidence';
import { PolicyReaderSheet } from '../policy-reader-sheet';
import { buildReader } from '../policy-file-feed';
import { CivicSignalShell, languageFromParams, localeHref, useAppLanguage } from '../root';
import { policyFileHref } from '../workspace-copy';
import { workspaceApiRequest } from '../workspace-api.server';
import { workspaceRequest } from '../workspace.server';
import type { Route } from './+types/policy-file-share';

const stateCopy = {
  en: { expiredTitle: 'This share link has expired', revokedTitle: 'This share link was revoked',
    invalidTitle: 'This link is not valid', notEntitledTitle: 'Your account isn’t entitled to this file',
    unavailableTitle: 'This preview is temporarily unavailable', unavailableBody: 'Try again in a moment.', tryAgain: 'Try again',
    revokedBody: 'The sender revoked this link. Ask them for a new one if you still need access.',
    invalidBody: 'Check that the whole link was copied, or ask the sender for a new one.',
    notEntitledBody: 'This share does not give access by itself. Sign in with an account that can read this file, or ask to be added to its workspace.',
    goWorkspaces: 'Go to your workspaces', otherAccount: 'Sign in with another account' },
  fr: { expiredTitle: 'Ce lien de partage a expiré', revokedTitle: 'Ce lien de partage a été révoqué',
    invalidTitle: 'Ce lien n’est pas valide', notEntitledTitle: 'Votre compte n’a pas accès à ce dossier',
    unavailableTitle: 'Cet aperçu est temporairement indisponible', unavailableBody: 'Réessayez dans un moment.', tryAgain: 'Réessayer',
    revokedBody: 'L’expéditeur a révoqué ce lien. Demandez-lui un nouveau lien au besoin.',
    invalidBody: 'Vérifiez que le lien complet a été copié, ou demandez un nouveau lien à l’expéditeur.',
    notEntitledBody: 'Ce partage ne donne pas accès à lui seul. Connectez-vous avec un compte pouvant lire ce dossier, ou demandez à être ajouté à son espace de travail.',
    goWorkspaces: 'Aller à vos espaces de travail', otherAccount: 'Se connecter avec un autre compte' },
};

const copy = {
  en: {
    title: 'Shared preview', membersOnly: 'Members only · read-only',
    expires: (date: string) => `This preview expires on ${date}.`,
    unavailable: 'This share is unavailable. It may have expired or been revoked, or this account is not entitled to this file.',
    notes: 'Shared notes', emptyNotes: 'No notes yet.', former: 'Former user',
    evidence: 'Saved sources', feed: 'Feed', feedEmpty: 'No feed matches for this file yet.',
    previewNotice: 'You’re viewing a preview — nothing here can be edited.',
    likely: 'Likely related', passing: 'Mentioned in passing', dismissed: 'Dismissed',
    openFile: 'Open this file', openInFile: 'Open in file', openSource: 'Official source', external: 'external',
    savedMark: 'Saved', trackedMark: 'Tracked',
    gazetteRefs: 'Saved Gazette references',
  },
  fr: {
    title: 'Aperçu partagé', membersOnly: 'Membres seulement · lecture seule',
    expires: (date: string) => `Cet aperçu expire le ${date}.`,
    unavailable: 'Ce partage est indisponible. Il a peut-être expiré ou été révoqué, ou ce compte n’a pas accès à ce dossier.',
    notes: 'Notes partagées', emptyNotes: 'Aucune note pour le moment.', former: 'Ancien compte',
    evidence: 'Sources enregistrées', feed: 'Fil', feedEmpty: 'Aucun résultat du fil pour ce dossier pour le moment.',
    previewNotice: 'Vous consultez un aperçu — rien ici ne peut être modifié.',
    likely: 'Probablement liés', passing: 'Mentionnés en passant', dismissed: 'Écartés',
    openFile: 'Ouvrir ce dossier', openInFile: 'Ouvrir dans le dossier', openSource: 'Source officielle', external: 'externe',
    savedMark: 'Enregistré', trackedMark: 'Suivi',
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
  const { user, database } = await workspaceRequest(env, request, url);
  const language = languageFromParams(url.searchParams);
  const responseHeaders = { 'Cache-Control': 'private, no-store', 'X-Robots-Tag': 'noindex, nofollow' };
  try {
    const resolved = await createPolicyFileShares(database).resolve(params.token, user.id);
    if (resolved.state === 'expired') return data({ view: 'expired' as const, expiresAt: resolved.expiresAt }, { headers: responseHeaders });
    if (resolved.state !== 'ok') return data({ view: resolved.state }, { headers: responseHeaders });
    const actor = { workspaceId: resolved.workspaceId, fileId: resolved.fileId, userId: user.id };
    const [feed, gazette, setup] = await Promise.all([
      readPolicyFileFeed(database, actor, {
        committeeRequest: workspaceApiRequest(env, resolved.workspaceId) ?? undefined, language,
      }).catch(() => null),
      createPolicyGazette(database).references(actor).catch(() => []),
      createPolicySetups(database).readFileSetup(actor).catch(() => null),
    ]);
    const draft = setup?.draft;
    const termFor = (row: FeedRecord) => (row.meta.language === 'fr' ? draft?.termFr : draft?.termEn)
      || (language === 'fr' ? draft?.termFr : draft?.termEn) || '';
    const dismissedKeys = new Set((feed?.dismissals ?? []).map(item =>
      item.recordKey + '|' + normalizeForSearch(item.term)));
    const groupOf = (row: FeedRecord): 'likely' | 'passing' | 'dismissed' => {
      if (dismissedKeys.has(row.recordKey + '|' + normalizeForSearch(termFor(row)))) return 'dismissed';
      return relevanceFor(row, termFor(row));
    };
    const { record } = resolved;
    return data({
      view: 'ok' as const,
      file: record.file, notes: record.notes, evidence: record.evidence,
      expiresAt: resolved.share.expiresAt, workspaceId: resolved.workspaceId, fileId: resolved.fileId,
      checkedAt: feed?.checkedAt ?? null,
      groups: {
        likely: (feed?.rows ?? []).filter(row => groupOf(row) === 'likely'),
        passing: (feed?.rows ?? []).filter(row => groupOf(row) === 'passing'),
        dismissed: (feed?.rows ?? []).filter(row => groupOf(row) === 'dismissed'),
      },
      coverage: feed?.coverage ?? [],
      gazetteRefs: gazette.map(ref => ({
        sourceId: ref.sourceId, citation: ref.citation, sourceUrl: ref.sourceUrl,
        part: ref.gazette.part, publicationDate: ref.gazette.publicationDate,
      })),
    }, { headers: responseHeaders });
  } catch (error) {
    if (error instanceof Response) throw error;
    return data({ view: 'unavailable' as const }, { headers: responseHeaders });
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

function ShareStatePanel({ loaderData, language }: {
  loaderData: Extract<Route.ComponentProps['loaderData'], { view: 'expired' | 'revoked' | 'invalid' | 'not-entitled' | 'unavailable' }>;
  language: 'en' | 'fr';
}) {
  const t = copy[language];
  const s = stateCopy[language];
  const heading = loaderData.view === 'expired' ? s.expiredTitle
    : loaderData.view === 'revoked' ? s.revokedTitle
    : loaderData.view === 'invalid' ? s.invalidTitle
    : loaderData.view === 'not-entitled' ? s.notEntitledTitle : s.unavailableTitle;
  const body = loaderData.view === 'expired'
    ? 'This preview expired on ' + formatDate(loaderData.expiresAt, language) + '. Ask the sender for a new link.'
    : loaderData.view === 'revoked' ? s.revokedBody
    : loaderData.view === 'invalid' ? s.invalidBody
    : loaderData.view === 'not-entitled' ? s.notEntitledBody : s.unavailableBody;
  return <section className="workspace-page" aria-labelledby="shared-preview-state">
    <p className="muted">{t.membersOnly}</p>
    <h1 id="shared-preview-state">{heading}</h1>
    <p>{loaderData.view === 'expired' && language === 'fr'
      ? 'Cet aperçu a expiré le ' + formatDate(loaderData.expiresAt, language) + '. Demandez un nouveau lien à l’expéditeur.'
      : body}</p>
    {loaderData.view === 'not-entitled' && <p>
      <Link to={localeHref('/workspaces', language)}>{s.goWorkspaces}</Link>{' · '}
      <a href={localeHref('/sign-in', language)}>{s.otherAccount}</a>
    </p>}
    {loaderData.view === 'unavailable' && <p><a href="">{s.tryAgain}</a></p>}
  </section>;
}

export default function PolicyFileShare({ loaderData }: Route.ComponentProps) {
  const language = useAppLanguage();
  const t = copy[language];
  const [params] = useSearchParams();
  const [readerRecord, setReaderRecord] = useState<ReaderRecord | null>(null);
  const [returnFocus, setReturnFocus] = useState<HTMLElement | null>(null);
  const containerRef = useRef<HTMLElement>(null);
  const readerKey = params.get('reader');
  useEffect(() => {
    if (!readerKey || loaderData.view !== 'ok') return;
    const rows = [...loaderData.groups.likely, ...loaderData.groups.passing, ...loaderData.groups.dismissed];
    const row = rows.find(item => item.recordKey === readerKey);
    if (!row) return;
    const button = containerRef.current?.querySelector<HTMLElement>('[data-record-key="' + CSS.escape(readerKey) + '"]');
    if (button) { setReturnFocus(button); button.scrollIntoView({ block: 'center' }); }
    setReaderRecord(buildReader(row, language, loaderData.coverage, loaderData.checkedAt));
    // Deep-link open runs once on arrival; later rows use their own buttons.
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [readerKey]);
  if (loaderData.view !== 'ok') return <ShareStatePanel loaderData={loaderData} language={language} />;
  const allRows = [...loaderData.groups.likely, ...loaderData.groups.passing, ...loaderData.groups.dismissed];
  const date = new Intl.DateTimeFormat(language === 'fr' ? 'fr-CA' : 'en-CA', {
    dateStyle: 'medium', timeStyle: 'short', timeZone: 'America/Toronto',
  });
  const openRow = (row: FeedRecord, element: HTMLElement) => {
    setReturnFocus(element);
    setReaderRecord(buildReader(row, language, loaderData.coverage, loaderData.checkedAt));
  };
  const inFileHref = (recordKey: string) => policyFileHref(loaderData.workspaceId, loaderData.fileId)
    + '?reader=' + encodeURIComponent(recordKey) + (language === 'fr' ? '&lang=fr' : '');
  const renderRows = (rows: FeedRecord[]) => <ul className="workspace-list">
    {rows.map(row => <li key={row.recordKey}>
      <button type="button" className="feed-row-open" data-record-key={row.recordKey}
        onClick={event => openRow(row, event.currentTarget)}>
        <span className="feed-row-title">{row.title}</span>
        <span className="feed-row-meta"><span>{[row.meta.subtype ?? row.meta.type,
          row.meta.date, row.saved ? t.savedMark : '', row.tracked ? t.trackedMark : '']
          .filter(Boolean).join(' · ')}</span></span>
      </button>
      <p>
        {row.meta.officialUrl && <><a href={row.meta.officialUrl} target="_blank" rel="noopener noreferrer">
          {t.openSource} ({t.external})</a>{' · '}</>}
        <Link to={inFileHref(row.recordKey)}>{t.openInFile}</Link>
      </p>
    </li>)}
  </ul>;
  const gazetteNote = loaderData.coverage.find(item => item.source === 'gazette')?.note;
  return <section ref={containerRef} className="workspace-page policy-file" aria-labelledby="shared-preview-title">
    <header className="workspace-file-heading">
      <p className="muted">{t.membersOnly} · {t.expires(formatDate(loaderData.expiresAt, language))}</p>
      <p>{t.previewNotice}</p>
      <h1 id="shared-preview-title">{loaderData.file.title}</h1>
      <p><Link to={localeHref(policyFileHref(loaderData.workspaceId, loaderData.fileId), language)}>{t.openFile}</Link></p>
    </header>
    <section className="workspace-section" aria-labelledby="shared-feed-title">
      <h2 id="shared-feed-title">{t.feed}</h2>
      {gazetteNote && <p className="muted">{gazetteNote}</p>}
      {allRows.length ? <>
        {loaderData.groups.likely.length > 0 && <div>
          <h3>{t.likely} · {loaderData.groups.likely.length}</h3>{renderRows(loaderData.groups.likely)}</div>}
        {loaderData.groups.passing.length > 0 && <div>
          <h3>{t.passing} · {loaderData.groups.passing.length}</h3>{renderRows(loaderData.groups.passing)}</div>}
        {loaderData.groups.dismissed.length > 0 && <details><summary>{t.dismissed} · {loaderData.groups.dismissed.length}</summary>
          {renderRows(loaderData.groups.dismissed)}</details>}
      </> : <p className="muted">{t.feedEmpty}</p>}
    </section>
    <PolicyFileEvidence language={language} evidence={loaderData.evidence} canFind={false}
      destination={policyFileHref(loaderData.workspaceId, loaderData.fileId)} />
    <section className="workspace-section" aria-labelledby="shared-notes-title">
      <h2 id="shared-notes-title">{t.notes}</h2>
      {loaderData.notes.length ? <ol className="workspace-list policy-notes">
        {loaderData.notes.map(note => <li key={note.id}>
          <p><strong>{note.author ?? t.former}</strong> <time dateTime={new Date(note.createdAt).toISOString()}>{date.format(note.createdAt)}</time></p>
          <p className="policy-note-body">{note.body}</p>
          {note.sourceUrl && note.citation && <p><a href={note.sourceUrl} target="_blank" rel="noopener noreferrer">{note.citation} ({t.external})</a></p>}
        </li>)}
      </ol> : <p className="muted">{t.emptyNotes}</p>}
    </section>
    {loaderData.gazetteRefs.length > 0 && <section className="workspace-section" aria-labelledby="shared-gazette-title">
      <h2 id="shared-gazette-title">{t.gazetteRefs}</h2>
      <ul className="workspace-list">
        {loaderData.gazetteRefs.map(ref => <li key={ref.sourceId}>
          <p><strong>{ref.citation}</strong></p>
          <p className="muted">Part {ref.part} · {ref.publicationDate}</p>
          <p><a href={ref.sourceUrl} target="_blank" rel="noopener noreferrer">{t.openSource} ({t.external})</a></p>
        </li>)}
      </ul>
    </section>}
    <PolicyReaderSheet open={Boolean(readerRecord)} record={readerRecord}
      onClose={() => setReaderRecord(null)} returnFocus={returnFocus} />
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
