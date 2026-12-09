import { Suspense } from 'react';
import { Await, useLoaderData } from 'react-router';
import { briefCopy, briefCoverageView, briefOrganizationName, citedBriefDataThrough, readableCitation, sourceReceiptName } from '../../../../src/procurement/brief-view';
import { seatLabel } from '../../../../src/procurement/brief-form';
import { formatProcurementObserved } from '../../../../src/procurement/format';
import { procurementLabels } from '../../../../src/procurement/labels';
import { CivicSignalShell, localeHref } from '../root';
import { loadProcurementBrief } from './procurement-brief-public.server';
import type { Route } from './+types/procurement-brief-public';

const publicCopy = {
  en: {
    publicBrief: 'Public brief',
    backToProcurement: 'Browse procurement records',
    catalogueAsOf: 'Catalogue as of',
    catalogueChains: (n: number) => n === 1 ? '1 record materialised' : n + ' records materialised',
    catalogueLoading: 'Loading catalogue date…',
    catalogueUnavailable: 'The catalogue date could not load. The brief above is unaffected.',
  },
  fr: {
    publicBrief: 'Note publique',
    backToProcurement: 'Parcourir les dossiers d’approvisionnement',
    catalogueAsOf: 'Catalogue au',
    catalogueChains: (n: number) => n === 1 ? '1 dossier matérialisé' : n + ' dossiers matérialisés',
    catalogueLoading: 'Chargement de la date du catalogue…',
    catalogueUnavailable: 'La date du catalogue n’a pas pu être chargée. La note ci-dessus n’en est pas affectée.',
  },
} as const;

function localizedRecordHref(url: string, lang: 'en' | 'fr'): string {
  return url.replace(/^\/(?:en|fr)\//u, '/' + lang + '/');
}

export async function loader({ context, params }: Route.LoaderArgs) {
  return loadProcurementBrief({ context, params });
}

export function headers() { return { 'Cache-Control': 'public, max-age=60' }; }

export function meta({ params }: Route.MetaArgs) {
  const lang = params.lang === 'fr' ? 'fr' : 'en';
  return [{ title: `${briefCopy[lang].heading} · CivicSignal` }];
}

export default function PublicBrief() {
  const { brief, lang, deferred } = useLoaderData<typeof loader>();
  const t = briefCopy[lang];
  const u = publicCopy[lang];
  const labels = procurementLabels[lang];
  const dataThrough = citedBriefDataThrough(brief);
  return <CivicSignalShell>
    <main id="main-content" className="workspace-surface" lang={lang}>
      <header className="workspace-surface-header">
        <div>
          <p className="workspace-editorial-meta">{t.heading} · {u.publicBrief}</p>
          <h1>{brief.title}</h1>
          <p className="workspace-surface-description">
            {t.prepared} <time dateTime={brief.preparedAt}>{formatProcurementObserved(brief.preparedAt, lang)}</time>
            {' · '}{labels.dataThrough} <time dateTime={dataThrough}>{formatProcurementObserved(dataThrough, lang)}</time>
            {' · '}{t.by} {brief.preparedBy.name} ({seatLabel(brief.preparedBy.seat, lang)})
          </p>
          <p className="workspace-editorial-meta"><a href={localeHref('/procurement', lang)}>{u.backToProcurement}</a></p>
        </div>
      </header>

      <section className="workspace-section" aria-labelledby="brief-chains">
        <h2 id="brief-chains">{t.chains}</h2>
        <ol className="workspace-editorial-list">
          {brief.chains.map(chain => {
            const coverage = briefCoverageView(chain.coverage, lang);
            const organization = briefOrganizationName(chain.organization, lang);
            return <li className="workspace-editorial-row" key={chain.chainId}>
              <h3 className="workspace-editorial-title"><a href={localizedRecordHref(chain.url, lang)}>{chain.title[lang] ?? chain.title.en}</a></h3>
              {organization && <p className="workspace-editorial-meta">{t.organization}: {organization}</p>}
              <p>{chain.action.label[lang]} · {chain.latestChange?.summary[lang] ?? t.noChange}</p>
              <p className="workspace-editorial-meta">
                {labels.dataThrough} {coverage.dataThrough} · {t.coverage}: {coverage.state} · {coverage.age} · {coverage.cadence} · {coverage.sourceCount}
              </p>
              {coverage.fields.length > 0 && <p className="workspace-editorial-meta">{t.fields}: {coverage.fields.join(' · ')}</p>}
              {coverage.caveat && <p className="workspace-editorial-meta">{coverage.caveat}</p>}
              <p>{t.citations}</p>
              <ul>
                {chain.citations.map((citation, index) => <li key={citation.source + '|' + citation.recordId + '|' + (citation.publishedAt ?? '')}>
                  <a href={citation.url ?? citation.receipt.sourceUrl}>[{index + 1}]</a> {readableCitation(citation, lang)}
                </li>)}
              </ul>
            </li>;
          })}
        </ol>
      </section>

      <section className="workspace-section" aria-labelledby="brief-sources">
        <h2 id="brief-sources">{t.sources}</h2>
        <ul>
          {brief.sources.map(source => <li key={source.sourceUrl}>
            <a href={source.sourceUrl}>{sourceReceiptName(source.sourceUrl)}</a>
            {' · '}{labels.observed} <time dateTime={source.observedAt}>{formatProcurementObserved(source.observedAt, lang)}</time>
            {' · '}{labels.cadences[source.cadence]}
          </li>)}
        </ul>
      </section>

      <footer className="workspace-section">
        <Suspense fallback={<p className="workspace-editorial-meta" aria-live="polite">{u.catalogueLoading}</p>}>
          <Await resolve={deferred.catalogue} errorElement={<p className="workspace-editorial-meta" role="alert">{u.catalogueUnavailable}</p>}>
            {catalogue => catalogue
              ? <p className="workspace-editorial-meta">
                {u.catalogueAsOf} <time dateTime={catalogue.asOf}>{formatProcurementObserved(catalogue.asOf, lang)}</time>
                {' · '}{u.catalogueChains(catalogue.chainCount)}
              </p>
              : null}
          </Await>
        </Suspense>
      </footer>
    </main>
  </CivicSignalShell>;
}
