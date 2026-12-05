import type { AwardHistory, CoverageView, WhoBlock } from '../../../src/procurement/view';

const roleLabel = (role: WhoBlock['roles'][number]) => role.label.en;

export function WhoBlockView({ block }: { block: WhoBlock }) {
  return <section className="procurement-who" aria-labelledby="procurement-who-heading">
    <h2 id="procurement-who-heading">Who</h2>
    <dl>
      {block.roles.map(role => <div key={role.role} className="procurement-who-row">
        <dt>{roleLabel(role)}</dt>
        <dd>
          {role.stated
            ? role.organizations.map(org => <span key={org.id}>{org.nameEn}{role.conflict ? ' (conflict)' : ''}</span>)
            : <span>{block.unstatedLabel.en}</span>}
        </dd>
      </div>)}
    </dl>
    {block.conflictCount > 0 && <p className="procurement-who-conflict">
      The published records disagree on a role. Both claims are shown; verify the contracting authority before you submit.
    </p>}
  </section>;
}

export function AwardHistoryView({ history }: { history: AwardHistory }) {
  return <section className="procurement-awards" aria-labelledby="procurement-awards-heading">
    <h2 id="procurement-awards-heading">Award history</h2>
    {history.awards.length === 0
      ? <p>No award notice is published for this chain.</p>
      : <ul>
        {history.awards.map(award => <li key={`${award.contractNumber}:${award.citation.recordId}`}>
          <strong>{award.contractNumber}</strong>
          {award.awardedAt && <span> · awarded {award.awardedAt}</span>}
          {award.amount != null && <span> · {award.currency ?? ''} {award.amount.toLocaleString('en-CA')}</span>}
          {award.dateAnomaly && <span> · award date is after the snapshot; verify the record</span>}
        </li>)}
      </ul>}
    {history.values.length > 0 && <p className="procurement-award-basis">
      Award-notice value; per contract; no cross-source total.
    </p>}
    <p className="procurement-contract-history">
      {history.contractHistory.note.en}
    </p>
    <p className="procurement-private-note">
      Proactive disclosure is private validation only and is not shown here.
    </p>
  </section>;
}

export function CoverageViewBlock({ coverage }: { coverage: CoverageView }) {
  return <section className="procurement-coverage" aria-labelledby="procurement-coverage-heading">
    <h2 id="procurement-coverage-heading">Sources and coverage</h2>
    <p>
      <strong>{coverage.state}</strong> · observed {coverage.asOf} · {coverage.ageHours} hours old
    </p>
    <p>Closing times are shown as published; the source does not state a time zone.</p>
    {coverage.partialFields.length > 0 && <p>Partial fields: {coverage.partialFields.join(', ')}.</p>}
    <details>
      <summary>Sources ({coverage.sourceDates.length})</summary>
      <ul>
        {coverage.sourceDates.map(source => <li key={source.sourceUrl}>
          {source.sourceUrl} · {source.observedAt} · {source.cadence}
        </li>)}
      </ul>
    </details>
    <p className="procurement-observation">
      {coverage.observation.note.en}
      {coverage.observation.removedByBuyer === false && coverage.observation.state === 'not-observed-in-import'
        ? ' Not observed is not removed.'
        : ''}
    </p>
  </section>;
}