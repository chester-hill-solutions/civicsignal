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

async function searchRecords(db: D1Database, scope: { language: CommitteeLanguage; term: string; exclusions: string[] },
  limit: number, session: string, seen: Set<string>) {
  const parsed = CommitteeCorpusSearchResponseSchema.safeParse(await searchCommitteeCorpus(db, scope.term, scope.language, limit, session));
  if (!parsed.success) return { records: [] as FeedRecord[], hidden: 0 };
  const records: FeedRecord[] = [];
  let hidden = 0;
  for (const item of parsed.data.items) {
    const haystack = normalize([item.citation.title, item.text ?? '', item.speaker ?? ''].join(' '));
    const excludedBy = scope.exclusions.find(phrase => haystack.includes(normalize(phrase)));
    if (excludedBy) { hidden += 1; continue; }
    const key = `committee:${item.citation.id}:${scope.language}`;
    if (seen.has(key)) continue;
    seen.add(key);
    const committee = item.parents.find(parent => parent.kind === 'committee')?.id;
    records.push({
      recordKey: key, source: 'committee', kind: item.citation.kind,
      title: item.speaker ? `${item.citation.title} · ${item.speaker}` : item.citation.title,
      meta: { type: 'Committee record', body: committee ?? item.citation.kind, language: scope.language,
        officialUrl: item.citation.url },
      matchReasons: ['term'], hiddenExclusionCount: 0, flags: [], saved: false, tracked: false,
      excerpt: item.text ?? undefined,
      reader: { path: '', contentState: item.text ? 'excerpt' : 'metadata-only' },
    });
  }
  return { records, hidden };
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
    let hiddenExclusionCount = 0;
    for (const scope of terms) {
      const result = await searchRecords(env.COMMITTEE_DB, scope, query.limit, query.session, seen);
      records.push(...result.records);
      hiddenExclusionCount += result.hidden;
    }
    if (records.length) {
      coverage = coverage.map(item => item.source === 'committee'
        ? { ...item, state: 'partial' as const, note: 'Stage committee preview; not production-complete.' } : item);
    }
    return { records, coverage, hiddenExclusionCount, checkedAt: new Date().toISOString() };
  };
}
