import { useState } from 'react';
import { data, Link, useFetcher } from 'react-router';
import { RequestInputError } from '../../../../src/http';
import { PolicyFileError } from '../../../../src/web/policy-files.server';
import { createPolicyGazette } from '../../../../src/web/policy-gazette.server';
import { createPolicyFileStructuralLinks } from '../../../../src/web/policy-file-links.server';
import { createPolicyFileShares } from '../../../../src/web/policy-file-share.server';
import type { PolicyFileShare } from '../../../../src/web/policy-file-share';
import { structuralTargetFor, type PolicyFileStructuralLink } from '../../../../src/web/policy-file-links';
import { createPolicySetups } from '../../../../src/web/policy-setup.server';
import { Button, buttonVariants } from '../../components/ui/button';
import { Input } from '../../components/ui/input';
import { appEnv } from '../env.server';
import { FeatureDenied } from '../feature-denial';
import { featureDenial, featureMiddleware, featureState, workspaceGate } from '../middleware.server';
import { runPolicyFileSettingsIntent, type LinkResult, type LinkSearchResult, type ShareResult } from '../policy-file-intents.server';
import { PolicySetupSummary } from '../policy-setup-summary';
import { languageFromParams, localeHref, useAppLanguage } from '../root';
import { policyFileHref, policyFileSettingsHref, policySetupHref, workspaceHref } from '../workspace-copy';
import { workspaceGazetteRequest } from '../workspace-gazette.server';
import { readWorkspaceForm, readWorkspacePolicyFile, workspaceReadError, workspaceRequest } from '../workspace.server';
import type { Route } from './+types/policy-file-settings';

export const middleware: Route.MiddlewareFunction[] = [
  featureMiddleware('workspace.policy_files'),
  featureMiddleware('workspace.policy_view'),
];

const copy = {
  en: {
    metaTitle: 'File settings', title: 'File settings', breadcrumb: 'Breadcrumb',
    watchSetup: 'Watch setup', linkedRecords: 'Linked records',
    editWatchTerms: 'Edit watch terms', setWatchTerms: 'Set watch terms', noWatchSetup: 'No watch terms are set.',
    noStructuralLinks: 'No structural link is recorded for this file.', addStructuralLink: 'Link a record',
    linkPromptHint: 'Choose a committee study, report or government response to connect directly to this file. Links are never inferred from watch terms.',
    linksUnavailable: 'Linked records are unavailable right now.',
    searchRecords: 'Find a study, report or response', searchRecordsHint: 'Search the covered committee sources by title or term.',
    search: 'Search', searching: 'Searching…', attach: 'Link to file', detach: 'Unlink',
    attached: 'Record linked.', detached: 'Record unlinked.', linkInvalid: 'Enter at least two characters.',
    linkUnavailable: 'Search is unavailable right now.', linkNotFound: 'That record is no longer available.',
    linkNoCandidates: 'No linkable records found. Try a broader term.', linkNotConnected: 'Bills are not connected yet. Committee studies, reports and government responses can be linked.',
  },
  fr: {
    metaTitle: 'Réglages du dossier', title: 'Réglages du dossier', breadcrumb: 'Fil d’Ariane',
    watchSetup: 'Configuration de la veille', linkedRecords: 'Documents liés',
    editWatchTerms: 'Modifier les termes de veille', setWatchTerms: 'Définir les termes de veille', noWatchSetup: 'Aucun terme de veille n’est défini.',
    noStructuralLinks: 'Aucun lien structurel n’est consigné pour ce dossier.', addStructuralLink: 'Lier un document',
    linkPromptHint: 'Choisissez une étude de comité, un rapport ou une réponse du gouvernement à relier directement à ce dossier. Les liens ne sont jamais déduits des termes de veille.',
    linksUnavailable: 'Les documents liés sont indisponibles pour le moment.',
    searchRecords: 'Trouver une étude, un rapport ou une réponse', searchRecordsHint: 'Recherchez dans les sources de comité couvertes par titre ou par terme.',
    search: 'Rechercher', searching: 'Recherche…', attach: 'Lier au dossier', detach: 'Délier',
    attached: 'Document lié.', detached: 'Document délié.', linkInvalid: 'Saisissez au moins deux caractères.',
    linkUnavailable: 'La recherche est indisponible pour le moment.', linkNotFound: 'Ce document n’est plus disponible.',
    linkNoCandidates: 'Aucun document liable trouvé. Essayez un terme plus large.', linkNotConnected: 'Les projets de loi ne sont pas encore connectés. Les études, rapports et réponses de comité peuvent être liés.',
  },
};

