# MP-02 fresh qualification attempt (minute-bucket bundle) — worker evidence, 2026-12-06

Worker: worker/mp02-fresh-attempt (fresh MP-02 attempt; handoff to EM
ses_db3ebae52ffe1BGetDDM0QdnxA and CoS ses_db776b647ffe7ihICKIEFtaLRo).
Base: c0c958c5d240bd64f378be0da22fe86e67003eeb (origin/main fetched
2026-12-06T18:17Z; the PR #89 merge commit c0c958c is that base itself,
so the ancestor check passes trivially). Branch
worker/mp02-fresh-attempt, clean worktree. Governing brief:
worker-brief-mp02-d01, unchanged. All timestamps UTC. No production
deploy. No starts_enabled change. Pinned Bun 1.3.5
(~/opencode/bun135/bin/bun) for builds, tests and scripts. The only
committable output of this worker is this summary document; the
bundle, packet, configs and operator scripts stayed in a private
temp directory (0600 files) outside git and were deleted after use
(verification in the Temp restoration section).

## Outcome

FAIL on first publication. The staging Worker was armed correctly
and the deployed version was verified byte-for-byte, but no scheduled
handler evidence appeared in the qualification prefix through the
source-start window close (20:02Z) or a grace period to 20:13:48Z:
no admitted or rejected diagnostic, no source attempt, no workflow
instance, no publication. Source spend is zero. Cleanup, both
disarm receipts, final read (PASS, empty triggers) and canonical
backup preservation all completed. Because no observed
scheduledTime was recorded anywhere, minute-bucket equality for this
event is not assessable; the PR #89 admission fix was not exercised
by a hosted event in this attempt.

## New packet (built before any arm)

Offline replication of scripts/prepare-snapshot-cf-stage.ts
config/receipt construction was validated first, using the old
November bundle values, and reproduced all four known digests
byte-identically: bootstrap-only config SHA-256
900d2be16bb66ab8c03f700efbcf12cbeabfb8debf2ff0635cde6ca5f79b9908,
first-attempt prepared-stage packet SHA-256
2fe50d95fd5a2effc9c1008457814baa1025d7dc7439d1f2fcf855fc296e4ce3
(1660 bytes; the old packet digest for comparison), first-attempt
prepared config SHA-256
6730a08cb7b4f09460a08e95f3cb93439e46bc853b5337856aed910026bbc9db,
and first-attempt armed config SHA-256
11ed0f2befb56ede3cc51396d903275c734d91e9ab6014d89bcb0b4bd59eca68.
Repo pin constants and November evidence files were not rewritten.

- Bundle rebuilt from base with the repo esbuild parameters
  (entrypoint services/snapshot/qualification-worker.ts, esm /
  browser / es2022, external cloudflare:* and node:*, legal comments
  none): 260525 bytes, SHA-256
  59ce57895b3f502508d2f752e14a57bdec425290ed0e5a8c556ffee7528d2ea7.
  This matches the PR #89 rebuilt-bundle lineage exactly.
- New event: scheduledAt 2026-12-06T19:47:00.000Z (1796586420000),
  cron "47 19 6 12 *", chosen 2026-12-06T18:20:09Z (87 minutes ahead,
  above the 60-minute minimum; armed 18:26Z, well outside the
  15-minute re-packet rule, so no rebuild was needed). Runtime
  deadline 2026-12-06T21:47:00.000Z (scheduledAt + 2h); clearAt
  20:07:00Z; cleanupDeadline 20:10:00Z.
- Carried forward unchanged: corpus revision
  855cdfc65207a6906c414e09a77d7f93267c5356 (2026-11-16), parser
  statutes-v2, frozen reference manifest SHA-256
  43fdb9961b0980769552df1993e106beba8f3a354ecf9bd3fbd11091ea25ba34
  (238 artifacts / 389760843 bytes / 277666 rows).
- Qualification id nov16-20261206-1947, digest
  2ca782b05a73ba6d6427a4f21fcef0857c66140cac2e205f0a008678dd4e9da4,
  instance qual-2ca782b05a73ba6d6427a4f21fcef0857c66140cac2e205f0a008678dd4e9da4,
  prefix qualifications/nov16-20261206-1947/2ca782b05a73ba6d6427a4f21fcef0857c66140cac2e205f0a008678dd4e9da4/.
