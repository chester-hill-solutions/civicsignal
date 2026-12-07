# MP-02 fresh qualification attempt (authenticated head, 855 packet) — worker evidence, 2026-12-07

Worker: worker/mp02-auth-fresh-attempt (fresh post-auth-fix MP-02 attempt;
handoff to EM ses_db3ebae52ffe1BGetDDM0QdnxA and CoS
ses_db776b647ffe7ihICKIEFtaLRo). Clean worktree based on fetched
origin/main c75467821ae9a701646c852a1ece26b7ac9549a2 (Merge pull
request #95, fetched 2026-12-07T02:38Z). Ancestor check: both PR #95
merge commit c75467821ae9a701646c852a1ece26b7ac9549a2 (the base
itself) and head 074771c9798c63fc7b1d1beb40a9f50fb8d608d0 are
ancestors of the base. Governing brief worker-brief-mp02-d01
unchanged (config-as-schedule; arm receipt = deployed version ID;
first publication must match the frozen reference; both cleanups
leave the deployed trigger list empty; final read requires both
disarm receipts and proves empty triggers; canonical backup
unchanged). Prior evidence read read-only: Phase 2 doc
(docs/evidence/2026-12-06/mp02-phase2-attempt.md in
civicsignal-mp02phase2) — minute-bucket admission PASS (+54.837 s),
then authoritative GitHub primary-rate-limit 403 terminal, no
publication, cleanup PASS. PR #94 regenerated the 855 reference and
single-sourced pins with an equality gate; PR #95 wired GITHUB_TOKEN
authentication (already in code in its base; PR #95 declares the
required secret and proves the Authorization header path) and merged
as c754678. The fix was already deployed to staging version
f0e0cea5-d178-498e-875a-6967471d96ed (GITHUB_TOKEN secret_text
present, triggers empty); this armed deploy provisions GITHUB_TOKEN
the same way. All timestamps UTC. No production deploy
(staging snapshot worker civicsignal-v1-stage-nov16-snapshot only).
starts_enabled stayed "0". Pinned Bun 1.3.5
(~/opencode/bun135/bin/bun) for builds, tests and scripts. cf CLI
only for Cloudflare operations, staging account named from the
committed staging config (ad5ec479b9a421faa2ed06c3d1c2b23a). Token
sources by name only: cf oauth_token in
~/Library/Preferences/cloudflare/config/default.json, read
programmatically on every call and never printed; GitHub token from
the gh credential store by shell variable assignment and
printf-by-redirection into a 0600 temp secrets file, never echoed,
deleted after provisioning. No keys were minted. The only
committable output is this summary document; bundle, packet,
configs, secrets and operator scripts stayed in a private temp
directory (0700, 0600 files) outside git and were deleted after use
(Temp restoration). No product-code changes.

## Outcome

PASS. The authenticated attempt admitted at +22.252 s skew
(minute bucket), discovery and authoritative head reads succeeded
with GITHUB_TOKEN provisioned (the Phase 2 unauthenticated
primary-rate-limit 403 did not recur), the archive staged and
published, and the first publication matches the frozen reference
exactly: verifier core 240 operations, 238 artifacts /
389760843 bytes / 277666 rows, manifest
43fdb9961b0980769552df1993e106beba8f3a354ecf9bd3fbd11091ea25ba34.
Cleanup primary and backup both recorded disarm receipts, the
final read passed first attempt (empty triggers), and the
canonical backup is byte-identical. No bound was exceeded and no
retry or re-arm was made. Two pre-existing tracked-tool pin drifts
(the verifier packet bundle pin and the deployed-gate binding-count
schema) are recorded as separate product findings; neither blocked
acceptance because the identical manual/core checks were exercised.

## New packet (built offline before any arm)

- Bundle rebuilt from the base with the repo esbuild parameters
  (entrypoint services/snapshot/qualification-worker.ts, esm /
  browser / es2022, external cloudflare:* and node:*, legal
  comments none): 261869 bytes, SHA-256
  7f0080145a3ee3ae050d62aa04335f6053393123d37b7e0c4e4f476a45dda18c.
  This matches the auth-deploy lineage (same bytes and digest)
  because the base is c754678 itself, the merge that produced that
  deploy; no snapshot-relevant file differs.
- Event: scheduledAt 2026-12-07T04:10:00.000Z (1796616600000),
  cron "10 4 7 12 *" via snapshotEventCron, chosen at packet
  creation 2026-12-07T02:41:46Z (88 minutes ahead, above the
  60-minute minimum). Runtime deadline 2026-12-07T06:10:00.000Z
  (scheduledAt + 2h); clearAt 2026-12-07T04:30:00.000Z;
  cleanupDeadline 2026-12-07T04:33:00.000Z.
- Packet built by calling the exported publication(scheduledAt)
  from scripts/prepare-snapshot-cf-stage.ts directly (main() still
  reads the November bundle pin) and replicating main()'s
  config/receipt construction around it with the new bundle. Env
  SNAPSHOT_PINNED_COMMIT/DATE equal QUALIFICATION_REFERENCE.revision
  (855cdfc65207a6906c414e09a77d7f93267c5356 / 2026-11-16)
  deep-equal PASS, parser statutes-v2. Receipt declares required
  secret GITHUB_TOKEN by name only.
- Qualification id nov16-20261207-0410, digest
  139ec9c3a9c76fa8037ee9fde6e3a2070d98de3751adb7bd0851b7fd0df41e75,
  instance qual-139ec9c3a9c76fa8037ee9fde6e3a2070d98de3751adb7bd0851b7fd0df41e75,
  prefix qualifications/nov16-20261207-0410/139ec9c3a9c76fa8037ee9fde6e3a2070d98de3751adb7bd0851b7fd0df41e75/.
- Prepared-stage packet: 1712 bytes, SHA-256
  81d4fc25453b26c919810bfe71e4e1cf84547dbfa8c6609e27aeee94bae67828.
  Prepared config (triggers []): 1561 bytes, SHA-256
  86122f18abfbba4f335763f1ea0841a4f46a957a3479cbd5af3d7606cb601d02.
  Armed config (one BOS scheduled trigger {"type":"scheduled",
  "schedule":cron}): 1635 bytes, SHA-256
  11f66a3268cd10661c47ec3828fcb8b4a0e41a133e2c48df83267e9c52e7c065.
- Frozen reference: manifest SHA-256
  43fdb9961b0980769552df1993e106beba8f3a354ecf9bd3fbd11091ea25ba34
  (44256 bytes), 238 artifacts / 389760843 bytes / revision
  855cdfc65207a6906c414e09a77d7f93267c5356 / 2026-11-16,
  277666 rows.

### Named bounds read from the packet and accounting v3 (before arming)

Packet identity: sourceAttempts 3 (discovery / authoritative /
archive, one attempt each), sourceStartWindowMs 900000, runtime
deadline scheduledAt + 2h. Runtime-v3 accounting
(docs/evidence/2026-11-30/snapshot-reference-accounting-runtime-v3.json;
approvedExecutionCeiling false): scheduledCallbackMaximumR2Calls
16, workflowTraversalMaximumR2Calls 1937,
payloadCollisionHeadsPerTraversal 481, maximumCleanupLists 244,
maximumCleanupDeletes 243, payloadObjects 481,
payloadBytes 1150334152, intermediate 243 objects /
760573309 bytes, final 238 objects / 389760843 bytes,
singleSuccessfulPassLogicalR2Operations.combined put 488 /
get 254 / head 237 / list 2 / batchDelete 1 / total 982,
separateCalls sourcePhases 3 and workflowBindingCreate 1.
Artifact verifier budget: 240 operations, 389850097 response
bytes (389760843 plus twice 44627).

## Admission checks before arming (2026-12-07T02:42:23Z, all pass)

- Upstream head (1 GitHub API read, HTTP 200, rate limit 60 /
  remaining 59 / used 1): main =
  855cdfc65207a6906c414e09a77d7f93267c5356 dated
  2026-11-16T15:21:51Z, matching the frozen revision / statutes-v2.
- Workflow instance absent: cf instance GET exit 1, 404 /
  provider 10400 (02:42:26Z).
- Qualification prefix empty: cf r2 objects list returned [].
- Canonical backup BEFORE: staging R2
  snapshots/statutes-v2/0507465393c224c0491fc8c17c88340217acc656.manifest.json
  = 44627 bytes, SHA-256
  78c979e9a36ecd2215e4c16c9b0ab6df3ad7dfe6f5efe20addf4f471ac3e3e1e.
- Prepared temp config triggers []; armed config exactly one
  scheduled trigger "10 4 7 12 *". starts_enabled "0" in
  pipeline-control D1. Deployed schedules [] before arming.
- gh auth present for account wra-sol by filtered name-only check;
  token retrievability present by boolean only.

## Arm sequence and deployed equality gate

Operator invocation: temp script implementing LedgerDb over the D1
REST query endpoint (staging pipeline-control DB
5e5fc4d7-2e83-4059-b163-69698e2b5af4), calling the tracked
services/pipeline-control/qualification.ts functions unchanged;
deploys via cf BOS prebuilt in the private prepared/armed packet
directories with the staging account named. GITHUB_TOKEN was
provisioned for the armed version only, from the gh credential
store into a 0600 temp secrets file by shell variable assignment
and printf-by-redirection (never echoed), passed as
--secrets-file to versions create, and deleted immediately after
provisioning (absence confirmed by name); the variable was unset.
No token value, prefix, length or hash appears in any record.

| Step | Function / action | UTC | Result |
|---|---|---|---|
| 1 arm request | runOperatorArmRequest | 2026-12-07T02:42:40Z | row started, reason arm-requested, receipt key qualification/snapshot.qualification-operator-1796616600000.json, cron 10 4 7 12 * |
| 2a version upload | cf workers versions create --prebuilt --secrets-file (armed) | 02:42:49Z | version 6e1154b7-80b4-48f6-ba65-3413d6829690; GITHUB_TOKEN shown hidden by cf |
| 2b deployment | cf workers deployments create, 100% | 02:42:57Z | deployment 912daa00-cdcd-4c11-a3d6-a7ed45a4a149 |
| 2c triggers | cf workers triggers deploy --prebuilt (armed) | 02:43:00Z | schedule 10 4 7 12 * deployed |
| 3 deployed gate | verifyPublicationVersion attempt + identical manual binding readback | 02:43:08-13Z | manual PASS (below); tracked gate not callable for a secret-bearing version (below), before arm receipt |
| 4a trigger readback | schedules GET | 02:43:16Z | exactly ["10 4 7 12 *"] |
| 4b arm receipt | recordArmReceipt | 02:43:18Z | row complete, verdict schedule-armed, receipt_key = 6e1154b7-80b4-48f6-ba65-3413d6829690 |
starts_enabled read back "0" after the arm receipt (02:43:20Z).

Deployed equality gate (hard stop, passed before the arm receipt):
cf workers versions get --include modules for
6e1154b7-80b4-48f6-ba65-3413d6829690 returned 10 bindings and a
261869-byte candidate.mjs module hashing to the packet bundle
7f008014.... The tracked verifyPublicationVersion gate was called
with a packet object constructed for this event and a reader
returning that versions-get readback: it failed at 02:43:13Z with
SNAPSHOT_PUBLICATION_RUN_VERSION because its cfVersion schema pins
bindings length 9, while a secret-bearing version correctly has
10 (the extra GITHUB_TOKEN secret_text). The gate is therefore not
callable unchanged for this authenticated deploy; its three checks
were instead asserted identically by hand against the same
readback and PASS: module bytes/digest equal the bundle,
SNAPSHOT_PINNED_COMMIT/DATE plain_text equal
QUALIFICATION_REFERENCE.revision, and bindings CORPUS r2_bucket
civicsignal-v1-stage-corpus-20261022, SNAPSHOT workflow
civicsignal-v1-stage-nov16-snapshot / CorpusSnapshot, plus
GITHUB_TOKEN present as secret_text by name/type only, plus the
seven expected plain-text vars (stage civicsignal-v1-stage-snapshot-20261022,
qualification nov16-20261207-0410, cron, time 1796616600000,
deadline 1796623800000). This binding-count schema drift is a
separate product finding; no pin or schema was edited in this slice.

## Event (scheduledAt 2026-12-07T04:10:00.000Z)

Observation timeline (prefix = qualification prefix above):

- 04:09:30Z (pre-event): prefix 0 objects; instance absent at
  admission (02:42:26Z, 404/10400).
- 04:11:31Z: prefix 80 objects, 475246383 bytes (staging groups
  already appearing).
- 04:13:33Z: 180 objects, 779738951 bytes. 04:15:35Z: 309 objects,
  909377616 bytes. 04:17:37Z: 439 objects, 1066408572 bytes.
- 04:19:38Z: 245 objects, 389764918 bytes, diagnostics/published.json
  present (poller break). Final prefix state after cleanup readbacks
  is identical: 245 objects, 389764918 bytes.

Workflow instance readback (detailed, captured 04:19:40Z): queued
2026-12-07T04:10:22.252Z (+22.252 s after the scheduled minute),
start 04:10:24.254Z, end 04:19:14.767Z, status complete, success
true, step_count 129, every step successful with a single attempt
(each step name carries the single-attempt "-1" suffix; no step
attempt 2 exists). Key steps: "check scheduled qualification
admission-1" 04:10:24.358-24.747Z output true; "check
authoritative source commit date-1" 04:10:24.787-25.921Z success
true output true — the authenticated authoritative head read
succeeded on its first attempt (no SourceHeadError, so no HTTP
status or rate-limit fields are retained on the success path;
the binding was verified secret_text by name/type at the gate);
"check published revision-1" success; "stage pinned corpus once-1"
04:10:26.167Z-04:12:10.127Z; 118 "parse file group" steps; four
partition sort steps; "publish immutable snapshot manifest last-1"
04:18:46.590-04:19:09.522Z; "remove this revision staging
objects-1" 04:19:09.565-14.311Z; "record qualification publication
outcome-1" 04:19:14.349-727Z. Instance output: revision
855cdfc.../2026-11-16, count 277666. The scheduled handler's
authenticated discovery head also succeeded before delegation
(discovered + delegated receipts below; workflow queued +22.252 s).

Durable receipts under the prefix (all carry cron "10 4 7 12 *",
scheduledTime 1796616600000, revision 855cdfc.../2026-11-16,
parser statutes-v2): diagnostics/admitted.json (574 bytes, sha
c204f632f66a50344a766bd2ce88663d7e911ab1b11e11694db671d669ff89bf,
phase admitted), discovered.json (576 bytes, sha
2a2b8afc9cbe06772a69e6a1361ec26a991eeacd6a22856ef581521f31cf15b0),
delegated.json (591 bytes, sha
c7ecc5913336a8f458510d472a2031093ddc150e4ec3e61ce229a276d908882c,
phase delegated-not-publication), published.json (607 bytes, sha
88dbde16eb1cb89468d67ef0469b821b8880d301bf5540e2167aa2bd2b2807b3,
phase published, count 277666, existing false); attempts/
discovery.json (575 bytes, sha
3a164a3c6f548de9461ba01376fa9197b8242632fe5fd69ce893ceeb430cef2e),
authoritative.json (579 bytes, sha
0cbf3db054232b554af26fe42a4b69d09f8e2107e6f05f95e880d6befd795ceb),
archive.json (573 bytes, sha
c57d653152bd17c91acf18109d4e27d1dc1fa0e90c89c6eb1a9dadfb403ab015).
Receipt bytes total 4075, exactly the final-prefix bytes above the
238 final artifacts (389764918 - 389760843). Admission is recorded
as written before any source spend: the tracked scheduled handler
writes admitted.json before its discovery reservation, and the
workflow admission step re-verified the admitted + discovered
receipts at 04:10:24Z before authoritative/archive spend; the
+22.252 s delivery is inside the pinned minute bucket, so bucket
admission PASS. diagnostics/failed.json and existing.json are
absent (both GETs 404/10007). Exactly one workflow execution
existed. The instance readback versionId field
(aca58db8-6e06-470b-a355-7e4523474708) does not resolve as a version
of this Worker (404/10071 probe at 04:25:40Z); the deployments list
confirms deployment 912daa00 serving the armed version
6e1154b7 at 100% (created 02:42:58Z) and the pre-receipt gate
verified that version, so this is the same provider
instance-metadata oddity recorded in Phase 2, not a mismatch.

## Verifier

Tracked CLI (pinned Bun, 2026-12-07T04:21:44Z):
bun scripts/verify-staged-snapshot.ts --staging --packet
prepared-stage.json exited 1 with "snapshot publication packet
does not match the November staging resources" before any artifact
read (0 verifier artifact operations): the tracked packet schema
still pins the November bundle (259948 bytes /
79fffe09dad44a47dc78568f52af9fc7ec83ffc889d40ebef8d8218fb3aa38c8)
literally, so the new-bundle packet cannot load in the unchanged
tracked CLI. That pin drift is the same product finding as Phase 2
(PR #94 single-sourced prepare and the deployed gate; PR #95 did not
update the verifier bundle pin) — recorded separately, pins not
edited in this slice. The tracked verifier core was then run
directly (verifyStagedPublicationArtifacts with
stagedSnapshotArtifactSource for this prefix, token read
programmatically from the named cf oauth_token source): PASS at
04:24:39Z, operations 240, artifacts 238, artifactBytes 389760843,
rows 277666, manifestSha256
43fdb9961b0980769552df1993e106beba8f3a354ecf9bd3fbd11091ea25ba34,
canonical 44627 bytes / sha
78c979e9a36ecd2215e4c16c9b0ab6df3ad7dfe6f5efe20addf4f471ac3e3e1e.
The core verifies every artifact's byte length and SHA-256 against
the frozen manifest pins and the manifest digest itself, so this is
per-artifact equality proof: first publication MATCHES the frozen
reference.

## Spend by name (actuals against the bounds above)

| Named operation | Bound | Actual |
|---|---:|---:|
| source send discovery | 1 | 1 (attempts/discovery.json; discovered + delegated receipts) |
| source send authoritative | 1 | 1 (step success 04:10:24.787-25.921Z, output true; authenticated) |
| source send archive | 1 | 1 (attempts/archive.json; stage step success) |
| sourcePhases total | 3 | 3 |
| workflowBindingCreate | 1 | 1 (queued 04:10:22.252Z) |
| logical pass put | 488 | 488 on the accounting successful pass (481 payload: 243 intermediate staged objects later removed + 238 final; plus 7 durable receipt puts, 4075 bytes) |
| logical pass get / head | 254 / 237 | 254 / 237 on the accounting successful pass (single traversal, 129 steps, no step attempt above 1; internal counts realized by the completed pass, not separately provider-metered) |
| logical pass list / batchDelete | 2 / 1 | 2 / 1 (cleanup step "remove this revision staging objects" success; final prefix holds no staging objects) |
| logical pass total | 982 | 982 on the accounting successful pass |
| workflow traversal R2 calls | 1937 max | one traversal completed (129 steps) |
| scheduled callback R2 calls | 16 max | admission + authenticated discovery + delegation completed; admitted written before source spend |
| artifact verification operations | 240 | tracked CLI 0 (packet load refused); verifier core 240 |
| artifact verification response bytes | 389850097 | 389850097 (389760843 artifacts + 2 x 44627 canonical reads) |
| canonical preservation reads (before/after pair) | 2 | 2 (44627 bytes / 78c979e9... both times, identical) |

Operator reads outside the event's source reservations, by name:
upstream head GitHub API reads 1 (admission; unauthenticated
operator read HTTP 200, limit 60 / remaining 59 / used 1);
workflow-instance GETs 2 (admission absence 404/10400, one
detailed readback after publication); qualification-prefix R2
lists 8 (admission, 6 poller observations, final);
diagnostics/attempts R2 GETs 9 (7 receipts + failed/existing
absence GETs 404/10007); canonical manifest R2 GETs by the
operator 2 (BEFORE, AFTER — the preservation pair); schedules GETs
10, schedules PUT [] 1 (see Cleanup); pipeline-control D1 16
ledger writes and 9 reads (4 starts_enabled flag reads, 4 row
reads, 1 cleanup-receipt count inside the final read); cf
management calls 3 version uploads, 2 versions gets (gate +
instance versionId probe 404/10071), 3 deployment creates, 3
trigger deploys, 1 deployments list; gh auth status filtered
name-only checks 1 and token-retrievability boolean checks 2. No
bound above was exceeded. The verifier canonical reads are counted
inside the verifier operations/bytes lines, not in the preservation
pair.

## Cleanup, disarm, final read, canonical backup (always run)

| Step | Function / action | UTC | Result |
|---|---|---|---|
| cleanup-primary request | runCleanupPrimary | 2026-12-07T04:24:43Z | row started, expected_at 1796617483965 |
| disarm-primary deploy | redeploy prepared config (triggers []) via BOS + triggers deploy | 04:24:47-55Z | version 4fcd6837-74e1-43fb-af8e-e9ec822fb56e, deployment 9af749b2-5629-49a8-8551-172d8086072b; schedules readback still ["10 4 7 12 *"] (empty-trigger BOS deploy no-op reproduced) |
| disarm completion | schedules PUT [] then GET | 04:25:00Z | PUT HTTP 200 acknowledged [], readback [] |
| disarm-primary receipt | recordDisarmReceipt | 04:25:00Z | complete (updated 04:25:00.159Z), verdict disarmed, receipt_key = 4fcd6837-74e1-43fb-af8e-e9ec822fb56e |
| cleanup-backup request | runCleanupBackup | 04:25:06Z | row started, expected_at 1796617506522 |
| disarm-backup deploy | redeploy prepared config again + triggers deploy | 04:25:07-15Z | version 5388ab33-dc24-4049-8c53-b9accf11f01e, deployment 31ec83d3-6018-49de-a6a3-af021fd4b016; readback [] at 04:25:16Z, no PUT [] needed |
| disarm-backup receipt | recordDisarmReceipt | 04:25:17Z | complete (updated 04:25:17.369Z), verdict disarmed, receipt_key = 5388ab33-dc24-4049-8c53-b9accf11f01e |
| final read | runFinalRead (after both receipts) | 04:25:22-24Z | PASS first attempt: empty true, verdict calendar-empty, triggers [] (admitted 04:25:22.221Z, receipt key qualification/snapshot.qualification-final-read-1796617522221.json) |
| canonical AFTER | R2 GET same key | 04:25:25Z | 44627 bytes, SHA-256 78c979e9a36ecd2215e4c16c9b0ab6df3ad7dfe6f5efe20addf4f471ac3e3e1e — byte-identical to BEFORE (cmp identical) |

No first-final-read failure occurred because the explicit PUT []
was applied during the primary disarm, before the final read.
Schedules read back [] after the final read (04:25:25Z). Final
prefix state: 245 objects, 389764918 bytes (238 final artifacts +
7 receipts; no staging objects). starts_enabled read back "0"
after all ledger writes (04:25:25Z). Deployments readback order:
5388ab33 (31ec83d3, 04:25:11Z) over 4fcd6837 (9af749b2,
04:24:51Z) over 6e1154b7 (912daa00, 02:42:58Z) over the auth
deploy f0e0cea5 (6f42e077, 02:37:00Z).

## Tests (pinned Bun 1.3.5)

bun x vitest run test/snapshot-qualification.test.ts
test/pipeline-control-qualification.test.ts
test/verify-staged-snapshot-cli.test.ts
test/prepare-snapshot-cf-stage.test.ts
test/run-staged-snapshot-publication.test.ts ->
5 files, 94 passed, 0 failed (2026-12-07T02:42:34Z local start).

## Failures split

Product: (1) the tracked verifier packet schema still pins the
November bundle literally, so loadStagedPublication and the tracked
CLI refuse the new-bundle packet before verification (verifier pin
drift, first recorded in Phase 2 and not changed by PR #95);
(2) the tracked verifyPublicationVersion cfVersion schema pins
bindings length 9, so it refuses a secret-bearing version readback
(10 bindings including GITHUB_TOKEN secret_text) with
SNAPSHOT_PUBLICATION_RUN_VERSION — a binding-count schema drift
introduced by declaring the secret without updating the gate schema.
Both were worked around with the identical core/manual checks and
are recorded as separate product findings; no pins or schemas were
edited in this slice. No product defect was observed in the deployed
bundle, its bindings, admission, receipts, publication, verifier
core result, or the arm/cleanup ledger mechanics.

Environmental / operator: (1) cron delivery skew +22.252 s
(queued timestamp), inside the minute bucket, so admission passed;
(2) cf BOS empty-trigger deploy again reported success without
clearing the schedule, requiring the explicit schedules PUT []
during primary disarm (reproduced for the fourth attempt overall);
(3) the wrangler toml token copy in ~/.wrangler/config/default.toml
was expired at first use (01:10:30Z), so the operator read the live
source named by cf auth whoami (the cf config default.json
programmatically, refreshed by cf CLI use during polling); no value
was printed. The Phase 2 environmental cause — unauthenticated
GitHub primary rate limit (403, 60/60 used) at the authoritative
read — did not recur: with GITHUB_TOKEN provisioned as secret_text,
both discovery and authoritative heads succeeded on their first
attempts. No secret values were printed or recorded; token sources
are named only. No keys were minted (revoked status therefore not
applicable; existing gh and cf credential stores were used by name).

## Temp restoration

The prepared packet directory's worker.config.json hash was
verified unchanged (86122f18...) after cleanup, before deletion, as
were the armed config (11f66a32...), both packet copies
(81d4fc25...) and the bundle (7f008014...). The temp secrets file
was deleted immediately after armed-version provisioning and its
absence re-confirmed by name at temp teardown; the shell variable
was unset and never echoed (cf showed the binding only as hidden).
All private temp material for this attempt (bundle, prepared and
armed packet directories, operator/verify/poll scripts and logs,
diagnostics copies, instance readbacks, canonical copies) was
deleted after use and its absence verified by name; the temp
operator scripts in the worktree were also deleted, leaving only
this summary document in git status. No keys were minted in this
attempt, so there is no revoked-status item. No product-code
changes are in this commit.
