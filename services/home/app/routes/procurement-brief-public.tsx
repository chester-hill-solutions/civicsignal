import { useLoaderData } from 'react-router';
import { loadProcurementBrief } from './procurement-brief-public.server';
import type { Route } from './+types/procurement-brief-public';

const copy = {
  en: { title: 'Cited procurement brief', prepared: 'Prepared', by: 'Prepared by', chains: 'Chains', citations: 'Citations', source: 'Sources' },
  fr: { title: 'Note d’approvisionnement citée', prepared: 'Préparée le', by: 'Préparée par', chains: 'Chaînes', citations: 'Références', source: 'Sources' },
} as const;

export async function loader({ context, params }: Route.LoaderArgs) {
  return loadProcurementBrief({ context, params });
}

export function headers() { return { 'Cache-Control': 'public, max-age=60' }; }
export function meta() { return [{ title: 'Cited procurement brief · CivicSignal' }]; }

export default function PublicBrief() {
  const { brief, lang } = useLoaderData<typeof loader>();
  const t = copy[lang];
  return <main id="main-content">
    <h1>{brief.title}</h1>
    <p>{t.prepared} {brief.preparedAt} · {t.by} {brief.preparedBy.name} ({brief.preparedBy.seat === 'capture' ? 'Capture' : 'BD / GR'})</p>
    <h2>{t.chains}</h2>
    <ol>
      {brief.chains.map(chain => <li key={chain.chainId}>
        <h3><a href={chain.url}>{lang === 'fr' ? chain.title.fr ?? chain.title.en : chain.title.en}</a></h3>
        <p>{chain.action.label[lang]} · {chain.latestChange?.summary[lang] ?? ''}</p>
        <p>{t.citations}: {chain.citations.map((citation, index) => <a key={index} href={citation.url ?? citation.receipt.sourceUrl}>[{index + 1}]</a>)}</p>
      </li>)}
    </ol>
    <h2>{t.source}</h2>
    <ul>{brief.sources.map(source => <li key={source.sourceUrl}>{source.sourceUrl} · {source.observedAt}</li>)}</ul>
  </main>;
}
