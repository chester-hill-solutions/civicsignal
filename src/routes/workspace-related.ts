import { z } from 'zod';
import { RequestInputError } from '../http';
import type { Env } from '../types';
import { feedCoverageStates, feedSourceKeys } from '../web/policy-file-feed';
import { policyFor } from '../corpora/policies';

export const WORKSPACE_RELATED_PATH = '/api/workspace/related';
const RELATED_MODEL = '@cf/google/embeddinggemma-2';
const RELATED_INDEX = 'civicsignal-preview-related-gemma';
const QUERY_TEMPLATE = (query: string) => `task: search result | query: ${query}`;
const FLOOR = 0.2;

const QuerySchema = z.object({
  question: z.string().trim().max(2000).default(''),
  termEn: z.string().trim().max(300).default(''),
  termFr: z.string().trim().max(300).default(''),
  language: z.enum(['en', 'fr']).default('en'),
  limit: z.coerce.number().int().min(1).max(20).default(10),
});
type Query = z.infer<typeof QuerySchema>;

const relatedResultSchema = z.object({
  recordKey: z.string().min(1).max(300),
  source: z.enum(feedSourceKeys),
  kind: z.string().min(1).max(80),
  title: z.string().min(1).max(500),
  language: z.enum(['en', 'fr']).optional(),
  date: z.string().optional(),
  citationUrl: z.string().optional(),
  excerpt: z.string().min(1).max(400),
  chunkIndex: z.number().int().nonnegative().optional(),
  score: z.number().nullable(),
  method: z.enum(['semantic', 'lexical']),
  label: z.string().min(1).max(80),
  matchedQuery: z.string().optional(),
  contentState: z.literal('excerpt'),
});

export const workspaceRelatedResponseSchema = z.object({
  mode: z.literal('semantic-related'),
  trusted: z.literal(false),
  index: z.object({ name: z.string(), model: z.string(), dimensions: z.literal(768) }),
  checkedAt: z.iso.datetime(),
  queries: z.array(z.string().min(1)).max(6),
  coverage: z.array(z.object({ source: z.enum(feedSourceKeys), state: z.enum(feedCoverageStates), note: z.string().optional() })),
  results: z.array(relatedResultSchema).max(20),
  lexical: z.object({ terms: z.array(z.string()).max(8), count: z.number().int().nonnegative() }).optional(),
  note: z.string().optional(),
});
export type WorkspaceRelatedResponse = z.infer<typeof workspaceRelatedResponseSchema>;

/**
 * The synonym seeds are deliberately small and explicit. They widen recall for
 * the policy-file vocabulary the preview was built around; they are not a
 * general thesaurus, and a match always says which query produced it.
 */
const synonyms: { match: RegExp; en: string; fr: string }[] = [
  { match: /cosmetic|cosmétique/i, en: 'personal care products ingredient labelling safety testing', fr: 'produits de soins personnels étiquetage des ingrédients innocuité' },
  { match: /privacy|private|personnel|personnelle/i, en: 'privacy data protection personal information', fr: 'protection des données renseignements personnels vie privée' },
  { match: /housing|logement|loyer|rent/i, en: 'housing affordability rent cost of living', fr: 'abordabilité du logement loyers coût de la vie' },
  { match: /artificial intelligence|intelligence artificielle|\bai\b/i, en: 'automated decision making algorithms artificial intelligence', fr: 'décision automatisée algorithmes intelligence artificielle' },
  { match: /fisher|pêche|quota/i, en: 'fishing quotas fish stocks conservation', fr: 'quotas de pêche stocks de poissons conservation' },
  { match: /veteran|combattant/i, en: 'veterans benefits supports families', fr: 'anciens combattants prestations soutiens familles' },
  { match: /pharmacare|médicament|prescription/i, en: 'pharmacare prescription drug coverage', fr: 'assurance-médicaments couverture des médicaments' },
  { match: /carbon|carbone|emission|émission/i, en: 'carbon pricing greenhouse gas emissions', fr: 'tarification du carbone gaz à effet de serre' },
];

function queriesFor(input: Query) {
  const term = input.language === 'fr' ? input.termFr : input.termEn;
  const candidates = [input.question, term, [input.question, term].filter(Boolean).join(' ')]
    .map(value => value.trim()).filter(Boolean);
  const source = [input.question, input.termEn, input.termFr].join(' ');
  for (const synonym of synonyms) {
    if (synonym.match.test(source)) candidates.push(input.language === 'fr' ? synonym.fr : synonym.en);
  }
  return [...new Set(candidates)].slice(0, 4);
}

const lexicalStopwords = new Set(['about', 'after', 'before', 'between', 'changed', 'could', 'does', 'from', 'have', 'into', 'should', 'that', 'their', 'there', 'these', 'they', 'this', 'what', 'when', 'where', 'which', 'while', 'with', 'would', 'cite', 'closes', 'close']);

