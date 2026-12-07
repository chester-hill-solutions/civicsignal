# D-01 hosted rerun budget and protocol

**Status:** decision packet, 2026-12-07. Proposes a protocol and a budget shape; it does not authorize hosted spend.
**Directory:** `docs/decisions/` was created for this packet series; no earlier decisions directory exists in `docs/`.

## Decision needed

Approve a capped hosted D-01 rerun on the exact candidate `5857a9c` (evidence commit `79f5c54`), covering holdout and benchmark at concurrency 1 and 4, with the 3-provider-502 investigation and a freshness observation, or approve a narrower diagnostic first.
**Who decides:** the product owner for the D-01 bar and protocol (V1-EVALUATION); the user/CoS for hosted spend (D-03).

## Recorded state

| Measure | Recorded | Bar | Source |
| --- | --- | --- | --- |
| Candidate | `5857a9c`, probe HTTP 200; evidence commit `79f5c54` on `worker/d01-qualification` (not merged) | Exact candidate | repl `d01_status`; board 2026-12-07T04:36:12Z |
| Calibration | **0/20, NOT run** | All 20 complete with valid evidence | board notes.md:222 (2026-12-07T04:58:08Z); `docs/V1-EVALUATION.md:392` |
| Holdout | **64/64 cases complete** (cumulative 128/128 cap) | All planned requests complete | `docs/evidence/2026-12-06/eval-holdout.json`; board notes.md:222 |
| Benchmark | **92 attempts complete** (2 levels x [2 warm-up + 44 measured], cap 4000) | All measured requests complete | `docs/evidence/2026-12-06/benchmark.json`; board notes.md:222 |
| Relay reservations | 159/160 | Reviewed packet: 131 attempts | board notes.md:222 |
| English Top-5 | 22/24 (exactly at the bar) | >=22/24 | `docs/evidence/2026-12-06/d01-staging-run.md` |
| French Top-5 | 24/24 | >=22/24 | `docs/evidence/2026-12-06/d01-staging-run.md` |
| Unsupported accepted | 0/8 EN, 0/8 FR | 0/8 per language | `docs/evidence/2026-12-06/d01-staging-run.md` |
| Errors / missing | 0 / 0 | All complete with valid evidence | `docs/evidence/2026-12-06/d01-staging-run.md` |
| Completed p95 | 3.665 s @ c1, 3.495 s @ c4 | <=8 s at each level | `docs/evidence/2026-12-06/d01-staging-run.md` |
| Freshness | **PASS:** upstream observed 2026-12-06T16:51:35Z (0.07 h before end); served revision = observed head; same revision true | Head <=24 h; served revision match or approved ancestor <=7 d | `docs/evidence/2026-12-06/d01-staging-run.md`; board notes.md:222 |

**Recorded verdict: FAIL on completeness.** The board note at notes.md:222 (2026-12-07T04:58:08Z) records the read-only resolution from `79f5c54`: `64/128` and `92/4000` are **completed-vs-cap, not planned**. Holdout, benchmark and freshness are complete: holdout 64/64 cases (cumulative 128/128 cap), benchmark 92 attempts (2 levels x [2 warm-up + 44 measured], cap 4000), and the upstream head was observed at 2026-12-06T16:51:35Z (0.07 h before end) with the served revision equal to the observed head. **Calibration is 0/20 and was not run**, and `docs/V1-EVALUATION.md:392` requires calibration with valid evidence; no calibration report exists. The relay reserved 159/160 against the 131-attempt reviewed packet. The accuracy rows meet their bars: EN 22/24 exactly, FR 24/24, unsupported 0/8 in both languages, errors 0, missing 0, p95 3.665 s at c1 and 3.495 s at c4. Section 14's "D-01 PASSES all bars" note is superseded; section 6.2 records Fail.

## Sizing from existing evidence

