# D-01 staging hybrid run — D-01 worker evidence, 2026-12-06

Worker: D-01 worker for EM ses_db3ebae52ffe1BGetDDM0QdnxA (CoS
ses_db776b647ffe7ihICKIEFtaLRo). This run does not duplicate the
separate MP-02 worker execution (worker ses_db3f68447ffeBHbVIvOj0eZGpX,
worktree worker-mp02-d01, branch worker/mp02-d01-qualification); no
MP-02 qualification step was run here. All timestamps UTC. No
production deploy. `starts_enabled` remained "0" throughout
(read-only verified before deploy, after deploy, and post-run at
2026-12-06T16:58:22Z). Pinned Bun 1.3.5
(`~/opencode/bun135/bin/bun`) unless noted.

## Base and worktree

- Fetched `origin/main`: `5857a9cbfd7a0ccf3e7a375818de3e5ec51fcea6`
  (short `5857a9c`) at run start.
- D-01-only worktree: `/Users/ladmin/WebProjects/civicsignal-d01`,
  branch `worker/d01-qualification`, based exactly on that SHA. The
  shared main checkout and the MP-02 worker worktree were not edited.
- Board claims held before editing: this file, the MP-01 candidate
  packet, and (temporarily) `services/api-worker/cloudflare.config.ts`.

## Jev probe (first, before provisioning-driven runs)

- One request only: POST `https://opencode.ai/inference/systemone/v1/systemone`,
  model `jev-1.13`, minimal single-noul fixture, token read
  programmatically from `~/WebProjects/oc_api` inside the probe script.
- 2026-12-06T16:48:08.262Z to 16:48:08.540Z. **HTTP status 200**
  (status only recorded; response body not retained). The 402 stop
  branch did not trigger; holdout/benchmark spend was not at risk.

## Staging provisioning and deploy

- Temp staging config derived from
  `services/api-worker/cloudflare.config.ts` (claimed, uncommitted):
  worker `civicsignal-v1-stage-api-20261022`, stage D1
  `e0fa8e43-82f9-4864-b237-6e82d77a860c` for both `CIVIC_DB` and
  `AUTH_DB`, stage KV `46eabd7a195049d3b66d4d0fd3637f11`, stage R2
  `civicsignal-v1-stage-corpus-20261022`, stage Vectorize
  `civicsignal-v1-stage-statutes-20261022`, `ApiKeyUsageDO`, `AI`
  binding, `CORPUS_TEXT_MODE=r2`, `HYBRID_SEARCH=on`, no
  `ENCODER_SERVICE` binding. Restored after deploy; restored file
  SHA-256 `2eded3577e0685c8bff210913b470247e0a02edd82f247f77ff95b8775b244da`
  matches the pre-deploy original.
- Secrets by name only: `JEV_KEY` and `SEARCH_ZEN_KEY`, both set
  from the single funded oc_api token value, read programmatically
  into a 0600 temp secrets file outside the repo and passed with
  `cf deploy --secrets-file`. **Temp secrets file deleted after
  deploy (verified absent).** No secret value appears in this doc,
  git, logs, or board text. (`ENCODER_TOKEN` pre-exists on the
  staging script; with no `ENCODER_SERVICE`/`ENCODER_URL` the code
  path `queryEmbedderFor` falls through to the Workers AI embedder.)
- Deploy (staging target only, account named on the command):
  version `bd9ee84a-ec3a-41d7-9ca5-164f7eb866f5` (version 13, tag
  `d01-5857a9c-run2`), deployment
  `d321d5e3-604e-4cc7-99e8-8fc35d4ec0f3` at 100%, created
  2026-12-06T16:50:10.416407Z. Exact candidate is the base SHA above.
  Production worker `civicsignal` was not a deploy target.
- Readback after deploy: deployment list first entry is the new
  deployment; version bindings show `HYBRID_SEARCH` on, `AI`
  present, no `ENCODER_SERVICE`; secrets list names `JEV_KEY`,
  `SEARCH_ZEN_KEY` (plus pre-existing `ENCODER_TOKEN`).
