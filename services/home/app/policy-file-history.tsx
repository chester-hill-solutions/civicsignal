import { Fragment, useEffect } from 'react';
import { Empty, EmptyDescription, EmptyHeader, EmptyTitle } from '../components/ui/empty';
import { Button, buttonVariants } from '../components/ui/button';
import { Link, useFetcher, useLocation, useNavigation } from 'react-router';
import type { PolicyFileEvent, PolicyFileEventJson, PolicyFileEventMatchObservation, PolicyFileEventPage, PolicyFileEventPageCursor } from '../../../src/web/policy-file-events.server';
import { formatDate, formatDateTime, historyCopy, historyEventKindLabel, historyMatchReasonLabel, historyPrecisionLabel } from './policy-file-feed-copy';
import { PolicyFileWorkflow } from './policy-file-workflow';
import { policyEventWorkflowKey, type PolicyEventWorkflowState, type PolicyWorkflowMember, type PolicyWorkflowReadResult } from '../../../src/web/policy-file-workflow';

type Language = 'en' | 'fr';

type HistoryReadResult =
  | { state: 'success'; insertedCount: number; positionCount: number }
  | { state: 'invalid' | 'stale' | 'unavailable' };

type HistoryLoadState = 'ready' | 'invalid-cursor' | 'unavailable';

function safeCitation(value: string | null | undefined) {
  if (!value) return null;
  try {
    const url = new URL(value);
    return url.protocol === 'https:' ? url.href : null;
  } catch {
    return null;
  }
}

type HistoryText = typeof historyCopy.en;
type ComparisonState = 'changed' | 'added' | 'removed' | 'unchanged';
type ComparisonRow = {
  path: string[];
  before: PolicyFileEventJson | undefined;
  after: PolicyFileEventJson | undefined;
  state: ComparisonState;
};
type FlatEntry = { path: string[]; value: PolicyFileEventJson };

function isJsonObject(value: PolicyFileEventJson): value is Record<string, PolicyFileEventJson> {
  return value !== null && typeof value === 'object' && !Array.isArray(value);
}

function flattenJson(value: PolicyFileEventJson, path: string[] = [], entries: Map<string, FlatEntry> = new Map()): Map<string, FlatEntry> {
  if (isJsonObject(value)) {
    const keys = Object.keys(value).sort();
    if (keys.length === 0) {
      entries.set(JSON.stringify(path), { path, value });
      return entries;
    }
    for (const key of keys) {
      const child = value[key];
      if (child !== undefined) flattenJson(child, [...path, key], entries);
    }
    return entries;
  }
  entries.set(JSON.stringify(path), { path, value });
  return entries;
}

function canonicalLeaf(value: PolicyFileEventJson): string {
  if (Array.isArray(value)) return `[${value.map(canonicalLeaf).join(',')}]`;
  if (isJsonObject(value)) return `{${Object.keys(value).sort().map(key => `${JSON.stringify(key)}:${canonicalLeaf(value[key] ?? null)}`).join(',')}}`;
  return JSON.stringify(value);
}

function comparisonRows(before: PolicyFileEventJson, after: PolicyFileEventJson): ComparisonRow[] {
  const beforeEntries = flattenJson(before);
  const afterEntries = flattenJson(after);
  const keys = [...new Set([...beforeEntries.keys(), ...afterEntries.keys()])];
  return keys.map(key => {
    const left = beforeEntries.get(key);
    const right = afterEntries.get(key);
    const state: ComparisonState = left && right
      ? (canonicalLeaf(left.value) === canonicalLeaf(right.value) ? 'unchanged' : 'changed')
      : left ? 'removed' : 'added';
    return { path: left?.path ?? right?.path ?? [], before: left?.value, after: right?.value, state };
  });
}

function fieldLabel(path: string[], fallback: string) {
  if (path.length === 0) return fallback;
  return path.map(segment => {
    const words = segment.replace(/([a-z0-9])([A-Z])/gu, '$1 $2').replace(/[_-]+/gu, ' ').trim().toLowerCase();
    return words ? words.charAt(0).toUpperCase() + words.slice(1) : segment;
  }).join(' › ');
}

