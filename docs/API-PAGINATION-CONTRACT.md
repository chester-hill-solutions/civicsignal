# API list-key and pagination contract

This is the going-forward contract for two things every list response decides:
the **key** that carries the array, and the **pagination idiom** that gets the
next page. It records the shape that exists today and changes no wire format.
`docs/API-CONTRACT-INVENTORY.md` is the dated audit this matrix is derived from;
where the two differ, the code wins and the inventory row is reported, not edited.

The typed source of truth is `test/api-pagination-contract.test.ts`. Its matrix
must equal this table row for row, and its vocabulary must equal the closed sets
below. A new list key or idiom without a row here (or a row without a matrix
entry) fails that test.

## Rules

1. **The default for a new endpoint is `items` + `nextOffset`.** `nextOffset` is a
   non-negative integer, or `null` on the last page. The caller sends it back as
   `offset`. Choose this unless one of the source constraints below forces
   something else.
2. **`events` is reserved for change feeds.** A feed returns an append-only
   journal of added, corrected and removed entries; its array is `events`, never
   `items`.
3. **An opaque `nextCursor` is used only when the source cannot offset-page.**
   Snapshot archives and journal-bound feeds return a token whose meaning is the
   server's. Clients must not parse it or convert it to an offset. When the feed
   can say whether another page may follow, it also returns `hasMore`; that
   combination is the `cursor+hasMore` idiom.
4. **`nextAfter` + `hasMore` is only for monotonic change logs.** Entries carry a
   strictly increasing id and the client resumes after the last id it saw. An
   offset over the same log would skip or repeat entries as the log grows.
5. **An echoed `offset`/`limit` is only where the store already pages that way.**
   If the backing store takes LIMIT/OFFSET and returns the page window (often
   with `hasMore` or `total`), echo the values the caller sent so the next
   request is mechanical. Do not wrap a `nextOffset` API in an offset/limit echo,
   or the reverse.
6. **`topK` is only for a ranked answer.** A similarity search returns the best
   K matches; there is no page after K.
7. **A named array is a document slice, not a search page.** `chunks` in a
   written-question answer and the brief's `news`, `debate`, `legislation` and
   `bills` are addressed by the document, not by a page token.
8. **A single object is not a list.** Health, discovery documents, chat, a
   workspace record and a live snapshot stay objects. Do not add a list key to
   them.
9. **Renaming a key or a pagination field is a breaking change.** It needs a
   versioned deprecation: keep the old field emitting while the new one is
   introduced, document both, and remove the old one only on a major version.
   Adding a field is not breaking; renaming or removing one is.

## Matrix

