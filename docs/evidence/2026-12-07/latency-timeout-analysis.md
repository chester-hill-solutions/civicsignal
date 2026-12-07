# Provider latency and the 5 s decision timeout - D-01 local analysis

**Date:** 2026-12-07
**Worker:** wave worker LAT under EM `ses_db13caa8bffeZD7P9tTmITxcPE`
**Scope:** analysis only. No hosted call, no deploy, no `starts` change. Every number below was computed locally from recorded D-01 artifacts, the repository source, and the local corpus files.

**Lineage.** The CoS read-only analysis of PR 129 found latency systemic: p95 8.81 s, interpretation ~53% and evidence ~40% of the time, both LLM stages ~2x the Dec-6 run, and 4 requests at the 5 s `DECISION_TIMEOUT_MS` cap. This document checks those claims against the artifacts and prices the bounded options.

**Verdict in one paragraph.** The 2x shift is not a code change: the deployed commits differ, but the hybrid code diff between them is a lint/type refactor, the model constant is identical, and *every* stage - including local R2 reads and D1 row loads - ran 1.7-2.4x slower on Dec-7. That is environmental (provider/platform), not something a local patch removes. The 5 s cap itself costs only ~190 ms at p95: if the four capped stages had completed at their stage medians, p95 would still be 8.62 s. Consequently no timeout setting reaches 8 s without truncating at least 8 answerable evidence decisions; a global ~7.6 s stage deadline is the only bounded lever that meets the measured bar, and it does so by degrading roughly 1 in 8 answerable requests to the vector-floor fallback. Candidate reduction and caching are measured to be near-useless on this workload.

## 1. Sources and method

| Source | What it provides |
| --- | --- |
| `eval-holdout.json` from the D-01 capped rerun (`d01-capped-rerun-2026-12-07`, artifact SHA-256 `c5ca85c...` per the D-01 evidence) | 64 holdout requests, per-request stage timings, modes, decisions, items |
| `eval-calibration.json` from the same run | 20 calibration requests, same fields |
| `eval-holdout.json` from the 2026-12-06 D-01 run (`d01-2026-12-06`) | 64 holdout requests for the latency-shift comparison |
| `provenance.json` of both runs | deployed versions/source commits, corpus revision, policy |
| `src/corpora/hybrid.ts`, `src/provider-json.ts` | the code path under analysis |
| `src/eval/data/v1-successor-questions.json` | the 64 questions, languages, gold rows |
| `data/corpus/justice-laws-xml` | source statute XML for passage-length measurements |

Stage times are the server-side `hybrid.timingsMs` recorded by `retrieveHybrid`; request time is the observation's outer `elapsedMs` (it includes ~285 ms mean outside the recorded stages: encoder+vector, catalog read, relay/serving). Percentiles are nearest-rank over 64 samples, so p95 is the 61st value and small changes can reorder the tail.

## 2. Where the time goes

Dec-7 capped rerun, 64 holdout requests (ms):

| Stage | n | mean | p50 | p90 | p95 | max | sum | share of request time |
| --- | ---: | ---: | ---: | ---: | ---: | ---: | ---: | ---: |
| interpretation | 64 | 2848 | 2615 | 4700 | 4916 | 5000 | 182257 | 50.0% |
| evidence | 48 | 2885 | 2683 | 4456 | 4665 | 5000 | 138462 | 38.0% |
| rows | 48 | 356 | 373 | 433 | 435 | 511 | 17092 | 4.7% |
| lexical | 45 | 192 | 172 | 301 | 326 | 457 | 8645 | 2.4% |
| non-stage overhead | 64 | 285 | 271 | 357 | 379 | 507 | 18260 | 5.0% |
| **request elapsed** | 64 | **5699** | **5271** | **8360** | **8810** | **9135** | **364716** | 100% |

The CoS shares reproduce: interpretation ~50% (they measured ~53% on a different denominator) and evidence ~38% (they measured ~40%). Reranking contributes zero: `hybrid.ts` sets `observation.providers.reranker = 'disabled'` unconditionally, the run reports 0 reranker calls, and the serving mix is 60 `hybrid` + 4 `vector-floor`, 0 `rerank`.

