# Procurement programme — traceability, vendors and daily use

**Status:** discovery wave complete, 16 December 2026. Ten agents delivered documents under docs/product/procurement/. Separate from the monitoring build; respects the existing procurement M1 baseline and release gates. **No hosted calls, credentials, deployments, remote migrations, outreach or recruitment.**

**Basis:** [BRIEF.md](BRIEF.md), [PLAN.md](PLAN.md), [DECISIONS.md](DECISIONS.md), [VALIDATION.md](VALIDATION.md), [RISKS.md](RISKS.md), [VERIFICATION.md](VERIFICATION.md), [UI-SPEC.md](UI-SPEC.md), [UX-MILESTONE-1.md](UX-MILESTONE-1.md) and [RECONCILED-PLAN.md](../../RECONCILED-PLAN.md) §2.1.

## 1. Programme goal

Make CivicSignal the clearest Canadian procurement intelligence product for the capture lead, BD/GR lead, procurement analyst and supplier: what is being bought, what changed, who is involved, what connects to what, and what can still be acted on — with every fact traceable to its source.

Two headline experiences:

1. **Chains of traceability** — one procurement chain that links edition history, field-level changes, buyer/contracting-authority/end-user roles, awards, exact contract numbers, permitted disclosures, source receipts, citations, coverage and gaps. Every displayed fact can be opened to its evidence and edition; conflicts and missing links stay visible; no invented causation, legal effect or spend total.
2. **Vendor lists and supplier intelligence** — explainable supplier identities, aliases and conflicts; vendor directory, lists, saved views, watch/alerts; vendor profiles with award/contract/amendment lineage, roles, sources and freshness. No unverified parent/subsidiary/JV inference; no merged legal identities without evidence; rights and D-08 boundaries hold.

Supporting experiences: organization/pursuit dual-seat workflows, fast search and filters, dated cited briefs with corrections, public JSON/MCP parity, accessible EN/FR interfaces.

## 2. Non-negotiables carried from M1

- One chain identity: `pchain:<normalized solicitation>`; no second chain or watch model. Vendor identity is additive, never a replacement chain key.
- Three separate roles: buyer, contracting authority, end user; conflicts shown, not resolved by guessing.
- D-08 currently covers FIN-13/14/15 for public serving; FIN-16 proactive disclosure stays private validation only unless separately approved.
- No spend totals or rollups across notices/awards/history/proactive rows. Per-chain/per-award amounts only with basis and currency.
- No fabricated diffs, legal withdrawal, causation or aliases; say not observed/not connected/revision detail unavailable.
- Citations, source receipts, coverage/freshness/stale states and EN/FR coverage remain mandatory.
- V5.3 remains **BLOCKED** (G-16): do not schedule sessions, recruit, or claim validation until must-fix items 1–9 and gate preconditions (fresh hosted receipt, Appendix A chain freeze, V5.5) clear.
- No hosted actions, credentials, deployments, remote migrations, commits or pushes from the support teams. Engineering changes require a separate owned worktree/claims and CoS/EM coordination.

## 3. Team roster (10 agents)

| Team | Session | Deliverable / role |
|---|---|---|
| Delivery Manager (procurement programme) | `ses_d7fa8fa68ffef3wthrOireIVAE` | `PROGRAMME-ENGINEERING.md`; implementation queue, file ownership, worktree isolation, integration |
| Traceability & Evidence Graph | `ses_d7fa8fa62ffeQeMuQMT2nOBuQ2` | `TRACEABILITY.md`; evidence model, chain/fact/source standards, acceptance fixtures |
| Vendor Identity & Directory | `ses_d7fa8fa1dffeBwKjuK9cXrj0JH` | `VENDORS.md`; vendor IDs, aliases/conflicts, profiles, lists/watch, data rights |
| Experience & UI | `ses_d7fa8fa1bffeuWed3C1IoWzpsV` | `EXPERIENCE-V2.md`; public chain/vendor/search/watch/brief UX, mobile/accessibility/EN-FR |
| Data & Acquisition Readiness | `ses_d7fa8fa19ffe0KPTWZoQ5Why0q` | `DATA-READINESS.md`; actual fields, coverage, gaps, fixtures, acquisition priorities |
| V5.3 Validation & Quality | `ses_d7fa8fa18ffepWwDqhOOkIThyx` | `V5.3-READINESS.md`; must-fix 1–9, gates, test/QA checklist |
| API & Integration Contracts | `ses_d7fa8cda9ffeuibg31EAe0sky5` | `API-CONTRACT.md`; JSON/MCP/page parity, IDs, citations, pagination, auth boundaries |
| Commercial & Buyer Value | `ses_d7fa8cda6ffeSIfMNcDno1tTTI` | `COMMERCIAL.md`; buyer jobs, packaging hypotheses, discovery, validation plan |
| Security, Privacy & Source Rights | `ses_d7fa8cd7bffexNvAXjLVxa1k24` | `SECURITY-RIGHTS.md`; D-08/FIN-16 boundaries, tenant/public safety, audit, rights |
| Competitive Intelligence | `ses_d7fa8cd78ffeo4ROr80MvbnfdN` | `COMPETITIVE-LANDSCAPE.md`; dated competitor matrix, differentiation, proof targets |

