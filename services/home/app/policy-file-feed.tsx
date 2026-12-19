import { useEffect, useId, useState, type ReactNode } from 'react';
import { Form, useFetcher, useLocation, useSearchParams } from 'react-router';
import { feedAttributionFor, feedCoverageCell, readFeedFilters, relevanceFor, type FeedCoverage, type FeedCoverageMatrixState, type FeedObservation, type FeedRecord, type FeedSource, type FeedFlag, type FeedWeekChange } from '../../../src/web/policy-file-feed';
import { Button } from '../components/ui/button';
import { SectionHeader } from '../components/ui/section-header';
import { WorkspaceEmpty } from '../components/ui/workspace-empty';
import { copy, coverageMatrixAllClear, coverageMatrixCells, coverageMatrixRows, formatDate, deadlineLineFor, readerDeadlineFor, observationLine, languageCoveragePrompt, weekChangeCopyFor, weekChangeStatusSegment, weekChangeVisible, type WeekChangeStripView } from './policy-file-feed-copy';
import { normalizeForSearch } from '../../../src/text';
import { safeHttpsSourceUrl, type ReaderRecord } from '../../../src/web/policy-reader';
import { PolicyFileEvidenceActions, PolicyReaderSheet, type EditableFeedEvidenceActions } from './policy-reader-sheet';

type Language = 'en' | 'fr';
type Criteria = { question: string; termEn: string; termFr: string };
type Dismissal = { recordKey: string; term: string; reason: 'off-topic' | 'term-ambiguity' | 'wrong-subject';
  createdBy: string; createdAt: number };
type FeedData = { rows: FeedRecord[]; coverage: FeedCoverage[]; hiddenExclusionCount: number; hasCriteria: boolean;
  comingUpKeys: string[]; dismissals: Dismissal[]; checkedAt: string | null; observation?: FeedObservation | null; weekChange: FeedWeekChange };
type ReviewFileResult = { state: 'reviewed'; reviewedAt: string } | { state: 'unavailable' };
type FlagResult = { state: 'saved' | 'cleared' | 'invalid' | 'unavailable'; flag?: FeedFlag; recordKey?: string; reason?: string };

export function editableFeedEvidenceActions(record: FeedRecord, canWrite: boolean, action: string,
  canBrief: boolean): EditableFeedEvidenceActions | undefined {
  if (!canWrite || !action) return undefined;
  const proofSource = record.source === 'committee' || record.source === 'committee-report'
    || record.source === 'hansard' || record.source === 'bill'
    || (record.source === 'consultation' && Boolean(record.consultation));
  const canSave = proofSource && Boolean(record.evidenceProof);
  const savedStatute = record.source === 'evidence' && record.kind === 'Provision' && record.saved;
  const linkedSavedGazette = record.source === 'gazette' && record.saved
    && record.kind !== 'Gazette watch term' && Boolean(record.gazetteEvent);
  const canAdd = canBrief && Boolean(record.sourceKey) && (savedStatute || canSave || linkedSavedGazette);
  if (!canSave && !canAdd) return undefined;
  return { action, proof: record.evidenceProof, sourceKey: record.sourceKey,
    canSave: canSave && !record.saved, canAdd, saved: canSave && record.saved };
}

export function feedActionPath(pathname: string, search: string) {
  return `${pathname}${search}`;
}

const sourceLabels: Record<Language, Record<FeedSource, string>> = {
  en: {
    committee: 'Committees', 'committee-report': 'Committee reports', hansard: 'Hansard', gazette: 'Gazette',
    evidence: 'Evidence', note: 'Notes', bill: 'Bills', consultation: 'Consultations', publication: 'Publications',
    funding: 'Funding', 'written-question': 'Written questions',
  },
  fr: {
    committee: 'Comités', 'committee-report': 'Rapports du comité', hansard: 'Hansard', gazette: 'Gazette',
    evidence: 'Preuves', note: 'Notes', bill: 'Projets de loi', consultation: 'Consultations', publication: 'Publications',
    funding: 'Financement', 'written-question': 'Questions écrites',
  },
};
const rowFlagKeys: FeedFlag[] = ['priority', 'review', 'follow-up'];
const flagLabels: Record<Language, Record<FeedFlag, string>> = {
  en: { priority: 'Priority', review: 'Review', 'follow-up': 'Follow-up', irrelevant: 'Irrelevant' },
  fr: { priority: 'Priorité', review: 'À revoir', 'follow-up': 'Relance', irrelevant: 'Non pertinent' },
};
const subtypeLabelsFr: Record<string, string> = {
  Evidence: 'Preuve', Meeting: 'Réunion', Study: 'Étude', 'Committee report': 'Rapport du comité',
  'Government response': 'Réponse du gouvernement', 'Order paper': 'Feuilleton', 'Call for briefs': 'Appel de mémoires',
  'Gazette watch': 'Veille de la Gazette', 'Gazette watch term': 'Terme de veille',
  'Saved Gazette reference': 'Référence enregistrée', 'Canada Gazette': 'Gazette du Canada',
  'Saved source': 'Source enregistrée', 'Followed provision': 'Disposition suivie', 'Shared note': 'Note partagée',
};

function subtypeLabel(value: string, language: Language) {
  return language === 'fr' ? subtypeLabelsFr[value] ?? value : value;
}

function normalize(value: string) {
  return value.normalize('NFKD').replace(/[\u0300-\u036f]/gu, '').toLowerCase();
}

function hansardMeta(record: FeedRecord, language: Language) {
  const t = copy[language];
  const date = record.meta.date ? formatDate(record.meta.date, language) : undefined;
  const chamber = record.meta.chamber === 'house' ? t.house : record.meta.chamber === 'senate' ? t.senate : undefined;
  const sitting = record.meta.sitting ? `${record.meta.chamber === 'house' ? t.sitting : t.issue} ${record.meta.sitting}` : undefined;
  return [chamber, sitting, date].filter(Boolean);
}

function committeeMeta(record: FeedRecord, language: Language, subtype: string, code: string | undefined) {
  const t = copy[language];
  const date = record.meta.date ? formatDate(record.meta.date, language) : undefined;
  const due = deadlineLineFor(record, language) ?? undefined;
  switch (record.kind) {
    case 'evidence': return [subtype, code, date].filter(Boolean);
    case 'meeting': return [record.meta.study, date, record.meta.time].filter(Boolean);
    case 'study': return [subtype, code].filter(Boolean);
    case 'report': return record.meta.study && record.title === record.meta.study
      ? [subtype, code, date].filter(Boolean) : [date].filter(Boolean);
    case 'government-response': return record.meta.study && record.title !== record.meta.study
      ? [record.meta.study].filter(Boolean) : [date].filter(Boolean);
    case 'order-of-reference': return [date].filter(Boolean);
    case 'call': return [due].filter(Boolean);
    default: return [subtype, code].filter(Boolean);
  }
}

