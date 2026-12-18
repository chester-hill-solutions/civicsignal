# Procurement programme — engineering plan

**Status:** proposed local engineering sequence, 16 December 2026. This is a plan, not an
implementation authorization. It is subordinate to `BRIEF.md` and the current programme locks.
The existing product is a scoped public beta, not an externally validated release.

**Scope boundary:** local documentation and, only after separate ownership/approval, local code,
fixtures, and tests. No hosted calls, credentials, deployments, remote migrations, spend, outreach,
recruitment, commits, or pushes in this programme-planning scope. Do not use the monitoring changes
in the shared worktree as engineering input or copy them into an isolated procurement branch.

## 1. Purpose and non-negotiables

Extend the existing procurement path around evidence and supplier identity without forking its
chain, serving boundary, or watch behavior.

- Preserve one chain identity field/model; vendor identity is additive and never a replacement.
  `DECISIONS.md:65` specifies `pchain:<normalized solicitation>`, while the implementation also
  returns `pref:<reference>` for reference-only inputs (`src/procurement/chain.ts:492-497`). Record
  and reconcile this mismatch; do not claim every current ID is `pchain:` or create a second chain
  model.
- Preserve exactly three procurement roles: buyer, contracting authority, end user. Keep conflicts
  visible; do not infer a winner.
- D-08 public scope is FIN-13/14/15 only. FIN-16 remains private validation only. Do not expose
  FIN-16 rows, fields, citations, or derived vendor facts publicly without a new approval.
- No spend totals or cross-source rollups. No invented diffs, removals, aliases, legal effect, or
  causation. Unknown and not-observed states remain explicit.
- Citations, receipts, coverage, freshness, stale states, and EN/FR obligations remain in force.
- Supplier pages are outside M1. Any supplier directory/identity work is future, gated engineering;
  source fields, stable supplier IDs, registry matching, coverage, and rights are dependencies to
  prove, not assumptions.
- V5.3 remains **BLOCKED** until the current must-fix list and gate preconditions clear. Do not
  schedule sessions, recruit, claim validated seats, or substitute internal testers.

## 2. Verified baseline

