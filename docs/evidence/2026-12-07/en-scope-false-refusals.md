# EN scope and evidence false refusals - D-01 capped rerun diagnosis

**Date:** 2026-12-07
**Worker:** wave worker REF under EM `ses_db13caa8bffeZD7P9tTmITxcPE`
**Scope:** analysis plus one bounded lexical-scope change and deterministic tests. No hosted call, no deploy, no `starts` change, no secret. Every number below is read from the recorded D-01 reports, the repository source, or the committed evidence docs.

**Companion analysis:** [Provider latency and the 5 s decision timeout](latency-timeout-analysis.md) owns the latency and timeout measurements. This document owns the three non-timeout EN misses and the scope/evidence decision path. Where the two overlap (§3.4) this document only adds the correctness consequence.

## 1. Verdict

There is **no language-dependent threshold**. The Vectorize floor is one global constant, `VECTOR_FLOOR = 0.62` (`src/corpora/adapters.ts:88`), applied identically to EN and FR, and it does not gate the evidence-supported path at all: EN cases answered at 0.5816 and 0.5936 and FR at 0.5942 and 0.6120 on this run, while EN refused at 0.6233.

The EN shortfall is the sum of three distinct decision-layer effects:

1. **Lexical scope is lost when the interpretation model's Act proposal does not exactly equal a catalog title.** `resolveInstruments` (`src/corpora/hybrid-lexical.ts:61`) accepted only exact title equality. EN lost scope on 3 of 24 answerable cases, FR on 0 of 24. For `successor-C-10.4-57-en` this flipped between runs at an **identical vector score to eight decimals**: 40 candidates and a supported answer on Dec-6, 20 candidates and an insufficient refusal on Dec-7.
2. **The evidence verdict is itself a sampled LLM output.** `successor-I-21-26-en` had the same score (0.6688306), the same candidate count (20), and no lexical scope in **both** runs, yet evidence returned `supported` on Dec-6 and `clarify` on Dec-7. Nothing in the code or the inputs differed.
3. **An evidence timeout can answer without evidence.** `successor-E-5.401-5-en` spent the whole 5 s `DECISION_TIMEOUT_MS` on the evidence retry; `fallbackOnProviderJsonError` (`src/corpora/hybrid.ts:43`, `:160-171`) then returned vector-floor candidates with no evidence check, producing the accepted-without-gold miss.

`successor-C-15.31-64-en` is not a regression and not a floor effect: it scored 0.6016 and evidence returned `insufficient` on **both** dates. Its FR twin scored lower (0.5942) and answered because evidence returned `supported`.

The bounded part is (1): a unique containment match is now accepted when no exact title exists. (2) and (3) are model-sampling and timeout-policy decisions, not something a threshold edit can fix; options are in §7.

## 2. Sources

| Source | Value |
| --- | --- |
| Dec-7 serving run | `dist/evaluation/d01-capped-rerun-2026-12-07/eval-holdout.json` (SHA-256 `c5ca85c73ae1dae324e6c1a955a4040b51a6a39337866d32a95bbcb6abe1e860`), committed narrative `docs/evidence/2026-12-07/d01-capped-rerun.md` |
| Dec-6 serving run | `dist/evaluation/d01-2026-12-06/eval-holdout.json` (SHA-256 `6bd2d211d14354c35eb924aaf3547c4bcd6bc362068242ee5b80c824ec5eba22`), committed narrative `docs/evidence/2026-12-06/d01-staging-run.md` at `79f5c54` |
| Deployed candidates | Dec-6 `5857a9cb` (version `bd9ee84a`); Dec-7 `3ad4037` (version `6ef66daa`) |
| Corpus / policy | revision `855cdfc6...`, parser `statutes-v2`, policy `vectorize:hybrid-scope-evidence-v2` on both |
| Dataset | `v1-november-2026-11-16` (SHA-256 prefix `f72aa8b860034405`), 20 calibration + 64 successor holdout, identical on both runs |
| Decision code | `src/corpora/hybrid.ts`, `src/corpora/hybrid-lexical.ts`, `src/corpora/retrieval-observation.ts` at origin/main |