- Prepared-stage packet: 1660 bytes, SHA-256
  fe9f178d491b352c9c3358f19bbe91341ab6723c76458a7dc64601b481e5bca7.
  Prepared config (triggers empty): 1562 bytes, SHA-256
  29b57435358dba851055f39146928be6cee37cfcc0d7927a6525ad676bbf3437.
  Armed config (one BOS scheduled trigger added): 1637 bytes,
  SHA-256
  392a1bf9646a8d761755491cfb20687e533fad456f64b290dde56e412cbcd7eb.

### Named bounds read from the packet and its runtime accounting (before arming)

Packet identity fields: sourceAttempts 3 with SOURCE_PHASES
discovery / authoritative / archive at one attempt each (durable
per-phase reservation in the bundle; the proposal budget schema
likewise fixes sourceSends discovery 1, authoritative 1, archive
1), sourceStartWindowMs 900000, runtimeDeadline scheduledAt + 2h.
The runtime-v2 accounting record pinned by the bundle
(docs/evidence/2026-10-31/snapshot-reference-accounting-runtime-v2.json;
its approvedExecutionCeiling field is false, so these are the
conditional source bounds noted there, not a global provider
ceiling): scheduledCallbackMaximumR2Calls 16,
workflowTraversalMaximumR2Calls 1943, payloadCollisionHeadsPerTraversal
483, maximumCleanupLists 244, maximumCleanupDeletes 243,
payloadObjects 483, payloadBytes 1152718942, receiptObjects 10
(20480 bytes), singleSuccessfulPassLogicalR2Operations.combined
put 490 / get 254 / head 239 / list 2 / batchDelete 1 / total 986,
separateCalls sourcePhases 3 and workflowBindingCreate 1. The
artifact verifier budget is 240 operations (238 artifacts plus 2
canonical reads) and 389850097 response bytes (389760843 plus twice
44627). No operation in this attempt approached any bound; the
event never admitted.

### Spend by name (actuals against the bounds above)

| Named operation | Bound | Actual |
|---|---:|---:|
| source send discovery | 1 | 0 (no attempts/discovery.json ever appeared) |
| source send authoritative | 1 | 0 |
| source send archive | 1 | 0 |
| sourcePhases total | 3 | 0 |
| workflowBindingCreate | 1 | 0 (instance GET returned 404/10400 at every observation) |
| publication puts (logical pass put) | 490 | 0 objects written under the prefix |
| publication gets / heads (logical pass) | 254 / 239 | 0 internal; no instance existed to spend them |
| cleanup lists / batchDelete (logical pass) | 2 / 1 | 0 internal workflow cleanup (nothing staged) |
| artifact verification operations | 240 | 0 (tracked verifier rejected the packet schema before any artifact read; see Verifier) |
| canonical preservation reads | at least 2 (before/after) | 2 (one BEFORE, one AFTER; identical) |

Operator admission/observation reads, by name and outside the
event's source-attempt reservations exactly as in attempt 1:
upstream head read (Justice Canada laws-lois-xml main) 1 GET;
workflow-instance absence GETs 6 (1 admission, 5 post-event
observations); qualification-prefix R2 lists 6 (1 admission,
5 observations); canonical manifest R2 GETs 2 (above); schedules
GETs 6 by the operator plus 2 inside the final-read job; schedules
PUT [] 1; D1 ledger statements 16 writes and 9 reads (flags and
row readbacks); cf management calls 3 version uploads, 3 deployment
creates, 3 trigger deploys, 1 deployments list, 1 versions get.
Two early API attempts at 18:24Z returned 401 with an expired
wrangler-store token and spent nothing; the operator then used the
cf OAuth credential file (source name oauth_token in the cf
config default.json, read programmatically on every call, value
never printed) and all subsequent calls succeeded. No secret
values and no key prefixes appear in this document; no keys were
minted in this attempt.

## Admission checks before arming (2026-12-06T18:25:47Z, all pass)

- Upstream head (1 GitHub API read): 855cdfc65207a6906c414e09a77d7f93267c5356
  dated 2026-11-16T15:21:51Z, matching the frozen revision and
  parser identity statutes-v2 in the packet.
- Workflow instance absent: cf instance GET exit 1 with 404 and
  provider 10400.
- Qualification prefix empty: direct R2 list success true, count 0.
  (As in attempt 1, the tracked --staging-admission envelope check
  is not relied on; the direct list and canonical GET prove the same
  facts. The tracked verifier additionally cannot load the new
  packet at all — see Verifier.)
- Canonical backup BEFORE: staging R2
  snapshots/statutes-v2/0507465393c224c0491fc8c17c88340217acc656.manifest.json
  = 44627 bytes, SHA-256
  78c979e9a36ecd2215e4c16c9b0ab6df3ad7dfe6f5efe20addf4f471ac3e3e1e
  (matches pin).