Dec-6 comparison (same 64 questions, same corpus revision, same policy):

| Stage | Dec-6 mean | Dec-7 mean | Ratio | Dec-6 sum | Dec-7 sum |
| --- | ---: | ---: | ---: | ---: | ---: |
| interpretation | 1174 | 2848 | **2.43x** | 75109 | 182257 |
| evidence | 1372 | 2885 | **2.10x** | 65866 | 138462 |
| rows | 206 | 356 | 1.73x | 9902 | 17092 |
| lexical | 104 | 192 | 1.81x | 4777 | 8645 |
| request elapsed | 2768 | 5699 | 2.06x | 177149 | 364716 |

The two LLM stages account for ~96% of the absolute increase (179.8 s of the 187.6 s added across the run). The p95 moved from 3870 ms to 8810 ms.

## 3. The 2x shift is not explained by the deployed code

The Dec-6 run served source `5857a9cb`; the Dec-7 run served `3ad4037` (`civicsignal-v1-stage-api-20261022` version 16). Locally checkable facts:

- `OPENCODE_ZEN_DEEPSEEK_MODEL` is `deepseek-v4.1-flash` at **both** commits; the prompts, candidate limits, `max_tokens` and `DECISION_TIMEOUT_MS` are unchanged.
- The diff `5857a9cb..3ad4037` for `hybrid.ts`, `hybrid-lexical.ts` and `provider-json.ts` is a lint/type refactor (non-null assertions replaced, `ask` signature reshaped, no behavioural change to call counts, prompt text, candidate count or timeout).
- Both runs used corpus revision `855cdfc...`, parser `statutes-v2`, policy `vectorize:hybrid-scope-evidence-v2`, and the same encoder model.
- The slowdown is uniform across stages that never touch the LLM provider: R2 lexical search 1.81x and D1 row loads 1.73x. The same 64 questions produced identical `preRefusalTopScore` values on both dates for the cases examined (e.g. `successor-C-10.4-57-en` 0.62326837), so retrieval inputs were stable while wall time doubled.

The remaining differences that *could* matter cannot be checked from here: the Dec-6 deployment note says the Workers AI embedder fallback was active while Dec-7 preserved `ENCODER_TOKEN` (encoder only - it is not one of the doubled stages), and the provenance reranker strings differ while the observations report reranking disabled in both. Provider-side load, colo placement or platform CPU contention are the plausible causes; none of them is a local patch. A quiet re-measurement (a future hosted run with fresh permission) would separate them.

## 4. What the 5 s timeout actually does

`DECISION_TIMEOUT_MS = 5000` is **per `ask` call**, not a request budget. `ask` passes it to `providerJsonOnce`, which enforces one deadline per exchange (timer + `AbortController` + elapsed checks) and has **no retry**. Because interpretation and the evidence stage each get their own 5 s, the worst-case LLM exposure of one request is ~10 s plus non-LLM stages.

On expiry `providerJsonOnce` throws `ProviderJsonError('timeout')`:

- **Interpretation** (`Promise.allSettled` alongside the catalog read and encoder+vector): `route` is undefined and `observation.fallback` is true. If `resolveInstruments` still finds a named Act, the request continues without the route (lexical uses the raw question). Otherwise `vectorFloorFallback()` runs: `mode = 'vector-floor'`, `scope = 'insufficient'`, and it returns the vector matches whose score clears the floor - or `[]` if there are none.
- **Evidence** (`fallbackOnProviderJsonError`): the error is caught and `vectorFloorFallback(candidates)` returns up to 5 vector-floor candidates **without any evidence check**. This is the mechanism by which a timeout can produce an accepted non-gold answer.
- **Evidence retry**: if the first evidence call returns a `supported` decision whose quote does not match the passage, the retry gets `5000 - elapsed`. The retry shares the original window; a slow first call can leave it almost no budget. One retry occurred in the 64 requests.

Wasted work on expiry: the provider HTTP call is aborted client-side but the provider-side generation is already spent (the usage ledger counts retrieval units, not LLM provider calls, so the waste is not visible in it); a retry can spend two provider calls inside one 5 s window; and the fallback discards whatever the evidence stage had produced.

