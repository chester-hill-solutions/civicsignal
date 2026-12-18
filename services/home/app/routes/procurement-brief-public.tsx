import { Suspense, type ReactNode } from 'react';
import { Await, useLoaderData } from 'react-router';
import type { CitedBrief } from '../../../../src/procurement/chain';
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
    latestChange: 'Latest change',
    citationLabel: (n: number, text: string) => 'Citation ' + n + ': ' + text,
  },
  fr: {
    publicBrief: 'Note publique',
    backToProcurement: 'Parcourir les dossiers d’approvisionnement',
    catalogueAsOf: 'Catalogue au',
    catalogueChains: (n: number) => n === 1 ? '1 dossier matérialisé' : n + ' dossiers matérialisés',
    catalogueLoading: 'Chargement de la date du catalogue…',
    catalogueUnavailable: 'La date du catalogue n’a pas pu être chargée. La note ci-dessus n’en est pas affectée.',
    latestChange: 'Dernière modification',
    citationLabel: (n: number, text: string) => 'Référence ' + n + ' : ' + text,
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

export function PublicBriefBody({ brief, lang, footer }: {
  brief: CitedBrief; lang: 'en' | 'fr'; footer?: ReactNode;
}) {
  const t = briefCopy[lang];
  const u = publicCopy[lang];
  const labels = procurementLabels[lang];
  const dataThrough = citedBriefDataThrough(brief);
  return <div className="workspace-surface" lang={lang}>
    <header className="workspace-surface-header">
      <div>
        <p className="workspace-editorial-meta">{t.heading} · {u.publicBrief}</p>
        <h1>{brief.title}</h1>
        <p className="workspace-surface-description">
          {t.prepared} <time dateTime={brief.preparedAt}>{formatProcurementObserved(brief.preparedAt, lang)}</time>
          {' · '}{labels.dataThrough} <time dateTime={dataThrough}>{formatProcurementObserved(dataThrough, lang)}</time>
          {' · '}{t.by} {brief.preparedBy.name} ({seatLabel(brief.preparedBy.seat, lang)})
        </p>
        <p className="workspace-editorial-meta">
          <a className="inline-flex min-h-11 items-center" href={localeHref('/procurement', lang)}>{u.backToProcurement}</a>
        </p>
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
            <p className="max-w-prose text-sm leading-relaxed">
              <strong>{chain.action.label[lang]}</strong>
              <span aria-hidden="true"> · </span>
              <span>{u.latestChange}: {chain.latestChange?.summary[lang] ?? t.noChange}</span>
            </p>
            <p className="workspace-editorial-meta flex flex-wrap items-baseline gap-x-1.5">
              <strong className="font-semibold text-foreground">{t.coverage}: {coverage.state}</strong>
              <span aria-hidden="true">·</span>
              {labels.dataThrough} {coverage.dataThrough}
              <span aria-hidden="true">·</span>
              {coverage.age} · {coverage.cadence} · {coverage.sourceCount}
            </p>
            {coverage.fields.length > 0 && <p className="workspace-editorial-meta">{t.fields}: {coverage.fields.join(' · ')}</p>}
            {coverage.caveat && <p className="workspace-editorial-meta text-foreground">{coverage.caveat}</p>}
            <p className="workspace-editorial-meta mt-1">{t.citations}</p>
            <ul className="m-0 grid list-none gap-0.5 p-0">
              {chain.citations.map((citation, index) => {
                const text = readableCitation(citation, lang);
                return <li className="flex min-w-0 flex-wrap items-baseline gap-x-2 gap-y-0.5 text-xs leading-relaxed" key={citation.source + '|' + citation.recordId + '|' + (citation.publishedAt ?? '')}>
                  <a className="inline-flex min-h-6 min-w-6 items-center justify-center font-semibold" href={citation.url ?? citation.receipt.sourceUrl}
                    aria-label={u.citationLabel(index + 1, text)}>[{index + 1}]</a>
                  <span>{text}</span>
                </li>;
              })}
            </ul>
          </li>;
        })}
      </ol>
    </section>

    <section className="workspace-section" aria-labelledby="brief-sources">
      <h2 id="brief-sources">{t.sources}</h2>
      <ul className="m-0 grid list-none gap-1 p-0 text-xs leading-relaxed">
        {brief.sources.map(source => <li key={source.sourceUrl}>
          <a className="inline-flex min-h-11 items-center font-semibold" href={source.sourceUrl}>{sourceReceiptName(source.sourceUrl)}</a>
          {' · '}{labels.observed} <time dateTime={source.observedAt}>{formatProcurementObserved(source.observedAt, lang)}</time>
          {' · '}{labels.cadences[source.cadence]}
        </li>)}
      </ul>
    </section>

    {footer && <footer className="workspace-section">{footer}</footer>}
  </div>;
}

export default function PublicBrief() {
  const { brief, lang, deferred } = useLoaderData<typeof loader>();
  const u = publicCopy[lang];
  return <CivicSignalShell>
    <PublicBriefBody brief={brief} lang={lang} footer={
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
    } />
  </CivicSignalShell>;
}
