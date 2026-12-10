import { truncate } from '@chester-hill-solutions/corpus';
import { normalizeForSearch } from '../text';
import { createPolicyFileDismissals, createPolicyFileFlags, createPolicyFileReviewState, type PolicyFileFeedDismissal } from './policy-file-flags.server';
import { createPolicyFiles } from './policy-files.server';
import { createPolicyFileStructuralLinks, type PolicyFileStructuralLink, type StructuralLinkTargetType } from './policy-file-links.server';
import { createPolicyGazette } from './policy-gazette.server';
import { createPolicySetups } from './policy-setup.server';
import type { ResolvedWorkspace } from './workspace-access.server';
import { buildFeedWeekChange, defaultFeedCoverage, latestFeedDateISO, normalizeFeedRecordDates, relevanceFor, upcomingRecordKeys, feedResponseSchema, type FeedCoverage, type FeedMatchReason, type FeedMeta, type FeedRecord, type FeedWeekChange } from './policy-file-feed';
import type { GazetteReference } from './policy-gazette';
import type { WatchedProvision } from './policy-watch';

type FileActor = { workspaceId: string; userId: string; fileId: string };
type FeedScope = { draft?: { question: string; termEn: string; termFr: string; exclusionsEn: string[]; exclusionsFr: string[] } | null };

const questionStopwords = new Set(['about', 'after', 'before', 'between', 'could', 'does', 'from', 'have', 'into', 'should',
  'that', 'their', 'there', 'these', 'they', 'this', 'what', 'when', 'where', 'which', 'while', 'with', 'would']);

function questionKeywords(question: string) {
  return [...new Set(normalizeForSearch(question).split(/[^a-z0-9]+/u).filter(word => word.length >= 4 && !questionStopwords.has(word)))];
}

function termFor(language: 'en' | 'fr', scope: FeedScope) {
  return language === 'en' ? scope.draft?.termEn ?? '' : scope.draft?.termFr ?? '';
}
function exclusionsFor(language: 'en' | 'fr', scope: FeedScope) {
  return language === 'en' ? scope.draft?.exclusionsEn ?? [] : scope.draft?.exclusionsFr ?? [];
}

function matched(text: string, scope: FeedScope, language: 'en' | 'fr', keywords: string[]) {
  const haystack = normalizeForSearch(text);
  const term = normalizeForSearch(termFor(language, scope));
  const excludedBy = exclusionsFor(language, scope).find(phrase => phrase && haystack.includes(normalizeForSearch(phrase)));
  const reasons: FeedMatchReason[] = [];
  if (term && haystack.includes(term)) reasons.push('term');
  if (keywords.some(keyword => haystack.includes(keyword))) reasons.push('question');
  const excluded = Boolean(term && haystack.includes(term) && excludedBy);
  if (excluded) reasons.push('excluded');
  return { excluded, excludedBy, reasons };
}

type EvidenceRow = { sourceId: string; language: 'en' | 'fr'; citation: string; act: string; section: string;
  excerpt: string | null; observedAt: string; watchId: string | null };
type NoteRow = { id: string; body: string; author: string | null; createdAt: number };

function row(input: Omit<FeedRecord, 'matchReasons' | 'hiddenExclusionCount' | 'flags'>, match: FeedMatchReason[], flags: FeedRecord['flags']): FeedRecord {
  return { ...input, matchReasons: match, hiddenExclusionCount: 0, flags };
}


function noteRows(notes: readonly NoteRow[], scope: FeedScope, keywords: string[], byKey: Map<string, FeedRecord['flags']>) {
  const rows: FeedRecord[] = [];
  let hidden = 0;
  for (const note of notes) {
    const key = 'note:' + note.id;
    const match = matched(note.body, scope, 'en', keywords);
    if (match.excluded) hidden += 1;
    rows.push(row({ recordKey: key, source: 'note', kind: 'Note', title: truncate(note.body, 90),
      meta: { type: 'Shared note', body: note.author ?? undefined, date: new Date(note.createdAt).toISOString(), saved: true },
      saved: true, tracked: false, excerpt: note.body, excludedBy: match.excludedBy,
      reader: { path: '?reader=' + encodeURIComponent(key), contentState: 'full' } },
    ['saved', ...match.reasons], byKey.get(key) ?? []));
  }
  return { rows, hidden };
}

