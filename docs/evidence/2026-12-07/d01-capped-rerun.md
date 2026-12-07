# D-01 capped rerun - staging serving evidence, 2026-12-07

**Worker:** wave worker D01 under EM `ses_db13caa8bffeZD7P9tTmITxcPE`.
**Authority:** the CoS decision of 2026-12-07 approving Option 1 - a staging-only redeploy of the serving Worker from origin/main `3ad4037` and a capped D-01 rerun with a **$5 hard total cap**. Packet: [D-01 hosted rerun budget](../decisions/2026-12-07-D-01-hosted-rerun-budget.md); protocol: [V1-EVALUATION](../V1-EVALUATION.md).
**Red lines:** no production action. `starts_enabled` read back `"0"` after the run (read-only query on pipeline-control D1 `5e5fc4d7-2e83-4059-b163-69698e2b5af4`). No secret value appears in this document or in any recorded output.

## 1. Candidate binding

| Item | Value |
| --- | --- |
| Source commit | `3ad4037c95b2235be2636592ce916bd11d142e03` (origin/main at deploy; an ancestor of the PR base) |
| Serving Worker | `civicsignal-v1-stage-api-20261022`, account `ad5ec479b9a421faa2ed06c3d1c2b23a` |
| Serving version | **16** `6ef66daa-c20e-4915-b20c-c8de9afad6e9`, tag `d01-3ad4037-capped-rerun`, message "D-01 capped rerun exact candidate 3ad4037 staging" |
| Serving deployment | `6951c73b-b544-4c55-8834-7704e1c461e9`, 100%, created `2026-12-07T13:22:21.42695Z` |
| Replaced version | 15 `642a2c30-4694-47b9-95f1-d697bdb7fa3c` (D-02 FR recapture2 candidate `9c19b14`), active until this deploy |
| Worker secrets | preserved by name only: `ENCODER_TOKEN`, `JEV_KEY`, `SEARCH_ZEN_KEY` (never read) |
| MP-01 bundle pin | `STAGING_SNAPSHOT_BUNDLE` = 262020 bytes / `4d9fed5c...`; snapshot Worker `civicsignal-v1-stage-nov16-snapshot` v16 `fbf61fcf-f894-4dd7-8b2b-c7818f167da9`, deployment `177c8ec0...` |
| Runtime | pinned Bun 1.3.5 |
| Corpus | revision `855cdfc65207a6906c414e09a77d7f93267c5356`, parser `statutes-v2`, as of 2026-11-16, last run `2026-11-23T13:48:58.917Z`, 277666 rows |
| Eval key | one temporary scoped key `d01-capped-rerun-2026-12-07` (workspace `stage-20261022-main`, capability `civicsignal.retrieve`, expiry 2026-12-07T20:00Z), **revoked after the run; status verified `revoked`**. Its value and identifier are not reproduced. |

The deploy used `cf deploy --tag d01-3ad4037-capped-rerun` with a staging config mirroring the bindings read back from version 15 (D1 `e0fa8e43...` for `CIVIC_DB`/`AUTH_DB`, KV `46eabd7a...`, R2 `civicsignal-v1-stage-corpus-20261022`, Vectorize `civicsignal-v1-stage-statutes-20261022`, `ApiKeyUsageDO`, `AI`, `CORPUS_TEXT_MODE=r2`, `HYBRID_SEARCH=on`, no `ENCODER_SERVICE`). The committed config was restored afterwards; its SHA-256 `2eded357...` matches the pre-deploy original. Readback after deploy: the new deployment is the newest 100% entry and its version carries the same binding set by name/type as version 15, with the three secrets preserved.

The staging API Worker **remains deployed at version 16 from `3ad4037`**; no rollback was performed or requested.

## 2. Phase table

| Phase | Planned | Attempted | Completed | Stopped? | Result |
| --- | ---: | ---: | ---: | --- | --- |
| Bounded 502/freshness diagnostic | <=4 | 4 | 1 discovery 200; 3 retrieval HTTP 400 | no (inconclusive) | 502 not reproduced; see §3 |
| Calibration | 20 | 20 | 20 valid (after offline revalidation) | no | see §4 |
| Holdout | 64 | 64 | 64 | **YES - EN Top-5 20/24 < 22/24** | **FAIL** |
| Benchmark c1/c4 | 44 | 0 | 0 | - | **NOT RUN** (stopped at holdout) |

