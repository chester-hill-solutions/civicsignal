# MP-02 qualification run + D-01 staging run — worker evidence, 2026-12-06

Worker: worker/mp02-d01-qualification (EM-A coordination; EM-A reviews).
Base: 5857a9cbfd7a0ccf3e7a375818de3e5ec51fcea6 (origin/main, newer than
required 8702ad7). All timestamps UTC. No production deploy. No
starts_enabled change (verified "0" before and after ledger writes).
Pinned Bun 1.3.5 (~/opencode/bun135/bin/bun) for test/script runs
unless noted.

## MP-02 — config-as-schedule qualification run

### Frozen event packet (prepared; temp output outside repo, uncommitted)

- Event: 2026-12-06T17:47:00.000Z, cron "47 17 6 12 *" (prepared
  15:52Z; armed 15:55Z; propagation lead 1h52m > 15 min allowance).
- Qualification id nov16-20261206-1747, digest
  66d61578df2e66fdb268466a0007d96cbe6eb2b9e3b2c4f754e111ea7034f233,
  instance qual-66d61578df2e66fdb268466a0007d96cbe6eb2b9e3b2c4f754e111ea7034f233,
  prefix qualifications/nov16-20261206-1747/66d61578.../ (full digest above).
- Runtime deadline 2026-12-06T19:47:00Z; source-start window 15 min.
- Bundle: November staged bundle read back from deployed version
  ce6deccb-c345-43ca-9fe5-b6c7d0b04836 (candidate.mjs, 259,948 bytes,
  SHA-256 79fffe09dad44a47dc78568f52af9fc7ec83ffc889d40ebef8d8218fb3aa38c8,
  matches pinned november-workflow-creation.json).
- Prepared config (triggers empty) SHA-256
  6730a08cb7b4f09460a08e95f3cb93439e46bc853b5337856aed910026bbc9db.
  Armed temp override adds BOS trigger
  {"type":"scheduled","schedule":"47 17 6 12 *"}; armed config
  SHA-256 11ed0f2befb56ede3cc51396d903275c734d91e9ab6014d89bcb0b4bd59eca68.
- Reference manifest SHA-256
  43fdb9961b0980769552df1993e106beba8f3a354ecf9bd3fbd11091ea25ba34
  (frozen November reference: 238 artifacts / 389,760,843 bytes /
  277,666 rows per scripts/verify-staged-snapshot.ts pins).

### Admission checks before arming (all pass)

- Justice Canada head (1 GitHub API read, 2026-12-06T15:51Z):
  855cdfc65207a6906c414e09a77d7f93267c5356 (2026-11-16T15:21:51Z), matches frozen revision.
- Workflow instance absent: check-snapshot-hosted.ts --fresh
  --instance-absent -> HTTP 404 / provider 10400, absent true.
- Qualification prefix empty: direct R2 list returned success:true, result:[].
  Note: tracked --staging-admission script failed STAGING_R2_ADMISSION_LIST_ENVELOPE
  (live list response omits result_info; script schema drift, environmental).
  Direct list + canonical GET prove the same facts.
- Canonical backup before: staging R2 snapshots/statutes-v2/0507465393c224c0491fc8c17c88340217acc656.manifest.json
  = 44,627 bytes, SHA-256
  78c979e9a36ecd2215e4c16c9b0ab6df3ad7dfe6f5efe20addf4f471ac3e3e1e (matches pin).

### Ledger steps executed (staging pipeline-control D1, real rows)

Operator invocation: temp script implementing LedgerDb over the D1
REST query endpoint, calling tracked
services/pipeline-control/qualification.ts functions unchanged.

| Step | Function | UTC | Receipt / result |
|---|---|---|---|
| 1 arm request | runOperatorArmRequest | 2026-12-06T15:54:45Z | snapshot.qualification-operator started, reason arm-requested, cron 47 17 6 12 * |
| 2 deploy armed | cf versions+deployments+triggers (prebuilt BOS) | 2026-12-06T15:55:24Z | version 248476e2-91d6-46cc-b291-7467889d9da2, deployment 533727a7-09da-4685-9ca3-78646745242c at 100%, trigger deployed 15:55:27Z |
| 3 arm receipt | recordArmReceipt | 2026-12-06T15:55:36Z | row complete, verdict schedule-armed, receipt_key = version id |

Trigger readback after arm (schedules GET): exactly one schedule, 47 17 6 12 *.

### Event outcome (steps 4-5): REJECTED, no publication

- 2026-12-06T17:47:56Z the scheduled handler fired and was
  rejected before any source claim. Durable receipt
  diagnostics/rejected.json (656 bytes, sole object in the prefix):
  observed cron "47 17 6 12 *" (match), window "open", but
  observed scheduledTime 1796579276000 vs pinned 1796579220000
  (+56,000 ms). Admission requires exact scheduledTime equality
  (services/snapshot/qualification.ts runQualificationScheduled,
  identical in the frozen November bundle and current source).
