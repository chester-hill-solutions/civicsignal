# MP-02 Phase 2 fresh qualification attempt (855 packet) — worker evidence, 2026-12-06

Worker: worker/mp02-phase2-attempt (Phase 2 fresh MP-02 attempt;
handoff to EM ses_db3ebae52ffe1BGetDDM0QdnxA and CoS
ses_db776b647ffe7ihICKIEFtaLRo). Clean worktree based on fetched
origin/main 1d9625250fbd7c1f7040bdcc9d27b615a3c31f6f (Merge pull
request #94, fetched 2026-12-06T22:12Z). Ancestor check: both PR #94
merge commit 1d9625250fbd7c1f7040bdcc9d27b615a3c31f6f and head
81f26f0112eff8868bbe7afb116e407a6108ceba are ancestors of the base
(the merge commit is the base itself). Governing brief
worker-brief-mp02-d01, unchanged (config-as-schedule; arm receipt =
deployed version ID; first publication must match the frozen
reference; both cleanups leave the deployed trigger list empty;
final read requires both disarm receipts and proves empty triggers;
canonical backup unchanged). Prior evidence read read-only:
mp02fresh docs/evidence/2026-12-06/mp02-fresh-attempt.md and
mp02-d01 mp02-qualification-run.md. All timestamps UTC. No
production deploy. starts_enabled stayed "0"; no pipeline-control
code change. Pinned Bun 1.3.5 (~/opencode/bun135/bin/bun) for
builds, tests and scripts. cf CLI only, staging account named from
the committed staging config
(ad5ec479b9a421faa2ed06c3d1c2b23a). Token source by name only:
oauth_token in the cf config default.json, read programmatically
on every call, value never printed; no keys were minted (revoked
status therefore not applicable). The only committable output is
this summary document; bundle, packet, configs and operator
scripts stayed in a private temp directory (0700 directory, 0600
files) outside git and were deleted after use (Temp restoration).

## Outcome

FAIL at the workflow/source stage, after the two PR #89/#94 fixes
both passed end to end. The new 855 packet armed correctly, the
deployed equality gate passed against QUALIFICATION_REFERENCE
(855cdfc.../2026-11-16), the scheduled handler fired at +54.837 s
skew and minute-bucket admission admitted it (diagnostics/
admitted.json written before any source spend), discovery and
delegation succeeded, and the workflow was created. The workflow
then errored in its second step ("check authoritative source
commit date") on a GitHub primary-rate-limit 403 at the
authoritative head read, with step retries 0 and source retries 0,
so no archive attempt and no publication followed. First
publication therefore does not exist and cannot match the frozen
reference: MP-02 acceptance FAILS on first publication, at the
source stage. No re-arm or retry was made (one attempt). Cleanup,
both disarm receipts, final read (PASS, empty triggers) and
canonical backup preservation all completed.

## New packet (built offline before any arm)

Replication of scripts/prepare-snapshot-cf-stage.ts packet/config
construction was validated first against the attempt-1 packet and
reproduced all four known digests byte-identically: bootstrap-only
config SHA-256
900d2be16bb66ab8c03f700efbcf12cbeabfb8debf2ff0635cde6ca5f79b9908,
attempt-1 prepared-stage packet SHA-256
2fe50d95fd5a2effc9c1008457814baa1025d7dc7439d1f2fcf855fc296e4ce3
(1660 bytes), attempt-1 prepared config SHA-256
6730a08cb7b4f09460a08e95f3cb93439e46bc853b5337856aed910026bbc9db,
and attempt-1 armed config SHA-256
11ed0f2befb56ede3cc51396d903275c734d91e9ab6014d89bcb0b4bd59eca68
(armed trigger form {"type":"scheduled","schedule":cron}).
The November bundle creation pin in prepare main() still governs
main() bundle-file reading, so the new packet was built by calling
the exported publication(scheduledAt) directly (env pins
single-sourced from QUALIFICATION_REFERENCE) and replicating
main()'s config/receipt construction around it with the new bundle
pin; the replication was checked equal to publication()'s env and
receipt for this event before writing. Repo pin constants were not
edited in this slice.

- Source grep before building: QUALIFICATION_REFERENCE in
  services/snapshot/qualification-reference-data.ts is
  revision 855cdfc65207a6906c414e09a77d7f93267c5356 /
  2026-11-16, parser statutes-v2, rows 277666,
  payloadBytes 1150334152 (481 payloads in generator terms).
- Bundle rebuilt from the base with the repo esbuild parameters
  (entrypoint services/snapshot/qualification-worker.ts, esm /
  browser / es2022, external cloudflare:* and node:*, legal
  comments none): 260192 bytes, SHA-256
  b1c71b2a11d48de0b037c78165ed58b5d1d5119c1f7bf68886ee66708f2bede2.
- Event: scheduledAt 2026-12-06T23:47:00.000Z (1796600820000),
  cron "47 23 6 12 *" via snapshotEventCron, chosen
  2026-12-06T22:15:46Z (91 minutes ahead, above the 60-minute
  minimum; armed 22:16:48Z, so the 15-minute re-packet rule never
  approached). Runtime deadline 2026-12-07T01:47:00.000Z
  (scheduledAt + 2h); clearAt 2026-12-07T00:07:00.000Z;
  cleanupDeadline 2026-12-07T00:10:00.000Z.
- Revision equality asserted before deploy and recorded PASS:
  publication receipt identity revision deep-equals
  QUALIFICATION_REFERENCE.revision (commit+date) and parser
  statutes-v2; env SNAPSHOT_PINNED_COMMIT/DATE texts equal the
  same revision. No pin literals were hand-edited.
- Qualification id nov16-20261206-2347, digest
  652d1fcf41a4402b7e7e483c2a20ec1cbe477046d7f02b5460c04e6ce09798ba,
  instance qual-652d1fcf41a4402b7e7e483c2a20ec1cbe477046d7f02b5460c04e6ce09798ba,
  prefix qualifications/nov16-20261206-2347/652d1fcf41a4402b7e7e483c2a20ec1cbe477046d7f02b5460c04e6ce09798ba/.
- Prepared-stage packet: 1660 bytes, SHA-256
  b6e7598b097ba4d0efba3660afef72a0d57548ab3f732fe4ee5916829c483c17.
  Prepared config (triggers []): 1562 bytes, SHA-256
  83d719848752a3f7421215c0fff6c87617fd20bb76f0e361ba49314113e856af.
  Armed config (one BOS scheduled trigger added): 1637 bytes,
  SHA-256 ff5ed4edb6d3a809a7d39b08368455dd99eaebdf2f121c206f1d002506bde84d.
- Frozen reference: manifest SHA-256
  43fdb9961b0980769552df1993e106beba8f3a354ecf9bd3fbd11091ea25ba34
  (44256 bytes), 238 artifacts / 389760843 bytes / revision
  855cdfc65207a6906c414e09a77d7f93267c5356 / 2026-11-16,
  277666 rows, per scripts/verify-staged-snapshot.ts pins and the
  runtime-v3 accounting record.

### Named bounds read from the packet and accounting v3 (before arming)

Packet identity: sourceAttempts 3 (SOURCE_PHASES discovery /
authoritative / archive, one attempt each), sourceStartWindowMs
900000, runtimeDeadline scheduledAt + 2h. Runtime-v3 accounting
(docs/evidence/2026-11-30/snapshot-reference-accounting-runtime-v3.json;
approvedExecutionCeiling false, so conditional source bounds):
scheduledCallbackMaximumR2Calls 16,
workflowTraversalMaximumR2Calls 1937,
payloadCollisionHeadsPerTraversal 481, maximumCleanupLists 244,
maximumCleanupDeletes 243, payloadObjects 481,
payloadBytes 1150334152, intermediate 243 objects /
760573309 bytes, final 238 objects / 389760843 bytes,
receiptObjects 10, singleSuccessfulPassLogicalR2Operations.combined
put 488 / get 254 / head 237 / list 2 / batchDelete 1 / total 982,
separateCalls sourcePhases 3 and workflowBindingCreate 1.
Artifact verifier budget: 240 operations, 389850097 response
bytes (389760843 plus twice 44627).

## Admission checks before arming (2026-12-06T22:16:11Z, all pass)

- Upstream head (1 GitHub API read): main =
  855cdfc65207a6906c414e09a77d7f93267c5356 dated
  2026-11-16T15:21:51Z, matching the frozen revision / statutes-v2.
- Workflow instance absent: cf instance GET exit 1, 404 /
  provider 10400.
- Qualification prefix empty: R2 list success true, count 0.
- Canonical backup BEFORE: staging R2
  snapshots/statutes-v2/0507465393c224c0491fc8c17c88340217acc656.manifest.json
  = 44627 bytes, SHA-256
  78c979e9a36ecd2215e4c16c9b0ab6df3ad7dfe6f5efe20addf4f471ac3e3e1e.
- Prepared temp config triggers []; armed config exactly one
  scheduled trigger "47 23 6 12 *". starts_enabled "0" in
  pipeline-control D1. Deployed schedules [] before arming.

## Arm sequence and deployed equality gate

Operator invocation throughout: temp script implementing LedgerDb
over the D1 REST query endpoint (staging pipeline-control DB
5e5fc4d7-2e83-4059-b163-69698e2b5af4), calling the tracked
services/pipeline-control/qualification.ts functions unchanged;
deploys via cf BOS prebuilt in the private prepared/armed packet
directories with the staging account named.

| Step | Function / action | UTC | Result |
|---|---|---|---|
| 1 arm request | runOperatorArmRequest | 2026-12-06T22:16:48Z | row started (admitted 22:16:47.056Z), reason arm-requested, receipt key qualification/snapshot.qualification-operator-1796600820000.json, cron 47 23 6 12 * |
| 2a version upload | cf workers versions create --prebuilt (armed) | 22:16:51-55Z | version 4595cac0-b902-4cde-ae38-aa68eec90e18 |
| 2b deployment | cf workers deployments create, 100% | 22:16:58-59Z | deployment 4987f21d-0b36-4b72-8f56-a9f88515736f |
| 2c triggers | cf workers triggers deploy --prebuilt (armed) | 22:17:05-09Z | schedule 47 23 6 12 * deployed |
| 3 deployed gate | verifyPublicationVersion + identical manual binding readback | 22:17:29-30Z | PASS (below), before arm receipt |
| 4a trigger readback | schedules GET | 22:17:30Z | exactly ["47 23 6 12 *"] |
| 4b arm receipt | recordArmReceipt | 22:17:33Z | row complete (updated 22:17:33.487Z), verdict schedule-armed, receipt_key = 4595cac0-b902-4cde-ae38-aa68eec90e18 |

Deployed equality gate (hard stop, passed before the arm receipt):
cf workers versions get --include modules for
4595cac0-b902-4cde-ae38-aa68eec90e18 returned 9 bindings and a
260192-byte candidate.mjs module hashing to the packet bundle
b1c71b2a.... The tracked verifyPublicationVersion gate was called
with a packet object constructed for this event (the tracked
loadStagedPublication loader still pins the November bundle
literally and cannot load a new-bundle packet; see Verifier) and a
reader returning that versions-get readback: result PASS at
22:17:30.129Z, exercising its REFERENCE_REVISION, MODULE and
BINDINGS checks. The identical manual assertion read back:
SNAPSHOT_PINNED_COMMIT =
855cdfc65207a6906c414e09a77d7f93267c5356, SNAPSHOT_PINNED_DATE =
2026-11-16 (both EQUAL QUALIFICATION_REFERENCE.revision),
SNAPSHOT_QUALIFICATION_CRON = "47 23 6 12 *",
SNAPSHOT_QUALIFICATION_TIME = 1796600820000,
SNAPSHOT_QUALIFICATION_DEADLINE = 1796608020000,
SNAPSHOT_STAGE_ID = civicsignal-v1-stage-snapshot-20261022,
SNAPSHOT_QUALIFICATION_ID = nov16-20261206-2347, CORPUS =
civicsignal-v1-stage-corpus-20261022, SNAPSHOT workflow =
civicsignal-v1-stage-nov16-snapshot / CorpusSnapshot.
starts_enabled read back "0" after the arm receipt (22:17:45Z).

## Event (scheduledAt 2026-12-06T23:47:00.000Z): admitted, then workflow source failure

Observation timeline (prefix = qualification prefix above):

- 22:18:09Z baseline: prefix 0 objects; instance absent 404/10400;
  schedules ["47 23 6 12 *"].
- 23:47:20Z (scheduled minute +20 s): prefix still 0; instance
  still absent; trigger still armed. No diagnostics yet.
- Workflow instance readback (detailed, 23:49:15Z): queued
  2026-12-06T23:47:54.837Z (+54.837 s after the scheduled minute,
  the same delivery skew class as attempt 1's +56 s), start
  23:47:56.765Z, end 23:47:57.982Z, status errored, success false,
  step_count 2. Step "check scheduled qualification
  admission-1" 23:47:56.890-57.246Z success true output true;
  step "check authoritative source commit date-1"
  23:47:57.266-57.965Z success false, error
  SourceHeadError primary-rate-limit, HTTP 403, rateLimits
  limit 60 / remaining 0 / used 60 / reset 1796601784
  (2026-12-07T00:03:04Z). Both steps retries limit 0.
- 23:49:09Z and 23:49:23Z and 23:50:18Z prefix observations are
  identical: 5 objects, 2900 bytes total. Diagnostics:
  admitted.json (575 bytes, sha
  a83300d48fcda32dac6f2b7b5e0bc2186f3f1081836b3cf5dbda7b3794739cb8,
  phase admitted), discovered.json (577 bytes, sha
  f6cfd23244cf64227a8150063628f95e293750ae6e357c49bc7d0727b3b778cc),
  delegated.json (592 bytes, sha
  96d66cad472f150fb92457c86b452104aae552e4c6b38bbab89367401fbd8c8d,
  phase delegated-not-publication). Attempts: discovery.json
  (576 bytes, sha
  dc214f8988e25e9ea8fe608419fa0bc7da10be84ff745767a5c6c1332f5bb6f7),
  authoritative.json (580 bytes, sha
  6e0381594660effc4d6802e1aa3bc538d28f1ed4337d3635d5981b5345d75be7).
  No archive attempt, no failed/rejected/published diagnostic,
  no staged or final payload objects, no manifest under the prefix.
  All five durable receipts carry the packet identity (digest
  652d1fcf..., revision 855cdfc.../2026-11-16, statutes-v2,
  scheduledTime 1796600820000), so bucket admission is recorded:
  observed delivery at +54.837 s is in the pinned minute bucket,
  admitted verdict written before any source spend, then
  discovery source spend succeeded (discovered + delegated) and
  the authoritative attempt reservation was spent on the
  rate-limited head read. The instance readback's versionId field
  (cb2e2485-00b5-4550-a322-075f39b80177) does not resolve as a
  version of this Worker (404/10071 at 23:50:32Z); the deployments
  list confirms the armed deployment serving
  4595cac0-b902-4cde-ae38-aa68eec90e18 at 100% from 22:16:59Z, and
  the gate above verified that version before the receipt, so
  this is recorded as a provider instance-metadata oddity for EM,
  not a deployed-version mismatch.

First publication: none. Produced artifact count 0 / 238, bytes
0 / 389760843, manifest absent — FAIL against the frozen reference
at the workflow/source stage (authoritative head), before any
payload staging. Exactly one workflow execution existed (the
instance above); no second execution was created by this attempt.

## Verifier

Tracked CLI (pinned Bun, 2026-12-06T23:49:28Z):
bun scripts/verify-staged-snapshot.ts --staging --packet
prepared-stage.json exited 1 with "snapshot publication packet
does not match the November staging resources" before any artifact
read (0 verifier artifact operations): the tracked packet schema
still pins the November bundle (259948 bytes /
79fffe09dad44a47dc78568f52af9fc7ec83ffc889d40ebef8d8218fb3aa38c8)
literally, so the new-bundle packet cannot load in the unchanged
tracked CLI. That pin drift is the same product finding as the
fresh attempt (prepare/gate single-sourcing landed in PR #94; the
verifier bundle pin did not). The tracked verifier core was then
run directly (verifyStagedPublicationArtifacts with
stagedSnapshotArtifactSource for this prefix, token supplied from
the named cf oauth_token source): operations 2 (canonical discard
GET, then manifest GET attempt), error
SNAPSHOT_ARTIFACT_READ_OR_FORMAT — the expected manifest-absent
failure, since no publication exists. No artifact count, byte
total or digest from a produced publication exists to match
against manifest 43fdb996...; the publication mismatch is
0 artifacts produced of 238 required. Pin constants were not
edited in this slice.

## Spend by name (actuals against the bounds above)

| Named operation | Bound | Actual |
|---|---:|---:|
| source send discovery | 1 | 1 (succeeded; attempts/discovery.json) |
| source send authoritative | 1 | 1 (attempt reserved; head GET failed 403 primary-rate-limit) |
| source send archive | 1 | 0 (no attempts/archive.json) |
| sourcePhases total | 3 | 2 |
| workflowBindingCreate | 1 | 1 (queued 23:47:54.837Z) |
| publication payload puts (logical pass put) | 488 | 0 payload objects; 5 durable receipt/attempt puts under the prefix (2900 bytes total) |
| logical pass get / head | 254 / 237 | 0 payload; internal workflow get/head beyond the durable receipts are not externally metered — the deployed policy caps the callbacks actually entered (scheduled entry 16, admission step 2 gets, authoritative check 2 calls) and no staging/parse/publish/cleanup callback was entered |
| logical pass list / batchDelete | 2 / 1 | 0 internal workflow cleanup (nothing staged to clean) |
| workflow traversal R2 calls | 1937 | not entered beyond step 2 of 2 executed steps (see above) |
| artifact verification operations | 240 | tracked CLI 0 (packet load refused); verifier core 2 (canonical GET + manifest GET attempt) |
| artifact verification response bytes | 389850097 | 44627 (canonical read only; manifest read refused 404) |
| canonical preservation reads (before/after pair) | 2 | 2 (44627 bytes / 78c979e9... both times, identical) |

Operator reads outside the event's source reservations, by name:
upstream head GitHub API reads 2 (admission plus one admission
script rerun at 22:17:36Z repeating the same checks with the same
results); workflow-instance GETs 7 (1 admission absence, 5
observation absence/status reads, 1 detailed instance readback);
qualification-prefix R2 lists 7 (admission, rerun, 5 observations);
small diagnostics/attempts R2 GETs 15 (5 objects at each of the
three post-event observations); canonical manifest R2 GETs by the
operator 3 (BEFORE, rerun, AFTER — the preservation pair is BEFORE
and AFTER); schedules GETs 15, schedules PUT [] 1 (see Cleanup);
pipeline-control D1 16 ledger writes and 8 flag/row/count reads;
cf management calls 3 version uploads, 1 versions get (gate), 1
versions get for the instance versionId probe (404), 3 deployment
creates, 3 trigger deploys, 1 deployments list. No bound above was
exceeded; the event stopped at the authoritative failure in its
second workflow step.

## Cleanup, disarm, final read, canonical backup (always run)

| Step | Function / action | UTC | Result |
|---|---|---|---|
| cleanup-primary request | runCleanupPrimary | 2026-12-06T23:49:32Z | row started, expected_at 1796600971386 |
| disarm-primary deploy | redeploy prepared config (triggers []) via BOS + triggers deploy | 23:49:32-42Z | version f57fe4df-8984-46b5-b505-3b175754a9f4, deployment c0e57b3e-2816-425b-8af0-4af14c765c6c; schedules readback still ["47 23 6 12 *"] (empty-trigger BOS deploy no-op reproduced) |
| disarm completion | schedules PUT [] then GET | 23:49:45Z | PUT HTTP 200 acknowledged [], readback [] |
| disarm-primary receipt | recordDisarmReceipt | 23:49:45Z | complete (updated 23:49:45.288Z), verdict disarmed, receipt_key = f57fe4df-8984-46b5-b505-3b175754a9f4 |
| cleanup-backup request | runCleanupBackup | 23:49:49Z | row started, expected_at 1796600988000 |
| disarm-backup deploy | redeploy prepared config again + triggers deploy | 23:49:49-58Z | version dc3f62c5-b53b-4319-9765-d77105a49f37, deployment 3b8c85a1-336d-4ad8-a701-e4d5fdb87331; readback [] at 23:49:58Z, no PUT [] needed |
| disarm-backup receipt | recordDisarmReceipt | 23:50:01Z | complete (updated 23:50:01.391Z), verdict disarmed, receipt_key = dc3f62c5-b53b-4319-9765-d77105a49f37 |
| final read | runFinalRead (after both receipts) | 23:50:01-05Z | PASS first attempt: empty true, verdict calendar-empty, triggers [] (admitted 23:50:01.823Z, receipt key qualification/snapshot.qualification-final-read-1796601001823.json) |
| canonical AFTER | R2 GET same key | 23:50:10Z | 44627 bytes, SHA-256 78c979e9a36ecd2215e4c16c9b0ab6df3ad7dfe6f5efe20addf4f471ac3e3e1e — byte-identical to BEFORE |

No first-final-read failure occurred because the explicit PUT []
was applied during the primary disarm, before the final read.
Final prefix state at 23:50:18Z: 5 objects (the three diagnostics
and two attempts above), schedules [], instance errored with the
rate-limit error above. starts_enabled read back "0" after all
ledger writes (23:50:10Z). Deployments readback order:
dc3f62c5 (3b8c85a1, 23:49:55.924Z) over f57fe4df (c0e57b3e,
23:49:38.678Z) over 4595cac0 (4987f21d, 22:16:59.062Z) over the
fresh attempt's ec5ebcde / a51b418e deployments.

## Tests (pinned Bun 1.3.5)

bun x vitest run test/snapshot-qualification.test.ts
test/pipeline-control-qualification.test.ts
test/verify-staged-snapshot-cli.test.ts
test/prepare-snapshot-cf-stage.test.ts
test/run-staged-snapshot-publication.test.ts ->
5 files, 90 passed, 0 failed (2026-12-06T22:17:46Z).

## Failures split

Product: (1) the tracked verifier packet schema still pins the
November bundle literally, so loadStagedPublication and the
tracked CLI refuse the new-bundle packet before verification
(verifier pin drift; PR #94 single-sourced prepare and the
deployed gate, not the verifier bundle pin) — recorded as a
separate product finding, pins not edited in this slice;
(2) by design, a failed authoritative head read is terminal for
the single attempt (step retries 0, sourceRetries 0, no
re-reservation), which is why the rate-limit failure consumed the
event instead of recovering — the admission, identity and
delegation mechanics all behaved as designed, and the
reference-identity refusal of the fresh attempt did not recur.
No product defect was observed in the deployed bundle, its
bindings, the gate, or the arm/cleanup ledger mechanics.

Environmental / operator: (1) GitHub unauthenticated primary rate
limit exhausted at the authoritative head read (403,
60/60 used, reset 2026-12-07T00:03:04Z) from the Worker's shared
egress — discovery succeeded seconds earlier, then the quota was
gone; (2) cron delivery skew +54.837 s (queued timestamp), inside
the new minute bucket, so admission passed where attempt 1's
exact-millisecond admission rejected; (3) cf BOS empty-trigger
deploy again reported success without clearing the schedule,
requiring the explicit schedules PUT [] during primary disarm
(reproduced for the third attempt). No secret values were printed
or recorded; token sources are named only (cf config oauth_token).
One operator admission script was rerun once at 22:17:36Z
repeating admission reads with identical results; counted in
Spend above.

## Temp restoration

The prepared packet directory's worker.config.json hash was
verified unchanged (83d71984...) after cleanup, before deletion,
as were the armed config (ff5ed4ed...), packet
(b6e7598b...) and bundle (b1c71b2a...) hashes. All private temp
material for this attempt (bundle, prepared and armed packet
directories, operator/admission/observation/gate/deploy scripts
and logs, instance readback) was deleted after use and its absence
verified by name; nothing temp remains in the repository tree
(git status shows only this summary document). No keys were
minted in this attempt, so there is no revoked-status item. No
product-code changes are in this commit.
