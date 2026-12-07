# MP-03 / D-01 readiness packet - 2026-12-07

**Gate:** MP-03 Serving acceptance (`docs/RECONCILED-PLAN.md:229`); D-01 retrieval quality (`docs/RECONCILED-PLAN.md:251`, bar `docs/V1-EVALUATION.md:385-394`).
**State:** not ready to rerun. The named non-latency causes are addressed on main; the remaining named cause is environmental latency. MP-03 stays **Open**.
**Authority:** this packet records evidence only. It authorizes no deploy, no hosted call, no spend and no production action. No hosted call was made to produce it; every number is quoted from a tracked file or a board note and cites that source.
**Work location:** worktree `wt-mp23`, branch `docs/mp01-mp03-readiness`, HEAD `fe4d088` (docs-only commits on `565e283`; `git diff --stat 565e283..fe4d088` lists only `docs/evidence/2026-12-07/mp01-exact-candidate-packet.md` and `v1-candidate-inventory-v5.json`).

---

## 1. Candidate binding

The last measured D-01 run served the staging API Worker below. Nothing was rolled back after it.

| Item | Value | Source |
| --- | --- | --- |
| Serving Worker | `civicsignal-v1-stage-api-20261022` | `docs/evidence/2026-12-07/d01-capped-rerun.md:12` |
| Cloudflare account | `ad5ec479b9a421faa2ed06c3d1c2b23a` | `docs/evidence/2026-12-07/d01-capped-rerun.md:12` |
| Serving version | **16** `6ef66daa-c20e-4915-b20c-c8de9afad6e9`, tag `d01-3ad4037-capped-rerun` | `docs/evidence/2026-12-07/d01-capped-rerun.md:13` |
| Serving deployment | `6951c73b-b544-4c55-8834-7704e1c461e9`, 100%, created `2026-12-07T13:22:21.42695Z` | `docs/evidence/2026-12-07/d01-capped-rerun.md:14` |
| Source commit served | `3ad4037c95b2235be2636592ce916bd11d142e03` | `docs/evidence/2026-12-07/d01-capped-rerun.md:11` |
| Post-run state | Still version 16 from `3ad4037`; no rollback performed or requested | `docs/evidence/2026-12-07/d01-capped-rerun.md:24` |
| Snapshot Worker | `civicsignal-v1-stage-nov16-snapshot` v16 `fbf61fcf-f894-4dd7-8b2b-c7818f167da9`, deployment `177c8ec0-b9c2-4978-a0b8-6cbcba9d50f9` | `docs/evidence/2026-12-07/d01-capped-rerun.md:17`; `docs/evidence/2026-12-07/mp01-exact-candidate-packet.md:463` |
| Snapshot bundle pin | `STAGING_SNAPSHOT_BUNDLE` = **262020 bytes** / SHA-256 `4d9fed5c2cce4af73ae71b2b4e7de779c51fd4f6e9011dde49ed3344dbebe7fe`; deployed module readback matches it exactly | `docs/evidence/2026-12-07/mp01-exact-candidate-packet.md:60,341,391` |
| Corpus | revision `855cdfc65207a6906c414e09a77d7f93267c5356`, parser `statutes-v2`, 277666 rows | `docs/evidence/2026-12-07/d01-capped-rerun.md:19` |
| Runtime | pinned Bun 1.3.5 | `docs/evidence/2026-12-07/d01-capped-rerun.md:18` |
| Eval key | one temporary scoped key, revoked after the run (status verified `revoked`) | `docs/evidence/2026-12-07/d01-capped-rerun.md:20` |
| MP-01 assessed source | `565e283c0f26a00d48b59e6ba984b6ed30b334e7` | `docs/evidence/2026-12-07/mp01-exact-candidate-packet.md:371` |
| origin/main at that assessment | `4f79e88`; `565e283` is one commit behind | `docs/evidence/2026-12-07/mp01-exact-candidate-packet.md:377` |

**One exact source for both Workers.** Any D-01 rerun must bind **one exact commit** and both Workers must serve a build of it. That is not true today:

- The serving API Worker is at `3ad4037` (`docs/evidence/2026-12-07/d01-capped-rerun.md:11`), which is an ancestor of the MP-01 assessed source `565e283` (`docs/evidence/2026-12-07/mp01-exact-candidate-packet.md:376`).
- The MP-01 assessed source is `565e283` (`docs/evidence/2026-12-07/mp01-exact-candidate-packet.md:371`), and origin/main has since moved to `4f79e88` (`docs/evidence/2026-12-07/mp01-exact-candidate-packet.md:377`).
- The snapshot Worker's deployed module is byte-identical to a rebuild at `565e283` (`docs/evidence/2026-12-07/mp01-exact-candidate-packet.md:396-398`), so the snapshot side is already source-equal; the API side is not.