The two deployed commits differ, so the code difference was checked directly: `git diff 5857a9cb 3ad4037 -- src/corpora/hybrid.ts src/corpora/hybrid-lexical.ts src/provider-json.ts` is a lint/type refactor only (non-null assertions removed, the `ask` signature reshaped). The `ROUTE` and `EVIDENCE` prompt text, `OPENCODE_ZEN_DEEPSEEK_MODEL`, `max_tokens`, candidate limits and `DECISION_TIMEOUT_MS` are unchanged. The reranker strings differ in provenance, but the hybrid path sets `providers.reranker = 'disabled'` unconditionally and never calls it.

## 3. Evidence

### 3.1 Raw stage record

`score` is `preRefusalTopScore`, `cand` is `candidateCount`, `lex` is whether the scoped lexical index ran (false means `resolveInstruments` returned no scope, because `searchScoped` always returns an object once it runs).

| Pair | Lang | Dec-6 score | Dec-7 score | Dec-6 cand | Dec-7 cand | Dec-6 lex | Dec-7 lex |
| --- | --- | ---: | ---: | ---: | ---: | --- | --- |
| `successor-C-10.4-57` | en | 0.62326837 | **0.62326837** | 40 | **20** | true | **false** |
| `successor-C-10.4-57` | fr | 0.61967415 | 0.61967415 | 40 | 40 | true | true |
| `successor-C-15.31-64` | en | 0.6016179 | 0.6016179 | 39 | 39 | true | true |
| `successor-C-15.31-64` | fr | 0.59420663 | 0.59417045 | 38 | 39 | true | true |
| `successor-E-5.401-5` | en | 0.6244691 | 0.62461036 | 35 | 35 | true | true |
| `successor-E-5.401-5` | fr | 0.6156161 | 0.6156161 | 31 | 33 | true | true |
| `successor-I-21-26` | en | 0.6688306 | **0.6688306** | 20 | **20** | false | **false** |
| `successor-I-21-26` | fr | 0.66574174 | 0.6655172 | 39 | 39 | true | true |

| Pair | Lang | Dec-6 scope / decision / items | Dec-7 scope / decision / items | Evidence ms Dec-6 -> Dec-7 |
| --- | --- | --- | --- | ---: |
| `successor-C-10.4-57` | en | supported / answer / 1 | **insufficient / refuse / 0** | 1324 -> 1910 |
| `successor-C-10.4-57` | fr | supported / answer / 1 | supported / answer / 1 | 1778 -> 2492 |
| `successor-C-15.31-64` | en | insufficient / refuse / 0 | insufficient / refuse / 0 | 1125 -> 1409 |
| `successor-C-15.31-64` | fr | supported / answer / 1 | supported / answer / 1 | 1492 -> 2528 |
| `successor-E-5.401-5` | en | supported / answer / 1 | **insufficient / answer / 1 non-gold (vector-floor, retry)** | 1410 -> **5000** |
| `successor-E-5.401-5` | fr | supported / answer / 1 | supported / answer / 1 | 2929 -> 2683 |
| `successor-I-21-26` | en | supported / answer / 1 | **clarify / refuse / 0** | 1240 -> 3066 |
| `successor-I-21-26` | fr | supported / answer / 1 | supported / answer / 1 | 1831 -> 3292 |

### 3.2 `successor-C-10.4-57-en` - scope lost between runs

The vector score is identical to eight decimals, so the query vector and the index are the same on both dates. `candidateCount` halves from 40 to 20 exactly because lexical fusion stops contributing its 20 ids. Everything that feeds `resolveInstruments` is identical across the runs except `route.act`, the Act title proposed by the interpretation LLM:

- catalog instruments: same corpus revision and parser, therefore the same titles and offsets;
- `language`: `en` both times;
- question text: same holdout record;
- `inferred`: `route?.action === 'search' ? route.act : undefined` (`src/corpora/hybrid.ts:119`).

