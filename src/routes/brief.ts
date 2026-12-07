import { emitCorpusItem, type CorpusItem, type CorpusPolicy, type RawCorpusItem } from "@chester-hill-solutions/corpus";
import { POLICIES_BY_ID } from '../corpora/policies';

import { gdeltCorpus, newsCorpus, statutesCorpus } from '../corpora/adapters';
import { assertV1StatuteQuery, BRIEF_SECTIONS, CORPUSES, loadCorpusAvailability } from '../corpora/registry';
import { languageFor } from '../language';
import { normalizeProvisionSection } from '../corpora/citation-resolution';
import type { Corpus, CorpusContext, CorpusQuery, Scope } from '../corpora/types';

export function policyMap(): Map<string, CorpusPolicy> {
  return POLICIES_BY_ID;
}

export interface BriefRequest extends CorpusQuery {
  /** Restrict the brief to specific corpora. */
  include?: string[];
  /** Sections to omit. */
  exclude?: string[];
  /** How the question is framed geographically. */
  scope?: Scope;
  /**
   * A citation resolved from the question, ahead of the search arms.
   *
   * A citation is a key, not a similarity. "What does section 210 of the Canada
   * Labour Code say?" is not a query, and running it through a search index puts the
   * right answer at rank five, because a bare section number has almost no IDF
   * across 191,000 sections.
   */
  citation?: { act: string; section: string };
}

export interface SentimentPoint {
  date: string;
  score: number;
  count: number;
}

export interface SpreadBucket {
  code: string;
  label: string;
  count: number;
  /** Share of the geographically-attributed items, 0–1. */
  share: number;
}

export interface Spread {
  byJurisdiction: SpreadBucket[];
  byRiding: SpreadBucket[];
  /** How much of the underlying set could be attributed geographically. */
  coverage: { attributed: number; total: number };
  note: string;
}

export interface BriefResponse {
  topic: string;
  generatedAt: string;
  scope: Scope;
  jurisdiction: string | null;
  riding: string | null;
  window: { since: string | null; until: string | null };
  news: CorpusItem[];
  debate: CorpusItem[];
  legislation: CorpusItem[];
  bills: CorpusItem[];
  /** The provision the question cited, if it named one, resolved structurally. */
  citation: {
    act: string;
    section: string;
    resolved: boolean;
    item: CorpusItem | null;
    /**
     * The provision's state, when it resolved. "Repealed" is an answer, not a
     * failure: the useful reply to "what does section 9 say" is sometimes "it was
     * repealed in 2010", and a corpus that cannot say so is a corpus that has
     * thrown away the answer.
     */
    status?: string;
    /** Whether the resolved provision is in force; placeholders are, repealed rows are not. */
    inForce?: boolean;
  } | null;
  sentiment: {
    series: SentimentPoint[];
    mean: number | null;
    volume: number;
    note: string;
  };
  /**
   * Where the topic is live, across the whole country, independent of the scope the
   * brief was asked for. This is the evidence for deciding how to frame the question.
   */
  spread: Spread;
  coverage: {
    corpusId: string;
    title: string;
    count: number;
    redistribution: CorpusPolicy['redistribution'];
    licence: string;
    status: 'supported' | 'no-results' | 'unavailable' | 'excluded';
    reason: string;
  }[];
  attribution: string[];
}

const statutesCorpusId = statutesCorpus.id;

const SENTIMENT_NOTE =
  'Tone is GDELT\'s document-tone metric for the matching window, averaged by day. It is a measure of tone in coverage, not of public opinion.';

type CoverageEntry = BriefResponse['coverage'][number];

/** Everything one pass over the brief sections needs to read. */
interface SectionScan {
  request: BriefRequest;
  ctx: CorpusContext;
  query: CorpusQuery;
  production: boolean;
  availability: Awaited<ReturnType<typeof loadCorpusAvailability>> | undefined;
  policies: Map<string, CorpusPolicy>;
  byId: Map<string, Corpus>;
  wanted: Set<string>;
  excluded: Set<string>;
}

interface SectionCollection {
  sectionItems: Record<string, CorpusItem[]>;
  rawByCorpus: Map<string, RawCorpusItem[]>;
  coverageByCorpus: Map<string, CoverageEntry>;
}

/**
 * The query the corpora receive. The scope is the caller's framing of the
 * question; an explicit jurisdiction, riding or language on the request still
 * wins, because a caller who set it meant it.
 *
 * The language matters more than the geography, because the corpus holds both
 * official languages and the two versions of a provision are different rows. A
 * French question asked against the English rows is not a translation gap - it
 * is the wrong rows, and the answer is wrong in a way that is hard to see.
 */