| Area | Observed implementation or status | Evidence |
|---|---|---|
| Product state | `VERIFICATION.md` records a scoped public beta deployment on 2026-12-05, not a validated release. This local-only task did not check whether the deployment is currently live. V5.3 is blocked; do not call either seat validated. | `docs/product/procurement/VERIFICATION.md:163-167`; `docs/product/procurement/V5.3-READINESS.md:3-5` |
| Validation baseline | V5.1 and V5.2 have historical pass evidence against the retained 2026-11-29 snapshot; V5.4/V5.6 have historical passes. V5.3 is blocked, V5.5 is open, and full `validate` has unrelated scoped exceptions. None of these checks was rerun for this document revision or against a current candidate. | `docs/product/procurement/VERIFICATION.md:9-28, 63-81, 83-119, 157-167, 227-239`; `docs/product/procurement/V5.3-READINESS.md:64-70` |
| Chain and roles | The read model models chain, editions, changes, awards, roles, and coverage. The role enum has buyer, contracting authority, and end user. The current ID mismatch is `DECISIONS.md`'s pchain-only rule versus `chainIdFor`'s `pref:` reference-only fallback; current IDs are not all `pchain:`. | `DECISIONS.md:61-73`; `src/procurement/chain.ts:61-73, 232-253, 492-497`; `test/procurement-chain.test.ts:153-185` |
| Existing evidence | Root 0011 already stores source receipts and chain/edition/change/award rows, with `citation_json` on role/edition/change/award records. The D1 read model has no normalized evidence-edge table or FK graph. Link any needed facts to existing chain/record/citation/receipt identities; do not duplicate source receipts, citation IDs, or licensing models. | `migrations/0011_procurement.sql:8-17, 42-120`; `src/procurement/chain.ts:76-108, 111-143`; `src/procurement/store.ts:40-167` |
| Public boundary | The public chain reader calls the procurement licence gate, rejects FIN-16 rows/citations, and is shared by the public route and MCP. Existing routes serve neutral `/{lang}/record/{chainId}` and the signed-out solicitation lookup. | `src/procurement/public.ts:6-12, 32-58`; `services/home/app/routes.ts:4-6`; `services/home/app/routes/procurement-record.server.ts:33-40`; `services/home/app/routes/procurement-entry.server.ts:21-34` |
| Licence classification and attribution | Policies exist for FIN-13/14/15, but citations have only a generic `canadabuys-tender` source and `sourceIdForCitation` maps it to FIN-13; no FIN-14 citation classification exists. `emitPublicChainPage` calls `emitPublicProcurementItem` but discards its returned licensed item, including attribution/licence. These are public-emission gaps, not proof that the UI has no other attribution copy. | `src/procurement/chain.ts:43-49, 86-98`; `src/procurement/public.ts:22-50`; `src/procurement/licensing.ts:25-57, 130-144`; `test/licensing.test.ts:127-172`; `test/procurement-route.test.ts:101-110, 126-158` |
| JSON/MCP | `?format=json` and MCP parity are tested. The existing MCP tool is `procurement_chain`, which reads one chain by `chainId`; there is no vendor-directory/search MCP contract in the inspected implementation. | `src/mcp/procurement.ts:5-14`; `src/mcp/server.ts:93-100`; `test/procurement-route.test.ts:90-110` |
| Search and lists | `listChains` supports stage and organization filters with bounded limit/offset pagination. `findChainIdBySolicitation` resolves a normalized solicitation. Neither is vendor-name or vendor-ID search. | `src/procurement/store.ts:396-456, 461-472`; `services/home/app/routes/procurement-entry.server.ts:24-34` |
| Watch and alerts | `procurement_watches` is chainId-specific pursuit state. `procurement_events` is the append-only watch/unwatch/review ledger: watch/unwatch `entity_id` is chainId and review `entity_id` is workspaceId. Organization watch is a computed organization-to-chain view, not a separate follow table. | `migrations/0012_procurement_workspace.sql:6-33`; `migrations/0013_procurement_events.sql:1-45`; `src/procurement/workspace.ts:12-75, 50-67`; `src/procurement/store.ts:479-492`; `test/procurement-workspace.test.ts:71-193` |
| Supplier fields | M1 excludes supplier pages. D2 says the retained M1 award extract does not retain supplier names. Although the raw award schema requires `supplierLegalName`, the fixture transform, refresh mapper, award type/store, and UI omit it; `vendorName` exists only as `procurement_chain_proactive.vendor_name` in private FIN-16 rows. This proves an extraction-to-product gap, not completeness, a stable supplier ID, registry match, or permission to serve a directory. | `BRIEF.md:81-89`; `DECISIONS.md:61-88`; `scripts/federal-procurement.py:35-49`; `scripts/build-procurement-dnd-fixture.py:236-263`; `services/procurement-refresh/consolidate.ts:115-148`; `src/procurement/chain.ts:163-188, 417-446`; `src/procurement/store.ts:124-153, 299-315`; `services/home/app/procurement-chain.tsx:231-243` |
| Refresh integrity | `runRefresh` deletes all current read-model tables, including the materialization pointer, before rewriting chains. The inspected refresh tests cover success/idempotence but do not inject a mid-rebuild failure and prove preservation of the prior snapshot. | `services/procurement-refresh/worker.ts:34-38, 192-196, 198-225`; `test/procurement-refresh.test.ts:116-171, 227-292` |
| Existing tests | Focused chain, store, route/MCP parity, licensing, watch, migration/restore, and refresh tests exist. The inspected tests do not prove FIN-14 citation classification, attribution in the final public response, supplier-name retention through the pipeline, or refresh failure atomicity. | `test/procurement-chain.test.ts`; `test/licensing.test.ts:127-172`; `test/procurement-route.test.ts:101-110, 126-158`; `test/procurement-refresh.test.ts:116-171`; `test/procurement-workspace.test.ts:71-193` |
| Migration streams | Root `migrations/` currently contains procurement 0011–0013, then unrelated 0014/0015. Home auth migrations 0011–0013 are policy-file migrations; separate untracked policy-file migrations 0014–0018 are present in that directory. These are different streams. | `migrations/0011_procurement.sql`; `migrations/0012_procurement_workspace.sql`; `migrations/0013_procurement_events.sql`; `migrations/0014_parlvu_live.sql`; `migrations/0015_parlvu_event_times.sql`; `services/home/auth-migrations/0011_policy_file_structural_link.sql`–`0018_policy_file_criteria_revision.sql` |