function evidenceRows(evidence: readonly EvidenceRow[], scope: FeedScope, keywords: string[], byKey: Map<string, FeedRecord['flags']>) {
  const rows: FeedRecord[] = [];
  let hidden = 0;
  for (const item of evidence) {
    const key = 'evidence:' + item.sourceId + ':' + item.language;
    const match = matched([item.citation, item.act, item.section, item.excerpt ?? ''].join(' '), scope, item.language, keywords);
    if (match.excluded) hidden += 1;
    rows.push(row({ recordKey: key, source: 'evidence', kind: 'Provision', title: item.citation,
      meta: { type: 'Saved source', body: item.act, date: item.observedAt, language: item.language, saved: true },
      saved: true, tracked: Boolean(item.watchId), excerpt: item.excerpt ?? undefined,
      excludedBy: match.excludedBy,
      reader: { path: '?reader=' + encodeURIComponent(key), contentState: item.excerpt ? 'excerpt' : 'metadata-only' } },
    ['saved', ...match.reasons], byKey.get(key) ?? []));
  }
  return { rows, hidden };
}



/** The bounded explicit range checked live on every file-feed load (92 days). */
export function gazetteCheckedRange(now = new Date()) {
  const until = now.toISOString().slice(0, 10);
  const sinceDate = new Date(now.getTime() - 91 * 86_400_000);
  return { since: sinceDate.toISOString().slice(0, 10), until };
}

function previewQuery(scope: FeedScope, language: 'en' | 'fr') {
  const draft = scope.draft;
  if (!draft || (!draft.termEn && !draft.termFr && !draft.question)) return null;
  const term = language === 'fr' ? draft.termFr : draft.termEn;
  const range = gazetteCheckedRange();
  return { question: draft.question, termEn: language === 'en' ? term : '', termFr: language === 'fr' ? term : '',
    exclusionsEn: draft.exclusionsEn.join('\n'), exclusionsFr: draft.exclusionsFr.join('\n'), language, limit: 20,
    gazetteSince: range.since, gazetteUntil: range.until };
}

async function readPreviewFeed(
  request: ((path: string, query: Record<string, string | number>) => Promise<Response>) | undefined,
  scope: FeedScope, byKey: Map<string, FeedRecord['flags']>, language: 'en' | 'fr',
): Promise<{ records: FeedRecord[]; coverage?: FeedCoverage[]; hidden: number; checkedAt: string | null }> {
  const query = previewQuery(scope, language);
  if (!request || !query) return { records: [], hidden: 0, checkedAt: null };
  try {
    const response = await request('/api/workspace/feed', query);
    if (response.status !== 200) { await response.body?.cancel(); return { records: [], hidden: 0, checkedAt: null }; }
    const parsed = feedResponseSchema.safeParse(await response.json());
    if (!parsed.success) return { records: [], hidden: 0, checkedAt: null };
    return {
      checkedAt: parsed.data.checkedAt,
      coverage: parsed.data.coverage,
      hidden: parsed.data.hiddenExclusionCount,
      records: parsed.data.records.map(record => ({ ...record, hiddenExclusionCount: 0,
        flags: byKey.get(record.recordKey) ?? record.flags,
        reader: { ...record.reader, path: `?reader=${encodeURIComponent(record.recordKey)}` } })),
    };
  } catch {
    return { records: [], hidden: 0, checkedAt: null };
  }
}

function feedScore(item: FeedRecord) {
  return item.saved || item.tracked || item.matchReasons.includes('structural-link') || item.flags.length > 0 ? 3
    : item.matchReasons.includes('term') ? 2 : item.matchReasons.includes('question') ? 1 : 0;
}

type SavedRowInput = Omit<FeedRecord, 'matchReasons' | 'hiddenExclusionCount' | 'flags'>;
type AddMatched = (input: SavedRowInput, text: string, language: 'en' | 'fr', base: FeedMatchReason[]) => void;

function addSavedRows(references: readonly GazetteReference[], watches: readonly WatchedProvision[],
  gazetteWatches: readonly { language: 'en' | 'fr'; term: string; page?: { checkedAt?: string } | null }[],
  evidenceKeys: Set<string>, addMatched: AddMatched) {
  for (const reference of references) {
    const key = `gazette:${reference.sourceId}:${reference.language}`;
    addMatched({ recordKey: key, source: 'gazette', kind: reference.gazette.kind, title: reference.citation,
      meta: { type: reference.language === 'fr' ? 'Référence enregistrée' : 'Saved Gazette reference',
        subtype: reference.language === 'fr' ? `Partie ${reference.gazette.part}` : `Part ${reference.gazette.part}`,
        body: `Part ${reference.gazette.part}`, date: reference.gazette.publicationDate,
        language: reference.language, saved: true, officialUrl: reference.sourceUrl }, saved: true, tracked: false,
      reader: { path: `?reader=${encodeURIComponent(key)}`, contentState: 'metadata-only' } },
    reference.citation, reference.language, ['saved']);
  }
  for (const watch of watches) {
    if (evidenceKeys.has(`${watch.sourceId}:${watch.language}`)) continue;
    const key = `watch:${watch.id}`;
    addMatched({ recordKey: key, source: 'evidence', kind: 'Followed provision', title: watch.citation,
      meta: { type: 'Followed provision', body: watch.sourceUrl, date: new Date(watch.followedAt).toISOString(), language: watch.language },
      saved: false, tracked: true,
      reader: { path: `?reader=${encodeURIComponent(key)}`, contentState: 'metadata-only' } },
    watch.citation, watch.language, ['saved']);
  }
  for (const watch of gazetteWatches) {
    const key = `gazette-term:${watch.language}`;
    addMatched({ recordKey: key, source: 'gazette', kind: 'Gazette watch term', title: watch.term,
      meta: { type: watch.language === 'fr' ? 'Terme de veille' : 'Gazette watch term',
        subtype: watch.language === 'fr' ? 'Terme de veille' : 'Gazette watch term',
        date: watch.page?.checkedAt, language: watch.language }, saved: false, tracked: false,
      reader: { path: `?reader=${encodeURIComponent(key)}`, contentState: 'metadata-only' } },
    watch.term, watch.language, ['saved']);
  }
}

