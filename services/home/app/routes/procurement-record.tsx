import { useLoaderData } from 'react-router';
import { toProcurementRecordView } from '../../../../src/procurement/record-view';
import { ActionWindowView, AwardHistoryView, CitationsView, CoverageViewBlock, WhoBlockView } from '../procurement-chain';
import { loadProcurementRecord, procurementRecordResponse } from './procurement-record.server';
import type { Route } from './+types/procurement-record';

export async function loader(args: Route.LoaderArgs) {
  const data = await loadProcurementRecord(args);
  return procurementRecordResponse(data, new URL(args.request.url).searchParams.get('format'));
}

export function headers() {
  return { 'Cache-Control': 'public, max-age=60' };
}

export function meta() {
  return [{ title: 'Procurement record · CivicSignal' }];
}

function CitationLink({ index }: { index: number | null }) {
  return index ? <a href={`#citation-${index}`} aria-label={`Citation ${index}`}>[{index}]</a> : null;
}

export default function ProcurementRecord() {
  const data = useLoaderData<typeof loader>();
  if (data instanceof Response) return null;
  const view = toProcurementRecordView(data);
  return <main className="procurement-record" id="main-content">
    <p className="procurement-breadcrumb">{view.copy.publicRecord} · {view.chainId}</p>
    <h1>{view.title}</h1>
    <p className="procurement-kicker">{view.kicker}</p>
    <ActionWindowView action={view.action} copy={view.copy} />
    <nav className="procurement-gate" aria-label="Gated procurement actions">
      <a href={view.gate.watch}>Watch this pursuit</a>{' · '}
      <a href={view.gate.alerts}>In-app alerts</a>{' · '}
      <a href={view.gate['organization-watch']}>Organization watch</a>{' · '}
      <a href={view.gate['brief-create']}>Create a cited brief</a>
    </nav>
    <section className="procurement-change" aria-labelledby="procurement-change-heading">
      <h2 id="procurement-change-heading">{view.copy.whatChanged}</h2>
      {view.latest
        ? <>
          <p>{view.latest.summary} · {view.latest.changedAt} <CitationLink index={view.latest.citation} /></p>
          {view.latest.before && view.latest.after && <p>{view.latest.before} → {view.latest.after} <CitationLink index={view.latest.citation} /></p>}
        </>
        : <p>{view.copy.noDeadline}</p>}
      {view.latest?.diffUnavailable && <p>{view.copy.diffUnavailable}</p>}
    </section>
    <WhoBlockView who={view.who} copy={view.copy} />
    <section className="procurement-timeline" aria-labelledby="procurement-timeline-heading">
      <h2 id="procurement-timeline-heading">{view.copy.amendments}</h2>
      <ol>
        {view.timeline.map((edition, index) => <li key={`${edition.amendment}-${index}`}>
          <time>{edition.date}</time>{' · '}{edition.amendment} · {edition.title} <CitationLink index={edition.citation} />
        </li>)}
      </ol>
    </section>
    <AwardHistoryView history={view} copy={view.copy} />
    <CoverageViewBlock coverage={view.coverage} copy={view.copy} />
    <CitationsView citations={view.citations} copy={view.copy} />
    <p className="procurement-source-line">{view.copy.sourceReceipts}: {view.coverage.sources.map(source => source.url).join(' · ')}</p>
  </main>;
}