function displayJsonValue(value: PolicyFileEventJson | undefined, t: HistoryText): string {
  if (value === undefined) return t.unavailableSide;
  if (value === null) return t.nullValue;
  if (typeof value === 'string') return value.length === 0 ? t.emptyValue : value;
  if (typeof value === 'number') return String(value);
  if (typeof value === 'boolean') return value ? t.yes : t.no;
  if (Array.isArray(value)) {
    return value.length === 0 ? t.emptyValue : value.map(item => displayJsonValue(item, t)).join(', ');
  }
  const keys = Object.keys(value).sort();
  if (keys.length === 0) return t.emptyValue;
  return keys.map(key => `${fieldLabel([key], key)}: ${displayJsonValue(value[key] ?? null, t)}`).join('; ');
}

export const historyComparisonCopy = {
  en: {
    inlineRemoved: 'Removed text',
    inlineAdded: 'Added text',
    scrollableValue: 'Scrollable full value',
  },
  fr: {
    inlineRemoved: 'Texte retiré',
    inlineAdded: 'Texte ajouté',
    scrollableValue: 'Valeur complète défilable',
  },
} as const;

const comparisonExpectedPreviousKinds: readonly PolicyFileEvent['eventKind'][] = [
  'corrected', 'changed', 'translated', 'removed', 'withdrawn', 'status-change',
];
const maxInlineDiffLength = 2000;
const maxLcsCells = 120_000;
const wordTokenPattern = /[\p{L}\p{N}]+|\s+|[^\s\p{L}\p{N}]+/gu;

type TextDiffSegment = { kind: 'same' | 'removed' | 'added'; text: string };

function tokenizeText(value: string): string[] {
  return value.match(wordTokenPattern) ?? [];
}

function mergeDiffSegments(segments: TextDiffSegment[]): TextDiffSegment[] {
  const merged: TextDiffSegment[] = [];
  for (const segment of segments) {
    const last = merged[merged.length - 1];
    if (last && last.kind === segment.kind) last.text += segment.text;
    else merged.push({ ...segment });
  }
  return merged;
}

function lcsDiff(before: string[], after: string[]): TextDiffSegment[] {
  const width = after.length + 1;
  const table = new Int32Array((before.length + 1) * width);
  for (let row = 1; row <= before.length; row++) {
    for (let column = 1; column <= after.length; column++) {
      const index = row * width + column;
      table[index] = before[row - 1] === after[column - 1]
        ? (table[(row - 1) * width + column - 1] ?? 0) + 1
        : Math.max(table[(row - 1) * width + column] ?? 0, table[row * width + column - 1] ?? 0);
    }
  }
  const middle: TextDiffSegment[] = [];
  let row = before.length;
  let column = after.length;
  while (row > 0 || column > 0) {
    if (row > 0 && column > 0 && before[row - 1] === after[column - 1]) {
      middle.push({ kind: 'same', text: String(before[row - 1]) });
      row--;
      column--;
    } else if (row > 0 && (column === 0 || (table[(row - 1) * width + column] ?? 0) >= (table[row * width + column - 1] ?? 0))) {
      middle.push({ kind: 'removed', text: String(before[row - 1]) });
      row--;
    } else {
      middle.push({ kind: 'added', text: String(after[column - 1]) });
      column--;
    }
  }
  return middle.reverse();
}

function tokenDiff(beforeTokens: string[], afterTokens: string[]): TextDiffSegment[] {
  let prefix = 0;
  while (prefix < beforeTokens.length && prefix < afterTokens.length && beforeTokens[prefix] === afterTokens[prefix]) prefix++;
  let beforeEnd = beforeTokens.length;
  let afterEnd = afterTokens.length;
  while (beforeEnd > prefix && afterEnd > prefix && beforeTokens[beforeEnd - 1] === afterTokens[afterEnd - 1]) {
    beforeEnd--;
    afterEnd--;
  }
  const ops: TextDiffSegment[] = beforeTokens.slice(0, prefix).map(text => ({ kind: 'same' as const, text }));
  const beforeMiddle = beforeTokens.slice(prefix, beforeEnd);
  const afterMiddle = afterTokens.slice(prefix, afterEnd);
  if (beforeMiddle.length > 0 || afterMiddle.length > 0) {
    if (beforeMiddle.length * afterMiddle.length <= maxLcsCells) {
      ops.push(...lcsDiff(beforeMiddle, afterMiddle));
    } else {
      ops.push(...beforeMiddle.map(text => ({ kind: 'removed' as const, text })));
      ops.push(...afterMiddle.map(text => ({ kind: 'added' as const, text })));
    }
  }
  ops.push(...beforeTokens.slice(beforeEnd).map(text => ({ kind: 'same' as const, text })));
  return mergeDiffSegments(ops);
}

