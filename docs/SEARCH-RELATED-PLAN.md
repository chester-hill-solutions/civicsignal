# Search related — preview vector plan

Status: implemented in preview; full index building on 2026-12-05. The trusted
feed remains deterministic and ranked by the relevance model. This is a
separate, labelled action.

## Scope

Bounded preview corpus only:

- Committee stage corpus: 34,096 records (17,048 EN / 17,048 FR)
- Hansard preview: 10,818 records (5,409 EN / 5,409 FR)
- Total: 44,914 records

The index must exclude duplicate language editions from the same record family
when the UI would show both. The first build can index both editions and dedupe
at result time by record key family.

## Index

- Name: `civicsignal-preview-related-gemma`
- Dimensions: 768
- Metric: cosine
- Metadata: `corpus`, `source`, `language`, `date`, `recordKey`, `committeeCode`
- Storage: about 138 MB of raw float32 vectors before index overhead and metadata
- Cost: no new service; incremental Vectorize stored/queried dimensions only
  using the existing encoder and Vectorize binding

## Encoder

Reuse `ENCODER_CONTRACT`:

- Model: `embeddinggemma-2-270m`
- Artefact: `litert-community/embeddinggemma-2-text-270m-litert-lm`
- Dimensions: 768, L2-normalised
- Query template: `task: search result | query: {query}`
- Document template: `title: {title} | text: {content}`

No separate embedding service, provider or key.

## Result contract

`POST /api/workspace/related` (planned, one API surface):

Request:

```json
{
  "query": "string",
  "language": "en | fr",
  "source": "all | committee | committee-report | hansard",
  "limit": 8
}
```

Response:

```json
{
  "mode": "semantic-related",
  "trusted": false,
  "index": { "name": "civicsignal-preview-related-gemma", "model": "embeddinggemma-2-270m", "dimensions": 768 },
  "items": [{
    "recordKey": "string",
    "source": "committee | committee-report | hansard",
    "title": "string",
    "meta": {},
    "score": 0.82,
    "excerpt": "string",
    "reader": { "path": "string", "contentState": "excerpt | metadata-only" }
  }],
  "coverage": [],
  "checkedAt": "ISO-8601"
}
```

The response is always labelled `mode: semantic-related` and `trusted: false`.
It is never merged into the file feed, its relevance groups or its flags. The
UI must show it as a separate action after the deterministic groups render.

## UI later

- Separate button or disclosure: “Search related”.
- Results labelled semantic and not counted in the file feed.
- No interleaving with Likely related, Passing, Dismissed or All matches.
- Reader remains excerpt-only and respects the source display policy.

## Acceptance before wiring

- Relevance repair landed and accepted on the cosmetics week.
- Index built from the bounded preview only.
- Result contract tested for empty, partial and unavailable index states.
- No feed row is promoted from semantic results.

## Decision — 2026-12-05

The embedding path is **Workers AI EmbeddingGemma 2**
(`@cf/google/embeddinggemma-2`), not the serialized container and not BGE-M3.

- Dimensions: **768**
- Context window: **8,192 tokens**
- Pricing: **$0.0017 per million input tokens** (154 neurons/M)
- Zero data retention: yes
- Document template: `title: {title} | text: {content}`
- Query template: `task: search result | query: {query}`

The template is not optional. On the 48-record bilingual sample, the bare
document input ranked the cosmetics records 3rd and 4th; the template input
ranked every gold record 1st on all six queries. Mixing templates, or mixing
the container space with the Workers AI space, is forbidden.

### Compatibility with the container

Same 48 records, compared to the container's document vectors:

- bare Workers AI input: mean cosine **0.853**, minimum **0.590**
- template Workers AI input: mean cosine **0.978**, minimum **0.925**, 89.6%
  at or above 0.95
- template query against container documents: **6/6** gold records in the top
  5, mean top-10 overlap **0.97**
- container query against template documents: **6/6**, mean top-10 overlap
  **0.93**

Verdict: the spaces are retrieval-compatible but not bit-identical. The
template form is close enough to keep the 768-dimension contract, but the
preview index must be self-consistent: Workers AI template document vectors,
queried with Workers AI template query vectors. Do not put container vectors
and Workers AI query vectors in the same index.

