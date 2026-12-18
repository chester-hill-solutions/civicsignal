import { useEffect, useRef, useState, type Ref } from 'react';
import type {
  ProcurementRecordView, RecordChangeView, RecordEvidenceView,
} from '../../../src/procurement/record-view';
import './procurement.css';

type EvidenceOpen = (index: number, opener: HTMLElement) => void;
type RecordCopy = ProcurementRecordView['copy'];

function CitationLink({ n, view, label, onEvidence }: {
  n: number | null; view: ProcurementRecordView; label?: string; onEvidence?: EvidenceOpen;
}) {
  if (!n) return null;
  const source = view.citations[n - 1]?.source;
  const evidence = view.evidence.find(item => item.citationIndex === n);
  const labelText = `${label ?? view.copy.citation} ${n}${source ? ': ' + source : ''}`;
  return <span className="proc-cite-group">
    <a className="proc-cite" href={`#citation-${n}`} aria-label={labelText}>[{n}]</a>
    {evidence && onEvidence && <button
      type="button"
      className="proc-evidence-open"
      data-evidence-id={evidence.evidenceId}
      data-citation-index={n}
      aria-haspopup="dialog"
      aria-label={`${view.copy.evidence} ${n}${source ? ': ' + source : ''}`}
      onClick={event => onEvidence(n, event.currentTarget)}
    >{view.copy.evidence}</button>}
  </span>;
}

type CopyState = 'idle' | 'copied' | 'failed';

function copyButtonLabel(copy: RecordCopy, state: CopyState): string {
  return state === 'copied' ? copy.copied : state === 'failed' ? copy.copyFailed : copy.copyCitation;
}

function CopyCitation({ view }: { view: ProcurementRecordView }) {
  const [copyState, setCopyState] = useState<CopyState>('idle');
  return <button
    className="proc-btn proc-btn--text"
    type="button"
    aria-live="polite"
    data-copy-state={copyState}
    onClick={async () => {
      try {
        await navigator.clipboard.writeText(window.location.href);
        setCopyState('copied');
      } catch {
        setCopyState('failed');
      }
    }}
  >{copyButtonLabel(view.copy, copyState)}</button>;
}

