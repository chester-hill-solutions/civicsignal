# Public API contract inventory

**Audit only.** This document records the public HTTP API contract of the CivicSignal
Worker as it exists at commit `9aab9d4` (`origin/main`). It describes current
behaviour and proposes no change. Every claim is traceable to code. Where code does
not settle a question, the cell says `UNKNOWN` and names the file that was checked.

Scope: the Worker entry point `src/index.ts`, the route modules it dispatches to,
and the OpenAPI emitters those routes serve. The Bun/Postgres plane (`services/api`)
was retired on 2026-12-08; §5.2 is retained as the historical record of its
divergence.

---

## Summary counts

| Count | Value |
| --- | --- |
| Rows in the main table (path+method patterns) | 76 |
| Public JSON rows (no auth) | 13 |
| Global OPTIONS row | 1 |
| Authenticated rows (Bearer) | 62 |
| Public non-JSON paths excluded from the table (§6) | 5 |
| Distinct list keys | 8 |
| Distinct pagination idioms | 6 |
| Distinct lookup shapes | 7 |
| Rows with an OpenAPI document | 52 |
| Rows without an OpenAPI document | 24 |

Error bodies: the runtime HTTP envelope is `http.ts errorResponse` on every table row
except `/mcp` tool errors (MCP result shape, §4). Metered rows can additionally return
the billing denial body (§2.3). Four duplicated contract copies (§2) document errors in
OpenAPI but never validate a runtime response. GEDS ships a fifth, inline OpenAPI error
schema (§2.4).

---

## How to read the table

Column vocabulary (the first token of each cell is canonical):

- **List key** - `items`, `matches`, `records`, `results`, `events`, `named array`,
  `single object`, or `n/a`.
- **Pagination idiom** - `nextOffset`, `nextCursor`, `nextAfter+hasMore`,
  `offset/limit` (offset and limit echoed, often with `hasMore`), `none` (a list with
  only a `limit` cap), or `n/a`.
- **Lookup shape** - `{item}`, `{item,coverage}`, `discriminated state`, `{record:null}`,
  `other:` described, `single object`, or `n/a`.
- **Error body** - `http.ts` (the shared envelope in `src/http.ts:120-147`). `docs:`
  names the contract copy used by the OpenAPI document for that route. `MCP` is the
  tool-error result. Billing denials use their own body (§2.3) on every metered row.
- **Not-found** - `404`, `200 item:null`, `200 state:'not-found'`, `200 record:null`,
  `other:` described, or `n/a`.
- **Auth + capability** - `Bearer + civicsignal.retrieve` for every keyed route
  (`src/access.ts:10,52-54`), plus route-specific headers; `none` for public routes.
- **OpenAPI** - `yes: <spec path>` or `no`.
- **Compatibility risk** - the consumer that would break if this shape were unified.
- **Evidence** - `file:line`, repository-relative. `index.ts` means `src/index.ts`.

Dispatch order (matters where patterns overlap): public allow-list
(`index.ts:82-89`) → `/mcp` (`index.ts:78-90`) → `matchPreview`
(`index.ts:196-224`) → `isRetrievalPath` core routes (`index.ts:163-165`) →
`/api/chat` and `/api/match`. Unknown paths get `404 NOT_FOUND` from
`index.ts:93` before authentication. `/api/gazette/changes` and
`/api/debates/*/changes` are claimed by the source-feed matcher before the Gazette and
Hansard record matchers; `/api/gazette/part-iii` and `/api/gazette/corrections` are
claimed before the generic `/api/gazette/{id}` matcher (`index.ts:196-224`).

---

## 1. Main table