### Sample retrieval (48 records, 6 queries, directional only)

| Model | Gold in top 5 | Notes |
|---|---|---|
| container EmbeddingGemma 2 | 6/6 | every gold at rank 1 |
| Workers AI EmbeddingGemma 2, template | 6/6 | every gold at rank 1 |
| Workers AI EmbeddingGemma 2, bare | 6/6 | cosmetics EN rank 3, FR rank 4 |
| BGE-M3 | 6/6 | every gold at rank 1 |
| Qwen3 Embedding 0.6B | 6/6 | AI-EN gold rank 2 |

The sample is directional, not a release benchmark: 48 records and six
queries, with gold labels chosen from the 45-1 committee and Hansard stores.

### Full corpus scope

- Committee: **219,401 chunks** from 34,578 records
- Hansard: **144,386 speeches** from the full retained 45-1 archive
  (114,176 House + 30,210 Senate)
- Total: **363,787 vectors**, 733,467,243 characters of prepared text
- Chunking: 3,500-character target, 350-character overlap, short records one
  vector; record identity is kept in `recordKey` and `chunkIndex`
- Metadata: `recordKey`, `chunkIndex`, `source`, `kind`, `language`, `date`,
  `title`, `citationUrl`, `excerpt`
- Raw float32 storage: **1.04 GiB** (363,787 × 768 × 4 bytes) before index and
  metadata overhead
- Input tokens: **172,906,452** actual; cost **$0.2939** at $0.0017/M
- Measured throughput: 100 chunks / 3.07 s / 69,552 tokens; full run projected
  at roughly **1 hour** at four concurrent Workers AI requests, with Vectorize
  upserts in the same loop
- Metadata indexes: `recordKey`, `source`, `language`, `date`

The statutes index remains separate. `civicsignal-statutes-gemma` is the
container 768 space; it is not queried by this action until it is re-embedded
with the same Workers AI template.

### Wired action

- `GET /api/workspace/related` returns `mode: semantic-related`,
  `trusted: false`, coverage and excerpt-only results.
- The Home file page has a separate **Search related** button below the
  deterministic feed groups. Results are not counted in Likely related,
  Passing, Dismissed or All matches.
- Each result can open the same reader, be flagged with the existing
  file-scoped flags, and be saved as a shared note with its official source.
- Query expansion uses the policy question, the watch term, the combined
  query and a small explicit bilingual synonym seed. The similarity floor is
  0.2; results keep the best chunk per record.

### Index status

- `civicsignal-preview-related-gemma`: 768 dimensions, cosine, created
  2026-12-05; **363,787 vectors**, full run complete; metadata indexes on
  `recordKey`, `source`, `language`, `date`.
- `civicsignal-statutes-gemma`: existing 768-dimension container index,
  254,479 vectors, left untouched and not queried by this action.

## Cosmetics precision — smallest next improvement

Status: the hybrid lexical arm is implemented in `feature/semantic-hybrid-lexical`; the reranker remains unwired.

The full-index cosmetics query is semantically broad: its top five are health-product briefs and pesticides evidence, not a cosmetics-regulation record. This is recorded as a precision limitation, not a UI bug. The semantic panel stays untrusted and separate.

Two small options, in order:

1. **Hybrid lexical arm (recommended).** After the semantic merge, query the existing committee FTS and Hansard search index for the watch term and the question's distinctive keywords. Merge the top 3 exact-term rows into the semantic response with `method: 'lexical'` and `matchedQuery` naming the term. Reuse the existing D1 indexes; no new index, no model call, no change to the trusted feed. The result remains in the untrusted semantic panel and is labelled 'Term match + semantic', so it does not promote into Likely related.
2. **Cross-encoder rerank (fallback).** Run `@cf/baai/bge-reranker-base` over the 20 merged semantic candidates using the policy question as the query. One extra Workers AI request, no new index. The directional test produced near-zero, uncalibrated scores and did not beat the cosine order, so this should be tried only if the hybrid arm is insufficient and must be re-measured before wiring.

Do not solve this by raising the cosine floor, merging semantic rows into Likely related, or adding a second semantic model to the same index. The trusted feed remains deterministic.