type Language = keyof typeof copy;

export async function loader({ context, request, url, params }: Route.LoaderArgs) {
  const denied = featureDenial(context, 'workspace.policy_files');
  if (denied) return data({ denied, workspaceId: params.workspaceId }, { headers: workspaceGate(context).headers });
  const env = context.get(appEnv);
  const { record, headers, database, userId } = await readWorkspacePolicyFile(env, request, url, params);
  try {
    const actor = { ...params, userId };
    const [setup, gazette, linkResult, shares] = await Promise.all([
      createPolicySetups(database).readFileSetup(actor),
      createPolicyGazette(database).read(actor),
      // Links are additive: a load failure surfaces as linksUnavailable in
      // the section instead of taking the whole settings page down.
      createPolicyFileStructuralLinks(database).list(actor)
        .then(links => ({ links, linksUnavailable: false }))
        .catch(() => ({ links: [] as PolicyFileStructuralLink[], linksUnavailable: true })),
      // Shares are additive; a missing migration must not take the page down.
      createPolicyFileShares(database).list(actor).catch(() => [] as PolicyFileShare[]),
    ]);
    const { links, linksUnavailable } = linkResult;
    return data({ workspace: record.workspace, file: record.file, setup, lanes: gazette.watches, links, linksUnavailable, shares,
      checksAvailable: Boolean(workspaceGazetteRequest(env, params.workspaceId)),
      feedEnabled: featureState(context, 'workspace.file_feed').allowed,
      denied: null }, { headers });
  } catch (error) {
    if (error instanceof PolicyFileError) throw new Response(null, { status: error.status, headers });
    return workspaceReadError(error, headers);
  }
}

export async function action({ context, request, url, params }: Route.ActionArgs) {
  if (request.method !== 'POST') throw new Response(null, { status: 405, headers: { Allow: 'POST' } });
  const env = context.get(appEnv);
  const { user, headers, database } = await workspaceRequest(env, request, url);
  const actor = { userId: user.id, workspaceId: params.workspaceId, fileId: params.fileId };
  let form: FormData;
  try { form = await readWorkspaceForm(request); }
  catch (error) {
    const status = error instanceof RequestInputError ? error.status : 400;
    return data({ error: 'invalid' as const }, { status, headers });
  }
  const intent = form.get('intent');
  if (typeof intent !== 'string') return data({ error: 'invalid' as const }, { status: 400, headers });
  const result = await runPolicyFileSettingsIntent({ context, env, actor, form, intent, database, headers });
  if (!result) return data({ error: 'invalid' as const }, { status: 400, headers });
  return result;
}

export function headers({ loaderHeaders, actionHeaders }: Route.HeadersArgs) {
  return actionHeaders.has('Cache-Control') ? actionHeaders : loaderHeaders;
}

export function meta({ location }: Route.MetaArgs) {
  return [{ title: `${copy[languageFromParams(new URLSearchParams(location.search))].metaTitle} · CivicSignal` }];
}

const linkTypeLabels: Record<Language, Record<'bill' | 'study' | 'report' | 'government-response', string>> = {
  en: { bill: 'Bill', study: 'Committee study', report: 'Committee report', 'government-response': 'Government response' },
  fr: { bill: 'Projet de loi', study: 'Étude de comité', report: 'Rapport du comité', 'government-response': 'Réponse du gouvernement' },
};

function structuralLinkInputKeyDown(setLinkOpen: (open: boolean) => void) {
  return (event: { key: string; currentTarget: HTMLInputElement }) => {
    if (event.key !== 'Escape') return;
    setLinkOpen(false);
    event.currentTarget.closest('details')?.querySelector('summary')?.focus();
  };
}

