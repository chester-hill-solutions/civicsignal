import type {
  Corpus,
  CorpusContext as BaseCorpusContext,
  CorpusQuery as BaseCorpusQuery,
} from "@chester-hill-solutions/corpus";
import { normalizeForSearch } from '../text';
import type { RetrievalObservation } from './retrieval-observation';
import type { ProvisionTextReader } from './text-store';
import type { HybridSearch } from './hybrid';

export type { Corpus };

/**
 * The shared context, plus what this product's search needs.
 *
 * `jev` holds the key for the inference gateway. A deployment without a key
 * uses the cosine order and the floor, and nothing else changes.
 */
export interface CorpusContext extends BaseCorpusContext {
  /** Optional, verified text hydration during the D1-to-R2 storage cutover. */
  provisionTexts?: ProvisionTextReader;
  /** Request-scoped, metadata-only observation of the actual retrieval path. */
  onRetrieval?: (observation: RetrievalObservation) => void;
  /** Explicit authenticated evaluation requests may measure the uncached path. */
  retrievalCacheMode?: 'default' | 'bypass';
  jev?: { key: string };
  /** Opt-in authority and evidence search for the Cloudflare serving candidate. */
  hybrid?: HybridSearch;
  /** Verified corpus state; callers may share one metadata read across surfaces. */
  corpusAvailability?: CorpusAvailabilityMap | Promise<CorpusAvailabilityMap>;
  /**
   * The cache, when the deployment has one.
   *
   * Two methods, and nothing about KV in the signature, so a test supplies a
   * Map and the retrieval code stays free of Cloudflare.
   */
  cache?: {
    get(key: string): Promise<unknown | null>;
    put(key: string, value: unknown, ttlSeconds: number): Promise<void>;
  };
  /**
   * The revision of the corpus that the search reads.
   *
   * The cache key holds it, so a new revision clears the cache by itself. The
   * value comes from the corpus state, which the cycle writes. When the value is
   * absent, unknown or fails to load, retrieval bypasses the cache.
   *
   * **It may be a promise, and the search awaits it.** A Worker drops a pending
   * promise when the response returns, so a revision that is read in the
   * background never arrives. The search is asynchronous already, so the read
   * belongs to the request.
   */
  corpusRevision?: string | Promise<string>;
}

export interface CorpusAvailability {
  available: boolean;
  reason: string;
  rowCount?: number;
  revision?: string;
  parserVersion?: string;
  asOf?: string;
  lastRunAt?: string;
}

export type CorpusAvailabilityMap = Record<string, CorpusAvailability>;

/** One cached retrieval. */
export interface CachedRetrieval {
  decision: 'answer' | 'web' | 'refuse';
  anyRelevant: number;
  /** The provision ids, in the order that the rerank put them. */
  order: string[];
  /** Safe originating score/policy provenance; cache hits disclose its age. */
  observation?: RetrievalObservation;
}

/**
 * How the question is framed geographically.
 *
 * Geography is not a mode the product switches on or off — it is a lens the caller
 * chooses, and it depends on the issue and on how they want to frame it. A
 * topic-only brief still reports where the topic is live, so the caller can see the
 * distribution before deciding how to narrow it.
 */
export type Scope =
  | { type: "topic" }
  | { type: "riding"; code: string; name?: string }
  | { type: "municipality"; name: string; province?: string }
  | { type: "jurisdiction"; code: string; name?: string }
  | { type: "region"; name: string };

/** The shared query shape, plus this product's framing. */
export interface CorpusQuery extends BaseCorpusQuery {
  scope?: Scope;
}

export const DEFAULT_LIMIT = 25;

/**
 * The corpus-wide ceiling, and the cap the internal retrieval honours.
 *
 * A surface may advertise less. Every cap lives here so a surface parses with
 * a named constant rather than a bare literal, and the three values stay
 * comparable in one place.
 */
export const MAX_LIMIT = 100;

/** The HTTP retrieval surfaces (statutes and brief) cap a request at 50. */
export const HTTP_RETRIEVAL_LIMIT_MAX = 50;

/** The MCP retrieval tools cap a request at the corpus-wide 100. */
export const MCP_LIMIT_MAX = MAX_LIMIT;

export function resolveLimit(limit: number | undefined): number {
  if (limit === undefined) return DEFAULT_LIMIT;
  if (!Number.isFinite(limit)) return DEFAULT_LIMIT;
  return Math.min(MAX_LIMIT, Math.max(1, Math.floor(limit)));
}

/** Fold the topic and keywords the same way as the corpus's `search_text`. */
export function normalizedSearchTerms(query: CorpusQuery): string[] {
  return [query.topic, ...(query.keywords ?? [])].filter(
    (t): t is string => typeof t === "string" && t.trim().length > 0,
  ).map((term) => normalizeForSearch(term.trim()));
}

/** Escape literal wildcard characters before constructing the `LIKE` patterns. */
export function likePatterns(query: CorpusQuery): string[] {
  return normalizedSearchTerms(query).map((term) => `%${escapeLike(term)}%`);
}

export function escapeLike(value: string): string {
  return value.replace(/[\\%_]/g, (c) => `\\${c}`);
}