function metaSegments(record: FeedRecord, language: Language) {
  if (record.source === 'bill') {
    const bill = copy[language].bill;
    const date = record.bill?.firstReadingDate;
    return [bill.type, bill.attribution, date ? formatDate(date, language) : undefined].filter(Boolean);
  }
  const subtype = subtypeLabel(record.meta.subtype ?? record.meta.type, language);
  if (record.source === 'hansard') return hansardMeta(record, language);
  if (record.source === 'committee' || record.source === 'committee-report') {
    return committeeMeta(record, language, subtype, record.meta.committeeCode);
  }
  const date = record.meta.date ? formatDate(record.meta.date, language) : undefined;
  return [subtype, record.meta.speaker, date].filter(Boolean);
}

function mobileMetaSegments(record: FeedRecord, language: Language) {
  const segments = metaSegments(record, language);
  if (record.source === 'hansard') return segments.length >= 3 ? [segments[0], segments[2]] : segments.slice(0, 2);
  if (record.kind === 'evidence' || record.kind === 'meeting') return segments.slice(-2);
  if (record.kind === 'report' && record.meta.study) return segments.slice(-2);
  return segments.slice(0, 2);
}

function metaParts(segments: Array<string | undefined>) {
  return segments.filter((part): part is string => Boolean(part)).map((part, index) => <span key={index}>{part}</span>);
}

function whyClause(record: FeedRecord, criteria: Criteria, language: Language, segments: Array<string | undefined>) {
  const t = copy[language];
  if (record.matchReasons.includes('structural-link')) return t.linkedToFile;
  // Deadline line outranks the matched-term clause below; structural wins
  // above. Committee calls already carry the line in their meta segment.
  if (!(record.kind === 'call' && (record.source === 'committee' || record.source === 'committee-report'))) {
    const deadline = deadlineLineFor(record, language);
    if (deadline) return deadline;
  }
  if (record.matchReasons.includes('term')) {
    const term = record.meta.language === 'fr' ? criteria.termFr : criteria.termEn;
    if (!term) return t.matchedQuestion;
    const visible = normalize(`${record.title} ${segments.join(' ')}`);
    return visible.includes(normalize(term)) ? null : t.matchedTerm(term);
  }
  if (record.matchReasons.includes('question')) return t.matchedQuestion;
  if (record.kind === 'report' && record.matchReasons.includes('study-link')) return t.linkedToStudy;
  if (record.saved) return t.savedToFile;
  return null;
}

function rowState(record: FeedRecord, language: Language) {
  const t = copy[language];
  return [record.saved ? t.savedMark : '', record.tracked ? t.trackedMark : ''].filter(Boolean).join(' · ');
}

function coverageMatrixTone(state: FeedCoverageMatrixState): 'success' | 'warning' | 'blocked' | 'neutral' {
  if (state === 'checked') return 'success';
  if (state === 'partial') return 'warning';
  if (state === 'failed' || state === 'unavailable' || state === 'not-connected' || state === 'not-retained') return 'blocked';
  return 'neutral';
}

export function CoverageMatrix({ coverage, language, caption }: {
  coverage: readonly FeedCoverage[]; language: Language; caption?: string;
}) {
  const matrix = copy[language].coverageMatrix;
  const rows = coverageMatrixRows(coverage);
  return <div className="coverage-matrix-wrap">
    <table className="coverage-matrix">
      <caption>{caption ?? matrix.caption}</caption>
      <thead>
        <tr>
          <th scope="col">{matrix.source}</th>
          <th scope="col">{matrix.english}</th>
          <th scope="col">{matrix.french}</th>
        </tr>
      </thead>
      <tbody>
        {rows.map(row => <tr key={row.source}>
          <th scope="row">{sourceLabels[language][row.source]}</th>
          {(['en', 'fr'] as const).map(lang => {
            const cell = row.languages[lang];
            return <td key={lang} data-state={cell.state} data-tone={coverageMatrixTone(cell.state)}>
              <span className="coverage-matrix-state">{matrix.states[cell.state]}</span>
              {cell.reason && <span className="coverage-matrix-reason">{matrix.reasons[cell.reason]}</span>}
              {cell.coverageThrough && <span className="coverage-matrix-through">
                {matrix.coverageThrough(formatDate(cell.coverageThrough, language))}
              </span>}
            </td>;
          })}
        </tr>)}
      </tbody>
    </table>
  </div>;
}

function coverageLine(coverage: FeedCoverage[], language: Language) {
  const t = copy[language];
  const cells = coverageMatrixCells(coverage);
  if (coverageMatrixAllClear(coverage)) return t.coverageAllClear(cells.length);
  const checked = cells.filter(cell => cell.state === 'checked').length;
  const partial = cells.filter(cell => cell.state === 'partial').length;
  return t.coverageCellSummary(checked, cells.length, partial, cells.length - checked - partial);
}


function inDateRange(record: FeedRecord, filters: ReturnType<typeof readFeedFilters>) {
  const date = record.meta.date?.slice(0, 10);
  if (filters.from && (!date || date < filters.from)) return false;
  if (filters.to && (!date || date > filters.to)) return false;
  return true;
}

function matchesScope(record: FeedRecord, filters: ReturnType<typeof readFeedFilters>) {
  if (!filters.includeExcluded && record.excludedBy) return false;
  if (filters.type !== 'all' && record.source !== filters.type) return false;
  if (filters.language !== 'all' && record.meta.language !== filters.language) return false;
  if (filters.flag !== 'all' && !record.flags.includes(filters.flag)) return false;
  if (filters.saved === 'saved' && !record.saved) return false;
  if (filters.saved === 'tracked' && !record.tracked) return false;
  if (filters.flag !== 'irrelevant' && record.flags.includes('irrelevant')) return false;
  return true;
}

function shownRows(rows: FeedRecord[], filters: ReturnType<typeof readFeedFilters>) {
  return rows.filter(record => matchesScope(record, filters) && inDateRange(record, filters));
}