function structuralLinkNotice(state: LinkResult['state'] | undefined, t: typeof copy.en): string | null {
  if (!state) return null;
  if (state === 'attached') return t.attached;
  if (state === 'detached') return t.detached;
  if (state === 'not-found') return t.linkNotFound;
  if (state === 'invalid') return t.linkInvalid;
  return t.linkUnavailable;
}

function PolicyFileStructuralLinks({ links, linksUnavailable = false, language, canWrite, destination }: {
  links: PolicyFileStructuralLink[]; linksUnavailable?: boolean; language: Language; canWrite: boolean; destination: string;
}) {
  const t = copy[language];
  const search = useFetcher<LinkSearchResult>();
  const change = useFetcher<LinkResult>();
  const [query, setQuery] = useState('');
  const [linkOpen, setLinkOpen] = useState(false);
  const candidates = search.data?.state === 'ok' ? search.data.candidates ?? [] : [];
  const notice = structuralLinkNotice(change.data?.state, t);
  return <div className="policy-file-links">
    {links.length ? <ul className="workspace-list">
      {links.map(link => <li key={`${link.source}:${link.recordKey}`}>
        <p><strong>{link.officialUrl
          ? <a href={link.officialUrl} target="_blank" rel="noopener noreferrer">{link.title}</a>
          : link.title}</strong></p>
        <p className="muted">{linkTypeLabels[language][link.targetType]} · {link.kind}
          {link.date ? ` · ${link.date}` : ''} · {link.createdBy}</p>
        {canWrite && <change.Form method="post" action={destination}>
          <input type="hidden" name="intent" value="detach-link" />
          <input type="hidden" name="source" value={link.source} />
          <input type="hidden" name="recordKey" value={link.recordKey} />
          <Button type="submit" size="touch" pending={change.state !== 'idle'} pendingLabel={t.detach}>{t.detach}</Button>
        </change.Form>}
      </li>)}
    </ul> : <p className="muted">{linksUnavailable ? t.linksUnavailable
      : canWrite ? t.linkPromptHint : t.noStructuralLinks}</p>}
    {canWrite && !linksUnavailable && <details className="feed-filters" id="structural-links" open={linkOpen}
      onToggle={event => setLinkOpen(event.currentTarget.open)}>
      <summary>{t.addStructuralLink}</summary>
      <search.Form method="post" action={destination} className="workspace-form">
        <input type="hidden" name="intent" value="link-search" />
        <input type="hidden" name="language" value={language} />
        <label htmlFor="structural-link-query">{t.searchRecords}</label>
        <Input id="structural-link-query" name="linkQuery" value={query} onChange={event => setQuery(event.currentTarget.value)}
          onKeyDown={structuralLinkInputKeyDown(setLinkOpen)}
          minLength={2} maxLength={120} required size="touch" />
        <p className="muted">{t.searchRecordsHint}</p>
        <p className="muted">{t.linkNotConnected}</p>
        <Button type="submit" size="touch" pending={search.state !== 'idle'} pendingLabel={t.searching}>{t.search}</Button>
      </search.Form>
      {search.data?.state === 'invalid' && <p className="workspace-field-error" role="alert">{t.linkInvalid}</p>}
      {search.data?.state === 'unavailable' && <p className="muted">{t.linkUnavailable}</p>}
      {search.data?.state === 'ok' && candidates.length === 0 && <p className="muted">{t.linkNoCandidates}</p>}
      {candidates.length > 0 && <ul className="workspace-list">
        {candidates.map(candidate => {
          const target = structuralTargetFor(candidate);
          return <li key={candidate.recordKey}>
            <p><strong>{candidate.title}</strong></p>
            <p className="muted">{target ? linkTypeLabels[language][target] : candidate.kind}
              {candidate.meta.date ? ` · ${candidate.meta.date}` : ''}</p>
            <change.Form method="post" action={destination}>
              <input type="hidden" name="intent" value="attach-link" />
              <input type="hidden" name="recordKey" value={candidate.recordKey} />
              <Button type="submit" size="touch" pending={change.state !== 'idle'} pendingLabel={t.attach}>{t.attach}</Button>
            </change.Form>
          </li>;
        })}
      </ul>}
    </details>}
    {notice && <p role="status">{notice}</p>}
  </div>;
}