- MP-01 binding frozen to candidate `5857a9c` + version
  `bd9ee84a-ec3a-41d7-9ca5-164f7eb866f5`: see the freeze record
  appended to `mp01-candidate-packet-draft.md` in this commit.
- Corpus provenance (build provenance from discovery + corpus state +
  deploy output): revision
  `855cdfc65207a6906c414e09a77d7f93267c5356`, parser `statutes-v2`,
  277,666 rows, as of 2026-11-16, last run 2026-11-23T13:48:58.917Z;
  upstream `justicecanada/laws-lois-xml` head read 2026-12-06T16:51:35Z
  is the same revision (committed 2026-11-16T15:21:51Z); encoder
  `embeddinggemma-2-270m`/768. Retrieval policy
  `vectorize:hybrid-scope-evidence-v2`, reranker `deepseek-v4.1-flash`.

## Smokes (direct, pre-relay, counted separately)

2026-12-06T16:51:47Z to 16:51:52Z, 2 requests: discovery 200
(encoder and corpus as above); one hybrid topic search 200 in
3,945 ms, scoring mode `hybrid`, policy
`vectorize:hybrid-scope-evidence-v2`, 0 provider errors.
Temporary eval key `redacted-revoked`
(workspace `stage-20261022-main`, capability `civicsignal.retrieve`)
was minted into stage AUTH D1 for these runs and **revoked after the
runs (status verified `revoked`)**; the raw key lived only in a 0600
temp env file outside the repo, deleted after revocation.

## Request accounting (caps: 128 holdout / 4000 benchmark / 48 hours)

Relay: `scripts/staging-request-proxy.ts` to the staging origin,
fresh ledger, limit 160. **Reserved 159/160**: 1 health discovery +
holdout (1 discovery + 64 retrieval) + benchmark (1 discovery +
4 warmup + 88 measured).

- Jev probe: 1 (above, provider request, not a target retrieval).
- Direct smokes: 2 target requests.
- Holdout retrieval: **64 / 128 cap** (concurrency 1).
- Benchmark retrieval: **92 / 4000 cap** (88 measured + 4 warmup;
  concurrency 1 and 4).
- Total target requests: 161 (159 relayed + 2 direct).
- Run window 2026-12-06T16:48:08Z to 16:57:56Z, well inside 48 hours.
  Neither cap was reached; no stop triggered.
- Cumulative transparency: the separate MP-02 worker run earlier on
  2026-12-06 spent 64 holdout retrieval and 92 benchmark retrieval on
  the same candidate (its staging version `2379ed98`). Across both
  runs: holdout retrieval 128/128 (at cap, not over), benchmark
  retrieval 184/4000.

## Holdout results (64 cases, concurrency 1, 2026-12-06T16:52:34Z–16:55:31Z)

Report: `dist/evaluation/d01-2026-12-06/eval-holdout.json`
(SHA-256 `6bd2d211d14354c35eb924aaf3547c4bcd6bc362068242ee5b80c824ec5eba22`).
Dataset `v1-november-2026-11-16` (SHA-256 prefix `f72aa8b860034405`).

| Measure | EN | FR | Bar |
|---|---|---|---|
| Top-5 correct (of 24 answerable) | 22/24 | 24/24 | >=22/24 both PASS |
| Rank-1 correct | 22/24 | 24/24 | reported |
| Unsupported accepted (of 8) | 0/8 | 0/8 | 0/8 PASS |
| False rejections | 1 | 0 | reported |
| Accepted without gold | 1 | 0 | reported |
| Request errors | 0 | 0 | separate |
| Missing | 0 | 0 | separate |

Overall Hit@5 46/48; paired both-languages 22/24 pairs (only-French
2, only-English 0). Completed latency (64 samples, through relay):
p50 2.978 s, **p95 3.870 s**, max 4.993 s. Serving observations:
64 hybrid, 0 provider failures (encoder/vector/reranker/rows),
0 fallbacks, 0 cache hits.