function normalizedWords(value: string) {
  return value.normalize('NFKD').replace(/[\u0300-\u036f]/gu, '').toLowerCase()
    .split(/[^a-z0-9]+/u).filter(word => word.length >= 4 && !lexicalStopwords.has(word));
}

export function lexicalTerms(input: Query) {
  const term = input.language === 'fr' ? input.termFr : input.termEn;
  const termWords = normalizedWords(term);
  const questionWords = normalizedWords(input.question).filter(word => !termWords.includes(word));
  return { termWords, questionWords, all: [...new Set([...termWords, ...questionWords])].slice(0, 8) };
}

function prefixClause(words: string[]) {
  return words.map(word => word + '*').join(' OR ');
}

function lexicalMatch(terms: { termWords: string[]; questionWords: string[] }) {
  const term = prefixClause(terms.termWords);
  const question = prefixClause(terms.questionWords);
  if (term && question) return '(' + term + ') AND (' + question + ')';
  return term || question;
}

function firstDate(value: string | null) {
  return value?.match(/20\d{2}-\d{2}-\d{2}/u)?.[0];
}

type CommitteeLexicalRow = { id: string; language: 'en' | 'fr'; kind: string; title: string; url: string | null;
  metadata_json: string | null; hits: number };

async function committeeLexical(db: D1Database | undefined, terms: ReturnType<typeof lexicalTerms>,
  language: 'en' | 'fr') {
  const match = lexicalMatch(terms);
  if (!db || !match) return [] as Array<Record<string, unknown>>;
  try {
    const { results } = await db.prepare(`SELECT r.id, r.language, r.kind, r.title, r.url,
        r.metadata_json, count(*) AS hits
      FROM cc_fts f JOIN cc_records r ON r.session = f.session AND r.id = f.document_id AND r.language = f.language
      WHERE cc_fts MATCH ? AND r.session = '45-1' AND f.language = ?
      GROUP BY r.id, r.language ORDER BY hits DESC, r.title LIMIT 8`)
      .bind(match, language).all<CommitteeLexicalRow>();
    const rows: Array<Record<string, unknown>> = [];
    for (const row of results) {
      const passage = await db.prepare(`SELECT snippet(cc_fts, 4, '', '', '…', 32) AS excerpt
        FROM cc_fts WHERE cc_fts MATCH ? AND session = '45-1' AND language = ? AND document_id = ?
        ORDER BY bm25(cc_fts) LIMIT 1`)
        .bind(match, language, row.id).first<{ excerpt: string | null }>();
      rows.push({
        recordKey: 'committee:' + row.id + ':' + row.language,
        source: ['report', 'government-response', 'order-of-reference', 'call'].includes(row.kind)
          ? 'committee-report' : 'committee',
        kind: row.kind, title: row.title, language: row.language,
        date: firstDate(row.metadata_json), citationUrl: row.url ?? undefined,
        excerpt: (passage?.excerpt ?? '').slice(0, 400),
        score: null, method: 'lexical', label: 'Term match + semantic',
        matchedQuery: terms.termWords.join(' ') || terms.questionWords.join(' '),
        contentState: 'excerpt',
      });
    }
    return rows.filter(row => Boolean(row['excerpt']));
  } catch {
    return [] as Array<Record<string, unknown>>;
  }
}

async function hansardLexical(db: D1Database | undefined, terms: ReturnType<typeof lexicalTerms>,
  language: 'en' | 'fr') {
  if (!db || !terms.all.length) return [] as Array<Record<string, unknown>>;
  try {
    const clauses = terms.all.map(() => 's.search_text_full LIKE ?').join(' OR ');
    const { results } = await db.prepare(`SELECT h.id, h.speaker, h.sitting_date, h.excerpt, h.source_url
      FROM hansard_search s JOIN hansard_speeches h ON h.id = s.id
      WHERE h.id LIKE ? AND (${clauses}) ORDER BY h.sitting_date DESC, h.id DESC LIMIT 8`)
      .bind('%:' + language + ':%', ...terms.all.map(term => '%' + term + '%'))
      .all<{ id: string; speaker: string; sitting_date: string; excerpt: string; source_url: string }>();
    return results.map(row => ({
      recordKey: 'hansard:' + row.id, source: 'hansard', kind: 'speech', title: row.speaker,
      language, date: row.sitting_date, citationUrl: row.source_url, excerpt: row.excerpt.slice(0, 400),
      score: null, method: 'lexical', label: 'Term match + semantic',
      matchedQuery: terms.termWords.join(' ') || terms.questionWords.join(' '),
      contentState: 'excerpt',
    })).filter(row => Boolean(row.excerpt));
  } catch {
    return [] as Array<Record<string, unknown>>;
  }
}