- Prepared temp config: triggers [], SHA-256 29b57435... (matches
  the packet configSha256). starts_enabled read "0" before arming;
  schedules readback [] before arming.

## Arm sequence (ledger-recorded, staging pipeline-control D1)

Operator invocation: temp script implementing LedgerDb over the
D1 REST query endpoint, calling the tracked
services/pipeline-control/qualification.ts functions unchanged;
deploys via cf with the staging account named
(CLOUDFLARE_ACCOUNT_ID) from the private packet directories.

| Step | Function / action | UTC | Result |
|---|---|---|---|
| 1 arm request | runOperatorArmRequest | 2026-12-06T18:26:24Z | row started, reason arm-requested, receipt key qualification/snapshot.qualification-operator-1796586420000.json, cron 47 19 6 12 * |
| 2a version upload | cf workers versions create --prebuilt (armed) | 18:26:35Z | version b78bb128-dbec-43cf-8cad-46624d506eb1 |
| 2b deployment | cf workers deployments create, 100% | 18:26:44Z | deployment 75f671df-e7de-4f6f-a502-1b2959a2b73e |
| 2c triggers | cf workers triggers deploy --prebuilt (armed) | 18:26:48Z | schedule 47 19 6 12 * deployed |
| 2d readback | schedules GET + deployments list | 18:26:54Z | exactly one schedule "47 19 6 12 *"; deployment 75f671df at 100% serving b78bb128 |
| 3 arm receipt | recordArmReceipt | 18:26:59Z | row complete, verdict schedule-armed, receipt_key = b78bb128-dbec-43cf-8cad-46624d506eb1 |

starts_enabled read back "0" after the arm receipt (18:27:00Z).
Deployed-version verification at 20:04:05Z (after the event window,
read-only): cf workers versions get returned module candidate.mjs
260525 bytes with SHA-256 59ce5789... (matches the new bundle) and
the nine expected bindings (CORPUS bucket
civicsignal-v1-stage-corpus-20261022, SNAPSHOT workflow
civicsignal-v1-stage-nov16-snapshot / CorpusSnapshot, and the seven
pinned plain-text vars including cron "47 19 6 12 *", time
1796586420000 and deadline 1796593620000).

## Event and publication (steps 4-5): no admission evidence, FAIL

Observations of the qualification prefix (R2 list) and workflow
instance (cf GET) at 19:48:44Z, 19:52:04Z, 20:03:51Z, 20:13:48Z and
20:15:13Z all returned the same facts: prefix count 0, no
diagnostics (neither admitted.json nor rejected.json), no attempts
objects, instance absent with 404 / provider 10400. The deployed
trigger list still showed exactly one schedule "47 19 6 12 *" at
19:52:14Z and 20:13:51Z, so the calendar was armed throughout the
source-start window (which closed at 20:02:00Z, scheduledAt plus
900000 ms) and the grace period. Pinned scheduledTime is
1796586420000; no observed scheduledTime exists in any durable
receipt, so bucket equality and the admitted verdict cannot be
recorded — there is no ingress evidence at all, favourable or
otherwise. No workflow execution was created and no source attempt
was spent. First publication therefore does not exist and cannot
match the frozen reference (238 artifacts / 389760843 bytes /
manifest 43fdb996...): MP-02 acceptance FAILS at the event stage,
before publication. Whether the handler never fired or fired and
was configuration-rejected without writing a receipt cannot be
distinguished from durable evidence (worker logs were not
retrieved); the deployed version, module hash and bindings are
verified correct, which rules out a packet/config explanation.

## Verifier (step 5)

Command (pinned Bun): bun scripts/verify-staged-snapshot.ts
--staging --packet <prepared-stage.json>, run 2026-12-06T20:14:10Z
with the staging R2 read credential supplied from the operator
token source by name. Exit 1, stderr "snapshot publication packet
does not match the November staging resources", before any artifact
read (0 verifier operations). Cause: the tracked packet schema pins
the November bundle (259948 bytes / 79fffe09...) literally, so a
packet carrying the PR #89 bundle cannot load in the unchanged
tracked CLI. That pin drift is a product finding for EM (the schema
needs a successor pin mechanism before a minute-bucket publication
can be verified end-to-end through the tracked CLI); it is not an
artifact mismatch, and no matched/mismatched artifact counts exist
because there is no publication. The tracked verifier core was not
run separately: with no manifest under the prefix it could only
re-prove absence at additional canonical/manifest read spend.