function gazetteCoverageSummary(coverage: FeedCoverage[] | undefined, language: Language) {
  if (!coverage) return undefined;
  const item = coverage.find(entry => entry.source === 'gazette');
  const matrix = copy[language].coverageMatrix;
  const cellText = (label: string, cell: ReturnType<typeof feedCoverageCell>) =>
    `${label}: ${matrix.states[cell.state]}${cell.reason ? ` (${matrix.reasons[cell.reason]})` : ''}`;
  return `${cellText(matrix.english, feedCoverageCell(item, 'en'))} · ${cellText(matrix.french, feedCoverageCell(item, 'fr'))}`;
}

function gazetteReaderMetadata(record: FeedRecord, language: Language,
  coverageNote?: string, checkedAt?: string | null) {
  const fr = language === 'fr';
  const t = copy[language].reader;
  const notShown = fr ? 'Non indiqué dans ce document de la Gazette' : 'Not shown in this Gazette record';
  const parts = record.meta.body?.split(' · ') ?? [];
  const registration = parts.length > 1 ? parts.slice(1).join(' · ') : undefined;
  const changeKindLabels: Record<string, string> = fr
    ? { added: 'Ajout', corrected: 'Correction', removed: 'Retrait' }
    : { added: 'Added', corrected: 'Corrected', removed: 'Removed' };
  const reasonLabels: Record<string, string> = fr ? {
    saved: 'Enregistré dans ce dossier', term: 'Correspondance exacte avec le terme de veille',
    question: 'Question de politique', 'study-link': 'Étude liée', 'structural-link': 'Lié à ce dossier', flagged: 'Signalé',
  } : {
    saved: 'Saved to this file', term: 'Exact watch-term match', question: 'Policy question',
    'study-link': 'Linked study', 'structural-link': 'Linked to this file', flagged: 'Flagged',
  };
  const labels = fr ? {
    change: 'Type de modification', language: 'Langue', match: 'Raison de la correspondance',
    checked: 'Vérifié le', coverage: 'Couverture de la Gazette', registration: 'Numéro d’enregistrement', none: 'Aucune',
  } : {
    change: 'Change kind', language: 'Language', match: 'Match reason',
    checked: 'Checked', coverage: 'Gazette coverage', registration: 'Registration number', none: 'None',
  };
  const languageName = { en: fr ? 'Anglais' : 'English', fr: fr ? 'Français' : 'French' };
  const rows: ReaderRecord['metadata'] = [];
  const changeLabel = changeKindLabels[record.kind];
  if (changeLabel) rows.push({ label: labels.change, value: changeLabel });
  rows.push({ label: labels.language, value: languageName[record.meta.language ?? 'en'] });
  const reasons = record.matchReasons.map(reason => reasonLabels[reason] ?? reason).join(' · ');
  rows.push({ label: labels.match, value: reasons || labels.none });
  if (checkedAt) rows.push({ label: labels.checked, value: formatDate(checkedAt, language) });
  if (coverageNote) rows.push({ label: labels.coverage, value: coverageNote });
  rows.push({ label: labels.registration, value: registration ?? notShown });
  const readerDeadline = readerDeadlineFor(record, language);
  if (readerDeadline) rows.push(readerDeadline);
  return rows;
}
function readerKindLabel(record: FeedRecord, language: Language) {
  if (language !== 'fr') return record.kind;
  const frKinds: Record<string, string> = { 'Gazette watch term': 'Terme de veille',
    added: 'Ajout', corrected: 'Correction', removed: 'Retrait' };
  return frKinds[record.kind] ?? record.kind;
}

function readerMetaLine(record: FeedRecord, language: Language) {
  const chamber = record.meta.chamber ? copy[language][record.meta.chamber] : undefined;
  const when = [record.meta.date ? formatDate(record.meta.date, language) : undefined, record.meta.time]
    .filter(Boolean).join(' ');
  return [record.meta.type, [record.meta.committeeCode, record.meta.committee].filter(Boolean).join(' '),
    chamber, record.meta.sitting, record.meta.meeting, when, record.meta.language?.toUpperCase()]
    .filter(Boolean).join(' · ');
}

function readerMetadata(record: FeedRecord, language: Language, gazetteMetadata: ReaderRecord['metadata']) {
  const t = copy[language].reader;
  const rows: ReaderRecord['metadata'] = [
    { label: t.type, value: subtypeLabel(record.meta.subtype ?? record.meta.type, language) }];
  if (record.meta.committee) rows.push({ label: t.committee,
    value: [record.meta.committeeCode, record.meta.committee].filter(Boolean).join(' ') });
  if (record.meta.study) rows.push({ label: t.study, value: record.meta.study });
  if (record.meta.speaker) rows.push({ label: record.source === 'hansard' ? t.speaker : t.witness,
    value: record.meta.speaker });
  if (record.meta.chamber) rows.push({ label: t.chamber, value: copy[language][record.meta.chamber] });
  if (record.meta.sitting) rows.push({ label: t.sitting, value: record.meta.sitting });
  if (record.meta.date) rows.push({ label: t.date, value: formatDate(record.meta.date, language) });
  if (record.meta.time) rows.push({ label: t.time, value: record.meta.time });
  const readerDeadline = readerDeadlineFor(record, language);
  if (readerDeadline && record.source !== 'gazette') rows.push(readerDeadline);
  rows.push(...gazetteMetadata);
  return rows;
}
export function buildReader(record: FeedRecord, language: Language,
  coverage?: FeedCoverage[], checkedAt?: string | null): ReaderRecord {
  const fr = language === 'fr';
  if (record.source === 'bill') {
    const bill = copy[language].bill;
    const metadata: ReaderRecord['metadata'] = [];
    if (record.bill) {
      const { status, firstReadingDate } = record.bill;
      metadata.push({ label: bill.status, value: status });
      if (firstReadingDate) metadata.push({ label: bill.firstReading, value: formatDate(firstReadingDate, language) });
    }
    const billDate = record.meta.date ?? record.bill?.firstReadingDate;
    return {
      language, sourceLanguage: record.meta.language, sourceType: bill.type,
      sourceDate: billDate ? formatDate(billDate, language) : undefined,
      recordKey: record.recordKey, title: record.title, caption: bill.type, meta: bill.attribution,
      notice: bill.notice, contentState: 'metadata-only', body: null, metadata,
      related: [], officialUrl: record.meta.officialUrl ?? null,
    };
  }
  const isGazette = record.source === 'gazette';
  const citeOnly = record.source === 'hansard' || record.source === 'committee' || record.source === 'committee-report'
    || record.source === 'consultation';
  const gazetteCoverageNote = gazetteCoverageSummary(coverage, language);
  const gazetteMetadata = isGazette ? gazetteReaderMetadata(record, language, gazetteCoverageNote, checkedAt) : [];
  const statedDeadline = record.meta.deadlineState === 'stated' ? readerDeadlineFor(record, language)?.value : undefined;
  const attribution = feedAttributionFor(record.source, record.meta);
  return {
    language,
    sourceLanguage: record.meta.language,
    sourceType: subtypeLabel(record.meta.subtype ?? record.meta.type, language),
    sourceDate: record.meta.date ? formatDate(record.meta.date, language) : undefined,
    deadline: statedDeadline,
    attribution,
    notice: isGazette
      ? (fr ? 'Métadonnées seulement — CivicSignal n’a pas enregistré le texte de la Gazette. Lisez l’avis officiel.'
           : 'Metadata only — CivicSignal has not saved the Gazette text. Read the official notice.')
      : citeOnly ? (record.source === 'hansard'
        ? (fr ? 'Référence seulement — le texte du Hansard n’est pas enregistré ici. Consultez la source officielle.'
          : 'Citation only — Hansard text is not stored here. Read the official source.')
        : record.source === 'consultation'
          ? (fr ? 'Métadonnées seulement — aucune description, aucun rapport de résultats, avis de participation ni mémoire n’est enregistré ici. Consultez l’avis officiel.'
            : 'Metadata only — no description, outcome report, participation notice or submission is stored here. Read the official notice.')
          : (fr ? 'Métadonnées seulement — le texte du comité n’est pas enregistré ici. Consultez la source officielle.'
            : 'Metadata only — committee text is not stored here. Read the official source.'))
      : undefined,
    recordKey: record.recordKey,
    caption: `${sourceLabels[language][record.source]} · ${readerKindLabel(record, language)}`,
    title: record.title,
    meta: readerMetaLine(record, language),
    contentState: isGazette || citeOnly ? 'metadata-only' : record.reader.contentState,
    body: isGazette || citeOnly ? null : (record.excerpt ?? null),
    metadata: readerMetadata(record, language, gazetteMetadata),
    related: [], officialUrl: record.meta.officialUrl ?? null,
    primaryAction: record.source === 'gazette' && record.meta.officialUrl
      ? { label: language === 'fr' ? 'Ouvrir la Gazette officielle' : 'Open official Gazette', href: record.meta.officialUrl }
      : null,
  };
}