## 3. Verified gaps and reconciliation blockers

These are observed gaps or document conflicts, not decisions made by this plan.

### UX/spec conflicts — must resolve before V5.3

| Conflict | Conflicting evidence | Required handling |
|---|---|---|
| Canonical record URL | Brief/plan lock neutral `/{lang}/record/{chainId}` and no buyer segment (`BRIEF.md:177-178`; `PLAN.md:28-29`). UX examples still use `/{lang}/procurement/{buyer}/{chainId}` and offer another short URL (`UX-MILESTONE-1.md:452, 1244, 1263`); UI spec repeats buyer-scoped path (`UI-SPEC.md:525-528`). | Keep the brief's locked route as the implementation baseline. CoS/PM must reconcile and mark stale design examples; do not implement a buyer-segment route or redirect policy by guess. |
| Time-zone copy | UX action examples append `ET` to source closing times (`UX-MILESTONE-1.md:294, 326, 473-484`). UI spec says the source time has no stated zone and explicitly says never append `ET`, `EST`, or `local` (`UI-SPEC.md:560-575`). | Preserve published source time and no-zone note. Reconcile source-time examples; distinguish system check times from source closing times. |
| Mobile Who and sources | UX puts the compact Who line/full block and sources behind disclosures (`UX-MILESTONE-1.md:1021-1034`). UI spec requires three inline role rows and an inline numbered source list (`UI-SPEC.md:1067-1068`). | CoS/PM/UX must select and publish one mobile contract. Do not silently hide roles or citations. |
| Stale `Reviewed` | UX disables `Reviewed` for stale/failed ingest (`UX-MILESTONE-1.md:203, 845`). UI spec keeps it enabled after a successful but stale check and disables it only for failed ingest (`UI-SPEC.md:579-587`). | Reconcile stale-success vs failed-ingest states and tests before V5.3. |
| ACAN justification | M1 excludes the reason block and ACAN justification (`BRIEF.md:81-91`; `UX-MILESTONE-1.md:6, 699`), but V5.3 task 4 asks the participant to state the justification (`VALIDATION.md:69-75`). | The task script conflicts with locked M1 scope. PM/CoS must correct or explicitly resolve the protocol; no implementation or session may test a reason block under this plan. |

### V5.3 and recruitment status mismatch

`BRIEF.md:193` says design-partner recruitment starts now, and the older
`VERIFICATION.md:157-161, 237` says W3 is complete and must not block on recruitment. Treat that
wording as stale/conflicting. The current authoritative status is **BLOCKED — do not schedule or
recruit**: G-16 in `docs/product/procurement/PROGRAMME.md:26-27`, the gate summary/must-fix/non-product
gate sections in `docs/product/procurement/V5.3-READINESS.md:3-25, 32-49, 72-92`, and G1–G9 in
`docs/product/procurement/v53/provisioning-checklist.md:24-43, 165-192` define the current state.
The checklist exists; do not recreate or replace it here. W3 local engineering need not wait for
recruitment, but this task authorizes no outreach, recruitment, session scheduling, hosted access,
or validation claim.

### Other engineering gaps

- The verified public evidence path is citation/receipt-based, but there is no fact-level evidence
  graph contract or persisted relationship model in the inspected `src/procurement/store.ts` schema.
  The separately owned `TRACEABILITY.md` is actively claimed by another session: do not read or edit
  its live draft. P-ENG1 must align with that approved specification before implementation.
- Vendor identity is absent from the retained award read model; supplier names are not established
  as usable product data by the existence of a source-column alias. Raw acquisition requires the
  name column, but the current transform-to-UI path drops it. Stable source IDs, registry matching,
  completeness, and rights remain unproven dependencies (`scripts/federal-procurement.py:35-49`;
  `scripts/build-procurement-dnd-fixture.py:236-263`;
  `services/procurement-refresh/consolidate.ts:115-148`;
  `src/procurement/chain.ts:163-188, 417-446`;
  `services/home/app/procurement-chain.tsx:231-243`).
- There is no vendor directory/profile, vendor-linked search, vendor watch/alert contract, or
  corresponding procurement fixture/test set in the inspected paths.