A rerun on today's deployment would measure `3ad4037` (without PR 134/136), not the assessed source. A rerun on `565e283` or a later exact head needs a staging serving deploy of the API Worker from that source first, under a D-03 budget (`docs/V1-RELEASE-CANDIDATE-PLAN.md:224-225`).

## 2. Exact candidate SHA requirement and what is stale today

**Requirement.** The candidate is one exact commit SHA, never a branch. Any commit after the MP-01 binding invalidates it: rebind and re-run the full validate (`docs/V1-RELEASE-CANDIDATE-PLAN.md:233`; `docs/evidence/2026-12-07/mp01-exact-candidate-packet.md:29-31`). Pin the Worker version, route, corpus revision, parser, model, retrieval policy and dataset hashes before the run (`docs/V1-EVALUATION.md:387`).

**Stale today.**

| Item | Recorded | Stale against |
| --- | --- | --- |
| MP-01 assessment | `565e283` | origin/main `4f79e88` (`docs/evidence/2026-12-07/mp01-exact-candidate-packet.md:377`) |
| Serving API build | `3ad4037` | MP-01 assessed source `565e283` (`docs/evidence/2026-12-07/d01-capped-rerun.md:11`; packet `:376`) |
| Snapshot deployment identity | last readback 2026-12-07T12:47:55Z | active version now **UNKNOWN** without a fresh hosted read (`docs/evidence/2026-12-07/mp01-exact-candidate-packet.md:463`; `docs/evidence/2026-12-07/v1-candidate-inventory-v5.json:82`) |
| Serving API deployment identity | last recorded state: v16 from `3ad4037`, no rollback (`docs/evidence/2026-12-07/d01-capped-rerun.md:24`) | a fresh hosted read is required to confirm the current active version/deployment |

The exact SHA for a rerun is therefore **not chosen**: UNKNOWN. It must be named, and both Workers bound to it, before any request.

## 3. Dataset and split

| Item | Value | Source |
| --- | --- | --- |
| Cases | **84** = 20 calibration + 64 holdout | `docs/decisions/2026-12-07-D-01-hosted-rerun-budget.md:32`; counted from `src/eval/data/v1-november-questions.json` (20 calibration / 64 holdout) |
| Holdout languages | 32 EN / 32 FR | `docs/decisions/2026-12-07-D-01-hosted-rerun-budget.md:32`; counted from `src/eval/data/v1-november-questions.json` |
| Benchmark | 2 concurrency levels x (2 warm-up + 20 measured) = **44** requests | `docs/STAGING-REQUEST-BUDGET.md:19`; `docs/V1-EVALUATION.md:393` |
| Benchmark scope | 2 warm-ups and 20 measured mixed requests per level, with relay overhead included | `docs/V1-EVALUATION.md:393` |

## 4. Request count and spend bound

| Component | Value | Source |
| --- | --- | --- |
| Reviewed packet | **131 relay attempts**, including up to **128 billable retrievals** = 20 calibration + 64 holdout + 44 benchmark, + 3 discovery | `docs/STAGING-REQUEST-BUDGET.md:11,17-19`; `docs/decisions/2026-12-07-D-01-hosted-rerun-budget.md:31` |
| Last run ledger | limit **135**, **90 attempts reserved**: 4 diagnostic + 21 calibration + 65 holdout (87 `/api/statutes` + 3 discovery); 45 unspent | `docs/evidence/2026-12-07/d01-capped-rerun.md:75` |
| Last run billable units | **84** = 20 calibration + 64 holdout, all HTTP 200; discovery and the three HTTP 400s consumed no unit | `docs/evidence/2026-12-07/d01-capped-rerun.md:76` |
| Cap | **$5 hard total** | `docs/evidence/2026-12-07/d01-capped-rerun.md:79` |
| Dollar figure | **Not exposed**: `unitPriceUsd: null`; no admin read route on the usage DO | `docs/evidence/2026-12-07/d01-capped-rerun.md:78` |

