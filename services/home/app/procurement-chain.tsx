import type { ProcurementRecordView } from '../../../src/procurement/record-view';

type Copy = ProcurementRecordView['copy'];

function CitationLink({ index }: { index: number | null }) {
  return index ? <a href={`#citation-${index}`} aria-label={`Citation ${index}`}>[{index}]</a> : null;
}

export function ActionWindowView({ action, copy }: { action: ProcurementRecordView['action']; copy: Copy }) {
  return <section aria-labelledby="procurement-action-heading">
    <h2 id="procurement-action-heading">{copy.actionHeading}</h2>
    <p><strong>{action.label}</strong> <CitationLink index={action.citation} /></p>
    {action.deadline
      ? <p>{action.deadlineLabel}: <time>{action.deadline}</time> <CitationLink index={action.citation} /></p>
      : <p>{copy.noDeadline} <CitationLink index={action.citation} /></p>}
    <p>{action.timeZoneNote}</p>
  </section>;
}

export function WhoBlockView({ who, copy }: { who: ProcurementRecordView['who']; copy: Copy }) {
  return <section aria-labelledby="procurement-who-heading">
    <h2 id="procurement-who-heading">{copy.who}</h2>
    <dl>
      {who.map(role => <div key={role.role}>
        <dt>{role.label}</dt>
        <dd>
          {role.stated
            ? role.organizations.map((org, index) => <span key={`${role.role}:${org.name}:${index}`}>
              {org.name} <CitationLink index={org.citation} />
            </span>)
            : <span>{copy.notStated}</span>}
        </dd>
      </div>)}
    </dl>
    {who.some(role => role.conflict) && <p>{copy.conflict}</p>}
  </section>;
}

export function AwardHistoryView({ history, copy }: {
  history: Pick<ProcurementRecordView, 'awards' | 'awardValues' | 'awardNote'>; copy: Copy;
}) {
  return <section aria-labelledby="procurement-awards-heading">
    <h2 id="procurement-awards-heading">{copy.awards}</h2>
    {history.awards.length === 0
      ? <p>{copy.noAwards}</p>
      : <ul>
        {history.awards.map(award => <li key={award.contractNumber + ':' + (award.citation ?? '')}>
          <strong>{award.contractNumber}</strong>
          {award.awardedAt && <span> · {award.awardedAt}</span>}
          {award.amount && <span> · {award.amount}</span>}
          <CitationLink index={award.citation} />
          {award.dateAnomaly && <span> · {copy.dateAnomaly}</span>}
        </li>)}
      </ul>}
    {history.awardValues.length > 0 && <p>
      {history.awardValues.map(value => <span key={value.currency}>{value.currency} {value.amount} <CitationLink index={value.citation} /></span>)}
    </p>}
    <p>{history.awardNote}</p>
    <p>{copy.privateNote}</p>
  </section>;
}

export function CoverageViewBlock({ coverage, copy }: { coverage: ProcurementRecordView['coverage']; copy: Copy }) {
  return <section aria-labelledby="procurement-coverage-heading">
    <h2 id="procurement-coverage-heading">{copy.coverage}</h2>
    <p><strong>{coverage.state}</strong> · {coverage.asOf} · {coverage.age}</p>
    <p>{coverage.timeZone}</p>
    {coverage.partialFields.length > 0 && <p>{copy.fields['end-user']}: {coverage.partialFields.join(', ')}.</p>}
    <details>
      <summary>{coverage.sourceHeading} ({coverage.sources.length})</summary>
      <ul>
        {coverage.sources.map(source => <li key={source.url}>{source.url} · {source.observed} · {source.cadence}</li>)}
      </ul>
    </details>
    <p>{coverage.observation}</p>
  </section>;
}

export function CitationsView({ citations, copy }: { citations: ProcurementRecordView['citations']; copy: Copy }) {
  return <section aria-labelledby="procurement-citations-heading">
    <h2 id="procurement-citations-heading">{copy.citations}</h2>
    <ol>
      {citations.map(citation => <li key={citation.index} id={`citation-${citation.index}`}>
        <span>{citation.source}</span> · <span>{citation.recordId}</span> · <time>{citation.date}</time> · <span>{citation.language.toUpperCase()}</span> ·{' '}
        <a href={citation.url}>{citation.url}</a>
      </li>)}
    </ol>
  </section>;
}