# Procurement public API and integration contract

**Status:** contract proposal, written 2026-12-16. This file documents the existing public
record/MCP behavior and defines target contracts for integrations not yet exposed. It does not
change or claim implementation status. M1 remains a scoped public beta; external V5.3 validation
is open (`VERIFICATION.md`).

## 1. Boundary and contract versions

The procurement read model is shared by the public page, its JSON representation, and MCP. The
stable chain is the unit of identity; do not make a second record keyed by buyer, contracting
authority, supplier, or route. `page.contract` is currently
`civicsignal.procurement.chain.v1`. A breaking wire change requires a new contract identifier and
an explicitly versioned endpoint/tool; additive fields must not change existing meanings. Clients
should ignore unknown fields and use the contract identifier to select a decoder.

| Surface | Current status | Contract boundary |
| --- | --- | --- |
| Public record | **Implemented** at `/{lang}/record/{chainId}` in `services/home` | No sign-in. Neutral route; language is `en` or `fr`. |
| Public JSON | **Implemented** at the same route with `?format=json` | JSON serialization of `PublicProcurementChain` plus `lang`; 60-second public cache header today. |
| MCP | **Implemented** as `procurement_chain` on the existing MCP server when `PROCUREMENT_DB` is bound | One-chain read; input `chainId`, optional `language` (`en` default). API-key/auth and normal MCP usage accounting still apply. |
| Public list/search API | **Target; not implemented** | Proposed `GET /api/procurement/chains`; do not assume a live route. The home lookup is solicitation lookup, not a public catalogue API. |
| Vendor/supplier API | **Unavailable; not in M1** | No vendor profile, list, search, or vendor MCP tool. FIN-16 rows and vendor names are excluded from public serving. |
| Watch, organization watch, alerts | **Implemented in gated home routes**, not public JSON/MCP | Workspace-member state; no public read/write endpoint is promised. |
| Brief creation/artifact | **Implemented in gated home flow / public artifact route** | Creation requires workspace access; artifact at `/{lang}/brief/{briefId}` is public to anyone holding its unguessable id. |

The API Worker currently registers `procurement_chain`; there is no `src/routes/procurement.ts`
HTTP handler or procurement OpenAPI document. The public JSON is served by the Home route, not a
new API Worker route. Any future API route must continue to use `readPublicProcurementChain` (or
its successor) and the procurement licence gate, not query tables directly.

## 2. Chain identity and three organization roles

### Stable chain ID

- Canonical IDs use `pchain:<normalized-solicitation>`. Normalization is the existing
  `normalizeSolicitation` rule: trim, normalize case/spacing/punctuation, and form a stable
  lowercase key. Example: `pchain:w0107-275641`.
- Where a source has no usable solicitation, the current builder falls back to
  `pref:<normalized-reference>`. This is a fallback key for the same chain resource, not a second
  identity axis. Do not mint another ID from a department, language, award issuer, or supplier.
- URLs percent-encode the whole ID (`pchain%3Aw0107-275641`). JSON and MCP carry the decoded ID.
  Consumers must treat IDs as opaque and retain the exact returned value; normalization is for
  lookup, not client-side ID construction.
- A chain is one solicitation across editions, awards, and exact contract-number history matches.
  If a future source adds an identifier, it is evidence/alias data, not a replacement chain ID.

### Buyer, contracting authority, end user

Every chain retains exactly the existing three role concepts: `buyer`, `contracting-authority`,
and `end-user`. They are not aliases for one another. Each role contains zero or more sourced
organization claims; multiple claims remain visible when sources conflict. Missing roles are
explicitly unstated, never inferred from another role. In particular, PSPC contracting for DND
does not make PSPC the buyer.

Organization IDs must use the shared GEDS organization identity, not a procurement-only alias or
an ID derived from display name. Branch watch is provisional until the branch mapping exists. The
current organization-watch code defaults to `org:dnd`; confirm that value is a shared GEDS ID
before treating it as the durable public organization identifier.

## 3. Chain JSON and evidence payload

The current JSON body is the object returned by `readPublicProcurementChain`:

```json
{
  "page": {
    "contract": "civicsignal.procurement.chain.v1",
    "opening": "changes",
    "headline": { "en": "…", "fr": "…" },
    "actionVerdict": {}, "chain": {}, "changePanel": {}, "timeline": [],
    "money": null, "contractHistory": {}, "coverage": {}, "access": {},
    "canonical": {}, "alert": {}, "citations": []
  },
  "who": { "roles": [], "conflictCount": 0, "unstatedLabel": {} },
  "awardHistory": {},
  "coverage": {},
  "access": {},
  "lang": "en"
}
```

The example is schematic; the Zod schemas in `src/procurement/chain.ts` and
`src/procurement/view.ts` define the implemented field shapes. Keep these invariants:

- `page.chain.chainId`, `page.canonical.path`, edition/timeline citations, changes, action verdict,
  and every list/watch/brief reference identify the same chain.
- `opening` remains `changes`: action verdict first, latest change next, edition timeline after.
  A first edition has no fabricated change. If an amendment exists but no field diff can be
  derived, expose `amendment-arrived-diff-unavailable`, the edition and its citation; never invent
  a before/after value.
- Each change has stable `changeId`, `kind`, `field`, `before`, `after`, `changedAt`, `from`,
  `to`, `significance`, `provenance`, localized summary, and citation. Provenance is one of
  `buyer`, `publisher`, `our-record`; our correction is labelled as ours and cannot silently
  change the buyer's action.
- Every displayed fact that can affect action, identity, value, or change has a citation. A
  citation includes `source`, `recordId`, source URL (or receipt URL), published date where known,
  language, and a receipt with source URL, SHA-256, and observed timestamp. Source receipts also
  carry collection, byte count, and cadence where returned. A source receipt identifies the
  captured source bytes; it is not itself proof that the publisher's record is still current.
- Buyer/authority/end-user claims each carry their own citation. Conflicting claims are returned
  as separate organizations for that role and indicated by `conflict`; do not resolve by choosing
  the newest issuer or by collapsing roles.
- Value is per-chain and award-notice based only: highest cumulative `totalContractValue` per
  contract number, then distinct contracts within currency. Include the basis, amount, currency,
  contract count, and citation. No zero for an unpriced award; no currency conversion; no
  portfolio, organization, or other spend totals. Contract history is connected only on exact
  contract-number match; otherwise return `not-connected`/`outside-inventory` as applicable.
- FIN-16 proactive disclosure is not public data. Never emit its rows, vendor names, citations,
  counts, amounts, or derived totals. The current public projection may state
  `proactiveOmitted: true` and `fin16Public: false`; those are exclusion assertions, not a license
  to expose the excluded dataset. The underlying private table is not an API source.

### Bilingual behavior

Public JSON returns the bilingual source/model fields (`{ "en": …, "fr": … }`) rather than
translating facts. `lang` selects presentation labels and page copy; it does not change chain ID,
facts, citations, or source language. Keep `null` when a source has no French value. Do not fill
missing French text with a machine translation while presenting it as published text. Citation
`language` records the source's language. Both `/en/record/...` and `/fr/record/...` resolve to the
same chain and evidence. The brief page's language is presentational; whether the artifact itself
has a single authored language or bilingual title remains an open product decision in `BRIEF.md`.

## 4. Lists, search, vendors, and pagination

### Chain list/search — target, not a public endpoint today

When a public catalogue endpoint is authorized, use the existing chain/list-item schema and one
read path; do not create a second chain representation. Proposed shape:

```http
GET /api/procurement/chains?organizationId=<GEDS-ID>&stage=open&query=<text>&limit=25&cursor=<opaque>
```

Return `{ contract: "civicsignal.procurement.chain-list.v1", items, page, asOf }`. List items
reuse `chainId`, bilingual title, stage, closing date, matched roles, organizations, edition/change
counts, diff state, action verdict, per-chain money, and coverage state. Search is literal/normalized
title or solicitation matching unless a separately versioned search contract is approved; it must
not imply semantic or supplier search. `matchedRoles` names the role(s) matching the organization
filter.