**How the bound stays inside the cap.** The cap is enforced by bounding attempts and billable units, not by reading a dollar meter. The enforcing bound is the relay attempt ledger: 131 in the reviewed packet (`docs/STAGING-REQUEST-BUDGET.md:11`), 135 in the last run with the 4-attempt diagnostic (`docs/evidence/2026-12-07/d01-capped-rerun.md:75`). Billable retrievals cannot exceed attempts, and the packet plans 128 (20 + 64 + 44); discovery is free (`docs/evidence/2026-12-07/d01-capped-rerun.md:76`). The 2026-12-07 run stayed at 90 of 135 attempts and 84 of 128 units, so the run is bounded at or below the envelope the $5 cap was approved against. This is an **envelope argument, not a dollar receipt**: the actual dollar spend is UNKNOWN to the worker and can only be confirmed from the billing plan and usage receipt (`docs/evidence/2026-12-07/d01-capped-rerun.md:78-79`).

The 131/128 shape is the protocol, not a surviving authorization: a further rerun needs a **fresh ceiling** (CoS 2026-12-07T15:01:25Z, notes.md:258).

## 5. Named causes

### 5.1 Addressed on main (`565e283`)

| Named cause | Fix landed | Evidence |
| --- | --- | --- |
| #134: lexical scope lost when the interpretation Act proposal is not an exact catalog title | `resolveInstruments` accepts a unique containment match when no exact title exists (exact-first, 2-word floor, additive) | `docs/evidence/2026-12-07/en-scope-false-refusals.md:21,110-113`; PR 134 `f835cab` (board 2026-12-07T14:56:18Z, notes.md:256) |
| #136: evidence timeout answered without evidence (accepted-without-gold) | Typed **refusal** when the evidence stage started and timed out; vector-floor fallback only when evidence never ran, marked as a fallback | board 2026-12-07T15:35:22Z, notes.md:260; `src/corpora/hybrid.ts` (commit `eb617f4`, merge `565e283`) |
| #136: sampled interpretation/evidence output flips | Deterministic decoding for the route and evidence JSON stages: `temperature: 0`, `seed: 7`, guarded one-retry fallback on provider 400/422, recorded in the observation | `src/corpora/hybrid.ts:43,54,65`; board 2026-12-07T15:35:22Z, notes.md:260 |
| #136: scope outcome not observable | `scopeSource` recorded as `named-instrument` / `llm-route` / `containment` | `src/corpora/retrieval-observation.ts:36`; board 2026-12-07T15:35:22Z, notes.md:260 |

**Caveat:** provider seed acceptance is **not verified live** - "confirm on the next hosted run" (board 2026-12-07T15:35:22Z, notes.md:260). Deterministic decoding is unverified against the provider until a hosted run.

### 5.2 Remaining named cause: LATENCY (environmental)

| Fact | Value | Source |
| --- | --- | --- |
| Completed p95 | **8809.8 ms** vs the **8 s** bar | `docs/evidence/2026-12-07/d01-capped-rerun.md:60`; `docs/V1-EVALUATION.md:393` |
| Stage shift vs Dec-6 | interpretation **2.43x**, evidence **2.10x**, rows **1.73x**, lexical **1.81x** | `docs/evidence/2026-12-07/latency-timeout-analysis.md:44-47` |
| Model constants | `deepseek-v4.1-flash` and `DECISION_TIMEOUT_MS` identical at both commits; prompts, candidate limits and `max_tokens` unchanged | `docs/evidence/2026-12-07/latency-timeout-analysis.md:56` |
| Why environmental | Slowdown is uniform across stages that never touch the LLM provider (R2 lexical, D1 rows), with identical retrieval inputs | `docs/evidence/2026-12-07/latency-timeout-analysis.md:9,59` |
| Timeout semantics | `DECISION_TIMEOUT_MS = 5000` is **per `ask` call**, not a request budget; worst-case LLM exposure ~10 s per request | `docs/evidence/2026-12-07/latency-timeout-analysis.md:65` |
| Cap hits | The 4 requests at exactly 5000 ms are the 4 fallback executions | `docs/evidence/2026-12-07/latency-timeout-analysis.md:75-82` |
| Best bounded lever | A global ~7.6 s stage deadline meets the bar only by degrading ~8 of 64 answerable requests to the vector-floor fallback | `docs/evidence/2026-12-07/latency-timeout-analysis.md:9,131-134` |

**Plain statement.** D-01 cannot pass on latency alone until the environment normalizes: the p95 bar fails independently of accuracy, and no local patch removes the provider/platform shift. Every timeout setting that reaches 8 s truncates at least 8 answerable requests (`docs/evidence/2026-12-07/latency-timeout-analysis.md:132`). **A rerun before normalization is not justified** (CoS 2026-12-07T15:01:25Z, notes.md:258).

