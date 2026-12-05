# Procurement M1 — local slice evidence

**Date:** 2026-12-04. **Runtime:** Bun 1.3.5 (pinned; run through `bunx bun@1.3.5`).
**Data:** retained CanadaBuys 2026-11-29 replay + FIN-16 proactive-contracts archive. No publisher
request, no deploy, no remote migration.

## What this slice proves

1. A DND **chain read model** assembles 4,795 chains from tender, award and proactive-disclosure
   rows, with no fabricated records.
2. The **change layer** produces field-level diffs with before/after, date, edition references,
   provenance and acquisition receipts.
3. The **amendment arrived / diff unavailable** state is explicit and never invents a diff.
4. The **action verdict** is conservative: 94 `yes` among 4,795 chains at 2026-12-04; every
   cancelled, closed or awarded chain is `no`; six adversarial cases produce zero false `yes`.
5. The **public page contract** has `access.record = public`, `metering = none`,
   `watch = gated`, `alerts = gated`, a canonical URL, citation anchors and an in-app alert line.
6. The **three-role Who block** keeps contracting authority and end user separate; the DFO/DND
   conflict keeps both claims.
7. **Money** is per chain, per source, per currency; award notices are the spine; FIN-16 proactive
   rows stay in private validation and are omitted from the public page, coverage, embedded chain
   and citations; no spend total exists.
8. **Organization watch** returns the same chain identity and citation as the page, with event
   types `new`, `changed`, `planned`, `acan`, `awarded`.
9. A dated **cited brief** of 3–10 chains can be published at a public URL; 2 and 11 chains are
   rejected; citations are copied, not re-keyed.
10. The **store schema** round-trips the chain and page through D1-shaped SQLite tables, including
    `diff_state`, `action_verdict_json` and `provenance`.
11. The **watch view contract** is the default home, carries a since-last-visit ledger, an unread
    count and a `Reviewed` baseline; pursuit watch sorts by action today, organization watch to
    this week; alerts are in-app only.
12. **Observation and correction states** are explicit: a not-observed record is not called
    removed and does not change the verdict; our correction is `our-record`, stays out of the
    latest buyer change and does not change the action.
13. **V5.6 licence enforcement** blocks FIN-16 from public emission, a source without attribution
    and a row without a retrieval date; private validation keeps a separate `public: false` path.
14. The **three-role Who block** keeps buyer, contracting authority and end user separate, shows
    “not stated” when absent and labels a contracting-authority conflict.
15. **Award history** shows awards and per-chain values, connects contract history only on an
    exact contract-number match, and omits FIN-16 from the public contract. **Coverage** states
    stale, source dates, partial fields and “not observed is not removed”.

## Commands and results

### 1. Extract the labelled fixture and population input

```
python3 -B scripts/build-procurement-dnd-fixture.py
```

Result:

```json
{
  "fixture": {
    "path": "test/fixtures/procurement/dnd-chain-input.json",
    "chains": 15,
    "tenderRows": 22,
    "awardRows": 22,
    "proactiveRows": 6
  },
  "population": {
    "dndTenderRows": 4877,
    "dndAwardRows": 1235,
    "dndProactiveRows": 925,
    "distinctSolicitations": 4769,
    "tenderRowsWithEndUser": 399,
    "tenderRowsWithAcanReason": 15
  }
}
```

The script reads only local archives and writes
`docs/evidence/2026-12-04/procurement-dnd-extract.json` with source hashes and counts. It does not
fetch from a publisher.

### 2. Build the slice and run every contract check

```
bunx bun@1.3.5 scripts/build-procurement-dnd-slice.ts
```

Result (abridged; full receipt at
`docs/evidence/2026-12-04/procurement-dnd-chain-slice.json`):