| Family | Example path | List key | Pagination idiom | Fields returned | Rationale / constraint | Stability |
| --- | --- | --- | --- | --- | --- | --- |
| Discovery and health documents | `GET /health` | single object | none | ok, product | Public metadata documents are single objects; there is no list to page. | stable |
| Federal statutes | `GET /api/statutes` | items | none | items, attribution | One capped query (limit 1-50); the D1 corpus could offset-page, but the route exposes no offset today. | could unify later |
| Brief | `GET /api/brief` | named array | none | news, debate, legislation, bills, citation, sentiment | A brief is a document with named sections, not a page; its limit is 1-50, the same HTTP retrieval cap as statutes (`HTTP_RETRIEVAL_LIMIT_MAX`). | stable |
| Statute changes | `GET /api/changes` | items | nextAfter+hasMore | items, nextAfter, hasMore, after, count, window, provenance | Monotonic change log keyed by change id; `after` resumes without gaps as the log grows. | stable |
| Semantic match | `POST /api/match` | matches | topK | matches, count, corpus | A ranked answer with a caller-selected topK (1-50); there is no page beyond the top K. | stable |
| Chat | `POST /api/chat` | single object | none | answer, provider, model, cited, scope, generation?, refusal? | A generation result, not a collection. | stable |
| Funding programmes | `GET /api/funding-programs` | items | nextOffset | source, revision, items, nextOffset | D1 list over an inventory snapshot; the next page is an integer offset, null at the end. `/{id}/versions` shares the idiom with id and language added. | stable |
| Consultations | `GET /api/consultations` | items | nextOffset | source, observedAt, asOf, items, nextOffset | Same D1 offset page over a materialized catalogue. | stable |
| Departmental publications | `GET /api/departmental-publications` | items | nextCursor | items, nextCursor | The archive is a snapshot, so the position token is opaque; an integer offset would drift when the snapshot changes. Coverage returns a single object whose gap list carries the same `nextCursor`. | stable |
| Federal directory (GEDS) | `GET /api/organizations` | items | offset/limit echo | query, language, asOf, snapshot, items, page | The directory store pages with explicit offset/limit and returns the echo plus total and hasMore inside `page`; consumers send those values back. | stable |
| Parliament catalogue | `GET /api/parliament/{collection}` | items | nextOffset | coverage, items, nextOffset | D1 catalogue list; coverage accompanies the page and the next offset is nullable. | stable |
| Bill trace brief | `GET /api/bills/{parliament}/{session}/{number}/brief` | records | none | bill, language, complete, coverage, records, attribution | One pilot brief document; its records are capped, not paged. | stable |
| Committee study brief | `GET /api/committees/house/ENVI/studies/freshwater/brief` | events | none | study, language, asOf, coverageThrough, publisher, events, response | The milestone events are the whole brief packet; there is no continuation. | stable |
| Workspace feed | `GET /api/workspace/feed` | records | none | records, hidden | App feed capped at 20; the home app renders one page. | could unify later |
| Workspace record | `GET /api/workspace/record` | single object | none | record (or null) | App reader shape; a missing record is `record: null`, not an empty list. | stable |
| Workspace related search | `GET /api/workspace/related` | results | none | mode, trusted, checkedAt, queries, coverage, index, lexical, results, note | Related search is ranked and capped by limit; there is no page token. | could unify later |
| Committee corpus | `GET /api/committees/search` | items | offset/limit echo | items, language, offset, limit, hasMore, coverageBasis | The committee store pages with offset/limit and reports hasMore; every committee list and page route shares it. | stable |
| ParlVu live | `GET /api/parlvu/live` | single object | none | fetchedAt, sessions | A live snapshot with a nested sessions array, not a page. | stable |
| Gazette search | `GET /api/gazette` | items | none | items, count, coverage | D1 metadata search capped by limit (1-100); no offset page is exposed. Corrections return the same list key under a verified-corrections scope. | could unify later |
| Gazette changes | `GET /api/gazette/changes` | events | cursor+hasMore | events, nextCursor, scope, hasMore | Cursor feed bound to the database journal and to source, language, part and topic filters; hasMore says another cursor page may follow. | stable |
| Hansard lists | `GET /api/debates/house` | items | none | items, count | One edition's search result, capped by limit; a speech lookup is a single object. | could unify later |
| Hansard changes | `GET /api/debates/house/changes` | events | cursor+hasMore | events, nextCursor, scope, hasMore | Same source-feed cursor contract as Gazette changes, per chamber. | stable |
| Written questions | `GET /api/written-questions` | items | none | items, count, language, coverageBasis | Full-text search capped by limit; no page token. | could unify later |
| Written question chunks | `GET /api/written-questions/{session}/{number}/{language}/chunks` | named array | offset/limit echo | chunks, offset, limit, total, hasMore, session, number, language, documentKey, citationUrl, sourceHash, attribution, fileLanguage | Pages one long answer document and echoes the window plus total; the array is `chunks` because it is a document slice, not a search page. | stable |

Rows with list key `n/a` in the inventory (the global OPTIONS response and the
MCP tool envelopes) and the non-JSON public surfaces are outside this matrix:
they have no list body to name.

## Why not one idiom

The differences follow real source constraints, not taste:

- **D1 LIMIT/OFFSET** (funding, consultations, parliament, committees, GEDS):
  the store answers "rows N to N+L". An opaque cursor would have to be built on
  top of the same query, and the echoed page is already what the client sends
  back.
- **Opaque snapshot archives** (departmental publications): the position is tied
  to an archive snapshot. An integer offset would silently shift when the
  snapshot is replaced, so the token stays opaque.
- **Monotonic change ids** (`/api/changes`): `after` is a change id and the log
  only appends. `hasMore` is cheap and the client never loses its place.
- **Journal-bound cursor feeds** (Gazette and Hansard changes): the cursor is
  bound to the database journal and to the source, language, part and topic
  filters. An offset over a filtered journal is not stable, and `hasMore` is
  what tells a poller to keep going.
- **Ranked top-K** (`/api/match`): the answer is the best K, not a page.
- **Hard-limited edition lists** (statutes, Gazette, Hansard, written questions,
  workspace feed and related, brief): one capped query is the whole surface
  today. Adding `nextOffset` would be additive; renaming `items` would not.
- **Named document arrays** (brief sections, chunks): the name carries meaning,
  and the chunks endpoint already has offset/limit inside the document.

**What would break if unified:**

- Renaming `matches`, `records`, `results`, `events` or `chunks` to `items`
  breaks every consumer that reads the key.
- Removing `nextAfter` or `nextCursor` breaks resume for change feeds.
- Replacing the echoed `offset`/`limit` with `nextOffset` changes the request
  shape for GEDS and committee clients, which send offset/limit.
- Forcing `nextOffset` on a snapshot feed produces duplicates and omissions
  across snapshots; forcing a cursor on a D1 list adds state for no gain.
- Forcing `items` on a single-object route invents a list that the consumer
  does not expect.
