import { truncate } from '@chester-hill-solutions/corpus';
import { normalizeForSearch } from '../text';
import { createPolicyFileDismissals, createPolicyFileFlags, createPolicyFileReviewState, type PolicyFileFeedDismissal } from './policy-file-flags.server';
import { createPolicyFiles } from './policy-files.server';
import type { PolicySourceEvidenceInput } from './policy-evidence.server';
import { createPolicyFileStructuralLinks, type PolicyFileStructuralLink, type StructuralLinkTargetType } from './policy-file-links.server';
import { createPolicyGazette } from './policy-gazette.server';
import { createPolicySetups } from './policy-setup.server';
import { detectLanguage } from '../language';
import type { ResolvedWorkspace } from './workspace-access.server';
import { buildFeedWeekChange, defaultFeedCoverage, feedCoverageMatrixAllClear, feedCoverageMatrixCells, feedRecordUpdatedDate, latestFeedDateISO, normalizeFeedRecordDates, relevanceFor, upcomingRecordKeys, feedResponseSchema, feedObservationSchema, type FeedObservation, type FeedCoverage, type FeedMatchReason, type FeedMeta, type FeedRecord, type FeedWeekChange } from './policy-file-feed';
import type { GazetteReference } from './policy-gazette';
import type { SavedGazetteReference } from './policy-gazette.server';
import type { WatchedProvision } from './policy-watch';
import type { PolicyCriteria } from './policy-criteria';
import { policyBriefSourceKey } from './policy-source-evidence';

type FileActor = { workspaceId: string; userId: string; fileId: string };
type FeedScope = { draft?: { question: string; termEn: string; termFr: string; exclusionsEn: string[]; exclusionsFr: string[] } | null };

/** Dismissals that apply to the file's current criteria terms, matching the file feed's terms. */
export function feedDismissedRecordKeys(
  dismissals: readonly PolicyFileFeedDismissal[], terms: readonly string[],
) {
  const dismissedTerms = new Set(terms.map(term => normalizeForSearch(term)).filter(Boolean));
  return dismissals
    .filter(dismissal => dismissedTerms.size === 0 || dismissedTerms.has(dismissal.term))
    .map(dismissal => dismissal.recordKey);
}

function evidenceInputForFeedRecord(record: FeedRecord): PolicySourceEvidenceInput | null {
  const language = record.meta.language;
  const officialUrl = record.meta.officialUrl;
  if (!language || !officialUrl) return null;
  if (record.source === 'bill' && record.bill && record.matchReasons.includes('term')) {
    return { source: 'bill', ...record.bill, language, title: record.title, officialUrl };
  }
  if (record.source === 'consultation' && record.consultation && record.matchReasons.includes('term')) {
    const consultation = record.consultation;
    if (consultation.language !== language || consultation.officialUrl !== officialUrl
      || consultation.title !== record.title) return null;
    return { source: 'consultation', id: consultation.id, ownerOrg: consultation.ownerOrg,
      registrationNumber: consultation.registrationNumber, language: consultation.language,
      title: consultation.title, issuer: consultation.issuer, statusCode: consultation.statusCode,
      status: consultation.status, startDate: consultation.startDate, endDate: consultation.endDate,
      officialUrl: consultation.officialUrl, sourceLinkKind: consultation.sourceLinkKind,
      sourceLinkGap: consultation.sourceLinkGap, observedAt: consultation.observedAt,
      revision: consultation.revision, firstObservedAt: consultation.firstObservedAt, excerpt: null };
  }
  const sourceDate = record.meta.dateISO ?? record.meta.date ?? null;
  if (record.source === 'committee' || record.source === 'committee-report') {
    const match = /^committee(?:-report)?:([\s\S]+):(en|fr)$/u.exec(record.recordKey);
    if (!match || match[2] !== language) return null;
    return { source: 'committee', sourceId: match[1]!, language, kind: record.kind, title: record.title,
      citation: record.title, officialUrl, sourceDate, excerpt: null };
  }
  if (record.source === 'hansard') {
    const match = /^hansard:([\s\S]+)$/u.exec(record.recordKey);
    const chamber = record.meta.chamber;
    const speaker = record.meta.speaker ?? record.title;
    if (!match || !chamber || !speaker) return null;
    return { source: 'hansard', sourceId: match[1]!, language, kind: record.kind, title: speaker,
      citation: record.title, officialUrl, sourceDate, chamber, speaker, excerpt: null };
  }
  return null;
}