All teams write only their named new file under `docs/product/procurement/` in this first wave; no code, test, existing plan/doc edits, hosted actions or outreach. Delivery Manager owns engineering planning only until CoS synthesizes these documents.

## 4. Workstreams and acceptance outcomes

| ID | Outcome | Acceptance evidence |
|---|---|---|
| P1 Traceability model | Every fact on chain/vendor pages maps to source receipt, edition, field and citation; amendments/corrections/conflicts/gaps visible | Contract + fixtures for 20 real chains and adversarial gaps; evidence drawer opens for every displayed fact; no fabricated diff/link |
| P2 Vendor identity and directory | Explainable supplier IDs, aliases, conflicts, lists and profiles without false merges | Fixture cases for homonyms, accents, divisions, JV, renamed vendor, unknown vendor; no merge without source; vendor list/filter accurate; no spend total |
| P3 Data and rights | Verified available fields and gaps for vendor/traceability; public/private classification | Data-readiness map with receipts; D-08 approval for any new public field; FIN-16 remains private; missing vendor fields explicitly approved or deferred |
| P4 Workflows | Fast search, saved vendor lists, pursuit/organization watch, alerts and briefs reuse one identity model | Dual-seat tasks on same chain/vendor; saved lists/watch state and brief citation agree; no duplicate identity |
| P5 API/MCP parity | Public page, JSON and MCP expose same chain/traceability/vendor facts and citations | Contract tests page vs JSON vs MCP; stable IDs, cursors, error/partial/stale states, gated boundaries |
| P6 UX quality | Clear hierarchy, fewer steps, mobile 320px, keyboard/screen reader, EN/FR, honest states | Persona acceptance in EXPERIENCE-V2; accessibility/visual checks; copy reviewed for FR |
| P7 Quality, security and V5.3 | V5.3 must-fix blockers addressed locally; no unauthorized public fields or identities | V5.3-READINESS checklist; security/rights tests; adversarial fixtures zero false yes; gates remain blocked until hosted evidence |

## 5. Waves

**Wave 0 — discovery (complete 16 Dec).** All ten agents produced their owned documents from code/docs/fixtures only.

**Wave 2 start (17 Dec):** Procurement Delivery Manager `ses_d7e5541d2ffeNkghHxO6OI0BOD` started local P-ENG1/P-ENG2 slice in isolated worktree `/Users/ladmin/.local/share/opencode/worktree/3e1c13/procurement-programme`: traceability/evidence-citation support, FIN-14 attribution/classification, refresh failure atomicity. No hosted/remote/commit/push.

**Wave 1 — synthesis and contracts.** Chief of Staff reconciles the documents into Programme backlog P-ENG items with owners, dependencies, exact schema/contract decisions, file ownership and open source-rights questions. Delivery Manager prepares an isolated procurement worktree or explicit non-overlapping claims. No remote/hosted action.

**Wave 2 — local vertical slices.**
1. Evidence/traceability object + source receipt links + fixtures, then public chain evidence drawer.
2. Vendor identity resolver and directory/list impact projection with conflict fixtures, then vendor profile.
3. Search, saved lists/watch/alerts and brief integration, using existing public/read vs gated model.
4. JSON/MCP parity and security/rights tests.
5. UX/accessibility/bilingual polish and corrections.

**Wave 3 — readiness.** Local V5.3 must-fix list and test evidence; source/rights approvals and hosted/remote release gates still need explicit user authorization. V5.3 sessions remain unscheduled.

## 6. Open data/rights questions to resolve from evidence (not assumed)

- Are supplier names present in the retained award/contract extracts and under which signed D-08 scope? Existing D2 notes the M1 award extract did not retain supplier names; do not assume vendor data until verified.
- Which stable identifiers (e.g. business number, supplier ID, contract number) are available in each source, and which are permitted for public display?
- Which vendor links (award→contract→proactive) are exact and permitted vs private-only?
- Which language fields are available in each source for EN/FR parity?
- What refresh cadence/freshness is measured for the new vendor and traceability sources?
- Which vendor directory/list views are public read vs gated account features?

## 6.1 Local implementation milestone (17 Dec)

Procurement Delivery Manager completed P-ENG1/P-ENG2 local slice in isolated worktree at `129bd2e`. Eliminated by: **148 focused tests passed across 12 files, full bun run typecheck passed, git diff --check passed**. No commit/push/hosted/remote migration/pipeline-control change.

Delivered locally:
- Versioned traceability projection linking displayed facts to citations, receipts and editions with explicit gaps where source fields/locators/derivation versions are absent; route/JSON/MCP parity.
- Licensed attribution/licence restored in public output; FIN-14 classified only from matching receipt and exact bilingual RFI/ACAN metadata, ambiguous cases fail closed; FIN-16 excluded.
- Existing chain IDs preserved; identical source rows deduplicated; unresolved collisions fail closed; multi-chain reads use one generation.
- Staged generations with additive root migration `0016_procurement_generations.sql` and atomic last-good pointer; failure-injection and restore-profile coverage; migrations 0001–0015 unchanged.