function sideDiffSegments(segments: TextDiffSegment[], side: 'before' | 'after'): TextDiffSegment[] {
  const changedKind = side === 'before' ? 'removed' : 'added';
  return mergeDiffSegments(segments.filter(segment => segment.kind === 'same' || segment.kind === changedKind));
}

function stringDiffSegments(before: PolicyFileEventJson | undefined, after: PolicyFileEventJson | undefined) {
  if (typeof before !== 'string' || typeof after !== 'string') return null;
  if (before.length > maxInlineDiffLength || after.length > maxInlineDiffLength) return null;
  const ops = tokenDiff(tokenizeText(before), tokenizeText(after));
  return { before: sideDiffSegments(ops, 'before'), after: sideDiffSegments(ops, 'after') };
}

export function policyFileEventPositionFromHash(hash: string): number | null {
  const match = /^#policy-file-event-(\d+)$/u.exec(hash);
  if (!match) return null;
  const position = Number(match[1]);
  return Number.isSafeInteger(position) && position > 0 ? position : null;
}

function sourceDate(value: PolicyFileEvent['published'], language: Language, field: 'published' | 'effective' | 'eventDate') {
  const t = historyCopy[language];
  const display = value
    ? value.precision === 'instant'
      ? formatDateTime(value.value, language, value.timezone)
      : formatDate(value.value, language)
    : null;
  return <>
    <dt>{t[field]}</dt>
    <dd>{value ? <>
      <time dateTime={value.value}>{display}</time>
      <span className="muted"> · {t.precision(historyPrecisionLabel(value.precision, language), value.timezone)}</span>
    </> : '—'}</dd>
  </>;
}

function jsonText(value: unknown) {
  return JSON.stringify(value, null, 2);
}

function PlainDiffText({ value, t, language, sourceLang }: {
  value: PolicyFileEventJson | undefined;
  t: HistoryText;
  language: Language;
  sourceLang: Language | undefined;
}) {
  const c = historyComparisonCopy[language];
  const text = displayJsonValue(value, t);
  if (text.length > maxInlineDiffLength) {
    return <span className="policy-file-history-diff-text policy-file-history-diff-text--long" lang={sourceLang}
      tabIndex={0} role="group" aria-label={c.scrollableValue}>{text}</span>;
  }
  return <span className="policy-file-history-diff-text" lang={sourceLang}>{text}</span>;
}

function InlineDiffText({ segments, side, t, language, sourceLang }: {
  segments: TextDiffSegment[];
  side: 'before' | 'after';
  t: HistoryText;
  language: Language;
  sourceLang: Language | undefined;
}) {
  const c = historyComparisonCopy[language];
  const markedKind = side === 'before' ? 'removed' : 'added';
  const label = side === 'before' ? c.inlineRemoved : c.inlineAdded;
  const text = segments.map(segment => segment.text).join('');
  return <span className="policy-file-history-diff-text" lang={sourceLang}>
    {text.length === 0 ? t.emptyValue : segments.map((segment, index) => {
      if (segment.kind !== markedKind) return <Fragment key={index}>{segment.text}</Fragment>;
      return side === 'before'
        ? <del key={index} className="policy-file-history-diff-mark policy-file-history-diff-mark--removed">
          <span className="sr-only">{label}: </span>{segment.text}
        </del>
        : <ins key={index} className="policy-file-history-diff-mark policy-file-history-diff-mark--added">
          <span className="sr-only">{label}: </span>{segment.text}
        </ins>;
    })}
  </span>;
}

function ComparisonSide({ side, label, value, diff, t, language, sourceLang }: {
  side: 'before' | 'after';
  label: string;
  value: PolicyFileEventJson | undefined;
  diff?: TextDiffSegment[];
  t: HistoryText;
  language: Language;
  sourceLang: Language | undefined;
}) {
  const className = `policy-file-history-diff-side ${side === 'before' ? 'policy-file-history-diff-before' : 'policy-file-history-diff-after'}`;
  const content = <>
    <span className="policy-file-history-diff-label">{label}</span>
    {diff
      ? <InlineDiffText segments={diff} side={side} t={t} language={language} sourceLang={sourceLang} />
      : <PlainDiffText value={value} t={t} language={language} sourceLang={sourceLang} />}
  </>;
  return side === 'before'
    ? <del className={className}>{content}</del>
    : <ins className={className}>{content}</ins>;
}