```json
{
  "population": {
    "chains": 4795,
    "tenderRows": 4877,
    "awardRows": 1235,
    "proactiveRows": 925,
    "stages": {
      "closing-soon": 53, "open": 42, "awarded": 667,
      "cancelled": 240, "closed": 3792, "planned": 1
    },
    "verdicts": { "yes": 94, "no": 4701 },
    "diffStates": {
      "first-edition": 4709,
      "available": 85,
      "amendment-arrived-diff-unavailable": 1
    },
    "changesByKind": {
      "published": 4774, "award": 669, "closing-date": 83,
      "requirement": 81, "status": 66, "notice-type": 12,
      "cancellation": 4, "re-tender": 1
    },
    "organizationWatchEvents": {
      "new": 1176, "awarded": 613, "acan": 56, "changed": 34, "planned": 1
    }
  },
  "checks": {
    "demoHasFieldDiff": true,
    "demoOpensOnChange": true,
    "demoHasActionVerdict": true,
    "cancellationIsAFieldDiff": true,
    "publicReadOnly": true,
    "watchAndBriefGated": true,
    "canonicalPath": true,
    "alertCarriesActionAndDate": true,
    "watchViewDefaultHome": true,
    "reviewedResetsBaseline": true,
    "organizationWatchThisWeek": true,
    "noReasonBlock": true,
    "publicPageOmitsFin16": true,
    "privateValidationKeepsFin16": true,
    "noSpendTotal": true,
    "rolesAreSeparateOnPspcChain": true,
    "roleConflictKeepsBothClaims": true,
    "nineAwardContractsDedupe": true,
    "currenciesStaySeparate": true,
    "amendmentOrderAnomaly": true,
    "openSyntheticIsYes": true,
    "acanSyntheticIsChallenge": true,
    "diffUnavailableIsCaution": true,
    "roleConflictIsYesWithCaveat": true,
    "sixAdversarialZeroFalseYes": true,
    "terminalStagesAreNeverYes": true,
    "organizationWatchSameChain": true,
    "organizationWatchHasAcan": true,
    "briefIsPublicAndCited": true,
    "staleIsStated": true,
    "everyChangeHasCitationAndProvenance": true,
    "publicLicenceBlocksFin16": true,
    "whoBlockThreeRoles": true,
    "awardHistoryOmitsFin16": true,
    "coverageViewStale": true,
    "publicBoundaryBlocksFin16": true,
    "publicRecordFree": true,
    "watchGated": true
  }
}
```

### 3. Focused tests

```
bunx bun@1.3.5 x vitest run test/licensing.test.ts test/procurement-chain.test.ts test/procurement-store.test.ts test/procurement-migration.test.ts test/procurement-view.test.ts test/procurement-connection.test.ts test/procurement-access.test.ts test/procurement-route.test.ts
```

Result:

```
✓ test/licensing.test.ts (12 tests)
✓ test/procurement-chain.test.ts (30 tests)
✓ test/procurement-store.test.ts (5 tests)
✓ test/procurement-migration.test.ts (2 tests)
✓ test/procurement-view.test.ts (8 tests)
✓ test/procurement-connection.test.ts (3 tests)
✓ test/procurement-access.test.ts (3 tests)
✓ test/procurement-route.test.ts (9 tests)
✓ test/procurement-workspace.test.ts (5 tests)
✓ test/procurement-gate.test.ts (3 tests)
✓ test/procurement-entry.test.ts (2 tests)
✓ test/procurement-restore-boundary.test.ts (7 tests)
Test Files  12 passed (12)
Tests       89 passed (89)
```

### 4. Typecheck

```
bunx tsc -p tsconfig.json --noEmit
bunx tsc -p tsconfig.bun.json --noEmit
```

Result: both exit 0. The new `services/home/app/procurement-chain.tsx` compiles in isolation.
Full `typecheck:app` is currently red on the unrelated `services/home/app/routes/policy-file.tsx`,
which this work did not touch.

## What is real and what is synthetic

**Real:** every fixture chain and population count comes from the retained 2026-11-29 archive and
the local FIN-16 proactive-contracts archive. The fixture label says so. The demo chain
`pchain:w0107-275641` is a real DND notice whose closing date moved 32 days and whose status is
`Cancelled`. `pchain:s5767070` is a real out-of-order amendment pair. `pchain:ws5656592668` is a
real PSPC-for-DND chain. `pchain:30007432` is a real DFO-tender/DND-award conflict.
`pchain:w8486-270966-a` has nine real award rows. `pchain:w8485-269119-a` has real USD and CAD
awards. `pchain:s5463484` has real proactive disclosure rows.