function recordTerm(record: FeedRecord, criteria: Criteria, language: Language) {
  const preferred = record.meta.language === 'fr' ? criteria.termFr : criteria.termEn;
  return preferred || (language === 'fr' ? criteria.termFr : criteria.termEn);
}

function rangeLabel(filters: ReturnType<typeof readFeedFilters>, language: Language) {
  if (!filters.from || !filters.to) return '';
  return ` ${language === 'fr' ? 'du' : 'for'} ${formatDate(filters.from, language)}–${formatDate(filters.to, language)}`;
}

const dismissalReasonLabels: Record<Language, Record<Dismissal['reason'], string>> = {
  en: { 'off-topic': 'Off topic', 'term-ambiguity': 'Term ambiguity', 'wrong-subject': 'Wrong subject' },
  fr: { 'off-topic': 'Hors sujet', 'term-ambiguity': 'Terme ambigu', 'wrong-subject': 'Mauvais sujet' },
};

function RowFlags({ record, language, enabled, term }: { record: FeedRecord; language: Language; enabled: boolean; term: string }) {
  const t = copy[language];
  const dismissId = useId();
  const fetcher = useFetcher<FlagResult>();
  const [last, setLast] = useState<{ flag: FeedFlag; recordKey: string } | null>(null);
  useEffect(() => {
    if (fetcher.data?.state === 'saved' && fetcher.data.flag && fetcher.data.recordKey) {
      setLast({ flag: fetcher.data.flag, recordKey: fetcher.data.recordKey });
    }
  }, [fetcher.data]);
  if (!enabled) return null;
  return <details className="feed-flags">
    <summary aria-label={`${t.flag}: ${record.title.slice(0, 80)}`} title={t.flag}>⋯</summary>
    <div className="feed-flag-menu">
      {rowFlagKeys.map(flag => <fetcher.Form method="post" key={flag}>
        <input type="hidden" name="recordKey" value={record.recordKey} />
        <input type="hidden" name="intent" value={record.flags.includes(flag) ? 'unflag' : 'flag'} />
        <input type="hidden" name="flag" value={flag} />
        <button type="submit" className="feed-flag-option" aria-label={`${flagLabels[language][flag]}: ${record.title.slice(0, 80)}`} data-active={record.flags.includes(flag) || undefined}>{flagLabels[language][flag]}</button>
      </fetcher.Form>)}
      {term && <fetcher.Form method="post" className="feed-dismiss-form">
        <input type="hidden" name="recordKey" value={record.recordKey} />
        <input type="hidden" name="intent" value="dismiss" />
        <input type="hidden" name="term" value={term} />
        <label className="sr-only" htmlFor={`dismiss-reason-${dismissId}`}>{t.dismissReason}</label>
        <select id={`dismiss-reason-${dismissId}`} name="reason" className="feed-dismiss-reason" aria-label={`${t.dismissReason}: ${record.title.slice(0, 80)}`} defaultValue="off-topic">
          <option value="off-topic">{t.dismissOffTopic}</option>
          <option value="term-ambiguity">{t.dismissTermAmbiguity}</option>
          <option value="wrong-subject">{t.dismissWrongSubject}</option>
        </select>
        <button type="submit" className="feed-flag-option" aria-label={`${t.dismiss}: ${record.title.slice(0, 80)}`} onClick={() => sessionStorage.setItem('civicsignal.feed.focus', 'dismissed')}>{t.dismiss}</button>
      </fetcher.Form>}
      {last && <button type="button" className="feed-flag-option" onClick={() => {
        void fetcher.submit({ intent: 'unflag', recordKey: last.recordKey, flag: last.flag }, { method: 'post' });
      }}>{t.undo}</button>}
    </div>
  </details>;
}

type SemanticResult = {
  recordKey: string; source: FeedSource; kind: string; title: string; language?: 'en' | 'fr'; date?: string;
  citationUrl?: string; excerpt: string; chunkIndex?: number; score: number | null;
  method: 'semantic' | 'lexical'; label: string; matchedQuery?: string; contentState: 'excerpt';
};
type SemanticResponse = { state: 'ok'; data: { results: SemanticResult[]; queries: string[]; coverage?: FeedCoverage[]; note?: string } }
  | { state: 'invalid' | 'unavailable' };
