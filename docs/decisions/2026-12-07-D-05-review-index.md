# D-05 release review index

**Status:** evidence index, 2026-12-07. It records facts and open items only; it makes no product or legal decision and authorizes nothing.
**Decision:** D-05 - review the complete release evidence and the production switch/rollback candidate.
**Who decides:** product owner and release engineer (`docs/PLAN.md`:1572; `docs/RECONCILED-PLAN.md` §6.2; `docs/V1-RELEASE-CANDIDATE-PLAN.md` §3).
**Current state:** D-05 is **Open** in every register. MP-02 is closed (2026-12-07); MP-01, MP-03, MP-04, MP-05 and MP-06 are open. Production release is approved in principle; the final go is **not** given.

State labels used below: **closed** = accepted or passed evidence is recorded; **open** = gate or requirement not accepted; **gap** = evidence is missing, unread, incomplete, or superseded.

## 1. Primary index

| # | Path | What it proves | State | Missing before D-05 can approve |
| --- | --- | --- | --- | --- |
| 1 | `docs/PLAN.md` | Master plan: scope, MP-01..MP-06 gates, D-01..D-08 register, MP-06 exit evidence. D-05 row at :1572; MP-06 section at :811. | open | Every MP-06 checklist item is unchecked; no D-05 approval is recorded. |
| 2 | `docs/RECONCILED-PLAN.md` | The single current plan and gate register (§6.1), decision register (§6.2), sequencing (§11). | open | MP-06 row (:232) requires MP-02/03/05 acceptance plus D-05; D-05 row (:255) is open; MP-03 and MP-05 are not accepted. |
| 3 | `docs/V1-RELEASE-CANDIDATE-PLAN.md` | Release-candidate sequence, gate table, D-05 subject details, prerequisites and invalidation conditions. | open | D-05 approval of the exact packet + switch/rollback candidate (:118); explicit final go (:228); MP-05 rehearsal under D-03. |
| 4 | `docs/V1-RELEASE.md` | Release evidence ledger: the ten requirements (V1-01..V1-10) and dated receipts. Header: "Retained, not closed." | gap | Hosted migration/acceptance, a clean-Linux receipt for the final source, and item-by-item reconciliation against the exact source and bindings; four release gates remain open (:1475). |
| 5 | `docs/BLOCKERS.md` | Blocker summary across the release. MP-06/D-05 row at :48. | open | Accepted MP-02, MP-03 and MP-05 evidence; product/release approval of the exact production packet and a check of the actual switch. |
| 6 | `docs/MASTER.md` | Master state and open-decisions table (D-05 row at :367). | open | Decision record; no D-05 disposition exists. |
| 7 | `docs/evidence/2026-12-07/mp01-exact-candidate-packet.md` | MP-01 exact-candidate packet bound to `565e283`: ten-requirement inventory 3 met / 7 unmet / 0 unknown (§10.3), local validate (§10.4), staging bundle readback (§9), gap list (§7, §10.5). | open | Packet is "assembled, not frozen and not accepted." Open: clean-Linux receipt, operator/credentials/window, committed staging config, calendar/Workflow readback. Identity is now read (this change). |
| 8 | `docs/evidence/2026-12-07/v1-candidate-inventory-v4.json` | Machine-readable ten-requirement inventory at baseHead `46fcd90` (recorded 07:43:42Z), with source binding and claim flags: `v1Complete`, `hostedAcceptanceQualified`, `productionMigrationQualified`, `cleanLinuxQualifiedForThisSource` all false; `localCandidateGatesPassed` true. | gap | It is the `46fcd90` binding and is superseded for current dispositions by `docs/evidence/2026-12-07/v1-candidate-inventory-v5.json` (`565e283`, same directory). D-05 should read v5 for current states and v4 only as the recorded prior binding. |

## 2. Fresh identity evidence (this change)

| Path | What it proves | State | Missing |
| --- | --- | --- | --- |
| `docs/evidence/2026-12-07/mp01-staging-identity-readback.md` | Two read-only hosted calls on 2026-12-07 (16:50:27Z, 16:50:46Z) on `civicsignal-v1-stage-nov16-snapshot`, account named explicitly: active version `fbf61fcf-f894-4dd7-8b2b-c7818f167da9`, number 16, tag `dep-staging-readback-20261207`, deployment `177c8ec0-b9c2-4978-a0b8-6cbcba9d50f9`, 100%, deployment created `2026-12-07T12:47:55.909567Z`, module 262020 bytes / `4d9fed5c...` - all MATCH. | read | Cron calendar and `starts_enabled` are **UNKNOWN** (not read; either would exceed the two-call budget). |

## 3. Downstream gate evidence referenced by the registers

