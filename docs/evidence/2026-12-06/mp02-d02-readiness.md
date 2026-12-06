# MP-02 / D-02 readiness and snapshot identity proposal — EM, 2026-12-06

Status: readiness assessment only. No hosted run, credential, or secret
was created by this document. D-04 names remain pending from the user;
MP-04/MP-05 stay blocked regardless of anything below.

## MP-02 (scheduled first publication) — blocked on operator credential

Done (PLAN Sec. MP-02 checklist): qualification code and offline
verifier, November 16 pinned reference, isolated staging Worker created
and verified in November (zero instances, no schedules at bootstrap),
calendar runner wired to admission + both cleanup guards locally,
three-role credential preflight exists in code
(`scripts/prepare-snapshot-qualification.ts` checks a pinned proposal;
it has no execution mode).

Remaining, verbatim from the plan checklist:

1. Prepare a new version for a fresh UTC event; bind schedule authority
   through both cleanup guards and final observation; check the new
   arming window.
2. Bind the fresh deployed configuration, exact namespace/instance,
   backup, and event budget to the live operator; repeat admission;
   verify the actual scheduled publication and artifacts.
3. Qualify exact Worker calendar arming and cleanup, including an
   independent empty readback, before selecting the executable event.
4. Execute the separately reviewed event and complete all checks.

All four steps require the three-role schedule credential (staging
operator + two cleanup guards). The November 24/25 handoffs stopped
exactly there: the default cf profile lacked the Worker role; a token
provisioner with Editor access must issue the Worker-scoped credential
on the operator host. That issuance is a human/operator action outside
EM authority (and secret provisioning beyond the preview-seed pattern
is a Wave 3 stop condition). The snapshot cron (`13 10 * * *` on
`civicsignal-snapshot`) is the production snapshot schedule, not the
isolated qualification host; observing it does not satisfy MP-02.

Local evidence I could still gather tonight: `cf workers versions list`
for `civicsignal-snapshot` currently errors API 10007 with a doubled
`/workers/workers/` path segment (cf CLI path construction), so deployed
version confirmation needs the schema-correct call or console — flagged
for CoS, not worked around with wrangler writes.

### Queue-job design (round 5, supersedes detached guard programs)

Cleanup is now pipeline-control queue jobs, not detached guard processes:
`snapshot.qualification-operator` (arms the test schedule),
`snapshot.qualification-cleanup-primary` and `-cleanup-backup`
(independent delete jobs), and `snapshot.qualification-final-read`
(proves the calendar empty). All four write run-ledger rows.
Token separation is structural in `services/pipeline-control/qualification.ts`:
operator functions read only `CIVICSIGNAL_MP02_OPERATOR_TOKEN`; cleanup
and final-read functions read only `CIVICSIGNAL_MP02_CLEANUP_TOKEN`.
An absent token settles the row as shadow observed and makes zero API
calls. Each guard job verifies its token is active with expiry beyond
the cleanup deadline before acting (existing guard expiry check,
preserved). The final read runs after cleanup and ends the sequence.
No MP-02 execution has run; starts remain disabled.

## snapshot.corpus instance identity — proposal for CoS (no unilateral change)

Problem (EM-B finding, PR #70 registries): the job file renders
`snapshot-{scheduledTime}`, but the real discovery-probe worker stamps
instances revision-based (`{parserVersion}-{revision.commit}`). The
revision is known only after the discovery step runs inside the
workflow, so admission-time template rendering cannot express it.

Options:

- **A. Pre-admission probe per tick.** Tick probes upstream head before
  admission and fills `{revision}` tokens. Rejected: a network probe per
  job per tick in the shadow scheduler, and still racy.
- **B. Two-phase identity (general solution).** Admission writes the row
  with a provisional scheduledTime id; the workflow discovery step
  stamps the revision identity back through a ledger write path
  (service binding callback to pipeline-control). Needs a ledger
  migration + callback auth design. Correct long-term; EM-B/CoS-owned.
- **C. Params-supplied tokens for frozen runs (minimal, MP-02-shaped).**
  Extend `renderInstance` to substitute `{revision}`/`{parserVersion}`
  from job `params` when present. MP-02's frozen reference makes the
  revision known before admission, so the qualification job can carry
  exact identity with zero ledger migration and zero tick-flow change.
  General cron jobs keep `{scheduledTime}`.

**Recommendation:** C now (registry schema + renderer + tests, no
migration, starts untouched), B as the designed follow-up when the
snapshot worker's discovery callback is built. Neither is implemented
here; both await CoS routing (EM-B owns registry schema).

## D-02 (chat claim capture) — procedure ready, execution blocked on target + key

Offline packet generation is ready to run the moment candidate/provider
are chosen:

```sh
bun scripts/prepare-chat-claim-preregistration.ts \
  --candidate <SHA> --revision <CORPUS_REVISION> \
  --provider <PROVIDER> --model <MODEL> \
  --reviewer product-owner > chat-preregistration.json
jq '.plan' chat-preregistration.json > chat-plan.json
```

Capture: send each `requests[].requestBody` verbatim (UTF-8, no trailing
newline in the per-case hash) to the candidate chat endpoint with
authorization supplied separately (workspace key + BYOK provider key per
case). One staging attempt + at most one BYOK generation per case
(≤8 generation calls, within the approved D-03 packet). Record each
response privately with its retrieved `cited` entries; failures go to
the attempt ledger and leave the case incomplete. Verify bindings with
`scripts/check-chat-claim-evidence.ts --plan/--capture/--review`.
**Claim review is the product owner's step after capture** — EM does
not self-review.

Blockers identical in kind to D-01: (1) no candidate-configured hosted
target exists (preview API is exact-only with zero secrets; production
is not the exact candidate); (2) a BYOK provider key + provider/model
choice must be supplied by the user/operator at capture time (November
attempts died on provider HTTP 402s — key validity is part of the
packet). Capture spend so far: **0 calls**.

## D-01 target decision (recap for CoS)

Options and costs are in the board blocker note (2026-12-06): deploy the
candidate to the preview/staging API worker with operator-provisioned
secrets via temp secrets file (recommended), or escalate a different
staging host. Until then: **0 holdout/benchmark requests spent** of the
approved ≤128 / ≤4,000 caps. Provenance fields are all collectable
once a target exists (corpus_state read: revision 855cdfc6…, parser
statutes-v2, 277,666 rows, as_of 2026-11-16, last_run 2026-12-01).