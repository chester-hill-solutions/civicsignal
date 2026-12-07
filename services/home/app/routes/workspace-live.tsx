import { ExternalLink } from 'lucide-react';
import { data } from 'react-router';
import { officialPlayerUrl } from '../../../../src/parlvu/official-url';
import { appEnv } from '../env.server';
import { FeatureDenied } from '../feature-denial';
import { featureDenial, featureMiddleware, workspaceGate } from '../middleware.server';
import { languageFromParams, useAppLanguage } from '../root';
import type { Route } from './+types/workspace-live';

export const middleware: Route.MiddlewareFunction[] = [featureMiddleware('workspace.parlvu')];

export const copy = {
  en: {
    title: 'Live proceedings',
    description: 'Follow a live House of Commons sitting or committee meeting. Playback opens in the official ParlVu player.',
    player: 'Official playback',
    openPlayer: 'Open the official ParlVu player',
    noPlayer: 'No validated ParlVu player link is available yet.',
    identity: 'Session details',
    session: 'Session',
    channel: 'Channel',
    date: 'Date',
    notDiscovered: 'Not discovered yet',
    discoveryNote: 'The session, channel and date appear here once a live session is discovered.',
  },
  fr: {
    title: 'Séance en direct',
    description: 'Suivez une séance de la Chambre des communes ou une réunion de comité en direct. La lecture s’ouvre dans le lecteur ParlVu officiel.',
    player: 'Lecture officielle',
    openPlayer: 'Ouvrir le lecteur ParlVu officiel',
    noPlayer: 'Aucun lien validé vers le lecteur ParlVu n’est disponible pour le moment.',
    identity: 'Détails de la séance',
    session: 'Séance',
    channel: 'Canal',
    date: 'Date',
    notDiscovered: 'Pas encore détecté',
    discoveryNote: 'La séance, le canal et la date apparaîtront ici dès qu’une séance en direct sera détectée.',
  },
};

type Language = keyof typeof copy;

export async function loader({ context, url, params }: Route.LoaderArgs) {
  const gate = workspaceGate(context);
  const env = context.get(appEnv);
  if (env.PARLVU_PREVIEW !== 'on') throw new Response(null, { status: 404, headers: gate.headers });
  const denied = featureDenial(context, 'workspace.parlvu');
  if (denied) {
    return data({ denied, workspaceId: params.workspaceId, workspaceName: gate.workspaceName, playerUrl: null }, { headers: gate.headers });
  }
  // Temporary until S2 supplies discovery data: `player` is an optional, validated link.
  const player = url.searchParams.get('player');
  const playerUrl = player === null ? null : officialPlayerUrl(player);
  if (player !== null && playerUrl === null) throw new Response(null, { status: 400, headers: gate.headers });
  return data({ denied: null, workspaceId: params.workspaceId, workspaceName: gate.workspaceName, playerUrl }, { headers: gate.headers });
}

export function headers({ loaderHeaders }: Route.HeadersArgs) {
  return loaderHeaders;
}

export function meta({ location }: Route.MetaArgs) {
  return [{ title: `${copy[languageFromParams(new URLSearchParams(location.search))].title} · CivicSignal` }];
}

export default function WorkspaceLive({ loaderData }: Route.ComponentProps) {
  const language = useAppLanguage();
  const t = copy[language];
  if (loaderData.denied) return <FeatureDenied decision={loaderData.denied} title={t.title} language={language} />;
  const identityRows = [
    { key: 'session', label: t.session },
    { key: 'channel', label: t.channel },
    { key: 'date', label: t.date },
  ] as const;
  return <section className="workspace-surface" aria-labelledby="parlvu-live-title">
    <header className="workspace-surface-header"><div>
      <h1 id="parlvu-live-title">{t.title}</h1>
      <p className="workspace-surface-description">{t.description}</p>
    </div></header>
    <section className="workspace-section" aria-labelledby="parlvu-player-title">
      <h2 id="parlvu-player-title">{t.player}</h2>
      {loaderData.playerUrl
        ? <a href={loaderData.playerUrl} target="_blank" rel="noopener noreferrer">{t.openPlayer}<ExternalLink aria-hidden="true" size={13} /></a>
        : <p>{t.noPlayer}</p>}
    </section>
    <section className="workspace-section" aria-labelledby="parlvu-identity-title">
      <h2 id="parlvu-identity-title">{t.identity}</h2>
      <dl>
        {identityRows.map(row => <div key={row.key}><dt>{row.label}</dt><dd>{t.notDiscovered}</dd></div>)}
      </dl>
      <p className="muted">{t.discoveryNote}</p>
    </section>
  </section>;
}