- Public source classification currently has no FIN-14 citation kind, and the public emitter drops
  the licence helper's returned attribution/licence object. Add route/JSON/MCP contract tests for
  exact source classification and visible attribution before expanding public fields or claiming
  V5.3 readiness (`src/procurement/public.ts:22-50`; `src/procurement/licensing.ts:130-144`).
- Refresh failure atomicity is unproven: tables and the last-good pointer are deleted before rewrite,
  and the focused refresh tests do not inject a failure during that phase. Treat preservation of the
  prior materialization as a local data-integrity gate before adding new data families; do not run a
  hosted refresh (`services/procurement-refresh/worker.ts:34-38, 192-225`;
  `test/procurement-refresh.test.ts:116-171`).
- `chainIdFor`'s reference-only `pref:` fallback conflicts with the programme's one-chain identity
  lock. Do not expand it or silently migrate IDs; send the handling decision to CoS/EM.
- The V5.3 must-fix list and gates are already recorded in
  `docs/product/procurement/V5.3-READINESS.md:32-49, 72-92` and
  `docs/product/procurement/v53/provisioning-checklist.md:24-43`. Re-check applicable product items
  on the exact candidate; item 9 legal/ops approvals, G1 fresh hosted receipt, G2 frozen Appendix A
  chain set, G3 threshold attestation, external staging/access/accounts, and V5.5 remain separate
  gates. None can be cleared by this documentation-only, local-only task.

## 4. Proposed engineering workstreams

All work below is future work, requires an isolated worktree and file claims, and remains local
until separate approvals. Dependencies are ordered; a later workstream cannot waive an earlier
stop condition.

| ID | Outcome and scope | Candidate ownership | Depends on / acceptance evidence | Stop condition |
|---|---|---|---|---|
| **P-ENG1 — Traceability evidence graph** | Define a fact-to-source contract that connects displayed values to the existing chain, receipt, record/edition, and citation; retain provenance, corrections, conflicts, coverage, and unavailable states. Reuse the current citation and procurement licence paths; do not duplicate them. Add a persisted fact/evidence relationship only if the owned traceability spec and fixtures prove the existing relationships insufficient. | `src/procurement/chain.ts`, `store.ts`, `public.ts`, `licensing.ts`, and focused tests/fixtures; any new migration only after root-stream allocation. Align with separately owned `TRACEABILITY.md`; this plan does not claim or inspect it. | Approved traceability contract; field-to-evidence map for 20 retained chains plus synthetic missing-receipt, partial-import, conflicting-source, correction, and diff-unavailable cases. Add local route/JSON/MCP tests for FIN-13/14/15 source classification and final-response attribution/licence; preserve FIN-16 exclusion. Inject a mid-rebuild D1 failure and prove the prior complete snapshot remains usable or the public read fails closed. | Stop on missing/ambiguous receipt, unapproved public source/field, FIN-16 dependency, unresolved `pchain`/`pref` policy, missing visible attribution, wrong FIN-14 classification, partial/empty prior snapshot after failure, unclaimed root migration, or unavailable approved `TRACEABILITY.md` contract. |
| **P-ENG2 — Vendor/supplier identity and directory** | Future, gated identity and directory engineering. First prove per-source supplier fields, stable IDs, ID coverage, exact registry matching, bilingual fields, and permitted use. Model source-backed aliases/conflicts as evidence; leave homonyms, unknowns, and unsupported parent/JV relationships unresolved. Do not add spend rollups or turn vendors into chain keys or procurement roles. | After proof: procurement source adapter/materializer, `services/procurement-refresh/consolidate.ts`, an owned procurement identity module, and fixtures/tests. Do not repurpose GEDS government-organization resolution as supplier identity. | P-ENG1 contract; local source-field inventory and receipts; written source/rights classification; synthetic homonym, accents, division, JV, renamed supplier, and unknown cases. Acceptance: no false merge, every shown identity has its source ID/match basis and citation, unknowns remain unknown, and no supplier value leaks from FIN-16. | Stop if source IDs/registry match cannot be proven, a name-only merge is proposed, PII appears, source/field rights are unclear, or a proposed directory needs an unapproved public surface. |
| **P-ENG3 — Vendor-linked search, watch, alerts, and API/MCP** | Add search to the existing procurement store/API Worker and MCP surfaces; project verified vendor matches onto the same chain IDs. Do not fork a Worker. Keep current `procurement_watches` pursuit rows and the one append-only `procurement_events` action ledger. Default to a vendor view filtered over watched chains. If PM/CoS approves persisted vendor-follow semantics, propose an explicit `entity_kind` in the existing event ledger—never a `procurement_vendor_watches` table or separate alert/review model—and keep resulting alerts linked to existing chainIds. | `src/procurement/store.ts`, `workspace.ts`, `events.ts`, existing workspace routes, `src/mcp/procurement.ts` / MCP registry after its owner claim, focused tests. Any shared shell/gate/registry edits require a separate owner and serial integration. | P-ENG2 passes; approved API and follow semantics; tests for exact/ambiguous vendor filters, pagination, stale/partial/empty/error states, same-chain identity and page/JSON/MCP parity. If entity kind changes, test migration/backfill, existing chain-watch compatibility, no duplicate alert, and no duplicate/shifted review baseline. | Stop if scope semantics lack CoS/PM approval, if any new watch table/model or separate alert/review baseline is proposed, or if vendor results cannot map to existing chainIds. Also stop on unapproved public fields, FIN-16, inconsistent citations, or a new worker/database without product approval. |
| **P-ENG4 — UX integration and V5.3 local readiness** | Resolve the five UX conflicts above through CoS/PM/UX; apply one approved EN/FR, mobile, accessibility, and failure-state contract. Complete local test/evidence preparation only. V5.3 remains blocked until every current gate clears. | Procurement-owned route/UI/CSS and tests only after spec reconciliation; avoid shared Home shell, middleware, environment, and workspace files unless claimed by their current owner. | P-ENG1–3 contracts as applicable; reconciled UX decisions; local route/component tests, 320px and desktop EN/FR renders, keyboard/assistive checks, and current must-fix checklist. Re-check applicable items 1–8 on the exact clean candidate (readiness prioritizes 1–3, 5, and 7); obtain item 9 legal/ops approvals; satisfy G1 fresh hosted receipt, G2 Appendix A freeze, G3 threshold attestation, external staging/access/accounts and all remaining G1–G9 provisioning gates; keep V5.5 separate. These external/user-owned gates cannot be satisfied in this task. No user study or external evidence is produced locally. | Stop on unresolved product choice, any false “yes”, source-timezone invention, missing citation/role, privacy/licence failure, unapproved copy, stale candidate evidence, or any open V5.3 gate. Never relabel a blocked gate as passed. |