function parseQuery(url: URL) {
  const input: Record<string, unknown> = {};
  for (const key of url.searchParams.keys()) {
    if (!Object.hasOwn(QuerySchema.shape, key)) throw new RequestInputError('Unsupported semantic-related parameter.');
    const values = url.searchParams.getAll(key);
    if (values.length !== 1) throw new RequestInputError('Supply each semantic-related parameter once.');
    input[key] = key === 'limit' && /^\d+$/u.test(values[0] ?? '') ? Number(values[0]) : values[0];
  }
  const parsed = QuerySchema.safeParse(input);
  if (!parsed.success) throw new RequestInputError('The semantic-related query is invalid.');
  return parsed.data;
}

async function embedQuery(env: Env, query: string): Promise<number[]> {
  if (!env.AI) throw new RequestInputError('Semantic search is not configured.');
  const result = await env.AI.run(RELATED_MODEL, { input: [QUERY_TEMPLATE(query)] }) as
    { data?: { embedding?: number[] }[] };
  const vector = result.data?.[0]?.embedding;
  if (!vector || vector.length !== 768) throw new RequestInputError('The semantic model returned no vector.');
  return vector;
}

function sourceOf(value: unknown): typeof feedSourceKeys[number] {
  return typeof value === 'string' && (feedSourceKeys as readonly string[]).includes(value)
    ? value as typeof feedSourceKeys[number] : 'committee';
}

// The existing excerpt bound for this route: relatedResultSchema caps excerpt
// at 400 and both lexical paths slice excerpts to 400.
const EXISTING_EXCERPT_BOUND = 400;

function metadataJsonObject(value: string | null) {
  try {
    const parsed: unknown = JSON.parse(value ?? '');
    return parsed && typeof parsed === 'object' ? parsed as Record<string, unknown> : {};
  } catch {
    return {};
  }
}

/**
 * Serve-time licence/existence recheck for semantic candidates (G-15).
 * Vectorize metadata is a possibly stale copy, so a candidate is served only
 * when the authoritative D1 row the lexical paths in this file read still
 * exists, and its current policy record caps the excerpt:
 * - committee: COMMITTEE_DB cc_records (session 45-1). delivery === 'excerpt'
 *   caps at 400; any other delivery caps at 0. This mirrors
 *   src/routes/committee-corpus.ts, where searchItem/passageFromRow return
 *   `delivery === 'excerpt' ? text.slice(0, 400) : null`.
 * - hansard: HANSARD_DB ?? CIVIC_DB hansard_speeches. The cap is the row's
 *   corpus policy excerptMaxChars via policyFor (src/corpora/policies.ts;
 *   hansard-federal/senate/provincial are cite-only at 400), never above this
 *   route's existing 400 bound. An unknown corpus has no declared cap.
 * Returns undefined for a missing row, an unrecognised record key, a missing
 * binding, or a failed check: the candidate is excluded, never served. A cap
 * of 0 (metadata-only) yields an empty excerpt, which the existing filter
 * excludes below, preserving the excerpt-only response schema.
 */
async function committeeExcerptCap(db: D1Database, recordKey: string) {
  const match = /^committee:(.+):(en|fr)$/u.exec(recordKey);
  if (!match) return undefined;
  const row = await db.prepare(`SELECT metadata_json FROM cc_records
    WHERE session = '45-1' AND id = ? AND language = ? LIMIT 1`)
    .bind(match[1], match[2]).first<{ metadata_json: string | null }>();
  if (!row) return undefined;
  return metadataJsonObject(row.metadata_json)['delivery'] === 'excerpt' ? EXISTING_EXCERPT_BOUND : 0;
}

async function hansardExcerptCap(db: D1Database, recordKey: string) {
  const candidates = [...new Set([recordKey.slice('hansard:'.length), recordKey].filter(Boolean))];
  for (const id of candidates) {
    const row = await db.prepare('SELECT corpus_id FROM hansard_speeches WHERE id = ? LIMIT 1')
      .bind(id).first<{ corpus_id: string | null }>();
    if (!row) continue;
    const policy = policyFor(String(row.corpus_id ?? ''));
    return policy ? Math.min(policy.excerptMaxChars, EXISTING_EXCERPT_BOUND) : undefined;
  }
  return undefined;
}

async function semanticExcerptCap(env: Env, recordKey: string) {
  try {
    if (recordKey.startsWith('committee:')) {
      return env.COMMITTEE_DB ? await committeeExcerptCap(env.COMMITTEE_DB, recordKey) : undefined;
    }
    if (recordKey.startsWith('hansard:')) {
      const db = env.HANSARD_DB ?? env.CIVIC_DB;
      return db ? await hansardExcerptCap(db, recordKey) : undefined;
    }
    return undefined;
  } catch {
    return undefined;
  }
}

