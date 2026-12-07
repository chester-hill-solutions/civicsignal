# CI workerd evidence (G-03)

- **Base commit:** `0da4d5a` (origin/main at the time of this branch)
- **Branch:** `em/ci-workerd-evidence`
- **Runtime:** Bun 1.3.5 (repo pin), macOS arm64, 8 CPUs / 16 GiB for the local measurement

## What CI ran before

`.github/workflows/basic-ci.yml` had one job (`check`, `timeout-minutes: 5`) that ran:

1. `bun install --frozen-lockfile`
2. `bun run typecheck`
3. `bun run check:pipeline-inventory`
4. `bun run test test/agent-landing.test.ts test/coverage.test.ts test/mcp-surface.test.ts`

None of the three smoke files contains the `CIVICSIGNAL_WORKERD_TESTS` gate, so CI never exercised a workerd-backed suite. `scripts/validate-workers-build.sh` does export `CIVICSIGNAL_WORKERD_TESTS=1` and runs the full `validate`, but it is the Cloudflare Workers Builds / local entrypoint, not GitHub Actions.

## Change

- `package.json`: new script
  `test:workerd` = `CIVICSIGNAL_WORKERD_TESTS=1 vitest run $(grep -rl --include='*.test.ts' CIVICSIGNAL_WORKERD_TESTS test | sort)`
- `.github/workflows/basic-ci.yml`: one new step, `Run workerd-backed suites` -> `bun run test:workerd`; job timeout `5` -> `20` minutes.

Discovery is dynamic, so a new workerd-gated test file is picked up by CI without another workflow edit. Today it expands to 37 files.

## Local measurement

- **Command:** `bun run test:workerd`
- **Start/end:** 2026-12-07T05:24:26Z -> 2026-12-07T05:27:54Z (wall 3m28s)
- **Exit code:** 0
- **Test files:** 35 passed | 2 skipped (37)
- **Tests:** 326 passed | 2 skipped (328)

The two skipped files (`test/funding-acquired-publish-workerd.test.ts`, `test/house-publish-acquired.test.ts`) are reference-gated (`it.skipIf(!reference || ...)`) and skip on a clean checkout. A direct run of the same 37 files took 3m29s, so the script wrapper adds no measurable overhead.

## Runtime justification

The recorded full validate on this machine (Bun 1.3.5, `CIVICSIGNAL_WORKERD_TESTS=1`) is 3m12s wall with 3380 tests passed. The workerd subset alone is 3m28s because `test/protected-state-d1.test.ts` (171 s) dominates and cannot overlap as well in a smaller run. A GitHub `ubuntu-latest` runner has 4 vCPU instead of 8, so the expected CI step is roughly 4-8 minutes; the 20-minute job ceiling leaves room for install, typecheck and the smoke tests while still failing fast on a hang.

## Bounded verdict

**Bounded.** No new hosted service, no secrets, no workflow redesign: one new step, one new script, and a timeout ceiling raised from 5 to 20 minutes.
