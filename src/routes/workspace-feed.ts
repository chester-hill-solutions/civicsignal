import { z } from 'zod';
import { RequestInputError } from '../http';
import type { Env } from '../types';
import { CommitteeCorpusSearchResponseSchema, type CommitteeLanguage } from '../corpora/committee-corpus';
import { searchCommitteeCorpus } from './committee-corpus';
import { hansardCorpus, senateHansardCorpus } from '../corpora/adapters';
import { hansardLanguagePrefix, hansardSpeechIdentity } from '../corpora/hansard';
import type { RawCorpusItem } from '@chester-hill-solutions/corpus';
import { normalizeForSearch } from '../text';
import { defaultFeedCoverage, feedRecordSchema, type FeedCoverage, type FeedRecord } from '../web/policy-file-feed';

const QuerySchema = z.object({
  question: z.string().trim().max(2000).default(''),
  termEn: z.string().trim().max(300).default(''),
  termFr: z.string().trim().max(300).default(''),
  exclusionsEn: z.string().trim().max(1500).default(''),
  exclusionsFr: z.string().trim().max(1500).default(''),
  language: z.enum(['en', 'fr']).default('en'),
  limit: z.coerce.number().int().min(1).max(20).default(10),
  session: z.string().regex(/^\d{1,2}-\d{1,2}$/u).default('45-1'),
});

export const WORKSPACE_FEED_PATH = '/api/workspace/feed';

function parseQuery(url: URL) {
  const input: Record<string, unknown> = {};
  for (const key of url.searchParams.keys()) {
    if (!Object.hasOwn(QuerySchema.shape, key)) throw new RequestInputError('Unsupported workspace feed parameter.');
    const values = url.searchParams.getAll(key);
    if (values.length !== 1) throw new RequestInputError('Supply each workspace feed parameter once.');
    input[key] = key === 'limit' && /^\d+$/u.test(values[0] ?? '') ? Number(values[0]) : values[0];
  }
  const parsed = QuerySchema.safeParse(input);
  if (!parsed.success) throw new RequestInputError('The workspace feed query is invalid.');
  return parsed.data;
}

function splitExclusions(value: string) {
  return value.split('\n').map(item => item.trim()).filter(Boolean);
}

function normalize(text: string) {
  return text.normalize('NFKD').replace(/[\u0300-\u036f]/gu, '').toLowerCase();
}

type ContextRecord = { id: string; kind: string; title: string; committeeId: string | null; metadataJson: string };

function committeeCode(id: string | undefined) {
  return id?.split('-').at(-1)?.toUpperCase();
}
function titleCase(value: string) {
  return value.split('-').map(part => part.charAt(0).toUpperCase() + part.slice(1)).join(' ');
}
function parseJson(value: string): Record<string, unknown> | null {
  try { const parsed: unknown = JSON.parse(value); return parsed && typeof parsed === 'object' && !Array.isArray(parsed) ? parsed as Record<string, unknown> : null; }
  catch { return null; }
}
function metadataDate(kind: string, metadata: Record<string, unknown> | null): string | undefined {
  if (!metadata) return undefined;
  if (kind === 'call') { const deadline = metadata['deadline']; return deadline && typeof deadline === 'object' && typeof (deadline as Record<string, unknown>)['text'] === 'string' ? String((deadline as Record<string, unknown>)['text']) : undefined; }
  const group = kind === 'meeting'
    ? (Array.isArray(metadata['publications']) ? (metadata['publications'][0] as Record<string, unknown> | undefined) : undefined)
    : kind === 'report' ? metadata['publishedDetails'] as Record<string, unknown> | undefined : undefined;
  const details = group && typeof group['details'] === 'object' ? group['details'] as Record<string, unknown> : group;
  const dates = details?.['dates'];
  if (Array.isArray(dates)) {
    for (const date of dates) {
      const value = (date as Record<string, unknown>)['value'];
      if (typeof value === 'string') return value;
    }
  }
  return typeof metadata['date'] === 'string' ? metadata['date'] : undefined;
}
async function loadContexts(db: D1Database, ids: string[], session: string, language: CommitteeLanguage) {
  const unique = [...new Set(ids)].slice(0, 80);
  if (!unique.length) return new Map<string, ContextRecord>();
  const { results } = await db.prepare(`SELECT id,kind,title,committee_id AS committeeId,metadata_json AS metadataJson
    FROM cc_records WHERE session=? AND language=? AND id IN (${unique.map(() => '?').join(',')})`)
    .bind(session, language, ...unique).all<ContextRecord>();
  return new Map(results.map(row => [row.id, row]));
}

