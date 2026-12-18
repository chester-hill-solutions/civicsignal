# CivicSignal — reconciled plan (single current plan)

**Status:** pre-alpha until a release is stated. **Reconciled:** 2026-12-07.
**This document supersedes** docs/PLAN.md, docs/MASTER.md, and docs/BLOCKERS.md
as the current plan. Those three, plus docs/V1-RELEASE.md, remain the evidence
ledger and historical record; do not edit them to change the plan — change this
document, then cite the dated evidence that settles each item.

It reconciles, without dropping findings:

- docs/PLAN.md — phases, gates MP-01…MP-06, decisions D-01…D-08, invariants 1–14.
- docs/MASTER.md (reconciled 2026-12-04) — current position, known defects, the
  2026-11-29 assessment reconciliation, work items N-01…N-06.
- docs/BLOCKERS.md (2026-12-04) — publisher/hosted-acquisition and gate blockers.
- docs/PIPELINE-INVENTORY.md (snapshot 2026-12-03) — the 113-family census.
- docs/V1-EVALUATION.md — D-01/D-02 bars and procedure.
- docs/product/procurement/BRIEF.md + PLAN.md + VALIDATION.md, and
  docs/AURION-FRAME.md — the procurement product line (BRIEF controls).
- docs/STRUCTURAL-LINKS.md, docs/SEARCH-RELATED-PLAN.md, and
  docs/evidence/2026-12-05/ — workspace link/search-related work and UAT.
- Two independent assessments of this tree: a code-only evaluation and a
  documents-centred evaluation (2026-12-05/06). Findings that postdate the
  2026-12-04 reconciliation are marked **new** and carry gap IDs G-01… .

Nothing here creates deployment, source, generation, acquisition, pricing, or
production approval. Local checks do not prove hosted behaviour; a manual
Workflow run does not prove scheduled first publication.

---

## 1. Purpose and audience

CivicSignal is a policy research and monitoring platform for policy analysts,
political staffers, and government-relations teams (CONTEXT.md).

The staffer job, per policy file: **what changed, whether it requires action,
and what can be cited** — following bills and regulatory developments, what
members said and how they voted, the related law and news, how a federal
institution interpreted its mandate, delivered a program, spent funds, and
responded to findings, with their own notes and cited briefs on the same file.

Domain language (CONTEXT.md): source record, member, sitting, Hansard speech,
committee intervention, bill, subject of debate, bill mention, workspace note,
policy file, brief.

## 2. Product intent — what it is aiming to become

**Monitoring execution (2026-12-16):** [Daily federal monitoring desk](MONITORING-STRATEGY.md)
is the active local G-12 work order. Within §10 item 15, address trust, durable
monitoring and journey friction (M01–M18) before scheduled delivery, then expanded
AI and onboarding. All route-changing product choices are locked in the strategy's
§11; [JOURNEYS](product/monitoring/JOURNEYS.md) and [FRICTION](product/monitoring/FRICTION.md)
are the product map. Other work and release gates stand. See the delivery record
for owners and evidence.

**Long-term:** an affordable Canadian policy research and monitoring service.
**Build order is backend-first:** AI agents are the primary clients and do
research for staffers/policy teams through HTTP and MCP; customer applications
and the CivicSignal front end use the same API. Define backend contracts
before the corresponding interface. Release the federal foundation first,
test the staffer workflow with real files, then build monitoring and the
front end on that foundation.

| Phase | Aim | Entry | Exit evidence |
|---|---|---|---|
| **1 — Close the v1 release** | Federal statutes/regulations only: exact + semantic retrieval EN/FR, BYOK chat, change feed, MCP, corpus operations, production migration preserving auth/usage/vectors | (active) | MP-01…MP-06 accepted on one exact candidate; D-01 and D-02 pass |
| **2 — Test external demand** | Small external cohort (teams already using an app/agent for federal policy research) completes one recurring task; measure task success, citation accuracy, time-to-useful-result, repeat use | Phase 1 qualifies; D-06 selects audience/task/name/window/stop criteria | Explicit decision: continue a repeatable use, change audience/task, or stop. Manual pilot provisioning is acceptable before this; no published price is required |
| **3 — Qualify the API for agents** | Typed schemas, HTTP/MCP parity, stable IDs, direct retrieval, compact cursor pages, machine-readable coverage states, ranking/match evidence | Pilot identifies a repeatable job | An external team's agent discovers the right operation and returns a brief citing source records, handles a coverage gap and a resumed search |
| **4 — Parliamentary & regulatory monitoring** | The 113-family federal publication programme: bills, both chambers' debates/Journals/votes, committees, Gazette, consultations, funding, departmental publications, procurement, GEDS directory — served from one API surface | Per-source D-08 licence/use decisions | Each family judged on records retained, languages paired, identities reconciled, citations verified, freshness observed — not on v1 gates |
| **5 — Staffer front end** | Workspaces, policy files, deterministic feed + reader, flags/notes, saved evidence, cited briefs (human / human-framed / AI-draft-reviewed), watches, calendar, guided onboarding, daily digest | Public API supports the core staffer workflow end to end | A staffer uses one real policy file over a complete sitting week; scheduled checks and team delivery work |

Deferred, explicitly not v1: news/GDELT, provincial law and riding/municipal/
regional filters, tone/geography, point-in-time/historical law, OAuth,
self-serve key issuance, prepaid checkout, published unit price, external web
answers, hosted OpenCode harness, portal/widgets, commercial bulk licences,
public dataset distribution. The Policorner wire keeps its own brand/accounts.

### 2.1 Procurement product line (inside Phase 4, raced ahead)