- No Workflow instance was created (instance GET 404/10400 after
  the event). No source attempts were spent (no attempts/ objects;
  discovery/authoritative/archive claims all untouched).
- Step 5 verifier ran 2026-12-06T17:50:31Z:
  verify-staged-snapshot.ts --staging --packet <prepared-stage.json>
  failed SNAPSHOT_ARTIFACT_READ_OR_FORMAT (publication manifest
  absent under the prefix, as expected with no publication).
- MP-02 acceptance therefore FAILS on first publication: there is
  no artifact set to match the frozen reference. Cause split:
  environmental = Cloudflare cron delivery skew (+56 s observed;
  documented jitter, scheduledTime is not guaranteed minute-exact);
  product = exact-millisecond tuple admission in the qualification
  handler, which rejects any skewed hosted delivery. A fresh-event
  retry without an admission fix has low success probability per
  attempt; the fix (bucket/tolerance on scheduledTime) plus a new
  bundle/packet is an EM/CoS decision outside this run's owned files.

### Cleanup (steps 6-10): complete

| Step | Function / action | UTC | Receipt |
|---|---|---|---|
| 6 cleanup-primary request | runCleanupPrimary | 2026-12-06T17:50:37Z | row started, expected_at 1796579437831 |
| 7-8 disarm primary | redeploy no-cron config (restored prepared config, SHA 6730a08c...), versions+deployments+triggers deploy | 17:50:41-53Z | version 0daa3283-6967-4bf6-97e9-605f16f42b9a, deployment 8c85304e-5043-4351-9c46-bd52fa6abda3; recordDisarmReceipt 17:50:56Z complete/disarmed |
| 6 cleanup-backup request | runCleanupBackup | 2026-12-06T17:50:57Z | row started, expected_at 1796579457347 |
| 7-8 disarm backup | redeploy no-cron config again | 17:51:08-18Z | version a626612a-a20b-4f60-9fed-9df4c38395e6, deployment 897d7243-c686-441e-a716-3da3e1bf8350; recordDisarmReceipt 17:51:21Z complete/disarmed |
| 9 final read attempt 1 | runFinalRead | 2026-12-06T17:51:28Z | FAILED QUALIFICATION_calendar-not-empty (see below); row retained failed |
| calendar clear | schedules API PUT [] with operator cf OAuth credential, then GET verify empty | 2026-12-06T17:51:46Z | PUT success schedules [], GET [] |
| 9 final read attempt 2 | runFinalRead | 2026-12-06T17:51:50Z | PASS empty:true; row complete, verdict calendar-empty, triggers [] before and after |
| 10 canonical after | R2 GET canonical manifest | 2026-12-06T17:51:30Z | 44,627 bytes, SHA-256 78c979e9...e3e1e, byte-identical to before (cmp clean) |

Finding on step 7 mechanics: cf BOS "triggers deploy --prebuilt"
with triggers: [] reported success but did NOT clear the schedule
(GET still showed cron 47 17 6 12 * with original created_on
15:55:27Z, modified_on unchanged). The calendar was cleared with
an explicit schedules PUT [] using the operator host cf OAuth
credential (no MP-02 API tokens exist or were used), verified by
immediate GET []. EM-A should note cf BOS empty-trigger deploy is
not by itself a disarm on this path; a full cf project deploy may
behave differently (untested here).

starts_enabled read back "0" after all ledger writes (17:51:30Z).
Final prefix state: exactly 1 object (diagnostics/rejected.json).
Final deployments readback: a626612a (897d7243, 17:51:17Z) >

0daa3283 (8c85304e, 17:50:50Z) > 248476e2 (533727a7, 15:55:24Z).

## D-01 — staging hybrid measurement (complete)

### Target provisioning

- Exact candidate 5857a9c deployed to staging API worker
  civicsignal-v1-stage-api-20261022 via temp cf config derived from
  services/api-worker/cloudflare.config.ts (claimed, restored after
  deploy, tree clean for that file). Version
  2379ed98-8089-491d-90e9-d660147a8a14, deployment
  e74de544-5db6-4e33-923c-f17061cdfb1a, 2026-12-06T16:00:18Z.
- Bindings read back: stage D1 (CIVIC_DB + AUTH_DB
  e0fa8e43-82f9-4864-b237-6e82d77a860c), stage KV, stage R2
  civicsignal-v1-stage-corpus-20261022, stage Vectorize
  civicsignal-v1-stage-statutes-20261022, API_KEY_USAGE DO, AI binding.
  No ENCODER_SERVICE -> Workers AI query embedder fallback active.
  HYBRID_SEARCH=on, CORPUS_TEXT_MODE=r2, PUBLIC_API_BASE_URL = stage origin.