type SearchScope = { language: CommitteeLanguage; term: string; exclusions: string[] };

type CommitteeSearchItem = z.infer<typeof CommitteeCorpusSearchResponseSchema>['items'][number];

const kindLabels = {
  evidence: { en: 'Evidence', fr: 'Preuve' },
  meeting: { en: 'Meeting', fr: 'Réunion' },
  study: { en: 'Study', fr: 'Étude' },
  report: { en: 'Committee report', fr: 'Rapport du comité' },
  'government-response': { en: 'Government response', fr: 'Réponse du gouvernement' },
  'order-of-reference': { en: 'Order paper', fr: 'Feuilleton' },
  call: { en: 'Call for briefs', fr: 'Appel de mémoires' },
} as const;

type FeedKind = keyof typeof kindLabels;

function typeLabel(kind: string, language: CommitteeLanguage) {
  return kindLabels[kind as FeedKind]?.[language] ?? titleCase(kind);
}

function meetingName(id: string | undefined, language: CommitteeLanguage) {
  const number = id?.match(/meeting-(\d{1,4})$/u)?.[1];
  const label = typeLabel('meeting', language);
  return number ? `${label} ${number}` : label;
}

function reportNumber(id: string | undefined) {
  return id?.match(/report-(\d+)/u)?.[1];
}

function titleWithCode(code: string | undefined, title: string) {
  return [code, title].filter(Boolean).join(' · ');
}

function reportTitle(code: string | undefined, reportId: string | undefined, language: CommitteeLanguage) {
  return titleWithCode(code, `${typeLabel('report', language)}${reportId ? ` ${reportId}` : ''}`);
}

function parentId(item: CommitteeSearchItem, kind: string) {
  return item.parents.find(parent => parent.kind === kind)?.id;
}

function meetingTime(metadata: Record<string, unknown> | null) {
  const groups = metadata?.['publications'];
  if (!Array.isArray(groups)) return undefined;
  for (const group of groups) {
    const record = group && typeof group === 'object' ? group as Record<string, unknown> : null;
    const details = record && typeof record['details'] === 'object' ? record['details'] as Record<string, unknown> : record;
    const dates = details?.['dates'];
    if (!Array.isArray(dates)) continue;
    for (const date of dates) {
      const value = (date as Record<string, unknown>)['value'];
      const match = typeof value === 'string' ? value.match(/(\d{1,2}:\d{2}\s*[ap]\.m\.(?:\s*(?:ET|HE))?|\d{1,2}\s*h\s*\d{2})/iu) : null;
      if (match) return match[1];
    }
  }
  return undefined;
}

function primaryTitle(item: CommitteeSearchItem, code: string | undefined, meetingId: string | undefined,
  study: string | undefined, language: CommitteeLanguage) {
  const kind = item.citation.kind;
  if (kind === 'evidence' && item.speaker) return item.speaker;
  if (kind === 'meeting') return titleWithCode(code, meetingName(meetingId, language));
  if (kind === 'study') return study ?? item.citation.title;
  if (kind === 'report') return reportTitle(code, reportNumber(item.citation.id), language);
  if (kind === 'order-of-reference' || kind === 'government-response') return titleWithCode(code, typeLabel(kind, language));
  return item.citation.title;
}

function primaryRow(item: CommitteeSearchItem, key: string, contexts: Map<string, ContextRecord>, scope: SearchScope): FeedRecord {
  const committeeId = parentId(item, 'committee');
  const studyId = parentId(item, 'study');
  const meetingId = parentId(item, 'meeting');
  const meeting = meetingId ? contexts.get(meetingId) : undefined;
  const meetingMetadata = meeting ? parseJson(meeting.metadataJson) : null;
  const code = committeeCode(committeeId);
  const study = studyId ? contexts.get(studyId)?.title : undefined;
  const kind = item.citation.kind;
  const reportId = reportNumber(item.citation.id);
  const title = primaryTitle(item, code, meetingId, study, scope.language);
  return {
    recordKey: key, source: 'committee', kind, title,
    meta: { type: typeLabel(kind, scope.language), subtype: typeLabel(kind, scope.language),
      committee: committeeId ? contexts.get(committeeId)?.title : undefined, committeeCode: code, study,
      meeting: meetingId ? meetingName(meetingId, scope.language) : undefined,
      speaker: item.speaker ?? undefined,
      date: meeting ? metadataDate('meeting', meetingMetadata) : undefined,
      time: meeting ? meetingTime(meetingMetadata) : undefined,
      reportNumber: reportId, language: scope.language, officialUrl: item.citation.url },
    matchReasons: ['term'], hiddenExclusionCount: 0, flags: [], saved: false, tracked: false,
    excerpt: item.text ?? undefined, reader: { path: '', contentState: item.text ? 'excerpt' : 'metadata-only' },
  };
}