## 5. Ordered milestones and gates

| Order | Milestone | Acceptance evidence | Stop / escalation |
|---|---|---|---|
| **0** | Reconcile authority and isolate work | CoS/PM confirm the locked route, ACAN scope, mobile Who/sources, timezone grammar, `Reviewed` states, V5.3 gate/recruitment wording, and canonical chain-ID exception handling. P-ENG1 aligns with the released/approved traceability spec. Engineering has a clean isolated worktree and claims. | Any unresolved product or UX choice; no access to the separately owned traceability draft; no clean base or unclaimed shared file. No code starts. |
| **1** | P-ENG1 evidence contract and data-integrity gate | Approved field-to-receipt/record/citation mapping; exact FIN-13/14/15 mapping; attribution present in final public response; fixture plan; and local injected-failure test proving the previous refresh snapshot survives or public reads fail closed. Identify which existing paths suffice and each proven gap. Any justified schema change is additive and allocated in the root stream. | No claim that all facts are traceable until tests prove it. Stop on rights, source, chain-ID, attribution, FIN-14, partial-rebuild, spec, or migration ambiguity. |
| **2** | P-ENG2 supplier data and identity proof | Local source schema/receipt inventory; source-ID and registry-match evidence; permitted-field record; conflict fixtures with zero false merges; explicit unknown state. | No supplier directory/profile implementation from names alone. Stop if source IDs, licensing, or coverage are not proven. |
| **3** | P-ENG3 integration | Search and vendor-linked feeds resolve to the existing chain ID; one watch/event/alert contract; gated-state and public page/JSON/MCP parity tests pass; no second chain/watch model. | Stop on duplicate identity, duplicate watch state, public/gated mismatch, FIN-16 leakage, or unavailable shared-file ownership. |
| **4** | P-ENG4 local UX and readiness | Reconciled specs; local test results and EN/FR/320px/desktop/accessibility evidence; re-check applicable must-fix 1–8 on the exact candidate; record item 9 legal/ops status; checklist status for G1–G9, candidate evidence, external staging/accounts, threshold freeze, and separate V5.5. V5.3-READINESS and the provisioning checklist remain authoritative. | Any unresolved conflict or product failure keeps V5.3 blocked. G1 hosted receipt, G2 chain freeze, G3 threshold attestation, item 9, external access/accounts, and V5.5 cannot be cleared here. No external sessions or recruitment in this scope. |
| **5** | Hosted/release and external V5.3 (separate authorization) | Only after exact-candidate re-checks, item 9 legal/ops approvals, G1 fresh hosted receipt, G2 frozen Appendix A chain set, G3 threshold attestation, other applicable G1–G9 provisioning gates, external staging authorization/accounts, the external cohort, and separate V5.5 release decision/user authorization. | This plan authorizes none of these actions and cannot satisfy them. Stop without explicit authorization or if any gate is not clear. |