function HistoryComparison({ event, language, citation }: {
  event: PolicyFileEvent;
  language: Language;
  citation: string | null;
}) {
  const t = historyCopy[language];
  const before = event.before ?? null;
  const after = event.after ?? null;
  const headingId = `policy-file-comparison-${event.position}`;
  const sourceLang = event.language === 'en' || event.language === 'fr' ? event.language : undefined;
  const officialLink = citation && <p><a href={citation} data-slot="button"
    className={buttonVariants({ variant: 'outline', size: 'touch', className: 'policy-file-history-action' })}>{t.viewOfficialSource}</a></p>;
  if (before === null) {
    if (after === null) {
      const expectedPrevious = comparisonExpectedPreviousKinds.includes(event.eventKind);
      return <section className="policy-file-history-comparison" aria-labelledby={headingId}
        data-event-kind={event.eventKind} data-source-language={event.language}>
        <h4 id={headingId}>{t.comparison}</h4>
        <div className="policy-file-history-comparison-unavailable"
          data-comparison-state={expectedPrevious ? 'unavailable' : 'not-available'}>
          <p className="policy-file-history-comparison-notice">{expectedPrevious ? t.comparisonUnavailable : t.unavailableSide}</p>
          {officialLink}
        </div>
      </section>;
    }
    const afterEntries = [...flattenJson(after).values()];
    return <section className="policy-file-history-comparison" aria-labelledby={headingId}
      data-event-kind={event.eventKind} data-source-language={event.language}
      data-comparison-state="missing-previous">
      <h4 id={headingId}>{t.comparison}</h4>
      <div className="policy-file-history-comparison-unavailable">
        <p className="policy-file-history-comparison-notice">{t.comparisonUnavailable}</p>
        {officialLink}
        <div className="policy-file-history-current">
          <h5>{t.after}</h5>
          <dl className="policy-file-history-diff">
            {afterEntries.map(entry => <div key={JSON.stringify(entry.path)} className="policy-file-history-diff-row">
              <dt>{fieldLabel(entry.path, t.comparisonValueField)}</dt>
              <dd className="policy-file-history-diff-values">
                <PlainDiffText value={entry.value} t={t} language={language} sourceLang={sourceLang} />
              </dd>
            </div>)}
          </dl>
        </div>
      </div>
    </section>;
  }
  if (after === null) {
    const removedRows: ComparisonRow[] = [...flattenJson(before).values()]
      .map(entry => ({ path: entry.path, before: entry.value, after: undefined, state: 'removed' as const }));
    return <section className="policy-file-history-comparison" aria-labelledby={headingId}
      data-event-kind={event.eventKind} data-source-language={event.language}
      data-comparison-state="missing-current">
      <h4 id={headingId}>{t.comparison}</h4>
      <div className="policy-file-history-comparison-unavailable">
        <p className="policy-file-history-comparison-notice">{t.unavailableSide}</p>
        {officialLink}
        <dl className="policy-file-history-diff">
          {removedRows.map(row => <div key={JSON.stringify(row.path)} className="policy-file-history-diff-row policy-file-history-diff-row--removed">
            <dt>{fieldLabel(row.path, t.comparisonValueField)}</dt>
            <dd className="policy-file-history-diff-values">
              <ComparisonSide side="before" label={t.removedValue} value={row.before}
                t={t} language={language} sourceLang={sourceLang} />
            </dd>
          </div>)}
        </dl>
      </div>
    </section>;
  }
  const rows = comparisonRows(before, after).filter(row => row.state !== 'unchanged');
  return <section className="policy-file-history-comparison" aria-labelledby={headingId}
    data-event-kind={event.eventKind} data-source-language={event.language}
    data-comparison-state={rows.length === 0 ? 'no-changes' : 'changes'}>
    <h4 id={headingId}>{t.comparison}</h4>
    {rows.length === 0 ? <p>{t.noComparisonChanges}</p> : <dl className="policy-file-history-diff">
      {rows.map(row => {
        const diff = row.state === 'changed' ? stringDiffSegments(row.before, row.after) : null;
        return <div key={JSON.stringify(row.path)} className={`policy-file-history-diff-row policy-file-history-diff-row--${row.state}`}>
          <dt>{fieldLabel(row.path, t.comparisonValueField)}</dt>
          <dd className="policy-file-history-diff-values">
            {row.state === 'changed' ? <div className="policy-file-history-diff-pair">
              <ComparisonSide side="before" label={t.removedValue} value={row.before} diff={diff?.before}
                t={t} language={language} sourceLang={sourceLang} />
              <ComparisonSide side="after" label={t.addedValue} value={row.after} diff={diff?.after}
                t={t} language={language} sourceLang={sourceLang} />
            </div>
            : row.state === 'removed'
              ? <ComparisonSide side="before" label={t.removedValue} value={row.before}
                t={t} language={language} sourceLang={sourceLang} />
              : <ComparisonSide side="after" label={t.addedValue} value={row.after}
                t={t} language={language} sourceLang={sourceLang} />}
          </dd>
        </div>;
      })}
    </dl>}
  </section>;
}