type SemanticResult = {
  recordKey: string; source: typeof feedSourceKeys[number]; kind: string; title: string;
  language: 'en' | 'fr' | undefined; date: string | undefined; citationUrl: string | undefined;
  excerpt: string; chunkIndex: number | undefined; score: number; method: 'semantic';
  label: string; matchedQuery: string; contentState: 'excerpt';
};

export function prepareWorkspaceRelated(url: URL) {
  if (url.pathname !== WORKSPACE_RELATED_PATH) return undefined;
  const query = parseQuery(url);
  return (env: Env) => async () => {
    const checkedAt = new Date().toISOString();
    const queries = queriesFor(query);
    const coverage = [
      { source: 'committee' as const, state: 'partial' as const, note: 'Committee preview: full 45-1 chunk index; excerpt-only results.' },
      { source: 'committee-report' as const, state: 'partial' as const, note: 'Committee reports and government responses are in the same chunk index.' },
      { source: 'hansard' as const, state: 'partial' as const, note: 'Full retained 45-1 Hansard index; excerpt-only results. Statutes are not mixed into this query space.' },
    ];
    if (!env.VECTORIZE_RELATED) {
      return { mode: 'semantic-related', trusted: false, checkedAt, queries,
        coverage: coverage.map(item => ({...item, state: 'unavailable' as const})), results: [],
        index: { name: RELATED_INDEX, model: RELATED_MODEL, dimensions: 768 },
        note: 'The semantic-related preview index is not bound in this environment.' };
    }
    const best = new Map<string, { match: { id: string; score: number; metadata?: Record<string, string | number> }; query: string }>();
    for (const text of queries) {
      const vector = await embedQuery(env, text);
      const result = await env.VECTORIZE_RELATED.query(vector, { topK: 20, returnMetadata: 'all' });
      for (const match of result.matches) {
        if (match.score < FLOOR) continue;
        const recordKey = String(match.metadata?.['recordKey'] ?? '');
        if (!recordKey) continue;
        const existing = best.get(recordKey);
        if (!existing || match.score > existing.match.score) best.set(recordKey, { match, query: text });
      }
    }
    const terms = lexicalTerms(query);
    const [committeeLexicalRows, hansardLexicalRows] = await Promise.all([
      committeeLexical(env.COMMITTEE_DB, terms, query.language),
      hansardLexical(env.HANSARD_DB ?? env.CIVIC_DB, terms, query.language),
    ]);
    const lexical = [...committeeLexicalRows, ...hansardLexicalRows].slice(0, 3);
    const semanticCandidates = [...best.values()]
      .sort((left, right) => right.match.score - left.match.score);
    const semanticChecked = await Promise.all(semanticCandidates.map(async ({ match, query: matchedQuery }) => {
      const meta = match.metadata ?? {};
      const recordKey = String(meta['recordKey'] ?? '');
      if (!recordKey) return null;
      const cap = await semanticExcerptCap(env, recordKey);
      if (cap === undefined) return null;
      const result: SemanticResult = {
        recordKey,
        source: sourceOf(meta['source']),
        kind: String(meta['kind'] ?? 'record'),
        title: String(meta['title'] ?? 'Related record').slice(0, 500),
        language: meta['language'] === 'fr' ? 'fr' as const : meta['language'] === 'en' ? 'en' as const : undefined,
        date: typeof meta['date'] === 'string' ? meta['date'] : undefined,
        citationUrl: typeof meta['citationUrl'] === 'string' ? meta['citationUrl'] : undefined,
        excerpt: String(meta['excerpt'] ?? '').slice(0, cap),
        chunkIndex: typeof meta['chunkIndex'] === 'number' ? meta['chunkIndex'] : undefined,
        score: Number(match.score.toFixed(4)),
        method: 'semantic' as const,
        label: 'Semantic match',
        matchedQuery,
        contentState: 'excerpt' as const,
      };
      return result;
    }));
    const semantic = semanticChecked.filter((result): result is SemanticResult => Boolean(result?.recordKey && result.excerpt));
    const lexicalKeys = new Set(lexical.map(row => String(row['recordKey'])));
    const results = [...lexical, ...semantic.filter(row => !lexicalKeys.has(row.recordKey))].slice(0, query.limit);
    return { mode: 'semantic-related', trusted: false, checkedAt, queries, coverage,
      index: { name: RELATED_INDEX, model: RELATED_MODEL, dimensions: 768 },
      lexical: { terms: terms.all, count: lexical.length },
      results, note: 'Semantic matches are untrusted candidates over a preview index. Term match + semantic rows come from the existing committee/Hansard full-text indexes; they are not structural or saved links.' };
  };
}