function contextRow(kind: 'meeting' | 'study', id: string, context: ContextRecord,
  fields: { committee?: string; committeeCode?: string; study?: string; meeting?: string; language: CommitteeLanguage }): FeedRecord {
  const meetingMetadata = kind === 'meeting' ? parseJson(context.metadataJson) : null;
  return {
    recordKey: `committee:${id}:${fields.language}`, source: 'committee', kind,
    title: kind === 'meeting' ? titleWithCode(fields.committeeCode, fields.meeting ?? typeLabel('meeting', fields.language)) : context.title,
    meta: { type: typeLabel(kind, fields.language), subtype: typeLabel(kind, fields.language),
      committee: fields.committee, committeeCode: fields.committeeCode, study: fields.study,
      meeting: kind === 'meeting' ? fields.meeting : undefined,
      date: kind === 'meeting' ? metadataDate('meeting', meetingMetadata) : undefined,
      time: kind === 'meeting' ? meetingTime(meetingMetadata) : undefined, language: fields.language },
    matchReasons: ['study-link'], hiddenExclusionCount: 0, flags: [], saved: false, tracked: false,
    reader: { path: '', contentState: 'metadata-only' },
  };
}

function rowsForItem(item: CommitteeSearchItem, contexts: Map<string, ContextRecord>,
  scope: SearchScope, seen: Set<string>, committees: Set<string>) {
  const haystack = normalize([item.citation.title, item.text ?? '', item.speaker ?? ''].join(' '));
  const excludedBy = scope.exclusions.find(phrase => haystack.includes(normalize(phrase)));
  if (excludedBy) return { rows: [] as FeedRecord[], hidden: 1 };
  const key = `committee:${item.citation.id}:${scope.language}`;
  if (seen.has(key)) return { rows: [] as FeedRecord[], hidden: 0 };
  seen.add(key);
  const committeeId = parentId(item, 'committee');
  if (committeeId) committees.add(committeeId);
  const rows = [primaryRow(item, key, contexts, scope)];
  const committee = committeeId ? contexts.get(committeeId) : undefined;
  const fields = {
    committee: committee?.title, committeeCode: committeeCode(committeeId),
    study: contexts.get(parentId(item, 'study') ?? '')?.title,
    meeting: meetingName(parentId(item, 'meeting'), scope.language),
    language: scope.language,
  };
  for (const kind of ['meeting', 'study'] as const) {
    const id = parentId(item, kind);
    const context = id ? contexts.get(id) : undefined;
    if (!id || !context || seen.has(`committee:${id}:${scope.language}`)) continue;
    seen.add(`committee:${id}:${scope.language}`);
    rows.push(contextRow(kind, id, context, fields));
  }
  return { rows, hidden: 0 };
}

type HansardRange = { count: number; min: string; max: string };

async function hansardRange(db: D1Database): Promise<HansardRange | null> {
  try {
    const row = await db.prepare('SELECT count(*) AS count, min(sitting_date) AS min, max(sitting_date) AS max FROM hansard_speeches')
      .first<{ count: number; min: string | null; max: string | null }>();
    return row && row.count > 0 && row.min && row.max ? { count: row.count, min: row.min, max: row.max } : null;
  } catch {
    return null;
  }
}

function sittingNumber(sittingId: string) {
  return sittingId.match(/(\d+)$/u)?.[1];
}