function HistoryEvent({ event, matchObservations, matchObservationsTruncated, language, deepLinkTarget,
  workflow, workflowAvailable, canWrite, assignableMembers, destination }: {
  event: PolicyFileEvent;
  matchObservations: PolicyFileEventMatchObservation[];
  matchObservationsTruncated: boolean;
  language: Language;
  deepLinkTarget: boolean;
  workflow: PolicyEventWorkflowState | null;
  workflowAvailable: boolean;
  canWrite: boolean;
  assignableMembers: readonly PolicyWorkflowMember[];
  destination: string;
}) {
  const t = historyCopy[language];
  const citation = safeCitation(event.sourceUrl);
  const eventLabel = historyEventKindLabel(event.eventKind, language) + ' · #' + event.position;
  return <li className={`policy-file-history-event${deepLinkTarget ? ' policy-file-history-event-target' : ''}`}
    data-deep-link-target={deepLinkTarget ? 'true' : undefined} data-read={event.readAt ? 'true' : 'false'}>
    <article aria-labelledby={`policy-file-event-${event.position}`}>
      <header>
        <h3 id={`policy-file-event-${event.position}`} tabIndex={-1}>
          <span className="sr-only">{t.eventKind}: </span>{historyEventKindLabel(event.eventKind, language)}
          <span className="policy-file-history-position">#{event.position}</span>
        </h3>
        <p><strong>{event.readAt ? t.read : t.unread}</strong>
          {event.readAt && <> · <time dateTime={event.readAt}>{formatDateTime(event.readAt, language)}</time>
            <span className="muted"> ({t.observedTimeZone})</span></>}</p>
      </header>
      <HistoryComparison event={event} language={language} citation={citation} />
      <PolicyFileWorkflow language={language} available={workflowAvailable} state={workflow}
        fileId={event.fileId} eventId={event.eventId} position={event.position} eventLabel={eventLabel}
        canWrite={canWrite} assignableMembers={assignableMembers} destination={destination} />
      <details className="policy-file-history-disclosure">
        <summary>{t.eventDetails}</summary>
        <dl className="policy-file-history-metadata">
          <dt>{t.source}</dt><dd>{event.source}</dd>
          <dt>{t.nativeId}</dt><dd>{event.nativeId}</dd>
          <dt>{t.language}</dt>
          <dd><span lang={event.language === 'en' || event.language === 'fr' ? event.language : undefined}>{event.language}</span></dd>
          {sourceDate(event.published, language, 'published')}
          {sourceDate(event.effective, language, 'effective')}
          {sourceDate(event.event, language, 'eventDate')}
          <dt>{t.firstObserved}</dt><dd><time dateTime={event.firstObservedAt}>{formatDateTime(event.firstObservedAt, language)}</time>
            <span className="muted"> ({t.observedTimeZone})</span></dd>
          <dt>{t.citation}</dt><dd>{citation ? <a href={citation}>{event.sourceUrl}</a> : event.sourceUrl ?? '—'}</dd>
        </dl>
      </details>
      <details className="policy-file-history-disclosure">
        <summary>{t.matchObservations(matchObservations.length, matchObservationsTruncated)}</summary>
        <p>{t.matchExplanationBoundary}</p>
        {matchObservations.length === 0 ? <p>{t.noMatchObservations}</p> : <ul>
          {matchObservations.map(match => <li key={match.matchPosition}>
            <ul>
              {match.reasonCodes.map(reason => <li key={reason}>{historyMatchReasonLabel(reason, language)}</li>)}
            </ul>
            <dl>
              <dt>{t.matchObservationEnded}</dt>
              <dd><time dateTime={match.observationEndedAt}>{formatDateTime(match.observationEndedAt, language)}</time></dd>
            </dl>
            <details>
              <summary>{t.matchDetails}</summary>
              <dl>
                <dt>{t.ruleRevision}</dt><dd><code>{match.ruleRevisionId}</code></dd>
                <dt>{t.observationId}</dt><dd><code>{match.observationId}</code></dd>
              </dl>
            </details>
          </li>)}
        </ul>}
        {matchObservationsTruncated && <p>{t.matchObservationsBound}</p>}
      </details>
      <details className="policy-file-history-disclosure">
        <summary>{t.payload}</summary>
        <pre>{jsonText(event.payload)}</pre>
      </details>
      <details className="policy-file-history-disclosure">
        <summary>{t.provenance}</summary>
        <pre>{jsonText(event.provenance)}</pre>
      </details>
    </article>
  </li>;
}