The existing store accepts `organizationId`, `stage`, `limit`, and `offset` (limit clamped to
1–100) and orders deterministically. That is an internal implementation, not a public cursor
contract. Target external pagination is an opaque cursor bound to normalized filters, sort order,
and a materialization generation/snapshot. Use a stable tie-break by `chainId`; `nextCursor: null`
means exhausted. Reject malformed, tampered, expired, or filter-mismatched cursors with
`INVALID_CURSOR` and require a first-page restart. Do not promise snapshot continuity across a
materialization change; return `CURSOR_STALE` and restart rather than silently skipping or
duplicating records. Do not expose SQL offsets as durable cursors.

Current internal organization watch reads at most 100 chain IDs and renders at most 50 events;
the current list result uses `total` and `nextOffset`. Neither is an external pagination guarantee.
The organization watch API remains gated and its target continuation cursor must be scoped to the
workspace, user, organization, date window, and snapshot. Pursuit watch is a user/workspace-owned
set of chain IDs; `Reviewed` changes the unread baseline, not chain identity.

### Vendors/suppliers — unavailable until a new source decision

No public vendor/supplier resource, page, list, search, or MCP operation is defined for M1.
Supplier pages are explicitly out of M1, and the known vendor-name field resides in FIN-16
proactive rows, which are excluded from public serving. Award notices in the current public model
do not provide a reliable supplier identity. Do not infer a supplier from a contract number, title,
department, or name string; do not mint `vendorId` values from names. A future supplier contract
requires a separately signed source/licence, a verified source-published stable identifier, and
privacy/reconciliation rules before an endpoint is designed. Until those inputs exist, vendor
search is unsupported and must not return partial FIN-16-derived results.

## 5. Watch and brief integration contracts

These are account-gated home capabilities, not anonymous public API operations:

- **Pursuit watch:** associate the existing `chainId` with the authenticated workspace/user.
  Watching is idempotent from the user's perspective; unwatch removes that association only.
  Alerts are in-app only in M1. Alert entries reuse the same chain ID, action verdict, date,
  change, and citations as the public chain. `Reviewed` advances the review baseline; it does not
  edit source state.
- **Organization watch:** follows a shared organization ID (department-level DND in M1; branch
  only when mapped). Feed categories are `new`, `changed`, `planned`, `acan`, and `awarded`;
  each event carries the canonical chain ID, citation, date, and record URL. Current default is
  the last seven days. It does not return spend totals.
- **Brief creation:** authenticated workspace member selects 3–10 existing chain IDs; request
  includes title and preparer seat (`capture` or `bd-gr`) and display name. Server resolves the
  current public chain projections and freezes cited evidence into a dated artifact. The public
  response has contract `civicsignal.procurement.brief.v1`, `briefId`, `preparedAt`, `asOf`,
  access `public`, 3–10 chains and source receipts. Artifact URL is unguessable and public; treat
  the preparer name and selected chain list as intentionally public. Do not include watch state,
  workspace/user IDs, or FIN-16 data in the artifact.

The page, JSON, MCP, watch cards, and briefs must render one underlying chain identity and one
evidence graph. A public brief is a frozen selection, not a second chain record or an independently
re-entered citation set. Coverage age/state is recomputed at serve time for both chain and brief;
a previously created artifact must not stay labeled current after its evidence becomes stale.

## 6. Freshness, partial data, and error semantics

### Data states (successful response)

- `coverage.state`: `current`, `stale`, or `partial`; include `asOf`, observed source dates,
  cadence, age, stale threshold, partial-field counts/notes, and source receipts. The current
  stale threshold is 24 hours. State is based on the retained/last-good evidence, not a claim that
  a publisher was checked at that interval.
- `observation.state`: `observed` or `not-observed-in-import`. The latter means absent from this
  import only, never removed/cancelled by the buyer. It is not a partial failure by itself.
- `diffState`: `first-edition`, `available`, or
  `amendment-arrived-diff-unavailable`. A missing comparable diff is visible and cited.
- `contractHistory.state`: `available`, `partial`, `outside-inventory`, or `not-acquired`; no
  connection is not a negative claim about the contract.
- A conflicting role stays in the successful payload with both claims and an explicit conflict
  marker/caveat. An anomalous post-snapshot award date is flagged, not treated as an action date.
- Closing timestamps are returned as published. If source timezone is unstated, communicate
  `closingTimeZone: "not-stated"`; do not convert the time or imply a local timezone.