const shareCopy = {
  en: { title: 'Share a preview', hint: 'Members only: anyone with this link must sign in and already be able to read this file. The preview is read-only and expires at the date shown.',
    create: 'Create share link', duration: 'Link duration', shareLink: 'Share link', days: (n: number) => `${n} days`, created: 'Share link created. Copy it now — it is shown only once.',
    views: (n: number) => `${n} ${n === 1 ? 'view' : 'views'}`, revoke: 'Revoke',
    active: 'Active', expired: 'Expired', revoked: 'Revoked',
    invalid: 'Choose 7 or 30 days.', unavailable: 'Sharing is unavailable right now.',
    expiresOn: (d: string) => `Expires ${d}`,
    revokeConfirm: (d: string) => 'Revoke this share link? It expires on ' + d + '. Anyone using it will lose access right away.',
    shareRevoked: 'Share revoked.' },
  fr: { title: 'Partager un aperçu', hint: 'Membres seulement : toute personne ouvrant ce lien doit se connecter et déjà pouvoir lire ce dossier. L’aperçu est en lecture seule et expire à la date affichée.',
    create: 'Créer un lien de partage', duration: 'Durée du lien', shareLink: 'Lien de partage', days: (n: number) => `${n} jours`, created: 'Lien de partage créé. Copiez-le dès maintenant — il n’est affiché qu’une fois.',
    views: (n: number) => `${n} consultation${n === 1 ? '' : 's'}`, revoke: 'Révoquer',
    active: 'Actif', expired: 'Expiré', revoked: 'Révoqué',
    invalid: 'Choisissez 7 ou 30 jours.', unavailable: 'Le partage est indisponible pour le moment.',
    expiresOn: (d: string) => `Expire le ${d}`,
    revokeConfirm: (d: string) => 'Révoquer ce lien de partage? Il expire le ' + d + '. Toute personne l’utilisant perdra l’accès immédiatement.',
    shareRevoked: 'Partage révoqué.' },
} as const;

function PolicyFileShares({ shares, canWrite, destination, language }: {
  shares: PolicyFileShare[]; canWrite: boolean; destination: string; language: Language;
}) {
  const t = shareCopy[language];
  const change = useFetcher<ShareResult>();
  if (!canWrite && !shares.length) return null;
  const created = change.data?.state === 'created' ? change.data : null;
  const time = new Intl.DateTimeFormat(language === 'fr' ? 'fr-CA' : 'en-CA', {
    dateStyle: 'medium', timeStyle: 'short', timeZone: 'America/Toronto',
  });
  const statusLabel = { active: t.active, expired: t.expired, revoked: t.revoked } as const;
  return <div className="policy-file-shares">
    <p className="muted">{t.hint}</p>
    {canWrite && <change.Form method="post" action={destination} className="workspace-form">
      <input type="hidden" name="intent" value="create-share" />
      <label htmlFor="share-duration">{t.duration}</label>
      <select id="share-duration" name="durationDays" defaultValue="7">
        <option value="7">{t.days(7)}</option>
        <option value="30">{t.days(30)}</option>
      </select>
      <Button type="submit" size="touch" pending={change.state !== 'idle'} pendingLabel={t.create}>{t.create}</Button>
    </change.Form>}
    {created && <p role="status">{t.created} <input readOnly aria-label={t.shareLink} value={created.path}
      onFocus={event => event.currentTarget.select()} /></p>}
    {change.data?.state === 'invalid' && <p role="alert">{t.invalid}</p>}
    {change.data?.state === 'unavailable' && <p role="alert">{t.unavailable}</p>}
    {change.data?.state === 'revoked' && <p role="status">{t.shareRevoked}</p>}
    {shares.length > 0 && <ul className="workspace-list">
      {shares.map(share => <li key={share.id}>
        <p><strong>{statusLabel[share.status]}</strong> · {t.expiresOn(time.format(share.expiresAt))}</p>
        <p className="muted">{share.createdBy} · {time.format(share.createdAt)} · {t.views(share.accessCount)}</p>
        {canWrite && share.canRevoke && <change.Form method="post" action={destination}
          onSubmit={event => { if (!window.confirm(t.revokeConfirm(time.format(share.expiresAt)))) event.preventDefault(); }}>
          <input type="hidden" name="intent" value="revoke-share" />
          <input type="hidden" name="shareId" value={share.id} />
          <Button type="submit" size="touch" pending={change.state !== 'idle'} pendingLabel={t.revoke}>{t.revoke}</Button>
        </change.Form>}
      </li>)}
    </ul>}
  </div>;
}