- Reviewed packet: **131 relay attempts**, including up to **128 billable retrievals** = 20 calibration + 64 holdout + 44 benchmark (2 warm-ups + 20 measured at each of c1 and c4) + 3 discovery. Source: `docs/STAGING-REQUEST-BUDGET.md`.
- Dataset: **84 cases** = 20 calibration + 64 holdout (32 EN / 32 FR). Source: `src/eval/data/v1-november-questions.json`.
- **64/128 and 92/4000 are completed-vs-cap** from the evidence doc request accounting (caps: 128 holdout / 4000 benchmark / 48 hours). The holdout plan was 64 cases (all complete; cumulative 128/128). The benchmark plan in this run was 2 levels x [2 warm-up + 44 measured] = 92 attempts (all complete). The run reserved **159/160** relay attempts against the 131-attempt reviewed packet because it skipped the 20 calibration cases and doubled the measured benchmark per level. Source: board notes.md:222; `docs/evidence/2026-12-06/d01-staging-run.md`.
- Wall time, **ESTIMATE** at the measured p50 2.5 s: each level runs 46 attempts (44 measured + 2 warm-up), about **2 min at c1** and about **25 s at c4** (per level; both levels together are about double). This excludes setup and the 502 checks.
- Hosted spend: **UNKNOWN**. Measure it from the relay ledger (attempts), the staging usage/billing receipt (billable retrieval units), and provider receipts for Workers AI, Jev, Vectorize and the encoder. This packet does not authorize any spend.

## Options

| Option | Cost (requests, wall time, spend) | Evidence produced |
| --- | --- | --- |
| **A. Full rerun, one packet, sequential phases with a hard stop at the first failure** | 131 attempts if the reviewed packet is used (or the reconciled count); ~10 min at c1; spend UNKNOWN (measure as above) | Complete checker input: calibration, holdout, benchmark at c1 and c4, provenance; one D-01 verdict |
| **B. Holdout first, benchmark in a second approval** | Phase 1: 86 attempts (20 + 64 + 2 discovery). Phase 2: 45 (44 + 1). Two approvals and two ledgers | Accuracy verdict first; speed only if accuracy passes |
| **C. Diagnostic only: bounded 502 reproduction plus freshness observation** | <=4 attempts (<=3 reproduction requests + 1 discovery); upstream observation has no serving request | 502 root cause with stage timing; freshness receipt; no D-01 verdict |

## Risks

- **A:** pays the full ceiling before the first stop; a mid-run failure leaves the rest of the budget unspent but the packet must be re-approved; freshness or policy drift during a long run.
- **B:** two approvals and two ledgers; the benchmark may not be authorized after the holdout passes; the candidate may go stale between phases.
- **C:** produces no D-01 verdict; the 502 may not reproduce on the failing case; freshness alone cannot close the gate.

## Recommendation

**Option A, preceded by Option C's bounded checks inside the same packet.** The bar needs all phases, and a stop at the first failed phase preserves the rest of the ceiling; a separate holdout approval adds a round trip without reducing the maximum spend.

## The 3-provider-502 investigation

- History: three HTTP 502s stopped the repaired hybrid before benchmark; the October holdout had one encoder-related 502 (V1-EVALUATION). The current record says errors 0 and missing 0.
- Bounded plan: reproduce with <=3 requests against the failing case, capture stage timing and provider request IDs, and add stage timing to the rerun. Provider-stage latency and the cause of the encoder failure are not established by the existing observations.
- A successful fallback is reported as a fallback and counts under the same quality and latency criteria; it is not a silent pass.

## Freshness observation

Observe the upstream head within 24 h of the end of measurement. The served revision must match that head or be an explicitly approved ancestor whose source commit is within 7 days. Record the source commit time and the last successful ingestion time separately.

## Preconditions

- MP-01 exact binding: Worker version, route, corpus revision, parser, model, retrieval policy and dataset hashes.
- Reconcile the `64/128` and `92/4000` records from `79f5c54`; confirm the dataset and benchmark split.
- Fresh ledger with limit 131, one run per phase, and a key that covers up to 128 retrieval units.
- EN/FR bars frozen before the run; a calibration-driven policy change needs a newly qualified candidate and a new packet.
- Redaction is already verified: follow-up `f0f54a0` on parent `79f5c54`, append-only, branch-head eval-key prefix count 0 (repl `d01_redaction`).

## Stop conditions

- Any phase fails a bar, or any request errors, times out or is missing: stop.
- HTTP 429 or ledger exhaustion: stop; no limit increase under the same ledger.
- Freshness outside the bar: stop.
- Any mid-run policy change: stop.
- Red lines: no production deploy, no starts, no hosted spend beyond the approved ceiling.

## Sources

- `docs/V1-EVALUATION.md` (D-01 serving decision, bars, freshness)
- `docs/STAGING-REQUEST-BUDGET.md` (131-attempt packet, relay rules)
- `docs/RECONCILED-PLAN.md` sections 6.2 and 10 (P0 item 5); section 14 (D-01 note, 2026-12-06)
- `src/eval/data/v1-november-questions.json` (84 cases)
- repl `coordination_state`: `d01_status`, `d01_redaction` (read 2026-12-07)
- board note 2026-12-07T04:36:12Z (D-01 measured FAIL)