async function attachEvidenceProofs(records: readonly FeedRecord[], files: ReturnType<typeof createPolicyFiles>, actor: FileActor) {
  return Promise.all(records.map(async record => {
    const input = evidenceInputForFeedRecord(record);
    if (!input) return record;
    const issued = await files.issueSourceEvidenceProof(actor, input);
    return issued ? { ...record, evidenceProof: issued.proof, sourceKey: issued.sourceKey } : record;
  }));
}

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

export function policyFileFeedQuery(criteria: PolicyCriteria | null | undefined, language: 'en' | 'fr') {
  const draft = criteria;
  if (!draft || (!draft.termEn && !draft.termFr && !draft.question)) return null;
  const range = gazetteCheckedRange();
  return { question: draft.question, termEn: draft.termEn, termFr: draft.termFr,
    exclusionsEn: draft.exclusionsEn.join('\n'), exclusionsFr: draft.exclusionsFr.join('\n'), language, limit: 20,
    gazetteSince: range.since, gazetteUntil: range.until };
}

function previewQuery(scope: FeedScope, language: 'en' | 'fr') {
  return policyFileFeedQuery(scope.draft ?? null, language);
}

function monitoredFeedLanguages(scope: FeedScope): ('en' | 'fr')[] {
  const draft = scope.draft;
  if (!draft) return [];
  const configured = (['en', 'fr'] as const).filter(language => Boolean(draft[language === 'en' ? 'termEn' : 'termFr']));
  if (configured.length) return configured;
  const questionTerms = draft.question.split(/\s+/u).filter(word => word.length >= 4).slice(0, 4).join(' ');
  return questionTerms ? [detectLanguage(draft.question)] : [];
}

async function feedCriteriaHash(scope: FeedScope, monitoredLanguages: readonly ('en' | 'fr')[]) {
  const draft = scope.draft;
  const canonical = JSON.stringify({
    contract: 'policy-file-feed-preview.v1',
    question: draft?.question ?? '', termEn: draft?.termEn ?? '', termFr: draft?.termFr ?? '',
    exclusionsEn: draft?.exclusionsEn ?? [], exclusionsFr: draft?.exclusionsFr ?? [],
    monitoredLanguages,
  });
  const digest = await crypto.subtle.digest('SHA-256', new TextEncoder().encode(canonical));
  return [...new Uint8Array(digest)].map(byte => byte.toString(16).padStart(2, '0')).join('');
}

type StoredObservation = Omit<FeedObservation, 'monitoredLanguages' | 'latestDocumentAt'> & { criteriaHash: string };

/**
 * Reserve before network I/O. Only attempt metadata/generation advance: a
 * prior durable outcome, last_success_at and coverage_through stay intact
 * while the request is in flight or if the transient preview fails.
 */
async function reserveFeedAttempt(database: D1Database, actor: FileActor, criteriaHash: string,
  monitoredLanguages: readonly ('en' | 'fr')[], attemptedAt: string) {
  const reserved = await database.prepare(`INSERT INTO policy_file_feed_observation
    (workspace_id,file_id,criteria_hash,monitored_languages,outcome,attempted_at,last_success_at,coverage_through,
      attempt_generation,last_success_generation)
    VALUES (?1,?2,?3,?4,'unknown',?5,NULL,NULL,1,0)
    ON CONFLICT(workspace_id,file_id,criteria_hash) DO UPDATE SET
      monitored_languages=excluded.monitored_languages,
      attempted_at=excluded.attempted_at,
      attempt_generation=policy_file_feed_observation.attempt_generation+1
    RETURNING attempt_generation AS attemptGeneration`)
    .bind(actor.workspaceId, actor.fileId, criteriaHash, JSON.stringify(monitoredLanguages), attemptedAt)
    .first<{ attemptGeneration: number }>();
  if (!reserved) throw new Error('Could not reserve the policy-file feed observation attempt.');
  return reserved.attemptGeneration;
}

