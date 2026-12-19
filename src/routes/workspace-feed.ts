import { z } from 'zod';
import { AccessError } from '../access';
import { RequestInputError } from '../http';
import type { Env } from '../types';
import { CommitteeCorpusSearchResponseSchema, type CommitteeLanguage } from '../corpora/committee-corpus';
import { searchCommitteeCorpus } from './committee-corpus';
import { hansardCorpus, senateHansardCorpus } from '../corpora/adapters';
import { hansardLanguagePrefix, hansardSpeechIdentity } from '../corpora/hansard';
import type { RawCorpusItem } from '@chester-hill-solutions/corpus';
import { normalizeForSearch } from '../text';
import { isGazetteCitationForIssue, isGazetteRecordIdForIssue } from '../corpora/gazette';
import { gazetteExtraRecordBelongsToIssue } from '../corpora/gazette-extra';
import { GazetteSupplementRecordSchema, isVerifiedGazetteSupplementRecord,
  type GazetteSupplementRecord } from '../corpora/gazette-supplement';
import { billFeedOfficialUrl, billFeedRecordKey, defaultFeedCoverage, feedCoverageLanguagesFor, feedDeadlineMeta,
  feedRecordSchema, feedRecordUpdatedDate, isoDateOnly, normalizeFeedRecordDates,
  type FeedCoverage, type FeedCoverageCell, type FeedCoverageLanguage, type FeedCoverageLanguages, type FeedRecord } from '../web/policy-file-feed';
import { detectLanguage } from '../language';
import { listParliamentCatalogue, parliamentCatalogueDatabase } from './parliament-catalogue';
import { keyPattern } from '../corpora/parliament-catalogue';
import { collectConsultations } from './consultations-feed';
import { collectFunding } from './funding-feed';

const isoDate = z.string().regex(/^\d{4}-\d{2}-\d{2}$/u);
/** Live Gazette checking is bounded by an explicit range, never open-ended. */
export const gazetteRangeMaxDays = 92;