**Outcome coupling in this run.** The 4 requests that hit exactly 5000 ms are exactly the 4 fallback executions (0 provider failures were reported, so every fallback was a timeout):

| Case | Answerable | interpretation | evidence | retry | Result |
| --- | --- | ---: | ---: | --- | --- |
| `successor-E-5.401-5-en` | yes | 3045 | 5000 | yes | vector-floor, 1 non-gold item (**accepted without gold**) |
| `successor-P-8.6-6.1-fr` | yes | 3223 | 5000 | no | vector-floor, 5 items |
| `successor-unsupported-election-newspaper-fr` | no | 5000 | - | no | vector-floor, refuse |
| `successor-unsupported-roncarelli-reasons-fr` | no | 5000 | - | no | vector-floor, refuse |

So a timeout **did** cause an accepted-without-gold outcome (`E-5.401-5-en`; its French twin was supported in 2683 ms). The false-refusal mechanism (fallback with no above-floor candidates) exists but did not strike an answerable case in this run: the two interpretation timeouts were on unanswerable questions and still refused.

**Latent 502 path.** If the first evidence call returns at >= 5000 ms with a `supported` but unmatched quote, `remaining <= 0` makes the code return that unmatched decision; the caller then throws `The search evidence does not match a retrieved passage`, which surfaces as a 502 instead of a bounded fallback. It did not occur in these 64 requests, but it is reachable and is the only timeout-adjacent correctness hole found that a small change could close.

## 5. Cap-hit and miss census

Interpretation time separates by answerability (Dec-7):

| Group | n | mean | p50 | p95 | max |
| --- | ---: | ---: | ---: | ---: | ---: |
| answerable | 48 | 2424 | 2420 | 3604 | 3886 |
| unanswerable | 16 | 4120 | 3935 | 5000 | 5000 |

No answerable request hit the interpretation cap. All 7 requests at >= 4500 ms interpretation were unanswerable refusals. Evidence, by contrast, only runs on answerable requests (n=48, mean 2885, p95 4665).

The four English misses in the D-01 report, against Dec-6:

| Case | Dec-6 | Dec-7 | Cause |
| --- | --- | --- | --- |
| `successor-C-10.4-57-en` | hit (supported) | refuse `insufficient` | interpretation output resolved no scope, so lexical was skipped (20 vs 40 candidates); evidence took 1910 ms and returned insufficient. **Not a timeout.** |
| `successor-C-15.31-64-en` | miss | refuse `insufficient` | evidence returned insufficient in 1409 ms; **not a timeout**, and already a miss on Dec-6. |
| `successor-I-21-26-en` | hit (supported) | refuse `clarify` | evidence returned `clarify` after 3066 ms; same `preRefusalTopScore` 0.6688306 both runs. **Not a timeout.** |
| `successor-E-5.401-5-en` | hit (supported) | vector-floor, non-gold item | evidence initial + retry consumed the 5 s window. **Timeout-caused.** |

That is 1 timeout-caused miss and 3 decision-layer/model-output variations, which matches the CoS note and the separate REF task.

## 6. What a timeout change can and cannot buy (simulated on recorded timings)

Method: for each of the 64 recorded requests, `elapsed' = (elapsed - sum of stages) + sum of min(stage, cap)`, then nearest-rank p95. Truncation is assumed to take the same fallback path the code already takes on timeout. Values above 5000 are right-censored, so **raising** the cap cannot be simulated and can never lower p95. "Truncated" counts requests whose stage would be cut, split by answerable/unanswerable.

| Variant | p95 (ms) | Truncated (answerable / unanswerable) |
| --- | ---: | --- |
| status quo (5 s per stage) | **8810** | - |
| interpretation cap 4000 | 8810 | 0 / 7 |
| interpretation cap 3000 | 8206 | 16 / 15 |
| evidence cap 4000 | 8167 | 9 / 0 |
| evidence cap 3500 | 7667 | 11 / 0 |
| both caps 4000 | 8167 | 7 / 9 |
| shared LLM budget 7000 | 7835 | 9 / 0 |
| shared LLM budget 6000 | 6866 | 16 / 0 |
| global stage deadline 7600 | 7870 | 8 requests (all answerable) |
| global stage deadline 7300 | 7570 | 9 requests (all answerable) |
| global stage deadline 8000 | 8270 | 7 requests (all answerable) |
| p95 if cap hits had taken stage medians | 8623 | - |