## Cleanup, disarm, final read, canonical backup (always run)

| Step | Function / action | UTC | Result |
|---|---|---|---|
| cleanup-primary request | runCleanupPrimary | 2026-12-06T20:14:13Z | row started, expected_at 1796588053573 |
| disarm-primary deploy | redeploy prepared config (triggers []) + triggers deploy | 20:14:17-25Z | version a51b418e-b210-4840-bec0-18dd28372127, deployment 1b25ade7-6d63-404f-91a8-29b7774311c2 |
| trigger readback | schedules GET | 20:14:28Z | still ["47 19 6 12 *"] (empty-trigger deploy no-op reproduced) |
| disarm completion | schedules PUT [] then GET | 20:14:31Z | PUT acknowledged [], readback [] |
| disarm-primary receipt | recordDisarmReceipt | 20:14:44Z | complete, verdict disarmed, receipt_key = a51b418e-b210-4840-bec0-18dd28372127 |
| cleanup-backup request | runCleanupBackup | 20:14:47Z | row started, expected_at 1796588087841 |
| disarm-backup deploy | redeploy prepared config again + triggers deploy | 20:14:51-58Z | version ec5ebcde-8316-4b21-a604-b49f74e1ff9d, deployment dbca3451-0d53-4a4e-a3c5-7820a47525b2; readback [] at 20:14:59Z, no PUT [] needed |
| disarm-backup receipt | recordDisarmReceipt | 20:15:01Z | complete, verdict disarmed, receipt_key = ec5ebcde-8316-4b21-a604-b49f74e1ff9d |
| final read | runFinalRead (after both receipts) | 20:15:03Z | PASS first attempt: empty true, verdict calendar-empty, triggers [] before and after (operator readback around the job), receipt key qualification/snapshot.qualification-final-read-1796588103872.json |
| canonical AFTER | R2 GET same key | 20:15:13Z | 44627 bytes, SHA-256 78c979e9a36ecd2215e4c16c9b0ab6df3ad7dfe6f5efe20addf4f471ac3e3e1e — hash-identical to BEFORE |

Unlike attempt 1, no first-final-read failure occurred, because the
explicit PUT [] was applied during the primary disarm, before the
final read (per this attempt's sequence); there is no hidden failed
attempt. Final prefix state at 20:15:13Z: 0 objects; instance still
absent (404/10400). starts_enabled read back "0" after all ledger
writes (20:15:15Z). Final deployments readback order: ec5ebcde
(dbca3451, 20:14:58Z) over a51b418e (1b25ade7, 20:14:25Z) over
b78bb128 (75f671df, 18:26:44Z).

## Tests (pinned Bun 1.3.5)

bun x vitest run test/snapshot-qualification.test.ts
test/pipeline-control-qualification.test.ts
test/verify-staged-snapshot-cli.test.ts -> 3 files, 82 passed,
0 failed (2026-12-06T18:27:36Z).

## Failures split

Product: (1) the tracked verifier packet schema still pins the
November bundle literally, so the new-bundle packet is rejected
before verification (verifier pin drift; the frozen reference
constants themselves are unchanged); (2) the minute-bucket
admission fix remains unproven by a hosted event — this attempt
produced no observed scheduledTime to bucket. No product defect was
observed in the deployed bundle, its bindings, or the arm/cleanup
ledger mechanics.

Environmental / operator: (1) no scheduled-handler evidence within
the 15-minute source window or the grace period despite a verified
armed trigger and verified deployed version — cron delivery absence
for this event (the same mechanism fired at +56 s in attempt 1, so
this looks like delivery variance, not a deploy defect); (2) cf BOS
empty-trigger deploy again reported success without clearing the
schedule, requiring the explicit schedules PUT [] (reproduced from
attempt 1); (3) the wrangler-store OAuth token was expired
(2026-12-06T16:39:15Z) causing two 401s at 18:24Z, resolved by
reading the cf OAuth credential file fresh per call as attempt 1
did. No secret values were printed or recorded; token sources are
named only (cf config oauth_token; wrangler config oauth_token for
the failed attempts).

## Temp restoration

The prepared packet directory's worker.config.json hash was verified
unchanged (29b57435...) after cleanup, before deletion. All private
temp material for this attempt (bundle, prepared and armed packet
directories, operator/admission/observation/deploy scripts) was
deleted after use and its absence verified by name; nothing temp
remains in the repository tree (git status shows only this summary
document). No product-code changes are in this commit.
