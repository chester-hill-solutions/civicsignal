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
  /**
   * Restrict the brief to specific corpora, by corpus id.
   *
   * Kept for callers that already send it; `includeCorpora` is the same filter
   * under a name that says what it matches. `include` and `exclude` are not a
   * pair: `include` names corpora and `exclude` names sections, so each has an
   * explicit alias rather than a shared shape.
   */
  include?: string[];
  /** Alias of `include`. */
  includeCorpora?: string[];
  /** Sections to omit, by section key (`news`, `debate`, `legislation`, `bills`). */
  exclude?: string[];
  /** Alias of `exclude`. */
  excludeSections?: string[];
  /** Omit these corpora, by corpus id. */
  excludeCorpora?: string[];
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

/**
 * The one filter shape a brief request describes.
 *
 * `include` matches corpus ids and `exclude` matches section keys, which the
 * names do not say. The aliases are folded here so the assembly reads one set
 * per filter rather than deciding the semantics at the match site.
 */
export function briefFilters(request: Pick<BriefRequest, 'include' | 'includeCorpora' | 'exclude' | 'excludeSections' | 'excludeCorpora'>): {
  corpora: Set<string>;
  sections: Set<string>;
  excludedCorpora: Set<string>;
} {
  return {
    corpora: new Set([...(request.include ?? []), ...(request.includeCorpora ?? [])]),
    sections: new Set([...(request.exclude ?? []), ...(request.excludeSections ?? [])]),
    excludedCorpora: new Set(request.excludeCorpora ?? []),
  };
}

const SENTIMENT_NOTE =
  'Tone is GDELT\'s document-tone metric for the matching window, averaged by day. It is a measure of tone in coverage, not of public opinion.';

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

  // The scope is the caller's framing of the question; it narrows the corpora by
  // whichever geography it names. An explicit `jurisdiction`/`riding` on the request
  // still wins, because a caller who set it meant it.
  const scopedJurisdiction = request.jurisdiction ?? jurisdictionOf(scope);
  const scopedRiding = request.riding ?? ridingOf(scope);

  // The language, the same way: the caller's framing of the question decides,
  // and an explicit `language` on the request still wins, because a caller who
  // set it meant it.
  //
  // It matters more than the geography, because the corpus holds both official
  // languages and the two versions of a provision are different rows. A French
  // question asked against the English rows is not a translation gap — it is
  // the wrong rows, and the answer is wrong in a way that is hard to see.
  const scopedLanguage = languageFor(
    request.language,
    request.citation?.act,
    request.topic,
    request.keywords?.join(' '),
  );

  const query: CorpusQuery = {
    topic: request.topic,
    keywords: request.keywords,
    jurisdiction: scopedJurisdiction,
    riding: scopedRiding,
    language: scopedLanguage,
    since: request.since,
    until: request.until,
    limit: request.limit,
  };

  // One filter, after the aliases are folded: `include`/`exclude` are the
  // legacy names for the same two sets, so there is exactly one matching path.
  const filters = briefFilters(request);
  const wanted = filters.corpora;
  const excluded = filters.sections;
  const omitted = filters.excludedCorpora;
  const policies = policyMap();
  const byId = new Map(corpora.map((c) => [c.id, c]));

  const sectionItems: Record<string, CorpusItem[]> = {};
  const rawByCorpus = new Map<string, RawCorpusItem[]>();
  const coverageByCorpus = new Map<string, BriefResponse['coverage'][number]>();

  for (const section of BRIEF_SECTIONS) {
    const items: CorpusItem[] = [];
    for (const corpusId of section.corpusIds) {
      const policy = policies.get(corpusId);
      const coverage: BriefResponse['coverage'][number] = {
        corpusId, title: policy?.title ?? corpusId, count: 0,
        redistribution: policy?.redistribution ?? 'metadata-only', licence: policy?.licence ?? 'unknown',
        status: 'unavailable', reason: 'No retrieval adapter is enabled for this corpus.',
      };
      coverageByCorpus.set(corpusId, coverage);
      if (excluded.has(section.key) || omitted.has(corpusId) || (wanted.size > 0 && !wanted.has(corpusId))) {
        coverage.status = 'excluded';
        coverage.reason = 'Excluded by this request.';
        continue;
      }
      const corpus = byId.get(corpusId);
      if (production && !availability?.[corpusId]?.available) {
        coverage.reason = availability?.[corpusId]?.reason ?? coverage.reason;
        continue;
      }
      if (!corpus || !policy) continue;
      const corpusQuery = corpusId === statutesCorpusId && request.citation
        ? { ...query, act: request.citation.act, section: request.citation.section }
        : query;
      if (!corpus.supports(corpusQuery)) {
        coverage.reason = 'This query is not supported by the corpus; supply a topic, keywords or exact citation.';
        continue;
      }
      if (production && corpusId === statutesCorpusId && !request.citation && (!ctx.vector || !ctx.embedQuery)) {
        coverage.reason = 'Semantic retrieval is not configured; exact citation lookup remains available.';
        continue;
      }
      const raw = await corpus.retrieve(corpusQuery, ctx);
      rawByCorpus.set(corpusId, raw);
      coverage.count = raw.length;
      coverage.status = raw.length ? 'supported' : 'no-results';
      coverage.reason = raw.length ? 'Retrieved from the published corpus.' : 'The configured corpus returned no accepted matches.';
      for (const item of raw) {
        items.push(emitCorpusItem(policy, item));
      }
    }
    sectionItems[section.key] = items;
  }

  // A citation, when the question named one, is placed first in the legislation
  // section — it is the provision the caller asked for, and a search ranking is the
  // wrong way to decide it.
  const citation = placeCitedProvision(request, { policies, corpora: byId, rawByCorpus, sectionItems });

  const sentimentRaw = rawByCorpus.get(gdeltCorpus.id) ?? [];
  const series = buildSentimentSeries(sentimentRaw);
  const scores = series.map((p) => p.score);
  const mean = scores.length
    ? Math.round((scores.reduce((a, b) => a + b, 0) / scores.length) * 1000) / 1000
    : null;

  const coverage = [...coverageByCorpus.values()];

  const attribution = [...new Set(coverage.filter((c) => c.count > 0).map((c) => {
    const policy = policies.get(c.corpusId);
    return policy?.attribution ?? c.corpusId;
  }))];

  const spread = production
    ? { byJurisdiction: [], byRiding: [], coverage: { attributed: 0, total: 0 }, note: 'Geographic distribution requires an ingested news corpus.' }
    : await computeSpread(request, ctx, byId, scope);

  return {
    topic: request.topic ?? '',
    generatedAt: ctx.now().toISOString(),
    scope,
    jurisdiction: request.jurisdiction ?? null,
    riding: request.riding ?? null,
    window: { since: request.since ?? null, until: request.until ?? null },
    news: sectionItems['news'] ?? [],
    debate: sectionItems['debate'] ?? [],
    legislation: sectionItems['legislation'] ?? [],
    citation,
    bills: sectionItems['bills'] ?? [],
    sentiment: { series, mean, volume: sentimentRaw.length, note: production ? 'Measuring coverage tone requires an ingested news corpus.' : SENTIMENT_NOTE },
    spread,
    coverage,
    attribution,
  };
}

