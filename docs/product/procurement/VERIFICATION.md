# Procurement verification ledger

**Status:** 2026-12-04. Local only. No deploy.

## Clean-checkout validation — V5.4/V5.5 input

The shared working tree is contaminated by another session (`src/routes/workspace-related.ts`
untracked, plus external changes). Full validation was therefore run on a clean detached worktree:

| Field | Value |
| --- | --- |
| Branch | `product/procurement-m1` |
| Commit | `a1fc60e012310757f0f66ded4acaad5691657bf5` |
| Tree | `dea1b46db2bc702f86ed38471c1d1886e25f6e23` |
| Worktree | `/private/…/T/opencode/procurement-clean` |
| Tree state | clean except the `node_modules` symlink and `validate.log` |
| Command | `bunx bun@1.3.5 run validate` |

Result: **lint ratchet and typecheck passed; the test stage failed on unrelated
`test/protected-state-d1.test.ts`** with `ProtectedStateError: PROTECTED_SCHEMA_MISMATCH`.
`128 failed | 3025 passed | 34 skipped` across 217 files. The failing files are the protected-state
suite; no procurement test failed.

Procurement-focused result on the same commit: **82 tests passed**, typecheck passed, slice
**38/38 checks**.

## V5.1 — snapshot rule

V5.1 must compare against the **retained 2026-11-29 CanadaBuys edition**, not the live site. Every
row records:

- snapshot label (`canadabuys-2026-11-29`);
- archive path and sha256;
- the 20-chain comparison;
- one receipt per difference, with a reason label.

Live-site drift must not be used to fail V5.1.

## V5.3 — thresholds

Use [`VALIDATION.md`](VALIDATION.md): ≥5 completed users per seat across ≥4 firms, review latency
≥80% within one business day, 4 of 5 weekday visits for three weeks, and the brief used in a real
meeting. Internal testers do not count as validated.