## 6. Schema, migration, API and safety contracts

### Schema and migration sequence

- Keep procurement objects in the existing `procurement_*` tables and `idx_procurement_*` indexes.
  Extend existing receipt/citation/edition relationships where they satisfy the approved evidence
  contract; add only verified missing relationships. Preserve D-08 checks and restore isolation.
- Root/shared D1 stream currently ends at `migrations/0015_parlvu_event_times.sql`. Any future
  procurement migration must be a **new root migration numbered 0016 or later**, allocated with
  the root migration owner immediately before implementation. Do not edit/rewrite migrations
  0011–0015; do not reserve a final number in this planning document.
- `services/home/auth-migrations/` is a separate policy-file/auth stream. Its visible untracked
  0014–0018 files do **not** make the root procurement stream 0019. Do not edit, renumber, or
  reformat those files. If a change genuinely needs that stream, coordinate with its owner and
  claim the affected Home migration separately.
- Every new D1 migration must be additive, locally round-trip tested, namespace-checked, covered by
  migration-direction and restore-boundary tests, and must not make corpus restore paths drop or
  alter procurement objects. Never apply remotely in this local programme.

### Route, JSON, MCP, access

- Existing canonical public record route is neutral `/{lang}/record/{chainId}`; public read and
  citations remain unauthenticated, while watch/alerts and brief creation remain gated.
- Continue to use the single public read/licence boundary (`readPublicProcurementChain`,
  `emitPublicChainPage`, `emitPublicProcurementItems`) for every public response. Preserve
  FIN-13/14/15 only, retrieval date/source URL/attribution, and zero FIN-16 public output.
- Keep HTTP JSON and MCP values structurally aligned with the public page: same canonical `chainId`,
  evidence/citations, freshness and partial/unavailable states. Add no public vendor route or MCP
  tool until source rights, route shape, access class, pagination/error contract, and PM/CoS
  decisions are approved.
- `procurement_watches` currently represents chainId-specific pursuit watches. The append-only
  `procurement_events` ledger records watch/unwatch/review; organization watch is computed from
  organization-to-chain relations. By default, vendor views filter existing watched chains. Any
  persisted vendor-follow scope is a CoS/PM product gate. If approved, extend the event ledger with
  an explicit entity kind using a new, allocated root `migrations/0016+` migration; preserve current
  chain events and distinguish workspace review events based on existing action/entity semantics.
  Vendor-follow events may select chains, but every resulting alert remains linked to an existing
  chainId. Test migration/backfill, old chain-watch compatibility, no duplicate alerts, and no
  duplicate/shifted review baseline. Do not add `procurement_vendor_watches` or a second
  alert/review model.

## 7. Ownership, isolation, and monitoring conflicts