| Path + method | List key | Pagination idiom | Lookup shape | Error body | Not-found | Auth + capability | OpenAPI | Compatibility risk | Evidence |
| --- | --- | --- | --- | --- | --- | --- | --- | --- | --- |
| GET /health | single object | none | single object | http.ts | n/a | none (public) | no | Uptime monitors and agents reading `ok`/`product` | index.ts:86; http.ts:104 |
| GET /.well-known/civicsignal.json | single object | none | single object | http.ts | n/a | none (public) | no | Agents and tooling that read the discovery manifest | index.ts:87; routes/capabilities.ts:190-196 |
| GET/HEAD /api/pipelines | single object | none | single object | other: bare empty 405 | n/a | none (public, zero units) | no | Agents and docs that fetch the dated inventory | index.ts:88; routes/pipeline-inventory.ts:53-65 |
| GET /api/geds/openapi.json | single object | none | single object | http.ts | n/a | none (public) | no | Agents/tooling fetching the spec | index.ts:82-89; geds/openapi.ts:11 |
| GET /api/funding-programs/openapi.json | single object | none | single object | http.ts | n/a | none (public) | no | Agents/tooling fetching the spec | index.ts:82-89; routes/funding.ts:10 |
| GET /api/departmental-publications/openapi.json | single object | none | single object | http.ts | n/a | none (public) | no | Agents/tooling fetching the spec | index.ts:82-89; routes/departmental-publications.ts:7 |
| GET /api/consultations/openapi.json | single object | none | single object | http.ts | n/a | none (public) | no | Agents/tooling fetching the spec | index.ts:82-89; routes/consultations.ts:15 |
| GET /api/parliament/openapi.json | single object | none | single object | http.ts | n/a | none (public) | no | Agents/tooling fetching the spec | index.ts:82-89; routes/parliament-catalogue.ts:10 |
| GET /api/bills/openapi.json | single object | none | single object | http.ts | n/a | none (public) | no | Agents/tooling fetching the spec | index.ts:82-89; routes/bill-trace.ts:10 |
| GET /api/committees/openapi.json | single object | none | single object | http.ts | n/a | none (public) | no | Agents/tooling fetching the spec | index.ts:82-89; routes/committee-study.ts:9 |
| GET /api/debates/openapi.json | single object | none | single object | http.ts | n/a | none (public) | no | Agents/tooling fetching the spec | index.ts:82-89; routes/hansard-contract.ts:10 |
| GET /api/gazette/openapi.json | single object | none | single object | http.ts | n/a | none (public) | no | Agents/tooling fetching the spec | index.ts:82-89; routes/gazette-contract.ts:9 |
| GET /api/written-questions/openapi.json | single object | none | single object | http.ts | n/a | none (public) | no | Agents/tooling fetching the spec | index.ts:82-89; routes/written-questions-contract.ts:8 |
| OPTIONS any path | n/a | n/a | n/a | other: 204 empty | n/a | none (OPTIONS bypass) | no | Browser CORS preflight; never authenticates | index.ts:71-73,231 |
| POST /mcp (Streamable HTTP; index.ts applies no method gate) | n/a | n/a | n/a | MCP (tool errors); http.ts (auth, transport) | other: SDK JSON-RPC error | Bearer + civicsignal.retrieve | no | MCP clients (Claude and other MCP hosts) | index.ts:78-90; mcp/server.ts:50-78 |
| GET /api/statutes | items (+ attribution) | none (limit 1-50) | n/a (items only; exact act+section also returns items) | http.ts | other: 200 items [] on an exact-lookup miss | Bearer + civicsignal.retrieve (optional workspace with act+section) | no | Web app policy reader, MCP statute tools, API consumers | index.ts:124-129,363-380; routes/query.ts:47-52; mcp/cite.ts:112-114 |
| GET /api/brief | named array (news, debate, legislation, bills) | none (limit) | other: one brief object with a citation sub-state | http.ts | other: 200 citation.resolved=false, item:null | Bearer + civicsignal.retrieve | no | Web app, MCP brief_topic and statute_lookup | index.ts:201-206; routes/brief.ts:63-100,294-325 |
| GET /api/changes | items | nextAfter+hasMore (after/limit) | n/a | http.ts | other: 200 items [] | Bearer + civicsignal.retrieve (workspace checked) | no | MCP statute_changes, API consumers | index.ts:121-123; routes/changes.ts:36-45,200-222 |
| POST /api/chat | n/a | n/a | single object | http.ts | n/a (no material returns 200 with generation skipped) | Bearer + civicsignal.retrieve + BYOK headers | no | Web app chat and BYOK clients | index.ts:96-105; routes/chat.ts:373-420 |
| POST /api/match | matches | none (topK 1-50) | other: {matches, count, corpus} | http.ts | other: 200 matches [] | Bearer + civicsignal.retrieve | no | API consumers using the published encoder | index.ts:109-117 |
| GET /api/funding-programs | items | nextOffset | n/a | http.ts (docs: contract:source-feed) | n/a | Bearer + civicsignal.retrieve | yes: /api/funding-programs/openapi.json | API consumers and agents following the funding spec | routes/funding.ts:75-95,136-193; funding-openapi.ts:21-44 |
| GET /api/funding-programs/coverage | single object | n/a | single object | http.ts (docs: contract:source-feed) | n/a | Bearer + civicsignal.retrieve | yes: /api/funding-programs/openapi.json | API consumers reading inventory totals | routes/funding.ts:136-193 |
| GET /api/funding-programs/{id} | n/a | n/a | other: {source, revision, item: edition or null} | http.ts (docs: contract:source-feed) | 200 item:null | Bearer + civicsignal.retrieve | yes: /api/funding-programs/openapi.json | API consumers expecting a nullable item | routes/funding.ts:108-117,136-193 |
| GET /api/funding-programs/{id}/versions | items | nextOffset | n/a | http.ts (docs: contract:source-feed) | n/a | Bearer + civicsignal.retrieve | yes: /api/funding-programs/openapi.json | API consumers paging version history | routes/funding.ts:119-134,136-193 |
| GET /api/consultations | items | nextOffset | n/a | http.ts (docs: contract:source-feed) | n/a | Bearer + civicsignal.retrieve | yes: /api/consultations/openapi.json | API consumers and agents following the consultations spec | routes/consultations.ts:109-180,364-375; consultations-openapi.ts:27-50 |
| GET /api/consultations/coverage | single object | n/a | single object | http.ts (docs: contract:source-feed) | n/a | Bearer + civicsignal.retrieve | yes: /api/consultations/openapi.json | API consumers reading coverage totals | routes/consultations.ts:364-366; corpora/consultations.ts:120-160 |
| GET /api/consultations/{id} | n/a | n/a | other: {source, observedAt, asOf, item or null, revisions, participationNotices?} | http.ts (docs: contract:source-feed) | 200 item:null | Bearer + civicsignal.retrieve | yes: /api/consultations/openapi.json | API consumers expecting a nullable item plus revisions | routes/consultations.ts:178-181,386-399 |
| GET /api/departmental-publications | items | nextCursor | n/a | http.ts (docs: departmental OAS documents 200 only) | n/a | Bearer + civicsignal.retrieve | yes: /api/departmental-publications/openapi.json | API consumers paging with an opaque cursor | routes/departmental-publications.ts:50-87,89-186 |
| GET /api/departmental-publications/coverage | single object | nextCursor (gap paging) | single object | http.ts (docs: departmental OAS documents 200 only) | n/a | Bearer + civicsignal.retrieve | yes: /api/departmental-publications/openapi.json | API consumers reading totals and gaps | routes/departmental-publications.ts:29-48,89-186 |
| GET /api/departmental-publications/{id} | n/a | n/a | other: {institution, observedAt, revision, edition or null, documents, alternateDocuments} | http.ts (docs: departmental OAS documents 200 only) | 404 | Bearer + civicsignal.retrieve | yes: /api/departmental-publications/openapi.json | API consumers expecting 404 for a missing edition | routes/departmental-publications.ts:89-186 (404 at :126) |
| GET /api/departmental-publications/{id}/versions | items | nextCursor | n/a | http.ts (docs: departmental OAS documents 200 only) | 404 (no indexed edition) | Bearer + civicsignal.retrieve | yes: /api/departmental-publications/openapi.json | API consumers paging versions | routes/departmental-publications.ts:89-186 (404 at :127) |
| GET /api/organizations | items | offset/limit (page echo) | n/a | http.ts (docs: GEDS OAS Error) | other: 200 items [] | Bearer + civicsignal.retrieve | yes: /api/geds/openapi.json | Directory API consumers | routes/geds.ts:80-170; geds/repository.ts:176-231 |
| GET /api/organizations/{id} | n/a | n/a | other: {organization, ancestors, children, peopleCount, officeContact, language, asOf, snapshot} | http.ts (docs: GEDS OAS Error) | 404 | Bearer + civicsignal.retrieve | yes: /api/geds/openapi.json | Directory API consumers expecting a 404 | geds/repository.ts:233-310 |
| GET /api/organizations/{id}/people | items | offset/limit (page echo) | n/a | http.ts (docs: GEDS OAS Error) | 404 (unknown organization) | Bearer + civicsignal.retrieve | yes: /api/geds/openapi.json | Directory API consumers | geds/repository.ts:653-760 |
| GET /api/organizations/{id}/hierarchy | n/a | n/a | other: {organization, ancestors, children, language, asOf, snapshot} | http.ts (docs: GEDS OAS Error) | 404 | Bearer + civicsignal.retrieve | yes: /api/geds/openapi.json | Directory API consumers | geds/repository.ts:312-318 |
| GET /api/people | items | offset/limit (page echo) | n/a | http.ts (docs: GEDS OAS Error) | other: 200 items [] | Bearer + civicsignal.retrieve | yes: /api/geds/openapi.json | Directory API consumers | geds/repository.ts:457-542 |
| GET /api/people/{id} | n/a | n/a | single object | http.ts (docs: GEDS OAS Error) | 404 | Bearer + civicsignal.retrieve | yes: /api/geds/openapi.json | Directory API consumers | geds/repository.ts:544-557 |
| GET /api/people/{id}/contact | n/a | n/a | other: {person, role or null, contact or null, reachedVia, snapshot, asOf} | http.ts (docs: GEDS OAS Error) | other: 200 reachedVia 'none' (404 only when the person is absent) | Bearer + civicsignal.retrieve | yes: /api/geds/openapi.json | Directory API consumers | geds/repository.ts:559-630 |
| GET /api/parliament/{collection} | items | nextOffset | n/a | http.ts (docs: contract:source-feed) | n/a | Bearer + civicsignal.retrieve | yes: /api/parliament/openapi.json | API consumers and agents following the parliament spec | routes/parliament-catalogue.ts:57-68,101-139 |
| GET /api/parliament/{collection}/coverage | single object | n/a | single object | http.ts (docs: contract:source-feed) | n/a | Bearer + civicsignal.retrieve | yes: /api/parliament/openapi.json | API consumers reading coverage | routes/parliament-catalogue.ts:128-131 |
| GET /api/parliament/{collection}/{key} | n/a | n/a | {item,coverage} | http.ts (docs: contract:source-feed) | 200 item:null | Bearer + civicsignal.retrieve | yes: /api/parliament/openapi.json | API consumers expecting a nullable item | routes/parliament-catalogue.ts:70-75,101-139 |
| GET /api/parliament/{collection}/{resource} | items | nextOffset | n/a | http.ts (docs: contract:source-feed) | n/a | Bearer + civicsignal.retrieve | yes: /api/parliament/openapi.json | API consumers reading roll-call members or journal passages | routes/parliament-catalogue.ts:77-99,101-139; corpora/parliament-catalogue.ts:97-101 |
| GET /api/parliament/{collection}/{key}/{resource} | items | nextOffset | n/a | http.ts (docs: contract:source-feed) | n/a | Bearer + civicsignal.retrieve | yes: /api/parliament/openapi.json | API consumers reading one edition's members or passages | routes/parliament-catalogue.ts:77-99,101-139 |
| GET /api/bills/{parliament}/{session}/{number}/brief | records (+ bill, coverage, complete) | none | single object | http.ts (docs: contract:source-feed) | other: 501 for a non-pilot bill; 503 when no replay is readable | Bearer + civicsignal.retrieve | yes: /api/bills/openapi.json | Bill-brief consumers; pilot only | routes/bill-trace.ts:12-37; bill-trace-openapi.ts:8-30 |
| GET /api/committees/house/ENVI/studies/freshwater/brief | events | none | single object | http.ts (docs: contract:source-feed) | n/a | Bearer + civicsignal.retrieve | yes: /api/committees/openapi.json | Committee-brief consumers; packet-backed preview | routes/committee-study.ts:11-39; committee-study-openapi.ts:168-186 |
| GET /api/workspace/feed | records | none (limit 1-20) | n/a | http.ts | other: 200 records [] | Bearer + civicsignal.retrieve (workspace id passed but unused) | no | Home app workspace feed | routes/workspace-feed.ts:899-938 |
| GET /api/workspace/record | single object | n/a | {record:null} (or a record) | http.ts | 200 record:null | Bearer + civicsignal.retrieve (workspace id not consulted) | no | Home app reader and link forms | routes/workspace-feed.ts:717-764 |
| GET /api/workspace/related | results | none (limit) | single object | http.ts | other: 200 results [] | Bearer + civicsignal.retrieve (workspace id not consulted) | no | Home app related search | routes/workspace-related.ts:271-339 |
| GET /api/committees/search | items | offset/limit (+hasMore) | n/a | http.ts (docs: contract:source-feed) | n/a | Bearer + civicsignal.retrieve | yes: /api/committees/openapi.json | API consumers and agents following the committee spec | routes/committee-corpus.ts:45,183-198; committee-study-openapi.ts:66-90 |
| GET /api/committees/coverage | n/a (counts) | offset/limit (outstanding ids) | single object | http.ts (docs: contract:source-feed) | n/a | Bearer + civicsignal.retrieve | yes: /api/committees/openapi.json | API consumers reading coverage | routes/committee-corpus.ts:200-251 |
| GET /api/committees/{session} | items | offset/limit | n/a | http.ts (docs: contract:source-feed) | n/a | Bearer + civicsignal.retrieve | yes: /api/committees/openapi.json | API consumers listing committees | routes/committee-corpus.ts:190-192,542-560 |
| GET /api/committees/{session}/calls | items | offset/limit | n/a | http.ts (docs: contract:source-feed) | n/a | Bearer + civicsignal.retrieve | yes: /api/committees/openapi.json | API consumers listing calls for briefs | routes/committee-corpus.ts:186,407-435 |
| GET /api/committees/{session}/calls/{callId} | n/a | n/a | discriminated state | http.ts (docs: contract:source-feed) | 200 state:'not-found' | Bearer + civicsignal.retrieve | yes: /api/committees/openapi.json | API consumers branching on state | routes/committee-corpus.ts:436-455 |
| GET /api/committees/{session}/documents/{documentId} | n/a | offset/limit (linked records) | discriminated state | http.ts (docs: contract:source-feed) | 200 state:'not-found' | Bearer + civicsignal.retrieve | yes: /api/committees/openapi.json | API consumers branching on state | routes/committee-corpus.ts:531-539,582-595 |
| GET /api/committees/{session}/documents/{documentId}/passages | items | offset/limit | discriminated state | http.ts (docs: contract:source-feed) | 200 state:'not-found' | Bearer + civicsignal.retrieve | yes: /api/committees/openapi.json | API consumers branching on state | routes/committee-corpus.ts:630-645 |
| GET /api/committees/{session}/{committeeId} | n/a | offset/limit (linked records) | discriminated state | http.ts (docs: contract:source-feed) | 200 state:'not-found' | Bearer + civicsignal.retrieve | yes: /api/committees/openapi.json | API consumers branching on state | routes/committee-corpus.ts:531-539,582-595 |
| GET /api/committees/{session}/{committeeId}/studies | items | offset/limit | n/a | http.ts (docs: contract:source-feed) | other: 200 {state:'not-found', session, committeeId} for an unknown committee (outside the page schema) | Bearer + civicsignal.retrieve | yes: /api/committees/openapi.json | API consumers that assume a page object | routes/committee-corpus.ts:541-560 |
| GET /api/committees/{session}/{committeeId}/studies/{studyId} | n/a | offset/limit (linked records) | discriminated state | http.ts (docs: contract:source-feed) | 200 state:'not-found' | Bearer + civicsignal.retrieve | yes: /api/committees/openapi.json | API consumers branching on state | routes/committee-corpus.ts:531-539,582-595 |
| GET /api/committees/{session}/{committeeId}/meetings | items | offset/limit | n/a | http.ts (docs: contract:source-feed) | other: 200 {state:'not-found', session, committeeId} for an unknown committee (outside the page schema) | Bearer + civicsignal.retrieve | yes: /api/committees/openapi.json | API consumers that assume a page object | routes/committee-corpus.ts:541-560 |
| GET /api/committees/{session}/{committeeId}/meetings/{meetingId} | n/a | offset/limit (linked records) | discriminated state | http.ts (docs: contract:source-feed) | 200 state:'not-found' | Bearer + civicsignal.retrieve | yes: /api/committees/openapi.json | API consumers branching on state | routes/committee-corpus.ts:531-539,582-595 |
| GET /api/parlvu/live | n/a | n/a | single object {fetchedAt, sessions} | http.ts | n/a | Bearer + civicsignal.retrieve | no | ParlVu preview consumers | routes/parlvu.ts:10-28; parlvu/store.server.ts:154-162 |
| GET /api/gazette | items | none (limit 1-100) | n/a | http.ts (docs: contract:gazette) | other: 200 items []; 501 outside persisted coverage | Bearer + civicsignal.retrieve | yes: /api/gazette/openapi.json | Gazette API consumers and agents following the spec | routes/gazette.ts:30-35,206-240 |
| GET /api/gazette/{id} | n/a | n/a | {item,coverage} | http.ts (docs: contract:gazette) | 404 | Bearer + civicsignal.retrieve | yes: /api/gazette/openapi.json | API consumers expecting item+coverage | routes/gazette.ts:170-177 |
| GET /api/gazette/part-iii | n/a | n/a | {item,coverage} | http.ts (docs: contract:gazette) | 404 | Bearer + civicsignal.retrieve | yes: /api/gazette/openapi.json | API consumers of the Part III citation | routes/gazette-part-three.ts:19-57 |
| GET /api/gazette/corrections | items | none | other: {registrationNumber, items, scope, source, redistribution, attribution} | http.ts (docs: contract:gazette) | 404 | Bearer + civicsignal.retrieve | yes: /api/gazette/openapi.json | API consumers reading correction history | routes/gazette-corrections.ts:9-38 |
| GET /api/gazette/changes | events | nextCursor+hasMore | n/a | http.ts (docs: contract:source-feed) | other: 503 when the edition is unavailable (no 404) | Bearer + civicsignal.retrieve (workspace checked) | yes: /api/gazette/openapi.json | Cursor-following feed consumers | index.ts:200; routes/source-feed.ts:96-98,163,187-201 |
| GET /api/debates/house | items | none (limit) | n/a | http.ts (docs: contract:hansard) | other: 200 items [] (503 if the edition is unavailable) | Bearer + civicsignal.retrieve | yes: /api/debates/openapi.json | Hansard API consumers | routes/hansard.ts:22-38,92-107 |
| GET /api/debates/house/{speechId} | n/a | n/a | {item} | http.ts (docs: contract:hansard) | 404 | Bearer + civicsignal.retrieve | yes: /api/debates/openapi.json | API consumers expecting a bare item | routes/hansard.ts:92-101 |
| GET /api/debates/senate | items | none (limit) | n/a | http.ts (docs: contract:hansard) | other: 200 items [] (503 if the edition is unavailable) | Bearer + civicsignal.retrieve | yes: /api/debates/openapi.json | Hansard API consumers | routes/hansard.ts:22-38,92-107 |
| GET /api/debates/senate/{speechId} | n/a | n/a | {item} | http.ts (docs: contract:hansard) | 404 | Bearer + civicsignal.retrieve | yes: /api/debates/openapi.json | API consumers expecting a bare item | routes/hansard.ts:92-101 |
| GET /api/debates/house/changes | events | nextCursor+hasMore | n/a | http.ts (docs: contract:source-feed) | other: 503 when the edition is unavailable (no 404) | Bearer + civicsignal.retrieve | yes: /api/debates/openapi.json | Cursor-following feed consumers | routes/source-feed.ts:96-98,163 |
| GET /api/debates/senate/changes | events | nextCursor+hasMore | n/a | http.ts (docs: contract:source-feed) | other: 503 when the edition is unavailable (no 404) | Bearer + civicsignal.retrieve | yes: /api/debates/openapi.json | Cursor-following feed consumers | routes/source-feed.ts:96-98,163 |
| GET /api/written-questions | items | none (limit) | n/a | http.ts (docs: contract:written-questions) | n/a | Bearer + civicsignal.retrieve | yes: /api/written-questions/openapi.json | Written-questions API consumers | routes/written-questions.ts:44-45,182-227,284-291 |
| GET /api/written-questions/coverage | single object | n/a | single object | http.ts (docs: contract:written-questions) | n/a | Bearer + civicsignal.retrieve | yes: /api/written-questions/openapi.json | API consumers reading counts | routes/written-questions.ts:252-282,284-291 |
| GET /api/written-questions/{session}/{number}/{language} | n/a | n/a | discriminated state | http.ts (docs: contract:written-questions) | 200 state:'not-found' | Bearer + civicsignal.retrieve | yes: /api/written-questions/openapi.json | API consumers branching on state | routes/written-questions.ts:155-180 |
| GET /api/written-questions/{session}/{number}/{language}/chunks | named array (chunks) | offset/limit (+total+hasMore) | n/a | http.ts (docs: contract:written-questions) | 404 | Bearer + civicsignal.retrieve | yes: /api/written-questions/openapi.json | API consumers paging chunks | routes/written-questions.ts:229-250 |