export function EvidencePanel({ evidence, copy, lang, onClose, closeRef }: {
  evidence: RecordEvidenceView;
  copy: RecordCopy;
  lang: ProcurementRecordView['lang'];
  onClose?: () => void;
  closeRef?: Ref<HTMLButtonElement>;
}) {
  const [copyState, setCopyState] = useState<CopyState>('idle');
  const gapNotes = [...new Map([
    ...evidence.gaps,
    ...evidence.supportedFacts.flatMap(fact => fact.gaps),
  ].map(gap => [gap.code, gap])).values()];

  async function copyCitation() {
    const base = typeof window === 'undefined'
      ? ''
      : `${window.location.origin}${window.location.pathname}${window.location.search}`;
    try {
      await navigator.clipboard.writeText(`${base}#citation-${evidence.citationIndex}`);
      setCopyState('copied');
    } catch {
      setCopyState('failed');
    }
  }

  return <article className="proc-evidence-panel" lang={lang} data-evidence-id={evidence.evidenceId} data-citation-index={evidence.citationIndex}>
    <header className="proc-evidence-head">
      <div>
        <p className="proc-evidence-kicker">{copy.evidenceKicker}</p>
        <h2 id="proc-evidence-title">{copy.evidence} [{evidence.citationIndex}] · {evidence.source}</h2>
        <p className="proc-evidence-record">{evidence.recordId}</p>
      </div>
      <button ref={closeRef} type="button" className="proc-evidence-close" onClick={onClose}>{copy.evidenceClose}</button>
    </header>
    <dl className="proc-evidence-list">
      <div><dt>{copy.evidenceSource}</dt><dd>{evidence.source}</dd></div>
      <div><dt>{copy.evidenceRecordId}</dt><dd className="proc-evidence-mono">{evidence.recordId}</dd></div>
      <div><dt>{copy.evidenceEdition}</dt><dd>
        {evidence.edition
          ? `${copy.evidenceEditionValue(evidence.edition.referenceNumber, evidence.edition.amendmentNumber)} · ${evidence.edition.publishedLabel}`
          : copy.evidenceEditionNone}
      </dd></div>
      <div><dt>{copy.evidenceSupportedFacts}</dt><dd>
        {evidence.supportedFacts.length === 0
          ? copy.evidenceNoFacts
          : <ul className="proc-evidence-fact-list">
            {evidence.supportedFacts.map(fact => <li key={fact.factId}>
              <span className="proc-evidence-fact-label">{fact.label}</span>
              {fact.derivationBasis && <span className="proc-evidence-fact-basis">{copy.evidenceDerivationBasis}: {fact.derivationBasis}</span>}
            </li>)}
          </ul>}
      </dd></div>
      <div><dt>{copy.evidenceFieldLocator}</dt><dd>{copy.fieldLocatorUnavailable}</dd></div>
      <div><dt>{copy.evidenceLanguage}</dt><dd>{evidence.language === 'fr' ? copy.languageFrench : copy.languageEnglish}</dd></div>
      {evidence.publishedAt && <div><dt>{copy.evidencePublished}</dt><dd>{evidence.publishedAt}</dd></div>}
      <div><dt>{copy.evidenceRetrieved}</dt><dd><time dateTime={evidence.retrievedIso}>{evidence.retrievedAt}</time></dd></div>
      {evidence.attribution && <div><dt>{copy.evidenceAttribution}</dt><dd>{evidence.attribution}</dd></div>}
      {evidence.licence && <div><dt>{copy.evidenceLicence}</dt><dd>{evidence.licence}</dd></div>}
      <div><dt>{copy.evidenceReceiptFile}</dt><dd><a className="proc-evidence-url" href={evidence.receiptUrl}>{evidence.receiptUrl}</a></dd></div>
      <div><dt>{copy.evidenceReceiptHash}</dt><dd className="proc-evidence-mono proc-evidence-hash">{evidence.receiptHash}</dd></div>
      <div><dt>{copy.evidenceReceiptBytes}</dt><dd>{evidence.receiptBytes}</dd></div>
      <div><dt>{copy.evidenceReceiptCadence}</dt><dd>{evidence.receiptCadence}</dd></div>
      <div><dt>{copy.evidenceOfficialUrl}</dt><dd><a className="proc-evidence-url" href={evidence.officialUrl}>{evidence.officialUrl}</a></dd></div>
    </dl>
    <section className="proc-evidence-gaps" aria-labelledby="proc-evidence-gaps-heading">
      <h3 id="proc-evidence-gaps-heading">{copy.evidenceGaps}</h3>
      <ul>{gapNotes.map(gap => <li key={gap.code}>{gap.note}</li>)}</ul>
    </section>
    <footer className="proc-evidence-actions">
      <button type="button" className="proc-evidence-copy" onClick={copyCitation} aria-live="polite" data-copy-state={copyState}>
        {copyState === 'copied' ? copy.copied : copyState === 'failed' ? copy.copyFailed : copy.copyEvidenceCitation}
      </button>
      <a className="proc-evidence-primary" href={evidence.officialUrl} target="_blank" rel="noopener noreferrer">{copy.openOfficialSource} ↗</a>
      <a className="proc-evidence-all" href="#proc-citations" onClick={onClose}>{copy.viewAllSources} ↓</a>
    </footer>
  </article>;
}

export function EvidenceDrawer({ open, evidence, copy, lang, onClose, returnFocus }: {
  open: boolean;
  evidence: RecordEvidenceView | null;
  copy: RecordCopy;
  lang: ProcurementRecordView['lang'];
  onClose: () => void;
  returnFocus?: HTMLElement | null;
}) {
  const dialogRef = useRef<HTMLDialogElement>(null);
  const closeRef = useRef<HTMLButtonElement>(null);
  const wasOpen = useRef(false);

  useEffect(() => {
    const dialog = dialogRef.current;
    if (!dialog) return;
    if (open && !dialog.open) {
      if (typeof dialog.showModal === 'function') dialog.showModal();
      closeRef.current?.focus();
    } else if (!open && dialog.open) {
      dialog.close();
    }
    wasOpen.current = open;
  }, [open]);

  function close() {
    const dialog = dialogRef.current;
    if (!dialog) { onClose(); return; }
    if (dialog.open) dialog.close();
    else onClose();
  }

  function closed() {
    onClose();
    if (wasOpen.current) returnFocus?.focus({ preventScroll: true });
    wasOpen.current = false;
  }

  return <dialog
    ref={dialogRef}
    className="proc-evidence-sheet"
    aria-labelledby="proc-evidence-title"
    data-proc-evidence-drawer
    onCancel={event => { event.preventDefault(); close(); }}
    onClick={event => { if (event.target === dialogRef.current) close(); }}
    onClose={closed}
  >
    {evidence && <EvidencePanel evidence={evidence} copy={copy} lang={lang} onClose={close} closeRef={closeRef} />}
  </dialog>;
}