function hansardRecord(hit: RawCorpusItem, scope: SearchScope): FeedRecord | undefined {
  const identity = hansardSpeechIdentity(hit.id);
  const speaker = String(hit.extra?.['speaker'] ?? hit.title ?? '').trim();
  if (!identity || !speaker || !hit.excerpt?.trim()) return undefined;
  const kind = scope.language === 'fr' ? 'Intervention' : 'Speech';
  return {
    recordKey: `hansard:${hit.id}`, source: 'hansard', kind, title: speaker,
    meta: { type: scope.language === 'fr' ? 'Intervention' : 'Hansard speech', subtype: scope.language === 'fr' ? 'Intervention' : 'Hansard speech',
      chamber: identity.chamber, speaker, sitting: sittingNumber(identity.sittingId), date: hit.publishedAt,
      language: scope.language, officialUrl: hit.citationUrl },
    matchReasons: ['term'], hiddenExclusionCount: 0, flags: [], saved: false, tracked: false,
    excerpt: hit.excerpt, reader: { path: '', contentState: 'excerpt' },
  };
}

type HansardSearchRow = { id: string; speaker: string; sitting_date: string; excerpt: string; source_url: string;
  search_text_full: string };

function hansardRowRecord(row: HansardSearchRow, scope: SearchScope): FeedRecord | undefined {
  const identity = hansardSpeechIdentity(row.id);
  if (!identity || !row.speaker?.trim() || !row.excerpt?.trim()) return undefined;
  return {
    recordKey: `hansard:${row.id}`, source: 'hansard', kind: scope.language === 'fr' ? 'Intervention' : 'Speech',
    title: row.speaker,
    meta: { type: scope.language === 'fr' ? 'Intervention' : 'Hansard speech',
      subtype: scope.language === 'fr' ? 'Intervention' : 'Hansard speech',
      chamber: identity.chamber, speaker: row.speaker, sitting: sittingNumber(identity.sittingId),
      date: row.sitting_date, language: scope.language, officialUrl: row.source_url },
    matchReasons: ['term'], hiddenExclusionCount: 0, flags: [], saved: false, tracked: false,
    excerpt: row.excerpt, reader: { path: '', contentState: 'excerpt' },
  };
}

async function hansardFullTextChamber(db: D1Database, chamber: 'house' | 'senate', scope: SearchScope, limit: number) {
  try {
    const prefix = `${hansardLanguagePrefix(scope.language, chamber)}%`;
    const token = `%${normalizeForSearch(scope.term)}%`;
    const { results } = await db.prepare(`SELECT h.id, h.speaker, h.sitting_date, h.excerpt, h.source_url, s.search_text_full
      FROM hansard_search s JOIN hansard_speeches h ON h.id = s.id
      WHERE h.id LIKE ? AND s.search_text_full LIKE ?
      ORDER BY h.sitting_date DESC, h.id DESC LIMIT ?`)
      .bind(prefix, token, String(limit)).all<HansardSearchRow>();
    return results;
  } catch {
    return null;
  }
}

function fullTextHansard(house: HansardSearchRow[], senate: HansardSearchRow[], scope: SearchScope) {
  const records: FeedRecord[] = [];
  let hidden = 0;
  for (let index = 0; index < Math.max(house.length, senate.length); index += 1) {
    for (const row of [house[index], senate[index]]) {
      if (!row) continue;
      if (scope.exclusions.some(phrase => row.search_text_full.includes(normalize(phrase)))) { hidden += 1; continue; }
      const record = hansardRowRecord(row, scope);
      if (record) records.push(record);
    }
  }
  return { records, hidden };
}

async function searchHansard(db: D1Database, scope: SearchScope, limit: number, seen: Set<string>) {
  const perChamber = Math.max(3, Math.ceil(limit / 2));
  const [fullHouse, fullSenate] = await Promise.all([
    hansardFullTextChamber(db, 'house', scope, perChamber),
    hansardFullTextChamber(db, 'senate', scope, perChamber),
  ]);
  if (fullHouse && fullSenate) return fullTextHansard(fullHouse, fullSenate, scope);
  const ctx = { db, fetch, now: () => new Date() };
  const [house, senate] = await Promise.all([
    hansardCorpus.retrieve({ topic: scope.term, language: scope.language, limit: perChamber }, ctx),
    senateHansardCorpus.retrieve({ topic: scope.term, language: scope.language, limit: perChamber }, ctx),
  ]);
  const records: FeedRecord[] = [];
  let hidden = 0;
  for (let index = 0; index < Math.max(house.length, senate.length); index += 1) {
    for (const hit of [house[index], senate[index]]) {
      if (!hit) continue;
      const haystack = normalize([hit.excerpt ?? '', hit.title ?? '', String(hit.extra?.['speaker'] ?? '')].join(' '));
      if (scope.exclusions.some(phrase => haystack.includes(normalize(phrase)))) { hidden += 1; continue; }
      const record = hansardRecord(hit, scope);
      if (!record || seen.has(record.recordKey)) continue;
      seen.add(record.recordKey);
      records.push(record);
    }
  }
  return { records, hidden };
}