Remaining blockers: local fixture covers 15 chains not planned 20 (retained inputs unavailable); safe generation GC deferred so old generations may accumulate and `--reset` disabled pending concurrency-safe cleanup; vendor directory not implemented (supplier extraction/rights gated); V5.3 remains blocked; migration 0016 not applied remotely. Environmental: protected-state fixture test requires Bun 1.3.5 while host runs 1.4.4; frozen install worker got 403 for private CHS package (not retried, no credentials).

## 7. Discovery wave results (16 Dec)

All ten agents completed documents: [PROGRAMME-ENGINEERING](PROGRAMME-ENGINEERING.md), [TRACEABILITY](TRACEABILITY.md), [VENDORS](VENDORS.md), [EXPERIENCE-V2](EXPERIENCE-V2.md), [DATA-READINESS](DATA-READINESS.md), [V5.3-READINESS](V5.3-READINESS.md), [API-CONTRACT](API-CONTRACT.md), [COMMERCIAL](COMMERCIAL.md), [SECURITY-RIGHTS](SECURITY-RIGHTS.md) and [COMPETITIVE-LANDSCAPE](COMPETITIVE-LANDSCAPE.md).

Cross-team findings that gate implementation:

- Supplier names/stable IDs are absent from the normalized chain; raw award field `supplierLegalName` is dropped and FIN-16 is private-only. Vendor directory/identity needs an approved data/rights path before public build.
- FIN-14 citation classification and public attribution need fixes; evidence graph is absent; refresh failure atomicity is unproven.
- V5.3 remains blocked; UX/spec conflicts (record URL, time-zone copy, mobile Who/sources, stale Reviewed, ACAN protocol) need reconciliation before sessions.
- Public briefs need explicit rights/permission/revocation rules; D-08 does not cover FIN-16 or vendor pages/lists.
- Blocked hosted/legal/ops approvals remain user actions; local traceability and safety work can proceed separately under CoS authorization.

## 8. Programme decisions

- **16 Dec — Public vendor pages use FIN-15 supplier data, subject to rights review (user decision).**
  FIN-15 supplier names and verified supplier identifiers may power public vendor
  pages/lists once rights review confirms permitted use. FIN-16 remains private
  validation only. No inferred parent/subsidiary/JV links or spend totals; name-only
  matches must not merge legal identities; conflicts are visible and evidence-backed.
- **16 Dec — Vendor identity links are evidence-gated and remembered (user decision).**
  Exact verified identifiers can link automatically; name-similarity suggestions stay
  separate/unlinked until reviewed. Remember both reviewer outcomes in an append-only
  identity-decision record: "same" records the confirmed alias/link with evidence,
  reviewer, time and source so future matches reuse it; "not same" records the rejected
  pair/reason so it is not repeatedly suggested. Changes/unlinks are audited and
  reversible. No transitive or parent/JV links without evidence.
- **16 Dec — Vendor directory is public read, gated workflow (user decision).**
  Vendor search, filters, profiles, contract/award timeline and citations are public
  without an account, consistent with public procurement chains. Saved lists, notes,
  comparisons, watches, alerts, organization-wide watch and brief creation are
  account-gated. Never expose FIN-16 private data through public surfaces.
- **16 Dec — Procurement freshness uses shared source-specific model and admin settings (user decision).**
  Use declared schedule/grace and verified/late/gap/processing-delayed/not-checked
  states shared with monitoring, configured in the authenticated admin portal via
  the M19 contract. Failed refresh preserves last good materialization and labels it;
  never replace good data with partial rebuild. Remove conflicting universal 24h/36h
  thresholds. Per-row source dates and citation honesty remain.
- **16 Dec — Vendor profiles show values only on exact rights-cleared award records (user decision).**
  Show per-award amount/currency/date/basis/identifier/citation where vendor linkage
  is exact and rights are cleared. No vendor totals, averages, trends, share of spend
  or rankings; do not convert currencies; missing amounts say not stated, never zero.
  Contract history values only on exact contract-number links, otherwise "not connected".
  FIN-16 stays private. Totals may be reconsidered only after deduplication, coverage
  proofs and a new rights decision. See [VENDOR-AMOUNTS](VENDOR-AMOUNTS.md).
- **16 Dec — V5.3 capture script drops ACAN justification (user decision).**
  Validate locked M1 scope only. Reason/ACAN justification layer remains M2 with its
  own precision gate and validation; do not add it to M1 or treat a future-interest
  question as an in-scope requirement. V5.3 remains blocked until prerequisites clear.

## 9. Team working agreement

- Preserve the user's existing dirty tree and monitoring work. Do not edit files outside your owned path.
- Cite file paths and line numbers for confirmed current behavior; label target vs implemented; distinguish vendor claims from verified competitor facts.
- No external traffic/outreach unless explicitly authorized; no secrets, contacts, client data or uncontrolled personal information in records.
- Report path, key decisions, blockers and next dependencies. CoS owns the programme record and all cross-team decisions.