function Provenance({ change }: { change: RecordChangeView | undefined }) {
  if (!change) return null;
  return <span className="proc-prov" data-provenance={change.provenance}>{change.provenanceLabel}</span>;
}

function DiffRow({ change, view, onEvidence }: { change: RecordChangeView; view: ProcurementRecordView; onEvidence: EvidenceOpen }) {
  const hasBeforeAfter = Boolean(change.before || change.after);
  const stacked = hasBeforeAfter && (change.field === 'title' || change.field === 'requirement');
  return <div className="proc-diff-row">
    <span className="proc-diff-dot"><span className={`proc-dot ${change.critical ? '' : 'proc-dot--hollow'}`} aria-hidden="true" /></span>
    <div className="proc-diff-label">
      <span className="proc-diff-field">
        {change.fieldLabel}
        <span className="proc-diff-class">{change.critical ? view.copy.bidCritical : view.copy.otherChange}</span>
      </span>
    </div>
    <div className="proc-diff-values">
      {stacked
        ? <div className="proc-diff-text">
          {change.before && <span className="proc-diff-before"><span className="visually-hidden">{view.copy.before} </span>{change.before}</span>}
          {change.after && <span className="proc-diff-after"><span className="visually-hidden">{view.copy.after} </span>{change.after}</span>}
        </div>
        : hasBeforeAfter
          ? <>
            {change.before && <span className="proc-before"><span className="visually-hidden">{view.copy.before} </span>{change.before}</span>}
            {change.before && change.after && <span className="proc-arrow" aria-hidden="true">→</span>}
            {change.after && <span className="proc-after"><span className="visually-hidden">{view.copy.after} </span>{change.after}</span>}
          </>
          : <span className="proc-diff-summary">{change.summary}</span>}
    </div>
    <div className="proc-diff-delta">
      {change.delta && <span>{change.delta}</span>}
      <span>{change.deltaLabel}</span>
    </div>
    <div className="proc-diff-cite"><CitationLink n={change.citation} view={view} onEvidence={onEvidence} /></div>
  </div>;
}