/**
 * Write a definitive outcome only. Older completions cannot replace the latest
 * outcome or a newer success; callers must not call this for transient preview
 * fetch/parse failures (those preserve the prior durable row untouched).
 */
async function finishFeedAttempt(database: D1Database, actor: FileActor, criteriaHash: string,
  attemptGeneration: number, outcome: FeedObservation['outcome'], lastSuccessAt: string | null) {
  return database.prepare(`UPDATE policy_file_feed_observation SET
    outcome=CASE WHEN attempt_generation=?4 THEN ?5 ELSE outcome END,
    last_success_at=CASE WHEN ?6=1 AND attempt_generation=?4 AND ?4>last_success_generation
      THEN ?7 ELSE last_success_at END,
    last_success_generation=CASE WHEN ?6=1 AND attempt_generation=?4 AND ?4>last_success_generation
      THEN ?4 ELSE last_success_generation END
    WHERE workspace_id=?1 AND file_id=?2 AND criteria_hash=?3
    RETURNING criteria_hash AS criteriaHash,outcome,attempted_at AS attemptedAt,
      last_success_at AS lastSuccessAt,coverage_through AS coverageThrough`)
    .bind(actor.workspaceId, actor.fileId, criteriaHash, attemptGeneration, outcome,
      lastSuccessAt ? 1 : 0, lastSuccessAt)
    .first<StoredObservation>();
}

async function readStoredFeedObservation(database: D1Database, actor: FileActor, criteriaHash: string) {
  return database.prepare(`SELECT criteria_hash AS criteriaHash,outcome,
    attempted_at AS attemptedAt,last_success_at AS lastSuccessAt,coverage_through AS coverageThrough
    FROM policy_file_feed_observation WHERE workspace_id=?1 AND file_id=?2 AND criteria_hash=?3`)
    .bind(actor.workspaceId, actor.fileId, criteriaHash).first<StoredObservation>();
}

const previewMaxAttempts = 2;
const previewDefaultRetryDelayMs = 150;

function previewRetryableStatus(status: number) {
  return status === 408 || status === 429 || status >= 500;
}

async function waitForPreviewRetry(delayMs: number) {
  if (delayMs <= 0) return;
  await new Promise<void>(resolve => setTimeout(resolve, delayMs));
}

async function cancelPreviewBody(response: Response) {
  try { await response.body?.cancel(); } catch { /* best effort: body may already be disturbed */ }
}

type PreviewReadResult = {
  records: FeedRecord[];
  coverage?: FeedCoverage[];
  hidden: number;
  checkedAt: string | null;
  attemptedAt: string | null;
  /** Definitive outcome only; null means transient preview-unavailable. */
  outcome: FeedObservation['outcome'] | null;
  lastSuccessAt: string | null;
  /** True only when the HTTP 200 response parsed as a valid feed contract. */
  definitive: boolean;
  /** Transient preview fetch/parse failure; never written as a durable outcome. */
  previewUnavailable: boolean;
};

/**
 * Read the one bounded preview GET. A single short retry is allowed for
 * transient transport/timeout/429/5xx failures; malformed or invalid 200
 * responses are treated as preview-unavailable without inventing failure.
 */