type RelatedSave = { state: 'saved' | 'invalid' | 'unavailable' };

function SemanticStatus({ response, language, empty, unavailable, saveHint }: {
  response: SemanticResponse | undefined; language: Language; empty: string; unavailable: string; saveHint: string;
}) {
  const coverage = response?.state === 'ok' ? response.data.coverage : undefined;
  const coverageUnavailable = Boolean(coverage?.length && coverage.every(item => item.state === 'unavailable'));
  const coverageSummary = coverage ? coverageLine(coverage, language) : '';
  const resultsEmpty = response?.state === 'ok' && response.data.results.length === 0;
  const hasResults = response?.state === 'ok' && response.data.results.length > 0;
  return <>
    {response?.state === 'unavailable' && <p className="muted" role="alert">{unavailable}</p>}
    {resultsEmpty && (coverageUnavailable
      ? <p className="muted" role="alert">{unavailable}</p>
      : <WorkspaceEmpty title={empty} />)}
    {coverageSummary && <p className="muted">{coverageSummary}</p>}
    {hasResults && <p className="muted">{saveHint}</p>}
  </>;
}

function SemanticRelated({ criteria, language, readerEnabled }: {
  criteria: Criteria; language: Language; readerEnabled: boolean;
}) {
  const t = copy[language];
  const search = useFetcher<SemanticResponse>();
  const save = useFetcher<RelatedSave>();
  const [readerRecord, setReaderRecord] = useState<ReaderRecord | null>(null);
  const [returnFocus, setReturnFocus] = useState<HTMLElement | null>(null);
  const results = search.data?.state === 'ok' ? search.data.data.results : [];
  const term = language === 'fr' ? criteria.termFr : criteria.termEn;
  const open = (record: FeedRecord, element: HTMLButtonElement) => {
    if (!readerEnabled) return;
    setReturnFocus(element);
    setReaderRecord(buildReader(record, language));
  };
  const recordFor = (result: SemanticResult): FeedRecord => ({
    recordKey: result.recordKey, source: result.source, kind: result.kind, title: result.title,
    meta: { type: result.kind, date: result.date, language: result.language, officialUrl: result.citationUrl },
    matchReasons: [], hiddenExclusionCount: 0, flags: [], saved: false, tracked: false,
    excerpt: result.excerpt, reader: { path: '?reader=' + encodeURIComponent(result.recordKey), contentState: 'excerpt' },
  });
  return <details className="semantic-related">
    <summary>{t.relatedTitle}</summary>
    <p className="muted">{t.relatedHint}</p>
    <div className="semantic-related-head">
      <search.Form method="post">
        <input type="hidden" name="intent" value="related-search" />
        <input type="hidden" name="question" value={criteria.question} />
        <input type="hidden" name="termEn" value={criteria.termEn} />
        <input type="hidden" name="termFr" value={criteria.termFr} />
        <input type="hidden" name="language" value={language} />
        <button type="submit" className="feed-show-all" disabled={search.state !== 'idle' || (!criteria.question && !term)}>
          {search.state === 'idle' ? t.relatedButton : t.relatedSearching}
        </button>
      </search.Form>
    </div>
    <SemanticStatus response={search.data} language={language} empty={t.relatedEmpty} unavailable={t.relatedUnavailable} saveHint={t.relatedSaveHint} />
    {results.length > 0 && <ul className="workspace-list semantic-related-list">
      {results.map(result => {
        const record = recordFor(result);
        return <li key={result.recordKey}>
          {readerEnabled
            ? <button type="button" className="feed-row-open" onClick={event => open(record, event.currentTarget)}>
              <strong lang={result.language}>{result.title}</strong>
            </button>
            : result.citationUrl
              ? <a href={result.citationUrl} target="_blank" rel="noopener noreferrer"><strong lang={result.language}>{result.title}</strong></a>
              : <strong lang={result.language}>{result.title}</strong>}
          <p className="muted">{sourceLabels[language][result.source]} · {result.kind}
            {result.date ? ' · ' + result.date : ''} · {result.method === 'lexical' ? t.termMatch
              : result.score === null ? result.label : t.relatedScore(result.score)}</p>
          {result.matchedQuery && <p className="muted">{t.relatedMatched(result.matchedQuery)}</p>}
          <p lang={result.language}>{result.excerpt}</p>
          <div className="semantic-related-actions">
            {result.citationUrl && <save.Form method="post">
              <input type="hidden" name="intent" value="related-save" />
              <input type="hidden" name="language" value={language} />
              <input type="hidden" name="title" value={result.title} />
              <input type="hidden" name="citationUrl" value={result.citationUrl} />
              <input type="hidden" name="excerpt" value={result.excerpt} />
              <button type="submit" className="feed-show-all" disabled={save.state !== 'idle'}>{t.saveRelated}</button>
            </save.Form>}
          </div>
        </li>;
      })}
    </ul>}
    {search.data?.state === 'ok' && <p className="muted">{search.data.data.note ?? t.relatedNote}</p>}
    {save.data?.state === 'saved' && <p role="status">{t.relatedSaved}</p>}
    {save.data?.state === 'invalid' && <p role="alert">{t.relatedSaveInvalid}</p>}
    <PolicyReaderSheet open={Boolean(readerRecord)} record={readerRecord} onClose={() => setReaderRecord(null)}
      returnFocus={returnFocus} language={language} />
  </details>;
}

function weekChangeStripVisible(feed: FeedData) {
  return weekChangeVisible(feed.hasCriteria, feed.observation?.outcome);
}

// The counts region mounts only when it announces something: the #226
// convention removes idle live regions instead of leaving them empty.
function FeedStatusRegion({ counts, week, total }: { counts: string; week: string; total: number }) {
  if (total === 0 && !week) return null;
  return <p className="sr-only" role="status" aria-live="polite">{counts}{week}</p>;
}

export function WeekChangeStripView({ view, language, reviewFailed, children }: {
  view: WeekChangeStripView; language: Language; reviewFailed: boolean;
  children?: ReactNode;
}) {
  const t = copy[language];
  // No extra keyboard stop: the note is a tooltip plus an sr-only description
  // referenced from the status line.
  const noteId = useId();
  const help = [view.note, view.undated].filter(Boolean).join(' ');
  return <div className="feed-week-change">
    <p className="feed-week-change-text" title={help || undefined}
      aria-describedby={help ? noteId : undefined}>{view.text}</p>
    {help && <span id={noteId} className="sr-only">{help}</span>}
    {view.showReviewed && children}
    {reviewFailed && <p role="alert" className="workspace-field-error">{t.reviewError}</p>}
  </div>;
}

