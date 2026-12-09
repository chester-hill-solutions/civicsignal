import { useLoaderData } from 'react-router';
import { briefCopy, briefCoverageView, briefOrganizationName, citedBriefDataThrough, readableCitation, sourceReceiptName } from '../../../../src/procurement/brief-view';
import { seatLabel } from '../../../../src/procurement/brief-form';
import { formatProcurementObserved } from '../../../../src/procurement/format';
import { procurementLabels } from '../../../../src/procurement/labels';
import { loadProcurementBrief } from './procurement-brief-public.server';
import type { Route } from './+types/procurement-brief-public';

export async function loader({ context, params }: Route.LoaderArgs) {
  return loadProcurementBrief({ context, params });
}

export function headers() { return { 'Cache-Control': 'public, max-age=60' }; }

export function meta({ params }: Route.MetaArgs) {
  const lang = params.lang === 'fr' ? 'fr' : 'en';
  return [{ title: `${briefCopy[lang].heading} · CivicSignal` }];
}

export default function PublicBrief() {
  const { brief, lang } = useLoaderData<typeof loader>();
  const t = briefCopy[lang];
  const labels = procurementLabels[lang];
  const dataThrough = citedBriefDataThrough(brief);
  return <main id="main-content">
    <h1>{brief.title}</h1>
    <p className="muted">
      {t.prepared} <time dateTime={brief.preparedAt}>{formatProcurementObserved(brief.preparedAt, lang)}</time>
      {' · '}{labels.dataThrough} <time dateTime={dataThrough}>{formatProcurementObserved(dataThrough, lang)}</time>
      {' · '}{t.by} {brief.preparedBy.name} ({seatLabel(brief.preparedBy.seat, lang)})
    </p>
    <h2>{t.chains}</h2>
    <ol>
      {brief.chains.map(chain => {
        const coverage = briefCoverageView(chain.coverage, lang);
        const organization = briefOrganizationName(chain.organization, lang);
        return <li key={chain.chainId}>
          <h3><a href={chain.url}>{chain.title[lang] ?? chain.title.en}</a></h3>
          {organization && <p className="muted">{t.organization}: {organization}</p>}
          <p>{chain.action.label[lang]} · {chain.latestChange?.summary[lang] ?? t.noChange}</p>
          <p className="muted">
            {labels.dataThrough} {coverage.dataThrough} · {t.coverage}: {coverage.state} · {coverage.age} · {coverage.cadence} · {coverage.sourceCount}
          </p>
          {coverage.fields.length > 0 && <p className="muted">{t.fields}: {coverage.fields.join(' · ')}</p>}
          {coverage.caveat && <p className="muted">{coverage.caveat}</p>}
          <p>{t.citations}</p>
          <ul>
            {chain.citations.map((citation, index) => <li key={citation.source + '|' + citation.recordId + '|' + (citation.publishedAt ?? '')}>
              <a href={citation.url ?? citation.receipt.sourceUrl}>[{index + 1}]</a> {readableCitation(citation, lang)}
            </li>)}
          </ul>
        </li>;
      })}
    </ol>
    <h2>{t.sources}</h2>
    <ul>
      {brief.sources.map(source => <li key={source.sourceUrl}>
        <a href={source.sourceUrl}>{sourceReceiptName(source.sourceUrl)}</a>
        {' · '}{labels.observed} <time dateTime={source.observedAt}>{formatProcurementObserved(source.observedAt, lang)}</time>
        {' · '}{labels.cadences[source.cadence]}
      </li>)}
    </ul>
  </main>;
}
