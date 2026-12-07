# D-02 capture plan and issue-4 runtime evidence contract

**Status:** decision packet, 2026-12-07. Proposes a capture plan and a contract scope; it does not authorize hosted calls.

## Decision needed

Approve the 8-case recapture plan, the independent claim-by-claim review, and the scope of the issue-4 runtime evidence contract.
**Who decides:** the product owner for the review and the issue-4 contract (`docs/PLAN.md` line 1583); a separate operator captures the responses.

## Recorded state

- Eight bilingual cases are preregistered at `src/eval/data/v1-chat-claim-cases.json`; the checker is `scripts/check-chat-claim-evidence.ts`.
- D-02 is **closed incomplete at 7 of 8 reviewed cases**. FR election remains a product failure on the old candidate; one more attempt is authorized. A prompt fix is merged with no recapture in this slice. Source: repl `d02_status`, `d02_verdicts`.
- The latest review file (`acfbc366...`) has 7 cases; checker exit 1, `ready: false`, `reviewedCases: 0`, `supportedClaims: 0`. The FR election case is absent. Source: repl `d02_review_update`.
- Probe evidence: a false claim carrying a retrieved official URL was **accepted**; the same claim with an unretrieved URL was refused. Source: `docs/RECONCILED-PLAN.md` section 6.2.
- Issue 4 (runtime evidence contract) is an owner decision pending. Source: `docs/RECONCILED-PLAN.md` sections 6.2 and 10.

## Capture options

| Option | Cost (requests, wall time, spend) | Evidence produced |
| --- | --- | --- |
| **A. Minimum packet on a qualified candidate: one staging attempt + up to one BYOK generation per case, no automatic retries** | Up to 8 staging POSTs and 8 BYOK calls, plus retrieval providers separately. Wall time UNKNOWN: measure per-case elapsed. Spend UNKNOWN: measure from the staging usage receipt and the BYOK invoice | Complete 8-case capture and independent review |
| **B. Retry-tolerant packet: up to 2 attempts per case** | Up to 16 POSTs and 16 BYOK calls. Higher spend; wall time UNKNOWN | Better chance of 8 completed cases; still no automatic retries |
| **C. Recapture only the missing FR election case** | 1 POST + 1 BYOK | One more case; does not produce a qualified-candidate verdict because the other 7 were captured on the old candidate and the review is not complete |
| **D. Defer until D-01 passes** (current default capture order) | No requests now | Keeps chat evidence on the same qualified candidate as retrieval |

## Issue-4 contract options

| Option | Cost | Evidence / risk |
| --- | --- | --- |
| **1. Strict segment-level support** | Highest latency and engineering cost | Every factual segment is bound to an exact retrieved excerpt and checked for support; unsupported segments are refused or removed. Closes more than the Q5 slice measured |
| **2. Citation-URL-only validation** | Lowest | Rejected by the Q5 slice: 1 of 5 unsupported answers was accepted at MIN 40 |
| **3. Deterministic binding: URL plus exact-excerpt overlap, MIN 40 (Q5 Option B)** | Middle | Recommended for cite-only answers. Binding, not support verification; the independent review remains required |
| **4. Second-model judge (Q5 Option D), advisory** | Highest model cost | Advisory only for open and metadata-only answers; never the sole gate |

## Q5 measurement slice (board notes.md:233, 2026-12-07T05:33:20Z)

The local slice measured 18 fixture-derived cases. This packet cites the results and does not reproduce the harness. Full report `@blob:issue4-runtime-evidence-measurement`; raw results `@blob:issue4-runtime-evidence-results`. No hosted calls and no product change.

- **MIN 40 excerpt** for a cited claim.
- **Q1 response shape:** typed HTTP 200 refusal plus an envelope for claim-support failures; keep 502 for URL, markdown and provider failures.
- **Q2 evidence surface:** internal telemetry first; later an additive public summary with verdict, reason, sourceUrl and hashes, never raw excerpts.
- **Q3 threshold:** MIN 40. MIN 24 admitted a short quote; MIN 60 refused a 46-54 character supported quote and gained nothing on false accepts.
- **Q4 contract by answer class:** Option B (deterministic binding) for cite-only; Option D (second-model judge) advisory for open and metadata-only.
- **Residual:** a true quote with a false inference still passes, 1 of 5 at both MIN 40 and MIN 60. Option B is binding, not support verification; the independent claim-by-claim review remains required.
- **Latency and memory:** typical p95 0.96 ms; max answer/context p95 104.4 ms; cap worst p95 464.9 ms; peak RSS 32-40 MB.

## Risks

- **Capture A:** one attempt per case can leave a case incomplete again (the current record is 7/8); BYOK or retrieval provider errors.
- **Capture B:** double spend; retries can mask a systematic failure instead of exposing it.
- **Capture C:** no qualified-candidate verdict; the other seven cases stay on the old candidate.
- **Capture D:** delays chat acceptance behind D-01.
- **Issue-4 option 1:** higher latency and false refusals when retrieval text is partial.
- **Issue-4 option 2:** rejected by the slice; the observed false-claim-with-valid-URL acceptance remains possible (1 of 5 at MIN 40).
- **Q5 Option B:** binds citations but does not verify support; a true quote with a false inference still passes (1 of 5 at MIN 40 and 60).
- **Q5 Option D:** advisory only; a second model adds cost and can still be wrong on open answers.

## Recommendation

**Capture Option D (defer to the qualified candidate), then Option A. Contract: Q5 Option B (deterministic binding) with a MIN 40 excerpt for cite-only answers; Q5 Option D (second-model judge) advisory for open and metadata-only answers.** Rationale: 7/8 with one reviewed case missing is not a verdict; URL-only accepted 1 of 5 unsupported answers at MIN 40; B binds citations but does not verify support, so the independent claim-by-claim review remains required.

## Preconditions

- Qualified candidate and served revision; or an explicit product-owner approval for earlier staging capture under a separate request budget (V1-EVALUATION).
- Packet prepared before any request: candidate, revision, provider, model, reviewer `product-owner`; plan digest retained.
- 256-output-token cap per case; no automatic retries; credentials kept out of the capture.
- Runtime validator work stays inside the successful-usage boundary (issue 4).

## Stop conditions

- A failed request leaves its case incomplete; stop at the authorized attempt budget.
- Any wrong fact in the independent review is a trust finding; D-02 does not pass.
- No validator is built outside issue 4's decided scope.
- Caps: 8 POSTs + 8 BYOK calls for Option A; 16 + 16 for Option B; retrieval providers accounted separately.
- Red line: no hosted calls under this packet.

## Sources

- `docs/V1-EVALUATION.md` (D-02 bilingual chat claim review)
- `docs/STAGING-REQUEST-BUDGET.md` (8 staging POSTs and 8 BYOK calls, 256 tokens)
- `docs/RECONCILED-PLAN.md` sections 6.2 and 10 (P0 item 6)
- `src/eval/data/v1-chat-claim-cases.json`; `scripts/check-chat-claim-evidence.ts`
- board notes.md:233 (Q5 measurement slice, 2026-12-07T05:33:20Z)
- repl `coordination_state`: `d02_status`, `d02_verdicts`, `d02_review_update` (read 2026-12-07)