function addStructuralLinks(rows: FeedRecord[], links: readonly PolicyFileStructuralLink[],
  byKey: Map<string, FeedRecord['flags']>, language: 'en' | 'fr') {
  const labels: Record<StructuralLinkTargetType, { en: string; fr: string }> = {
    bill: { en: 'Bill', fr: 'Projet de loi' },
    study: { en: 'Committee study', fr: 'Étude de comité' },
    report: { en: 'Committee report', fr: 'Rapport du comité' },
    'government-response': { en: 'Government response', fr: 'Réponse du gouvernement' },
  };
  for (const link of links) {
    const existing = rows.find(item => item.recordKey === link.recordKey);
    if (existing) {
      if (!existing.matchReasons.includes('structural-link')) existing.matchReasons.push('structural-link');
      continue;
    }
    rows.push({
      recordKey: link.recordKey, source: link.source, kind: link.kind, title: link.title,
      meta: { type: labels[link.targetType][language], subtype: labels[link.targetType][language],
        date: link.date, language: link.language, officialUrl: link.officialUrl },
      matchReasons: ['structural-link'], hiddenExclusionCount: 0, flags: byKey.get(link.recordKey) ?? [],
      saved: false, tracked: false, reader: { path: `?reader=${encodeURIComponent(link.recordKey)}`, contentState: 'metadata-only' },
    });
  }
}

/**
 * A live Gazette row and an explicitly saved reference to the same record
 * (same official citation URL) are one record: keep the saved row, enrich
 * it with the live term match and metadata, and drop the duplicate. Saved
 * references remain even when the live check is unavailable, because the
 * saved rows are built before any preview call.
 */
function mergeLiveGazetteMeta(saved: FeedMeta, live: FeedMeta): FeedMeta {
  return { ...saved, subtype: saved.subtype ?? live.subtype,
    deadline: saved.deadline ?? live.deadline, deadlineAt: saved.deadlineAt ?? live.deadlineAt,
    deadlineState: saved.deadlineState ?? live.deadlineState,
    deadlineDateISO: saved.deadlineDateISO ?? live.deadlineDateISO,
    body: live.body ?? saved.body };
}

function mergeSavedGazetteReferences(rows: FeedRecord[]) {
  const savedByUrl = new Map<string, FeedRecord>();
  for (const row of rows) {
    if (row.source === 'gazette' && row.saved && row.meta.officialUrl) savedByUrl.set(row.meta.officialUrl, row);
  }
  if (!savedByUrl.size) return;
  for (let index = rows.length - 1; index >= 0; index -= 1) {
    const row = rows[index];
    if (!row || row.source !== 'gazette' || row.saved || !row.meta.officialUrl) continue;
    const saved = savedByUrl.get(row.meta.officialUrl);
    if (!saved || saved === row) continue;
    if (row.matchReasons.includes('term') && !saved.matchReasons.includes('term')) saved.matchReasons.push('term');
    saved.meta = mergeLiveGazetteMeta(saved.meta, row.meta);
    rows.splice(index, 1);
  }
}