Therefore the interpretation output (the `action` and the proposed `act`) changed the scope outcome on Dec-7 after matching on Dec-6. Whether the proposal was empty, abbreviated ("Transportation Act"), or qualified is **not recorded** in the observation. The FR twin matched its title on both dates. The failure is the exact-match requirement, not a threshold: `scope` is a precondition for the lexical branch (`:138`), so with no scope the gold provision has to survive on vector rank alone and the evidence model has fewer good candidates to support.

### 3.3 `successor-I-21-26-en` - evidence verdict flipped on identical input

Both runs: score 0.6688306, `candidateCount` 20, `lexical` false. Scope was never resolved in either run, so the candidate list came from the same deterministic vector order, and the same top five passages were sent to the evidence model. Dec-6 returned `supported` with a matching quote; Dec-7 returned `clarify` (`hybrid.scope = 'clarify'`, 3066 ms). The only variable is the sampled output of the evidence call.

This is also why the FR twin is not a fair "same score" comparison: the FR question resolved scope (39 candidates from lexical fusion), so it was never the same candidate set as the EN run, even though the top vector score is nearly equal.

### 3.4 `successor-E-5.401-5-en` - evidence timeout accepted without gold

The initial evidence call returned `supported` with a quote that did not match any passage, so the code retried inside the same 5 s window (`evidenceRetry: true`). The retry hit the deadline at exactly 5000 ms. `ProviderJsonError` was caught and `vectorFloorFallback(candidates)` returned the above-floor vector candidate without any evidence check: one item, not gold, `mode = 'vector-floor'`, `fallback = true`, `scope = 'insufficient'`. The FR twin was supported in 2683 ms.

This is a correctness consequence of the fallback policy, not a scope bug. The latency analysis (§4 of the companion document) shows the 5 s cap costs only ~190 ms of p95 and that a global ~7.6 s deadline is the only bounded lever that meets the 8 s bar; this document does not re-open that.

### 3.5 `successor-C-15.31-64-en` - below the floor is not why it refused

Score 0.6016 is below the 0.62 floor, and it refused on both dates, but the floor is not the deciding gate in the hybrid path. The floor is consulted in exactly two places:

- `priorClarify && (!explicitFederal || (vectors[0]?.score ?? 0) < floor)` -> `clarify` (`src/corpora/hybrid.ts:135`);
- `vectorFloorFallback`, which filters fallback candidates to `score >= floor` (`:120-126`).

The evidence-supported path ignores it. That is why the FR twin answered at **0.5942**, `successor-C-5-10-en` answered at **0.5816**, `successor-C-5-4-en` at **0.5936** and `successor-C-1.68-14-fr` at **0.6120**, while `successor-C-10.4-57-en` refused at **0.6233**. The EN refusal came from the evidence model returning `insufficient` in 1409 ms; the FR twin's evidence returned `supported`. There is no EN/FR threshold difference here.

### 3.6 Scope census

Across the 24 answerable cases per language on Dec-7: EN resolved scope 21/24, FR 24/24. The three EN scope misses were `successor-C-10.4-57-en` (refused), `successor-I-21-26-en` (refused) and `successor-F-11-32-en` (answered). No FR case lost scope. This is the only EN-specific asymmetry found; the evidence-stage variance is common to both languages but happened to be uniform on the FR side of this run.

## 4. What is deterministic and what is not

Deterministic and identical across the two runs: corpus revision, parser, policy, embedding model, vector index, question text, language filter, catalog contents, and the code path (refactor-only diff). The vector score for `successor-C-10.4-57-en` is bit-identical.

Not deterministic: the interpretation JSON (Act proposal and action) and the evidence JSON (status, candidate, quote). Both are single sampled calls to `deepseek-v4.1-flash` through the inference gateway, with no temperature, seed or replay recording. The observation records only their downstream booleans (`interpretation`, `lexical`, `evidence`, `scope`), not their outputs, so the exact route proposal cannot be replayed offline.

The Dec-6 evidence itself records the same conclusion: "The hybrid interpretation step is nondeterministic; both runs pass the bars" (`docs/evidence/2026-12-06/d01-staging-run.md`), after the MP-02 run on the same candidate scored EN 22/24 / FR 23/24 and the D-01 run scored EN 22/24 / FR 24/24.

## 5. Bounded change in this PR