## Benchmark (44 measured + 2 warmup per level, 2026-12-06T16:55:44Z–16:57:56Z)

Report: `dist/evaluation/d01-2026-12-06/benchmark.json`
(SHA-256 `3ce8a297f6ad3f1c4b55845436bcc8ef78a0e6076a91da70ca2a8f9f64531e55`).

| Concurrency | Completed | Errors | p50 | p95 | Wall |
|---|---|---|---|---|---|
| 1 | 44/44 | 0 (warmup failures 0) | 2.467 s | **3.665 s** | 97.2 s |
| 4 | 44/44 | 0 (warmup failures 0) | 2.492 s | **3.495 s** | 25.3 s |

All 88 measured: mode hybrid, 0 provider failures, 0 fallbacks,
0 cache hits. Latency includes local relay overhead; cache state was
uncontrolled with explicit warmups (runner-reported).

## Receipts and hashes (no secret values)

- Deployed version `bd9ee84a-ec3a-41d7-9ca5-164f7eb866f5`;
  deployment `d321d5e3-604e-4cc7-99e8-8fc35d4ec0f3`.
- Eval key id `redacted-revoked` (revoked).
- `eval-holdout.json` SHA-256
  `6bd2d211d14354c35eb924aaf3547c4bcd6bc362068242ee5b80c824ec5eba22`.
- `benchmark.json` SHA-256
  `3ce8a297f6ad3f1c4b55845436bcc8ef78a0e6076a91da70ca2a8f9f64531e55`.
- `provenance.json` SHA-256
  `3ae4c95600e3d1f3d41f23d5305c70a5852f097f142242588ef0f775523252ab`.
- `relay-ledger.jsonl` SHA-256
  `241033c194da7c10814a269d31675c1c015cc82f52bf7cf224171fceb146d40f`
  (159 reservations; ledger records seq/method/pathname/time only).

## Tests (pinned Bun 1.3.5)

`bun x vitest run test/eval-v1.test.ts test/eval-v1-observed.test.ts
test/eval-v1-target.test.ts test/encoder-fallback.test.ts` ->
4 files, **41 passed, 0 failed** (2026-12-06T16:58Z). The deployed
bundle is the exact candidate with no product code change; tests are
regression evidence for the eval/fallback paths exercised.

## Failures split

Product: none in the measurements — 0 request errors, 0 missing,
0 provider failures across holdout and benchmark. Scored accuracy
outcomes (not errors): EN 1 false rejection and 1 accepted-without-gold;
FR none. EN Top-5 lands exactly on the 22/24 bar.

Environmental / operator:
1. First holdout invocation used the bundled October dataset and
   failed selection before any retrieval request (0 spent); reran
   with the November dataset above.
2. `cf deploy --dry-run` before the documented per-service install
   failed on vite/BOS resolution; resolved via the per-service
   `bun install` + `cf build` pattern in
   `scripts/deploy-cf.sh`/`docs/deploy-entrypoint.md`. No deploy
   occurred on the failed attempts.
3. Post-restore `cf` readbacks needed the account named explicitly
   (multiple accounts visible); resolved with
   `CLOUDFLARE_ACCOUNT_ID` on each command.
4. `bunx` shim absent from the pinned Bun 1.3.5 bin dir; used
   `bun x` with the same pinned binary for tests.

Run-to-run note: the MP-02 worker run on the same candidate scored
EN 22/24, FR 23/24; this run scored EN 22/24, FR 24/24. The hybrid
interpretation step is nondeterministic; both runs pass the bars.


## Redaction follow-up — revoked temporary eval key identifier

The temporary eval key identifier recorded in the Smokes and Receipts
sections above appeared twice in prior commit 79f5c54 on this branch.
That key was already revoked (its status was verified revoked at the
time of the original run, before this redaction), so the history
exposure in that prior commit is inert. This follow-up commit redacts
the identifier at the branch head and states revoked status at both
former locations; it does not rewrite history, and the prior commit
remains unchanged.