export async function readPolicyFileFeed(database: D1Database, actor: FileActor, options: {
  committeeRequest?: (path: string, query: Record<string, string | number>) => Promise<Response>;
  language?: 'en' | 'fr';
  resolved?: ResolvedWorkspace;
} = {}): Promise<{
  rows: FeedRecord[]; coverage: FeedCoverage[]; hiddenExclusionCount: number; hasCriteria: boolean;
  comingUpKeys: string[]; dismissals: PolicyFileFeedDismissal[]; checkedAt: string | null;
  weekChange: FeedWeekChange; reviewedAt: string | null;
}> {
  const files = createPolicyFiles(database);
  const gazette = createPolicyGazette(database);
  const flags = createPolicyFileFlags(database);
  const dismissals = createPolicyFileDismissals(database);
  const structuralLinks = createPolicyFileStructuralLinks(database);
  const [record, setup, references, gazetteFile, watchResult, flagRows, dismissalRows, linkRows, reviewedAt] = await Promise.all([
    files.read(actor, undefined, options.resolved),
    createPolicySetups(database).readFileSetup(actor, options.resolved),
    gazette.references(actor),
    gazette.read(actor, options.resolved),
    files.readWatches(actor, options.resolved),
    // Flags are additive; a missing migration must not take the feed down.
    flags.list(actor).catch(() => []),
    dismissals.list(actor).catch(() => []),
    // A missing migration must not take the feed down; the links are additive.
    structuralLinks.list(actor).catch(() => []),
    // Per-user-per-file Reviewed baseline; additive like flags above.
    createPolicyFileReviewState(database).read(actor).catch(() => null),
  ]);
  const scope: FeedScope = { draft: setup?.draft ?? null };
  const keywords = questionKeywords(scope.draft?.question ?? '');
  const byKey = new Map<string, FeedRecord['flags']>();
  for (const flag of flagRows) byKey.set(flag.recordKey, [...(byKey.get(flag.recordKey) ?? []), flag.flag]);
  const rows: FeedRecord[] = [];
  let hiddenExclusionCount = 0;
  const addMatched = (input: Omit<FeedRecord, 'matchReasons' | 'hiddenExclusionCount' | 'flags'>, text: string,
    language: 'en' | 'fr', base: FeedMatchReason[]) => {
    const match = matched(text, scope, language, keywords);
    if (match.excluded) hiddenExclusionCount += 1;
    rows.push(row({ ...input, excludedBy: match.excludedBy }, [...base, ...match.reasons], byKey.get(input.recordKey) ?? []));
  };

  const evidenceKeys = new Set(record.evidence.map(item => `${item.sourceId}:${item.language}`));
  const evidenceResult = evidenceRows(record.evidence, scope, keywords, byKey);
  rows.push(...evidenceResult.rows);
  hiddenExclusionCount += evidenceResult.hidden;
  const noteResult = noteRows(record.notes, scope, keywords, byKey);
  rows.push(...noteResult.rows);
  hiddenExclusionCount += noteResult.hidden;
  addSavedRows(references, watchResult.watches, gazetteFile.watches, evidenceKeys, addMatched);

  let coverage = defaultFeedCoverage();
  const preview = await readPreviewFeed(options.committeeRequest, scope, byKey, options.language ?? 'en');
  coverage = preview.coverage ?? coverage;
  hiddenExclusionCount += preview.hidden;
  rows.push(...preview.records);
  mergeSavedGazetteReferences(rows);

  // A structural link is a direct, analyst-chosen match. It is added to the
  // row it resolves to, or materialized from its stored snapshot when the feed
  // did not return that record for the current terms.
  addStructuralLinks(rows, linkRows, byKey, options.language ?? 'en');

  // Emission boundary: normalize every row's date/deadline to ISO dates.
  const finalRows = rows.map(normalizeFeedRecordDates);
  finalRows.sort((left, right) => feedScore(right) - feedScore(left) || right.meta.date?.localeCompare(left.meta.date ?? '') || left.title.localeCompare(right.title));
  const hasCriteria = Boolean(scope.draft?.question || scope.draft?.termEn || scope.draft?.termFr);
  const comingUpKeys = upcomingRecordKeys(finalRows, Date.now());
  // checkedAt honesty: the preview check time when the live check ran,
  // otherwise the latest record date on the file (never a fabricated now).
  const latestDate = latestFeedDateISO(finalRows);
  // Fallback is a date, not a fabricated check instant: formatDate renders
  // date-only values on their stated calendar day in every timezone.
  const checkedAt = preview.checkedAt ?? latestDate ?? null;
  const language = options.language ?? 'en';
  // Mirror the UI's per-record term choice (recordTerm by record language)
  // for both classification and dismissal matching.
  const termByLanguage = { en: termFor('en', scope), fr: termFor('fr', scope) };
  const dismissedTerms = new Set(Object.values(termByLanguage).map(term => normalizeForSearch(term)).filter(Boolean));
  const dismissedRecordKeys = dismissalRows
    .filter(dismissal => dismissedTerms.size === 0 || dismissedTerms.has(dismissal.term))
    .map(dismissal => dismissal.recordKey);
  const classified = finalRows.filter(row => relevanceFor(row, termByLanguage[row.meta.language ?? language]) === 'likely'
    || relevanceFor(row, termByLanguage[row.meta.language ?? language]) === 'passing');
  const weekChange = buildFeedWeekChange(classified, coverage, {
    reviewedAt, checkedAt, dismissedRecordKeys, hasCriteria });
  return { rows: finalRows, coverage, hiddenExclusionCount, hasCriteria, comingUpKeys,
    dismissals: dismissalRows, checkedAt, weekChange, reviewedAt };
}