type SettingsData = Extract<Route.ComponentProps['loaderData'], { denied: null }>;

function SettingsHeader({ workspace, file, language }: {
  workspace: SettingsData['workspace']; file: SettingsData['file']; language: Language;
}) {
  const t = copy[language];
  return <header className="workspace-surface-header policy-file-header">
    <div className="policy-file-header-main">
      <nav className="policy-file-breadcrumb" aria-label={t.breadcrumb}>
        <Link to={localeHref(workspaceHref(workspace.id), language)}>{workspace.name}</Link>
        <span aria-hidden="true">/</span>
        <Link to={localeHref(policyFileHref(workspace.id, file.id), language)}>{file.title}</Link>
        <span aria-hidden="true">/</span>
        <span aria-current="page">{t.title}</span>
      </nav>
      <h1 id="policy-file-settings-title">{t.title}</h1>
    </div>
  </header>;
}

function PolicyFileSettingsContent({ workspace, file, setup, lanes, checksAvailable, links, linksUnavailable, shares, feedEnabled }: SettingsData) {
  const language = useAppLanguage();
  const t = copy[language];
  const canWrite = workspace.canWritePolicy;
  const setupHref = localeHref(policySetupHref(workspace.id), language);
  const destination = localeHref(policyFileSettingsHref(workspace.id, file.id), language);
  return <section className="workspace-page policy-file policy-file-settings-page" aria-labelledby="policy-file-settings-title">
    <SettingsHeader workspace={workspace} file={file} language={language} />
    <section className="workspace-section" aria-labelledby="watch-setup-title">
      <h2 id="watch-setup-title">{t.watchSetup}</h2>
      {setup ? <>
        <PolicySetupSummary draft={setup.draft} language={language}
          state={{ stage: 'confirmed', createdLocales: setup.confirmation.createdLocales, lanes, checksAvailable }} />
        {canWrite && <Link to={setupHref} data-slot="button"
          className={buttonVariants({ variant: 'outline', size: 'touch' })}>{t.editWatchTerms}</Link>}
      </> : canWrite ? <Link to={setupHref} data-slot="button"
        className={buttonVariants({ variant: 'outline', size: 'touch' })}>{t.setWatchTerms}</Link>
      : <p className="muted">{t.noWatchSetup}</p>}
    </section>
    {feedEnabled && <section className="workspace-section" aria-labelledby="linked-records-title">
      <h2 id="linked-records-title">{t.linkedRecords}</h2>
      <PolicyFileStructuralLinks links={links} linksUnavailable={linksUnavailable} language={language}
        canWrite={canWrite} destination={destination} />
    </section>}
    {canWrite && <section className="workspace-section" aria-labelledby="shares-title">
      <h2 id="shares-title">{shareCopy[language].title}</h2>
      <PolicyFileShares shares={shares} language={language} canWrite={canWrite} destination={destination} />
    </section>}
  </section>;
}

export default function PolicyFileSettings({ loaderData }: Route.ComponentProps) {
  const language = useAppLanguage();
  if (loaderData.denied) return <FeatureDenied decision={loaderData.denied} title={copy[language].metaTitle} language={language} />;
  return <PolicyFileSettingsContent key={JSON.stringify([loaderData.workspace.id, loaderData.file.id])} {...loaderData} />;
}