- Secrets by name only: JEV_KEY, SEARCH_ZEN_KEY from operator temp file
  (values from confirmed oc_api token; d01-secrets.env absent at run
  start, checked by name). Temp secrets file deleted after deploy
  (verified absent). No secret value in doc/git/board.
- Zen funding probe after provisioning: python-urllib probes edge-blocked
  (HTTP 403, body "error code: 1010", no provider spend). Via bun fetch:
  GET /v1/models 200 (106 models, includes deepseek-v4.1-flash); one
  hybrid-shaped chat-completions probe 200. Jev: no direct probe spent
  (hybrid mode does not call Jev; Jev-role auth EM-A-proved).
- Temporary eval key wak_1e47f868-62fc-4878-a8ee-736ccf6e736a
  (workspace stage-20261022-main, civicsignal.retrieve), applied to
  stage AUTH D1, revoked after run (verified status=revoked), as was
  the first mis-extracted mint wak_e6d4dc91-ef7a-4095-a15a-f910487839b0.
  Raw key only in 0600 temp env file, deleted.
- Smoke (pre-relay, counted separately): discovery 200 (encoder
  embeddinggemma-2-270m/768; coverage 855cdfc6, statutes-v2, 277,666 rows);
  one hybrid topic search 200, trace mode hybrid, policy
  vectorize:hybrid-scope-evidence-v2, providers ok, hybrid
  interpretation+lexical+evidence all true.

### Request accounting (relay-enforced)

Relay scripts/staging-request-proxy.ts -> stage origin, fresh ledger,
limit 160 (tool maximum). Reserved 159/160: 1 probe + holdout
(1 discovery + 64 retrieval) + benchmark (1 discovery + 4 warmup + 88 measured).

- Holdout retrieval: 64 / cap 128
- Benchmark retrieval: 92 / cap 4000 (88 measured + 4 warmup)
- Direct pre-relay: 4 (1 discovery + 3 smokes: 2x401 bad key, 1x200 hybrid)
- Total target requests: 163. Window 2026-12-06T16:04-16:11Z (48h cap not approached).

### Holdout results (64 cases, concurrency 1, 16:04:43-16:08:17Z)

Report: dist/evaluation/mp02-d01-2026-12-06/eval-holdout.json

| Measure | EN | FR | Bar |
|---|---|---|---|
| Top-5 correct (of 24 answerable) | 22/24 | 23/24 | >=22/24 both PASS |
| Rank-1 correct | 22/24 | 23/24 | - |
| Unsupported accepted (of 8) | 0/8 | 0/8 | 0/8 PASS |
| False rejections | 1 | 0 | reported |
| Accepted without gold | 1 | 1 | reported |
| Request errors | 0 | 0 | separate |
| Missing | 0 | 0 | separate |

Overall 45/48 top-5; paired both-languages 22/24. Latency completed
(64 samples, through relay): p50 3.55s, p95 5.00s, max 6.76s.

### Benchmark (44 measured + 2 warmup per level)

Report: dist/evaluation/mp02-d01-2026-12-06/benchmark.json

| Concurrency | Completed | Errors | p50 | p95 | Wall |
|---|---|---|---|---|---|
| 1 | 44/44 | 0 | 3.08s | 5.21s | 113.1s |
| 4 | 44/44 | 0 | 1.74s | 3.67s | 26.9s |

All 88 measured: mode hybrid, 0 provider failures, 0 fallbacks, 0 cache hits (hybrid bypass).

## Tests (pinned Bun 1.3.5)

bunx vitest run test/pipeline-control-qualification.test.ts
test/snapshot-qualification.test.ts test/eval-v1.test.ts
test/eval-v1-observed.test.ts test/eval-v1-target.test.ts
test/verify-staged-snapshot-cli.test.ts
-> 6 files, 118 passed, 0 failed (2026-12-06, local 11:11).

## Failures split

Product: none in D-01 (0 errors/missing; EN 1 false rejection +
1 accepted-without-gold are scored accuracy outcomes above).
MP-02: exact-millisecond scheduledTime admission rejects skewed
hosted cron delivery (+56 s observed) - see Event outcome.
cf BOS empty-trigger deploy did not clear the schedule (design
assumption gap); explicit schedules PUT [] was required.

Environmental / operator:
1. verify-staged-snapshot --staging-admission STAGING_R2_ADMISSION_LIST_ENVELOPE:
   live R2 list omits result_info (script schema drift). Admission proved directly.
2. Zen python-urllib probes: HTTP 403 error code 1010 (edge UA block,
   never reached provider; no spend). Bun-fetch: models 200, chat 200 (funded).
3. First temp key extraction truncated base64url at first -/_; 2 smoke 401s.
   Key revoked; re-minted full-length (51 chars), smoke 200. No scoring impact.
4. cf OAuth config expiry shown as 2026-12-06T16:11:57Z; cf CLI refreshes
   in place (later commands succeeded). Scripts re-read token file;
   no token value printed anywhere.
