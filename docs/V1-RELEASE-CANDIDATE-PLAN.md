# CivicSignal v1 release-candidate plan

**Status:** release-candidate planning, 2026-12-07. **Production release is approved in
principle by the user, and deployment is FORBIDDEN until the gates in this document
close. No production action has occurred.**
**Authority:** this document records and sequences evidence. It authorizes no deploy, no
hosted call, no spend, no start and no production write.
**Current plan:** [docs/RECONCILED-PLAN.md](RECONCILED-PLAN.md) is the single current plan
and owns the gate register. This document adds the release-candidate sequence; it does not
change a gate state. Where this document and a dated record disagree, the dated record wins.

## 1. Recorded decision

On 2026-12-07 the user approved the production release and recorded that it must not be
deployed yet. The CoS brief (board note 2026-12-07T12:39:20Z, item 5) records:
"Production release approval RECORDED but DO NOT DEPLOY; release-candidate plan + exact
gates only, no production action, no starts."

What that means:

- The approval is a decision of record, not a deploy authorization. Each production step
  still needs its gate closed and the approvals in §6.
- No production action has occurred. Production home remains v14 `ba7b61ab` with Google
  staff-only sign-in; password auth is staging-only (board 2026-12-07T05:53:45Z). The starts
  flag remains `0` (MP-02 evidence; board 2026-12-07T04:26:44Z).
- One release gate is closed: **MP-02** (scheduled first publication) PASSed 2026-12-07.
  **MP-01, MP-03, MP-04, MP-05 and MP-06 are open.** MP-02 is closed but is still a
  prerequisite of MP-06.

## 2. Release gate table

| Gate | State | Summary |
| --- | --- | --- |
| MP-01 Exact candidate | **Open** | Packet rebinds `565e283` (2026-12-07): 3 met / 7 unmet / 0 unknown; staging bundle pin holds (262020 / `4d9fed5c`, deployed readback); validate green locally; staging identity readback recorded 2026-12-07 (v16 `fbf61fcf-f894-4dd7-8b2b-c7818f167da9`, module 262020 / `4d9fed5c`, matching the local bundle); clean-Linux receipt and operator naming pending |
| MP-02 Scheduled first publication | **PASS / closed 2026-12-07** | 238/238 artifacts, frozen manifest hash exact, canonical backup identical, calendar empty, starts 0 |
| MP-03 Serving acceptance | **Open** | D-01 FAIL on the 2026-12-07 capped rerun at `3ad4037` (EN 20/24, FR 24/24, p95 8.81 s environmental, benchmark not run, calibration 20/20 after offline revalidation); D-02 closed incomplete 7/8; named causes #134/#136 addressed, latency remains |
| MP-04 Production acquisition | **Open** | Fixture capture core passes; writer authorities and interval not bound; no production capture |
| MP-05 Protected copy and rollback | **Open** | Local mechanisms pass; no production-derived hosted copy, switch or rollback proof |
| MP-06 Final release | **Open** | Requires MP-02/03/05 acceptance plus D-05 review of the exact packet and switch/rollback candidate |

### MP-01 Exact candidate - Open