export function ProcurementRecordPage({ view }: { view: ProcurementRecordView }) {
  const { copy } = view;
  const [evidenceIndex, setEvidenceIndex] = useState<number | null>(null);
  const returnFocusRef = useRef<HTMLElement | null>(null);
  const selectedEvidence = evidenceIndex == null
    ? null
    : view.evidence.find(item => item.citationIndex === evidenceIndex) ?? null;
  const openEvidence: EvidenceOpen = (index, opener) => {
    returnFocusRef.current = opener;
    setEvidenceIndex(index);
  };
  const stateTone = view.coverage.stateKey === 'stale' ? 'proc-dot--warning'
    : view.coverage.stateKey === 'partial' ? 'proc-dot--warning' : '';
  const verdictTone = view.action.verdict === 'yes' ? ''
    : view.action.verdict === 'caution' ? 'proc-dot--warning'
      : view.action.verdict === 'no' ? 'proc-dot--danger' : 'proc-dot--muted';
  const latestChange = view.changes[0];
  const coverageCite = view.coverage.sources.find(source => source.citation)?.citation ?? null;

  return <div className="proc-record" lang={view.lang}>
    <div className="proc-meta">
      <a className="proc-back" href={view.backHref}>← {copy.backToProcurement}</a>
      <div className="proc-meta-right">
        <span className="proc-public">{copy.publicRecord}</span>
        <span aria-hidden="true">·</span>
        <a className={`proc-state-link ${view.coverage.stateKey === 'current' ? 'is-current' : ''}`} href="#proc-coverage">
          <span className={`proc-dot ${stateTone}`} aria-hidden="true" />
          {view.coverage.state}
        </a>
        <span>{copy.dataThrough} {view.coverage.asOf} · {copy.checked} {view.coverage.checked}</span>
      </div>
    </div>

    <div className="proc-grid">
      <section className="proc-identity" aria-labelledby="proc-record-title">
        <p className="proc-kicker">{view.kicker}</p>
        <h1 className="proc-title" id="proc-record-title">{view.title}</h1>
        <p className="proc-record-meta">
          <span>{view.stageLabel}</span>
          <span className="proc-meta-sep" aria-hidden="true">·</span>
          {view.publishedAt && <span>{copy.published} <time>{view.publishedAt}</time></span>}
          <span className="proc-meta-sep" aria-hidden="true">·</span>
          {view.changedAt && <span>{copy.changed} <time>{view.changedAt}</time></span>}
          <span className="proc-meta-sep" aria-hidden="true">·</span>
          <span>{copy.amendmentsCount(view.amendmentCount)}</span>
        </p>
      </section>

      <section className="proc-verdict" aria-labelledby="proc-action-heading">
        <h2 className="proc-eyebrow" id="proc-action-heading">{copy.actionHeading}</h2>
        <p className="proc-verdict-line">
          <span className={`proc-dot ${verdictTone}`} aria-hidden="true" />
          <span className="proc-verdict-text">{view.action.label} <CitationLink n={view.action.citation} view={view} onEvidence={openEvidence} /></span>
        </p>
        {view.action.deadlineDisplay
          ? <p className="proc-deadline">
            <span className="proc-deadline-label">{view.action.deadlineLabel}</span>
            <time>{view.action.deadlineDisplay}</time>
            <CitationLink n={view.action.citation} view={view} onEvidence={openEvidence} />
          </p>
          : <p className="proc-deadline">{copy.noDeadline}</p>}
        <p className="proc-tz"><span className="proc-tz-mark" aria-hidden="true">!</span><span>{view.action.timeZoneNote} <CitationLink n={view.action.citation} view={view} onEvidence={openEvidence} /></span></p>
        {view.action.caveats.length > 0 && <div className="proc-caveats">
          {view.action.caveats.map(caveat => <p key={caveat}>{caveat}</p>)}
        </div>}
        <div className="proc-watch-block" id="watch">
          {view.watched && <div className="proc-watched" role="status" data-procurement-watched="true">
            <p className="proc-watched-title">
              <span className="proc-watched-mark" aria-hidden="true">✓</span>
              <span>{copy.watchedTitle}{view.watched.workspaceName ? ' · ' + copy.watchedWorkspace(view.watched.workspaceName) : ''}</span>
            </p>
            <p className="proc-watched-note">{copy.watchedNote}</p>
            <div className="proc-watched-actions">
              <a className="proc-btn" href={view.watched.watchHref}>{copy.openWatch}</a>
              <a className="proc-btn proc-btn--primary" href={view.watched.briefHref} aria-label={copy.addToBriefLabel(view.title)}>{copy.addToBrief}</a>
            </div>
          </div>}
          <div className="proc-actions">
            <a className={`proc-btn ${view.watched ? '' : 'proc-btn--primary'}`} href={view.action.watchHref}><span className="proc-btn-full">{copy.watchThis}</span><span className="proc-btn-short">{copy.watchShort}</span></a>
            {view.action.officialUrl && <a className="proc-btn" href={view.action.officialUrl} target="_blank" rel="noreferrer"><span className="proc-btn-full">{view.action.officialLabel} ↗</span><span className="proc-btn-short">{copy.source} ↗</span></a>}
            <CopyCitation view={view} />
          </div>
        </div>
      </section>

      <section className="proc-change" id="proc-changes" aria-labelledby="proc-change-heading">
        <div className="proc-change-head">
          <h2 className="proc-eyebrow" id="proc-change-heading">{copy.whatChanged}</h2>
          {view.latest && <div className="proc-change-meta">
            <span><strong>{view.latest.changedAt}</strong></span>
            <Provenance change={latestChange} />
            <CitationLink n={view.latest.citation} view={view} onEvidence={openEvidence} />
          </div>}
        </div>
        {view.latest
          ? <>
            <p className="proc-action-sentence">{view.latest.consequence}</p>
            <div className="proc-diff">
              {view.changes.map(change => <DiffRow key={change.id} change={change} view={view} onEvidence={openEvidence} />)}
            </div>
            {view.latest.diffUnavailable && <p className="proc-statebox">{copy.diffUnavailable}</p>}
            <div className="proc-change-foot">
              <a href="#proc-amendments">{copy.viewAllChanges(view.amendmentCount)} ↓</a>
              <details>
                <summary>{copy.classify}</summary>
                <p>{copy.classifyBody}</p>
              </details>
            </div>
          </>
          : <p className="proc-empty">{copy.noChanges}</p>}
      </section>

        <p className="proc-compact-who">
          {view.who.map((role, index) => <span key={role.role}>
            {index > 0 && <span aria-hidden="true"> · </span>}
            {role.stated
              ? <><strong>{role.organizations.map(org => org.name).join(', ')}</strong> ({role.label.toLowerCase()})</>
              : <>{role.label}: {copy.notStated}</>}
          </span>)}
          <CitationLink n={view.who.flatMap(role => role.organizations).find(org => org.citation)?.citation ?? null} view={view} onEvidence={openEvidence} />
        </p>
      <section className="proc-timeline" id="proc-amendments" aria-labelledby="proc-timeline-heading">
        <div className="proc-section-head">
          <h2 id="proc-timeline-heading">{copy.amendments} <span className="proc-section-note">· {view.timeline.length}</span></h2>
          <span className="proc-section-note">{view.publishedAt ? copy.published + ' ' + view.publishedAt : ''}</span>
        </div>
        <ol className="proc-timeline-list">
          {view.timeline.map(edition => <li className="proc-tl-node" key={edition.amendment + ':' + edition.date}>
            <time className="proc-tl-date">{edition.date}</time>
            <span className="proc-tl-marker" aria-hidden="true"><span className="proc-dot proc-dot--big" /></span>
            <div className="proc-tl-body">
              <p className="proc-tl-line">
                <strong>{edition.amendment === '000' ? copy.noticePublished : `${copy.amendment} ${edition.amendment}`}</strong>
                <span>·</span>
                <span>{edition.title}</span>
              </p>
              {edition.closingAt && <p className="proc-tl-sub">{copy.closing}: {edition.closingAt}</p>}
            </div>
            <span className="proc-tl-cite"><CitationLink n={edition.citation} view={view} onEvidence={openEvidence} /></span>
          </li>)}
        </ol>
      </section>

      <aside className="proc-rail" aria-label={copy.publicRecord}>
      <div className="proc-actby">
        <div className="proc-rail-head"><h2>{copy.actBy}</h2></div>
        <div className="proc-actby-list">
          <div className="proc-actby-row">
            <span className="proc-actby-label">{view.action.deadlineLabel ?? copy.actBy}</span>
            <span className="proc-actby-value">
              {view.action.deadlineDisplay ?? copy.noDeadline}
            </span>
          </div>
        </div>
        <p className="proc-actby-note"><span className="proc-tz-mark" aria-hidden="true">!</span><span><strong>{copy.timeZone}:</strong> {copy.timeZoneNote}</span></p>
      </div>

      <section className="proc-who" id="proc-who" aria-labelledby="proc-who-heading">
        <div className="proc-rail-head"><h2 id="proc-who-heading">{copy.who}</h2><span>{view.who.length}</span></div>
        <dl className="proc-who-list">
          {view.who.map(role => <div className="proc-who-row" key={role.role}>
            <dt>{role.label}</dt>
            <dd>
              {role.stated
                ? role.organizations.map((org, index) => <span key={role.role + ':' + org.name + ':' + index}>{org.name} <CitationLink n={org.citation} view={view} onEvidence={openEvidence} /></span>)
                : <span className="proc-who-roles">{copy.notStated} <CitationLink n={view.action.citation} view={view} onEvidence={openEvidence} /></span>}
            </dd>
          </div>)}
        </dl>
        {view.who.some(role => role.conflict) && <p className="proc-conflict"><strong>{copy.conflictTag}:</strong> {copy.conflict}</p>}
      </section>

      <div className="proc-railcov">
        <div className="proc-rail-head"><h2>{copy.coverage}</h2></div>
        <p className="proc-railstatus"><span className={`proc-dot ${stateTone}`} aria-hidden="true" /><span><strong>{view.coverage.state}</strong> · {copy.dataThrough} {view.coverage.asOf}</span></p>
        <p className="proc-railmeta">{view.coverage.age}<br />{copy.checked} {view.coverage.checked}<br />{view.coverage.partialFields.length ? copy.partialFields + ': ' + view.coverage.partialFields.map(field => field.field).join(', ') : copy.states.current}</p>
        <a className="proc-actby-link" href="#proc-citations">{copy.citations} ({view.citations.length}) ↓</a>
      </div>

      </aside>

      <section className="proc-award" id="proc-award" aria-labelledby="proc-award-heading">
        <div className="proc-section-head"><h2 id="proc-award-heading">{copy.awards}</h2></div>
        {view.awards.length === 0
          ? <p className="proc-award-empty">{copy.noAwards} <CitationLink n={view.action.citation} view={view} onEvidence={openEvidence} /></p>
          : <ul className="proc-award-list">
            {view.awards.map(award => <li className="proc-award-row" key={award.contractNumber + ':' + (award.citation ?? '')}>
              <div>
                <strong>{award.contractNumber}</strong>
                <p className="proc-award-meta">
                  {award.awardedAt && <span>{award.awardedAt}</span>}
                  {award.dateAnomaly && <span>{copy.dateAnomaly}</span>}
                </p>
              </div>
              <div className="proc-award-value">
                {award.amount}
                <CitationLink n={award.citation} view={view} onEvidence={openEvidence} />
              </div>
            </li>)}
          </ul>}
        {view.awardValues.length > 0 && <div className="proc-award-meta">
          {view.awardValues.map(value => <span key={value.currency}>
            <strong>{value.amount}</strong> · {copy.contracts(value.contractCount)} <CitationLink n={value.citation} view={view} onEvidence={openEvidence} />
          </span>)}
        </div>}
        <p className="proc-money-rule">{view.moneyRule}</p>
        <div className="proc-contract-state">
          <span className={`proc-dot ${view.contractState === 'connected' ? '' : 'proc-dot--hollow'}`} aria-hidden="true" />
          <strong>{view.contractState === 'connected' ? copy.connected : copy.notConnected}</strong>
          <span>{view.contractState === 'connected' ? '' : copy.noContractHistory}</span>
        </div>
        {view.factGaps.filter(fact => fact.kind === 'contract-history-state').flatMap(fact => fact.gaps.map(gap => (
          <p className="proc-money-rule" key={fact.factId + ':' + gap.code}>{gap.note}</p>
        )))}
        {view.contractRows.length > 0 && <ul className="proc-award-list">
          {view.contractRows.map(row => <li className="proc-award-row" key={row.contractNumber}>
            <div><strong>{row.contractNumber}</strong><p className="proc-award-meta">{row.title} · {row.retrievalDate}</p></div>
            <a className="proc-source-open" href={row.url}>{copy.viewSource} ↗</a>
          </li>)}
        </ul>}
        <p className="proc-money-rule">{view.awardNote}</p>
      </section>

      <section className="proc-coverage" id="proc-coverage" aria-labelledby="proc-coverage-heading">
        <div className="proc-section-head"><h2 id="proc-coverage-heading">{copy.coverage}</h2><span className="proc-section-note">{copy.checked} {view.coverage.checked}</span></div>
        <div className="proc-freshness">
          <span className={`proc-state ${view.coverage.stateKey === 'stale' ? 'is-warning' : ''}`}><span className={`proc-dot ${stateTone}`} aria-hidden="true" />{view.coverage.state}</span>
          <span className="proc-dates">{copy.dataThrough} {view.coverage.asOf} · {copy.sourceDates} {view.coverage.sourceDates} · {copy.checked} {view.coverage.checked} <CitationLink n={coverageCite} view={view} onEvidence={openEvidence} /></span>
          <span className="proc-age">{view.coverage.age}. {view.coverage.stateKey === 'stale' ? copy.staleReason : ''}</span>
        </div>
        <div className="proc-data-notes">
          <div className="proc-data-note">
            <span className="proc-note-label"><span className="proc-tz-mark" aria-hidden="true">!</span>{copy.timeZone}</span>
            <p className="proc-note-body">{view.coverage.timeZone} <CitationLink n={coverageCite} view={view} onEvidence={openEvidence} /></p>
          </div>
          <div className="proc-data-note">
            <span className="proc-note-label"><span className={`proc-dot ${view.coverage.observationState === 'observed' ? 'proc-dot--muted' : 'proc-dot--warning'}`} aria-hidden="true" />{copy.notObserved}</span>
            <p className="proc-note-body">{copy.notObservedRule} <CitationLink n={coverageCite} view={view} onEvidence={openEvidence} /></p>
          </div>
        </div>
        <p className="proc-observation"><span className="proc-label">{copy.observation}</span>{view.coverage.observation} <CitationLink n={coverageCite} view={view} onEvidence={openEvidence} /></p>
        {view.coverage.partialFields.length > 0 && <div className="proc-partial">
          {view.coverage.partialFields.map(field => <p key={field.field}>
            <strong>{field.field}</strong> · {field.source} · {field.covered}/{field.total}. {field.note}
          </p>)}
        </div>}
        {view.evidenceGaps.length > 0 && <div className="proc-evidence-gap-summary" id="proc-evidence-gaps">
          <h3>{copy.knownGaps}</h3>
          <ul>
            {view.evidenceGaps.map(gap => <li key={gap.code}>
              <p>{gap.note}</p>
              <p className="proc-evidence-gap-kinds">{copy.gapAppliesTo}: {gap.factKinds.join(', ')}</p>
            </li>)}
          </ul>
        </div>}
        <details className="proc-receipts">
          <summary>{view.coverage.sourceHeading} ({view.coverage.sources.length})</summary>
          <ul>
            {view.coverage.sources.map(source => <li key={source.url + source.observed}>
              <span>{source.url}</span><span>{source.observed} · {source.cadence} <CitationLink n={source.citation} view={view} onEvidence={openEvidence} /></span>
            </li>)}
          </ul>
        </details>
        {view.coverage.notes.length > 0 && <div className="proc-coverage-notes">
          {view.coverage.notes.map(note => <p key={note}>{note}</p>)}
        </div>}
      </section>

      <section className="proc-sources" id="proc-citations" aria-labelledby="proc-citations-heading">
        <div className="proc-section-head"><h2 id="proc-citations-heading">{copy.citations}</h2><span className="proc-section-note">{copy.records(view.citations.length)}</span></div>
        <ol className="proc-source-list">
          {view.citations.map(citation => <li className="proc-source" id={`citation-${citation.index}`} key={citation.index}>
            <span className="proc-source-num">[{citation.index}]</span>
            <div className="proc-source-main">
              <p className="proc-source-title">{citation.source}<span>{citation.recordId}</span></p>
              <p className="proc-source-meta">
                <time>{citation.date}</time> · {citation.language === 'fr' ? 'FR' : 'EN'}
                {citation.usedFor.length > 0 && <> · <span className="proc-used">{copy.usedFor}: {citation.usedFor.join(', ')}</span></>}
              </p>
              {citation.attribution && citation.licence && citation.retrievalDate && <p className="proc-source-meta">{citation.attribution} · {citation.licence} · {view.lang === 'fr' ? 'Consulté le' : 'Retrieved'} {citation.retrievalDate}</p>}
              {citation.receiptUrl && <p className="proc-source-meta">
                {view.copy.sourceFile}: <a href={citation.receiptUrl}>{citation.receiptUrl}</a>
                {citation.receiptHash && <> · SHA-256 {citation.receiptHash}</>}
              </p>}
              {citation.evidenceGap && <p className="proc-source-meta">{citation.evidenceGap}</p>}
              <a className="proc-source-url" href={citation.url}>{citation.url}</a>
              {citation.evidenceId && <button
                type="button"
                className="proc-evidence-open proc-source-evidence"
                data-evidence-id={citation.evidenceId}
                data-citation-index={citation.index}
                aria-haspopup="dialog"
                aria-label={`${copy.evidence} ${citation.index}: ${citation.source}`}
                onClick={event => openEvidence(citation.index, event.currentTarget)}
              >{copy.evidence}</button>}
            </div>
            <a className="proc-source-open" href={citation.url}
              aria-label={`${copy.viewSource}: ${citation.source} ${citation.recordId}`}>{copy.viewSource} ↗</a>
          </li>)}
        </ol>
      </section>

      <footer className="proc-foot">
        <p>{copy.knownGap}</p>
        <p>{copy.publicRecord}. {view.citations.length} {copy.citations.toLowerCase()}.</p>
      </footer>
    </div>
    <EvidenceDrawer
      open={selectedEvidence !== null}
      evidence={selectedEvidence}
      copy={copy}
      lang={view.lang}
      onClose={() => setEvidenceIndex(null)}
      returnFocus={returnFocusRef.current}
    />
  </div>;
}