export function WeekChangeStrip({ change, language }: { change: FeedWeekChange; language: Language }) {
  const t = copy[language];
  const review = useFetcher<ReviewFileResult>();
  const view = weekChangeCopyFor(change, language);
  if (!view) return null;
  return <WeekChangeStripView view={view} language={language}
    reviewFailed={review.data?.state === 'unavailable'}>
    <review.Form method="post">
      <input type="hidden" name="intent" value="review-file" />
      <Button type="submit" variant="outline" size="touch" pending={review.state !== 'idle'} pendingLabel={t.reviewed}>{t.reviewed}</Button>
    </review.Form>
  </WeekChangeStripView>;
}

function BriefHint({ canWrite, briefReady, language }: { canWrite: boolean; briefReady: boolean; language: Language }) {
  if (!canWrite || briefReady) return null;
  return <p className="muted">{copy[language].briefHint}</p>;
}

function NewFileEmpty({ language, canWrite, briefReady }: {
  language: Language; canWrite: boolean; briefReady: boolean;
}) {
  const t = copy[language];
  // No actions here: the header owns the one primary action for this state.
  return <WorkspaceEmpty title={t.newFileTitle} description={t.newFileDescription}
    action={<>
      <ol className="policy-setup-progress" aria-label={t.setupSteps}>
        <li aria-current="step">{t.stepWatch}</li>
        <li>{t.stepEvidence}</li>
        <li>{t.stepBrief}</li>
      </ol>
      <BriefHint canWrite={canWrite} briefReady={briefReady} language={language} />
      {!canWrite && <p className="muted">{t.ownerNeedsTerms}</p>}
    </>} />;
}