These files exist and are named by the registers. Their states below are as recorded in the registers; they were not re-assessed in this index pass.

| Path | What it proves | State |
| --- | --- | --- |
| `docs/evidence/2026-12-06/mp02-auth-fresh-attempt.md` | MP-02 fresh scheduled-first-publication attempt: 238/238 artifacts, manifest `43fdb996...` exactly, calendar empty, starts 0. | closed (MP-02 PASS 2026-12-07) |
| `docs/evidence/2026-12-07/d01-capped-rerun.md` | D-01 capped rerun at `3ad4037`: FAIL (EN 20/24, FR 24/24, p95 8.81 s, benchmark not run). | open / gap |
| `docs/evidence/2026-12-07/mp03-d01-readiness.md` | MP-03/D-01 readiness packet: owners, costs, remaining work. | open |
| `docs/evidence/2026-12-07/latency-timeout-analysis.md` | Latency analysis: p95 8.81 s vs the 8 s bar, classified environmental. | gap |
| `docs/decisions/2026-12-07-D-01-hosted-rerun-budget.md` | D-01 hosted rerun budget proposal. | open |
| `docs/decisions/2026-12-07-D-02-capture-plan.md` | D-02 8-case capture plan and issue-4 contract options. | open |
| `docs/PROTECTED-PRODUCTION-ACQUISITION-REVIEW.md` | MP-04 production acquisition review. | open |
| `docs/PROTECTED-STATE-COPY.md`, `docs/PROTECTED-D1-BINDING.md`, `docs/CORPUS-ROLLBACK.md` | MP-05 protected-copy, D1-admission and corpus-rollback procedures. | open (local mechanisms pass; no production-derived proof) |
| `docs/decisions/2026-12-07-D-04-writer-authorities.md` | D-04 writer-authority register (roles recorded; interval not approved). | open |
| `docs/V1-OPERATIONS.md` | Operations/runbook procedure referenced by MP-06 exit evidence. | referenced; must be current for the final source |
| `docs/V1-EVALUATION.md` | D-01 evaluation methodology and retained results. | open (D-01 Fail) |
| `docs/V1-SCHEDULED-PUBLICATION-REVIEW.md` | Scheduled-publication qualification review (MP-02 area). | MP-02 closed; calendar/Workflow details still cited by MP-01 gap 6 |
| `docs/LICENCE-REGISTER.md` | D-08 per-source licence decisions. | partly signed (FIN-13/14/15); other sources open |

## 4. What is missing before D-05 can approve - summary

1. **MP-03 acceptance.** D-01 is a recorded FAIL (EN 20/24, p95 8.81 s, benchmark not run) and D-02 is closed incomplete (7/8). Needed: an accepted D-01 result under a fresh D-03 ceiling after latency normalizes, and the 8-case D-02 capture plus independent review.
2. **MP-05 acceptance.** No production-derived hosted protected copy, production adapter, or switch/rollback rehearsal. Needed: MP-04 capture (D-04 writers and interval, D-03 window) and a D-03-budgeted rehearsal.
3. **MP-01 closure.** Clean-Linux CI receipt, named operator/credentials/window, committed staging config, fresh calendar/Workflow readback. The identity readback is now recorded.
4. **Requirement reconciliation.** At `565e283`: 3 met / 7 unmet / 0 unknown. V1-10 (reviewable release candidate) needs the item-by-item completion audit and D-05 approval itself.
5. **The exact switch/rollback candidate.** It must be concrete and reviewable (an MP-05 output), with authorization-preserving rollback and post-switch checks. The final go is separate.
6. **Source drift.** The packet binds `565e283` while registers cite later heads. Any later source requires a rebind and re-qualification (candidate plan §7 invalidation conditions).

## Suggested register pointers

These are the places that should point at this index when the owners update the registers. This document does not edit them.

- `docs/PLAN.md`:1572 (D-05 row) and the MP-06 section at :811-830.
- `docs/RECONCILED-PLAN.md`:232 (MP-06), :255 (D-05), :495-496 (next queue), :509 (decision table), :525 (sequencing).
- `docs/V1-RELEASE-CANDIDATE-PLAN.md`:39 and :98 (MP-06 rows), :114 and :118 (ownership/D-05 row), :129 and :144-146 (D-05 details), :192-194 (sequence step 2).
- `docs/MASTER.md`:367 (D-05 row).
- `docs/BLOCKERS.md`:48 (MP-06 / D-05 row).
- `docs/V1-RELEASE.md`:181 (V1-10) and :1475 (remaining release gates).
- `docs/evidence/2026-12-07/mp01-exact-candidate-packet.md` §10.5 gap 1 (current deployment identity) -> `docs/evidence/2026-12-07/mp01-staging-identity-readback.md`.
