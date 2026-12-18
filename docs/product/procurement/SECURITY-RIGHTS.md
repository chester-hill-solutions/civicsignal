# Procurement security, privacy & source rights

**Scope:** source review of the procurement brief, decisions, risks, reconnaissance, verification,
licence register, access/licensing/store modules, home workspace/public routes, MCP reader, and
migrations 0011–0013. This is a local-only review; no hosted service, secret, credential file,
external source, or user account was accessed. It is not a legal opinion or a claim that deployment
controls have been independently verified.

## Decision summary

- **Public traceability records:** D-08 authorizes public read, citations, excerpts and redistribution
  of facts from FIN-13/14/15, subject to attribution, source URL, retrieval date, bilingual
  availability, correction rules, and no implication of official status. The live code path for
  public chain pages calls the procurement licensing boundary.
- **FIN-16:** not signed by D-08; private validation only. No public page, citation, source receipt,
  coverage row, vendor list or vendor page may expose it. The source includes `buyer_name` names,
  email addresses and telephone numbers. No public FIN-16 use until a row-level privacy/rights
  review and a new explicit sign-off.
- **Vendor features:** supplier identity is out of M1 and absent from the CanadaBuys chain extract.
  No vendor directory, ranking, vendor watch or organization/vendor spend rollup is approved by the
  reviewed M1 decisions. A future vendor surface needs its own source/field scope, rights review,
  privacy review and release approval; FIN-15 sign-off is not a blanket authorization for every
  derived vendor product.
- **No spend totals:** D9 and the brief prohibit portfolio, organization and DND totals. Show only
  the documented per-chain award-notice value and basis; do not sum award notices, contract history
  and proactive disclosure together.

## Classification and boundaries

These are operational handling labels for this feature; the reviewed documents do not establish a
formal organization-wide classification taxonomy.

| Data | Handling | Confirmed boundary |
| --- | --- | --- |
| FIN-13/14/15 public notice, amendment, award and eligible exact-match contract-history facts; source receipts and citations | **Public — approved scope, with conditions** | Public chain HTML/JSON and MCP share `readPublicProcurementChain` / `emitPublicChainPage`. D-08 is signed for these sources only. A source may be public without every field or every derived use being approved. |
| FIN-16 proactive-disclosure material, including vendor names/values/descriptions and source-side contact columns | **Restricted — private validation only** | `PROCUREMENT_POLICIES` marks FIN-16 `private-only`, `signedAt: null`; public chain emission rejects proactive rows/citations. The modelled proactive table stores vendor/business fields, not the source's `buyer_name` contact field. The source archive itself contains personal contact data and must not be copied into public fixtures or responses. |
| Workspace/user IDs, pursuit watches, alert/review history, selected chains, and brief creation metadata | **Private — commercial intent / workspace data** | Watch rows and events include workspace and user IDs. Pursuit selection can reveal bid interest. These remain private even when the referenced procurement records are public. |
| Published brief (title, prepared-by name/seat, selected chain facts/citations, dates) | **Public once created** | Creation is behind workspace membership; the resulting URL is intentionally readable without a session. Treat the ID as a bearer link, not an access-control permission. Names and titles are user-entered and become public. |
| Future vendor list/page and its watch or saved-list membership | **Not approved / not in M1** | Supplier names are not retained in the M1 award chain extract. Any future list also exposes a customer's commercial interests and needs separate access and publication rules. |

The procurement read model and FIN-16 table share the existing `civicsignal` D1 binding (per
`VERIFICATION.md`); that is storage co-location, not a privacy boundary. The repository's restore
audit covers its reviewed restore/migration paths, but does not prove provider-side isolation or
prevent an operator from running out-of-band SQL. Do not equate “not emitted by this route” with
“isolated from every application, operator, backup or log.”

## Rights and publication conditions

1. D-08 is recorded as signed by the product owner on 2026-12-04 for FIN-13, FIN-14 and FIN-15 under
   the Open Government Licence – Canada. Preserve the attribution string, source URL and retrieval
   date on each public record/brief. State that CivicSignal is not the official version and do not
   imply Government of Canada endorsement.
2. The signed scope allows public read/citation/excerpt and redistribution of facts, not resale of
   the raw export as a competing dataset. The register also requires correction/removal language:
   an item missing from a partial import is “not observed in this import”, not “removed by the
   buyer”. Label our own corrections as `our-record` and do not let them silently change the action
   verdict.