/** A citation resolved against the rows the corpus returned for its section. */
export interface CitedProvision {
  /** Every row matching the requested section, the resolved row first. */
  items: CorpusItem[];
  /** The row the citation resolves to, or null when nothing matches. */
  selected: CorpusItem | null;
}

/**
 * Resolve the provision a citation names, preferring the in-force copy.
 *
 * A citation is a key, not a similarity, so the section label is matched after
 * normalization rather than by search rank. An amending instrument can hold
 * several provisions with the same label, so the live one wins over a repealed
 * one when both are present.
 *
 * This is the one place the selection and the policy mapping happen: the brief's
 * citation block and the MCP cite_provision tool both resolve through it.
 */
export function resolveCitedProvision(
  raw: readonly RawCorpusItem[],
  policy: CorpusPolicy,
  section: string,
): CitedProvision {
  const requestedSection = normalizeProvisionSection(section);
  const candidates = raw.filter((r) =>
    normalizeProvisionSection(String(r.extra?.['section'] ?? '')) === requestedSection);
  const match = candidates.find((r) => r.extra?.['inForce'] === true) ?? candidates[0];
  const ordered = match ? [match, ...candidates.filter((r) => r !== match)] : candidates;
  const items = ordered.map((r) => emitCorpusItem(policy, r));
  return { items, selected: items[0] ?? null };
}

/**
 * Resolve the provision a citation names, preferring the in-force copy, and put it
 * first in the legislation section.
 *
 * A citation is the one item the caller explicitly asked for, so it is resolved
 * here instead of being left to the corpus search order.
 */
function placeCitedProvision(
  request: BriefRequest,
  data: {
    policies: Map<string, CorpusPolicy>;
    corpora: Map<string, Corpus>;
    rawByCorpus: Map<string, RawCorpusItem[]>;
    sectionItems: Record<string, CorpusItem[]>;
  },
): BriefResponse['citation'] {
  if (!request.citation) return null;
  const statutePolicy = data.policies.get(statutesCorpusId);
  const statuteCorpus = data.corpora.get(statutesCorpusId);
  const raw = data.rawByCorpus.get(statutesCorpusId);
  const item = statuteCorpus && statutePolicy && raw
    ? resolveCitedProvision(raw, statutePolicy, request.citation.section).selected
    : null;
  if (item) {
    const cited = item;
    data.sectionItems['legislation'] = [
      cited,
      ...(data.sectionItems['legislation'] ?? []).filter((i) => i.id !== cited.id),
    ];
  }
  return {
    act: request.citation.act,
    section: request.citation.section,
    resolved: item !== null,
    item,
    status: item?.extra?.['status'] as string | undefined,
    inForce: item?.extra?.['inForce'] as boolean | undefined,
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