function historyResultIsError(result: HistoryReadResult | undefined) {
  return result?.state === 'invalid' || result?.state === 'stale' || result?.state === 'unavailable';
}

function historyStatusText(state: string, result: HistoryReadResult | undefined, t: HistoryText) {
  if (state !== 'idle') return t.marking;
  if (result?.state === 'success') {
    if (result.insertedCount === 0) return t.alreadyRead;
    if (result.insertedCount < result.positionCount) {
      return t.markedSome(result.insertedCount, result.positionCount - result.insertedCount);
    }
    return t.marked(result.insertedCount);
  }
  if (result?.state === 'invalid') return t.invalid;
  if (result?.state === 'stale') return t.stale;
  if (result?.state === 'unavailable') return t.unavailable;
  return '';
}

function eventWorkflowState(eventWorkflow: PolicyWorkflowReadResult, event: PolicyFileEvent): PolicyEventWorkflowState | null {
  if (!eventWorkflow.available) return null;
  return eventWorkflow.states[policyEventWorkflowKey(event.fileId, event.position)] ?? null;
}

function cursorHref(pathname: string, search: string, cursor: PolicyFileEventPageCursor) {
  const params = new URLSearchParams(search);
  params.set('historyCursor', JSON.stringify(cursor));
  return `${pathname}?${params.toString()}`;
}

function refreshHref(pathname: string, search: string) {
  const params = new URLSearchParams(search);
  params.delete('historyCursor');
  const query = params.toString();
  return query ? `${pathname}?${query}` : pathname;
}

