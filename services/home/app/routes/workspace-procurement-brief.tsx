import { useState } from 'react';
import { data, Form, redirect, useActionData, useLoaderData } from 'react-router';
import { languageFromParams } from '../root';
import { workspaceGate } from '../middleware.server';
import {
  briefChainCountMessage, briefChainCountState, filterBriefChains, hiddenBriefChainIds, normalizeBriefChainIds, seatLabel,
} from '../../../../src/procurement/brief-form';
import { listChains } from '../../../../src/procurement/store';
import { createCitedBrief } from '../../../../src/procurement/workspace';
import { safeProcurementReturnTo } from '../../../../src/procurement/gate';
import { readWorkspaceForm } from '../workspace.server';
import { ProcurementRouteErrorBoundary } from '../workspace-procurement';
import { withProcurementStore } from './workspace-procurement.server';
import type { Route } from './+types/workspace-procurement-brief';

const copy = {
  en: {
    title: 'Create a cited brief', description: 'Select 3–10 chains. The artifact is public and dated.',
    chain: 'Chains', submit: 'Create public brief', titleLabel: 'Brief title', seat: 'Prepared by', name: 'Name',
    search: 'Search chains', searchPlaceholder: 'Title, action or solicitation number',
    showing: (visible: number, total: number) => `${visible} of ${total} chains`,
    noMatches: 'No chains match this search.', titleRequired: 'Enter a brief title.',
  },
  fr: {
    title: 'Créer une note citée', description: 'Sélectionnez 3 à 10 chaînes. L’artefact est public et daté.',
    chain: 'Chaînes', submit: 'Créer la note publique', titleLabel: 'Titre de la note', seat: 'Préparée par', name: 'Nom',
    search: 'Rechercher des chaînes', searchPlaceholder: 'Titre, action ou numéro de sollicitation',
    showing: (visible: number, total: number) => `${visible} sur ${total} chaînes`,
    noMatches: 'Aucune chaîne ne correspond à cette recherche.', titleRequired: 'Entrez un titre de note.',
  },
} as const;

type BriefFormError = 'title' | 'chains';

export async function loader({ context, request }: Route.LoaderArgs) {
  const gate = workspaceGate(context);
  const url = new URL(request.url);
  const chains = await withProcurementStore(context, db => listChains(db, { limit: 100 }));
  return data({
    chains: chains.items.map(item => ({ chainId: item.chainId, title: item.title, action: item.actionVerdict })),
    lang: languageFromParams(url.searchParams) as 'en' | 'fr', workspaceId: gate.workspaceId,
    returnTo: safeProcurementReturnTo(url.searchParams.get('returnTo')),
  }, { headers: gate.headers });
}

export async function action({ context, request }: Route.ActionArgs) {
  const gate = workspaceGate(context);
  const form = await readWorkspaceForm(request);
  const url = new URL(request.url);
  const lang = languageFromParams(url.searchParams) as 'en' | 'fr';
  const chainIds = normalizeBriefChainIds(form.getAll('chainIds').map(String));
  const title = String(form.get('title') ?? '').trim();
  const seat = form.get('seat') === 'bd-gr' ? 'bd-gr' : 'capture';
  const name = String(form.get('name') ?? '').trim() || (lang === 'fr' ? 'Utilisateur de l’espace' : 'Workspace user');
  // Inline validation: a bad selection re-renders the form with a message
  // instead of throwing a bare 400 into the outage page.
  if (!title) return data<{ error: BriefFormError }>({ error: 'title' }, { status: 400, headers: gate.headers });
  if (briefChainCountState(chainIds.length) !== 'ok') {
    return data<{ error: BriefFormError }>({ error: 'chains' }, { status: 400, headers: gate.headers });
  }
  const brief = await withProcurementStore(context, db =>
    createCitedBrief(db, { workspaceId: gate.workspaceId, userId: gate.userId }, { title, chainIds, seat, name }));
  throw redirect('/' + lang + '/brief/' + encodeURIComponent(brief.briefId), { headers: gate.headers });
}

export function headers({ loaderHeaders }: Route.HeadersArgs) { return loaderHeaders; }

export default function CreateBrief() {
  const { chains, lang } = useLoaderData<typeof loader>();
  const actionData = useActionData<typeof action>();
  const t = copy[lang];
  const [query, setQuery] = useState('');
  const [title, setTitle] = useState('');
  const [selected, setSelected] = useState<string[]>([]);
  const visible = filterBriefChains(chains, query);
  const countState = briefChainCountState(selected.length);
  const canSubmit = title.trim().length > 0 && countState === 'ok';
  const actionError = actionData?.error === 'title' ? t.titleRequired
    : actionData?.error === 'chains' && countState !== 'ok' ? briefChainCountMessage(selected.length, lang) : null;

  function toggle(chainId: string, checked: boolean) {
    setSelected(current => checked ? [...new Set([...current, chainId])] : current.filter(id => id !== chainId));
  }

  return <section className="workspace-surface" aria-labelledby="procurement-brief-create-title">
    <h1 id="procurement-brief-create-title">{t.title}</h1>
    <p>{t.description}</p>
    <Form method="post">
      <label>{t.titleLabel}<input name="title" required value={title} onChange={event => setTitle(event.currentTarget.value)} /></label>
      <label>{t.name}<input name="name" /></label>
      <label>{t.seat}<select name="seat" defaultValue="capture">
        <option value="capture">{seatLabel('capture', lang)}</option>
        <option value="bd-gr">{seatLabel('bd-gr', lang)}</option>
      </select></label>
      <fieldset>
        <legend>{t.chain}</legend>
        <label>{t.search}<input type="search" value={query} onChange={event => setQuery(event.currentTarget.value)} placeholder={t.searchPlaceholder} /></label>
        <p className="muted" aria-live="polite">{t.showing(visible.length, chains.length)} · {briefChainCountMessage(selected.length, lang)}</p>
        {actionError && <p className="workspace-notice" role="alert">{actionError}</p>}
        <ul>
          {visible.map(chain => <li key={chain.chainId}>
            <label><input type="checkbox" name="chainIds" value={chain.chainId}
              checked={selected.includes(chain.chainId)} onChange={event => toggle(chain.chainId, event.currentTarget.checked)} />
              {' '}{chain.title[lang] ?? chain.title.en} · {chain.action.label[lang]}</label>
          </li>)}
        </ul>
        {visible.length === 0 && <p className="muted">{t.noMatches}</p>}
        {/* A selected chain hidden by the search filter has no checkbox in
            the DOM; the hidden input keeps it in the submission. */}
        {hiddenBriefChainIds(selected, visible).map(chainId =>
          <input key={chainId} type="hidden" name="chainIds" value={chainId} />)}
      </fieldset>
      <button type="submit" disabled={!canSubmit}>{t.submit}</button>
    </Form>
  </section>;
}

export function ErrorBoundary() {
  return <ProcurementRouteErrorBoundary />;
}
