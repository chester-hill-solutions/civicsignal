import { useLoaderData } from 'react-router';
import { AwardHistoryView, CoverageViewBlock, WhoBlockView } from '../procurement-chain';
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

export default function ProcurementRecord() {
  const data = useLoaderData<typeof loader>();
  if (data instanceof Response) return null;
  const { page, who, awardHistory, coverage } = data;
  const latest = page.changePanel.latest;
  return <main className="procurement-record" id="main-content">
    <p className="procurement-breadcrumb">Public record · {page.chain.chainId}</p>
    <h1>{page.chain.title.en}</h1>
    <p className="procurement-action-verdict"><strong>{page.actionVerdict.label.en}</strong></p>
    <section className="procurement-change" aria-labelledby="procurement-change-heading">
      <h2 id="procurement-change-heading">What changed</h2>
      {latest
        ? <>
          <p>{latest.summary.en} · {latest.changedAt}</p>
          {latest.kind === 'closing-date' && latest.before && latest.after && <p>
            {latest.before.en} → {latest.after.en}
          </p>}
        </>
        : <p>{page.changePanel.empty.en}</p>}
      <p>{page.changePanel.state === 'amendment-arrived-diff-unavailable'
        ? 'An amendment arrived; a field-level diff is unavailable. Check the official amendment.'
        : 'Field-level changes carry their source citation.'}</p>
    </section>
    <WhoBlockView block={who} />
    <section className="procurement-timeline" aria-labelledby="procurement-timeline-heading">
      <h2 id="procurement-timeline-heading">Amendments</h2>
      <ol>
        {page.timeline.map(edition => <li key={edition.referenceNumber + '~' + edition.amendmentNumber}>
          <time dateTime={edition.publishedAt}>{edition.publishedAt}</time>
          {' · '}{edition.amendmentNumber} · {edition.titleEn}
        </li>)}
      </ol>
    </section>
    <AwardHistoryView history={awardHistory} />
    <CoverageViewBlock coverage={coverage} />
  </main>;
}