---

## 2. Error-envelope duplication inventory

### 2.1 The shared runtime envelope

`errorResponse` (`src/http.ts:120-147`) emits:

```
{ error: string, code: string, correlationId: string, timestamp: number,
  retrieval?: RetrievalObservation[],
  generation?: { provider, phase, upstreamStatus?, validationCode? } }
```

`error` is the human message and `code` is the machine code. `timestamp` is always
present (`src/http.ts:143`). `retrieval` is added whenever the caller passes the
observation array; the `index.ts` catch always passes it
(`src/index.ts:138,143,148`), so every route-thrown error carries it. `generation`
is added only for BYOK generation failures (`src/http.ts:126-141`).

### 2.2 The four contract copies

All four are `z.strictObject` schemas used only to render OpenAPI documents. They
never validate a runtime response.

| Copy | File:line | Code enum source | Shape |
| --- | --- | --- | --- |
| Gazette | `src/routes/gazette-contract.ts:129-141` | `GAZETTE_ERROR_CODES` (`:117-127`) | code, error, correlationId, timestamp?, retrieval?, count?, limit?, month?, operationId?, uncertain? |
| Hansard | `src/routes/hansard-contract.ts:70-82` | `HANSARD_ERROR_CODES` (`:58-68`) | identical fields to Gazette |
| Source feed | `src/routes/source-feed-contract.ts:67-79` | `SOURCE_FEED_ERROR_CODES` (`:56-65`) + `WORKSPACE_MISMATCH` (`:14`) | identical fields to Gazette; code enum adds WORKSPACE_MISMATCH |
| Written questions | `src/routes/written-questions-contract.ts:74-86` | `WRITTEN_QUESTION_ERROR_CODES` (`:62-72`) | identical fields to Gazette |