Partial or stale evidence is useful data and should not be hidden. A backend/store/licence failure
is different: fail closed with an error and do not return a truncated success that could be read
as complete. Never downgrade a licence-gate rejection to a warning.

### Target HTTP error envelope

Current Home behavior is 404 for an unknown/invalid chain and 503 for disconnected or unmigrated
store; JSON success currently has `Cache-Control: public, max-age=60`. Error bodies are not yet a
uniform JSON contract (some route failures are plain text). Target JSON errors use:

```json
{
  "error": {
    "code": "NOT_FOUND",
    "message": "Procurement chain not found.",
    "retryable": false,
    "correlationId": "…"
  }
}
```

Use stable codes: `INVALID_ARGUMENT` (400), `INVALID_CURSOR`/`CURSOR_STALE` (400),
`UNAUTHENTICATED` (401), `FORBIDDEN` (403), `NOT_FOUND` (404), `METHOD_NOT_ALLOWED` (405),
`RATE_LIMITED` (429), `NOT_ACCEPTABLE` (406), `STORE_UNAVAILABLE` (503), and
`UPSTREAM_UNAVAILABLE` (502/503). Include `Retry-After` for 429 or retryable 503 when known. Do
not disclose whether an unguessable brief ID is malformed versus absent; both are 404. Any future
`partial` response must identify omitted sources/fields and still obey the public licence gate.

MCP should return the same successful chain object as JSON, with `language` affecting only
presentation, and use normal MCP tool-error semantics for failures. The current tool throws on a
missing store/chain; exact MCP error-code mapping is not yet documented and is an integration
input to settle before advertising it as a stable error contract.

## 7. HTTP caching, versions, and rate limits

**Implemented:** public JSON response has `Cache-Control: public, max-age=60`; no procurement
ETag/conditional GET contract was found. Do not tell clients that ETags exist today.

**Target:** emit a strong ETag for the exact public representation (including language-specific
presentation and serve-time freshness state), derived from canonical response bytes or a
public-projection revision plus the fields that can change the body. `If-None-Match` may return
304 with the same cache policy. Do not derive validators from private FIN-16 rows or expose
materialization internals. A materialization generation change invalidates list cursors; only
public-content changes should invalidate the chain ETag. `Last-Modified` is not reliable until a
public projection timestamp is defined. ETags are validators, not stable resource IDs or
authorization tokens.

Public human reads are unmetered by product policy; infrastructure abuse protection may still
throttle traffic. No numeric public HTTP rate limit or `RateLimit-*` header policy is recorded in
the inspected docs/code, so clients must not assume a fixed quota. The existing MCP/API key path
uses the platform's workspace entitlement and usage accounting; the MCP server documents one
workspace unit for each successful retrieval, including empty results, while discovery and
failures consume no units. Procurement-specific quota, cost classification, 429 behavior, and
whether this tool is counted identically are not separately documented; confirm with API billing
owners before publishing numbers. On 429, clients should honor `Retry-After`, back off with jitter,
and avoid retry storms. No email/webhook delivery or external outreach is part of this contract.

## 8. Authentication and entitlement

| Operation | Boundary |
| --- | --- |
| Public chain HTML/JSON and citations | Anonymous, free read; no user/workspace state; not metered by product policy. Licence gate still runs. |
| Public brief artifact | Anonymous read by unguessable ID; intentionally forwardable. No workspace session required. |
| MCP `procurement_chain` | Existing MCP endpoint authentication/API-key entitlement applies. Public source content does not make the MCP transport anonymous or free of API usage accounting. |
| Pursuit watch, alerts, organization watch, `Reviewed` | Authenticated workspace member; records are scoped to workspace and user as applicable. Never expose another user's watch list through a public response. |
| Brief creation | Authenticated workspace member; the created artifact becomes public. Warn users at creation that its title, preparer display name, selected chains, citations, and dates are public. |
| Supplier/vendor data | Not available publicly; FIN-16 remains private validation only. No entitlement or API key may override this exclusion. |

The licence gate is mandatory even on public JSON and MCP projections. Public source scope is
FIN-13/14/15 as signed; FIN-16 is excluded. Human page access does not imply bypassing source
licensing or authorize a third-party bulk mirror.

## 9. Page / JSON / MCP parity and contract tests

