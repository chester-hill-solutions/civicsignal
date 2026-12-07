# MP-01 closure pass - local receipts at 46fcd90 (2026-12-07)

Clean worktree `wt-mp01b`, branch `em/mp01-closure`, off origin/main
`46fcd9036e3bcc071a59946e76e3c23c9a1854be` (tree `e1daa3ae6fd87bbf6f664e7b060a87dabe8a2377`).
Runtime: Bun 1.3.5 (repo pin, on PATH) and Node v26.3.1 for the `node` scripts; macOS arm64.
**No hosted call was made** and nothing was deployed; the starts flag was not touched.

## Full validate

- **Command:** `CIVICSIGNAL_WORKERD_TESTS=1 bun run validate`
- **Exit code:** 0 (wall 263 s)
- **Test files:** 242 passed | 2 skipped (244)
- **Tests:** 3433 passed | 34 skipped (3467) - vitest duration 182.13 s
- **Chain:** `check:runtime-version` (Bun 1.3.5) -> `check:vendor` (141 files at
  `592aa6cbe4d1f84d6fa57db14e022d1c9681a1f4`) -> `check:lint-ratchet` -> `typecheck` (worker, bun,
  tooling, snapshot, app) -> workerd-enabled tests -> `check:runtime` -> billing/corpus invariants ->
  pipeline inventory -> publications and service collections all green.
- **Session log** (outside the repo, not committed): SHA-256
  `376f555c96ac9c10bf74c9cc652c5fff175260072311777096213225295e67de`.

The 2 skipped files and 34 skipped tests are the repository's existing gated suites
(`it.skipIf` on reference or environment availability); the count matches
docs/evidence/2026-12-07/full-validate.md.

## Dry-run Worker builds

- **Command:** `bun run build` (every `wrangler deploy --dry-run` entry in package.json)
- **Exit code:** 0 (56 s), 29 bundles written under `dist/build/`.

## Staging bundle rebuild versus STAGING_SNAPSHOT_BUNDLE

Rebuilt `services/snapshot/qualification-worker.ts` with the exact esbuild options used by
`scripts/lib/snapshot-qualification-proposal.ts` (`bundle: true`, `format: 'esm'`,
`platform: 'browser'`, `target: 'es2022'`, external `cloudflare:*` and `node:*`,
`legalComments: 'none'`, `tsconfigRaw: {}`) in a fresh archived checkout of each commit with
`bun install --frozen-lockfile`:

| Commit | Bytes | SHA-256 | Matches pin `261869` / `7f008014...` |
| --- | --- | --- | --- |
| `c75467821ae9a701646c852a1ece26b7ac9549a2` (MP-02 auth-fix source) | 261869 | `7f0080145a3ee3ae050d62aa04335f6053393123d37b7e0c4e4f476a45dda18c` | **yes** |
| `0f4604a4d5562404572a53c00ec1fe50030bb682` (packet §1 source) | 262020 | `4d9fed5c2cce4af73ae71b2b4e7de779c51fd4f6e9011dde49ed3344dbebe7fe` | no |
| `46fcd9036e3bcc071a59946e76e3c23c9a1854be` (this pass) | 262020 | `4d9fed5c2cce4af73ae71b2b4e7de779c51fd4f6e9011dde49ed3344dbebe7fe` | no |

The esbuild input set is 29 files at every commit and is identical across them; the byte difference
is content drift after `c754678` in `src/ingest/reconcile.ts`, `src/ingest/snapshot-format.ts`,
`src/ingest/source.ts` and `src/ingest/statutes.ts`. The pin still exactly describes the deployed
MP-02 module's source; it does not describe the current head.

## Dependency and source binding at 46fcd90

| Input | Value |
| --- | --- |
| `bun.lock` | SHA-256 `15cf14def0314dccd18f6c8b1c1b69105d42793160316145192af110a2cf7703` (unchanged since 0f4604a; frozen install 1251 packages) |
| `package.json` | SHA-256 `11aeb7cfc64b393d6f4103fd23449f8e152fa2c0159012609b71ba008dbba5db` |
| `vendor/chs-manifest.json` | SHA-256 `b3060fa31434801237b2f5722d4ff8e377bf7673b63ca2da5aa7fc2a528a4189`, revision `592aa6cbe4d1f84d6fa57db14e022d1c9681a1f4`, 7 packages / 141 files |
| vendor tree | `git ls-tree HEAD vendor` -> `2cbf46b1b22a83208157aef82c4906a54b588d36` |
| `scripts/lib/staging-bundle-pin.ts` | SHA-256 `3e493b5b818b13043aae751996f5b62a357b816fe944fc8cbf9663a11c99c3e5` |
| `services/snapshot/qualification-reference-data.ts` | SHA-256 `de352e85fdce4143705c9b1851da74507e59a9c27712ca52ddfc1ce42da3cd15` |