const QuerySchema = z.object({
  question: z.string().trim().max(2000).default(''),
  termEn: z.string().trim().max(300).default(''),
  termFr: z.string().trim().max(300).default(''),
  exclusionsEn: z.string().trim().max(1500).default(''),
  exclusionsFr: z.string().trim().max(1500).default(''),
  language: z.enum(['en', 'fr']).default('en'),
  limit: z.coerce.number().int().min(1).max(20).default(10),
  session: z.string().regex(/^\d{1,2}-\d{1,2}$/u).default('45-1'),
  gazetteSince: isoDate.optional(),
  gazetteUntil: isoDate.optional(),
}).superRefine((query, context) => {
  if (Boolean(query.gazetteSince) !== Boolean(query.gazetteUntil)) {
    context.addIssue({ code: 'custom', path: ['gazetteUntil'],
      message: 'Supply both gazetteSince and gazetteUntil, or neither.' });
    return;
  }
  if (!query.gazetteSince || !query.gazetteUntil) return;
  const since = Date.parse(`${query.gazetteSince}T00:00:00Z`);
  const until = Date.parse(`${query.gazetteUntil}T00:00:00Z`);
  if (Number.isNaN(since) || Number.isNaN(until)
    || new Date(since).toISOString().slice(0, 10) !== query.gazetteSince
    || new Date(until).toISOString().slice(0, 10) !== query.gazetteUntil) {
    context.addIssue({ code: 'custom', path: ['gazetteSince'], message: 'Gazette dates must be real calendar dates.' });
    return;
  }
  if (until < since) {
    context.addIssue({ code: 'custom', path: ['gazetteUntil'], message: 'gazetteUntil must be on or after gazetteSince.' });
  } else if ((until - since) / 86_400_000 + 1 > gazetteRangeMaxDays) {
    context.addIssue({ code: 'custom', path: ['gazetteUntil'],
      message: `The Gazette checked range may span at most ${gazetteRangeMaxDays} days.` });
  }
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
  if (!parsed.success) {
    const issue = parsed.error.issues[0];
    throw new RequestInputError(issue ? `${issue.path.join('.') || 'query'} ${issue.message}` : 'The workspace feed query is invalid.');
  }
  return parsed.data;
}

function splitExclusions(value: string) {
  return value.split('\n').map(item => item.trim()).filter(Boolean);
}

function normalize(text: string) {
  return text.normalize('NFKD').replace(/[\u0300-\u036f]/gu, '').toLowerCase();
}

type ContextRecord = { id: string; kind: string; title: string; committeeId: string | null; metadataJson: string; url: string | null };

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
  const { results } = await db.prepare(`SELECT id,kind,title,committee_id AS committeeId,metadata_json AS metadataJson,url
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
  const callMetadata = kind === 'call' ? parseJson(contexts.get(item.citation.id)?.metadataJson ?? '') : null;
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
      reportNumber: reportId, language: scope.language, officialUrl: item.citation.url,
      ...(kind === 'call' ? feedDeadlineMeta({ text: callMetadata ? metadataDate('call', callMetadata) : undefined,
        at: callMetadata ? callDeadline(callMetadata) : undefined, examined: Boolean(callMetadata) }) : {}) },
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


type GazetteRow = {
  id: string; part: 'I' | 'II'; language: 'en' | 'fr'; issue_date: string; volume: number;
  issue_number: number; kind: string; title: string; citation_url: string;
  registration_number: string | null; consultation_deadline: string | null;
};

const gazetteKindLabels = {
  notice: { en: 'Notice', fr: 'Avis' },
  proposal: { en: 'Proposal', fr: 'Proposition' },
  instrument: { en: 'Instrument', fr: 'Instrument' },
} as const;

type GazetteExtraRow = {
  id: string; part: 'I' | 'II'; language: 'en' | 'fr'; issue_date: string; volume: number;
  extra_number: number; kind: string; title: string; citation_url: string;
  registration_number: string | null; consultation_deadline: string | null;
};

function gazetteExtraRecord(row: GazetteExtraRow, scope: SearchScope): FeedRecord | undefined {
  const key = { part: row.part, language: row.language, issueDate: row.issue_date,
    volume: row.volume, extraNumber: row.extra_number };
  if (!row.title?.trim() || !gazetteExtraRecordBelongsToIssue({ id: row.id, citationUrl: row.citation_url }, key)) return undefined;
  const kindLabel = gazetteKindLabels[row.kind as keyof typeof gazetteKindLabels]?.[scope.language] ?? row.kind;
  return {
    recordKey: `gazette:${row.id}`, source: 'gazette', kind: row.kind, title: row.title,
    meta: {
      type: scope.language === 'fr' ? 'Gazette du Canada' : 'Canada Gazette',
      subtype: scope.language === 'fr' ? `Partie ${row.part} · Édition spéciale` : `Part ${row.part} · Extra edition`,
      body: [kindLabel, row.registration_number ?? undefined].filter(Boolean).join(' · '),
      date: row.issue_date, ...feedDeadlineMeta({ text: row.consultation_deadline, examined: true }),
      language: row.language, officialUrl: row.citation_url,
    },
    // Metadata only, exactly like regular Gazette records: the official URL is
    // the canonical text and no excerpt or full text is redistributed.
    matchReasons: ['term'], hiddenExclusionCount: 0, flags: [], saved: false, tracked: false,
    reader: { path: '', contentState: 'metadata-only' },
  };
}

function gazetteSupplementRecord(record: GazetteSupplementRecord, scope: SearchScope): FeedRecord {
  const kindLabel = gazetteKindLabels[record.kind]?.[scope.language] ?? record.kind;
  return {
    recordKey: `gazette:${record.id}`, source: 'gazette', kind: record.kind, title: record.title,
    meta: {
      type: scope.language === 'fr' ? 'Gazette du Canada' : 'Canada Gazette',
      subtype: scope.language === 'fr' ? 'Partie II · Supplément' : 'Part II · Supplement',
      body: [kindLabel, record.registrationNumber].filter(Boolean).join(' · '),
      date: record.issueDate,
      language: record.language, officialUrl: record.citationUrl,
    },
    matchReasons: ['term'], hiddenExclusionCount: 0, flags: [], saved: false, tracked: false,
    reader: { path: '', contentState: 'metadata-only' },
  };
}

function gazetteRecord(row: GazetteRow, scope: SearchScope): FeedRecord | undefined {
  const key = { part: row.part, language: row.language, issueDate: row.issue_date,
    volume: row.volume, issueNumber: row.issue_number };
  if (!row.title?.trim() || !isGazetteRecordIdForIssue(row.id, key)
    || !isGazetteCitationForIssue(row.citation_url, key)) return undefined;
  const kindLabel = gazetteKindLabels[row.kind as keyof typeof gazetteKindLabels]?.[scope.language] ?? row.kind;
  return {
    recordKey: `gazette:${row.id}`, source: 'gazette', kind: row.kind, title: row.title,
    meta: {
      type: scope.language === 'fr' ? 'Gazette du Canada' : 'Canada Gazette',
      subtype: scope.language === 'fr' ? `Partie ${row.part} · Édition régulière` : `Part ${row.part} · Regular edition`,
      body: [kindLabel, row.registration_number ?? undefined].filter(Boolean).join(' · '),
      date: row.issue_date, ...feedDeadlineMeta({ text: row.consultation_deadline, examined: true }),
      language: row.language, officialUrl: row.citation_url,
    },
    // Metadata only: no Gazette excerpt or full text is ever redistributed
    // in the feed or the reader; the official URL is the canonical text.
    matchReasons: ['term'], hiddenExclusionCount: 0, flags: [], saved: false, tracked: false,
    reader: { path: '', contentState: 'metadata-only' },
  };
}

async function searchGazette(db: D1Database, scope: SearchScope, range: { since: string; until: string },
  limit: number, seen: Set<string>) {
  const { since, until } = range;
  const { results: editionRows } = await db.prepare(`SELECT part, count(*) AS editionCount, max(issue_date) AS latest
    FROM gazette_editions WHERE language = ? AND issue_date BETWEEN ? AND ? GROUP BY part`)
    .bind(scope.language, since, until).all<{ part: 'I' | 'II'; editionCount: number; latest: string }>();
  const editions = new Map(editionRows.map(row => [row.part, { count: row.editionCount, latest: row.latest }]));
  const term = normalizeForSearch(scope.term);
  if (!term) return { records: [] as FeedRecord[], hidden: 0, editions };
  const { results } = await db.prepare(`SELECT id, part, language, issue_date, volume, issue_number, kind,
      title, citation_url, registration_number, consultation_deadline
    FROM gazette_records
    WHERE language = ? AND issue_date BETWEEN ? AND ? AND instr(search_text, ?) > 0
    ORDER BY issue_date DESC, part, volume DESC, issue_number DESC, id LIMIT ?`)
    .bind(scope.language, since, until, term, String(limit)).all<GazetteRow>();
  const records: FeedRecord[] = [];
  let hidden = 0;
  for (const row of results) {
    if (scope.exclusions.some(phrase => normalize(row.title).includes(normalize(phrase)))) { hidden += 1; continue; }
    const record = gazetteRecord(row, scope);
    if (!record || seen.has(record.recordKey)) continue;
    seen.add(record.recordKey);
    records.push(record);
  }
  return { records, hidden, editions };
}

async function searchGazetteExtras(db: D1Database, scope: SearchScope, range: { since: string; until: string },
  limit: number, seen: Set<string>) {
  const { since, until } = range;
  const { results: editionRows } = await db.prepare(`SELECT part, count(*) AS editionCount, max(issue_date) AS latest
    FROM gazette_extra_editions WHERE language = ? AND issue_date BETWEEN ? AND ? GROUP BY part`)
    .bind(scope.language, since, until).all<{ part: 'I' | 'II'; editionCount: number; latest: string }>();
  const editions = new Map(editionRows.map(row => [row.part, { count: row.editionCount, latest: row.latest }]));
  const term = normalizeForSearch(scope.term);
  if (!term) return { records: [] as FeedRecord[], hidden: 0, editions };
  const { results } = await db.prepare(`SELECT id, part, language, issue_date, volume, extra_number, kind,
      title, citation_url, registration_number, consultation_deadline
    FROM gazette_extra_records
    WHERE language = ? AND issue_date BETWEEN ? AND ? AND instr(search_text, ?) > 0
    ORDER BY issue_date DESC, part, volume DESC, extra_number DESC, id LIMIT ?`)
    .bind(scope.language, since, until, term, String(limit)).all<GazetteExtraRow>();
  const records: FeedRecord[] = [];
  let hidden = 0;
  for (const row of results) {
    if (scope.exclusions.some(phrase => normalize(row.title).includes(normalize(phrase)))) { hidden += 1; continue; }
    const record = gazetteExtraRecord(row, scope);
    if (!record || seen.has(record.recordKey)) continue;
    seen.add(record.recordKey);
    records.push(record);
  }
  return { records, hidden, editions };
}

async function searchGazetteSupplements(db: D1Database, scope: SearchScope, range: { since: string; until: string },
  limit: number, seen: Set<string>) {
  const { since, until } = range;
  const { results: persistedRows } = await db.prepare(
    'SELECT count(*) AS n FROM gazette_supplement_records WHERE language = ?')
    .bind(scope.language).all<{ n: number }>();
  const persisted = persistedRows[0]?.n ?? 0;
  const { results: editionRows } = await db.prepare(`SELECT issue_date FROM gazette_supplement_records
    WHERE language = ? AND issue_date BETWEEN ? AND ? GROUP BY issue_date, volume, supplement_number`)
    .bind(scope.language, since, until).all<{ issue_date: string }>();
  const latest = editionRows.reduce<string | undefined>((max, row) => (!max || row.issue_date > max ? row.issue_date : max), undefined);
  const term = normalizeForSearch(scope.term);
  if (!term) return { records: [] as FeedRecord[], hidden: 0, editions: editionRows.length, latest, persisted };
  const { results } = await db.prepare(`SELECT id, payload FROM gazette_supplement_records
    WHERE language = ? AND issue_date BETWEEN ? AND ? AND instr(search_text, ?) > 0
    ORDER BY issue_date DESC, volume DESC, supplement_number DESC, id LIMIT ?`)
    .bind(scope.language, since, until, term, String(limit)).all<{ id: string; payload: string }>();
  const records: FeedRecord[] = [];
  let hidden = 0;
  for (const row of results) {
    let parsed: ReturnType<typeof GazetteSupplementRecordSchema.safeParse>;
    try { parsed = GazetteSupplementRecordSchema.safeParse(JSON.parse(row.payload)); } catch { continue; }
    if (!parsed.success || parsed.data.id !== row.id || !isVerifiedGazetteSupplementRecord(parsed.data)) continue;
    if (scope.exclusions.some(phrase => normalize(parsed.data.title).includes(normalize(phrase)))) { hidden += 1; continue; }
    const record = gazetteSupplementRecord(parsed.data, scope);
    if (seen.has(record.recordKey)) continue;
    seen.add(record.recordKey);
    records.push(record);
  }
  return { records, hidden, editions: editionRows.length, latest, persisted };
}

const gazettePartThreeNote = 'Part III is not term-checked here (it is looked up separately by statute year and chapter).';

function editionPartText(editions: ReadonlyMap<string, { count: number; latest: string }> | undefined): string {
  const part = (key: string) => {
    const entry = editions?.get(key);
    return 'Part ' + key + ' ' + (entry?.count ?? 0) + ' edition(s)' + (entry?.latest ? ', latest ' + entry.latest : '');
  };
  return part('I') + ', ' + part('II');
}

function editionTotal(editions: ReadonlyMap<string, { count: number; latest: string }> | undefined): number {
  return (editions?.get('I')?.count ?? 0) + (editions?.get('II')?.count ?? 0);
}

function editionLatest(editions: ReadonlyMap<string, { count: number; latest: string }> | undefined): string | undefined {
  return [editions?.get('I')?.latest, editions?.get('II')?.latest]
    .filter((value): value is string => Boolean(value)).sort().at(-1);
}

interface GazetteCoverageInput {
  enabled: boolean; range?: { since: string; until: string };
  editions?: ReadonlyMap<string, { count: number; latest: string }>;
  extraEditions?: ReadonlyMap<string, { count: number; latest: string }>;
  supplementEditions?: number; supplementLatest?: string; supplementPersisted?: number;
  languages?: string[];
  failed?: boolean; extrasFailed?: boolean; supplementsFailed?: boolean; matches?: number;
  configuredLanguages?: readonly FeedCoverageLanguage[];
  languageFailed?: Partial<Record<FeedCoverageLanguage, boolean>>;
  preview?: boolean; storage?: boolean;
}

function gazetteLanguageCells(input: GazetteCoverageInput): FeedCoverageLanguages {
  return feedCoverageLanguagesFor(input.configuredLanguages ?? [], (language): FeedCoverageCell => {
    if (!input.enabled) {
      if (input.preview === false) return { state: 'not-connected', reason: 'preview-disabled' };
      if (input.storage === false) return { state: 'unavailable', reason: 'storage-unavailable' };
      return { state: 'not-connected', reason: 'staged-not-connected' };
    }
    // No bounded range means nothing was observed for any configured language.
    if (!input.range) return { state: 'not-checked', reason: 'no-observation' };
    // Any failed component for a language fails that language honestly; partial
    // bounded successes are reported as partial-source-window below.
    if (input.languageFailed?.[language]) return { state: 'failed', reason: 'failed-attempt' };
    return { state: 'partial', reason: 'partial-source-window', coverageThrough: input.range.until };
  });
}

function gazetteRegularSegment(input: GazetteCoverageInput, since: string, until: string): string {
  if (input.failed) return 'Regular Parts I–II check unavailable.';
  if (editionTotal(input.editions) === 0) {
    return 'No regular Gazette Parts I–II editions were published between ' + since + ' and ' + until + '.';
  }
  return 'Regular Parts I–II: ' + editionPartText(input.editions) + '.';
}

function gazetteExtrasSegment(input: GazetteCoverageInput, since: string, until: string): string {
  if (input.extrasFailed) return 'Extras check unavailable.';
  const total = editionTotal(input.extraEditions);
  if (total === 0) return 'No extra editions were published between ' + since + ' and ' + until + '.';
  const latest = editionLatest(input.extraEditions);
  return 'Extras checked: ' + total + ' edition(s)' + (latest ? ', latest ' + latest : '') + '.';
}

function gazetteSupplementsSegment(input: GazetteCoverageInput, since: string, until: string): string {
  if (input.supplementsFailed) return 'Supplement check unavailable.';
  if ((input.supplementPersisted ?? 0) === 0) return 'Supplements are not covered on this deployment (none persisted).';
  const total = input.supplementEditions ?? 0;
  if (total === 0) return 'No supplement editions in persisted coverage between ' + since + ' and ' + until + '.';
  return 'Supplements checked: ' + total + ' edition(s)' + (input.supplementLatest ? ', latest ' + input.supplementLatest : '') + '.';
}

function gazetteCoverage(input: GazetteCoverageInput): FeedCoverage {
  const languages = gazetteLanguageCells(input);
  if (!input.enabled) return { source: 'gazette', state: 'partial',
    note: 'Live Gazette is not connected on this deployment. Saved Gazette references only; nothing is checked live. ' + gazettePartThreeNote, languages };
  if (!input.range) return { source: 'gazette', state: 'partial',
    note: 'Live Gazette regular Parts I–II not checked: no bounded date range supplied. Saved Gazette references only. ' + gazettePartThreeNote, languages };
  const { since, until } = input.range;
  const languageLabel = input.languages?.length ? input.languages.join('/') : '';
  const checkedAny = editionTotal(input.editions) + editionTotal(input.extraEditions) + (input.supplementEditions ?? 0) > 0;
  const anyFailed = Boolean(input.failed || input.extrasFailed || input.supplementsFailed);
  const lead = checkedAny || anyFailed
    ? 'Live Gazette checked ' + since + ' to ' + until + ' (' + languageLabel + ', exact term).'
    : 'Live Gazette check for ' + since + ' to ' + until + ' (' + languageLabel + ', exact term) found no editions to check.';
  const segments = [
    gazetteRegularSegment(input, since, until),
    gazetteExtrasSegment(input, since, until),
    gazetteSupplementsSegment(input, since, until),
  ];
  const matchesNote = input.matches === 0 ? ' No exact-term matches in this range.' : '';
  return { source: 'gazette', state: checkedAny ? 'partial' : 'unavailable',
    note: lead + ' ' + segments.join(' ') + matchesNote
      + ' Saved Gazette references are shown separately. ' + gazettePartThreeNote, languages };
}

/**
 * Sort preview records newest source-reported updated date first (undated
 * after dated). Stable for equal dates so existing source/language grouping
 * stays deterministic; no stored pipeline/check timestamp is invented.
 */
function sortFeedRecordsByUpdatedDate(records: FeedRecord[]) {
  return records.sort((left, right) => {
    const leftDate = feedRecordUpdatedDate(left);
    const rightDate = feedRecordUpdatedDate(right);
    if (leftDate === rightDate) return 0;
    if (!leftDate) return 1;
    if (!rightDate) return -1;
    return leftDate < rightDate ? 1 : -1;
  });
}

function boundedFeed(input: {
  supporting: FeedRecord[]; committee: FeedRecord[]; hansard: FeedRecord[];
  gazette: FeedRecord[]; bills: FeedRecord[]; funding: FeedRecord[]; consultation: FeedRecord[]; limit: number;
}) {
  const { supporting, committee, hansard, gazette, bills, funding, consultation, limit } = input;
  let billTake = Math.min(bills.length, Math.max(1, Math.floor(limit / 5)));
  let fundingTake = Math.min(funding.length, Math.max(1, Math.floor(limit / 5)));
  let consultationTake = Math.min(consultation.length, Math.max(1, Math.floor(limit / 5)));
  if (billTake + fundingTake > limit) fundingTake = Math.max(0, limit - billTake);
  if (billTake + fundingTake + consultationTake > limit) {
    consultationTake = Math.max(0, limit - billTake - fundingTake);
  }
  const selected = supporting.slice(0, Math.min(3, Math.max(0, limit - billTake - fundingTake - consultationTake)));
  const remaining = Math.max(0, limit - billTake - fundingTake - consultationTake - selected.length);
  let gazetteTake = gazette.length ? Math.min(gazette.length, Math.max(3, Math.floor(remaining / 4))) : 0;
  let hansardTake = hansard.length ? Math.min(hansard.length, Math.max(6, Math.floor(remaining / 3))) : 0;
  gazetteTake = Math.min(gazetteTake, remaining - Math.min(hansardTake, remaining));
  hansardTake = Math.min(hansardTake, remaining - gazetteTake);
  let committeeTake = Math.min(committee.length, remaining - hansardTake - gazetteTake);
  let left = Math.max(0, remaining - hansardTake - committeeTake - gazetteTake);
  if (left > 0) { const extra = Math.min(left, hansard.length - hansardTake); hansardTake += extra; left -= extra; }
  if (left > 0) { const extra = Math.min(left, gazette.length - gazetteTake); gazetteTake += extra; left -= extra; }
  if (left > 0) committeeTake += Math.min(left, committee.length - committeeTake);
  left = Math.max(0, remaining - hansardTake - committeeTake - gazetteTake);
  if (left > 0) { const extra = Math.min(left, bills.length - billTake); billTake += extra; left -= extra; }
  if (left > 0) { const extra = Math.min(left, funding.length - fundingTake); fundingTake += extra; left -= extra; }
  if (left > 0) {
    const extra = Math.min(left, consultation.length - consultationTake);
    consultationTake += extra; left -= extra;
  }
  return [...selected, ...committee.slice(0, committeeTake), ...hansard.slice(0, hansardTake),
    ...gazette.slice(0, gazetteTake), ...bills.slice(0, billTake), ...funding.slice(0, fundingTake),
    ...consultation.slice(0, consultationTake)];
}

async function searchBills(db: D1Database, { language, term, exclusions }: SearchScope, session: string, limit: number) {
  const catalogue = await listParliamentCatalogue(db, 'bills', { session, language, query: term, limit, offset: 0 });
  const records: FeedRecord[] = [];
  const label = language === 'fr' ? 'Projet de loi' : 'Bill';
  const phrase = normalizeForSearch(term);
  const excludedPhrases = exclusions.map(normalizeForSearch).filter(Boolean);
  let hidden = 0;
  let invalid = 0;
  for (const item of catalogue.items) {
    const { key, title, url, date, details } = item;
    // The catalogue builder uses the title as the summary/status fallback when
    // LEGISinfo did not supply a status. It is not a source-stated status.
    if (item.language !== language || !keyPattern('bills').test(key) || url !== billFeedOfficialUrl(session, key, language)
      || details.kind !== 'bill' || !details.status.trim() || details.status.trim() === title) {
      invalid += 1;
      continue;
    }
    const haystack = normalizeForSearch([key, title, details.status].join(' '));
    if (!haystack.includes(phrase)) continue;
    if (excludedPhrases.some(exclusion => haystack.includes(exclusion))) {
      hidden += 1;
      continue;
    }
    records.push({
      recordKey: billFeedRecordKey(session, key, language), source: 'bill', kind: 'bill', title,
      meta: { type: label, language, officialUrl: url, date: date ?? undefined },
      bill: { session, key, legisInfoId: details.legisInfoId, status: details.status, firstReadingDate: date },
      matchReasons: ['term'], hiddenExclusionCount: 0, flags: [], saved: false, tracked: false,
      reader: { path: '', contentState: 'metadata-only' },
    });
  }
  return { records, hidden, invalid, observedAt: catalogue.coverage.observedAt };
}

async function collectBills(env: Env, terms: SearchScope[], query: ReturnType<typeof parseQuery>) {
  const records: FeedRecord[] = [];
  const db = parliamentCatalogueDatabase(env);
  const configured = [...new Set(terms.map(scope => scope.language))];
  const notes: string[] = [];
  let hidden = 0;
  let state: FeedCoverage['state'] = 'not-covered';
  let languages: FeedCoverageLanguages = feedCoverageLanguagesFor(configured, () => ({ state: 'not-connected', reason: 'preview-disabled' }));
  if (env.PARLIAMENT_CATALOGUE_PREVIEW !== 'on') notes.push('The retained LEGISinfo catalogue preview is disabled.');
  else if (!db) {
    state = 'unavailable';
    notes.push('Retained LEGISinfo catalogue storage is unavailable.');
    languages = feedCoverageLanguagesFor(configured, () => ({ state: 'unavailable', reason: 'storage-unavailable' }));
  } else if (!terms.length) notes.push('The retained LEGISinfo catalogue was not searched: no watch term supplied.');
  else {
    const scopes = [...terms].sort((a, b) => Number(b.language === query.language) - Number(a.language === query.language));
    const results = await Promise.allSettled(scopes.map(scope => searchBills(db, scope, query.session, query.limit)));
    const languageCells = new Map<FeedCoverageLanguage, FeedCoverageCell>();
    let searched = false;
    for (const [index, result] of results.entries()) {
      const scopeLanguage = scopes[index]?.language ?? query.language;
      const language = scopes[index]?.language.toUpperCase() ?? '';
      if (result.status === 'fulfilled') {
        const { hidden: excluded, invalid, observedAt } = result.value;
        hidden += excluded;
        state = 'partial';
        searched = true;
        const coverageThrough = isoDateOnly(observedAt);
        languageCells.set(scopeLanguage, { state: 'partial', reason: 'metadata-only-gaps',
          ...(coverageThrough ? { coverageThrough } : {}) });
        notes.push(`${language}: retained snapshot observed ${observedAt.slice(0, 10)}.`
          + (invalid ? ' Some candidate editions lacked valid bill metadata.' : ''));
      } else if (result.reason instanceof AccessError && result.reason.code === 'UNSUPPORTED_COVERAGE') {
        languageCells.set(scopeLanguage, { state: 'not-retained', reason: 'no-retained-inventory' });
        notes.push(`${language}: no retained inventory.`);
      } else {
        if (state !== 'partial') state = 'unavailable';
        languageCells.set(scopeLanguage, { state: 'failed', reason: 'failed-attempt' });
        notes.push(`${language}: retained snapshot could not be read.`);
      }
    }
    languages = feedCoverageLanguagesFor(configured,
      language => languageCells.get(language) ?? { state: 'unknown', reason: 'unknown' });
    // Interleave matched editions so one language cannot consume the bill budget.
    for (let index = 0; index < query.limit; index += 1) {
      for (const result of results) {
        const record = result.status === 'fulfilled' ? result.value.records[index] : undefined;
        if (record) records.push(record);
      }
    }
    if (searched) {
      notes.unshift(`LEGISinfo session ${query.session}, bounded exact-term search of retained bill metadata only.`);
      notes.push('No live status check or exhaustive monitoring.');
    } else {
      notes.push('No retained LEGISinfo snapshot was searched for this request.');
    }
  }
  const coverage: FeedCoverage = { source: 'bill', state, note: notes.join(' '), languages };
  return { records, hidden, coverage };
}

async function searchRecords({ db, scope, limit, session, seen, committees }: {
  db: D1Database; scope: SearchScope; limit: number; session: string; seen: Set<string>; committees: Set<string>;
}) {
  const parsed = CommitteeCorpusSearchResponseSchema.safeParse(await searchCommitteeCorpus(db, scope.term, scope.language, limit, session));
  if (!parsed.success) return { records: [] as FeedRecord[], hidden: 0 };
  const ids = parsed.data.items.flatMap(item => [...item.parents.map(parent => parent.id),
    ...(item.citation.kind === 'call' ? [item.citation.id] : [])]);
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
      ...(row.kind === 'call' ? feedDeadlineMeta({ text: metadata ? metadataDate('call', metadata) : undefined,
        at: metadata ? callDeadline(metadata) : undefined, examined: Boolean(metadata) }) : {}),
      reportNumber: reportId ?? undefined, language,
      ...(row.kind === 'call' && row.url ? { officialUrl: row.url } : {}) },
    matchReasons: ['study-link'], hiddenExclusionCount: 0, flags: [], saved: false, tracked: false,
    reader: { path: '', contentState: 'metadata-only' },
  };
}

async function supportingRecords(db: D1Database, committees: Set<string>, session: string, language: CommitteeLanguage) {
  if (!committees.size) return [] as FeedRecord[];
  const ids = [...committees].slice(0, 40);
  const contexts = await loadContexts(db, ids, session, language);
  const { results } = await db.prepare(`SELECT id,kind,title,committee_id AS committeeId,metadata_json AS metadataJson,url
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
    const row = await db.prepare(`SELECT id,kind,title,committee_id AS committeeId,metadata_json AS metadataJson,url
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

async function collectGazette(db: D1Database, terms: SearchScope[], range: { since: string; until: string },
  limit: number, seen: Set<string>) {
  const records: FeedRecord[] = [];
  const editions = new Map<string, { count: number; latest: string }>();
  const extraEditions = new Map<string, { count: number; latest: string }>();
  let hidden = 0;
  let failed = false;
  let extrasFailed = false;
  let supplementsFailed = false;
  let supplementEditions = 0;
  let supplementLatest: string | undefined;
  let supplementPersisted = 0;
  const languageFailed: Partial<Record<FeedCoverageLanguage, boolean>> = {};
  for (const scope of terms) {
    if (languageFailed[scope.language] === undefined) languageFailed[scope.language] = false;
    try {
      const result = await searchGazette(db, scope, range, limit, seen);
      records.push(...result.records);
      hidden += result.hidden;
      mergeEditionCounts(editions, result.editions);
    } catch {
      failed = true;
      languageFailed[scope.language] = true;
    }
    try {
      const result = await searchGazetteExtras(db, scope, range, limit, seen);
      records.push(...result.records);
      hidden += result.hidden;
      mergeEditionCounts(extraEditions, result.editions);
    } catch {
      extrasFailed = true;
      languageFailed[scope.language] = true;
    }
    try {
      const result = await searchGazetteSupplements(db, scope, range, limit, seen);
      records.push(...result.records);
      hidden += result.hidden;
      supplementEditions += result.editions;
      supplementPersisted += result.persisted;
      if (result.latest && (!supplementLatest || result.latest > supplementLatest)) {
        supplementLatest = result.latest;
      }
    } catch {
      supplementsFailed = true;
      languageFailed[scope.language] = true;
    }
  }
  return { records, editions, hidden, failed, extraEditions, extrasFailed,
    supplementEditions, supplementLatest, supplementPersisted, supplementsFailed, languageFailed };
}

function mergeEditionCounts(target: Map<string, { count: number; latest: string }>,
  source: ReadonlyMap<string, { count: number; latest: string }>) {
  for (const [part, info] of source) {
    const prior = target.get(part);
    target.set(part, prior
      ? { count: prior.count + info.count, latest: info.latest > prior.latest ? info.latest : prior.latest }
      : info);
  }
}

function feedTerms(query: ReturnType<typeof parseQuery>) {
  const terms: SearchScope[] = [];
  if (query.termEn) terms.push({ language: 'en', term: query.termEn, exclusions: splitExclusions(query.exclusionsEn) });
  if (query.termFr) terms.push({ language: 'fr', term: query.termFr, exclusions: splitExclusions(query.exclusionsFr) });
  if (!terms.length && query.question) {
    const words = query.question.split(/\s+/u).filter(word => word.length >= 4).slice(0, 4).join(' ');
    if (words) {
      const language = detectLanguage(query.question);
      const exclusions = language === 'fr' ? query.exclusionsFr : query.exclusionsEn;
      terms.push({ language, term: words, exclusions: splitExclusions(exclusions) });
    }
  }
  return terms;
}

function withGazetteCheckedCoverage(coverage: FeedCoverage[], input: {
  range: { since: string; until: string }; terms: SearchScope[];
  result: Awaited<ReturnType<typeof collectGazette>> | null;
}) {
  if (!input.terms.length) return coverage.map(item => item.source === 'gazette'
    ? { source: 'gazette' as const, state: 'partial' as const,
        note: 'Live Gazette regular Parts I–II and extras not checked for ' + input.range.since + ' to ' + input.range.until
          + ': no watch term supplied. Saved Gazette references only. ' + gazettePartThreeNote,
        languages: feedCoverageLanguagesFor([], () => ({ state: 'not-checked', reason: 'no-observation' })) }
    : item);
  const languages = [...new Set(input.terms.map(scope => scope.language))];
  return coverage.map(item => item.source === 'gazette'
    ? gazetteCoverage({ enabled: true, range: input.range, editions: input.result?.editions,
        extraEditions: input.result?.extraEditions,
        supplementEditions: input.result?.supplementEditions,
        supplementLatest: input.result?.supplementLatest,
        supplementPersisted: input.result?.supplementPersisted,
        languages, configuredLanguages: languages, preview: true, storage: true,
        languageFailed: input.result?.languageFailed ?? { en: true, fr: true },
        failed: input.result?.failed ?? false,
        extrasFailed: input.result?.extrasFailed ?? false,
        supplementsFailed: input.result?.supplementsFailed ?? false,
        matches: input.result?.records.length ?? 0 })
    : item);
}

function withCommitteeCoverage(coverage: FeedCoverage[], records: FeedRecord[]) {
  if (!records.some(record => record.source === 'committee')) return coverage;
  let next = coverage.map(item => item.source === 'committee'
    ? { ...item, state: 'partial' as const, note: 'Stage committee preview; not production-complete.' } : item);
  if (records.some(record => ['report', 'government-response', 'order-of-reference', 'call'].includes(record.kind))) {
    next = next.map(item => item.source === 'committee-report'
      ? { ...item, state: 'partial' as const, note: 'Stage committee reports and responses only.' } : item);
  }
  return next;
}

function previewDatabases(env: Env) {
  return {
    committeeDb: env.COMMITTEE_CORPUS_PREVIEW === 'on' ? env.COMMITTEE_DB : undefined,
    hansardDb: env.HANSARD_PREVIEW === 'on' ? env.HANSARD_DB ?? env.CIVIC_DB : undefined,
    gazetteDb: env.GAZETTE_PREVIEW === 'on' ? env.GAZETTE_DB : undefined,
  };
}

function applyPreviewCoverage(coverage: FeedCoverage[], updates: FeedCoverage[]) {
  const bySource = new Map(updates.map(update => [update.source, update]));
  return coverage.map(item => bySource.get(item.source) ?? item);
}

function initialFeedCoverage(input: {
  hansard: HansardRange | null;
  hansardPreview: boolean; hansardStorage: boolean;
  committeePreview: boolean; committeeStorage: boolean;
  gazettePreview: boolean; gazetteStorage: boolean;
  gazetteEnabled: boolean;
  gazetteRange?: { since: string; until: string };
  languages: readonly FeedCoverageLanguage[];
}) {
  const committeeLanguages = () => feedCoverageLanguagesFor(input.languages, (): FeedCoverageCell => {
    if (!input.committeePreview) return { state: 'not-connected', reason: 'preview-disabled' };
    if (!input.committeeStorage) return { state: 'unavailable', reason: 'storage-unavailable' };
    // Committee and committee-report producers cannot report truthful per-language coverage.
    return { state: 'not-retained', reason: 'producer-language-not-reported' };
  });
  let coverage = defaultFeedCoverage().map(item => {
    if (item.source === 'committee' || item.source === 'committee-report') {
      return { ...item, state: 'not-covered' as const, note: 'Committee preview is not enabled for this request.',
        languages: committeeLanguages() };
    }
    if (item.source === 'evidence' || item.source === 'note') {
      // Local saved items are not an external coverage lane; configured languages stay not-retained.
      return { ...item, languages: feedCoverageLanguagesFor(input.languages,
        () => ({ state: 'not-retained', reason: 'producer-language-not-reported' })) };
    }
    if (item.source === 'publication' || item.source === 'written-question') {
      return { ...item, languages: feedCoverageLanguagesFor(input.languages,
        () => ({ state: 'not-connected', reason: 'staged-not-connected' })) };
    }
    return item;
  });
  coverage = coverage.map(item => item.source === 'gazette'
    ? gazetteCoverage({ enabled: input.gazetteEnabled, range: input.gazetteRange,
        configuredLanguages: input.languages, preview: input.gazettePreview, storage: input.gazetteStorage }) : item);
  const hansard = input.hansard;
  const hansardLanguages = feedCoverageLanguagesFor(input.languages, (): FeedCoverageCell => {
    if (!input.hansardPreview) return { state: 'not-connected', reason: 'preview-disabled' };
    if (!input.hansardStorage) return { state: 'unavailable', reason: 'storage-unavailable' };
    if (!hansard) return { state: 'not-retained', reason: 'no-retained-inventory' };
    return { state: 'not-retained', reason: 'producer-language-not-reported' };
  });
  coverage = coverage.map(item => item.source === 'hansard'
    ? (hansard ? { ...item, state: 'partial' as const,
        note: '45-1 preview: ' + hansard.count + ' speeches, ' + hansard.min + ' to ' + hansard.max + '.',
        languages: hansardLanguages }
      : { ...item, languages: hansardLanguages })
    : item);
  return coverage;
}

type WorkspaceFeedResult = {
  records: FeedRecord[];
  coverage: FeedCoverage[];
  hiddenExclusionCount: number;
  checkedAt: string | null;
};

/** The workspace id is accepted positionally by callers but not consumed: these app preview routes are not workspace-filtered. */
export function prepareWorkspaceFeed(url: URL): ((env: Env, workspaceId?: string) => () => Promise<WorkspaceFeedResult>) | undefined {
  if (url.pathname !== WORKSPACE_FEED_PATH) return undefined;
  const query = parseQuery(url);
  return (env: Env) => async () => {
    const { committeeDb, hansardDb, gazetteDb } = previewDatabases(env);
    const gazetteRange = query.gazetteSince && query.gazetteUntil
      ? { since: query.gazetteSince, until: query.gazetteUntil } : undefined;
    const terms = feedTerms(query);
    const configuredLanguages = [...new Set(terms.map(scope => scope.language))];
    const hansard = hansardDb ? await hansardRange(hansardDb) : null;
    let coverage = initialFeedCoverage({
      hansard,
      hansardPreview: env.HANSARD_PREVIEW === 'on',
      hansardStorage: Boolean(hansardDb),
      committeePreview: env.COMMITTEE_CORPUS_PREVIEW === 'on',
      committeeStorage: Boolean(env.COMMITTEE_DB),
      gazettePreview: env.GAZETTE_PREVIEW === 'on',
      gazetteStorage: Boolean(env.GAZETTE_DB),
      gazetteEnabled: Boolean(gazetteDb),
      gazetteRange,
      languages: configuredLanguages,
    });
    const bills = await collectBills(env, terms, query);
    const funding = await collectFunding(env, terms);
    const consultations = await collectConsultations(env, terms);
    coverage = applyPreviewCoverage(coverage, [bills.coverage, funding.coverage, consultations.coverage]);
    const matchedPreview = [bills.coverage, funding.coverage, consultations.coverage]
      .some(item => item.state === 'partial');
    if (!committeeDb && !hansardDb && !gazetteDb && !matchedPreview) {
      return { records: [], coverage, hiddenExclusionCount: 0, checkedAt: null };
    }
    const committeeRecords: FeedRecord[] = [];
    const hansardRecords: FeedRecord[] = [];
    const seen = new Set<string>();
    const committeeIds = new Set<string>();
    let hiddenExclusionCount = bills.hidden + funding.hidden + consultations.hidden;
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
    const gazetteResult = gazetteDb && gazetteRange
      ? await collectGazette(gazetteDb, terms, gazetteRange, query.limit, seen) : null;
    if (gazetteResult) hiddenExclusionCount += gazetteResult.hidden;
    if (gazetteDb && gazetteRange) {
      coverage = withGazetteCheckedCoverage(coverage, { range: gazetteRange, terms, result: gazetteResult });
    }
    const supporting: FeedRecord[] = [];
    if (committeeDb) {
      for (const language of new Set(terms.map(scope => scope.language))) {
        supporting.push(...await supportingRecords(committeeDb, committeeIds, query.session, language));
      }
    }
    // Each source group is sorted newest-first before boundedFeed applies its
    // per-source budget slices, and the combined result is sorted newest-first
    // before returning from the API worker.
    const records = sortFeedRecordsByUpdatedDate(boundedFeed({
      supporting: sortFeedRecordsByUpdatedDate(supporting),
      committee: sortFeedRecordsByUpdatedDate(committeeRecords),
      hansard: sortFeedRecordsByUpdatedDate(hansardRecords),
      gazette: sortFeedRecordsByUpdatedDate(gazetteResult?.records ?? []),
      bills: sortFeedRecordsByUpdatedDate(bills.records),
      funding: sortFeedRecordsByUpdatedDate(funding.records),
      consultation: sortFeedRecordsByUpdatedDate(consultations.records),
      limit: query.limit,
    })).map(normalizeFeedRecordDates);
    coverage = withCommitteeCoverage(coverage, records);
    return { records, coverage, hiddenExclusionCount, checkedAt: new Date().toISOString() };
  };
}