function boundedFeed(supporting: FeedRecord[], committee: FeedRecord[], hansard: FeedRecord[], limit: number) {
  const selected = supporting.slice(0, 3);
  const remaining = Math.max(0, limit - selected.length);
  let hansardTake = hansard.length ? Math.min(hansard.length, Math.max(6, Math.floor(remaining / 3))) : 0;
  let committeeTake = Math.min(committee.length, remaining - hansardTake);
  let left = remaining - hansardTake - committeeTake;
  if (left > 0) { const extra = Math.min(left, hansard.length - hansardTake); hansardTake += extra; left -= extra; }
  if (left > 0) committeeTake += Math.min(left, committee.length - committeeTake);
  return [...selected, ...committee.slice(0, committeeTake), ...hansard.slice(0, hansardTake)];
}

async function searchRecords({ db, scope, limit, session, seen, committees }: {
  db: D1Database; scope: SearchScope; limit: number; session: string; seen: Set<string>; committees: Set<string>;
}) {
  const parsed = CommitteeCorpusSearchResponseSchema.safeParse(await searchCommitteeCorpus(db, scope.term, scope.language, limit, session));
  if (!parsed.success) return { records: [] as FeedRecord[], hidden: 0 };
  const ids = parsed.data.items.flatMap(item => item.parents.map(parent => parent.id));
  const contexts = await loadContexts(db, ids, session, scope.language);
  const records: FeedRecord[] = [];
  let hidden = 0;
  for (const item of parsed.data.items) {
    if (!['evidence', 'meeting', 'study', 'report', 'government-response', 'order-of-reference', 'call'].includes(item.citation.kind)) continue;
    const result = rowsForItem(item, contexts, scope, seen, committees);
    records.push(...result.rows);
    hidden += result.hidden;
  }
  return { records, hidden };
}

function responseTitle(code: string | undefined, reportId: string | undefined, language: CommitteeLanguage) {
  const label = language === 'fr' ? 'Réponse au rapport' : 'Response to report';
  return titleWithCode(code, reportId ? `${label} ${reportId}` : typeLabel('government-response', language));
}

function supportingTitle(row: ContextRecord, code: string | undefined, reportId: string | undefined,
  language: CommitteeLanguage, study: string | undefined) {
  if (row.kind === 'report') {
    if (study) return study;
    if (reportId) return reportTitle(code, reportId, language);
    return /View the Committee Report|Voir le rapport/iu.test(row.title) ? titleWithCode(code, typeLabel('report', language)) : titleWithCode(code, row.title);
  }
  if (row.kind === 'government-response') return responseTitle(code, reportId ?? undefined, language);
  return row.kind === 'order-of-reference' ? titleWithCode(code, typeLabel(row.kind, language)) : row.title;
}

function callDeadline(metadata: Record<string, unknown>) {
  const deadline = metadata['deadline'];
  return deadline && typeof deadline === 'object' && typeof (deadline as Record<string, unknown>)['instant'] === 'string'
    ? String((deadline as Record<string, unknown>)['instant']) : undefined;
}

async function loadStudyTitles(db: D1Database, ids: string[], session: string, language: CommitteeLanguage) {
  if (!ids.length) return new Map<string, string>();
  const titles = new Map<string, string>();
  for (let start = 0; start < ids.length; start += 90) {
    const chunk = ids.slice(start, start + 90);
    const { results } = await db.prepare(`SELECT l.child_id AS childId, r.title FROM cc_links l
      JOIN cc_records r ON r.session = l.session AND r.language = l.language AND r.id = l.parent_id
      WHERE l.session = ? AND l.language = ? AND l.child_id IN (${chunk.map(() => '?').join(',')})
        AND l.relation = 'study-publication' AND r.kind = 'study'`)
      .bind(session, language, ...chunk).all<{ childId: string; title: string }>();
    for (const row of results) titles.set(row.childId, row.title);
  }
  return titles;
}