function queryFor(request: BriefRequest, scope: Scope): CorpusQuery {
  return {
    topic: request.topic,
    keywords: request.keywords,
    jurisdiction: request.jurisdiction ?? jurisdictionOf(scope),
    riding: request.riding ?? ridingOf(scope),
    language: languageFor(request.language, request.citation?.act, request.topic, request.keywords?.join(' ')),
    since: request.since,
    until: request.until,
    limit: request.limit,
  };
}

function coverageFor(corpusId: string, policy: CorpusPolicy | undefined): CoverageEntry {
  return {
    corpusId,
    title: policy?.title ?? corpusId,
    count: 0,
    redistribution: policy?.redistribution ?? 'metadata-only',
    licence: policy?.licence ?? 'unknown',
    status: 'unavailable',
    reason: 'No retrieval adapter is enabled for this corpus.',
  };
}

function excludedByRequest(corpusId: string, sectionKey: string, wanted: Set<string>, excluded: Set<string>): boolean {
  return excluded.has(sectionKey) || (wanted.size > 0 && !wanted.has(corpusId));
}

function queryForCorpus(query: CorpusQuery, corpusId: string, citation: BriefRequest['citation']): CorpusQuery {
  return corpusId === statutesCorpusId && citation
    ? { ...query, act: citation.act, section: citation.section }
    : query;
}

function semanticRetrievalUnavailable(production: boolean, corpusId: string, request: BriefRequest, ctx: CorpusContext): boolean {
  return production && corpusId === statutesCorpusId && !request.citation && (!ctx.vector || !ctx.embedQuery);
}

/** Retrieve one corpus for one brief section, recording why it could not answer. */
async function retrieveSectionCorpus(
  scan: SectionScan,
  sectionKey: string,
  corpusId: string,
): Promise<{ coverage: CoverageEntry; raw?: RawCorpusItem[]; items: CorpusItem[] }> {
  const policy = scan.policies.get(corpusId);
  const coverage = coverageFor(corpusId, policy);
  if (excludedByRequest(corpusId, sectionKey, scan.wanted, scan.excluded)) {
    coverage.status = 'excluded';
    coverage.reason = 'Excluded by this request.';
    return { coverage, items: [] };
  }
  const corpus = scan.byId.get(corpusId);
  if (scan.production && !scan.availability?.[corpusId]?.available) {
    coverage.reason = scan.availability?.[corpusId]?.reason ?? coverage.reason;
    return { coverage, items: [] };
  }
  if (!corpus || !policy) return { coverage, items: [] };
  const corpusQuery = queryForCorpus(scan.query, corpusId, scan.request.citation);
  if (!corpus.supports(corpusQuery)) {
    coverage.reason = 'This query is not supported by the corpus; supply a topic, keywords or exact citation.';
    return { coverage, items: [] };
  }
  if (semanticRetrievalUnavailable(scan.production, corpusId, scan.request, scan.ctx)) {
    coverage.reason = 'Semantic retrieval is not configured; exact citation lookup remains available.';
    return { coverage, items: [] };
  }
  const raw = await corpus.retrieve(corpusQuery, scan.ctx);
  coverage.count = raw.length;
  coverage.status = raw.length ? 'supported' : 'no-results';
  coverage.reason = raw.length ? 'Retrieved from the published corpus.' : 'The configured corpus returned no accepted matches.';
  return { coverage, raw, items: raw.map((item) => emitCorpusItem(policy, item)) };
}

/** Walk every brief section, collecting the emitted items, raw rows and coverage per corpus. */
async function collectBriefSections(scan: SectionScan): Promise<SectionCollection> {
  const sectionItems: Record<string, CorpusItem[]> = {};
  const rawByCorpus = new Map<string, RawCorpusItem[]>();
  const coverageByCorpus = new Map<string, CoverageEntry>();
  for (const section of BRIEF_SECTIONS) {
    const items: CorpusItem[] = [];
    for (const corpusId of section.corpusIds) {
      const result = await retrieveSectionCorpus(scan, section.key, corpusId);
      coverageByCorpus.set(corpusId, result.coverage);
      if (result.raw) rawByCorpus.set(corpusId, result.raw);
      items.push(...result.items);
    }
    sectionItems[section.key] = items;
  }
  return { sectionItems, rawByCorpus, coverageByCorpus };
}