export function PolicyFileFeed({ feed, criteria, language, flagsEnabled, readerEnabled, settingsHref: configuredSettingsHref, setupHref, canWrite, canBrief, briefReady }: {
  feed: FeedData; criteria: Criteria; language: Language; flagsEnabled: boolean; readerEnabled: boolean;
  settingsHref?: string; setupHref?: string; canWrite: boolean; canBrief: boolean; briefReady: boolean;
}) {
  const settingsHref = configuredSettingsHref ?? setupHref ?? '';
  const t = copy[language];
  const { pathname, search } = useLocation();
  const actionPath = feedActionPath(pathname, search);
  const [params, setParams] = useSearchParams();
  const filters = readFeedFilters(params);
  const readerKey = params.get('reader');
  const requestedOfficialUrl = safeHttpsSourceUrl(params.get('official'));
  const [returnFocus, setReturnFocus] = useState<HTMLElement | null>(null);
  useEffect(() => {
    if (sessionStorage.getItem('civicsignal.feed.focus') !== 'dismissed') return;
    requestAnimationFrame(() => {
      const dismissed = document.querySelector<HTMLDetailsElement>('.feed-dismissed');
      if (!dismissed) return;
      dismissed.open = true;
      dismissed.querySelector('summary')?.focus();
      sessionStorage.removeItem('civicsignal.feed.focus');
    });
  }, [feed.dismissals.length]);

  const [showAllLikely, setShowAllLikely] = useState(false);
  const visible = shownRows(feed.rows, filters);
  const readerRecord = readerEnabled && readerKey ? feed.rows.find(record => record.recordKey === readerKey) : undefined;
  const readerUnavailable = Boolean(readerEnabled && readerKey && !readerRecord);
  const activeFilters = [
    filters.type !== 'all', Boolean(filters.committee), filters.language !== 'all',
    filters.flag !== 'all', filters.saved !== 'all', Boolean(filters.from), Boolean(filters.to), filters.includeExcluded,
  ].filter(Boolean).length;
  const coverageSummary = coverageLine(feed.coverage, language);
  const range = rangeLabel(filters, language);
  const dismissedByKey = new Map(feed.dismissals.map(item => [`${item.recordKey}|${item.term}`, item]));
  const classified = visible.map(record => {
    const term = recordTerm(record, criteria, language);
    const dismissal = dismissedByKey.get(`${record.recordKey}|${normalizeForSearch(term)}`);
    return { record, term, dismissal, relevance: relevanceFor(record, term) };
  });
  const likelyAll = classified.filter(item => !item.dismissal && item.relevance === 'likely').map(item => item.record);
  const likely = showAllLikely ? likelyAll : likelyAll.slice(0, 8);
  const passing = classified.filter(item => !item.dismissal && item.relevance === 'passing');
  const dismissed = classified.filter((item): item is typeof item & { dismissal: Dismissal } => Boolean(item.dismissal));
  const matrixAllClear = coverageMatrixAllClear(feed.coverage);
  const covered = matrixAllClear;
  const checkedSources = coverageMatrixRows(feed.coverage)
    .filter(row => row.languages.en.state === 'checked' && row.languages.fr.state === 'checked').length;
  const onAdjustTerms = () => { window.location.assign(settingsHref); };

  const setFilter = (key: keyof typeof filters, value: string | boolean) => {
    const next = new URLSearchParams(params);
    if (key === 'includeExcluded') {
      if (value) next.set('excluded', '1'); else next.delete('excluded');
    } else if (key === 'type' || key === 'language' || key === 'flag' || key === 'saved' || key === 'from' || key === 'to') {
      if (value === 'all' || value === '') next.delete(key); else next.set(key, String(value));
    }
    setParams(next, { replace: true });
  };
  const clearFilters = () => {
    const next = new URLSearchParams(params);
    for (const key of ['type', 'committee', 'flag', 'language', 'from', 'to', 'saved', 'excluded']) next.delete(key);
    setParams(next, { replace: true });
  };
  const openReader = (record: FeedRecord, element: HTMLButtonElement) => {
    if (!readerEnabled) return;
    setReturnFocus(element);
    const next = new URLSearchParams(params);
    next.delete('official');
    next.set('reader', record.recordKey);
    setParams(next);
  };
  const closeReader = () => {
    if (!readerKey && !params.has('official')) return;
    const next = new URLSearchParams(params);
    next.delete('reader');
    next.delete('official');
    setParams(next, { replace: true });
  };
  const reader = readerRecord ? buildReader(readerRecord, language, feed.coverage, feed.checkedAt) : null;
  const missingLanguage = feed.hasCriteria
    ? languageCoveragePrompt(feed.observation?.monitoredLanguages, language) : null;

  return <section id="policy-file-feed" className="workspace-section policy-file-feed" aria-labelledby="policy-file-feed-title">
    <header className="policy-file-feed-head">
      <div>
        <h2 id="policy-file-feed-title">{t.heading} <span className="feed-count-badge">{visible.length}</span></h2>
        <p className="muted">{observationLine(feed.observation, language, visible.length)}</p>
        {missingLanguage && <div>
          <p className="muted">{missingLanguage.status}</p>
          {canWrite && <Button type="button" size="touch" variant="outline" onPress={onAdjustTerms}>{missingLanguage.action}</Button>}
        </div>}
      </div>
      <FeedStatusRegion counts={t.status(likelyAll.length, passing.length, dismissed.length)}
        week={weekChangeVisible(feed.hasCriteria, feed.observation?.outcome)
          ? weekChangeStatusSegment(feed.weekChange, language) : ''}
        total={likelyAll.length + passing.length + dismissed.length} />
    </header>
    {!feed.hasCriteria ? <NewFileEmpty language={language} canWrite={canWrite} briefReady={briefReady} />
      : <>
    <div className="feed-filter-bar" role="search" aria-label={t.filters}>
      <label className="sr-only" htmlFor="feed-type">{t.allTypes}</label>
      <select id="feed-type" value={filters.type} onChange={event => setFilter('type', event.currentTarget.value)}>
        <option value="all">{t.allTypes}</option>
        {Object.entries(sourceLabels[language]).map(([source, label]) => <option value={source} key={source}>{label}</option>)}
      </select>
      <details className="feed-filters">
        <summary>{t.filters}{activeFilters ? ` · ${activeFilters}` : ''}</summary>
        <div className="feed-filters-panel">
          <select aria-label={t.allFlags} value={filters.flag} onChange={event => setFilter('flag', event.currentTarget.value)}>
            <option value="all">{t.allFlags}</option>
            {Object.entries(flagLabels[language]).map(([flag, label]) => <option value={flag} key={flag}>{label}</option>)}
          </select>
          <select aria-label={t.allLanguages} value={filters.language} onChange={event => setFilter('language', event.currentTarget.value)}>
            <option value="all">{t.allLanguages}</option><option value="en">English</option><option value="fr">Français</option>
          </select>
          <label className="feed-date-field"><span>{t.from}</span><input type="date" value={filters.from}
            onChange={event => setFilter('from', event.currentTarget.value)} /></label>
          <label className="feed-date-field"><span>{t.to}</span><input type="date" value={filters.to}
            onChange={event => setFilter('to', event.currentTarget.value)} /></label>
          <label className="feed-inline-check"><input type="checkbox" checked={filters.includeExcluded} onChange={event => setFilter('includeExcluded', event.currentTarget.checked)} />{t.include}</label>
          {feed.hiddenExclusionCount > 0 && <span className="muted">{t.hidden(feed.hiddenExclusionCount)}</span>}
          {activeFilters > 0 && <button type="button" className="feed-show-all" onClick={clearFilters}>{t.clearFilters}</button>}
        </div>
      </details>
    </div>
    {coverageSummary && <div className="feed-coverage">
      <p className="feed-coverage-summary">{coverageSummary}</p>
      <details className="feed-coverage-matrix">
        <summary>{t.coverageList}</summary>
        <p className="muted feed-coverage-boundary">{t.coverageBoundary}</p>
        <CoverageMatrix coverage={feed.coverage} language={language} />
      </details>
    </div>}
    {weekChangeStripVisible(feed) && <WeekChangeStrip change={feed.weekChange} language={language} />}
    {visible.length === 0 ? <div className="feed-relevance-empty">
        <WorkspaceEmpty title={activeFilters > 0
          ? t.filtersOnly : covered ? (feed.checkedAt ? t.nothingNew(checkedSources, formatDate(feed.checkedAt, language)) : t.noMatches(range)) : t.notChecked} />
        <BriefHint canWrite={canWrite} briefReady={briefReady} language={language} />
        <div className="feed-empty-actions">
          {activeFilters > 0 && <button type="button" className="feed-show-all" onClick={clearFilters}>{t.clearFilters}</button>}
          <button type="button" className="feed-show-all" onClick={onAdjustTerms}>{t.adjustTerms}</button>
        </div>
      </div>
        : <FeedResults likely={likely} likelyAll={likelyAll} passing={passing} dismissed={dismissed} visible={visible}
          showAllLikely={showAllLikely} onShowAll={() => setShowAllLikely(true)} criteria={criteria} language={language}
          readerKey={readerKey} flagsEnabled={flagsEnabled} range={range} readerEnabled={readerEnabled}
          onOpen={openReader} onAdjustTerms={onAdjustTerms} canWrite={canWrite} canBrief={canBrief} action={actionPath} />}
    <SemanticRelated criteria={criteria} language={language} readerEnabled={readerEnabled} />
      </>}
    <PolicyReaderSheet open={Boolean(reader) || readerUnavailable} record={reader} onClose={closeReader} returnFocus={returnFocus}
      language={language}
      unavailable={readerUnavailable ? { officialUrl: requestedOfficialUrl } : undefined}
      editableFeedActions={readerRecord ? editableFeedEvidenceActions(readerRecord, canWrite, actionPath, canBrief) : undefined} />
  </section>;
}