Reading the table:

- **The cap is not the p95 problem.** Eliminating the four cap hits entirely (replacing them with median stage times) leaves p95 at 8623 ms. The systemic shift dominates.
- **The 8 s bar is a tail-truncation decision.** Every variant that gets under 8000 ms truncates at least 8 answerable requests; the only setting that cuts none (interpretation 4000) does not move p95 at all.
- **A global deadline dominates flat caps.** For the same p95 region it truncates fewer requests than a flat evidence cap (8 vs 11 at ~7.7-7.9 s) because it spends the budget only on the slowest requests instead of every request that happens to have a slow evidence call.
- **The global deadline must be ~7.6 s, not 8 s,** to meet the bar as measured: the eval's p95 is outer request time, which adds ~300 ms of relay/serving overhead outside the stages (8000 ms stage deadline -> 8270 ms measured p95).
- The 20 calibration requests from the same run were faster (interpretation p50 1516, evidence p50 1336, elapsed p95 5727), on a different question set, which is consistent with substantial provider variance even within one session.

## 7. Candidate reduction, caching and parallelism

**Candidate reduction (5 -> 3 passages before the evidence call).** Measured input sizes:

- `EVIDENCE` prompt: 1154 characters; `ROUTE` prompt: 1127 characters.
- Gold passage text (n=48): p50 357, p90 1226, p95 1412, max 1559 chars, mean 546.
- Statute sections sampled from 15 acts (3949 sections): p50 135, p90 346, p95 427, p99 642, max 1714 chars; none exceed the 3000-char truncation, 1 exceeds 1500.
- A 5-passage evidence input is therefore roughly 2300-4000 chars (~600-1000 tokens). Dropping to 3 passages saves ~340-1100 chars (~85-275 tokens).

Expected latency effect: a prefill reduction of a few hundred tokens on a call whose measured median is 2683 ms - likely tens of milliseconds, far below the 810 ms gap; it cannot be measured without a hosted call, and the correctness risk is real (the gold may be candidate 4 or 5; the observations do not record the chosen candidate index, so that risk cannot be quantified locally). The 3000-char truncation is not binding and should not be reduced without evidence.

**Caching/dedup of evidence calls.** The 64 holdout questions have 64 unique normalized question texts (32 EN/FR pairs, each pair with different text); the evidence input includes the question, so no two evidence calls are identical. Exact-match caching therefore saves **zero** calls on this workload, and the evaluation deliberately requests fresh scores (`cache = bypass`). It could only help production repeat traffic, whose repeat rate is unknown here. Cross-run caching would make reruns non-independent and is not an evaluation remedy.

**Parallelism.** Interpretation already runs concurrently with the catalog read and encoder+vector. Evidence is inherently serial after fusion + row load. Speculative evidence on vector-only candidates could hide up to the interpretation time (~2.4 s median) in the best case, but it doubles provider spend when the speculative candidate set differs, needs a way to discard/merge a wrong speculation, and risks returning evidence for a candidate that is no longer in the final set. It is not a bounded, safe fix and was not implemented.

**Reranking.** Zero cost in this path (disabled), so there is nothing to tune.

## 8. Ranked options