function supportingRow(row: ContextRecord, contexts: Map<string, ContextRecord>, language: CommitteeLanguage,
  study: string | undefined): FeedRecord {
  const metadata = parseJson(row.metadataJson);
  const reportId = metadata && typeof metadata['reportId'] === 'string' ? metadata['reportId'] : reportNumber(row.id);
  const code = committeeCode(row.committeeId ?? undefined);
  return {
    recordKey: `committee:${row.id}:${language}`, source: 'committee-report', kind: row.kind,
    title: supportingTitle(row, code, reportId ?? undefined, language, study),
    meta: { type: typeLabel(row.kind, language), subtype: typeLabel(row.kind, language),
      committee: row.committeeId ? contexts.get(row.committeeId)?.title : undefined, committeeCode: code, study,
      date: row.kind === 'call' ? undefined : row.kind === 'order-of-reference' ? row.title.match(/\d{4}-\d{2}-\d{2}/u)?.[0] : metadata ? metadataDate(row.kind, metadata) : undefined,
      deadline: row.kind === 'call' && metadata ? metadataDate('call', metadata) : undefined,
      deadlineAt: row.kind === 'call' && metadata ? callDeadline(metadata) : undefined,
      reportNumber: reportId ?? undefined, language },
    matchReasons: ['study-link'], hiddenExclusionCount: 0, flags: [], saved: false, tracked: false,
    reader: { path: '', contentState: 'metadata-only' },
  };
}

async function supportingRecords(db: D1Database, committees: Set<string>, session: string, language: CommitteeLanguage) {
  if (!committees.size) return [] as FeedRecord[];
  const ids = [...committees].slice(0, 40);
  const contexts = await loadContexts(db, ids, session, language);
  const { results } = await db.prepare(`SELECT id,kind,title,committee_id AS committeeId,metadata_json AS metadataJson
    FROM cc_records WHERE session=? AND language=? AND committee_id IN (${ids.map(() => '?').join(',')})
      AND kind IN ('report','government-response','order-of-reference','call') ORDER BY kind,id`)
    .bind(session, language, ...ids).all<ContextRecord>();
  const studies = await loadStudyTitles(db, results.map(row => row.id), session, language);
  const seenKinds = new Set<string>();
  const records: FeedRecord[] = [];
  for (const row of results) {
    if (seenKinds.has(row.kind)) continue;
    seenKinds.add(row.kind);
    records.push(supportingRow(row, contexts, language, studies.get(row.id)));
  }
  return records;
}


export const WORKSPACE_RECORD_PATH = '/api/workspace/record';

const RecordQuerySchema = z.object({
  recordKey: z.string().trim().min(1).max(300),
  session: z.string().regex(/^\d{1,2}-\d{1,2}$/u).default('45-1'),
});

function parseRecordQuery(url: URL) {
  const input: Record<string, unknown> = {};
  for (const key of url.searchParams.keys()) {
    if (!Object.hasOwn(RecordQuerySchema.shape, key)) throw new RequestInputError('Unsupported workspace record parameter.');
    const values = url.searchParams.getAll(key);
    if (values.length !== 1) throw new RequestInputError('Supply each workspace record parameter once.');
    input[key] = values[0];
  }
  const parsed = RecordQuerySchema.safeParse(input);
  if (!parsed.success) throw new RequestInputError('The workspace record query is invalid.');
  return parsed.data;
}

/**
 * Resolve one record by the same key the feed returns.
 *
 * Structural links need an authoritative target. The analyst chooses a row from
 * the feed, but the file action asks this route for the record again and stores
 * what the source says, so a crafted form cannot attach a record that does not
 * exist. Reader navigation can use the same shape.
 */
