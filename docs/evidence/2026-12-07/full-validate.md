# Full validate on origin/main

- **Commit:** `724e9da6df4639a9303db0be35e49b688daca06e` (origin/main)
- **Branch/worktree:** `em/validate-full` in a clean worktree off origin/main
- **Runtime:** Bun 1.3.5 (repo pin from `packageManager`), Node v26.3.1 for the `node` scripts, macOS (darwin arm64)
- **Install:** `bun install --frozen-lockfile` (1251 packages)
- **Command:** `CIVICSIGNAL_WORKERD_TESTS=1 bun run validate`

The `validate` chain is: `check:runtime-version && check:vendor && check:lint-ratchet && typecheck && test && check:runtime && check:billing-invariants && check:corpus-invariants && check:pipeline-inventory && check:publications-collections && check:service-collections`.

## Run 1 - unfixed origin/main

- **Start/end:** 2026-12-07T04:49:34Z -> 2026-12-07T04:56:02Z (wall 6m28s)
- **Exit code:** 1
- **Test files:** 7 failed | 231 passed | 2 skipped (240)
- **Tests:** 66 failed | 3314 passed | 34 skipped (3414)
- The chain stopped at `test`, so the post-test checks did not run in this attempt.
- **Environment:** the data volume was at 100% capacity with about 223 MiB free; the log contains 56 `ENOSPC` errors.

## Failure triage

Every failing suite was rerun isolated with the same environment (`CIVICSIGNAL_WORKERD_TESTS=1`, Bun 1.3.5) after freeing space.

| Suite | Run 1 failures | Isolated rerun | Classification | Evidence |
| --- | --- | --- | --- | --- |
| `test/snapshot-qualification-proposal.test.ts` | 30 of 64 | 30 failed before the fix, 64 passed after | **Product** | Deterministic `SNAPSHOT_PROPOSAL_INPUT_METADATA`: `services/snapshot/qualification-worker.ts` is 3727 bytes but the accounting lineage pinned 3637. |
| `test/protected-state.test.ts` | 26 of 122 | 122 passed | Environmental | Run 1 failures are `ENOSPC: no space left on device` (`mkdtemp`, `write`). |
| `test/policy-setup.test.ts` | 2 of 9 | 9 passed | Environmental | Run 1 failures are D1 `internal error; reference = 64o6rabmeh4ss8a5rn4j26bu` and `unavailable` under disk pressure. |
| `test/policy-saved-briefs.test.ts` | 1 of 5 | 5 passed | Environmental | Run 1 failure is D1 `internal error; reference = p61hghefi66uo55hqqc70j7h`. |
| `test/staging-text-restore.test.ts` | 1 of 18 | 18 passed | Environmental | Run 1 failure is `ENOSPC: no space left on device, write`. |
| `test/protected-acquisition-session.test.ts` | 2 of 14 | 14 passed | Environmental | Run 1 failures are a 5000 ms test timeout and a load-dependent protected-session mismatch; both pass isolated. |
| `test/protected-state-d1.test.ts` | 4 of 125 | 125 passed | Environmental | Run 1 failures include `ENOSPC`, `database or disk is full`, and downstream `PROTECTED_D1_FAILURE` / `PROTECTED_STATE_FAILURE_PLAN` assertions. |

Space was reclaimed only from the regenerable V8 `node-compile-cache` in the system temp directory; no project or other agent's files were touched.

## Fix

`074771c` ("Type the snapshot workflow sleep duration template literal", merged in PR 95) is a types-only change to `services/snapshot/qualification-worker.ts`: the computed sleep duration is bound to `WorkflowSleepDuration`, and the value passed to `step.sleep` is unchanged. The November accounting lineage (`docs/evidence/2026-11-30/snapshot-reference-accounting-runtime-v3.json`) was not amended for it, so every proposal test failed on the stale pin.

The fix amends the `evidencePins` entry for `qualification-worker.ts` (3637 -> 3727 bytes, new sha256) and appends a `lineageAmendments` record with the previous/current pin and the reason, following the precedent in `19ab969`. `qualificationRuntimePolicyDefinition()` is byte-identical before and after: the proposal's runtime-policy check passes, and no R2 operation count, callback bound or retry count changed.

## Run 2 - with the fix

- **Start/end:** 2026-12-07T05:13:54Z -> 2026-12-07T05:17:06Z (wall 3m12s)
- **Exit code:** 0
- **Test files:** 238 passed | 2 skipped (240)
- **Tests:** 3380 passed | 34 skipped (3414)
- **Full chain:** green, including `check:runtime`, billing/corpus invariants, pipeline inventory, and both collections registries.

The 2 skipped files and 34 skipped tests are the repository's existing gated suites (`it.skipIf` on reference or environment availability), unchanged by this work.
