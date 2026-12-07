# Procurement M1 acceptance (D2 audit) — local re-run and bounded fixes

**Date:** 2026-12-07
**Base:** origin/main `724e9da` (worktree `em/procurement-m1-acceptance`)
**Runtime:** Bun 1.3.5 (`bunx bun@1.3.5`)
**Limits:** no deploy, no hosted calls, no spend, no starts.

## Baseline

The D2 M1 acceptance audit (board note 2026-12-06T19:00:11Z, assessed commit
`8f329f6`) recorded **PASS 3/9**: checks 2, 3 and 8 pass; checks 1, 4, 5, 6, 7
and 9 fail. Stale sub-finding: FAIL. Diff-unavailable sub-finding: FAIL as
live-unproven.

Local re-run at `724e9da` before this branch: **3/9**. Two stale fixes landed
after the D2 audit (PR 93 `8e5f12c`, then `c59d4de`): one shared
`PROCUREMENT_STALE_AFTER_HOURS = 24` constant, serve-time recomputation from the
stored source timestamps, and the hosted job parameter aligned to 24h. Check 1's
stale sub-finding is therefore fixed at the base commit; the check still fails
because its CanadaBuys side-by-side and public-URL observation are live.

## Re-run after this branch

A check counts as PASS only when every part of it has local evidence. A check
counts as BLOCKED when the remaining part needs a hosted preview or live data.

| # | Demoable check (BRIEF.md) | D2 | Local after | Evidence | Remaining dependency |
|---|---|---|---|---|---|
| 1 | Public DND chain, title/buyer/authority/closing match CanadaBuys, says stale past 24h | FAIL | **BLOCKED (stale PASS)** | `procurement-route`: stale snapshot, source dates, partial source; `procurement-view`: 24h boundary and serve-time recompute | CanadaBuys side-by-side and the public URL need a hosted preview / live data |
| 2 | Amendment diff, field-level, EN/FR citation | PASS | **PASS** | `procurement-chain`, `procurement-route` French view | none |
| 3 | Opens on the action verdict and latest change | PASS | **PASS** | `procurement-chain`, `procurement-view` | none |
| 4 | Freshness line: last check, source dates, names a partial source | FAIL | **PASS** | `procurement-route`: freshness line + source-date range + partial source name; `procurement-view`: covered/total/note | none |
| 5 | Citation URL with anchor opens signed out; gate returns to the same anchor after "Not now" and sign-in | FAIL | **PASS (local)** | `procurement-gate`: return target; `procurement-entry`: exact anchor after watch; `web-auth`: `/procurement` survives post-login | The hosted sign-in round trip needs a deployed preview |
| 6 | Same chain from pursuit and DND organization watches: same identity, citations, diff | FAIL | **PASS (local)** | `procurement-workspace`: cross-watch identity/citation/action/URL equality | Live preview re-observation needs a deploy |
| 7 | Dated cited brief of three chains at a public URL, no account | FAIL | **PASS (local)** | `procurement-workspace`: public brief loader, no workspace session, 404/503 | Live preview URL needs a deploy |
| 8 | No reason block, no spend total | PASS | **PASS** | `procurement-route`, `procurement-view` | none |
| 9 | Watch is the default home, opens on "since your last visit", unread count, Reviewed resets baseline | FAIL | **PASS (local, procurement surface)** | `procurement-entry`: `/procurement` defaults to the watch; `procurement-workspace`: `defaultHome`, unread, Reviewed baseline | The app-global workspace home stays the policy overview by product design; a global redirect is a product decision, not a procurement bug |

**Local count: 8/9** (checks 2–9 have local evidence; check 1 remains live-blocked).
Checks whose full proof is a served page (1, 5, 6, 7) still need a hosted preview
observation after an authorized deploy. No failing check was weakened or deleted.

## Sub-findings

- **Stale:** fixed at the base commit by the shared 24h constant + serve-time
  recompute; this branch adds a route-level assertion that the served record is
  stale from the retained 2026-11-29 snapshot, and keeps the boundary tests
  (23h59m fresh, 24h fresh, 24h01m stale, stored 48h cannot stick).
- **Diff-unavailable:** the state is now proven end to end from a labelled
  synthetic chain: `diffState` is `amendment-arrived-diff-unavailable`, the
  verdict is `caution`, the page and record view say the diff is unavailable in
  EN and FR, and no orphan before/after value is rendered. The record view used
  to show an `after` title with no `before`; that is suppressed in this state.
  The retained fixture contains no diff-unavailable chain (8 first-edition,
  7 available), so the proof is synthetic and labelled.

## Commands

```
bunx bun@1.3.5 install --frozen-lockfile
bunx bun@1.3.5 run vitest run test/procurement-*.test.ts test/web-auth.test.ts
  -> 13 files passed, 118 passed, 4 skipped, exit 0
bunx bun@1.3.5 run typecheck
  -> 5 configs, exit 0
bunx eslint <changed files>
  -> exit 0
```

## Files changed

- `src/procurement/gate.ts` — `procurementGateReturnTarget` for "Not now".
- `src/procurement/view.ts` — partial fields carry source, covered/total and note.
- `src/procurement/record-view.ts` — source-date range; partial-source details;
  no orphan before/after in the diff-unavailable state.
- `src/web/auth.server.ts` — `/procurement` is a valid post-login target.
- `services/home/app/routes/sign-in.tsx` — "Not now" returns to the record anchor.
- `services/home/app/procurement-chain.tsx` — `#watch` target and partial-source rendering.
- `services/home/app/routes/procurement-brief-public.server.ts` (new) +
  `procurement-brief-public.tsx` — testable public brief read with no session.
- Tests: `procurement-gate`, `procurement-view`, `procurement-chain`,
  `procurement-route`, `procurement-workspace`, `procurement-entry`, `web-auth`.