export function prepareWorkspaceRecord(url: URL) {
  if (url.pathname !== WORKSPACE_RECORD_PATH) return undefined;
  const query = parseRecordQuery(url);
  return (env: Env) => async () => {
    const db = env.COMMITTEE_CORPUS_PREVIEW === 'on' ? env.COMMITTEE_DB : undefined;
    if (!db) return { record: null };
    const match = /^committee:(.+):(en|fr)$/u.exec(query.recordKey);
    if (!match) return { record: null };
    const [, id, language] = match;
    const row = await db.prepare(`SELECT id,kind,title,committee_id AS committeeId,metadata_json AS metadataJson
      FROM cc_records WHERE session=? AND language=? AND id=?`)
      .bind(query.session, language, id).first<ContextRecord>();
    if (!row || !['study', 'report', 'government-response'].includes(row.kind)) return { record: null };
    const contexts = await loadContexts(db, row.committeeId ? [row.committeeId] : [], query.session, language as CommitteeLanguage);
    const studies = await loadStudyTitles(db, [row.id], query.session, language as CommitteeLanguage);
    const record = supportingRow(row, contexts, language as CommitteeLanguage, studies.get(row.id));
    record.recordKey = query.recordKey;
    record.source = row.kind === 'study' ? 'committee' : 'committee-report';
    record.matchReasons = [];
    record.flags = [];
    record.saved = false;
    record.tracked = false;
    record.reader = { path: '', contentState: 'metadata-only' };
    const parsed = feedRecordSchema.safeParse(record);
    return { record: parsed.success ? parsed.data : null };
  };
}

export function prepareWorkspaceFeed(url: URL) {
  if (url.pathname !== WORKSPACE_FEED_PATH) return undefined;
  const query = parseQuery(url);
  return (env: Env, _workspaceId: string) => async () => {
    const committeeDb = env.COMMITTEE_CORPUS_PREVIEW === 'on' ? env.COMMITTEE_DB : undefined;
    const hansardDb = env.HANSARD_PREVIEW === 'on' ? env.HANSARD_DB ?? env.CIVIC_DB : undefined;
    const hansard = hansardDb ? await hansardRange(hansardDb) : null;
    let coverage = defaultFeedCoverage().map(item => item.source === 'committee' || item.source === 'committee-report'
      ? { ...item, state: 'not-covered' as const, note: 'Committee preview is not enabled for this request.' } : item);
    if (hansard) coverage = coverage.map(item => item.source === 'hansard'
      ? { ...item, state: 'partial' as const, note: `45-1 preview: ${hansard.count} speeches, ${hansard.min} to ${hansard.max}.` } : item);
    if (!committeeDb && !hansardDb) return { records: [], coverage, hiddenExclusionCount: 0, checkedAt: null };
    const terms: { language: CommitteeLanguage; term: string; exclusions: string[] }[] = [];
    if (query.termEn) terms.push({ language: 'en', term: query.termEn, exclusions: splitExclusions(query.exclusionsEn) });
    if (query.termFr) terms.push({ language: 'fr', term: query.termFr, exclusions: splitExclusions(query.exclusionsFr) });
    if (!terms.length && query.question) {
      const words = query.question.split(/\s+/u).filter(word => word.length >= 4).slice(0, 4).join(' ');
      if (words) terms.push({ language: query.language, term: words, exclusions: [] });
    }
    const committeeRecords: FeedRecord[] = [];
    const hansardRecords: FeedRecord[] = [];
    const seen = new Set<string>();
    const committeeIds = new Set<string>();
    let hiddenExclusionCount = 0;
    for (const scope of terms) {
      if (committeeDb) {
        const result = await searchRecords({ db: committeeDb, scope, limit: query.limit, session: query.session, seen, committees: committeeIds });
        committeeRecords.push(...result.records);
        hiddenExclusionCount += result.hidden;
      }
      if (hansardDb && hansard) {
        const result = await searchHansard(hansardDb, scope, query.limit, seen);
        hansardRecords.push(...result.records);
        hiddenExclusionCount += result.hidden;
      }
    }
    const supporting = committeeDb ? await supportingRecords(committeeDb, committeeIds, query.session, query.language) : [];
    const records = boundedFeed(supporting, committeeRecords, hansardRecords, query.limit);
    if (records.some(record => record.source === 'committee')) {
      coverage = coverage.map(item => item.source === 'committee'
        ? { ...item, state: 'partial' as const, note: 'Stage committee preview; not production-complete.' } : item);
      if (records.some(record => ['report', 'government-response', 'order-of-reference', 'call'].includes(record.kind))) {
        coverage = coverage.map(item => item.source === 'committee-report'
          ? { ...item, state: 'partial' as const, note: 'Stage committee reports and responses only.' } : item);
      }
    }
    return { records, coverage, hiddenExclusionCount, checkedAt: new Date().toISOString() };
  };
}
