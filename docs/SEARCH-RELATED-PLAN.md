# Search related — preview vector plan

Status: planned, not wired. The trusted feed remains deterministic and ranked by
the relevance model. This is a separate, labelled action.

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
