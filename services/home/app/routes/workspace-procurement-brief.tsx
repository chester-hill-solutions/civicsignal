import { data, Form, redirect, useLoaderData } from 'react-router';
import { appEnv } from '../env.server';
import { languageFromParams, useAppLanguage } from '../root';
import { workspaceGate } from '../middleware.server';
import { listChains, type ProcurementDatabase } from '../../../../src/procurement/store';
import { createCitedBrief } from '../../../../src/procurement/workspace';
import { safeProcurementReturnTo } from '../../../../src/procurement/gate';
import { readWorkspaceForm } from '../workspace.server';
import type { Route } from './+types/workspace-procurement-brief';

const copy = {
  en: { title: 'Create a cited brief', description: 'Select 3–10 chains. The artifact is public and dated.', chain: 'Chain', action: 'Action', submit: 'Create public brief', titleLabel: 'Brief title', seat: 'Prepared by', capture: 'Capture', gr: 'BD / GR', name: 'Name' },
  fr: { title: 'Créer une note citée', description: 'Sélectionnez 3 à 10 chaînes. L’artefact est public et daté.', chain: 'Chaîne', action: 'Action', submit: 'Créer la note publique', titleLabel: 'Titre de la note', seat: 'Préparée par', capture: 'Capture', gr: 'BD / GR', name: 'Nom' },
} as const;

function store(context: Parameters<typeof workspaceGate>[0]): ProcurementDatabase {
  const db = (context.get(appEnv) as { PROCUREMENT_DB?: D1Database }).PROCUREMENT_DB;
  if (!db) throw new Response('Procurement store is not connected.', { status: 503 });
  return db;
}

export async function loader({ context, request }: Route.LoaderArgs) {
  const gate = workspaceGate(context);
  const url = new URL(request.url);
  const chains = await listChains(store(context), { limit: 100 });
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
  const chainIds = form.getAll('chainIds').map(String).filter(Boolean);
  const title = String(form.get('title') ?? '').trim();
  const seat = form.get('seat') === 'bd-gr' ? 'bd-gr' : 'capture';
  const name = String(form.get('name') ?? '').trim() || (lang === 'fr' ? 'Utilisateur de l’espace' : 'Workspace user');
  if (!title || chainIds.length < 3 || chainIds.length > 10) throw new Response('Select 3–10 chains and a title.', { status: 400, headers: gate.headers });
  const brief = await createCitedBrief(store(context), { workspaceId: gate.workspaceId, userId: gate.userId }, {
    title, chainIds, seat, name, asOf: new Date().toISOString(),
  });
  throw redirect('/' + lang + '/brief/' + encodeURIComponent(brief.briefId), { headers: gate.headers });
}

export function headers({ loaderHeaders }: Route.HeadersArgs) { return loaderHeaders; }

export default function CreateBrief() {
  const { chains, lang } = useLoaderData<typeof loader>();
  const t = copy[lang];
  return <section className="workspace-surface" aria-labelledby="procurement-brief-create-title">
    <h1 id="procurement-brief-create-title">{t.title}</h1>
    <p>{t.description}</p>
    <Form method="post">
      <label>{t.titleLabel}<input name="title" required /></label>
      <label>{t.name}<input name="name" /></label>
      <label>{t.seat}<select name="seat" defaultValue="capture"><option value="capture">{t.capture}</option><option value="bd-gr">{t.gr}</option></select></label>
      <ul>
        {chains.map(chain => <li key={chain.chainId}>
          <label><input type="checkbox" name="chainIds" value={chain.chainId} /> {chain.title[lang] ?? chain.title.en} · {chain.action.label[lang]}</label>
        </li>)}
      </ul>
      <button type="submit">{t.submit}</button>
    </Form>
  </section>;
}