Differences from `src/http.ts` `errorResponse`:

1. **`timestamp`** - optional in all four copies; always present at runtime.
2. **`retrieval`** - `z.array(z.unknown()).max(0)` in all four, i.e. an empty array
   only; the runtime can carry non-empty observations, so a strict parse would
   reject a real error after retrieval began.
3. **Billing extras** - `count`, `limit`, `month`, `operationId`, `uncertain` are in
   the copies but are never emitted by `errorResponse`; they come from the billing
   denial body (§2.3).
4. **`generation`** - emitted by `errorResponse` for BYOK failures but absent from
   every copy, so a strict parse would reject it.
5. **Field order** - the copies list `code` before `error`; `errorResponse` serialises
   `error` before `code`. JSON consumers are unaffected.
6. **WORKSPACE_MISMATCH** - only the source-feed copy admits it, yet the code can be
   thrown on `/api/statutes` and `/api/changes` too (`src/index.ts:167-177`).

The copies are wired into OpenAPI by `gazette-openapi.ts:49-50`,
`hansard-openapi.ts:54-55`, `source-feed-openapi.ts:39-41` and
`written-questions-openapi.ts:17-18`. The funding, consultations, parliament,
committee, bill and study specs reuse `SourceFeedErrorSchema`
(e.g. `funding-openapi.ts:15-16`, `committee-study-openapi.ts:40-42`).