3. Keep the FIN-13/14/15 source/licence record and TypeScript policy in sync. The current policy
   requires attribution, retrieval date and a source link. Contract-history claims must be limited
   to exact contract-number matches and labelled partial/outside-inventory where appropriate; the
   retained DND replay found no consolidated-history match for 688 DND award notices.
4. FIN-16 is excluded even though its register row names the same licence. The missing D-08 scope,
   presence of contact fields, and unresolved field-level review are separate blockers. A licence
   label alone does not approve every field, linkage, vendor directory, ranking, or commercial
   compilation.
5. Before any vendor surface: identify the actual publisher/package and fields used; verify rights
   for that export and any embedded third-party material; document purpose, permitted reuse,
   attribution, correction/removal, retention and privacy controls; obtain source-owner/product
   owner/legal approval and record a new dated scope. Do not infer this approval from M1's public
   procurement route or from a supplier appearing in another public source.

## PII and business-contact hygiene

- Exclude `buyer_name`, email, phone and all other contact fields from public records, lists,
  citations, coverage, search indexes, fixtures and test snapshots. The M1 proactive table has
  `vendor_name` and value/description fields but no `buyer_name` column; continue enforcing that
  at ingestion, not just at rendering.
- Treat a named vendor that may be a sole proprietor, an individual's name, or a one-person
  business as potentially identifying until screened. A business name is not automatically
  non-personal data.
- Brief `title` and `preparedBy.name` are user-supplied and displayed publicly. Give a clear
  pre-publish warning, avoid defaulting to a real person's name, and reject or discourage contact
  details, client-confidential details and secrets. Do not put workspace IDs, user IDs, account
  email, watch contents or internal notes in the artifact.
- Keep FIN-16 source archives and derived validation rows out of public fixtures and ordinary
  developer diagnostics. Restrict access to the private validation path and avoid logging row
  payloads or contact values.

## Tenant access, RBAC and public IDs

**Confirmed code behavior:** workspace routes are nested under workspace auth/scope middleware.
`workspaceScopeMiddleware` resolves an authenticated member with workspace `read` access; route
handlers take `workspaceId` and `userId` from that trusted gate rather than the form. Watch rows
are keyed by `(workspace_id, user_id, chain_id)`, and review events are queried by workspace and
user. Brief rows retain their creating workspace/user, while the public reader intentionally looks
up a brief by ID without a session. Public chain pages are unauthenticated by design.

**Permission gap / approval needed:** procurement handlers do not apply a procurement-specific
role/permission check. Their scope middleware asks for workspace read access; watch/unwatch/review
actions and brief creation then proceed for that member. No route-level `requireWorkspaceRole` or
distinct “publish brief” permission is present. Decide and enforce a role matrix before treating
workspace membership as authorization for commercially sensitive vendor lists, shared watches or
public publication. At minimum distinguish personal watch management, organization/vendor-list
read, list management, brief creation, and public brief publish/revoke. Define whether `viewer` may
write personal state or create a public artifact; do not silently inherit this behavior for vendor
data.

**Brief links:** `createCitedBrief` defaults to `crypto.randomUUID().toLowerCase()` and stores the
creator association; a public route serves the artifact by ID without authentication. The route
does not check ownership, expiry or revocation, and migrations 0012–0013 have no revoke/status
field or public revoke endpoint. A random ID reduces guessing; it does not make a shared brief
private, stop onward forwarding, or revoke copies. Add a server-side revoke/tombstone path, owner
authorization, expiry/retention choice, and cache invalidation (the public brief route currently
uses a 60-second public cache) before promising revocation. The older R20 note that ID generation
was not built is superseded by the current UUID generation; the revocation gap remains.

**Required isolation tests:** use two dummy workspaces and users to prove no cross-workspace or
cross-user watch, event, brief-management or vendor-list read/write; prove membership removal and
role changes take effect; and prove public access is limited to intentionally published artifacts.
Do not pass caller-controlled workspace/user IDs into data access. Keep the public brief's bearer
link exception explicit and test that a revoked/expired link returns no artifact.

## Audit, logging and retention

Migration 0013 and `src/procurement/events.ts` record watch, unwatch and review with workspace,
user, entity and UTC-second timestamp. The review baseline is derived from the latest review event.
Brief creation is represented by the brief row's workspace/user and preparation time, not by an
event in `procurement_events`; no revoke event exists. The reviewed migrations define no TTL,
retention, account-deletion cascade or workspace-deletion cleanup policy. Do not claim that
unwatching deletes the action history.

