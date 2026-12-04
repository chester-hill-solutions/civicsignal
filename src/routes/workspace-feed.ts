import { z } from 'zod';
import { RequestInputError } from '../http';
import type { Env } from '../types';
import { CommitteeCorpusSearchResponseSchema, type CommitteeLanguage } from '../corpora/committee-corpus';
import { searchCommitteeCorpus } from './committee-corpus';
import { defaultFeedCoverage, type FeedCoverage, type FeedRecord } from '../web/policy-file-feed';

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

function meetingLabel(id: string | undefined, language: CommitteeLanguage) {
  const number = id?.match(/meeting-(\d{1,4})$/u)?.[1];
  return number ? `${language === 'fr' ? 'Réunion' : 'Meeting'} ${number}` : undefined;
}

function parentId(item: CommitteeSearchItem, kind: string) {
  return item.parents.find(parent => parent.kind === kind)?.id;
}

function primaryRow(item: CommitteeSearchItem, key: string, contexts: Map<string, ContextRecord>, scope: SearchScope): FeedRecord {
  const committeeId = parentId(item, 'committee');
  const studyId = parentId(item, 'study');
  const meetingId = parentId(item, 'meeting');
  const meeting = meetingId ? contexts.get(meetingId) : undefined;
  return {
    recordKey: key, source: 'committee', kind: item.citation.kind,
    title: item.citation.kind === 'evidence' && item.speaker ? item.speaker : item.citation.title,
    meta: { type: item.citation.kind === 'evidence' ? 'Committee evidence' : titleCase(item.citation.kind),
      subtype: titleCase(item.citation.kind), committee: committeeId ? contexts.get(committeeId)?.title : undefined,
      committeeCode: committeeCode(committeeId), study: studyId ? contexts.get(studyId)?.title : undefined,
      meeting: meetingLabel(meetingId, scope.language), speaker: item.speaker ?? undefined,
      date: meeting ? metadataDate('meeting', parseJson(meeting.metadataJson)) : undefined,
      language: scope.language, officialUrl: item.citation.url },
    matchReasons: ['term'], hiddenExclusionCount: 0, flags: [], saved: false, tracked: false,
    excerpt: item.text ?? undefined, reader: { path: '', contentState: item.text ? 'excerpt' : 'metadata-only' },
  };
}

function contextRow(kind: 'meeting' | 'study', id: string, context: ContextRecord,
  fields: { committee?: string; committeeCode?: string; study?: string; meeting?: string; language: CommitteeLanguage }): FeedRecord {
  return {
    recordKey: `committee:${id}:${fields.language}`, source: 'committee', kind,
    title: kind === 'meeting' ? fields.meeting ?? `${fields.language === 'fr' ? 'Réunion' : 'Meeting'} · ${context.title}` : context.title,
    meta: { type: titleCase(kind), subtype: titleCase(kind), committee: fields.committee, committeeCode: fields.committeeCode,
      study: fields.study, meeting: kind === 'meeting' ? fields.meeting : undefined,
      date: kind === 'meeting' ? metadataDate('meeting', parseJson(context.metadataJson)) : undefined,
      language: fields.language },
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
    meeting: meetingLabel(parentId(item, 'meeting'), scope.language),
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

function supportingTitle(row: ContextRecord, reportId: string | null) {
  if (row.kind === 'report') return row.title === 'View the Committee Report' ? `Committee report ${reportId ?? ''}`.trim() : row.title;
  if (row.kind === 'government-response') return `Government response ${reportId ? `to report ${reportId}` : ''}`.trim();
  return row.kind === 'order-of-reference' ? 'Order paper' : `Call for briefs · ${row.title}`;
}

function callDeadline(metadata: Record<string, unknown>) {
  const deadline = metadata['deadline'];
  return deadline && typeof deadline === 'object' && typeof (deadline as Record<string, unknown>)['instant'] === 'string'
    ? String((deadline as Record<string, unknown>)['instant']) : undefined;
}

function supportingRow(row: ContextRecord, contexts: Map<string, ContextRecord>, language: CommitteeLanguage): FeedRecord {
  const metadata = parseJson(row.metadataJson);
  const reportId = metadata && typeof metadata['reportId'] === 'string' ? metadata['reportId'] : null;
  const subtype = row.kind === 'report' ? 'Committee report' : row.kind === 'government-response' ? 'Government response'
    : row.kind === 'order-of-reference' ? 'Order paper' : 'Call for briefs';
  return {
    recordKey: `committee:${row.id}:${language}`, source: 'committee-report', kind: row.kind, title: supportingTitle(row, reportId),
    meta: { type: subtype, subtype, committee: row.committeeId ? contexts.get(row.committeeId)?.title : undefined,
      committeeCode: committeeCode(row.committeeId ?? undefined),
      date: row.kind === 'call' ? undefined : row.kind === 'order-of-reference' ? row.title.match(/\d{4}-\d{2}-\d{2}/u)?.[0] : metadata ? metadataDate(row.kind, metadata) : undefined,
      deadline: row.kind === 'call' && metadata ? metadataDate('call', metadata) : undefined,
      deadlineAt: row.kind === 'call' && metadata ? callDeadline(metadata) : undefined, language },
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
  const seenKinds = new Set<string>();
  const records: FeedRecord[] = [];
  for (const row of results) {
    if (seenKinds.has(row.kind)) continue;
    seenKinds.add(row.kind);
    records.push(supportingRow(row, contexts, language));
  }
  return records;
}


export function prepareWorkspaceFeed(url: URL) {
  if (url.pathname !== WORKSPACE_FEED_PATH) return undefined;
  const query = parseQuery(url);
  return (env: Env, _workspaceId: string) => async () => {
    let coverage = defaultFeedCoverage().map(item => item.source === 'committee' || item.source === 'committee-report'
      ? { ...item, state: 'not-covered' as const, note: 'Committee preview is not enabled for this request.' } : item);
    if (env.COMMITTEE_CORPUS_PREVIEW !== 'on' || !env.COMMITTEE_DB) return { records: [], coverage, hiddenExclusionCount: 0, checkedAt: null };
    const terms: { language: CommitteeLanguage; term: string; exclusions: string[] }[] = [];
    if (query.termEn) terms.push({ language: 'en', term: query.termEn, exclusions: splitExclusions(query.exclusionsEn) });
    if (query.termFr) terms.push({ language: 'fr', term: query.termFr, exclusions: splitExclusions(query.exclusionsFr) });
    if (!terms.length && query.question) {
      const words = query.question.split(/\s+/u).filter(word => word.length >= 4).slice(0, 4).join(' ');
      if (words) terms.push({ language: query.language, term: words, exclusions: [] });
    }
    const records: FeedRecord[] = [];
    const seen = new Set<string>();
    const committeeIds = new Set<string>();
    let hiddenExclusionCount = 0;
    for (const scope of terms) {
      const result = await searchRecords({ db: env.COMMITTEE_DB, scope, limit: query.limit, session: query.session, seen, committees: committeeIds });
      records.push(...result.records);
      hiddenExclusionCount += result.hidden;
    }
    const supporting = await supportingRecords(env.COMMITTEE_DB, committeeIds, query.session, query.language);
    const bounded = [...supporting, ...records].slice(0, 20);
    records.length = 0;
    records.push(...bounded);
    if (records.length) {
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