`resolveInstruments` now accepts a **unique containment match** when no exact title exists:

- exact title equality still wins and is unchanged;
- otherwise, if the proposed title and a catalog title contain one another (word-boundary phrase containment after accent folding) and the shorter side has at least two words, the match is accepted only when one instrument remains after keeping the most specific title;
- the language lens is applied before matching, as before.

This is additive: it can only activate when the current code would return no scope, so it cannot change a currently resolved scope. It addresses one mode of the EN scope loss (an abbreviated or qualified proposal). It does **not** address an empty proposal, a wrong-Act proposal, or the evidence-stage sampling in §3.3; those need the options in §7. It is a robustness fix, not a claimed D-01 remedy, and it was not tuned on the holdout - the tests use synthetic Act titles.

## 6. Tests

`test/hybrid-retrieval.test.ts` (9 tests, no network, no R2/D1 binding):

- `resolveInstruments` exact EN and FR proposals resolve; a FR title is not matched under the EN lens; a unique abbreviation resolves symmetrically in both languages; an ambiguous abbreviation is refused while an exact title still resolves; a one-word proposal is refused.
- Hybrid EN/FR parity: with the same evidence verdict, both languages answer when evidence supports **below** the floor (0.55), and both refuse when evidence is insufficient **above** the floor (0.9). This is the no-language-threshold invariant.
- Evidence timeout: with fake timers, the first evidence call returns a supported decision with an unmatched quote and the retry hangs; the request returns the above-floor vector candidate with `mode = 'vector-floor'`, `fallback = true`, `scope = 'insufficient'` and `evidenceRetry = true` - pinning the accepted-without-gold path.

Verified locally with the pinned Bun's dependency tree on Node: 9 passed; `tsc -p tsconfig.json --noEmit` exit 0; the existing `endpoints.test.ts` hybrid cases (8) still pass.

## 7. Options

| # | Option | What it changes | Cost / risk | Evidence needed |
| ---: | --- | --- | --- | --- |
| 1 | **Record the scope source** in the retrieval observation: `named` / exact proposed / near proposed / none, and the evidence status. No content, no question text. | Observability only | Low: one optional schema field plus tests | A replay of the recorded reports is not possible; a future run would show whether EN proposals are empty or near-miss |
| 2 | **Unique near-miss matching** (this PR) | Recovers scope when the proposal is a containment variant | Low: additive, precision-guarded, not proven on the specific cases | A future run's scope census (EN should move toward 24/24) |
| 3 | **Deterministic decoding** for the two JSON stages (temperature 0 or a fixed seed), if the gateway honours it | Removes sampling flips like §3.3 | Medium: unverifiable without a hosted call; could change every case | A paired repeat run with identical inputs and identical outputs |
| 4 | **Evidence timeout policy**: refuse instead of returning vector-floor candidates, or move to the global deadline proposed by LAT | Removes accepted-without-gold; may convert it to a false refusal | Product decision: touches recall and the 8 s latency bar | LAT's cap table; a product decision on recall vs wrong-answer tolerance |
| 5 | **Keep the floor and bar as they are**; treat Dec-6 22/24 as at-bar, not stable | Nothing | Zero | Multiple runs before reading the bar; the two Dec-6 runs already differ by one FR case |

The 0.62 floor is explicitly not lowered by this change.

## 8. Artifacts

- Dec-7 holdout report: `dist/evaluation/d01-capped-rerun-2026-12-07/eval-holdout.json`, SHA-256 `c5ca85c...` (host-local, outside git); committed summary `docs/evidence/2026-12-07/d01-capped-rerun.md`.
- Dec-6 holdout report: `dist/evaluation/d01-2026-12-06/eval-holdout.json`, SHA-256 `6bd2d21...` (host-local, outside git); committed summary `docs/evidence/2026-12-06/d01-staging-run.md` at `79f5c54`.
- Latency and timeout analysis: `docs/evidence/2026-12-07/latency-timeout-analysis.md` (PR 132).
- Tests: `test/hybrid-retrieval.test.ts`; production change: `src/corpora/hybrid-lexical.ts`.