- **State:** assembled packet, not frozen and not accepted (docs/evidence/2026-12-07/mp01-exact-candidate-packet.md header).
- **Current binding (`565e283`, 2026-12-07):** packet §10 records **3 met (V1-02, V1-05, V1-09) / 7 unmet / 0 unknown** (docs/evidence/2026-12-07/v1-candidate-inventory-v5.json). The staging bundle pin **holds**: a rebuild at `565e283` equals `STAGING_SNAPSHOT_BUNDLE` = 262020 bytes / `4d9fed5c...`, and the 16 tracked inputs are unchanged from the pin source `3ad4037` (packet §10.2). Full validate is green locally on pinned Bun 1.3.5: exit 0, 245 files passed / 2 skipped, 3514 tests passed / 34 skipped (packet §10.4); the docs-only commits after `565e283` do not change the code tree.
- **Snapshot readback:** staging snapshot Worker v16 `fbf61fcf-f894-4dd7-8b2b-c7818f167da9`, deployment `177c8ec0-b9c2-4978-a0b8-6cbcba9d50f9`, deployed module 262020 / `4d9fed5c...` - exactly the local bundle (packet §9).
- **Binding drift:** the packet binds `565e283`; origin/main has moved further since the packet (packet §10.1). The delivered head for 2026-12-07 is recorded in docs/RECONCILED-PLAN.md section 14; any later movement requires a rebind before use. The serving API Worker is on `3ad4037`, an ancestor (docs/evidence/2026-12-07/mp03-d01-readiness.md §1).
- **Remaining:** clean-Linux CI receipt (read the PR's Basic CI); named operator, credentials and window; committed staging config; fresh calendar and Workflow read. The hosted deployment identity readback is recorded 2026-12-07: v16 `fbf61fcf-f894-4dd7-8b2b-c7818f167da9`, module 262020 / `4d9fed5c...`, matching the local bundle. D-01 and D-02 block MP-03 and MP-06, not MP-01. The readiness packet lists owners and costs (docs/evidence/2026-12-07/mp03-d01-readiness.md).

### MP-02 Scheduled first publication - PASS / closed 2026-12-07

- **Evidence:** authenticated fresh attempt; 238/238 artifacts; 389,760,843 bytes;
  manifest SHA-256 `43fdb996...` exactly; verifier core PASS 240 operations; cleanup
  receipts disarmed; final read calendar-empty; canonical 44,627 bytes hash-identical;
  `starts_enabled 0` (docs/RECONCILED-PLAN.md §6.1; board 2026-12-07T04:26:44Z, gate
  closure 04:26:50Z).
- **Administrative remainder:** none for the gate. The docs-only evidence branch
  `worker/mp02-auth-fresh-attempt` (commit `5979d67`) is merged, and the separate tracked
  verifier pin-drift finding is fixed on main (PR 103, `af20f8a`; packet §3).

### MP-03 Serving acceptance - Open

- **D-01 is a recorded FAIL on the 2026-12-07 capped rerun**, candidate `3ad4037` (serving API v16 `6ef66daa`): EN Top-5 **20/24 FAIL** (bar 22/24), FR 24/24, unsupported 0/8 both, false refusals 3 EN / 0 FR, accepted-without-gold 1 EN / 0 FR, errors 0, missing 0, holdout 64/64, completed p95 **8.81 s** (over the 8 s reference; formal c1/c4 p95 unmeasured), **benchmark not run** (stop rule), calibration 20/20 valid after offline revalidation (candidate 0.61857027 not applied), spend 90/135 relay attempts / 84 billable units, no 429, $5 cap not exceeded in attempts/units (dollar figure not exposed), temp eval key revoked. Verdict: **FAIL** (docs/evidence/2026-12-07/d01-capped-rerun.md; board 2026-12-07T14:15:00Z, notes.md:255).
- **Named causes:** #134 (unique-containment scope resolution) and #136 (evidence-timeout refusal, deterministic decoding, scope-source recording) are addressed on `565e283` (board 2026-12-07T15:35:22Z, notes.md:260). **Latency remains and is environmental**: all stages ~1.7-2.4x with identical model constants, p95 8.81 s vs the 8 s bar, 5 s per-ask timeout (docs/evidence/2026-12-07/latency-timeout-analysis.md). A rerun is justified only when latency normalizes **and** a fresh ceiling is approved (CoS 2026-12-07T15:01:25Z, notes.md:258).
- **D-02 is closed incomplete (7 of 8).** The FR election case remains a product failure
  (HTTP 502, upstream 200). A flag-gated claim-binding validator landed (PR 122, `ca77e65`)
  with default `off`; the working decision is Option B, MIN 40, cite-only, with an advisory
  for open/metadata-only sources (board 2026-12-07T05:33:20Z; wave-5 queue note
  2026-12-07T07:33:07Z). The 8-case rerun and an independent review remain, under a separate budget.
- **Also required:** the bounded 3-provider-502 reproduction inside the rerun packet, and
  route checks on the exact candidate.

### MP-04 Production acquisition - Open

- **State:** fixture capture core, transport, schema/sequence checks and offline session
  checks pass; actual production maintenance and capture do not exist
  (docs/PLAN.md §MP-04).
- **Blocking:** writer authorities and one maintenance interval are not bound. The D-04
  register is being written with owner roles, backups and escalation (board
  2026-12-07T12:39:20Z). Production bindings and sequence highwaters must be reconfirmed
  privately; the October inventory predates the 2026-11-28 cutover
  (docs/decisions/2026-12-07-D-04-writer-authorities.md).
- **Exit evidence:** authentic raw inputs, declared source schema, original sequence
  highwaters and a consistent production capture.

### MP-05 Protected copy and production rollback - Open

- **Local evidence:** the offline codec, restricted importer, D1 binding helper and
  rollback behavior pass locally (docs/PROTECTED-STATE-COPY.md, docs/CORPUS-ROLLBACK.md).
  G-01 is fixed on main (`f3c2e9d`, PR #60), so protected-state schema admission covers
  migrations 0011/0012.
- **Missing:** a production-derived hosted protected copy, a compatible switch, and an
  authorization-preserving rollback proof. MP-05 depends on the MP-04 capture.
- **Exit evidence:** qualified hosted copy and a concrete production switch/rollback
  procedure that preserves identities and usage history (docs/PLAN.md §MP-05).

### MP-06 Final release - Open

- **Dependencies:** MP-02 (closed), MP-03, MP-05 acceptance, plus D-05 review of the exact
  packet.
- **Remaining:** final source audit against all ten requirements, production commands,
  maintenance, post-switch checks, stop conditions and authorization-preserving rollback;
  then the approved production switch and recorded outcomes.

### Per-gate ownership and next approvals

Team = working roles (Engineering Manager, release engineer, operator, product owner). User = accountable authority `ladmin` (docs/decisions/2026-12-07-D-04-writer-authorities.md:11). The owner does the work; only the named approver can approve spend, a window or a release.

| Gate | State | Next action | Owner | Exact approval / evidence needed |
| --- | --- | --- | --- | --- |
| MP-01 Exact candidate | Open | Rebind if main moves; read the PR's Basic CI; name operator/credentials/window | **Team** (EM/operator) | The staging deployment identity is read (v16 `fbf61fcf...`, module 262020 / `4d9fed5c...`, matches the local bundle); clean-Linux receipt; named operator (docs/evidence/2026-12-07/mp03-d01-readiness.md) |
| MP-03 Serving acceptance | Blocked on D-01 latency (environmental) + D-02 | Do not rerun until latency normalizes; finish D-02 after its budget | **User** decision (fresh ceiling / D-02 budget), then Team | Fresh D-01 ceiling and D-02 budget; a passing D-01 packet (holdout + benchmark + calibration) |
| MP-04 Production acquisition | Open | Name writers and the maintenance interval; approve a capture window | **User** (writer names/interval), then **Team** (capture) | D-04 names + interval; D-03 window budget; consistent authenticated capture |
| MP-05 Protected copy and rollback | Open (depends on MP-04) | Build the hosted protected copy; rehearse switch and rollback | **User** (budget), then **Team** (rehearsal) | D-03 budget; D-05 review of the switch/rollback candidate; authorization-preserving rollback proof |
| MP-06 Final release | Open | Final audit of all ten requirements; D-05 review | **User** (final go) | D-05 approval of the exact packet + switch/rollback candidate; explicit final go |
| D-01 Retrieval quality | Fail (capped rerun 2026-12-07) | Wait for latency to normalize; then propose a named-cause + fresh-ceiling packet | **User** (fresh ceiling) | A fresh D-03 ceiling; an accepted D-01 result after the rerun |
| D-02 Chat claims | Closed incomplete 7/8 | Approve the 8-case rerun budget; capture + independent review | **User** (budget) | Separate D-03 budget; 8 reviewed cases; issue-4 contract |
| D-04 Writer authorities | Open (register drafted) | Confirm named people and the monthly slot | **User** (names/interval) | Confirmation of every role holder and the slot (docs/decisions/2026-12-07-D-04-writer-authorities.md §7) |
| D-05 Release review | Open | Review the complete packet and switch/rollback candidate | **User + Team** (product/release owners) | Written review approval at MP-06 |
| V5.3 item 9 | Blocked | Complete legal/ops arrangements: consent/NDA, recording tool, evidence store, staging URL, provisioning, one-pager | **User** (legal/ops) | Signed consent/NDA and the ops choices; then the two provisioning gates |

## 3. Decision gates that shape the release

| ID | State | Meaning for this release |
| --- | --- | --- |
| D-01 Retrieval quality | **Fail** on the 2026-12-07 capped rerun; no rerun until latency normalizes and a fresh ceiling is approved | Must pass with calibration evidence before MP-03 can close |
| D-02 Chat claims | **Closed incomplete 7/8** | 8-case rerun plus independent review before MP-06 |
| D-03 Operation budgets | **Open** | The prior D-01 $5 cap applied to the 2026-12-07 run; a further D-01 rerun needs a fresh ceiling. Every other operation needs its own budget |
| D-04 Writer authorities | **Open**, register in progress | Blocks MP-04/MP-05; owner roles recorded 2026-12-07, interval not yet approved |
| D-05 Release review | **Open** | Blocks MP-06; product owner and release engineer review the complete packet and switch/rollback candidate |
| D-07 Usage contract | **Open** | Confirm unit/retry/reconciliation for Phase 3; not a v1 gate blocker as recorded, but it must be settled before qualifying the API for agents |
| D-08 Source use | **Partly signed** | FIN-13/14/15 signed, FIN-16 excluded; every other Phase-4 source needs its own row before hosted serving |

D-03 details: the standing decision is still open. The D-01 $5 hard cap and the staging
deploy/readback were approved for the 2026-12-07 work; a further D-01 rerun needs a fresh
ceiling. Not approved: the D-02 rerun, the MP-04 capture window and the MP-05 copy/switch budget.

D-04 details: the user recorded `ladmin` as accountable, the EM as release engineer, and
operators as delegated (board 2026-12-07T12:39:20Z). The register must carry roles,
backups and escalation and must mark unconfirmed names. The recommended interval is a
monthly fixed UTC window with a 4 h cap after one timed rehearsal
(docs/decisions/2026-12-07-D-04-writer-authorities.md); it is a recommendation, not an
approval.

D-05 details: the reviewers are the product owner and release engineer; the subject is the
complete evidence packet plus the production switch/rollback candidate
(docs/PLAN.md:1572; docs/RECONCILED-PLAN.md §6.2).

## 4. Release-candidate sequence

Common preconditions for every step: one exact source bound; no open publication guard;
`starts_enabled = 0`; an approved budget for the operation; no secrets in evidence; files
claimed before edits.

### Step 0 - Bind and close MP-01 (no production action)

1. Rebind the MP-01 packet and inventory to the exact origin/main commit, recording tree,
   `bun.lock` and vendor manifest hashes.
2. Read the staging deployment identity, then deploy the snapshot Worker to staging from
   that exact source and read back the module bytes/hash (staging only; starts stay 0).
3. Read the clean-Linux CI receipt, name the operator/credential source/expiry/window,
   commit the staging config, and read the current schedules and Workflow id.
4. **Exit:** MP-01 closed with one exact source that every later step reuses.

### Step 1 - Close MP-03 serving acceptance (staging)

1. Run the D-01 packet inside the $5 hard cap: bounded 502 reproduction, calibration 20,
   holdout 64, benchmark at concurrency 1 and 4, freshness observation. Stop at the first
   failed phase; a follow-up needs a new scope.
2. Run the 8-case D-02 capture with independent claim review, and the advertised route
   checks on the exact candidate.
3. **Exit:** D-01 pass with complete calibration evidence; D-02 all eight reviewed.

### Step 2 - Close MP-04 production acquisition (first production reads)

1. Settle D-04: named writers with backups, one interval, stop/drain and resume authority.
2. Read-only production preflight; stop and drain writers under the maintenance protocol;
   capture D1, auth KV and sequence highwaters; seal and revalidate every input.
3. **Exit:** a consistent authenticated capture with schema and sequence facts.

### Step 3 - Close MP-05 protected copy, switch rehearsal and rollback rehearsal

1. Build and verify the offline protected copy from the capture.
2. Hosted protected copy; qualify the production target adapter as a separate change.
3. Rehearse the switch and the rollback, preserving the authoritative `AUTH_DB` and the
   usage namespace throughout; check active, replacement, revoked-capability and
   tightened-fuse cases through HTTP and MCP.
4. **Exit:** hosted copy proof plus a concrete, reviewed switch/rollback procedure.

### Step 4 - Close MP-06 final release

1. Reconcile all ten requirements against the exact source and accepted evidence.
2. Submit the exact packet and switch/rollback candidate for **D-05 review**.
3. Only after D-05: execute the approved production switch under its own final go, run
   post-switch checks, and record the actual outcomes before declaring v1 complete.

## 5. Rollback and rehearsal prerequisite

MP-05 is a hard prerequisite for MP-06, and D-05 reviews the switch **and** the rollback
candidate - not the switch alone. The recorded constraints:

- **Invariant 8:** authorization is independent of corpus rollback. Keep an explicit
  `AUTH_DB`; a corpus switch must never implicitly select a stale auth store. Keep the API
  Worker identity, `ApiKeyUsageDO` namespace, workspace IDs and operation receipts fixed.
- **Binding plan:** `CIVIC_DB` moves between the fresh store (F) and the original store (O);
  `AUTH_DB` stays explicitly F; text mode moves with the corpus; Vectorize and
  `API_KEY_USAGE` stay the same (docs/CORPUS-ROLLBACK.md).
- **Readiness gate:** the original store must be proven compatible with the retained vectors
  and serving build (parser identity, publication state, schema, fingerprints, intact text)
  before it can be a rollback target.
- **Reviewed procedure:** suspend and drain the writer; retain backups and binding
  descriptors; prepare a build that changes only the corpus binding and text mode; verify
  authorization behavior through HTTP and MCP; keep the writer suspended until a separate
  recovery plan validates it.
- **Text:** rolling back to `d1` mode requires the original text to be intact and verified.

No production release goes ahead without this rehearsal, even though release approval in
principle is recorded.

## 6. Exact approval required for each production step

| Step | Class | Exact approval required | Recorded? |
| --- | --- | --- | --- |
| Staging snapshot deploy + version readback | staging write | D-03 budget; starts stay 0 | **Approved 2026-12-07** (board 12:39:20Z) |
| D-01 capped rerun | hosted spend | Fresh ceiling; MP-01 binding confirmed | 2026-12-07 run completed under the prior $5 cap; a further rerun needs a fresh ceiling |
| D-02 rerun | hosted spend | Separate D-03 budget | Not approved |
| MP-04 production capture | production read/write window | D-03 window budget; D-04 writer stop/drain acknowledgements | Not approved |
| MP-05 protected copy / switch / rollback rehearsal | production write | D-03 budget; D-05 review of the switch/rollback candidate | Not approved |
| Production switch and v1 release | production write | D-05 approval plus an explicit final go | Approval in principle recorded 2026-12-07; **final go NOT given** |
| `starts_enabled` change | schedule write | Explicit release approval only; remains 0 until then | Not approved |

## 7. Conditions that invalidate the candidate

- Any commit after the MP-01 binding: rebind and re-run the full validate; the binding is
  per exact source.
- Any retrieval-policy change after calibration: a new candidate and a new packet are
  required.
- Any change to `AUTH_DB`, the usage namespace, the Vectorize index or workspace identity:
  redo the MP-05 review.
- A failed phase stops its run; the follow-up needs a new reviewed scope
  (docs/STAGING-REQUEST-BUDGET.md).
- If an accepted gate reopens, MP-06 waits.

## 8. Status sources

- Plan and gate register: docs/RECONCILED-PLAN.md (§6.1 gates, §6.2 decisions, §10 queue).
- Board notes: 2026-12-07T04:26:44Z (MP-02 PASS), 05:33:20Z (issue-4 measurement),
  08:13:24Z (wave-5 milestone), 12:39:20Z (CoS brief: six user approvals).
- Evidence: docs/evidence/2026-12-07/mp01-exact-candidate-packet.md,
  mp01-closure-local.md, v1-candidate-inventory-v5.json, mp03-d01-readiness.md, full-validate.md, ci-workerd.md;
  docs/evidence/2026-12-06/mp02-auth-fresh-attempt.md; docs/evidence/2026-12-07/staging-password-auth.md.
- Decisions: docs/decisions/2026-12-07-D-01-hosted-rerun-budget.md, D-02-capture-plan.md,
  D-04-writer-authorities.md, D-06-audience.md, issue-4-runtime-evidence-contract.md.
- Delivery records 2026-12-07: docs/decisions/2026-12-07-product-review.md,
  docs/decisions/2026-12-07-external-sign-in.md, docs/RECONCILED-PLAN.md section 14;
  board note 2026-12-07T21:06:41Z.
- Methods: docs/CORPUS-ROLLBACK.md, docs/PROTECTED-STATE-COPY.md,
  docs/PROTECTED-D1-BINDING.md, docs/STAGING-REQUEST-BUDGET.md, docs/V1-OPERATIONS.md.

---

This plan changes no gate state and authorizes nothing. It records the sequence only;
each step still requires its own approval and its own evidence.