| Rank | Option | Expected p95 effect (local sim) | Correctness risk | Test plan |
| ---: | --- | --- | --- | --- |
| 1 | **Global stage deadline ~7.6 s** (thread a deadline through `retrieveHybrid`; clamp every `ask` to the remaining budget; keep current fallbacks) | 7870 ms measured-equivalent (meets the 8 s bar) | 8/64 answerable requests degrade to vector-floor late in the run; of the 2 answerable fallbacks observed, 1 returned the gold (inferred from FR hit@5 24/24) and 1 returned a non-gold item, so several top-5 losses are expected | Unit-test the deadline arithmetic and abort in `provider-json.test.ts`; extend the existing `endpoints.test.ts` hybrid fixture with a hanging provider (fake timers or an injected budget) and assert fallback shape, no 502, and `evidenceRetry`; add a p95 calculator fixture test |
| 2 | **Interpretation cap 4000** (tail-only) | none at p95 (8810) | none observed: the 7 truncations were unanswerable refusals | Same fixture: slow interpretation -> vector-floor refusal for an unanswerable question; assert answerable cases never depend on the cap |
| 3 | **Fix the latent 502** (`remaining <= 0` with an unmatched supported quote should fall back, not throw) | none | low; turns a 502 into the existing fallback (which can itself return non-gold items) | `endpoints.test.ts`: evidence returns supported + bad quote at the deadline; assert 200 with vector-floor instead of 502 |
| 4 | **Evidence cap 4000 / shared 7 s budget** | 8167 / 7835 | 9 answerable evidence decisions truncated; accepted-without-gold or false-refusal possible | Same fixture with an evidence-only hang; assert the fallback and count provider calls |
| 5 | **Candidate reduction 5 -> 3** | likely tens of ms; unmeasurable locally | gold could be candidate 4-5; unquantified | Assert the evidence request contains 3 passages; rerun a labelled set before trusting it |
| 6 | **Evidence caching** | 0 on this workload | cache-key correctness; stale evidence | Cache-key unit tests; measure production repeat rate first |
| 7 | **Speculative evidence parallelism** | up to ~2.4 s in the ideal case | high: double spend, wrong speculation, index mismatch | Would need a replay harness that can compare speculative vs final candidate sets |

Options 1-3 are the only ones worth engineering. Option 1 is a product decision (latency bar vs top-5 quality), not a safe unilateral fix; this analysis does not implement it. Option 2 is nearly free but does not solve p95. Option 3 is a bounded correctness fix that could be a small PR if the REF/decision-layer work is not already editing `hybrid.ts`.

## 9. Measured, estimated, not measurable

| Kind | Items |
| --- | --- |
| **Measured (local artifacts)** | stage times, request times, modes, decisions, cap hits, retry count, miss timings; stage-times by answerability; Dec-6/Dec-7 ratios; question uniqueness; prompt and passage character lengths |
| **Estimated** | counterfactual p95 under caps/deadlines (assumes truncation -> the existing fallback and unchanged non-stage overhead); token counts from a 4 chars/token heuristic; fallback hit rate (2 samples) |
| **Not measurable locally** | the true uncapped latency of the 4 capped stages; provider-side cause of the 2x shift; candidate index of the gold; production repeat rate; per-call token cost |

## 10. Reproduction

All commands are read-only and run against the recorded artifacts:

```sh
# per-request stage rows
jq -r '.observations[] | (.retrieval[0] // {}) as $r | ($r.hybrid // {}) as $h | ($h.timingsMs // {}) as $t |
  [.id, (.elapsedMs|round), ($t.interpretation // 0), ($t.lexical // 0), ($t.rows // 0), ($t.evidence // 0)] | @tsv' eval-holdout.json

# duplicate-question check
jq -r '.questions[].question' src/eval/data/v1-successor-questions.json | python3 -c "import sys,unicodedata,re; t=[re.sub(r'\\s+',' ',unicodedata.normalize('NFKC',l).lower()).strip() for l in sys.stdin]; print(len(t), len(set(t)))"
```

The cap/deadline simulations are `elapsed' = (elapsed - sum(stages)) + sum(min(stage, cap))`, with nearest-rank percentiles; they are a short script over the same TSV rows.

## 11. Limitations

- One run, 64 requests, concurrency 1; p95 is the 61st sample and is sensitive to single cases.
- The 4 capped values are right-censored at 5000 ms; raising the cap cannot be evaluated from this data.
- Only 2 answerable fallbacks were observed, so the fallback hit-rate estimate is weak.
- The observations record returned items, not the candidate list or the chosen candidate index; passage-size estimates use gold text and the local XML corpus as proxies.
- The provider-side cause of the 2x shift (load, routing, colo, platform CPU) is not observable from this repository.