/** The provision a citation names, preferring the live one when an amending instrument repeats its label. */
function matchingProvision(raw: RawCorpusItem[], section: string, policy: CorpusPolicy): CorpusItem | null {
  const requestedSection = normalizeProvisionSection(section);
  const candidates = raw.filter((r) =>
    normalizeProvisionSection(String(r.extra?.['section'] ?? '')) === requestedSection);
  const match = candidates.find((r) => r.extra?.['inForce'] === true) ?? candidates[0];
  return match ? emitCorpusItem(policy, match) : null;
}

/**
 * A citation, when the question named one, is the provision the caller asked
 * for; a search ranking is the wrong way to decide it.
 */
function resolveCitation(
  request: BriefRequest,
  rawByCorpus: Map<string, RawCorpusItem[]>,
  policies: Map<string, CorpusPolicy>,
  byId: Map<string, Corpus>,
): BriefResponse['citation'] {
  if (!request.citation) return null;
  const statutePolicy = policies.get(statutesCorpusId);
  const statuteCorpus = byId.get(statutesCorpusId);
  const raw = rawByCorpus.get(statutesCorpusId);
  const item = raw && statuteCorpus && statutePolicy
    ? matchingProvision(raw, request.citation.section, statutePolicy)
    : null;
  return {
    act: request.citation.act,
    section: request.citation.section,
    resolved: item !== null,
    item,
    status: item?.extra?.['status'] as string | undefined,
    inForce: item?.extra?.['inForce'] as boolean | undefined,
  };
}

/** Place the cited provision first in the legislation section. */
function withCitation(items: CorpusItem[], citation: BriefResponse['citation']): CorpusItem[] {
  const item = citation?.item;
  if (!item) return items;
  return [item, ...items.filter((existing) => existing.id !== item.id)];
}

function sectionOf(sectionItems: Record<string, CorpusItem[]>, key: string): CorpusItem[] {
  return sectionItems[key] ?? [];
}

function briefSentiment(rawByCorpus: Map<string, RawCorpusItem[]>, production: boolean): BriefResponse['sentiment'] {
  const raw = rawByCorpus.get(gdeltCorpus.id) ?? [];
  const series = buildSentimentSeries(raw);
  const scores = series.map((point) => point.score);
  const mean = scores.length
    ? Math.round((scores.reduce((a, b) => a + b, 0) / scores.length) * 1000) / 1000
    : null;
  return {
    series,
    mean,
    volume: raw.length,
    note: production ? 'Measuring coverage tone requires an ingested news corpus.' : SENTIMENT_NOTE,
  };
}

function briefAttribution(coverage: CoverageEntry[], policies: Map<string, CorpusPolicy>): string[] {
  return [...new Set(coverage.filter((entry) => entry.count > 0).map((entry) =>
    policies.get(entry.corpusId)?.attribution ?? entry.corpusId))];
}

function emptySpread(): Spread {
  return {
    byJurisdiction: [], byRiding: [], coverage: { attributed: 0, total: 0 },
    note: 'Geographic distribution requires an ingested news corpus.',
  };
}

function briefWindow(request: BriefRequest): BriefResponse['window'] {
  return { since: request.since ?? null, until: request.until ?? null };
}

/**
 * Assemble a brief across every corpus that can answer the query.
 *
 * Raw items are collected per corpus, then sanitised against that corpus's policy.
 * A corpus that cannot answer the query is reported as absent rather than silently
 * returning nothing, so a caller can tell "no results" from "not covered".
 */
export async function buildBrief(
  request: BriefRequest,
  ctx: CorpusContext,
  /** Corpus set override. Production passes nothing; tests pass fakes. */
  corpora: Corpus[] = CORPUSES,
): Promise<BriefResponse> {
  const production = corpora === CORPUSES;
  if (production) assertV1StatuteQuery(request);
  const availability = production ? await loadCorpusAvailability(ctx) : undefined;
  const scope = request.scope ?? { type: 'topic' as const };
  const policies = policyMap();
  const byId = new Map(corpora.map((corpus) => [corpus.id, corpus]));
  const collection = await collectBriefSections({
    request, ctx, production, availability, policies, byId,
    query: queryFor(request, scope),
    wanted: new Set(request.include ?? []),
    excluded: new Set(request.exclude ?? []),
  });
  const citation = resolveCitation(request, collection.rawByCorpus, policies, byId);
  const coverage = [...collection.coverageByCorpus.values()];
  const spread = production ? emptySpread() : await computeSpread(request, ctx, byId, scope);
  return {
    topic: request.topic ?? '',
    generatedAt: ctx.now().toISOString(),
    scope,
    jurisdiction: request.jurisdiction ?? null,
    riding: request.riding ?? null,
    window: briefWindow(request),
    news: sectionOf(collection.sectionItems, 'news'),
    debate: sectionOf(collection.sectionItems, 'debate'),
    legislation: withCitation(sectionOf(collection.sectionItems, 'legislation'), citation),
    citation,
    bills: sectionOf(collection.sectionItems, 'bills'),
    sentiment: briefSentiment(collection.rawByCorpus, production),
    spread,
    coverage,
    attribution: briefAttribution(coverage, policies),
  };
}