export function PolicyFileHistory({ page, cursor, state, language, focusEventPosition = null,
  eventWorkflow = { available: false, states: {} }, canWrite = false, assignableMembers = [] }: {
  page: PolicyFileEventPage | null;
  cursor: PolicyFileEventPageCursor | null;
  state: HistoryLoadState;
  language: Language;
  focusEventPosition?: number | null;
  eventWorkflow?: PolicyWorkflowReadResult;
  canWrite?: boolean;
  assignableMembers?: readonly PolicyWorkflowMember[];
}) {
  const t = historyCopy[language];
  const fetcher = useFetcher<HistoryReadResult>();
  const location = useLocation();
  const navigation = useNavigation();
  const loadingEarlier = navigation.state === 'loading'
    && navigation.location?.pathname === location.pathname
    && new URLSearchParams(navigation.location.search).has('historyCursor');
  const actionResult = fetcher.data;
  const resultIsError = historyResultIsError(actionResult);
  const statusText = historyStatusText(fetcher.state, actionResult, t);
  const pageAfterPosition = cursor?.afterPosition ?? (page?.snapshot.highWater ?? 0) + 1;
  const matchesByEventPosition = new Map<number, PolicyFileEventMatchObservation[]>();
  for (const match of page?.matchObservations ?? []) {
    const observations = matchesByEventPosition.get(match.eventPosition) ?? [];
    observations.push(match);
    matchesByEventPosition.set(match.eventPosition, observations);
  }
  const truncatedMatchPositions = new Set(page?.matchObservationsTruncatedPositions ?? []);
  const targetPosition = focusEventPosition !== null && page?.events.some(event => event.position === focusEventPosition)
    ? focusEventPosition : null;
  useEffect(() => {
    if (targetPosition === null) return;
    // The shell focuses the page heading on route changes; wait two frames so
    // the deep-linked history event keeps focus.
    let cancelled = false;
    let inner = 0;
    const outer = requestAnimationFrame(() => {
      inner = requestAnimationFrame(() => {
        if (cancelled) return;
        const heading = document.getElementById(`policy-file-event-${targetPosition}`);
        if (!heading) return;
        heading.tabIndex = -1;
        heading.focus({ preventScroll: true });
        const item = heading.closest<HTMLElement>('.policy-file-history-event') ?? heading;
        const rect = item.getBoundingClientRect();
        const margin = 16;
        if (rect.top < margin || rect.bottom > window.innerHeight - margin) {
          item.scrollIntoView({ block: 'start' });
        }
      });
    });
    return () => { cancelled = true; cancelAnimationFrame(outer); cancelAnimationFrame(inner); };
  }, [targetPosition, page?.snapshot.highWater, cursor?.afterPosition]);

  return <section id="policy-file-history" className="workspace-section policy-file-history" aria-labelledby="policy-file-history-title">
    <header>
      <h2 id="policy-file-history-title">{t.heading}</h2>
      <p className="muted">{t.previewBoundary}</p>
      {loadingEarlier && <p role="status" aria-live="polite">{t.loading}</p>}
    </header>
    {state !== 'ready' || !page
      ? <div role="alert">
        <p>{state === 'invalid-cursor' ? t.invalid : t.historyUnavailable}</p>
        <p><Link data-slot="button" className={buttonVariants({ variant: 'outline', size: 'touch', className: 'policy-file-history-action' })}
          to={refreshHref(location.pathname, location.search)} reloadDocument>{t.refresh}</Link></p>
      </div>
      : page.events.length === 0 ? <Empty className="policy-file-history-empty">
        <EmptyHeader>
          <EmptyTitle>{t.noEvents}</EmptyTitle>
          <EmptyDescription>{t.emptyCaveat}</EmptyDescription>
        </EmptyHeader>
      </Empty> : <>
        <ol aria-label={t.heading} className="policy-file-history-list" aria-busy={loadingEarlier || undefined}>
          {page.events.map(event => <HistoryEvent key={event.eventId} event={event}
            matchObservations={matchesByEventPosition.get(event.position) ?? []}
            matchObservationsTruncated={truncatedMatchPositions.has(event.position)} language={language}
            deepLinkTarget={targetPosition === event.position}
            workflow={eventWorkflowState(eventWorkflow, event)} workflowAvailable={eventWorkflow.available}
            canWrite={canWrite} assignableMembers={assignableMembers}
            destination={location.pathname + location.search} />)}
        </ol>
        <fetcher.Form method="post" action={`${location.pathname}${location.search}`} aria-labelledby="policy-file-history-title">
          <input type="hidden" name="intent" value="mark-history-page-read" />
          <input type="hidden" name="snapshot" value={JSON.stringify(page.snapshot)} />
          <input type="hidden" name="pageAfterPosition" value={pageAfterPosition} />
          {page.events.map(event => <span key={event.eventId}>
            <input type="hidden" name="position" value={event.position} />
            <input type="hidden" name="eventId" value={event.eventId} />
          </span>)}
          <Button type="submit" size="touch" variant="outline" pending={fetcher.state !== 'idle'} pendingLabel={t.marking}>
            {t.markShownRead(page.events.length)}
          </Button>
          {statusText && <p role={resultIsError ? 'alert' : 'status'} aria-live={resultIsError ? 'assertive' : 'polite'}>{statusText}</p>}
        </fetcher.Form>
        {page.nextCursor && <nav aria-label={t.pagination}>
          <Link className={buttonVariants({ variant: 'outline', size: 'touch' })}
            to={cursorHref(location.pathname, location.search, page.nextCursor)}>{t.older}</Link>
        </nav>}
      </>}
    {state === 'ready' && page && <p><Link data-slot="button"
      className={buttonVariants({ variant: 'outline', size: 'touch', className: 'policy-file-history-action' })}
      to={refreshHref(location.pathname, location.search)} reloadDocument>{t.refresh}</Link></p>}
    <details className="policy-file-history-disclosure policy-file-history-notes">
      <summary>{t.readingNotes}</summary>
      <p>{t.noLegalEffect}</p>
      <p>{t.comparisonBoundary}</p>
      <p>{t.sourceCoverage}</p>
      {state === 'ready' && <p>{t.fixedSnapshot}</p>}
    </details>
  </section>;
}
