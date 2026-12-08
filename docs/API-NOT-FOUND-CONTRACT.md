# API not-found contract

This document is the current not-found contract for the CivicSignal HTTP API: what
each route family returns when the requested record does not exist, and why the
shapes differ. `docs/API-CONTRACT-INVENTORY.md` §5.1 is a dated audit snapshot;
this document is the statement of intent going forward.

The rule is not "always 404" and not "always 200". It follows what the response
can still say:

- A pure single-record lookup with no metadata returns **HTTP 404** with the
  standard error envelope (`error`, `code`, `correlationId`, `timestamp`,
  optional `retrieval`), code `NOT_FOUND`.
- A lookup wrapped with source, revision or coverage metadata returns **HTTP 200**
  with `item: null`; the wrapper is still meaningful on a miss.
- A documented state machine returns **HTTP 200** with a discriminated `state`
  union (`found` | `not-found`), described in its OpenAPI document.
- Internal app routes keep their app shape, and an unavailable edition is not a
  missing record.

## Matrix

| Route family | Not-found behavior | HTTP status | Consumer impact if changed | Why it is deliberate |
| --- | --- | --- | --- | --- |
| Gazette record and extra lookups (`GET /api/gazette/{id}`), Part III (`GET /api/gazette/part-iii`), corrections (`GET /api/gazette/corrections`) | Error envelope, code `NOT_FOUND` | 404 | Clients branch on status to distinguish "no such citation" from a record; a 200 would make them parse an absent item and risk showing a stale record. | A citation lookup resolves one record; when it does not resolve there is nothing else to return. |
| Hansard speech (`GET /api/debates/house/{speechId}`, `GET /api/debates/senate/{speechId}`) | Error envelope, code `NOT_FOUND` | 404 | Speech readers and citation resolvers treat 404 as "unknown speech"; a 200 null item would break their status checks. | Single speech lookup with no coverage metadata attached to the response. |
| Departmental publications (`GET /api/departmental-publications/{id}`, `GET /api/departmental-publications/{id}/versions`) | Error envelope, code `NOT_FOUND` | 404 | Consumers expecting 404 for a missing edition or version list would misread a 200. | Single publication lookup; the response has no wrapper metadata that survives a miss. |
| GEDS organization and person (`GET /api/organizations/{id}`, `GET /api/organizations/{id}/hierarchy`, `GET /api/organizations/{id}/people`, `GET /api/people/{id}`) | Error envelope, code `NOT_FOUND` | 404 | Directory consumers rely on 404 to tell an unknown ID from an empty directory listing. | The ID is the whole lookup; an unknown organization or person has no metadata to return. |
| Written-question chunks (`GET /api/written-questions/{session}/{number}/{language}/chunks`) | Error envelope, code `NOT_FOUND` | 404 | Clients paging chunks treat 404 as "the parent question is not indexed"; a 200 empty list would hide that distinction. | The chunk list is a sub-resource of one exact document; a missing parent is a missing resource, not an empty page. |
| Committee-scoped lists (`GET /api/committees/{session}/{committeeId}/studies`, `GET /api/committees/{session}/{committeeId}/meetings`) | Error envelope, code `NOT_FOUND`; message names the session and committee ID | 404 (this change; was 200 `{state:'not-found', session, committeeId}`, outside the documented page schema) | No consumer was found for the old shape; any consumer that did read it would need to switch from a page/state object to an error. The shape was undocumented, which is why this change is deliberate. | The committee ID in the path is a precondition for the list; an unknown committee means the list cannot exist. The page schema stays the only 200 shape. |
| Funding program detail (`GET /api/funding-programs/{id}`) | `{source, revision, item: null}` | 200 | Consumers read source and revision even when the program is missing; a 404 would drop that metadata. | The wrapper carries source and revision metadata, so `null` is informative next to it. |
| Consultation detail (`GET /api/consultations/{id}`) | `{source, observedAt, asOf, item: null, revisions, ...}` | 200 | Consumers use observedAt/asOf/revisions on a miss; a 404 would remove them. | Same wrapper rule: coverage metadata is still valid when the item is not. |
| Parliament catalogue entry (`GET /api/parliament/{collection}/{key}`) | `{item: null, coverage}` | 200 | Consumers display coverage even when the key is absent; a 404 would discard it. | The coverage block is the point of the wrapper and remains meaningful on a miss. |
| Statutes exact lookup (`GET /api/statutes?act=&section=`), `GET /api/changes`, `POST /api/match` | `items: []` or `matches: []` | 200 | MCP tools and list consumers treat the response as a list; a 404 would break them and the "no results" rendering. | These are query surfaces, not single-record fetches: an empty result set is a valid answer. |
| Written-question lookup (`GET /api/written-questions/{session}/{number}/{language}`) | Discriminated `state` union with `not-found` | 200 | Clients branch on `state` to render a not-found page while keeping the response schema; a 404 would break that branch and the documented OAS union. | The state is part of the payload contract and is documented as a union in the OpenAPI document. |
| Committee detail, call, document, passages, study and meeting (`GET /api/committees/{session}/{committeeId}`, `/calls/{callId}`, `/documents/{documentId}`, `/documents/{documentId}/passages`, `/studies/{studyId}`, `/meetings/{meetingId}`) | Discriminated `state` union with `not-found` | 200 | API consumers branch on `state`; the OAS documents the union. A 404 would break those branches and clients that always parse the union. | Documented state machine: the not-found state is a first-class response, not an error. |
| Workspace record (`GET /api/workspace/record`) | `{record: null}` | 200 | The Home app reader and link forms expect the object shape; a 404 would break the app flow. | Internal application route, not a public corpus lookup; it keeps the app's shape. |
| GEDS contact (`GET /api/people/{id}/contact`) | `role: null`, `contact: null`, `reachedVia: 'none'` when the person exists but has no contact | 200 (404 only when the person is absent) | Consumers render "no contact" from the same schema; a 404 would conflate a person without contact with an unknown person. | Absence of contact is not absence of the person. |
| Source-feed changes (`GET /api/gazette/changes`, `GET /api/debates/house/changes`, `GET /api/debates/senate/changes`) | Error envelope, code `RETRIEVAL_UNAVAILABLE` when the edition is unavailable; no `NOT_FOUND` | 503 | Cursor-following feed consumers retry on 503; a 404 would tell them the feed is gone and stop the retry. | An unavailable edition is a retryable coverage state, not a missing resource. |
| Unmatched path (router) | Error envelope, code `NOT_FOUND` | 404 | Standard client behaviour for an unknown URL. | There is no resource at the path at all. |