### 2.3 Billing denial body

`billableDenialResponse` (`vendor/@chester-hill-solutions/api-billing/dist/meter.js:109-117`,
called from `src/index.ts:135`) emits:

```
{ ...outcome.body, correlationId }        // plus retrieval, injected by index.ts:135
FUSE_EXCEEDED:     { code, error, count, limit, month, retrieval, correlationId }
USAGE_UNAVAILABLE: { code, error, month?, uncertain?, operationId?, retrieval, correlationId }
```

It has no `timestamp` and no `generation`. It is the only body that carries
`count`/`limit`/`month`/`uncertain`/`operationId`. Sources:
`src/metering.ts:100-113` and `vendor/@chester-hill-solutions/api-billing/dist/meter.js:14-42,109-117`.

### 2.4 GEDS OpenAPI error (a fifth shape)

`src/geds/openapi.ts:621-630` defines a hand-written `Error` component:
`{ error, code, correlationId, timestamp? }` with `error`, `code` and
`correlationId` required. It has no `retrieval`, no billing extras, no
`generation`, and is not generated from any of the four contract copies.

---

## 3. Error-code inventory reconciliation

Sets compared:

- **A - capabilities manifest** (`src/routes/capabilities.ts:151-161`):
  KEY_REQUIRED, KEY_INVALID, CAPABILITY_REQUIRED, FUSE_EXCEEDED,
  USAGE_UNAVAILABLE, INVALID_ARGUMENT, UNSUPPORTED_COVERAGE, NOT_FOUND,
  RETRIEVAL_UNAVAILABLE.