Parity means the same read function and same public projection, not byte-identical transport
wrappers. For a given chain and snapshot, page, JSON, and MCP agree on: `chainId`; all three role
claims and conflicts; action verdict/deadline/caveats; latest change and diff state; ordered
editions; award value/basis/currency; coverage/freshness/partial notes; citation source IDs,
record IDs, URLs and receipts; and absence of FIN-16. Language may change presentation labels,
never facts or evidence. The page may add localized HTML; MCP may add its text summary; neither
may mutate the chain object.

Add/maintain contract tests at the existing source boundaries (tests are requested here, not
created by this documentation change):

1. Parse every public chain response with `chainPageSchema`, `whoBlockSchema`, `awardHistorySchema`,
   and `coverageViewSchema`; verify both EN and FR route output has the same ID and source facts.
2. Compare the public page's JSON projection and MCP `procurement_chain` `structuredContent`
   against one `readPublicProcurementChain` fixture result; assert parity for the fields above.
3. Use a role-conflict fixture to assert three separate roles, both claims, shared GEDS IDs, and no
   inferred buyer; verify `pchain:` IDs are identical through all surfaces and `pref:` is only the
   documented missing-solicitation fallback.
4. Assert every displayed change/role/value/action has a resolvable citation and receipt; assert
   partial source, stale snapshot, not-observed, future award-date, timezone-unstated, and
   diff-unavailable states survive JSON and MCP unchanged.
5. Seed the private FIN-16 fixture with distinctive supplier names/values. Assert they do not occur
   anywhere in public HTML, JSON, MCP text/structured content, list/search, brief artifact,
   citations, counts, or errors; assert only the exclusion flags/notice may appear.
6. Assert unknown IDs return 404, missing/unmigrated store returns 503, licence failure fails
   closed, and no error echoes SQL, source rows, credentials, or private data. When the target
   error envelope lands, assert stable codes and retryability.
7. For target list pagination, assert deterministic sort/tie-break, bounded page size, cursor
   filter/snapshot binding, tamper rejection, stale-snapshot restart, and no duplicates/skips
   within a stable snapshot. Do not test `offset` as a public cursor.
8. For public briefs, assert 3–10 existing IDs only, copied citations, public anonymous read,
   no watch/workspace/user state, and serve-time stale recomputation. For gated operations, assert
   unauthenticated access is denied/redirected and workspace/user isolation holds.
9. For target caching, assert ETag varies when public bytes/freshness state changes, 304 only on
   matching validator, and private FIN-16-only mutations never alter the public representation or
   validator.

## 10. Missing inputs before expanding the contract

- Confirm whether `org:dnd` resolves to the shared GEDS ID; populate/verify the production GEDS
  crosswalk for the seven current organization groups. No local alias table is authorized.
- Decide if/when a public chain list/search route is desired, its organization scope, allowed
  filters, snapshot guarantees, and API Worker URL. Current public lookup is by solicitation; the
  store's offset list and workspace brief's client-side search are not that API.
- Do not design supplier identifiers/endpoints until a redistributable source and stable official
  vendor identifier are approved. FIN-16 is expressly not an input.
- Specify MCP error mapping and procurement billing/rate-limit classification with API owners.
- Approve ETag/cursor behavior and numeric rate limits (if any) before promising them to clients.
- Decide brief artifact language behavior; EN-first vs bilingual remains open. Confirm any
  additional privacy/retention rule for the public preparer name.
- Define localization behavior when a source itself has no French field; preserve null and
  distinguish published translations from presentation copy.

## Reuse accountability

- **Searched:** procurement brief/decisions/plan/verification; existing chain/view/store/public
  schemas; MCP registration and API routing; Home record, watch, organization-watch, and brief
  routes.
- **Used:** existing chain ID rules, three-role identity model, Zod schemas, public licence-gated
  projection, shared GEDS identity requirement, citations/receipts, existing MCP tool, workspace
  watch/brief model, and existing public record URL.
- **Not enough:** no public HTTP list/search API, vendor API, procurement ETag/cursor/error-envelope
  contract, documented numeric public rate limit, or confirmed public supplier identity exists;
  these are explicitly marked target/unavailable rather than duplicated or implied implemented.