/**
 * Where the topic is live, independent of the scope the brief was asked for.
 *
 * A scoped brief answers "what is happening in my riding"; the spread answers "and
 * where is this actually happening", which is the evidence for choosing the scope
 * in the first place. It costs one extra query per geography-bearing corpus.
 */
async function computeSpread(
  request: BriefRequest,
  ctx: CorpusContext,
  corpora: Map<string, Corpus>,
  scope: Scope,
): Promise<Spread> {
  const geographyCorpora = [newsCorpus.id, gdeltCorpus.id];
  const items: CorpusItem[] = [];

  for (const corpusId of geographyCorpora) {
    const corpus = corpora.get(corpusId);
    if (!corpus) continue;
    // Deliberately unscoped: the same topic and window, without the geography filter.
    const raw = await corpus.retrieve(
      {
        topic: request.topic,
        keywords: request.keywords,
        since: request.since,
        until: request.until,
        limit: request.limit,
      },
      ctx,
    );
    for (const r of raw) {
      items.push({
        corpusId: r.corpusId,
        kind: r.kind,
        id: r.id,
        title: r.title,
        citationUrl: r.citationUrl,
        publishedAt: r.publishedAt,
        source: r.source,
        jurisdiction: r.jurisdiction,
        extra: r.extra,
        redistribution: 'metadata-only',
        attribution: '',
      });
    }
  }

  const ridingOfItem = (item: CorpusItem): string | undefined => {
    const value = item.extra?.['riding'];
    return typeof value === 'string' && value.length > 0 ? value : undefined;
  };

  const attributed = items.filter((i) => i.jurisdiction || ridingOfItem(i));
  const byJurisdiction = bucket(items.map((i) => i.jurisdiction), (c) => c);
  const byRiding = bucket(items.map((i) => ridingOfItem(i)), (c) => c);

  return {
    byJurisdiction,
    byRiding,
    coverage: { attributed: attributed.length, total: items.length },
    note: scope.type === 'topic'
      ? 'Distribution of the news matching this topic. Where a topic is concentrated in a few places, that is where a scoped brief would be framed.'
      : `Distribution of the same topic across Canada, independent of the "${scope.type}" scope this brief was asked for.`,
  };
}

/** The province or territory a scope names, if it names one. */
export function jurisdictionOf(scope: Scope): string | undefined {
  switch (scope.type) {
    case 'jurisdiction':
      return scope.code.toUpperCase();
    case 'municipality':
      return scope.province?.toUpperCase();
    case 'riding':
      // A riding code carries its province in the first two digits (35xxx = Ontario),
      // but the caller's own jurisdiction parameter is the authority when it has one.
      return undefined;
    default:
      return undefined;
  }
}

/** The riding a scope names, if it names one. */
export function ridingOf(scope: Scope): string | undefined {
  return scope.type === 'riding' ? scope.code : undefined;
}

function bucket(
  values: (string | undefined)[],
  label: (code: string) => string,
): SpreadBucket[] {  const counts = new Map<string, number>();
  for (const value of values) {
    if (!value) continue;
    counts.set(value, (counts.get(value) ?? 0) + 1);
  }
  const total = [...counts.values()].reduce((a, b) => a + b, 0);
  if (total === 0) return [];
  return [...counts.entries()]
    .map(([code, count]) => ({
      code,
      label: label(code),
      count,
      share: Math.round((count / total) * 1000) / 1000,
    }))
    .sort((a, b) => b.count - a.count || (a.code < b.code ? -1 : 1));
}

export function buildSentimentSeries(items: RawCorpusItem[]): SentimentPoint[] {
  const byDay = new Map<string, { sum: number; count: number }>();
  for (const item of items) {
    const score = item.sentiment?.score;
    if (score === undefined || !item.publishedAt) continue;
    const day = item.publishedAt.slice(0, 10);
    const bucket = byDay.get(day) ?? { sum: 0, count: 0 };
    bucket.sum += score;
    bucket.count += 1;
    byDay.set(day, bucket);
  }
  return [...byDay.entries()]
    .map(([date, b]) => ({
      date,
      score: Math.round((b.sum / b.count) * 1000) / 1000,
      count: b.count,
    }))
    .sort((a, b) => (a.date < b.date ? -1 : 1));
}