## Decision

1. **Pure single-record lookups without metadata return 404.** Gazette, Hansard,
   departmental publications, GEDS organization/person, written-question chunks,
   and (after this change) committee-scoped lists. The path identifies exactly one
   thing; if it is absent, the request failed.
2. **Wrappers keep `item: null`** for funding, consultations and parliament
   entries, because `null` is informative next to source, revision, asOf or
   coverage metadata. Replacing the wrapper with a 404 would throw away data the
   consumer can still use.
3. **Documented state machines stay.** The written-question lookup and the
   committee detail/call/document/passages/study/meeting responses keep their
   200 `state` union, which the OpenAPI documents. The state is the contract.
4. **Internal app routes stay.** `/api/workspace/record` keeps `{record: null}`
   because it is an application shape, not a corpus lookup. GEDS contact keeps
   200 for a person without contact, and source feeds keep 503 for an unavailable
   edition, for the same reason: the record or the feed may exist while the
   requested facet does not.
5. **What would break if unified further.**
   - Forcing 404 everywhere would break funding/consultations/parliament
     consumers that read coverage on a miss, the state-union clients, the
     workspace app flow, and the GEDS contact distinction.
   - Forcing 200 everywhere would break gazette/Hansard/departmental/GEDS/
     written-question-chunk clients that branch on HTTP status.
   - Forcing one shared null shape would change every wrapper, because each
     carries different metadata.

## Deliberate breaking change

Committee-scoped `studies` and `meetings` lists for an unknown committee moved
from an undocumented 200 state object to `404 NOT_FOUND` with the standard error
envelope. No consumer of the old shape was found in the repository. This is the
only shape change in this contract; every other family is unchanged.