async function readPreviewFeed(
  request: ((path: string, query: Record<string, string | number>) => Promise<Response>) | undefined,
  query: ReturnType<typeof previewQuery>, byKey: Map<string, FeedRecord['flags']>, attemptedAt: string | null,
  retryDelayMs = previewDefaultRetryDelayMs,
): Promise<PreviewReadResult> {
  if (!request || !query) return { records: [], hidden: 0, checkedAt: null, attemptedAt: null,
    outcome: 'unknown', lastSuccessAt: null, definitive: false, previewUnavailable: false };
  const startedAt = attemptedAt ?? new Date().toISOString();
  const unavailable = (): PreviewReadResult => ({ records: [], hidden: 0, checkedAt: null,
    attemptedAt: startedAt, outcome: null, lastSuccessAt: null, definitive: false, previewUnavailable: true });
  const delay = Math.max(0, Math.min(Number.isFinite(retryDelayMs) ? retryDelayMs : previewDefaultRetryDelayMs, 1000));
  for (let attempt = 1; attempt <= previewMaxAttempts; attempt += 1) {
    let response: Response;
    try {
      response = await request('/api/workspace/feed', query);
    } catch {
      if (attempt < previewMaxAttempts) { await waitForPreviewRetry(delay); continue; }
      return unavailable();
    }
    if (response.status !== 200) {
      await cancelPreviewBody(response);
      if (previewRetryableStatus(response.status) && attempt < previewMaxAttempts) {
        await waitForPreviewRetry(delay);
        continue;
      }
      return unavailable();
    }
    let body: unknown;
    try { body = await response.json(); } catch { return unavailable(); }
    const parsed = feedResponseSchema.safeParse(body);
    if (!parsed.success) return unavailable();
    const available = parsed.data.coverage.some(item => item.state === 'covered' || item.state === 'partial');
    // Success requires an explicit, complete per-language matrix all-clear.
    // Legacy aggregate-only or permissive coverage without checked cells is partial.
    const complete = feedCoverageMatrixAllClear(feedCoverageMatrixCells(parsed.data.coverage));
    // An explicit failed per-language cell from a valid response is a genuine
    // durable failure signal; transport/parse failures never reach this branch.
    const explicitFailure = parsed.data.coverage.some(item =>
      item.languages?.en?.state === 'failed' || item.languages?.fr?.state === 'failed');
    const outcome: FeedObservation['outcome'] = available ? (complete ? 'success' : 'partial')
      : explicitFailure ? 'failed' : 'unknown';
    const completedAt = available ? new Date().toISOString() : null;
    return {
      checkedAt: completedAt,
      attemptedAt: startedAt,
      outcome,
      lastSuccessAt: completedAt,
      definitive: true,
      previewUnavailable: false,
      coverage: parsed.data.coverage,
      hidden: parsed.data.hiddenExclusionCount,
      records: parsed.data.records.map(record => ({ ...record, hiddenExclusionCount: 0,
        flags: byKey.get(record.recordKey) ?? record.flags,
        reader: { ...record.reader, path: `?reader=${encodeURIComponent(record.recordKey)}` } })),
    };
  }
  return unavailable();
}

function feedScore(item: FeedRecord) {
  return item.saved || item.tracked || item.matchReasons.includes('structural-link') || item.flags.length > 0 ? 3
    : item.matchReasons.includes('term') ? 2 : item.matchReasons.includes('question') ? 1 : 0;
}

type SavedRowInput = Omit<FeedRecord, 'matchReasons' | 'hiddenExclusionCount' | 'flags'>;
type AddMatched = (input: SavedRowInput, text: string, language: 'en' | 'fr', base: FeedMatchReason[]) => void;

