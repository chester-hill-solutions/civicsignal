# D-03 operation budgets — DRAFT packet for user approval (no spend authorized)

**Status: DRAFT.** Nothing in this packet authorizes spend or hosted
execution. Each operation below requires explicit user approval of its
row (finite window + hard cap) before it runs. Caps are ceilings, not
targets; unused budget does not roll over.

## Operation 1 — D-01 hosted holdout + benchmark rerun (MP-03)

Purpose: rerun the V1-EVALUATION holdout on the exact candidate
(frozen per MP-01 packet) with benchmark at concurrency 1 and 4.
Bars: PLAN Sec. 6.2 (per-language ≥22/24 top-5, refusal/false-accept
limits, 0/8 unsupported accepted, p95 ≤8s completed-client).

Proposed caps (request-count bounded, provider-agnostic):

- Holdout requests: ≤ 128 total (64-case packet × 2 attempts max;
  second attempt only on infra failure, counted separately).
- Benchmark requests: ≤ 4,000 retrieval calls, concurrency ≤ 4.
- Encoder/container time: ≤ 2 hours wall-clock.
- Wall-clock window: single 48h window from first request.
- Stop conditions: any cap reached → stop, preserve partial evidence,
  report. Provider 5xx rate >10% over any 50-request span → stop and
  report (do not burn budget into an outage).

Cost anchors (measured, for scale — not quotes): Workers AI embedding
for the full related index (173M tokens) cost $0.29 on 2026-12-05;
prior holdout completed-client p95 was 6.14s at low concurrency.
Actual spend is dominated by provider generation calls if chat is
included — chat is excluded from this operation (retrieval only).

## Operation 2 — D-02 chat-claim captures (separate track)

Purpose: capture the 8 preregistered bilingual chat cases
(src/eval/data/v1-chat-claim-cases.json) on the qualified candidate
for independent product-owner review. Off the pilot critical path.

Proposed caps:

- Cases: exactly 8 (16 with EN/FR variants as preregistered), one
  captured run each; retries only on transport failure, ≤2 per case.
- Generation calls: ≤ 32 total.
- Window: single 24h window after Operation 1 completes.

## Standing rules proposed

1. Any operation not listed here (deploys excluded — separate
   authorization) needs its own approved row.
2. Evidence receipts (request counts, provider statuses, timings)
   are recorded in docs/evidence/ the same day; overspend or
   early-stop is reported to CoS before any continuation.
3. Approval is per-operation and per-window; expiry is automatic.

## Approval

- [ ] Operation 1 (D-01 rerun + benchmark) — window dates: __________
- [ ] Operation 2 (D-02 captures) — window dates: __________

Approved by (user): ______________________  Date: __________