**Synthetic, labelled:** the open-tender `yes`, open-ACAN challenge, diff-unavailable,
contracting-authority-conflict and six adversarial cases are constructed in the test/slice with a
`fixture` receipt. They exist to prove the verdict logic; they are not claimed as DND records.

## Files added by the slice

| File | Purpose |
| --- | --- |
| `src/procurement/chain.ts` | Chain schema, builder, action verdict, page/alert/organization watch/watch view/brief contracts |
| `src/procurement/store.ts` | D1-shaped read-model schema, write/read/list |
| `scripts/build-procurement-dnd-fixture.py` | Local-only fixture and population extraction |
| `scripts/build-procurement-dnd-slice.ts` | Runs the read model over the population and writes the slice receipt |
| `test/procurement-chain.test.ts` | 30 contract tests, including six adversarial verdicts, newest-first timeline, observation/correction and the watch view |
| `test/procurement-migration.test.ts` | Applies `0011_procurement.sql` to local SQLite and round-trips a chain |
| `migrations/0011_procurement.sql` | Draft procurement read-model migration; not applied remote |
| `src/procurement/licensing.ts` | V5.6 public-emission gate and FIN-16 private-validation path |
| `src/procurement/view.ts` | Who, award-history and coverage view models |
| `services/home/app/procurement-chain.tsx` | Presentational Who, award-history and coverage components |
| `test/licensing.test.ts` | 12 tests, including the public-response gate for FIN-16, attribution and retrieval date |
| `test/procurement-view.test.ts` | 8 tests for Who, awards, exact contract match and coverage |
| `src/procurement/connection.ts` | Local store status and migration namespace boundary guard |
| `src/procurement/public.ts` | Public read boundary; gates every citation and omits FIN-16 |
| `src/procurement/access.ts` | W3.5 entitlement matrix |
| `src/procurement/record-view.ts` | Localized record view: French content, citations and closing line |
| `src/procurement/gate.ts` | Gate intent and return-to helpers |
| `services/home/app/routes/procurement-record.tsx` | Public `/{lang}/record/{chainId}` route |
| `services/home/app/routes/procurement-record.server.ts` | Public loader and JSON response |
| `src/mcp/procurement.ts` | MCP `procurement_chain` tool |
| `test/procurement-connection.test.ts` | 3 tests for binding, local store and namespace guard |
| `test/procurement-access.test.ts` | 3 entitlement tests |
| `test/procurement-route.test.ts` | 9 route, French content, citations, closing line, JSON, MCP parity and FIN-16 boundary tests |
| `test/procurement-workspace.test.ts` | 5 watch/review/alert/organization/brief state tests |
| `test/procurement-gate.test.ts` | 3 signed-out gate/returnTo tests |
| `test/procurement-entry.test.ts` | 2 gate-entry watch-persistence/returnTo tests |
| `test/procurement-restore-boundary.test.ts` | 7 shared-D1 restore/truncate allowlist tests |
| `src/procurement/workspace.ts` | Watch, review and brief state store |
| `src/procurement/gate.ts` | Gate intent and return-to helpers |
| `migrations/0012_procurement_workspace.sql` | Watch/review/brief tables, local only |
| `test/procurement-store.test.ts` | 5 SQLite round-trip/list tests |
| `test/fixtures/procurement/dnd-chain-input.json` | 15 real chains, 22 tender rows, 22 award rows, 6 proactive rows |
| `docs/evidence/2026-12-04/procurement-dnd-extract.json` | Source counts, hashes and limits |
| `docs/evidence/2026-12-04/procurement-dnd-chain-slice.json` | Population counts, checks and example records |

## What this slice does not prove

- Full `typecheck:app` (red on the unrelated `services/home/app/routes/policy-file.tsx`).
- The watch dialog/auth gate visual treatment; the watch view structure exists, the UI spec is pending.
- In-app alert delivery; no email path exists in the slice.
- The 20-chain CanadaBuys side-by-side.
- The PM/UX six real adversarial chains.
- Both-seat task completion or the week-two habit gate.
- W3.1–W3.4 visual polish and real-user validation; structure and state exist.
- Remote migration, deploy or key issuance.
- Branch-level organization watch.
- Recompete windows.

Those are tickets in [`PLAN.md`](PLAN.md), not claims in this file.