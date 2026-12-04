import { truncate } from '@chester-hill-solutions/corpus';
import { normalizeForSearch } from '../text';
import { createPolicyFileFlags } from './policy-file-flags.server';
import { createPolicyFiles } from './policy-files.server';
import { createPolicyGazette } from './policy-gazette.server';
import { createPolicySetups } from './policy-setup.server';
import { defaultFeedCoverage, type FeedCoverage, type FeedMatchReason, type FeedRecord } from './policy-file-feed';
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

function row(input: Omit<FeedRecord, 'matchReasons' | 'hiddenExclusionCount' | 'flags'>, match: FeedMatchReason[], flags: FeedRecord['flags']): FeedRecord {
  return { ...input, matchReasons: match, hiddenExclusionCount: 0, flags };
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


export async function readPolicyFileFeed(database: D1Database, actor: FileActor): Promise<{
  rows: FeedRecord[]; coverage: FeedCoverage[]; hiddenExclusionCount: number; hasCriteria: boolean; checkedAt: null;
}> {
  const files = createPolicyFiles(database);
  const gazette = createPolicyGazette(database);
  const flags = createPolicyFileFlags(database);
  const [record, setup, references, gazetteFile, watchResult, flagRows] = await Promise.all([
    files.read(actor),
    createPolicySetups(database).readFileSetup(actor),
    gazette.references(actor),
    gazette.read(actor),
    files.readWatches(actor),
    // Flags are additive; a missing migration must not take the feed down.
    flags.list(actor).catch(() => []),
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
  for (const note of record.notes) {
    const key = `note:${note.id}`;
    addMatched({ recordKey: key, source: 'note', kind: 'Note', title: truncate(note.body, 90),
      meta: { type: 'Shared note', body: note.author ?? undefined, date: new Date(note.createdAt).toISOString(), saved: true },
      saved: true, tracked: false, excerpt: note.body,
      reader: { path: `?reader=${encodeURIComponent(key)}`, contentState: 'full' } },
    note.body, 'en', ['saved']);
  }
  for (const reference of references) {
    const key = `gazette:${reference.sourceId}:${reference.language}`;
    addMatched({ recordKey: key, source: 'gazette', kind: 'Gazette record', title: reference.citation,
      meta: { type: 'Saved Gazette reference', body: `Part ${reference.gazette.part}`, date: reference.gazette.publicationDate,
        language: reference.language, saved: true }, saved: true, tracked: false,
      reader: { path: `?reader=${encodeURIComponent(key)}`, contentState: 'metadata-only' } },
    reference.citation, reference.language, ['saved']);
  }
  for (const watch of watchResult.watches) {
    if (evidenceKeys.has(`${watch.sourceId}:${watch.language}`)) continue;
    const key = `watch:${watch.id}`;
    addMatched({ recordKey: key, source: 'evidence', kind: 'Followed provision', title: watch.citation,
      meta: { type: 'Followed provision', body: watch.sourceUrl, date: new Date(watch.followedAt).toISOString(), language: watch.language },
      saved: false, tracked: true,
      reader: { path: `?reader=${encodeURIComponent(key)}`, contentState: 'metadata-only' } },
    watch.citation, watch.language, ['saved']);
  }
  for (const watch of gazetteFile.watches) {
    const key = `gazette-term:${watch.language}`;
    addMatched({ recordKey: key, source: 'gazette', kind: 'Gazette watch term', title: watch.term,
      meta: { type: 'Gazette watch', date: watch.page?.checkedAt, language: watch.language }, saved: false, tracked: true,
      reader: { path: `?reader=${encodeURIComponent(key)}`, contentState: 'metadata-only' } },
    watch.term, watch.language, ['saved']);
  }

  const score = (item: FeedRecord) => item.saved || item.tracked || item.flags.length > 0 ? 3
    : item.matchReasons.includes('term') ? 2 : item.matchReasons.includes('question') ? 1 : 0;
  rows.sort((left, right) => score(right) - score(left) || right.meta.date?.localeCompare(left.meta.date ?? '') || left.title.localeCompare(right.title));
  const hasCriteria = Boolean(scope.draft?.question || scope.draft?.termEn || scope.draft?.termFr);
  return { rows, coverage: defaultFeedCoverage(), hiddenExclusionCount, hasCriteria, checkedAt: null };
}