## 3. Bounded 502/freshness diagnostic

- **4 attempts** (the bound): 1 discovery `GET /.well-known/civicsignal.json` -> HTTP 200, then 3 `GET /api/statutes` on calibration cases `P-21-4-en` x2 and `P-21-4-fr` x1 -> **HTTP 400 `INVALID_ARGUMENT` "language must contain 1 to 20 characters."**
- The three 400s were an operator error in query construction (the language parameter carried the rest of the question text), not a serving failure. They reached the staging API but no provider stage and consume no billable unit. **No 502 was reproduced**, no stage timing or provider request ID was captured, and the historical 502 remains unexplained. Serving responses expose a correlation id plus per-provider outcomes and stage timings, but no provider request IDs.
- **Freshness:** upstream `justicecanada/laws-lois-xml` HEAD read (no serving request) = `855cdfc...`, observed `2026-12-07T13:25:36Z`, 0.26 h before the holdout ended; it equals the served corpus revision. `corpusAgeHours` 517.7, `lastRunAgeHours` 335.9, `pendingRevisionAgeHours` null. The observed head is within 24 h and the served revision equals it.

## 4. Calibration

- 20/20 requests attempted, all HTTP 200, concurrency 1, fresh evaluation header, wall 75.0 s.
- First runner pass: **20/20 rejected with `RETRIEVAL_PROVENANCE_MISMATCH`** because the operator provenance declared policy `vectorize:federal-authority-v5-named-statute`; the serving responses actually reported `vectorize:hybrid-scope-evidence-v2`. The observations themselves were fresh (`scoreSource=computed`, `cache=bypass`), language-filtered, mode `hybrid`, with encoder and vector providers `ok` and 0 provider failures.
- Offline revalidation of the same stored observations with the observed policy: **ready true, 20 accepted, 0 rejected** (`eval-calibration-revalidated.json`; no new request). Candidate threshold `0.61857027`, calibration false acceptance 0/8, false rejection 1/12. The candidate was **not applied**; the deployed floor is unchanged.
- This was a provenance-file error, not a product failure, but the runner's own calibration report is the rejected one; the revalidation is the valid record.

## 5. Holdout (64 cases, concurrency 1, wall 364.7 s)

Report `eval-holdout.json`.

| Measure | EN | FR | Bar | Result |
| --- | ---: | ---: | --- | --- |
| Top-5 correct | **20/24** | 24/24 | >=22/24 each | **FAIL (EN)** |
| Rank-1 correct | 20/24 | 24/24 | reported | |
| Unsupported accepted | 0/8 | 0/8 | 0/8 each | PASS |
| False refusals | 3/24 | 0/24 | reported | |
| Accepted without gold | 1 | 0 | reported | |
| Errors / missing | 0 / 0 | 0 / 0 | all complete | PASS |
| Completed p50 / p95 | 5270.5 / 8809.8 ms | | <=8 s reference | p95 over 8 s |

- Overall: 64/64 completed, hit@1 44/48, hit@5 44/48, hit@10 44/48, MRR 0.9167; paired both-hit 20/24, only-EN 0, only-FR 4.
- The four English misses: `successor-C-10.4-57-en`, `successor-C-15.31-64-en`, `successor-I-21-26-en` returned no items (false refusals); `successor-E-5.401-5-en` returned one non-gold item (accepted without gold).
- Serving mix: 60 `hybrid`, 4 `vector-floor` fallbacks, 0 `rerank`; 0 provider failures; 64 fresh scores, 0 cache hits.
- The p95 `8809.8 ms` is over the 8 s reference; the formal c1/c4 p95 bar was not measured because the benchmark did not run.

## 6. Benchmark - not run

Per the packet's stop rule ("Any phase fails a bar ... stop"), the benchmark at concurrency 1 and 4 (2 levels x [2 warm-up + 20 measured] = 44 attempts) was not run after the holdout English Top-5 bar failed. p95 at c1/c4 is therefore unmeasured and 44 relay attempts of the packet were left unspent.