function FeedResults({ likely, likelyAll, passing, dismissed, visible, showAllLikely, onShowAll, criteria, language,
  readerKey, flagsEnabled, range, readerEnabled, onOpen, onAdjustTerms, canWrite, canBrief, action }: {
  likely: FeedRecord[]; likelyAll: FeedRecord[];
  passing: Array<{ record: FeedRecord; term: string; dismissal?: Dismissal; relevance: 'likely' | 'passing' }>;
  dismissed: Array<{ record: FeedRecord; term: string; dismissal: Dismissal; relevance: 'likely' | 'passing' }>;
  visible: FeedRecord[]; showAllLikely: boolean; onShowAll: () => void; criteria: Criteria; language: Language;
  readerKey: string | null; flagsEnabled: boolean; range: string; readerEnabled: boolean;
  onOpen: (record: FeedRecord, element: HTMLButtonElement) => void; onAdjustTerms: () => void;
  canWrite: boolean; canBrief: boolean; action: string;
}) {
  const t = copy[language];
  return <>
    {likelyAll.length === 0 && <div className="feed-relevance-empty">
      <WorkspaceEmpty title={t.noRelevant(visible.length, range)} />
      <div className="feed-empty-actions">
        {passing.length > 0 && <a href="#feed-passing" onClick={() => {
          const details = document.getElementById('feed-passing');
          if (details instanceof HTMLDetailsElement) details.open = true;
        }}>{t.reviewPassing}</a>}
        <button type="button" className="feed-show-all" onClick={onAdjustTerms}>{t.adjustTerms}</button>
      </div>
    </div>}
    {likely.length > 0 && <section className="feed-group" aria-labelledby="feed-group-likely">
      <SectionHeader id="feed-group-likely" title={t.likely} level="h3"
        count={<span className="feed-count-badge">{likelyAll.length}</span>} />
      <ul>{likely.map(record => <FeedRow key={`likely-${record.recordKey}`} record={record} criteria={criteria}
        language={language} selected={readerKey === record.recordKey} flagsEnabled={flagsEnabled}
        term={recordTerm(record, criteria, language)} relevance="likely" readerEnabled={readerEnabled} canWrite={canWrite} canBrief={canBrief} action={action}
        onOpen={element => onOpen(record, element)} />)}</ul>
      {likelyAll.length > likely.length && <button type="button" className="feed-show-all" onClick={onShowAll}>
        {t.showAll(likelyAll.length)}
      </button>}
    </section>}
    {passing.length > 0 && <p className="feed-passing-note">{t.mentions(visible.length, likelyAll.length)}</p>}
    {passing.length > 0 && <details className="feed-passing" id="feed-passing">
      <summary>{t.passing} <span className="feed-count-badge">{passing.length}</span></summary>
      <p className="feed-passing-note">{t.passingRule}</p>
      <ul>{passing.map(item => <FeedRow key={`passing-${item.record.recordKey}`} record={item.record} criteria={criteria}
        language={language} selected={readerKey === item.record.recordKey} flagsEnabled={flagsEnabled}
        term={item.term} relevance="passing" readerEnabled={readerEnabled} canWrite={canWrite} canBrief={canBrief} action={action} onOpen={element => onOpen(item.record, element)} />)}</ul>
    </details>}
    {dismissed.length > 0 && <details className="feed-dismissed">
      <summary>{t.dismissed} <span className="feed-count-badge">{dismissed.length}</span></summary>
      <ul>{dismissed.map(item => <DismissedRow key={`dismissed-${item.record.recordKey}`} record={item.record}
        dismissal={item.dismissal} term={item.term} language={language} canWrite={canWrite} canBrief={canBrief} action={action} />)}</ul>
    </details>}
    <details className="feed-all">
      <summary>{t.allMatchesAudit} <span className="feed-count-badge">{visible.length}</span></summary>
      <ul>{visible.map(record => <FeedRow key={`all-${record.recordKey}`} record={record} criteria={criteria}
        language={language} selected={readerKey === record.recordKey} flagsEnabled={flagsEnabled}
        term={recordTerm(record, criteria, language)} readerEnabled={readerEnabled} canWrite={canWrite} canBrief={canBrief} action={action}
        onOpen={element => onOpen(record, element)} />)}</ul>
    </details>
  </>;
}

function DismissedRow({ record, dismissal, term, language, canWrite, canBrief, action }: {
  record: FeedRecord; dismissal: Dismissal; term: string; language: Language; canWrite: boolean; canBrief: boolean; action: string;
}) {
  const t = copy[language];
  const segments = metaSegments(record, language);
  const evidenceActions = editableFeedEvidenceActions(record, canWrite, action, canBrief);
  return <li className="feed-row feed-row-dismissed">
    <div className="feed-row-main">
      <span className="feed-row-title" lang={record.meta.language}>{record.title}</span>
      <span className="feed-row-meta">{segments.join(' · ')}</span>
      <span className="feed-row-why">{dismissalReasonLabels[language][dismissal.reason]} · {t.dismissedBy(dismissal.createdBy)}</span>
    </div>
    <div className="feed-row-aside">
      {evidenceActions && <PolicyFileEvidenceActions actions={evidenceActions} language={language} />}
      <Form method="post">
        <input type="hidden" name="recordKey" value={record.recordKey} />
        <input type="hidden" name="term" value={term} />
        <input type="hidden" name="intent" value="undismiss" />
        <button type="submit" className="feed-undo">{t.undo}</button>
      </Form>
    </div>
  </li>;
}

function FeedRow({ record, criteria, language, selected, flagsEnabled, term, relevance, readerEnabled, canWrite, canBrief, action, onOpen }: {
  record: FeedRecord; criteria: Criteria; language: Language; selected: boolean; flagsEnabled: boolean;
  term: string; relevance?: 'likely' | 'passing'; readerEnabled: boolean; canWrite: boolean; canBrief: boolean; action: string;
  onOpen: (element: HTMLButtonElement) => void;
}) {
  const t = copy[language];
  const segments = metaSegments(record, language);
  const mobileSegments = mobileMetaSegments(record, language);
  const why = whyClause(record, criteria, language, segments);
  const state = rowState(record, language);
  const marker = record.meta.language?.toUpperCase();
  const flagged = record.flags.length > 0;
  const tag = relevance === 'passing' ? (record.matchReasons.includes('term') ? t.tagTermOnly : t.tagOneMention) : null;
  const evidenceActions = editableFeedEvidenceActions(record, canWrite, action, canBrief);
  const headline = <>
    <span className="feed-row-title" lang={record.meta.language}>{record.title}</span>
    <span className="feed-row-meta">
      <span className="feed-meta-full">{metaParts(segments)}</span>
      <span className="feed-meta-short">{metaParts(mobileSegments)}</span>
    </span>
  </>;
  return <li className="feed-row" data-selected={selected || undefined} data-flagged={flagged || undefined}>
    {flagged && <span className="feed-flag-dot" aria-hidden="true" />}
    <div className="feed-row-main">
      {readerEnabled
        ? <button type="button" className="feed-row-open" onClick={event => onOpen(event.currentTarget)}>{headline}</button>
        : record.meta.officialUrl
          ? <a className="feed-row-open" href={record.meta.officialUrl} target="_blank" rel="noopener noreferrer">{headline}</a>
          : <div className="feed-row-open">{headline}</div>}
      {relevance === 'passing' ? <details className="feed-passing-why">
        <summary>{tag}</summary>
        <p>{t.passingWhy}</p>
      </details> : why && <span className="feed-row-why">{why}</span>}
    </div>
    <div className="feed-row-aside">
      {state && <span className="feed-row-state">{state}</span>}
      {marker && <span className="feed-row-lang">{marker}</span>}
      {evidenceActions && <PolicyFileEvidenceActions actions={evidenceActions} language={language} />}
      <RowFlags record={record} language={language} enabled={flagsEnabled} term={term} />
    </div>
  </li>;
}