| Surface | Proposed owner rule |
|---|---|
| Evidence graph and procurement store | P-ENG1 owns only procurement source/model/store/test files after claims. Coordinate migration claims with the root D1 owner. Do not edit the separately claimed `docs/product/procurement/TRACEABILITY.md`. |
| Supplier acquisition and identity | P-ENG2 owns its new procurement-specific code/fixtures only after source and rights proof. `scripts/federal-procurement.py`, materializer, refresh consolidation, and GEDS fixtures are existing surfaces: claim each before any change. |
| Workspace, API and MCP | P-ENG3 may own procurement-specific modules/contracts. `src/index.ts` is dirty monitoring work and an MCP/tool-registry integration boundary: do not inspect or edit it; coordinate a claim and serialize registry integration with its owner. Dirty Home files—`services/home/app/env.server.ts`, `services/home/app/gates.server.ts`, `services/home/app/routes/workspace-files.tsx`, `services/home/app/routes/workspace-scope.tsx`, and `services/home/app/workspace-gazette.server.ts`—must not be inspected or edited. Any required Home environment, gate, workspace, or shared `services/home/app/routes.ts` route-registry integration must be separately claimed and serialized. |
| UX integration | P-ENG4 owns procurement components/CSS and their tests after spec approval. Do not edit shared app styles or workspace components without their owner. |
| Monitoring work | Current shared tree has unrelated dirty monitoring/policy-file work, including `src/index.ts`, the Home files named above, many `src/web/policy-*` and `test/policy-*` files, related docs/tests, and `services/home/auth-migrations/0014`–`0018`. Do not inspect or edit them; preserve them without incidental formatting or cleanup. The Home auth migration stream is separate from root `migrations/`; any auth-stream work needs its own owner/claim and serialized integration. |

Before implementation, select a clean committed base containing the intended procurement baseline
and create a dedicated procurement worktree; do not branch from or copy the shared dirty tree.
Claim each file before editing. Keep route/tool registry, Home gate/environment, and either
migration stream as explicit integration boundaries; do not edit them in parallel with monitoring.
If ownership overlaps, stop and coordinate rather than force a claim. This document-only task did
not create a worktree or run code/tests.

## 8. Product failures vs environmental blockers

| Classification | Examples and response |
|---|---|
| Product/engineering failure | False vendor merge; unsupported ID match; missing or wrong citation; invented diff/removal/cause; wrong role; false “yes”; FIN-16/PII leak; public/gated mismatch; second chain/watch model; unresolved UX conflict. Fix or stop the affected workstream; never call these environmental. |
| Environmental/release blocker | Fresh hosted receipt, authorized external staging/accounts, external cohort access, release authorization, or remote migration/deploy permission is unavailable. Report as blocked, do not replace external evidence with internal users, and do not claim V5.3. |
| Unrelated validation exception | Verification records protected-state and endpoint-discovery full-suite failures from another workstream (`VERIFICATION.md:227-239`). Keep ownership separate; do not claim full validation green or expand this procurement plan to repair monitoring/policy-file code. |
| Local-tree contamination | Shared monitoring changes can affect clean-checkout/typecheck evidence. Use the isolated worktree; do not “fix” or carry over unrelated dirty files. |

## 9. Searched / Used / Not enough

- **Searched:** procurement brief/plan/decisions/risks/validation/verification/UI/UX docs; the current
  procurement programme; `src/procurement`, Home procurement routes, MCP boundary, procurement
  refresh/materializer, both migration directories and adjacent migration lists, procurement tests
  and fixtures, and supplier acquisition scripts. Also considered the supplied CHS package review
  of `@chester-hill-solutions/sparkshop-database/src/traceability.ts` and inspected local CHS
  dependency-vendoring utilities.
- **Used:** plan to extend CivicSignal's existing chain, citation/receipt, edition/change, procurement
  licence/emission path, D1 namespace/restore guards, and gated watch/event ledger. CivicSignal
  uses `@chester-hill-solutions/corpus`'s `CorpusPolicy` type in `src/procurement/licensing.ts` and
  vendors it under `vendor/@chester-hill-solutions/corpus`; preserve CivicSignal's existing policy
  and emission path, not a duplicated citation/license model or persistence layer. No code, tests,
  dependency, or package were added by this planning document.
- **Not enough:** `sparkshop-database` traceability models physical inventory movement/batch/serial
  data on Postgres/Drizzle and is not a storage layer for CivicSignal's procurement evidence graph;
  that domain and Cloudflare D1 contract are not enough to justify extending it. Do not extend it
  for procurement. `scripts/lib/vendor-source.ts`,
  `scripts/vendor-corpus.ts`, and `scripts/check-vendor.ts` are CHS dependency-vendoring and
  provenance utilities, not government supplier data. `scripts/federal-procurement.py` recognizes
  a supplier legal-name source column, but M1 does not retain supplier names and no stable supplier
  ID or registry match is established. These are not enough to ship a directory; prove the data,
  identity, coverage, and rights first. No package/dependency addition is proposed.