## 7. Spend

| Component | Value |
| --- | --- |
| Relay ledger | `relay-ledger.jsonl`, limit 135, **90 attempts reserved**: 4 diagnostic + 21 calibration + 65 holdout (87 `/api/statutes` + 3 discovery). 45 unspent. |
| Billable retrieval units (staging usage) | **84** = 20 calibration + 64 holdout, all HTTP 200. Discovery and the three HTTP 400s consume no unit (published pricing note: one unit per successful retrieval). Workspace `stage-20261022-main` fuse limit 1000; no HTTP 429. |
| Provider calls | encoder 84, vector 84, rows 84, **reranker 0** (hybrid reports it disabled); Jev 0. 0 provider failures; 4 fallback executions (vector-floor). |
| Dollar amount | **Not exposed to this worker.** Discovery reports `unitPriceUsd: null` and paid pricing determined by the billing plan; the usage DO has no admin read route. The cap was tracked by attempts and units, not by a dollar receipt I can read. |
| Cap | $5 hard total; the run stayed inside the approved attempt envelope (90 <= 135) and used 84 of the 128 billable retrieval units planned for calibration + holdout. |

## 8. Verdict

**FAIL** for D-01 on this candidate: holdout English Top-5 is **20/24**, below the 22/24 bar (French 24/24 passes; unsupported 0/8 in both languages; errors 0; missing 0). The benchmark was not run per the stop rule. The English result is two cases below the bar, spread across three false refusals and one accepted-without-gold.

## 9. Artifacts (outside git; SHA-256)

| File | SHA-256 |
| --- | --- |
| `provenance.json` | `59c87e0cb9af44a4e8dc715fa37fbdfdaff77f925f659418ab23494e4243f375` |
| `eval-calibration.json` (runner, rejected) | `1686e12ac0718355743956069dc8880d930a9cf9c2a145c1c0da7ee9bb39b699` |
| `eval-calibration-revalidated.json` | `78cfad1980f4de8b2596234538c5e4a4adfa627943af68daa88cf1ca186e71a0` |
| `eval-holdout.json` | `c5ca85c73ae1dae324e6c1a955a4040b51a6a39337866d32a95bbcb6abe1e860` |
| `relay-ledger.jsonl` | `8b3a32685193bd04c5d896342693ab05a6db0aa9032971579d867dfd73c2c9b6` |
| `relay-startup.log` | `2c67daf81c0afa99bbb3b2f9119c5ac7ef3f259d9a3300f3adcc58eb561b1639` |
| `calibration.log` | `62dd5d124716bf0f5593c9381ab0b3de9dd2e2c258481fca8f286fd6aee38823` |
| `holdout.log` | `33f93bd8254fd7a4ee8d2acbb54a6b5a7d788713e46949d50f576c99839df35d` |
| `diagnostic/discovery.json` | `59ef63b591f4af7c6dbd66afcb6d303b5263d1ac05215deb8d500d0ceb0b0bb8` |
| `diagnostic/retrieval-1.json` | `a764b0961d482bff6bc3491c7110c059c56e89c33fc4f71b5f217732c57e4d2c` |
| `diagnostic/retrieval-2.json` | `cf4ad3862497d854af3b8888c5907aeae9580bba8b6aa51a2af492fe90b181fd` |
| `diagnostic/retrieval-3.json` | `ce1896393395a6a2c68a75aed96a7953d12b9e557a070f76d6f0a2c5f93150b0` |

## 10. Notes and deviations

- The brief said the main checkout was clean at origin/main; it was clean but detached at `46fcd90`. It was not touched. Work happened in worktree `wt-d01run` (branch `eval/d01-capped-rerun`), checked out at `3ad4037` for the deploy and run.
- The diagnostic's four-attempt bound was consumed by three malformed requests, so the 502 investigation is inconclusive rather than reproduced.
- Calibration required an offline revalidation after the provenance-string error; no additional request was made for it.
- No production deploy, no starts change, no secret value read into any output.