## 6. User decisions required

1. **Fresh D-01 ceiling and rerun approval, after latency normalizes.** Decides: **User** (accountable authority `ladmin` owns the D-03 budget). Source: CoS 2026-12-07T15:01:25Z, notes.md:258; `docs/decisions/2026-12-07-D-04-writer-authorities.md:11`.
2. **Staging serving deploy of the exact candidate under D-03, if the bound source is not already served.** Decides: **User** approves the budget; **Team** (EM/operator) executes and reads back. Source: `docs/V1-RELEASE-CANDIDATE-PLAN.md:224`; board 2026-12-07T13:14:20Z, notes.md:254.
3. **D-02 rerun budget (separate).** Decides: **User** (D-03). Source: `docs/V1-RELEASE-CANDIDATE-PLAN.md:225`.
4. **MP-01 hosted readback window and operator, if MP-01 binding is to be confirmed.** Decides: **Team** (EM/operator) names the window and operator; **User** owns any budget or deploy behind it. Source: `docs/evidence/2026-12-07/mp01-exact-candidate-packet.md:463,466`.

## 7. What is closable locally and what is not

| Closable locally | State |
| --- | --- |
| Scope and evidence-timeout code causes + deterministic tests | Done on `565e283` (board 2026-12-07T15:35:22Z, notes.md:260) |
| Bundle-to-source equality at the assessed source | Closed locally: rebuild equals the pin, 16 tracked inputs unchanged (`docs/evidence/2026-12-07/mp01-exact-candidate-packet.md:464`) |
| Full validate on the exact source | Closed locally: exit 0 at `565e283`, Run 2 (`docs/evidence/2026-12-07/mp01-exact-candidate-packet.md:465`) |
| This readiness packet | Done (this file) |

| NOT closable locally | Why |
| --- | --- |
| D-01 pass verdict | Needs a hosted rerun under a fresh ceiling (`docs/V1-EVALUATION.md:385-394`) |
| Latency normalization | Provider/platform behavior, not a local patch (`docs/evidence/2026-12-07/latency-timeout-analysis.md:9`) |
| Current serving/snapshot deployment identity | Hosted readback only (`docs/evidence/2026-12-07/mp01-exact-candidate-packet.md:463`) |
| Dollar spend receipt | Not exposed to the worker (`docs/evidence/2026-12-07/d01-capped-rerun.md:78`) |
| Clean-Linux CI receipt | Read from the PR's Basic CI (`docs/evidence/2026-12-07/mp01-exact-candidate-packet.md:465`) |
| Operator naming and credentials | Organizational; no local evidence can produce it (`docs/evidence/2026-12-07/mp01-exact-candidate-packet.md:466`) |
| D-02 capture and review | Hosted captures + independent review (`docs/decisions/2026-12-07-D-02-capture-plan.md`) |
| MP-04/MP-05 production capture and rollback proof | Production window under D-03/D-04 |

## 8. Sources

- `docs/evidence/2026-12-07/mp01-exact-candidate-packet.md` §10 (assessed source `565e283`), §9 (snapshot readback), §10.5 (gap disposition)
- `docs/evidence/2026-12-07/v1-candidate-inventory-v5.json` (3 met / 7 unmet / 0 unknown; deployment provenance)
- `docs/evidence/2026-12-07/d01-capped-rerun.md` (2026-12-07 capped rerun: binding, phases, holdout, benchmark, spend, verdict)
- `docs/evidence/2026-12-07/latency-timeout-analysis.md` (latency and timeout measurements)
- `docs/evidence/2026-12-07/en-scope-false-refusals.md` (EN scope/evidence diagnosis and the bounded fix)
- `docs/decisions/2026-12-07-D-01-hosted-rerun-budget.md`, `2026-12-07-D-02-capture-plan.md`, `2026-12-07-D-04-writer-authorities.md`
- `docs/V1-EVALUATION.md` §D-01 serving decision; `docs/STAGING-REQUEST-BUDGET.md`; `docs/V1-RELEASE-CANDIDATE-PLAN.md`; `docs/RECONCILED-PLAN.md` §6.1-6.2
- Board notes 2026-12-07: 12:39:20Z, 13:14:20Z, 14:15:00Z, 14:56:18Z, 15:01:25Z, 15:35:22Z