A distinct line in the same repo/data layer — not a fork. Legislative product:
"what was said or enacted." Procurement product: "what is being bought, what
changed, and can I still act." **They index the purchase; we index the change**
(BRIEF controls; AURION-FRAME's "index the reason" is the M2 layer).
**Procurement programme (16 Dec 2026):** [PROGRAMME.md](product/procurement/PROGRAMME.md)
is the active local programme for chains of traceability, vendor lists and daily use,
with ten coordinated agents. It preserves the M1 identity, D-08, no-spend-total and
V5.3-blocked gates; no hosted or release authority is implied.

- **Wedge:** DND defence procurement (AURION reports DND $36.97B / 5,059 chains;
  retained replay 4,795 DND-involved chains — quote AURION numbers as AURION's).
- **Seats (equal in M1):** capture/proposal lead at a mid-size Canadian defence
  supplier; BD/government-relations lead tracking DND buying.
- **M1 (built, beta live 2026-12-05, deployed 4ed79a1):** public read-only
  DND chain page, change-first (action verdict → latest change → field diff →
  amendment timeline), three-role Who block (buyer / contracting authority /
  end user), award history per chain, gated pursuit + organization watches
  with in-app alerts, dated cited brief at a public URL, thin DND list/search,
  citations EN/FR, coverage/freshness with visible "stale" and
  "amendment arrived, diff unavailable" states. FIN-16 proactive disclosure
  never leaves the private-validation path; no spend totals ever.
- **Validation (BLOCKED 2026-12-07; must-fix product items landed 2026-12-07):** V5.3 both-seat falsification gate —
  ≥5 completed users per seat across ≥4 firms, thresholds frozen before
  session one (docs/product/procurement/VALIDATION.md). Preconditions V5.1
  (20-chain CanadaBuys side-by-side) and V5.2 (six adversarial chains) done
  per BRIEF; V5.5 release decision after V5.3. Internal testers cannot
  substitute.
  **BLOCKED, not merely unrun:** PM/UX review (board note
  2026-12-07T05:25:58Z, notes.md:229) found V5.3 NOT runnable today; the V5.3
  packet update is docs/decisions/2026-12-07-V5.3-session-scheduling.md.
  MUST-FIX before sessions:
  1. External sign-in path + correct copy. **DECIDED (staging-only password auth) and WIRED:** staging home v22 3e449847 with APP_PASSWORD_AUTH=on (PR 109 evidence docs/evidence/2026-12-07/staging-password-auth.md); production stays Google staff-only at v14 ba7b61ab. External participant accounts still need operator provisioning (item 9).
  2. **DONE** (PR 104, 96a542a): return to the same anchor after sign-in.
  3. **DONE** (PR 106, e1933f6): remove-from-watch UI, record→ledger link, procurement in workspace nav.
  4. **DONE as the minimal honest option** (PR 112, 5ddcc74): public solicitation lookup at bare /procurement, Procurement back link, dead-end sign-in link removed.
  5. **DONE** (PR 106, migration 0013 procurement_events): event logging for watch/unwatch/review + second-resolution Reviewed baseline.
  6. **DONE** (recorded in docs/decisions/2026-12-07-V5.3-session-scheduling.md): completed/active user, dropouts, intent-to-treat, habit-bar reconciliation.
  7. **DONE** (PR 107, 38dff46): brief artifact trust.
  8. **DONE** (PR 107): brief form search/filter, selected count, inline 3-10 validation.
  9. **REMAINS user/legal:** consent/NDA, recording tool, evidence store, staging URL, provisioning, participant one-pager.
  **V5.3 remains BLOCKED.** All must-fix PRODUCT items are landed
  (2026-12-07). The remaining blockers are item 9 legal/ops, the two
  provisioning gates (first fresh hosted receipt and Appendix A chain freeze),
  and the screenshot credentials/environment. Do not schedule V5.3 until
  those clear. Session lead is PM ses_db6c681ddffdAnqzGC7Xm7hmxh; the
  provisioning operator comes from the normal team job.
  **CoS brief 2026-12-07:** V5.3 stays BLOCKED; only item-9 drafts are
  prepared this wave (consent note, participant one-pager, evidence-store
  plan, provisioning checklist); legal sign-off is user-owned.
  **Auth decision 2026-12-07 (CoS, notes.md:235; wired):** staging-only
  password auth for the V5.3 cohort, per checklist item 8. Staging home v22
  is 3e449847 with APP_PASSWORD_AUTH=on (PR 109 evidence
  docs/evidence/2026-12-07/staging-password-auth.md). Production stays Google
  staff-only at v14 ba7b61ab. External participant accounts still need
  operator provisioning (item 9). Magic link remains the fallback only if the
  user later rejects password auth.
  **Screenshot record 2026-12-07:** the GR re-shoot (PR 113, 0456ce7) re-shot
  frame 10 only; 29 frames are retained history pending a fresh preview
  session/credentials and a candidate preview deploy (cf BOS skew).
- **M2 (deferred, not in M1):** reason/context block (ACAN justification,
  planned procurement, funding, committee, Hansard, statute), supplier pages,
  spend rollups, signal cards, lobbying, all other organizations, email/push.

### 2.2 Workspace search-related (preview, boundaried)

A separate, labelled semantic action over the bounded preview corpus only
(committee 45-1 + Hansard 45-1 excerpts). It is **never merged** into the
trusted deterministic feed, its relevance groups, or flags. Canonical contract
(decided here to close plan/code drift, G-13): GET /api/workspace/related with
question, termEn, termFr, language, limit — the implemented contract —
returning mode:"semantic-related", trusted:false, excerpt-only results,
coverage states, and the matched query. The older POST/items sketch in
SEARCH-RELATED-PLAN is superseded. Index: civicsignal-preview-related-gemma
(768d, Workers AI @cf/google/embeddinggemma-2, template queries). Status:
full index built 2026-12-05 (363,787 vectors); quality limitation in G-13.

## 3. Current position (measured 2026-12-05/06; refreshed 2026-12-07)

Four distinct states — do not treat one as another:

| State | What it is | Corpus / coverage | Status |
|---|---|---|---|
| Live public API | Pre-alpha smoke for agents at api.civicsignal.chesterhillsolutions.ca | 855cdfc6 (2026-11-16), parser statutes-v2, 277,666 rows; **only statutes-canada queryable**, other 17 sources disabled (deliberate v1 scope) | Available; **not a release**; no D-01/D-02 result on this revision. Manifest retrieval object implemented locally, **not yet in live manifest** |
| v1 serving candidate | Isolated staging, hybrid policy vectorize:hybrid-scope-evidence-v2 | 855cdfc6 | Retained candidate; **D-01 failed on record** (below); not sequenced first |
| Phase 4 previews | Local + private staging HTTP APIs (Hansard, committees, Gazette, bills, consultations, funding, GEDS, departmental publications, written questions, parliament catalogue) | Source-specific; main Worker enables only COMMITTEE_CORPUS_PREVIEW + HANSARD_PREVIEW; others 501 unless their flag is on | **Disabled in live manifest**; hosted serving gated per-source by D-08 |
| Workspace preview | Policy-file workspace (preview API + stage committee DB + 45-1 Hansard excerpt store, search-only full-text index) | Deterministic ranked feed, flags, excerpt reader; structural links implemented preview-only; semantic-related separate/untrusted | Preview; not production, not full-text serving |
| Procurement beta | Public read-only DND chain record + gated watches/brief (Sec. 2.1) | FIN-13/14/15 only; snapshot 2026-11-29, pages show stale | **Live beta 2026-12-05, unvalidated** — V5.3/V5.5 open (G-16) |

Measured tree (dirty — see G-14): typecheck passes all 5 configs; lint 0 errors /
1,265 warnings; default test run 2,922 passed / 5 failed / 285 skipped;
CIVICSIGNAL_WORKERD_TESTS=1 run 3,049 passed / 129 failed / 34 skipped
(127 from G-01, 1 from G-02, 1 flaky-under-load). CI (Basic) runs typecheck +
inventory check + 51 smoke tests only (G-03). Billing/corpus/inventory invariant
checks pass (corpus export checks skipped — no local dist/ export present).
Usage-ledger runtime proof passes locally (12 concurrent same-operation = 1 unit;
20 competing for 3 = 3 accepted; failed work releases its unit).

Pipeline estate (doc snapshot 2026-12-03, evidence receipts spot-checked):
**113 families — 68 scheduled, 4 scheduled-pending, 37 local, 4 blocked**;
54 P1 (2 blocked, 4 local at snapshot). Admin configures freshness checks for
77/113 (72 runner families + 4 combined-daily + LAW-01 serving); 36 have no
runner (28 not-monitored, 8 local-only). Acquisition is ahead of serving:
hosted citation serving, bilingual completeness, historical backfill, and D-08
each have separate evidence per family row.

Publications worker deployed 2026-12-07 as version
7d855274-bf32-4cfd-a740-eee434179b1e carrying 8524d32 (GC InfoBase
absent-resource degradation, declared 301 handling, unparsable Ethics
cards; board 2026-12-07T00:29:54Z). Native receipts come from the next
scheduled batch, so serving is deployed but not yet receipted.

## 4. Scorecard (subjective /10; before = code-only, after = against this intent)

| Category | Before | After | Movement |
|---|---:|---:|---|
| Feature set (vs phased intent) | 6 | 6 | Disabled sources = deliberate scope; pipeline receipts real. Offset by unvalidated new surfaces and absent Phase-5 delivery/onboarding |
| Market competitiveness (intended pilot segment) | 4 | 5 | Wedge vs CanLII metadata-API / OpenParliament / LEGISinfo is clearer than vs Lexis/Westlaw. Capped: demand unmeasured (D-06), no price |
| Correctness / reliability | 5 | 4 | D-01 measured fail, D-02 closed incomplete (7/8), MP-02 PASS 2026-12-07, G-01 regression |
| Testing | 6 | 5 | Rigorous local gates; CI covers 51/3,212 tests and cannot see G-01/G-02 |
| Architecture / maintainability | 4 | 5 | Sprawl acknowledged with a consolidation plan (Sec. 9); failure domains deliberate. Still 29 configs, 3 shapes |
| Privacy & licensing | 7 | 8 | D-08 register + FIN-16 fail-closed + excerpt-only previews. Held back by G-15 |
| Staffer usability (Phase 5) | Unrated | 4 | Grounded UAT: truthful feed, but cannot answer deadline/week-change for the test file |
| Release readiness (MP-01…06) | Unrated | 2 | MP-02 closed 2026-12-07; MP-01/03–06 open; D-01 Fail |
| Pipeline programme | Unrated | 6 | 68/113 scheduled with receipts; publisher blockers + serving lag |
| Demand validation | Unrated | 1 | D-06 decided cold-start (no users yet) but unrun; V5.3 unrun. Decisions recorded 2026-12-06 do not substitute for cohort evidence |

## 5. Invariants (unchanged from PLAN; binding on all phases)

1. Run on Cloudflare (API, pipeline, D1, R2, Vectorize, encoder container).
   Bun/Postgres is a portability reference only — PLATFORM.md is historical.
2. Preserve the 768-dimension encoder index, pinned artifact, templates, ordering.
3. Separate exact citations from search: resolve named provisions structurally;
   a nearby provision cannot replace a missing exact one.
4. Language is identity: EN/FR rows have distinct IDs; filter before selection.
5. Qualify search-policy changes: Jev/vector-floor baseline; hybrid must pass D-01.
6. Version semantic changes; bind caches/snapshots to source, parser, language,
   decision contracts; retain immutable historical artifacts.
7. Reuse CHS packages (auth, auth-d1, api-billing, corpus emission); extend in
   place, never fork a parallel CHS implementation.
8. Authorization is independent of corpus rollback: AUTH_DB, current keys/billing,
   original usage namespace survive any corpus restore.
9. Preserve uncertain outcomes: a lost usage ack can coexist with a committed unit;
   retain operationId + month for reconciliation.
10. Separate faults from refusals: provider errors, unsupported coverage, and
    successful empty results require distinct evidence (and billing treatment).
11. Keep evidence claims narrow (see header).
12. Serve every source from one API surface: one Worker, one key, one manifest,
    one normalized record shape, one feed endpoint. Clients never bind per-source DBs.
13. Gate every feature server-side (stable feature key, plan entitlement, flag/price
    in middleware). UI gating is presentation only.
14. Licence policies govern emission per corpus; a new source needs its own terms
    check, policy tests, and D-08 decision before hosted serving.

## 6. Gate and decision register

### 6.1 Release gates MP-01…MP-06 (MP-02 closed 2026-12-07; the rest open)

| Gate | State | Blocking evidence | Next check |
|---|---|---|---|
| MP-01 Exact candidate | Open | Packet rebinds 565e283 (2026-12-07): 3 met / 7 unmet / 0 unknown; bundle pin holds (262020 / 4d9fed5c); validate green locally; staging identity readback recorded 2026-12-07: snapshot Worker v16 fbf61fcf-f894-4dd7-8b2b-c7818f167da9, module 262020 / 4d9fed5c, MATCHING the local bundle; operator naming and clean-Linux receipt open (docs/evidence/2026-12-07/mp03-d01-readiness.md) | Clean-Linux CI readback; operator/credentials/window naming; committed staging config; calendar and Workflow readback |
| MP-02 Scheduled first publication | **PASS/Closed (2026-12-07)** | None for the gate. Evidence: board note 2026-12-07T04:26:44Z and gate-closure note 2026-12-07T04:26:50Z (detail below). Separate product finding, not MP-02 status: tracked verifier CLI refuses the new packet on November bundle pin drift, 0 operations (board 04:26:44Z). | Merge the docs-only evidence branch (worker/mp02-auth-fresh-attempt, commit 5979d67, base c754678) on green checks (board 2026-12-07T04:36:12Z); fix pin drift separately |
| MP-03 Serving acceptance | Open | D-01 fail (capped rerun 2026-12-07 on 3ad4037: EN 20/24, p95 8.81 s; PR 129), D-02 closed incomplete (7/8), 3× 502 (local fallback done; hosted rerun open), benchmark missing. Named causes #134/#136 addressed on 565e283; latency remains environmental | No further hosted D-01 rerun until latency normalizes AND a fresh ceiling is approved (CoS 2026-12-07T15:01:25Z, notes.md:258) |
| MP-04 Production acquisition | Open | Writer authorities (D-04), common maintenance interval, authenticated capture, exact schema/sequence facts | Name writers; agree interval; capture consistently |
| MP-05 Protected copy & rollback | Open | No production-derived hosted copy/switch/rollback proof; local mechanism now broken by G-01 | Fix G-01, then MP-04 capture → hosted copy → rollback rehearsal |
| MP-06 Final release | Open | Requires MP-02/03/05 acceptance + D-05 review of the exact packet | — |

**MP-02 evidence (2026-12-07T04:26:44Z board note; gate closure 04:26:50Z):**
authenticated fresh MP-02 attempt on worker ses_db1a1eb70ffeko5UuaSDYFW97u;
summary commit 5979d67caa4d39e97428b815dce80e0cd4501331; base
c75467821ae9a701646c852a1ece26b7ac9549a2 = PR 95 merge; scheduled 04:10Z cron;
238/238 artifacts; 389760843 bytes; manifest SHA-256
43fdb9961b0980769552df1993e106beba8f3a354ecf9bd3fbd11091ea25ba34 exactly;
verifier core PASS 240 operations; cleanup receipts disarmed; final read
calendar-empty; canonical 44627 bytes hash-identical; starts_enabled 0.
Snapshot auth fix PR 95 merged at c75467821ae9a701646c852a1ece26b7ac9549a2 on
2026-12-07T02:35:20Z (GITHUB_TOKEN declared; authenticated head read; board
2026-12-07T02:35:37Z). The tracked-verifier November bundle pin drift refusal
(0 operations) is a separate product finding and is not fixed by this plan.

### 6.2 Decisions D-01…D-08

| ID | Decision | State |
|---|---|---|
| D-01 Retrieval quality | **Fail.** Bar: ≥22/24 correct-in-top-5 **per language**, ≤1 false refusal and ≤1 accepted-without-gold per language, 0/8 unsupported accepted per language, all requests complete, completed-client p95 ≤8s at concurrency 1 and 4, freshness ≤24h observed head / ≤7d approved ancestor. 2026-12-07 capped rerun on candidate 3ad4037 (PR 129 merged c1e1b08; serving API v16 6ef66daa; evidence docs/evidence/2026-12-07/d01-capped-rerun.md; board note 2026-12-07T14:15:00Z, notes.md:255): **EN Top-5 20/24 FAIL (bar 22/24), FR 24/24**, unsupported 0/8 both, false refusals 3 EN / 0 FR, accepted-without-gold 1 EN / 0 FR, errors 0, missing 0, holdout 64/64, completed p95 **8.81 s** (over the 8 s reference; formal c1/c4 p95 unmeasured), benchmark **not run** (stop rule), calibration 20/20 valid after offline revalidation (candidate 0.61857 not applied), spend 90/135 relay attempts / 84 billable units, no 429, $5 cap not exceeded (dollar figure not exposed; unitPriceUsd null), temp eval key revoked. **Verdict FAIL.** Analysis (board 2026-12-07T14:15:00Z): the calibration provenance fix is eval-harness correctness and changes ZERO holdout decisions (0.61857 vs deployed 0.62 = identical confusion matrix); the EN misses are 3 scope/evidence false refusals + 1 accepted-without-gold from an evidence timeout; latency is systemic (interpretation ~53%, evidence ~40%, both LLM stages ~2x Dec-6, 4 requests at the 5 s cap); the Dec-6 22/24 was exactly at bar and is not a stable baseline. **Latency note 2026-12-07:** the p95 failure (8.81 s) is ENVIRONMENTAL - provider/platform shift, all stages roughly 2x (interpretation 2.43x, evidence 2.10x, rows 1.73x, lexical 1.81x) with identical model constants; a future D-01 hosted rerun is justified only when latency normalizes AND a fresh ceiling is approved by the user (docs/evidence/2026-12-07/latency-timeout-analysis.md, PR 132; CoS 2026-12-07T15:01:25Z, notes.md:258). Earlier run on candidate 5857a9c @ commit 79f5c54 (artifacts under civicsignal-d01/dist/evaluation/d01-2026-12-06 hashes match the evidence doc; board note 2026-12-07 D-01 denominator resolution, notes.md:222): **EN 22/24 (exactly at bar), FR 24/24**, unsupported 0/8 both, errors 0, missing 0, p95 3.665s @ c1 / 3.495s @ c4, freshness same-revision observed 0.07h; holdout 64/64 cases complete (cumulative 128/128 cap), benchmark 92 attempts complete (2 levels × [2 warm-up + 44 measured], cap 4000), calibration **0/20 not run**, relay 159/160 reserved vs the 131-attempt reviewed packet → overall **Fail** on completeness: docs/V1-EVALUATION.md:392 requires calibration with valid evidence and no calibration report exists. Redaction follow-up f0f54a054eb3d64ce679bd5ef6f3a08f11e4aa20 on parent 79f5c54 cleared the merge hold (coordination_state 17:04:53Z; board 17:04:53Z); no rerun. Earlier hybrid run: EN 20/24, FR 23/24, unsupported 0/8 both, accepted-without-gold 1 EN / 0 FR, errors 3/64, holdout p95 6.14s completed (within bar), benchmark not run. Vector-floor fallback alone: EN 17/24, FR 15/24 (fail). Overall 43/48 is **not** a pass. Live revision unmeasured. The live deployment is a smoke surface, not the MP candidate: pilot agents must not be qualified against live quality (Sec. 12). | **CoS decision 2026-12-07 (board 2026-12-07T14:15:00Z, notes.md:255): no further hosted D-01 rerun until a named cause is addressed; a future rerun proposal must name the addressed cause and a fresh ceiling.** **2026-12-07 update:** named causes addressed - #134 unique-containment scope, #136 evidence-timeout refusal + deterministic decoding + scope source (board 15:35:22Z, notes.md:260); rerun only when latency normalizes AND a fresh ceiling is approved (CoS 15:01:25Z, notes.md:258). MP-03 stays OPEN. |
| D-02 Chat claims | **Closed incomplete (7 of 8 reviewed).** 8 bilingual cases preregistered (src/eval/data/v1-chat-claim-cases.json); 7 captured/reviewed with product-owner verdicts (federal EN/FR, territorial EN/FR, ferry EN/FR, recaptured election EN); FR election remains a product failure (HTTP 502, upstream 200, validationCode no-links on two authorized attempts; coordination_state 2026-12-06T17:51:20Z). Prompt fix PR 90 merged 8f329f64 at 2026-12-06T18:18:29Z with no recapture in that slice (board 18:18:42Z). Checker ready=false (reviewedCases 0). Full rerun packet deferred to a fresh budget decision (board 18:10:55Z). Runtime evidence contract is issue #4 (owner decision pending). | Full rerun decision packet + independent review; issue #4 contract. **CoS working decision 2026-12-07 (CoS brief, notes.md:247; Q5 measurements notes.md:233):** Option B is the working direction — MIN 40 exact-excerpt binding; typed HTTP 200 refusal for claim-support failures; 502 kept for URL/markdown/provider failures; internal telemetry first; cite-only first (B) with D advisory for open/metadata-only answers. Implemented **flag-gated; refusal is NOT the default**. Independent review and the full 8-case capture remain open |
| D-03 Operation budgets | Open — finite windows/budgets per hosted operation not yet approved | Approve per operation before execution |
| D-04 Writer authorities | Open — blocks MP-04/MP-05 | Name production writers + maintenance interval. **CoS working decision 2026-12-07:** monthly fixed UTC window, 4 h cap, after one timed rehearsal; role table kept; naming people is user-owned |
| D-05 Release review | Open — blocks MP-06 | Review complete evidence + switch/rollback candidate |
| D-06 Audience/demand | Open — blocks Phase 2; also owns public name, window, stop criteria | Select cohort + recurring task; confirm name. **CoS working direction 2026-12-07:** A/T1/W2/S1; pilot materials prepared; recruitment and cohort are user-owned |
| D-07 Usage contract | Open — unit/retry/reconciliation confirmation blocks Phase 3 qualification. Current behaviour (implemented + tested): 1 unit per successful retrieval incl. empty results; failures/discovery free; uncertain:true + operationId on lost ack | Confirm or amend explicitly |
| D-08 Source use | **Partly signed:** FIN-13/14/15 signed 2026-12-04; FIN-16 excluded (private validation only). All other Phase-4 sources need per-source history/cadence/bilingual/permitted-use decisions before hosted serving | Record each in LICENCE-REGISTER.md |

### 6.3 Citation/accessibility work N-01…N-06 (from the 2026-11-29 assessment)

All **done locally** (MASTER implementation status; corroborated by current tests):
N-01 subsection labels resolve to parent section (49(2) → 49, label retained);
N-02 curated-alias title resolution against the 5,198-title production fixture
(no single-common-word matches; provincial/unknown → typed refusal);
N-03 citation acceptance across brief/statutes/chat/MCP (numeric, decimal,
subsection, nested, shorthand, bilingual, repealed, placeholder, missing);
N-04 manifest retrieval object (mode/policy/reranker) — local only, deploy pending;
N-05 Bun 1.3.5 pin guard in validate (opt-in warning env for exploration);
N-06 placeholder/repealed/missing status cases. Residual admitted limits: bare
ranges ("5 to 7") and mixed explicit/bare questions may resolve one label instead
of refusing; province name beside an exact federal title is not rejected.
Provider-failure failover (MP-03 local): hybrid falls back to one vector-floor
trace; invalid quotes/infra failures still error. **None of this closes D-01** —
the hosted holdout/benchmark rerun is the open item.

## 7. Gap register (unified; G-IDs are new unless a doc ID is given)

| ID | Gap | Evidence | Severity / acceptance |
|---|---|---|---|
| **G-01** (new) | **DONE on main 2026-12-06 (f3c2e9d, PR #60): profiles through 0012, cap 128, 318/318 protected tests on pinned Bun 1.3.5.** Original: | Protected-state schema admission rejects current-schema sources. Profiles/digests stop at migration 0009 (scripts/lib/protected-state-schema.ts:12; protected-state-schema-assets.json); fixtures and the production-shaped DB apply 0011/0012. Probe: all-migrations DB has 11 extra procurement tables vs through-0009. 127 test failures across protected-state suites. scripts/verify-procurement-restore-audit.ts already knows the 0011/12 set — the pins were not updated with the Dec-04/05 procurement migrations | Add 0011/0012 profiles+digests (or admit superset-of-0009 explicitly), rebuild fixtures, full protected suites green on pinned Bun. Blocks MP-05 |
| **G-02** (new) | **DONE on main 2026-12-06 (4a996f4, PR #60).** Original: | Discovery advertises workspace endpoints during an open publication (feed at HEAD; related/record in dirty tree) while corpus reads 503. retrievalEndpoints gates workspace endpoints on authReady only (src/routes/capabilities.ts). test/endpoints.test.ts:1708 fails | Gate workspace endpoints on publication state like statute endpoints; add related/record to the same test. Blocks Phase-3 discovery trust |
| **G-03** | **Partly resolved 2026-12-06: full validate recorded on PR head (3140 passed/1 failed/34 skipped, Bun 1.3.5); policy-saved-briefs flake CONFIRMED (5s timeout under load, isolated passes); check:lint-ratchet red on 5 pre-existing shadcn identities, identical on clean main — disposition is EM decision 1 in Sec. 14.** Original: | CI runs 51 smoke tests by design; full validate ( incl. CIVICSIGNAL_WORKERD_TESTS=1 ) runs only in Workers Builds / locally, with no recorded run on the current tree — so G-01/G-02 are CI-invisible. Also flaky-under-load: policy-saved-briefs failed once in full workerd run, passes isolated (hypothesis: load/timing; unconfirmed) | Record a full validate run on the exact candidate (and consider running the workerd suite in CI); rerun policy-saved-briefs under validate config to confirm/refute flake |
| **G-04** | MP-02 PASSED 2026-12-07 (authenticated fresh attempt; evidence in 6.1, board 2026-12-07T04:26:44Z). Tracked verifier November bundle pin drift remains a separate open finding (0 operations; same note) | Merge evidence branch 5979d67 on green checks; fix pin drift separately |
| **G-05** | D-01 fail + benchmark missing + live revision unmeasured (see 6.2). The 8.81 s p95 failure is ENVIRONMENTAL - provider/platform shift, all stages ~2x with identical model constants (docs/evidence/2026-12-07/latency-timeout-analysis.md, PR 132) | Capped staging rerun done 2026-12-07 on 3ad4037 (EN 20/24, p95 8.81 s; PR 129). No further hosted rerun until latency normalizes AND a fresh ceiling is approved by the user (CoS 2026-12-07T15:01:25Z, notes.md:258) |
| **G-06** | D-02 open; chat factual-support contract undecided (issue #4) | 8-case capture + independent review; decide runtime validator scope inside successful-usage boundary |
| **G-07** | MP-04/MP-05 production proof absent (D-04 writers/interval unnamed) | Consistent capture → protected copy → authorization-preserving rollback rehearsal |
| **G-08** | D-06/Phase 2 demand untested; no cohort, price, name, stop criteria | D-06 decision + pilot with measured task success/repeat use |
| **G-09** | D-08 serving lag: acquisition ≫ lawful hosted serving for Phase-4 sources; news licence URL unresolved (dormant until activation) | Per-source D-08 rows signed before serving flags on |
| **G-10** | Publisher blockers (external but programme-critical): PAR-11 petitions (challenge page), PAR-12 House directories/studies (hosted 403; one PROC study 404 in both languages), PAR-13 House calls (403, last-good retained), LAW-10 tribunals (challenge + CIRB privacy removals), REG-09 lobbying (403), FIN-07 CIHR (incomplete TLS chain; hosted trust store unconfirmed), REG-11 (403 index), REG-26 (zero case IDs), GOV-24 captures (rate-limited), REG-02 originals 49–50/72 per language, REG-10 CRTC originals 403, LAW-08 full treaty paging 500, ECCC 6 works NRCan 202, GOV-09 38 link failures, DAT-04 CCDSS route gone, DAT-05 bulk HYDAT needs separate lane. PAR-14 works around House 403 via a private iMac lane (verified: 220 sources, 105 bilingual pairs, 2026-12-03) — effective but violates the "Cloudflare owns unattended processing, Mac offline" principle | Per-family next route in PIPELINE-INVENTORY/BLOCKERS; keep last-good archives; never weaken TLS/publisher terms to force a route |
| **G-11** | Control plane partially landed, acceptance unmet; **verified-partial 2026-12-07** (board note 2026-12-07 W5 G-11 audit, notes.md:219). Landed per board Dec-06 (EM worktree, main 879c5db; **not present in this tree at 7d9704c** — branch reconciliation is EM Wave-1 task 1): pipeline-control registry (97 jobs) + shadow scheduler deployed starts_enabled=0, run-ledger D1 schema. **Top gap: observed occurrences are never reconciled.** reconcileDue IS called (services/pipeline-control/tick.ts:162) but selects only status=starting AND start_result=none; observed is terminal, so observed rows are never compared with real instances; without CF_API_TOKEN/CF_ACCOUNT_ID every starting row settles to observed 'unreachable' (tick.ts:142-150, worker.ts:19). **Cron ownership NOT VERIFIED:** pipeline-control owns only its own */5 tick; no script_name bindings in services configs; **26 triggers across 17 configs (measured at c754678, 2026-12-07)**. Other gaps: Admin reads a different truth (R2 pointers) with exact-instance GET for only 3 collections — no screen joins expected→workflow→receipt→serving→verdict+next-action; ledger has service/reason_code/next_action/policy_version/instance_id/status/receipt_key but cron records only the first cron for multi-cron jobs (MED) and expected_at stores epoch ms only (LOW); receipt/coverage/serving/verdict never populated in shadow; heartbeats have no external dead-man check; pipeline-control validation missing from the validate chain; deploy entrypoint partial (3 projects); wrangler commands still present in package.json/services/pipeline-control despite the cf-only rule; base image unconsumed; duplicated container layers. **Verified wired:** Gazette/Parliament/Hansard collections.json drift validation in validate. Required occurrence row: expected_at (UTC+local) + admitted_at + policy_version → disposition (not-due/claimed/observed-not-started-by-policy/skipped-single-flight/missing-confirmed-by-exact-GET/unreachable-unknown) → workflow → receipt/coverage → serving → verdict + next_action (owner, runbook, backfill allowed?) | Fix the observed-never-reconciled path first (compare terminal observed rows to real instances; keep unreachable distinct); then PLAN acceptance: one query = every expected occurrence + outcome; degraded family visible without enumeration; per-service image/limits/logs retained. Standing policy (CoS, 2026-12-07): wrangler→cf migration is incremental, never big-bang — one service per change, only when that service is touched for other work, and only where cf has an equivalent for what the script does; there is no 29-service migration project (this supersedes the "one project (29 services)" wording in Sec. 9 and P2 item 14). Migration state: services/pipeline-control/migrations/0005_cron_ownership.sql and 0006_heartbeat_owner.sql are committed to origin/main but not applied to stage D1 (no deploy was allowed); they must be applied at the next approved deploy, and starts_enabled stays 0. 2026-12-07: occurrence spine landed (PR 161 accf082); validate reads cf configs where present (PR 166 1d37290); the RECEIPTS R2 binding is deploy-pending with migrations 0005/0006/0007; coverage/serving mapping proposal pending approval. |
| **G-12** | Phase-5 delivery gaps: scheduled daily digest/team delivery absent; guided onboarding is first-slice only (no attachments/Drive, no multi-question agent flow, no CHS onboarding package extraction); AI brief modes are foundation-only (assembly contract exists; framing/synthesis + review-invalidation is the next slice); calendar covers House schedules 2026/27 only (Senate day-level + committee deadlines unverified) | Build in PLAN Phase-5 order, each behind feature gates |
| **G-13** | Search-related quality + contract drift: full-index cosmetics top-5 has no cosmetics-specific record (adjacent health-regulation briefs); score floor 0.20 with 8 hardcoded synonym seeds (src/routes/workspace-related.ts). Plan sketched POST/items; shipped GET is canonical per 2.2 — docs updated by this plan | Keep untrusted/separate (no change); evaluate top-k relevance per query family before widening corpus; consider raising floor per-source with measured trade-off |
| **G-14** (new) | **Not landed 2026-12-06 (EM Wave 1): dirty frontend byte-identical to superseded 34cb12b; nothing dirty landed. Screenshots 07-09 stale (pre-G-21) — re-shoot is a UI slice 0.5-1d. Procurement-m1 branch (25 ahead/43 behind origin/main) is the landing blocker (W2-0). 2026-12-07: branch is 0 unique / 139 behind origin/main after fetch; landing in progress (board 2026-12-07T04:36:12Z).** Original: | Dirty tree is the evaluated product: uncommitted workspace related/record endpoints, structural links, policy-file feed changes, capabilities additions, home UI, plus untracked scripts/migrations. Their tests pass, but there is no committed baseline; G-02 is widened by it | **UI review 2026-12-06: do not land as-is.** Dirty frontend is byte-identical to first iteration 34cb12b; origin/main already contains it plus 92cc565 and b71fb06 — verbatim commit regresses merged work (B1). Reconcile file-by-file vs main, confirm no unique delta, re-shoot screenshots from exact candidate. Blockers in G-21 must close before landing. Then re-run full validate on the clean tree; MP-01 packet binds to that commit |
| **G-15** (new) | Workspace-related serves excerpts/titles from Vectorize metadata (sliced to 400 chars) with no serve-time D1 licence/existence recheck, unlike every other surface which emits through the CHS corpus gate | Recheck record existence + excerpt cap against source policy at serve time, or document why preview metadata is already gated at index build and test that invariant. **No corpus widening for related until this closes** (PM/UX 2026-12-06) |
| **G-16** | Procurement validation open: **V5.3 BLOCKED 2026-12-07** by the PM/UX must-fix list 1-9 (Sec 2.1; board note 2026-12-07T05:25:58Z, notes.md:229; packet update docs/decisions/2026-12-07-V5.3-session-scheduling.md) — do not schedule; fix 1-3, 5, 7 first; defer French sessions until locale leaks are fixed. Both gates also open: first fresh hosted receipt and Appendix A chain freeze (board 2026-12-07T04:13:36Z). V5.5 undecided; retained snapshot 2026-11-29 (pages show stale — honest, but freshness is the wedge and AURION claims ~2h); M2 reason layer absent despite AURION-FRAME headline | Do not schedule; clear must-fix 1-3, 5, 7 and the two gates first; do not claim reason-layer or freshness parity until measured |
| **G-17** | Corpus data quality: 23,186 placeholder + 38,108 repealed rows in the 277,666-row corpus; exact lookup returns them (status exposed). Clients that ignore status will cite non-law | Ensure MCP/HTTP summaries surface status/inForce; consider filtering placeholders from topic search (measure first) |
| **G-18** | Edge hardening unverified: Worker sets nosniff/frame/referrer; HSTS/CSP presence at the zone unchecked in-tree | Check edge; add to Worker if absent before browser reliance (MASTER P2) |
| **G-19** | Topic search hard-couples to Vectorize+encoder (503 without them; only exact citations degrade gracefully); encoder is a single container instance (max_instances 1) | Acceptable for pre-alpha; for release, document the coupling in discovery (mode: exact-only already reported) and consider keyword fallback measured under D-01 |
| **G-21** (new, UI review) | **DONE on main 2026-12-06 (4a996f4 + 2b9ff32): RowFlags off semantic rows, disclosed save promotion, structural precedence, typed unavailable, 44px/FR/bill copy.** Original: | Semantic-related leaks into trusted feed despite never-merged contract: semantic rows reuse RowFlags writing shared stores (flag promotes to Likely related, dismiss dismisses trusted row); Save-as-note silently promotes undisclosed. Also: structural rows have no whyClause branch (unexplained or masked by term match); unavailable index renders as empty (coverage discarded, invariant 10); semantic buttons ~17px + FR mistranslation; bill affordance offered but not-connected note never rendered; raw ISO dates; no 320px evidence for new surfaces | Remove RowFlags dismiss/priority from semantic rows (Save-as-note sole, disclosed promotion); linkedToFile clause with structural precedence; typed unavailable + coverage; 44px targets + FR copy; render bill note or drop bill from copy. Blocks G-14 landing |
| **G-20** | Lint debt: 1,265 warnings (mostly test non-null assertions) under ratchet baseline; Bun pinned 1.3.5 vs typical dev machines (guard exists; exploration override prints warning) | Tighten ratchet as warnings are removed; keep pin until a full pass on a new pin is recorded |

Known-defect rows from MASTER that are **closed** and must not be regressed:
corpus freshness (Dec-01 manual publish, guard cleared), Basic CI type-check
(PR #21, Dec-03). The three stored provider 502s are mitigated locally (vector-
floor fallback), hosted path unproven — tracked under D-01, not closed.


## 8. Pipeline programme (Phase 4 substance)

Census: publisher Open Data snapshot + live CKAN agreed 48,364 public records
(36,316 federal, 121 publishers); institution crosswalk 109 statutory names /
872 institution-family cells. Families are grouped by publisher inventory /
record type / acquisition pattern; one runner may cover many families.

States (PIPELINE-INVENTORY.md): Scheduled = standing cadence + native run
evidence. Scheduled-pending = cadence configured, first complete recurring
receipt pending. Manual = hosted acquisition + independent replay passed, no
cadence. Local = local operator/replay only. Derived = in hosted corpus,
typed recurring extraction outstanding. Blocked = established route failed.
Missing/Discovery = none currently (0 rows).

Current snapshot (2026-12-03): 68 scheduled, 4 scheduled-pending
(**LAW-07** Orders in Council — Dec-06 native receipt is the qualification;
**REG-05** consultation outcomes — degraded coverage, GAC repair merged PR #22,
CTA/NRCan routes open; **REG-11** Impact Assessment Registry — 403 index;
**REG-26** Copyright Board cases — zero IDs returned), 37 local (P1 subset:
**PAR-04** amendment notices — Poppler parser + cross-bill discovery needed;
**PAR-14** committee evidence — serving/originals open, iMac lane per G-10;
**FIN-03** appropriations/votes/warrants; **REG-08** Gazette bootstrap — native
lifecycle receipt pending), 4 blocked (**PAR-11** petitions, **PAR-12** House
committee directories, **LAW-10** tribunal decisions, **REG-09** lobbying
disclosures).

Hosting principle: Cloudflare owns unattended acquisition→archive→checkpoint→
publication→serving-check→status, Mac offline. The Mac is dev/replay only.
Temporary LaunchAgents and the PAR-14 iMac lane are migration aids with exit
criteria (direct Cloudflare route or an explicit recorded exception), not the
steady state. Local-to-hosted queue and per-batch acceptance live in
LOCAL-HOSTING.md; every family needs account-free acquisition + independent
R2 replay before its schedule is called standing, and D-08 before serving.

Second-pass queue (54 rows audited 2026-11-29: 39 verified, 8 corrected,
7 narrowed) remains the gap list for partial scopes — e.g. REG-02 originals,
REG-10 docket originals, LAW-08 full treaty paging, ECCC alternate-language
bodies (6 works), GOV-09 link failures, DAT-04/DAT-06 route changes, PAR-08
Q-105/Q-338 gaps. Status changes require a dated receipt + independent replay;
the public inventory JSON is generated from PIPELINE-INVENTORY.md and CI
fails on drift — under this plan, edit the inventory row, regenerate, and
record the receipt date here by reference.

## 9. Platform and operations

- **Runtime:** Cloudflare Workers (main API + home app + ~27 satellite
  configs), D1 (corpus/auth/committee/funding/consultations/procurement —
  note CIVIC_DB and PROCUREMENT_DB currently bind the same database),
  Vectorize (statutes 768d gemma index; preview-related separate index),
  R2 archives, KV cache, Durable Object usage ledger, encoder container
  (single instance, standard-1), 15 container collectors, Workflows for
  refresh/publication. Railway/Postgres (services/pipeline
  scripts) is a reference adapter, not deployed authority; services/api was
  retired on 2026-12-08.
- **Consolidation (PLAN, adopted here as G-11):** do not merge the data plane
  (failure domains are the feature). Consolidate above it: (1) pipeline-control
  Worker owning all cron triggers via script_name bindings (daily already
  proves the pattern) — **not done 2026-12-07: it owns only its own */5 tick;
  no script_name bindings in services configs; 26 triggers across 17 configs
  (measured at c754678, 2026-12-07)** (board note 2026-12-07 W5 G-11 audit); (2) one run-ledger table (service, cron, expected_at, reason_code, next_action, policy_version,
  instance_id, status, receipt_key); (3) collections.json registry for
  Gazette/Parliament/Hansard as done for Publications (validate fails on drift);
  (4) one container base image; (5) one ordered deploy entrypoint, with the
  wrangler→cf migration done as one project (29 services), no new wrangler
  commands. Admin (staff-only, Google Workspace chsolutions.ca) is the read
  surface: latest attempt ≠ last verified data ≠ serving verification;
  degraded child phases stay visible (FIN-07 model).
- **Validation:** pinned Bun 1.3.5, Node ≥24, Python 3.14. Authoritative local
  gate is the full validate chain (runtime pin, vendor fingerprints, lint
  ratchet, typecheck ×5, tests with CIVICSIGNAL_WORKERD_TESTS=1, runtime proofs,
  billing/corpus invariants, inventory + collections checks). Basic CI is a
  smoke subset by design — G-03 tracks closing that evidentiary gap for release.
  Record exact runtime + commit for every run that claims gate evidence.
- **Keys/usage:** workspace API keys (server-side only; pk_ browser keys never
  authorize retrieval), monthly fuse (free 1,000 in config; plan/entitlement in
  civic_workspace_billing), operation receipts; reconcile uncertain acks by
  operationId+month, never by retrying blindly as a new operation expecting
  free reuse.
- **Licence gate:** every emission passes @chester-hill-solutions/corpus
  policies (src/corpora/policies.ts, LICENCE-REGISTER.md). Cite-only and
  metadata-only corpora contribute excerpts/metadata only — including into
  BYOK chat context. Results are not official law; link the official source.

## 10. Unified work order (single queue; replaces PLAN/MASTER/BLOCKERS queues)

### P0 — unblock release evidence and the new regression

**In flight / next (board 2026-12-07T04:36:12Z):**

- **G-14:** land/reconcile `product/procurement-m1` (now 0 unique / 139
  behind origin/main after fetch; preserve dirty work) as reviewed commits,
  then re-run full validate clean; UI re-shoots only from the exact candidate.
  **In progress.** Blocks MP-01.
- **G-11 control-plane verification:** audit verified-partial at c754678
  (board note 2026-12-07 W5 G-11 audit, notes.md:219): reconcileDue is called
  but only for starting rows, so observed occurrences are never reconciled;
  cron ownership not verified (26 triggers across 17 configs); collections
  drift validation verified wired. Top fix: observed-never-reconciled path;
  then PLAN acceptance: one query = every expected occurrence + outcome,
  degraded family visible without enumeration. **Not done.**
- **MP-02 evidence merge:** branch worker/mp02-auth-fresh-attempt, commit
  5979d67 (base c754678, docs-only 407 lines), merges only on green checks
  (board 2026-12-07T04:36:12Z). Gate is already PASS/closed (6.1; board
  2026-12-07T04:26:44Z).
- **Tracked verifier November bundle pin drift (separate finding):** tracked
  verifier CLI refuses the new packet with 0 operations (board
  2026-12-07T04:26:44Z); fix with regression tests in its own worktree off
  origin/main; not part of MP-02.
- **Header activation:** preview-only report-only CSP deploy is authorized;
  production is forbidden (board 2026-12-07T04:36:12Z; PR 92 merged a025fae
  at 2026-12-06T19:24:09Z; enforcement only after UI verification).

**Decision packets (docs only, no execution; board 2026-12-07T04:36:12Z):**

- **D-01 (G-05):** capped staging rerun on candidate 3ad4037 completed
  2026-12-07 (PR 129; EN 20/24 FAIL, FR 24/24, p95 8.81 s, benchmark not
  run; spend 90/135 attempts, 84 units; evidence
  docs/evidence/2026-12-07/d01-capped-rerun.md). **CoS decision
  2026-12-07 (notes.md:255): no further hosted rerun until a named cause is
  addressed; a future proposal must name the addressed cause and a fresh
  ceiling.** MP-03 stays open.
- **D-02 (G-06):** closed incomplete 7/8 (FR election product failure; prompt
  fix merged with no recapture). Packet: full rerun plan + issue #4 runtime
  evidence contract.
- **D-04:** writer authorities + maintenance interval; blocks MP-04/MP-05.
- **D-06/G-08:** audience/task/name/window/stop criteria; Phase-2 pilot.
- **V5.3 (G-16):** **BLOCKED 2026-12-07** by the PM/UX must-fix list 1-9
  (Sec 2.1; board note 2026-12-07T05:25:58Z, notes.md:229; packet update
  docs/decisions/2026-12-07-V5.3-session-scheduling.md). Do not schedule; fix
  1-3, 5, 7 first; defer French sessions until locale leaks are fixed. Both
  gates also open (first fresh hosted receipt, Appendix A chain freeze; board
  2026-12-07T04:13:36Z).

**Then release gates:**

- **MP-01:** exact candidate packet rebound to 565e283 (3 met / 7 unmet / 0
  unknown; bundle pin holds; validate green locally). Staging identity
  readback recorded 2026-12-07: v16 fbf61fcf-f894-4dd7-8b2b-c7818f167da9,
  module 262020 / 4d9fed5c, matching the local bundle. Remaining: operator
  naming, clean-Linux receipt, committed staging config, calendar and
  Workflow readback (EM/operator).
- **MP-04/05 (G-07):** after D-04: name writer authorities + interval;
  consistent production capture; hosted protected copy, switch, and
  authorization-preserving rollback rehearsal.

**Done:** G-01 (f3c2e9d, PR #60), G-02 (4a996f4), MP-02 (2026-12-07, board
2026-12-07T04:26:44Z).

### P1 — demand, serving rights, and pipeline completion

9. **D-06/G-08:** select pilot audience/task/name/window/stop criteria; run the
   Phase-2 experiment (manual keys acceptable); measure repeat use. Copy V5.3's falsification template (frozen thresholds, per-seat not averaged, explicit stops) into D-06 before any pilot. **Precedence:** neither demand test gates the other's start, but new Phase-5 build-out (item 15) and D-08 serving flips (item 11) are capped until at least one returns a repeatable-use verdict. Pilot scope is **retrieval-only** (Decided 2026-12-06, user): chat/D-02 stays off the pilot critical path and proceeds separately (Sec. 11). Cohort is recruited cold — no current external users exist.
10. **V5.3 (G-16): BLOCKED 2026-12-07 - do not schedule.** Procurement
    both-seat validation as written (≥5/seat, ≥4 firms); gate V5.5 release
    decision on it. PM/UX must-fix list 1-9 (Sec 2.1; board note
    2026-12-07T05:25:58Z, notes.md:229; packet update
    docs/decisions/2026-12-07-V5.3-session-scheduling.md); fix 1-3, 5, 7
    first; defer French sessions until locale leaks are fixed. **Precondition, not parallel:** a measured recurring refresh path (freshness receipt in hours) must exist before session one — VALIDATION.md requires chains verified against CanadaBuys on the session morning; on a days-stale snapshot you would measure distrust of staleness, not the change-first record. In parallel, give the retained
    chain snapshot a recurring refresh path so "stale" is hours, not days —
    without claiming AURION's 2h until measured. **Cadence decided 2026-12-06 (user): daily** — a daily refresh producing a dated freshness receipt (early-morning Toronto, so chains can be verified that morning); revisit intra-day only if V5.3 evidence shows daily is insufficient. **2026-12-07:** V5.3 is BLOCKED (see above); both gates (first fresh hosted receipt, Appendix A chain freeze) are also open (board 2026-12-07T04:13:36Z); no execution.
11. **D-08 (G-09):** sign per-source serving decisions (history, cadence,
    bilingual coverage, permitted excerpt) family by family; only then flip
    preview flags on the serving Worker. Resolve the dormant news licence URL
    before any news activation.
12. **Pipelines (G-10):** close scheduled-pending receipts (LAW-07 Dec-06,
    REG-05 fresh outcome receipt, REG-11, REG-26); qualify the 4 P1-local
    families (PAR-04 Poppler/discovery, PAR-14 linked originals + serving,
    FIN-03, REG-08 native lifecycle); pursue supported routes for the 4
    blocked families; retire the PAR-14 iMac lane when direct access works.
13. **Deploy N-04:** publish the manifest retrieval object to the live API
    (code done; live manifest lags) and verify it against an authenticated
    retrieval observation.

### P2 — consolidation, Phase 5 build-out, hardening

14. **G-11 control plane:** pipeline-control Worker, run ledger, registries for
    Gazette/Parliament/Hansard, base image, single deploy entrypoint,
    wrangler→cf as one project. Acceptance per PLAN consolidation section.
15. **G-12 Phase 5** (reordered per grounded UAT + PM/UX 2026-12-06): (i) deadline-or-not-stated on action-bearing rows (generalise the existing call-kind deadline state; never infer dates); (ii) deterministic week-change per file (new/changed since date/baseline, quiet-week ≠ unavailable-coverage; reuse procurement since-last-visit + Reviewed semantics); (iii) explicit file-linking prompt when no structural link is recorded (never infer from watch terms); then (iv) AI brief modes with review invalidation; (v) onboarding slices 2–4; (vi) scheduled digest + delivery (a digest of unverifiable deadlines is anti-value); (vii) Senate/committee calendar verification. All behind feature gates (invariant 13).
16. **G-13 search-related:** keep untrusted/separate; measure relevance per
    query family on the full index; tune floor/seeds only with before/after
    evidence (cosmetics is the known miss to beat).
17. **G-15/G-17/G-18:** serve-time licence recheck for related results;
    placeholder filtering decision for topic search (measured); HSTS/CSP edge
    verification.
18. **G-19/G-20:** encoder availability note in discovery (already mode-aware);
    ratchet tightening as warnings clear; Bun pin change only with a recorded
    full pass on the new version.
19. **D-07:** confirm usage unit/retry/reconciliation contract for Phase-3
    qualification; **D-03:** approve operation budgets/windows; **D-05** at
    MP-06.

Sequencing rule inherited from MASTER: MP-01…06 order is traceability, not the
active queue. The active queue is P0 above; pipeline work (8) proceeds on its
own receipts and is judged on its own terms.

## 11. Decisions still required (owners in PLAN register)

| ID | Blocks | Notes |
|---|---|---|
| D-02 review completion + issue #4 contract | MP-03 chat acceptance | Reviewer: product owner; 7/8 reviewed (FR election product failure); full rerun packet + issue #4 contract. Working direction (CoS brief 2026-12-07): Option B MIN 40, flag-gated, refusal not default (Sec. 6.2) |
| D-03 budgets/windows | Each hosted operation | Finite, per operation |
| D-04 writers/interval | MP-04, MP-05 | Release engineer + writer owners. Working direction: monthly UTC window, 4 h cap after one timed rehearsal; naming people is user-owned |
| D-05 release review | MP-06 | Product + release owners |
| D-06 audience/task/name/window/stop | Phase 2 | **Decided 2026-12-06 (user): no current external users** — cohort must be recruited cold (teams already using an app/agent for federal research), not drawn from existing users. Task/window/stop criteria still to freeze (V5.3 template). Product owner owns. Working direction A/T1/W2/S1; recruitment/cohort user-owned (CoS brief 2026-12-07) |
| D-07 usage contract | Phase 3 | **Confirmed 2026-12-06 (user) as-is:** 1 unit per successful retrieval incl. empty results; failures/discovery free; uncertain:true + operationId reconciliation. No change |
| D-08 per-source use | Each Phase-4 serving flip + FIN-16 any use | FIN-13/14/15 signed 2026-12-04; FIN-16 private-validation only |
| Procurement V5.5 | Procurement release beyond beta | After V5.3 evidence |
| Public product name | Phase 2 distribution | **Decided 2026-12-06 (user): one product.** Procurement ships under the single CivicSignal product/name (BRIEF working-title-TBD retired for naming; release beyond beta still gated by V5.3/V5.5). No separate procurement brand |

### 11.1 User-owned items (CoS brief 2026-12-07; notes.md:247)

These are not decided by the working decisions above and remain with the user:

- **D-04:** naming the people who hold each writer, billing, pipeline and release role (the role table is kept).
- **D-06:** recruiting the pilot cohort and selecting its participants.
- **V5.3 item 9:** legal/ops sign-off and arrangements — consent/NDA, recording tool, evidence store, staging URL, provisioning operator, participant one-pager.
- **V5.3 sessions:** session dates and the remaining legal/ops inputs after the blockers clear.
- **D-03:** hosted operation budgets and windows, including any D-01 hosted rerun spend.
- **D-05:** production release review and switch/rollback approval.
- **D-07/D-08:** any amendment to the confirmed usage contract; per-source permitted-use decisions.
- **Production release.**

## 12. Risks and unknowns (carried, not closed by being unscheduled)

- **Demand/price/competitor terms:** unmeasured (MASTER). Competitor baselines
  for the pilot are CanLII (point-in-time comparison), Canadian Political Data
  API and Canada Parliament MCP (integration), LEGISinfo/OpenParliament
  (parliamentary baselines), Hill Monitor (~$49/mo starter + API), Gnowit
  (~CAD $1,000/mo broad coverage) — verify current terms at pilot design;
  historical statements do not establish current facts.
- **Live quality:** November-16 live revision has no D-01/D-02 measurement;
  staging candidate quality does not transfer to live.
- **Publisher fragility:** 403/challenge/TLS/202 patterns can regress any
  scheduled family (CIHR, House, CRTC examples in BLOCKERS); last-good
  retention is the standing mitigation.
- **Native restore EPIPE (issue #12):** no repeatable cause; Dec-04 focused
  recheck passed 4× on pinned Bun. Exact-candidate full run is the check.
- **Provider economics/availability:** Jev/Zen returned HTTP 402 in Nov runs;
  fallback paths exist locally, hosted behaviour unproven. Workers AI related
  index cost measured $0.29 for 173M tokens (Dec-05 run) — cheap; encoder
  container is the single-instance bottleneck to watch.
- **Security:** workspace keys in server code only; BYOK keys go only to the
  chosen provider and are not stored; Admin separate from workspace authority;
  edge headers per G-18.

## 13. Evidence and document map

Retained as evidence/historical annexes (cite, don't rewrite):

- docs/V1-RELEASE.md — dated ledger/receipts (incl. Nov-28 cutover, Dec-01
  publication, Nov-23 D-01/D-02 runs, Dec-03 readbacks).
- docs/PIPELINE-INVENTORY.md + docs/evidence/2026-11-28…12-03/ — census,
  per-family receipts, second-pass queue.
- docs/V1-EVALUATION.md, docs/V1-OPERATIONS.md, docs/SNAPSHOT.md,
  docs/CORPUS*.md, docs/REFRESH.md, docs/LOCAL-HOSTING.md — procedures.
- docs/LICENCE-REGISTER.md — D-08 facts.
- docs/AGENT-DISCOVERY.md + per-API docs (HANSARD/Gazette/FUNDING/…-API.md) —
  client contracts; OPENAPI served from code is authoritative on drift.
- docs/product/procurement/* — BRIEF (controls), PLAN, VALIDATION, DECISIONS,
  RISKS, UI-SPEC, VERIFICATION (V5.3 evidence lands here).
- docs/AURION-FRAME.md — competitor frame/scorecard (M2 context; BRIEF wins).
- docs/evidence/2026-12-05/grounded-uat.md + semantic-related.md — Phase-5 /
  search-related evidence.
- docs/PLATFORM.md, docs/PLAN-HISTORY.md, docs/V1-STAGING*.md,
  docs/PROTECTED-*.md, docs/TEXT-CUTOVER-VALIDATION.md — superseded/historical
  procedures; consult for mechanism detail, not current authority.
- Superseded as plan (this doc replaces): docs/PLAN.md, docs/MASTER.md,
  docs/BLOCKERS.md. Their open items map to Secs. 6–10 here: PLAN phases →
  Sec. 2; MASTER defects → Sec. 6.3 + G-17/G-18; BLOCKERS tables → Sec. 7
  (G-10) + Sec. 6.1/6.2.

**Editing rule:** one plan, read top-first: intent (2) → position (3) →
gates/gaps (6–7) → programme (8) → queue (10). If a fact changes, update its
single home here and link the dated receipt; never fork the plan into a second
current document.


## 14. Delivery record (Chief of Staff)

Team works off this plan. Continuity lives here + board notes, so any session
can rehydrate the team.

| Role | Session | Mandate (2026-12-06) |
|---|---|---|
| Chief of Staff | ses_db776b647ffe7ihICKIEFtaLRo (this session) | Owns this plan, user decisions, milestone reporting. Routine in-scope merges authorized via EM (see Sec. 10 constraints in EM brief) |
| Engineering Manager | ses_db6c681ddffeiIxUGGcX1Iau6s (fresh; prior EM ses_db85ff4d1ffea1fw7NRBdqSt5F not resumable from this runtime — record in board notes retained) | Wave 1: branch/tree reconciliation, G-01, G-14 landing assessment, G-02, G-03 validation evidence. No hosted/budgeted ops without D-03 approval via CoS/user |
| PM + UX | ses_db6c681ddffdAnqzGC7Xm7hmxh (fresh; prior ses_db85ff4d0ffenPUECLe65PT5KQ) | Read-only: product coherence, operator journey (Admin/pipeline-control), staffer journey, user decisions list, plan defects |
| UI designer | ses_db6c681dcffebEEw4ACSqoi5xJ (fresh; prior ses_dbb9cc783ffeslx03m1Pp2JCbC) | Read-only: dirty frontend slice (G-14) review before landing |

Standing rules: EM merges routine in-scope PRs after required checks on the PR
head; production actions, hosted evidence runs (D-01/D-02 budgets), pricing,
D-04 writer authorities, D-06 cohort selection, and anything beyond Sec. 10
scope escalate to CoS/user. PM/UX/UI findings return to CoS; CoS folds accepted
changes into this plan. Board: claim before editing shared files; notes tagged
#delivery are the running log.

### Wave 1 result (EM, 2026-12-06) and Wave 2 proposal

PR #60 merged (ec66761 on origin/main): G-01 (f3c2e9d), G-02 + G-21 (4a996f4,
2b9ff32). Verified by CoS: profiles through 0012, G-02 gated on exactCitations,
starts_enabled=0 intact, worker tick still calls tick({now}) with no reconcile
(PM/UX claim confirmed on main; W2-2 below). Full validate on PR head: typecheck
5/5, workerd suite 3140 passed / 1 failed (policy-saved-briefs load flake,
confirmed) / 34 skipped, runtime/billing/corpus/inventory proofs pass, Basic CI
pass; lint-ratchet red on 5 pre-existing shadcn identities (identical on clean
main). No hosted runs/deploys/budget ops. Bun 1.3.5 installed isolated by EM.

Wave 2 (EM proposal, pending user decisions in Sec. 14 log):
W2-0 procurement-m1 → main landing (gate; 1-2d once called) ·
W2-1 daily procurement refresh + dated freshness receipt, early-morning ET
(2-4d + 0.5d checks; strictly after W2-0, before V5.3 session one) ·
W2-2 pipeline-control reconcile wiring + single occurrence row (1-2d;
parallelizable now) · W2-3 MP-01 exact-candidate packet (0.5d) ·
W2-4 recruitment tracks V5.3 + D-06 cold cohort, retrieval-only ·
W2-5 D-01 hosted rerun (awaits D-03), MP-02 staging, MP-04/05 (awaits D-04).
Decisions pending user (2026-12-06): ratchet disposition; D-03 budgets;
D-04 writers; W2-0 go/timing; dirty-tree cleanup (discard A/B, land plan doc);
screenshot ownership + retire feature/pipeline-control branch; W2-2 vs MP-02 order.

### Decisions 2026-12-06 (user, via CoS)

- Lint ratchet: **fix the 5 shadcn identities** in a UI slice (not baseline amendment).
- W2-0 procurement-m1 → main: **go now**.
- Dirty tree: **discard A/B void/stale copies; land this plan doc to main.**
- Wave 2 order: **W2-2 reconcile wiring first** (before MP-02 staging).
- D-03/D-04: **EM to propose finite D-03 budget/window packet for user approval**; D-04 writer names still to be provided by user. No hosted spend until packet approved.
- Earlier same-day decisions stand: cold-start D-06 cohort, daily procurement refresh, retrieval-only pilot, D-07 as-is, one CivicSignal product.

### Wave 2 result (EM, 2026-12-06; CoS-verified on origin/main 322b141)

PRs #61-65 merged. W2-0 procurement-m1 landed (3 conflicts resolved,
no main regression; validate 3231 passed/1 flake/34 skipped).
Dirty A/B reverted/deleted; plan doc + AURION-FRAME landed on main
(**disclosure:** dirty AURION copy was deleted by EM cleanup before
diffing; main copy is verbatim from docs commit — any post-copy edits
by user would need re-supply). Ratchet slice: 5 shadcn identities
fixed in code, zero baseline growth, check:lint-ratchet exits 0.
W2-2: reconcile wired (exact-instance GET, 404-only missing, tokenless
= unreachable), migration 0003 (reason_code/policy_version), shadow
deployed (starts_enabled=0 read-back verified, 0 stuck rows).
W2-1: daily refresh lane landed (receipt states fresh/stale/failure;
demo on Nov-29 archive correctly exits stale) — hosted consolidation
+ real cron remain, est. 2-3d, runbook DAILY-REFRESH.md.
W2-3 MP-01 packet draft + D-03 budget packet draft landed (PR #65;
no spend authorized/performed). feature/pipeline-control retired.
Pending user: D-03 approval (D-01 ≤128 holdout + ≤4,000 benchmark
requests/48h; D-02 8 cases ≤32 calls/24h), D-04 writer names,
hosted-lane build go, CF_API_TOKEN secret (optional), UI visual
confirm + screenshot re-shoot (candidate now stable at 322b141,
assets pending from EM).

### Decisions 2026-12-06 (user, round 2)

- **D-03 APPROVED as drafted** (PR #65 packet): D-01 rerun ≤128 holdout + ≤4,000 benchmark requests / 48h hard stops; D-02 8 cases ≤32 calls / 24h. Hosted evidence runs authorized within those caps only.
- **Hosted procurement-refresh lane: BUILD NOW** (consolidate from hosted R2 bytes + Workflow port + real cron; est. 2-3d). Gates V5.3 session one.
- AURION-FRAME: **no post-copy edits lost** (user confirmed); main copy complete.
- D-04 writer names + maintenance interval: still pending from user.
- CF_API_TOKEN secret provisioning: optional operator follow-up (shadow settles correctly without it).

### Decision 2026-12-06 (user, round 3): password auth for non-admin

User authorized email/password sign-in **for non-admin workspace users**
(preview seed unblock + general non-admin path). Admin/staff remains
Google Workspace (staff domain, verified) gated — password accounts can
never satisfy requireStaffSession. Public sign-up stays disabled;
accounts are operator/seed-created only. Rollout gated by env flag
(password auth off in production until CoS/user enables), on for preview.
Credentials never in git, board, or chat logs: EM seeds via env secret
and delivers UI an authenticated session (storage state) instead.

### Swarm expansion 2026-12-06 (user-directed, overnight)

- EM-A ses_db6c681ddffeiIxUGGcX1Iau6s: Wave 3 (B6, password auth, hosted
  daily lane, D-01/D-02 evidence under approved D-03 caps, MP-02 staging).
- EM-B ses_db6660edcffeoVAysm66O376uU (worktree swarm-g11-registries):
  G-11 remainder — Gazette/Parliament/Hansard collections.json registries,
  container base-image plan, single deploy entrypoint (dry-run), ledger
  completeness read-only check. starts_enabled stays 0.
- EM-C ses_db6660edbffeeP70UatqfrjhaL (worktree swarm-phase5-contracts):
  Phase-5 backend contracts (i) deadline-or-not-stated generalization,
  (ii) deterministic week-change aggregation, contract tests. No digest/
  onboarding/AI modes.
- UI ses_db6c681dcffebEEw4ACSqoi5xJ: screenshot re-shoot queued on
  B6/auth candidate; Phase-5 frontend design spec in prep.
Coordination: board claims per file; EM-A claims take precedence on
overlap; CoS relays cross-team signals (new-SHA to UI).

### Swarm EM-B result (2026-12-06 overnight; CoS-verified main 1d9e797)

PR #70 merged: Gazette/Parliament/Hansard collections.json registries +
generator + drift check in validate; container base image delivered
verified-but-unconsumed (registry publication deferred); deploy-cf.sh
entrypoint (plan-default, refuses starts args; pipeline-control dry-run
verified, api-worker/home dry-runs dispatched for verification);
ledger completeness verified (starts_enabled=0, no due-but-missing;
Hansard/Chamber-Agenda templates split, scheduledTime substitution).
Validate x2: 3255 passed / 1 known flake. Follow-ups dispatched:
shadow redeploy + dry-run verification (EM-B); snapshot.corpus
revision-based identity schema question routed to EM-A/MP-02.

### Swarm EM-C result (2026-12-06 overnight; CoS-verified main 6a33eeb)

PRs #71/#72 merged: deadlineState allowlist (committee call + live
Gazette; supplements absent by decision; unavailable ≠ not-stated),
dateISO normalization boundary, week-change v1 contract (New-only,
(baseline,now] counting, labelled 7-day no-baseline, quiet/partial/
unavailable states, coverage preserved), migration 0013 per-user
review-state + review-file intent, linking prompt FE with
linksUnavailable. Full validate 3252 passed (2 load timeouts,
isolated green), ratchet exit 0. CoS accepts EM-C's six spec
resolutions. Follow-up dispatched: FE rendering (deadline rows,
WeekChangeStrip + Reviewed fetcher) in swarm worktree; UI verifies
in pixels at shoot on final candidate.

### Swarm EM-B follow-up (2026-12-06; main f037846)

PR #73: shadow redeployed (58f0d1e9, starts_enabled=0, tick 47→48,
27 observed rows, 0 placeholder rows). deploy-cf.sh api-worker dry-run
PASS after per-target install-bun fix; home dry-run BLOCKED by cf BOS
skew (@cloudflare/vite-plugin 1.72 root vs cf beta BOS v0; pipeline-
control works on local 2.0.0-rc.9/BOS v1) — routed to EM-A home lane
to align plugin properly (no temp-config production deploys).
snapshot.corpus identity {parserVersion}-{revision} board-flagged
to EM-A for MP-02 schema proposal.

### Swarm EM-C FE follow-up (2026-12-06; main d70aeab)

PR #74 merged: (i) deadline rows in feed why-slot + reader
(stated/not-stated/absent, EN/FR, formatDate-only, structural
precedence preserved); (ii) WeekChangeStrip + Reviewed fetcher
(intent=review-file, 44px, sr-status segment, quiet/partial/
unavailable keying per resolution 6). 17/17 new UI-contract tests,
typecheck 5/5, ratchet exit 0, full validate 3297 passed (1 known
flake isolated green). No deploy: preview redeploy from current main
remains EM-A task gating UI shoot (B6 + auth + Phase-5 slices +
ratchet surfaces in one shoot).

### Wave 3 result (EM-A overnight 2026-12-06; CoS-verified main 819f316)

Done: B6 (PR67), password-auth non-admin env-gated + staff Google
hardening (PR68, 13/13 web-auth), home plugin productionized
(PR75, deploy dry-run passes), plan syncs (PR66/68). Preview
redeployed 9de650bc incl Phase-5 slices; UI shoot signalled.
Hosted procurement lane DEPLOYED (PR69/76, cron 11:00Z daily,
first receipt due 2026-12-06 11:00Z; deviation: direct publisher
fetch v1, R2-primary documented follow-up). Blocked: D-01 (no
candidate target with encoder/JEV/Zen secrets; preview is
exact-only; 0 cap requests spent), D-02 (same target + BYOK key/
model pending; 0 calls), MP-02 (three-role schedule credential
issuance pending since November). Snapshot identity proposal (C)
minimal tokens vs (B) discovery callback — pending CoS/user choice
in MP-02 work. D-04 names still pending. starts_enabled=0 throughout.

### Decisions 2026-12-06 (user, round 4) + UI shoot partial

- D-01/D-02 staging secrets provisioning APPROVED (temp-file pattern;
  EM-A dispatched: seed preview workspace for UI, provision target,
  run D-01 within caps; D-02 capture pending BYOK provider/model/key).
- Hosted-lane R2-primary switch APPROVED as follow-up build.
- Snapshot identity: option C (minimal {revision}/{parserVersion}
  tokens from job params; no ledger migration).
- UI shoot @9de650bc partial: sign-in frames pass EN/FR 1440+320
  (finding: inputs/buttons 32px < 44px house target); civic-shell
  PASS in pixels. Workspace/policy-file frames BLOCKED: seeded user
  in no workspace, no create-workspace UI — EM-A to provision
  workspace+member+cosmetics file operator-side in preview DB.
  Admin frames blocked on Google browser session (paired-offline);
  password-session 403 is correct behavior, not admin evidence.

### Wave 3 round-4 state (EM-A overnight; CoS-verified main a6caef2)

Done: preview workspace seeded (owner + Cosmetic labelling file,
validated 200), 44px sign-in fix (PR78), final preview 7affddb3
(UI signalled to shoot), R2-primary landed+deployed (PR80/81;
disclosure: PR80 merged with CI red on typing, fixed forward PR81
— CoS process correction issued: no merges on red checks),
snapshot option-C tokens (PR79). Blocked: D-01/D-02 — secret
VALUES absent locally (ENCODER_TOKEN/JEV_KEY exist only as prod
worker secrets; SEARCH_ZEN_KEY nowhere found); EM stopped at 0
spend per stop rule. Hosted receipt pending 11:00Z cron today;
V5.3 gated until fresh. D-04 names + MP-02 provisioner/guards +
freeze engineer + BYOK provider/model/key still pending user.

### Decisions 2026-12-06 (user, round 5)

- D-01 secrets: user populates temp secrets file (ENCODER_TOKEN,
  JEV_KEY, SEARCH_ZEN_KEY, ENCODER_URL if needed); EM provisions
  staging, deploys exact candidate, runs D-01 within approved caps.
- D-02 provider: OpenCode Zen; BYOK key via same temp-file pattern
  at capture time. Capture then goes to user for independent review.
- UI shoot @7affddb3 partial: sign-in 44px PASS, linking prompt PASS,
  B6 PASS, B4 unavailable PASS, civic-shell PASS; populated states
  blocked — preview deploy lacked CIVICSIGNAL_API binding/env
  (feed 0 rows). EM-A to redeploy preview with API binding/temp
  config, then UI shoots populated set.

### Wave 3 round-5 state (EM-A; main a539259+)

Done: jobqueue mirror in D1 tick (PR82, shadow 49b35226, starts=0,
36/36 pipeline tests); Workers AI query fallback (PR83, container
first, prod config unchanged); snapshot option C (PR79).
Zen findings: Jev 1.13/1.14 decision models are on Zen; oc_api token
authenticates to Jev and hybrid (deepseek-v4.1-flash) roles; probes
returned HTTP 402 (balance empty, auth passes). SEARCH_ZEN_KEY is
the hybrid Zen chat role, not a lexical service (lexical is local).
gemini-embedding-2: 8192 context, $0.20/M catalog; switch needs
full rebuild (277,666 rows, $11-28 est.) — not started.
Hosted lane: redirect fix deployed (PR84); first receipt failed,
next due tomorrow 11:00Z; V5.3 gated until fresh receipt.
D-01/D-02 still stopped at zero spend pending funded Zen
entitlement or populated JEV_KEY/SEARCH_ZEN_KEY values.
D-04 interval proposed only: Sundays 02:00-04:00 America/Toronto.
Preview final c1292de8; UI shoot signalled.

### MP-02 design decision (user, 2026-12-06)

Config-as-schedule replaces token-based guard programs. The staging
snapshot Worker config carries the qualification cron. The existing
cf deploy credential arms the schedule by deployment. A redeploy
without the cron disarms the schedule. Pipeline-control cleanup
jobs become verification jobs: cleanup requested, disarm receipt
recorded, final read proves no triggers on the deployed version.
No new API tokens are created. Dashboard legacy token form was
abandoned at review stage; no token was created. Freeze remains:
no signature step (packet records exact version only).

### Operating rule (user, 2026-12-06): EM delegates, workers build

The EM does not build things directly. The EM writes bounded worker
briefs (outcome, owned files, locked decisions, acceptance checks,
evidence expected). CoS spawns workers when an EM runtime has no
spawn tool. Workers build in worktrees. The EM reviews diffs and
verifies evidence. The EM coordinates with CoS, PM, and UX/UI
through CoS. Prior waves were built hands-on by EMs (recorded in
Wave 1-3 reports); this rule applies from now on.

### EM delegation fix (user-directed, 2026-12-06)

New proper EM session ses_db3ee8a22ffe5tKIGX5fdztfUb runs with the
custom engineering-manager agent (mode all, subagent allowed, edit
denied; file .opencode/agents/engineering-manager.md). EM-A
(ses_db6c681ddffeiIxUGGcX1Iau6s, general agent) hands over
coordination and stops building. New EM reviews the in-flight
MP-02/D-01 worker handoff (ses_db3f68447ffeBHbVIvOj0eZGpX) and
spawns future workers directly. Prior EM hands-on waves stand in
the record; the delegate rule applies from this session forward.

### D-01 result (2026-12-06; EM-verified, CoS spot-verified)

D-01 PASSES all bars on candidate 5857a9c deployed to staging
(bd9ee84a, HYBRID_SEARCH=on, Workers AI query fallback):
EN top-5 22/24, FR top-5 24/24 (bar 22/24 each), unsupported
accepted 0/8 per language, errors 0, missing 0, benchmark p95
3.665s @ concurrency 1 and 3.495s @ concurrency 4 (bar 8s).
Holdout 64/128 for the EM-verified worker portion (cumulative
128/128 across both workers per worker note; relay 159/160).
Evidence commit 79f5c54 on worker/d01-qualification (not yet
merged). One defect: a revoked temporary eval key appears twice
in the evidence doc. Redaction dispatched (key already revoked;
no rerun authorized). MP-02 armed (248476e2, event 17:47Z today);
handoff review pending. D-02 capture spawn dispatched (Zen,
8 cases, packet to user for product-owner review).

**Correction 2026-12-07 (plan reconciliation):** the line above is superseded;
the gate remains **Fail**. Board note 2026-12-07T04:58:08Z (D-01 denominator
resolution, notes.md:222; artifacts under
civicsignal-d01/dist/evaluation/d01-2026-12-06 hashes match the evidence doc)
settles 64/128 and 92/4000 as completed-vs-cap, not planned: holdout 64/64
cases complete (cumulative 128/128 cap), benchmark 92 attempts complete
(2 levels × [2 warm-up + 44 measured], cap 4000), calibration 0/20 not run,
relay 159/160 reserved vs the 131-attempt reviewed packet. Accuracy rows meet
bars (EN 22/24 exactly, FR 24/24, unsupported 0/8 both, errors 0, missing 0,
p95 3.665s c1 / 3.495s c4, freshness 0.07h), but V1-EVALUATION.md:392 requires
calibration with valid evidence and no calibration report exists. Redaction
follow-up f0f54a05 cleared the merge hold (17:04:53Z); no rerun. A budgeted
rerun decision packet is in the P0 queue.

**D-01 capped rerun 2026-12-07 (PR 129 merged c1e1b08; board 2026-12-07T14:15:00Z, notes.md:255):**
serving API v16 `6ef66daa`; holdout 64/64; EN Top-5 **20/24 FAIL** (bar
22), FR 24/24; unsupported 0/8 both; false refusals 3 EN; accepted-without-gold
1 EN; completed p95 **8.81 s** (bar 8); benchmark not run (stop rule); 90/135
relay attempts, 84 billable units, no 429, $5 cap not exceeded (dollar figure
not exposed; `unitPriceUsd` null); temp eval key revoked. Evidence
docs/evidence/2026-12-07/d01-capped-rerun.md. **Verdict remains FAIL.** CoS
analysis: the calibration provenance fix is eval-harness correctness and
changes ZERO holdout decisions (0.61857 vs 0.62 = identical confusion matrix);
the EN misses are 3 scope/evidence false refusals + 1 accepted-without-gold from
an evidence timeout; latency is systemic (interpretation ~53%, evidence ~40%,
both LLM stages ~2x Dec-6, 4 requests at the 5 s cap); the Dec-6 22/24 was
exactly at bar and is not a stable baseline. **Decision: no further hosted D-01
rerun until a named cause is addressed; a future proposal must name the cause
and a fresh ceiling. MP-03 stays OPEN.**

### MP-02 first qualification attempt (2026-12-06; worker evidence, EM review pending)

MP-02 executed end to end (PR #88 evidence, CI green, merge held
for EM review). Publication FAILED: scheduledTime +56s skew vs
pinned exact-millisecond admission rejected the event before any
instance or source spend. Cleanup PASS: both disarm receipts,
final read calendar-empty, canonical backup byte-identical.
Split: environmental CF cron skew; product exact-ms admission.
Fix dispatched via EM: bucket scheduledTime to minute + rebuilt
bundle/packet, then one fresh event attempt under same stops.
D-01 on this worker: EN 22/24 FR 23/24, p95 5.21s@1 3.67s@4
(earlier run; EM-verified final run EN22/FR24 stands in Sec. 14).

### MP-02 attempt 2 + V5.3 inputs (2026-12-06)

MP-02 fresh attempt (bucket fix PR89): FAIL publication, PASS
cleanup. Trigger armed (b78bb128, one schedule) but no workflow
instance appeared; prefix empty through 20:15Z; minute-bucket
admission never exercised; zero source spend. Diagnosis worker
dispatched (trigger readback, cron semantics, worker identity).
No retry authorized yet. Migration 0013 applied on shared auth DB;
empty reviewed_at table then one Reviewed click persisted baseline.
V5.3 user inputs: firm list F1-F7 + reserves APPROVED as drafted;
preview URL approved as external staging URL; Sec. 5 protocol
APPROVED; session lead and provisioning operator OPEN (V5.3 stays
blocked on those names plus first fresh receipt).

**Update 2026-12-07:** V5.3 is **BLOCKED**, not merely unrun. The PM/UX
review (board note 2026-12-07T05:25:58Z, notes.md:229) lists must-fix 1-9
(Sec 2.1) and the V5.3 packet update is
docs/decisions/2026-12-07-V5.3-session-scheduling.md. Session lead is now PM
ses_db6c681ddffdAnqzGC7Xm7hmxh with provisioning via the normal team job
(board 2026-12-07T04:13:36Z). Recommendation: do not schedule; fix 1-3, 5, 7
first; defer French sessions until locale leaks are fixed.

### MP-02 PASS (2026-12-07 attempt; EM-verified)

Authenticated fresh attempt PASSES publication: arm receipt
(version 6e1154b7, deployed equality gate PASS), admission PASS
(+22.252s skew within minute bucket), discovery 1/1, authenticated
authoritative 1/1, archive 1/1, workflow create 1/1. Verifier core:
240 operations, artifacts 238/238, bytes 389760843/389760843,
manifest 43fdb996... exactly. Both disarm receipts PASS, final
read calendar-empty, canonical backup identical (44627 bytes),
starts disabled, no production deploy, no keys minted. Tracked
verifier November bundle pin drift remains a separate finding.
MP-02 gate closes on this evidence (board 2026-12-07T04:26:50Z). Evidence branch 5979d67 (base c754678) merges on green checks (board 2026-12-07T04:36:12Z). Tracked verifier pin drift remains separate.

### Wave 5 working decisions (CoS brief 2026-12-07; notes.md:247)

The CoS brief ("WAVE 5 QUEUE", user: "Do the necessary work") adopted working
decisions without closing the underlying gates:

- **D-02** — Option B is the working direction: MIN 40 exact-excerpt binding;
  typed HTTP 200 refusal for claim-support failures; 502 kept for
  URL/markdown/provider failures; internal telemetry first; cite-only first (B)
  with D advisory for open/metadata-only answers. Implemented flag-gated;
  refusal is NOT the default. Source: Q5 measurement, notes.md:233.
- **D-04** — monthly fixed UTC maintenance window, 4 h cap, after one timed
  rehearsal; role table kept; naming people is user-owned.
- **D-06** — working direction A/T1/W2/S1 (adapted V5.3 stop template); pilot
  materials prepared; recruitment and cohort are user-owned.
- **V5.3** — stays BLOCKED; item-9 drafts only; legal sign-off is user-owned.
- **D-01** — capped staging rerun ran 2026-12-07 on 3ad4037 (PR 129): EN
  20/24 FAIL, FR 24/24, p95 8.81 s; D-01 remains Fail and no further hosted
  rerun is authorised until a named cause is addressed (notes.md:255).

These are working decisions, not user decisions: they commit no hosted spend,
no production release and no cohort. The remaining user-owned items are listed
in section 11.1.

### Product review 2026-12-07 (9 independent reviewers)

Nine independent reviews (CPO, three PMs, UX, UI, three engineers) were
consolidated into docs/decisions/2026-12-07-product-review.md. Thesis:
"CivicSignal is a cited Canadian policy-intelligence workspace for staffers
and GR teams". Spine: WATCH -> TRIAGE -> CITE -> BRIEF (home = inbox, file =
scoped loop, watchlist = queue, saved sources = citation shelf, briefs =
output, everything else settings). Surface verdicts: **Clear** - Calendar,
Saved sources, Members; **Weak** - Home, Watchlist, Briefings, Procurement,
Sign-in, public procurement pages, API/MCP, public home; **Incoherent** -
Policy file, Source records, Admin/Operations. Its P0/P1/P2 roadmap, kill and
protect lists are product-priority inputs, not a second work order (section
10 stays the work order).

### Delivery 2026-12-07 (EM; verified on origin/main 8bf549a)

Every row was verified in `git log --first-parent --merges origin/main`; the
SHA is the merge commit on main (short SHA shown). 26 PRs:

| Wave | PRs | Merge SHAs |
|---|---|---|
| Workspace P0 | #154, #155, #158, #159, #160 | 05131f0, 188b33f, dd4877d, 078235f, 5dd363a |
| G-11 control plane (ten PRs incl. policy docs) | #145, #146, #147, #149, #150, #151, #152, #153, #156, #157 | fa2970e, 7b66564, 31b6cd8, d19b015, 089d456, 328be73, b463c13, 5663b2e, 0022463, 3a8c873 |
| ParlVu live layer | #143, #144, #148 | 3c0128e, 55e0cb8, d8a0cff |
| Release/retrieval/docs slice | #135, #136, #137, #138, #139, #140, #141, #142 | bc19c9e, 565e283, 5a7f787, 7152b7e, be4937a, 51f4a4e, 83a12cd, 60d5884 |

#162 (external sign-in design, 8bf549a) merged after the brief and appears
under open queues; #161 is not merged as of 8bf549a.

### Decisions 2026-12-07 (user, via CoS)

From the CPO review (board note 2026-12-07T21:06:41Z):

- **Auth:** ship a real external sign-in path for workspace members (invite ->
  credential -> sign-in -> only the workspace they were invited to). Design:
  docs/decisions/2026-12-07-external-sign-in.md (PR #162, 8bf549a);
  implementation in progress.
- **Briefs:** become a writable authoring surface where users create their
  own briefs with AI support - a design slice, not merely a rename.
- **Pipelines:** keep expanding source coverage; the CPO's proposed freeze was
  declined.
- **Procurement:** broaden beyond DND now, labelling the organization
  everywhere and removing DND hardcoding (separate wave).
- **Platform:** CivicSignal is Cloudflare-only - drop the Bun/Postgres API
  plane.

### Open queues and owners (2026-12-07)

- **External auth** - team; design merged (#162, 8bf549a), implementation in
  progress.
- **Pipeline occurrence ledger** - G-11 wave / pipeline-control owner; PR #161
  pending CI, not merged at 8bf549a.
- **Brief authoring design** - PM/UX + UI design; design slice per the user
  decision above.
- **Procurement broadening** - EM procurement wave (organisation-as-data and
  public front door slices).
- **Postgres retirement** - team; the Bun/Postgres API plane is to be retired
  per the user decision.
- **Policy-file settings sub-route** - UI/EM; the P0 goal + settings route item
  (the page is feed-first now; the settings sub-route is the later split).
- **Design-system pass** - UI; one pass over the surfaces.
- **MCP surface** - API owner; docs and error mapping.
- **API retrieval fixes** - deferred by the user for chat/recall (JEV budget,
  hybrid limit, deadline, 502).
- **ParlVu rights gates** - user/legal sign-off (robots, embed, transcription,
  redistribution) and canonical player URL confirmation.

### Release state 2026-12-07

- **MP-02:** PASS/closed 2026-12-07.
- **MP-01:** rebound at 565e283 - 3 met / 7 unmet / 0 unknown; staging identity
  readback MATCHES (v16 fbf61fcf-f894-4dd7-8b2b-c7818f167da9, module 262020 /
  4d9fed5c). Still open: clean-Linux receipt, operator naming, committed
  staging config, calendar/Workflow readback.
- **MP-03:** BLOCKED on D-01 latency (environmental, p95 8.81 s vs the 8 s
  bar) and D-02 (closed incomplete 7/8). No further hosted D-01 rerun until
  latency normalizes AND a fresh ceiling is approved (CoS
  2026-12-07T15:01:25Z).
- **MP-04, MP-05, MP-06:** open.

### Standing engineering standard (user, 2026-12-07)

The user's standard, verbatim: "We want to do as much of the work in a way
that's repeatable, well documented, DRY, and updatable as it's a somewhat
brittle model overall." Every wave is held to it:

- **Repeatable** - idempotent scripts and operations, deterministic
  generation, no manual-only steps, migrations tracked.
- **Well documented** - design record, data model, runbook and "how to
  update" per system.
- **DRY** - one canonical helper per concept: no duplicated queries,
  predicates, error envelopes, pagination shapes or citation mappings.
- **Updatable** - versioned schemas and interfaces, forward migrations,
  config over hardcoding, feature flags, no edits to hash-pinned vendor code.
- **Brittle by design, acknowledged** - invariants enforced in code and
  tested at the boundaries.