- **B - served /docs guide** (`AGENT_GUIDE`, `src/routes/agent-guides.ts:30-58`):
  none. The guide names no error code (verified by token grep).
- **C - auth guide /auth.md** (`src/routes/agent-guides.ts:16-18`):
  KEY_REQUIRED, KEY_INVALID, CAPABILITY_REQUIRED, WRONG_KEY_KIND,
  WORKSPACE_MISMATCH.
- **D - codes actually emitted in src** (grep over `AccessError`,
  `errorResponse`, `RequestInputError`, `UnsupportedCoverageError`,
  `GedsQueryError`, `BillableDenied`):
  KEY_REQUIRED, KEY_INVALID, WRONG_KEY_KIND, AUTH_UNAVAILABLE,
  CAPABILITY_REQUIRED, WORKSPACE_DISABLED, METHOD_NOT_ALLOWED, NOT_FOUND,
  WORKSPACE_MISMATCH, INVALID_ARGUMENT, UNSUPPORTED_COVERAGE,
  RETRIEVAL_UNAVAILABLE, UPSTREAM_UNAVAILABLE, FUSE_EXCEEDED,
  USAGE_UNAVAILABLE, NO_SNAPSHOT_AS_OF (GEDS), CHAT_FAILED (defined at
  `src/routes/chat.ts:521` but unreachable from the Worker fetch path).
- **E - contract copies** (§2.2): INVALID_ARGUMENT, KEY_REQUIRED, KEY_INVALID,
  WRONG_KEY_KIND, CAPABILITY_REQUIRED, WORKSPACE_DISABLED, NOT_FOUND,
  METHOD_NOT_ALLOWED, FUSE_EXCEEDED, UNSUPPORTED_COVERAGE,
  UPSTREAM_UNAVAILABLE, AUTH_UNAVAILABLE, RETRIEVAL_UNAVAILABLE,
  USAGE_UNAVAILABLE (+ WORKSPACE_MISMATCH in the source-feed copy only).

Set differences:

| Direction | Codes |
| --- | --- |
| A minus C | FUSE_EXCEEDED, USAGE_UNAVAILABLE, INVALID_ARGUMENT, UNSUPPORTED_COVERAGE, NOT_FOUND, RETRIEVAL_UNAVAILABLE |
| C minus A | WRONG_KEY_KIND, WORKSPACE_MISMATCH |
| A intersect C | KEY_REQUIRED, KEY_INVALID, CAPABILITY_REQUIRED |
| D minus A | WRONG_KEY_KIND, WORKSPACE_MISMATCH, METHOD_NOT_ALLOWED, AUTH_UNAVAILABLE, WORKSPACE_DISABLED, UPSTREAM_UNAVAILABLE, NO_SNAPSHOT_AS_OF, CHAT_FAILED |
| A minus D | none (all nine are reachable) |
| D minus C | everything in D except the five auth-guide codes |
| E minus D | none |
| D minus E | NO_SNAPSHOT_AS_OF, CHAT_FAILED |

Notes: `B` is empty, so every code in A, C and E is absent from the served agent
guide. `FUSE_EXCEEDED` and `USAGE_UNAVAILABLE` are emitted through the billing
body, not `errorResponse`. The GEDS `NO_SNAPSHOT_AS_OF` code
(`src/geds/repository.ts:86-105`) appears in no manifest, guide or contract copy.

---

## 4. MCP error shape

A failed MCP tool call returns a normal tool result with `isError: true`
(`toolErrorResult`, `src/mcp/server.ts:50-68`, called from `:70-78`):

```
{
  structuredContent: {
    summary: <message>,
    result: { ...billingOutcomeBody, code, message, status?, retrieval }
  },
  content: [{ type: 'text', text: JSON.stringify(result) }],
  isError: true
}
```

Compared with the HTTP envelope:

- The error is nested under `structuredContent.result`; the HTTP body is flat.
- The human text is `message`, not `error` (`error` can still be present when the
  body came from a billing outcome).
- No `correlationId` and no `timestamp`.
- `status` (HTTP status of the underlying denial) can appear; the HTTP envelope
  never includes `status` in the body (it is the response status).
- `retrieval` is always present.
- Code mapping (`src/mcp/server.ts:50-68`): INVALID_ARGUMENT for any
  `RequestInputError` (status 400 or 413), UNSUPPORTED_COVERAGE (status 501), the
  `AccessError` code and status (for example RETRIEVAL_UNAVAILABLE 503), the
  billing code and status for `BillableDenied`, else UPSTREAM_UNAVAILABLE
  (status 503). Every mapped error carries `status`. Auth failures never reach a
  tool: they fail the HTTP request with the `http.ts` envelope before the MCP
  handler runs (`src/index.ts:79-90`).

---

## 5. Known splits

### 5.1 Not-found matrix

| Route family | Missing record behaviour | Citation |
| --- | --- | --- |
| `/api/statutes` exact act+section | 200, `items: []` (no 404) | `src/mcp/cite.ts:112-114`; `src/index.ts:363-380` |
| `/api/brief` citation | 200, `citation: {resolved:false, item:null}` | `src/routes/brief.ts:294-325` |
| `/api/changes` | 200, `items: []` | `src/routes/changes.ts:200-222` |
| `/api/match` | 200, `matches: []` | `src/index.ts:109-117` |
| Funding `/{id}` | 200, `item: null` | `src/routes/funding.ts:116` |
| Consultations `/{id}` | 200, `item: null` | `src/routes/consultations.ts:178-181` |
| Parliament `/{collection}/{key}` | 200, `item: null` | `src/routes/parliament-catalogue.ts:74` |
| Departmental `/{id}` and `/{id}/versions` | 404 NOT_FOUND | `src/routes/departmental-publications.ts:126-127` |
| GEDS organization / person | 404 NOT_FOUND | `src/geds/repository.ts:235,547,660` |
| GEDS `/api/people/{id}/contact` | 200 with `role:null, contact:null, reachedVia:'none'` (404 only if the person is absent) | `src/geds/repository.ts:625` |
| Gazette record / extra / part-iii / corrections | 404 NOT_FOUND | `src/routes/gazette.ts:162,176`; `src/routes/gazette-part-three.ts:32`; `src/routes/gazette-corrections.ts:25` |
| Hansard speech | 404 NOT_FOUND | `src/routes/hansard.ts:100` |
| Written-question lookup | 200, `state:'not-found'` | `src/routes/written-questions.ts:160` |
| Written-question chunks | 404 NOT_FOUND | `src/routes/written-questions.ts:235` |
| Committee detail / call / passages | 200, `state:'not-found'` | `src/routes/committee-corpus.ts:445,587,637` |
| Committee-scoped lists (`studies`, `meetings`) for an unknown committee | 200, `{state:'not-found', session, committeeId}` - not in the documented page schema | `src/routes/committee-corpus.ts:549` |
| Workspace record | 200, `{record: null}` | `src/routes/workspace-feed.ts:750-764` |
| Source feeds | no 404; 503 RETRIEVAL_UNAVAILABLE when the edition is unavailable | `src/routes/source-feed.ts:163` |
| MCP `cite_provision` | success with `items: []` and a summary sentence | `src/mcp/cite.ts:112-114` |

### 5.2 Auth divergence: Worker vs Bun plane

The Bun plane was retired on 2026-12-08, so the file references below no longer resolve.

The Worker (`src/access.ts:30-73`) uses D1/CHS auth and a `civicsignal.retrieve`
capability check; errors are 401 KEY_REQUIRED/KEY_INVALID, 403 WRONG_KEY_KIND,
CAPABILITY_REQUIRED or WORKSPACE_DISABLED, 503 AUTH_UNAVAILABLE.

The Bun/Postgres plane (`services/api/server.ts:55-99`, `services/api/handler.ts:20-72`)
implements only `/health`, `GET /api/brief` and `POST /api/match`. It differs:

- 401 WRONG_KEY_KIND (the Worker returns 403).
- 404 CUSTOMER_NOT_FOUND for a key whose customer row is missing.
- No capability check, no WORKSPACE_DISABLED, no workspace query parameter.
- Route errors are `{code, message, correlationId, retrieval}` (no `error`,
  no `timestamp`); unknown paths are a bare `{code:'NOT_FOUND'}`. Auth failures
  are `{error, code, message}` with no correlation id, and billing denials are
  `{...body, correlationId, retrieval}`.
- No CORS/OPTIONS handling.

It is being retired separately; nothing here proposes a change to it.

### 5.3 `workspace` enforcement on some exact routes, not on `/api/workspace/*`

`assertRequestedWorkspace` (`src/index.ts:167-177`) rejects a `workspace` query
parameter that does not equal the key's workspace with 403 WORKSPACE_MISMATCH.
It is applied on:

- `/api/changes` (`src/index.ts:122`), together with the exact-change scope.
- `/api/statutes`, only when `act` and `section` are also supplied
  (`src/index.ts:186-190`).
- Gazette changes (`src/index.ts:200`).

`/api/workspace/feed`, `/api/workspace/record` and `/api/workspace/related` do
not accept `workspace` as a query parameter at all
(`src/routes/workspace-feed.ts:20-31,719-722`; `src/routes/query.ts:20-21`),
so it is rejected as an unsupported parameter. The authenticated workspace id is
passed to the feed handler and ignored (`_workspaceId`,
`src/routes/workspace-feed.ts:901`); record and related never receive it.
Hansard change feeds also reject `workspace` (`src/routes/source-feed-contract.ts:8-16`;
`src/routes/source-feed.ts:104-110`).

### 5.4 OPTIONS bypasses auth

`src/index.ts:71-73` sends every OPTIONS request to `publicResponse` before
authentication, and `src/index.ts:231` returns 204 with CORS headers for any path.
Preflight therefore never authenticates or meters, and advertises
`Authorization`, the BYOK headers and MCP headers
(`src/http.ts:35-38`). The pipeline inventory route handles OPTIONS itself with
`Allow: GET, HEAD, OPTIONS` (`src/routes/pipeline-inventory.ts:56-59`).

### 5.5 Key issuance is undocumented and not self-serve

`scripts/mint-key.ts` only writes reviewed SQL (`prepareWorkspaceKey` /
`prepareKeyRevocation` from `src/key-operations.ts`); it never applies it and no
HTTP route issues or revokes keys. Workspace billing rows are provisioned
directly in D1 (`src/access.ts:14-22`). The auth guide tells callers to use a key
but does not say how to obtain one (`src/routes/agent-guides.ts:9-25`), and the
capabilities manifest only describes how to present a key
(`src/routes/capabilities.ts:144-147`); no route issues one. Operator docs cover the manual flow
(`docs/V1-OPERATIONS.md:291-303`).

### 5.6 Cross-cutting observations

- **Every authenticated HTTP success carries a top-level `retrieval` array.**
  `index.ts:132` spreads the route body and appends `retrieval`. Strict response
  schemas in the OpenAPI docs (e.g. `GazetteSearchResponseSchema`) therefore do
  not describe the wire body exactly. `/mcp` is the exception.
- **The contract schemas are documentation, not validation.** No runtime error is
  parsed through the four copies (§2.2); GEDS has its own inline schema (§2.4).
- **Search/list coverage gaps are 5xx, not 404.** A missing edition or disabled
  preview returns 501 UNSUPPORTED_COVERAGE or 503 RETRIEVAL_UNAVAILABLE, never a
  404 (e.g. `src/routes/gazette.ts:186-201`, `src/routes/source-feed.ts:163`).

---

## 6. Method notes and exclusions

The dispatch is matcher-based, so the row set is the union of every concrete path
pattern reachable from `src/index.ts`:

- 13 public JSON path+method rows from the allow-list at `src/index.ts:82-89`
  (`/health`, `/.well-known/civicsignal.json`, `/api/pipelines` and ten OpenAPI
  documents), plus the global OPTIONS row (`src/index.ts:71-73,231`).
- 62 authenticated rows: 6 core rows (`/mcp`, `/api/statutes`, `/api/brief`,
  `/api/changes`, `/api/chat`, `/api/match`) plus 56 preview-family rows - funding 4,
  consultations 3, departmental 4, GEDS 7, parliament 5, bills 1, committee study
  brief 1, workspace 3, committee corpus 12, ParlVu 1, Gazette 5, Hansard 6,
  written questions 4. The Gazette and Hansard counts include their `/changes`
  source-feed routes because those paths live under the same family prefixes.
  62 = 6 + 56.
- Non-JSON public paths are excluded per the brief: `/` (HTML,
  `src/routes/landing-page.ts`), `/llms.txt` (text), `/auth.md`,
  `/docs/agents.md` and `/docs/pipelines.md` (markdown)
  (`src/index.ts:82-89`).
- Parameterised patterns (`{id}`, `{session}`, `{collection}`, `{resource}`, ...)
  count once; a collection child route is one row with `{resource}` ranging over
  `members` or `passages` as `childResource()` dictates
  (`src/corpora/parliament-catalogue.ts:97-101`).

Verified against the dispatch: 76 rows for 76 reachable path+method patterns
(13 public JSON + 1 OPTIONS + 62 authenticated), with no path appearing twice and
no dispatched pattern missing.