function addSavedRows(references: readonly SavedGazetteReference[], watches: readonly WatchedProvision[],
  gazetteWatches: readonly { language: 'en' | 'fr'; term: string; page?: { checkedAt?: string } | null }[],
  evidenceKeys: Set<string>, addMatched: AddMatched) {
  for (const reference of references) {
    const key = `gazette:${reference.sourceId}:${reference.language}`;
    addMatched({ recordKey: key, source: 'gazette', kind: reference.gazette.kind, title: reference.citation,
      meta: { type: reference.language === 'fr' ? 'Référence enregistrée' : 'Saved Gazette reference',
        subtype: reference.language === 'fr' ? `Partie ${reference.gazette.part}` : `Part ${reference.gazette.part}`,
        body: `Part ${reference.gazette.part}`, date: reference.gazette.publicationDate,
        language: reference.language, saved: true, officialUrl: reference.sourceUrl }, saved: true, tracked: false,
      ...(reference.sourceEvent ? { sourceKey: policyBriefSourceKey(reference), gazetteEvent: {
        position: reference.sourceEvent.position, nativeId: reference.sourceEvent.nativeId,
        revisionId: reference.sourceEvent.metadataFingerprint, language: reference.language,
      } } : {}),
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
  evidenceSecret?: string;
  /** Server-resolved current criteria revision; overrides a stale setup snapshot. */
  criteria?: PolicyCriteria;
  resolved?: ResolvedWorkspace;
  /** Bounded backoff between the at-most-two preview GET attempts (tests may set 0). */
  previewRetryDelayMs?: number;
} = {}): Promise<{
  rows: FeedRecord[]; coverage: FeedCoverage[]; hiddenExclusionCount: number; hasCriteria: boolean;
  comingUpKeys: string[]; dismissals: PolicyFileFeedDismissal[]; dismissedRecordKeys: string[]; checkedAt: string | null;
  weekChange: FeedWeekChange; reviewedAt: string | null;
  observation: FeedObservation;
}> {
  const files = createPolicyFiles(database, { evidenceSecret: options.evidenceSecret });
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
  const currentCriteria = options.criteria ?? (setup?.draft ? {
    question: setup.draft.question, termEn: setup.draft.termEn, termFr: setup.draft.termFr,
    exclusionsEn: setup.draft.exclusionsEn, exclusionsFr: setup.draft.exclusionsFr,
  } : null);
  const scope: FeedScope = { draft: currentCriteria };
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
  const savedEvidenceByKey = new Map(record.evidence.map(item => [`evidence:${item.sourceId}:${item.language}`, item]));
  const savedEvidenceRows = await Promise.all(evidenceResult.rows.map(async item => {
    const savedEvidence = savedEvidenceByKey.get(item.recordKey);
    const issued = savedEvidence ? await files.issueSavedEvidenceProof(actor, savedEvidence) : null;
    return issued ? { ...item, evidenceProof: issued.proof, sourceKey: issued.sourceKey } : item;
  }));
  rows.push(...savedEvidenceRows);
  hiddenExclusionCount += evidenceResult.hidden;
  const noteResult = noteRows(record.notes, scope, keywords, byKey);
  rows.push(...noteResult.rows);
  hiddenExclusionCount += noteResult.hidden;
  addSavedRows(references, watchResult.watches, gazetteFile.watches, evidenceKeys, addMatched);

  const monitoredLanguages = monitoredFeedLanguages(scope);
  const criteriaHash = await feedCriteriaHash(scope, monitoredLanguages);
  const language = options.language ?? 'en';
  const query = previewQuery(scope, language);
  const attemptedAt = options.committeeRequest && query ? new Date().toISOString() : null;
  const attemptGeneration = monitoredLanguages.length && attemptedAt
    ? await reserveFeedAttempt(database, actor, criteriaHash, monitoredLanguages, attemptedAt)
    : null;

  let coverage = defaultFeedCoverage();
  const preview = await readPreviewFeed(options.committeeRequest, query, byKey, attemptedAt,
    options.previewRetryDelayMs);
  coverage = preview.coverage ?? coverage;
  hiddenExclusionCount += preview.hidden;
  rows.push(...await attachEvidenceProofs(preview.records, files, actor));
  mergeSavedGazetteReferences(rows);

  // A structural link is a direct, analyst-chosen match. It is added to the
  // row it resolves to, or materialized from its stored snapshot when the feed
  // did not return that record for the current terms.
  addStructuralLinks(rows, linkRows, byKey, options.language ?? 'en');

  // Emission boundary: normalize every row's date/deadline to ISO dates, then
  // sort newest source-reported updated date first (undated after dated) with
  // deterministic tie-breaks: relevance, exact raw date, title, source, key.
  const finalRows = rows.map(normalizeFeedRecordDates);
  const textOrder = (left: string, right: string) => left < right ? -1 : left > right ? 1 : 0;
  finalRows.sort((left, right) => {
    const leftDate = feedRecordUpdatedDate(left) ?? '';
    const rightDate = feedRecordUpdatedDate(right) ?? '';
    if (leftDate !== rightDate) {
      if (!leftDate) return 1;
      if (!rightDate) return -1;
      return textOrder(rightDate, leftDate);
    }
    return feedScore(right) - feedScore(left)
      || textOrder(right.meta.date ?? '', left.meta.date ?? '')
      || textOrder(left.title, right.title)
      || textOrder(left.source, right.source)
      || textOrder(left.recordKey, right.recordKey);
  });
  const hasCriteria = Boolean(scope.draft?.question || scope.draft?.termEn || scope.draft?.termFr);
  const comingUpKeys = upcomingRecordKeys(finalRows, Date.now());
  const latestDate = latestFeedDateISO(finalRows.filter(item => item.source !== 'note'));
  let storedObservation: StoredObservation | null = null;
  if (attemptGeneration !== null) {
    // Transient preview failures never write a definitive outcome; keep the
    // prior durable row (reserve already updated attempt metadata/generation).
    storedObservation = preview.definitive && preview.outcome
      ? await finishFeedAttempt(database, actor, criteriaHash, attemptGeneration,
        preview.outcome, preview.lastSuccessAt)
      : await readStoredFeedObservation(database, actor, criteriaHash);
  } else if (monitoredLanguages.length) {
    storedObservation = await readStoredFeedObservation(database, actor, criteriaHash);
  }
  const requestStarted = Boolean(options.committeeRequest && query);
  const previewUnavailable = requestStarted && preview.previewUnavailable;
  const observation = feedObservationSchema.parse({
    outcome: monitoredLanguages.length && requestStarted
      ? storedObservation?.outcome ?? preview.outcome ?? 'unknown' : 'unknown',
    attemptedAt: requestStarted ? storedObservation?.attemptedAt ?? preview.attemptedAt : null,
    lastSuccessAt: storedObservation?.lastSuccessAt ?? null,
    coverageThrough: storedObservation?.coverageThrough ?? null,
    latestDocumentAt: latestDate ?? null,
    monitoredLanguages,
    ...(previewUnavailable ? { previewUnavailable: true } : {}),
  });
  const checkedAt = (observation.outcome === 'success' || observation.outcome === 'partial')
    && storedObservation && (storedObservation.outcome === 'success' || storedObservation.outcome === 'partial')
    ? storedObservation.lastSuccessAt : null;
  // Mirror the UI's per-record term choice (recordTerm by record language)
  // for both classification and dismissal matching.
  const termByLanguage = { en: termFor('en', scope), fr: termFor('fr', scope) };
  const dismissedRecordKeys = feedDismissedRecordKeys(dismissalRows, Object.values(termByLanguage));
  const classified = finalRows.filter(row => relevanceFor(row, termByLanguage[row.meta.language ?? language]) === 'likely'
    || relevanceFor(row, termByLanguage[row.meta.language ?? language]) === 'passing');
  const weekChange = buildFeedWeekChange(classified, coverage, {
    reviewedAt, checkedAt, dismissedRecordKeys, hasCriteria });
  return { rows: finalRows, coverage, hiddenExclusionCount, hasCriteria, comingUpKeys,
    dismissals: dismissalRows, dismissedRecordKeys, checkedAt, weekChange, reviewedAt, observation };
}