Before release, name an owner and document purpose, access, retention, deletion and backup behavior
for watches, events, briefs and private FIN-16 data. Minimize event payloads; do not log source rows,
contact fields, brief contents or authentication tokens. Define how account/workspace removal,
brief revocation and legal hold affect primary rows, replicas/backups and caches. Test that policy
with synthetic fixtures; retain only the audit evidence the approved schedule requires.

## Untrusted source text and citation URLs

Treat source text, descriptions, organization/vendor names and URLs as untrusted input. The public
emission schema requires an HTTPS URL, attribution and a retrieval date, and validates structured
fields; the chain page renders text through React rather than injecting source HTML. However, the
URL check has no publisher-host allow-list, and the general citation schema accepts a URL without
constraining its protocol. More importantly, the public brief route reads a stored brief directly;
brief construction copies edition/award citations but does not call the procurement emission gate.
This does not show that current brief data leaks FIN-16, but it means the route does not independently
re-enforce the D-11 boundary.

**Required gate:** validate every public chain, JSON/MCP and brief emission against source ID,
licence, attribution, retrieval date and approved publisher URL policy. Require HTTPS and an
approved host (and reject credentials, unexpected ports, control characters and unsafe redirects);
do not fetch citation URLs server-side. Keep source strings as text, not HTML. Add malicious-input
tests for HTML/script-like text and `javascript:`, `data:`, plain HTTP, user-info, deceptive
subdomains and unapproved HTTPS hosts across every public serializer and page. Confirm safe React
rendering and that no public output contains hidden FIN-16 fields or contact data.

## Vendor identity and collision risk

Supplier identity is explicitly out of M1: the award-chain extractor does not retain
`supplierLegalName`. The private proactive model has a vendor-name field, but that is not a
canonical vendor identity. Do not build pages or lists by fuzzy name matching. Names can be
homonyms, trading names, translated variants, subsidiaries, joint ventures or sole proprietors.
Require a sourced stable supplier identifier where available, provenance and effective dates,
human review for ambiguous matches, and a visible unresolved/conflict state. Do not merge a vendor
with a buyer, contracting authority or end user.

The current procurement identity model itself records 16 issuer-name variants and three real role
conflicts. The chain key is normalized solicitation, not issuer; placeholder solicitations are
excluded, but duplicate solicitation numbers can still collide (R17). Use the shared GEDS
organization ID for government entities, keep buyer/contracting authority/end-user separate, and
show conflicts rather than choosing a winner. Apply equivalent collision controls before adding
supplier identity; do not copy the provisional fixture crosswalk into production.

## Required tests and release blockers

1. **D-08 / D-11 boundary:** assert FIN-13/14/15 attribution, source URL and retrieval date on every
   public surface; assert no FIN-16 row, citation, receipt, coverage field, `buyer_name`, email,
   phone or proactive value in HTML, JSON, MCP, brief, cache or future vendor endpoints. The chain
   route and licence unit tests exist; add explicit public-brief emission tests because that route
   currently reads stored artifacts directly.
2. **No totals:** regression tests for no portfolio/organization/DND sum and no cross-source sum;
   preserve per-chain currency and basis only. Test public list/search and briefs as well as record
   pages.
3. **RBAC / tenant separation:** test the approved role matrix for viewer/member/admin/owner,
   user/workspace scoping, unauthorized writes, membership revocation, and the separation between
   private vendor lists and public records. Resolve the current read-only-scope versus write-action
   behavior before launch of any shared/vendor feature.
4. **Brief publication lifecycle:** test secure server-generated IDs, no caller-selected IDs,
   pre-publish PII warning/handling, authenticated owner revoke, public 404 after revoke/expiry,
   and cache invalidation. State that forwarded copies cannot be recalled.
5. **Source integrity / identity / privacy lifecycle:** hostile text and URL tests; vendor homonym
   and duplicate-key tests; contact-field exclusion at ingest; and retention/deletion tests for
   watches, events, briefs and FIN-16 validation data.

**Release blockers:** no vendor page/list/watch until new scope and rights/privacy approval; no
public FIN-16 use until D-08 is extended and PII review passes; no claim that public brief links are
revocable until an implementation and test exist; no vendor-list RBAC release until the role matrix
is enforced; no public serializer is considered covered until briefs receive the same policy gate
as chain pages. These are approvals and required controls, not findings that the existing beta has
already disclosed FIN-16 or crossed a tenant boundary.
