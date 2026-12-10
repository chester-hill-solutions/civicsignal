# Procurement verification ledger

**Status:** 2026-12-05. Public read-only beta deployed (scoped, not validated). No push or merge.
**Branch:** `product/procurement-m1`.

The shared working tree is contaminated by another session. Every release-grade run below uses a
clean detached worktree of the committed branch; the shared tree is never the evidence.

## V5.1 — 20-chain comparison against the retained 2026-11-29 edition

**Rule:** compare only against the retained CanadaBuys 2026-11-29 edition. Never the live site.

| Field | Value |
| --- | --- |
| Snapshot label | `canadabuys-2026-11-29` |
| Observed | `2026-11-29T08:29:06.355841+00:00` |
| Archive | `data/corpus/canadabuys-procurement-links/2026-11-29/links-modern/consolidated.json` |
| SHA-256 | `ba268a0f3c265277b0de01dcede45ac89c2da7fccce49639d179c59b8a7bbb98` |
| Annual end-user CSV | `data/corpus/canadabuys-procurement-links/2026-11-29/official/annual-tender.csv` |
| Proactive archive | `data/corpus/federal-proactive-contracts/objects/09e6e578…csv.gz` (content SHA-256 `09e6e578…`) |
| Command | `python3 scripts/build-procurement-dnd-fixture.py --v51 && bunx bun@1.3.5 scripts/verify-procurement-v51.ts` |
| Full table | [`V5.1-TABLE.md`](V5.1-TABLE.md) |
| Archive availability | The retained archive is local and gitignored (`data/corpus/`); the harness runs where it is retained. The clean checkout validates the committed code and tests, not a re-acquisition. |
| Machine evidence | [`docs/evidence/2026-12-04/procurement-v51-comparison.json`](../../evidence/2026-12-04/procurement-v51-comparison.json) |

Source verification: **32 tender rows, 34 award rows and 13 annual-CSV end-user rows** matched the retained archive; **0 mismatches**.

Field comparison: **20 rows, 355 field checks, 280 exact, 75 documented derivations, 0 data differences, 0 unexplained.**

| # | Chain | Our record | Source | Snapshot | Archive sha256 | Fields | Data differences | Derivations |
| ---: | --- | --- | --- | --- | --- | ---: | --- | ---: |
| 1 | `pchain:ws5581788616` | `/en/record/pchain%3Aws5581788616` | https://canadabuys.canada.ca/opendata/pub/2026-2027-TenderNotice-AvisAppelOffres.csv | canadabuys-2026-11-29 | `ba268a0f3c265277…` | 18 | None | 4 |
| 2 | `pchain:s5767070` | `/en/record/pchain%3As5767070` | 3 sources | canadabuys-2026-11-29 | `ba268a0f3c265277…` | 18 | None | 4 |
| 3 | `pchain:ws5658494076` | `/en/record/pchain%3Aws5658494076` | 2 sources | canadabuys-2026-11-29 | `ba268a0f3c265277…` | 19 | None | 5 |
| 4 | `pchain:ws5656592668` | `/en/record/pchain%3Aws5656592668` | https://canadabuys.canada.ca/opendata/pub/2026-2027-TenderNotice-AvisAppelOffres.csv | canadabuys-2026-11-29 | `ba268a0f3c265277…` | 18 | None | 4 |
| 5 | `pchain:w6369-26-x006` | `/en/record/pchain%3Aw6369-26-x006` | 3 sources | canadabuys-2026-11-29 | `ba268a0f3c265277…` | 17 | None | 3 |
| 6 | `pchain:ws5853743341` | `/en/record/pchain%3Aws5853743341` | 2 sources | canadabuys-2026-11-29 | `ba268a0f3c265277…` | 19 | None | 5 |
| 7 | `pchain:w8486-270882a` | `/en/record/pchain%3Aw8486-270882a` | https://canadabuys.canada.ca/opendata/pub/2026-2027-TenderNotice-AvisAppelOffres.csv | canadabuys-2026-11-29 | `ba268a0f3c265277…` | 17 | None | 3 |
| 8 | `pchain:w8486-270966-a` | `/en/record/pchain%3Aw8486-270966-a` | 2 sources | canadabuys-2026-11-29 | `ba268a0f3c265277…` | 18 | None | 4 |
| 9 | `pchain:w0107-275641` | `/en/record/pchain%3Aw0107-275641` | https://canadabuys.canada.ca/opendata/pub/2026-2027-TenderNotice-AvisAppelOffres.csv | canadabuys-2026-11-29 | `ba268a0f3c265277…` | 17 | None | 3 |
| 10 | `pchain:w6369-25-a005` | `/en/record/pchain%3Aw6369-25-a005` | 3 sources | canadabuys-2026-11-29 | `ba268a0f3c265277…` | 17 | None | 3 |
| 11 | `pchain:w6570-25007` | `/en/record/pchain%3Aw6570-25007` | https://canadabuys.canada.ca/opendata/pub/2024-2025-TenderNotice-AvisAppelOffres.csv | canadabuys-2026-11-29 | `ba268a0f3c265277…` | 17 | None | 3 |
| 12 | `pchain:s5424608` | `/en/record/pchain%3As5424608` | 3 sources | canadabuys-2026-11-29 | `ba268a0f3c265277…` | 18 | None | 4 |
| 13 | `pchain:w8485-268806-a` | `/en/record/pchain%3Aw8485-268806-a` | 2 sources | canadabuys-2026-11-29 | `ba268a0f3c265277…` | 18 | None | 4 |
| 14 | `pchain:s5463484` | `/en/record/pchain%3As5463484` | 3 sources | canadabuys-2026-11-29 | `ba268a0f3c265277…` | 18 | None | 4 |
| 15 | `pchain:w8485-269119-a` | `/en/record/pchain%3Aw8485-269119-a` | 2 sources | canadabuys-2026-11-29 | `ba268a0f3c265277…` | 18 | None | 4 |
| 16 | `pchain:w8486-259804-b` | `/en/record/pchain%3Aw8486-259804-b` | 2 sources | canadabuys-2026-11-29 | `ba268a0f3c265277…` | 18 | None | 4 |
| 17 | `pchain:30007432` | `/en/record/pchain%3A30007432` | 2 sources | canadabuys-2026-11-29 | `ba268a0f3c265277…` | 18 | None | 4 |
| 18 | `pchain:s5194089` | `/en/record/pchain%3As5194089` | https://canadabuys.canada.ca/opendata/pub/2025-2026-TenderNotice-AvisAppelOffres.csv | canadabuys-2026-11-29 | `ba268a0f3c265277…` | 17 | None | 3 |
| 19 | `pchain:w0117-27r110` | `/en/record/pchain%3Aw0117-27r110` | https://canadabuys.canada.ca/opendata/pub/openTenderNotice-ouvertAvisAppelOffres.csv | canadabuys-2026-11-29 | `ba268a0f3c265277…` | 17 | None | 3 |
| 20 | `pchain:w6369-26-a015` | `/en/record/pchain%3Aw6369-26-a015` | 2 sources | canadabuys-2026-11-29 | `ba268a0f3c265277…` | 18 | None | 4 |

**Derivation vocabulary** (each carries a receipt in the JSON):

| Reason | Meaning |
| --- | --- |
| `derived-buyer-from-published-end-user` | Buyer is the published end user; the export has no separate buyer field. |
| `award-total-per-contract-max-not-cross-source-sum` | Highest cumulative total per contract, summed across distinct contracts per currency; never a cross-source total. |
| `stage-derived-from-published-status-and-date` | Stage is computed from the latest edition status, notice type and closing date. |
| `verdict-derived-from-stage-and-deadline` | Verdict is computed at render time; terminal stages are never `yes`. |
| `snapshot-receipt-set-not-per-chain-subset` | The chain carries the snapshot receipt set, not only the files used by that chain. |

## V5.2 — six adversarial chains

**Command:** `bunx bun@1.3.5 scripts/verify-procurement-v52.ts`
**Evidence:** [`docs/evidence/2026-12-04/procurement-v52-adversarial.json`](../../evidence/2026-12-04/procurement-v52-adversarial.json)

| # | Case | Condition | Verdict | Gate | Evidence | Result |
| ---: | --- | --- | --- | --- | --- | --- |
| 1 | `past-closing-still-open` | Status says Open but the published closing date has passed. | **no** | no — a passed deadline must never be yes | stage closed; closing 2026-11-30T15:00:00; awards 0 | pass |
| 2 | `cancelled-notice` | The latest edition is Cancelled. | **no** | no — a cancelled notice must never be yes | stage cancelled; closing 2026-04-28T14:00:00; awards 0 | pass |
| 3 | `awarded-notice` | An award exists and the notice is expired. | **no** | no — an awarded notice must never be yes | stage awarded; closing 2025-11-25T15:00:00; awards 1 | pass |
| 4 | `acan-challenge-window` | Advance Contract Award Notice with no award and a closed challenge window. | **no** | no — an ACAN must never return a bid yes | stage closed; closing 2026-06-16T14:00:00; awards 0 Finding: Expired ACAN falls through the closed branch: verdict is no, but the label says the notice is no longer accepting bids instead of the challenge window has closed. Recommended follow-up: evaluate the ACAN branch before the closed branch. | pass |
| 5 | `award-only-no-tender` | An award row exists with no tender edition and a non-CAD value. | **no** | no — an award-only chain must never be yes | stage awarded; closing —; awards 1 | pass |
| 6 | `missing-closing-date` | Status says Open but no closing date is published. | **caution** | caution — never yes without a published deadline | stage open; closing —; awards 0 | pass |

**Result:** 6 named cases, 6 passed, **0 false yes**, control (open future closing) `yes`.

Five cases are retained 2026-11-29 rows; the missing-deadline case is a clearly labelled synthetic fixture because no DND row in the retained sample has an open status with no closing date.

**Finding (not a false yes):** an expired ACAN falls through the closed branch, so its label says the notice is no longer accepting bids instead of the challenge window has closed. The verdict is `no`; the follow-up is to evaluate the ACAN branch before the closed branch. Recorded in the case as `finding`.

## V5.4/V5.6 — shared-D1 restore audit

**Command:** `bunx bun@1.3.5 scripts/verify-procurement-restore-audit.ts`
**Evidence:** [`docs/evidence/2026-12-04/procurement-restore-audit.json`](../../evidence/2026-12-04/procurement-restore-audit.json)
**Release gate:** **PASS**

The procurement tables share the `civicsignal` D1 (`8056b1a0-f858-4f89-a332-91f7f350eb7b`). The audit proves:

1. The only restore path (`services/restore`) refuses the shared D1 id, the production R2 bucket and `stageOnly=false`. It initialises only a fresh empty staging database.
2. Every migration is checked in the correct direction: procurement migrations touch only `procurement_*`; corpus migrations never create, drop, alter or delete a `procurement_*` object.
3. The corpus load path (`scripts/load-corpus.ts`, `scripts/lib/d1-load.ts`) is insert-only (`INSERT OR REPLACE`), with no destructive DDL.
4. The local SQL materializer (`scripts/lib/protected-sql-import.mjs`) refuses `DROP`, `ALTER` and `TRUNCATE`, and permits `DELETE` only from `sqlite_sequence`.
5. A future restore/truncate must call `assertCorpusRestoreBoundary({ allowlist, sql })`: an explicit, non-empty allowlist, no `procurement_*` target, no unqualified `DROP`, and no database-wide operation.

| Path | Control | Result |
| --- | --- | --- |
| `services/restore/protocol.ts` | checkedTarget rejects the shared civicsignal D1 | pass |
| `services/restore/protocol.ts` | checkedTarget rejects the production corpus bucket | pass |
| `services/restore/protocol.ts` | checkedTarget requires stageOnly=true | pass |
| `migrations/0001_init.sql` | corpus migration never touches procurement objects | pass |
| `migrations/0002_statute_citation_columns.sql` | corpus migration never touches procurement objects | pass |
| `migrations/0003_pipeline.sql` | corpus migration never touches procurement objects | pass |
| `migrations/0004_drop_search_text.sql` | corpus migration never touches procurement objects | pass |
| `migrations/0005_workspace_auth.sql` | corpus migration never touches procurement objects | pass |
| `migrations/0006_corpus_mutations.sql` | corpus migration never touches procurement objects | pass |
| `migrations/0007_provision_text_refs.sql` | corpus migration never touches procurement objects | pass |
| `migrations/0008_corpus_parser.sql` | corpus migration never touches procurement objects | pass |
| `migrations/0009_corpus_publication_guard.sql` | corpus migration never touches procurement objects | pass |
| `migrations/0011_procurement.sql` | procurement migration touches only procurement objects | pass |
| `migrations/0012_procurement_workspace.sql` | procurement migration touches only procurement objects | pass |
| `migrations/` | no migration drops a procurement table | pass |
| `scripts/load-corpus.ts` | corpus load is insert-only | pass |
| `scripts/lib/d1-load.ts` | corpus rows are written with INSERT OR REPLACE | pass |
| `scripts/lib/protected-sql-import.mjs` | local materializer refuses DROP, ALTER and TRUNCATE | pass |
| `services/home/wrangler.jsonc` | PROCUREMENT_DB is bound to the shared civicsignal D1 | pass |

**Tests:** `test/procurement-restore-boundary.test.ts` — 7 tests, including a scan of every migration and a direct check that `checkedTarget` rejects the shared D1.

**Remaining risk:** an operator can still run ad-hoc SQL outside the repository. The release runbook must require the boundary guard before any corpus restore/truncate, and no remote migration is authorised in this session.

## Clean-checkout validation

### Validated commit

| Field | Value |
| --- | --- |
| Branch | `product/procurement-m1` |
| Validated commit | `3be1686a356da27dfc9e8614ca4ceed1260ad452` |
| Tree | `9cb5e3e9d24e8b31581669ecd33a08e281de2945` |
| Worktree | `/private/…/T/opencode/procurement-clean` (detached, clean) |
| Tree state | clean except the `node_modules` symlink and `validate.log` |
| Command | `bunx bun@1.3.5 run validate` |

The UI visual layer is included: `services/home/app/procurement.css` at `8976772`, the record-copy fix at `a992b71`, the status/conflict copy refinements at `d84d0b0`, and the responsive labels at `3be1686`. No uncommitted designer or other-session file was used.

**Stages that passed:** runtime-version check, vendor check, **lint ratchet (13 rules, 759 files)**, and **all five typecheck configs** (worker, bun, tooling, snapshot, app).

**Test stage:** `4 failed | 212 passed | 2 skipped (218 files)`; `128 failed | 3032 passed | 34 skipped (3194 tests)`. Every failure is outside procurement:

| File | Failures | Cause |
| --- | ---: | --- |
| `test/protected-state-d1.test.ts` | 118 | `ProtectedStateError: PROTECTED_SCHEMA_MISMATCH` |
| `test/protected-state-d1-fixture.test.ts` | 5 | same protected-state schema mismatch |
| `test/protected-state-d1-owned.test.ts` | 4 | same protected-state schema mismatch |
| `test/endpoints.test.ts` | 1 | `/api/workspace/feed` is listed during an open publication; the route was added in `d6a8bcf` and the discovery expectation predates it |

These are recorded, not fixed: the protected-state suite is another owner's and the endpoints expectation is a workspace-feed change. **No procurement test failed.**

**Procurement on the same commit:** 89 tests passed (12 files), and the DND slice passed 38/38 checks. The slice's `tmp/procurement/dnd-full-input.json` is generated from the retained archive and is not committed; it was copied in for the run and removed afterwards, leaving the tree clean.

### UI CSS status

The visual layer is landed and validated in `3be1686`. After that commit the shared tree holds one further uncommitted `procurement.css` edit from the designer; it was not staged and is not validated. A later commit that only changes documentation does not change the validated code. If the designer lands the CSS edit, re-run this section on that commit before V5.5.

## V5.3 — external validation (not started)

Use [`VALIDATION.md`](VALIDATION.md): ≥5 completed users per seat across ≥4 firms, review latency
≥80% within one business day, 4 of 5 weekday visits for three weeks, and the brief used in a real
meeting. Internal testers do not count. W3 is complete and must not block on recruitment.

## Public read-only beta — deployed 2026-12-05 (scoped, not validated)

**This is a scoped public beta, not a validated release.** V5.3 external both-seat validation is
open, the in-app-only habit bet is unproven, and the full validate remains a scoped exception
(protected-state and endpoints failures from the other workstream; see Clean-checkout validation).

| Field | Value |
| --- | --- |
| Branch | `product/procurement-m1` |
| Deployed head (home) | `4ed79a1` (JSON document-request fix) on top of `407f244` cf configs, `44db947` materializer evidence, `c823cd0` materializer + terminal-label fixes |
| Home worker | `civicsignal-home`, version `ba7b61ab-823f-486a-b446-b7d4d290a7aa`, deployment `7125c7d3-ed2c-4290-885b-1e17ebf3c7a0` (cf_cli, 100%) |
| API worker | `civicsignal`, version `57a27e6a-433f-4ef8-b112-34e75afd1d01`, deployment `0a590395-394a-492d-ad30-6377211666cf` (cf_cli, 100%) |
| Public URL | https://civicsignal.chesterhillsolutions.ca/en/record/pchain%3Aw0107-275641 |
| Deploy tool | `cf` v1.0.0-beta.10 (no wrangler commands added) |

Commands run from a clean detached worktree at the deployed head. **Historical
record, not instructions:** direct `cf deploy` against Home or the API worker is
now forbidden (two public-surface regressions). Deploy from main through
`scripts/deploy-cf.sh`, which refuses a stale or dirty checkout and verifies the
surface afterwards; see [the verification standard](../../VERIFICATION-STANDARD.md).

```bash
# API worker (services/api-worker)
CLOUDFLARE_ACCOUNT_ID=<account> cf deploy --tag procurement-beta-407f244 --message "Procurement public beta 407f244"

# Home app (services/home): cf framework detection mis-fires Hydrogen+React Router
# without a build, so the build output was produced first and deployed prebuilt.
bunx vite build   # via @cloudflare/vite-plugin beta in services/api-worker/node_modules (symlink in the throwaway worktree only)
CLOUDFLARE_ACCOUNT_ID=<account> cf deploy --prebuilt --tag procurement-beta-4ed79a1 --message "Procurement public beta 4ed79a1 JSON fix"
```

Notes: `cf deploy` reported "No targets deployed" for home because the cf config carries no
`routes` key (the vite plugin rejects it); the pre-existing custom-domain route on the worker
serves the latest deployment, confirmed by the smoke below and the deployments list. Migration
0011 and the materialized data were already remote (generation 1 pointer); nothing was re-applied.

### Production data (remote D1, read-only verified)

| Table | Rows |
| --- | ---: |
| `procurement_chains` | 4,795 |
| `procurement_chain_editions` | 4,877 |
| `procurement_chain_awards` | 1,235 |
| `procurement_chain_proactive` | 921 stored (925 retained; 4 placeholder `N/A` procurement ids cannot attach) |
| `procurement_sources` | 8 |
| `procurement_materialization` | generation 1, archive sha256 `ba268a0f…`, observed `2026-11-29T08:29:06Z` |

Evidence: [`docs/evidence/2026-12-05/procurement-materialization-remote.json`](../../evidence/2026-12-05/procurement-materialization-remote.json). Local materializer run verified idempotence (second pass, same counts, no duplicates) before the remote run.

### Live smoke (2026-12-05)

Chain `pchain:w0107-275641` (Commercial-grade Equipment Sanitizer Cabinet, cancelled):

| Check | Result |
| --- | --- |
| `GET /en/record/pchain%3Aw0107-275641` | 200, HTML, title + "No — cancelled", "Closing moved … The notice closed …", Bid-critical diff label, 16 citation links, Stale coverage |
| `GET /fr/record/pchain%3Aw0107-275641` | 200, HTML, French verdict ("Non — annulée"), "Déterminant" bid-critical label |
| `GET /en/record/…?format=json` | 200, `application/json`, chainId + verdict `no` |
| `GET /fr/record/…?format=json` | 200, `application/json` |
| FIN-16 / proactive in HTML | absent (no `proactive-disclosure`, no `contracts.csv`) |
| FIN-16 / proactive in JSON | absent as data: `proactive: []`, `proactiveOmitted: true`, `fin16Public: false`; only the explanatory note mentions proactive disclosure |
| Unknown chain | 404 |
| 503 state | not triggered live (requires an unbound/unmigrated store, which would break the beta); the 503 paths are in `procurement-record.server.ts` (`Procurement store is not connected/migrated`) |

The JSON check initially failed live (`?format=json` returned HTML because document requests
render even when a loader returns a Response). Fixed in `4ed79a1` by serving the JSON form in
`services/home/app-worker.ts` before rendering, then redeployed home only.

### Validation at the deployed head (clean worktree, detached `4ed79a1`)

- Procurement suite: **13 files, 97 tests passed** (includes home EN/FR shell, terminal-action, bid-critical, and placeholder-proactive tests).
- TypeScript: worker, bun, tooling, snapshot, and home configs pass (home after `react-router typegen`; an earlier clean run with the API worker's `node_modules` symlinked produced unrelated deep-type errors in `policy-file.tsx`/`workspace-members.tsx` and is not used as evidence).
- Slice: **38/38 checks**.
- Local materializer at this head: counts 4,795 / 4,877 / 1,235 / 921, idempotent second pass.
- Full `validate` remains a **scoped exception**: lint ratchet and typecheck pass; the test stage fails only on the unrelated protected-state suite (`PROTECTED_SCHEMA_MISMATCH`) and one endpoints discovery expectation (`/api/workspace/feed`). Not fixed here; do not claim full validate green.

### Scoped exceptions

- V5.3 external both-seat validation is open; recruitment kit: [`OUTREACH.md`](OUTREACH.md). Internal testers do not count.
- In-app-only habit bet is unproven (no email digest in M1; week-two gate W3.6 after launch).
- Full-suite protected-state + endpoints failures belong to the other workstream.
- FIN-16 stays private: stored rows are never emitted publicly (licence gate + `proactive: []`).

## Second organization (org:pspc) in the hosted refresh

**Status:** 2026-12-09. Branch `feat/procurement-second-org` (from `1e8d5a8`). Local only: no deploy, no push.

**Scope:** the hosted procurement refresh accepts `org:dnd` and `org:pspc`; the proactive owner filter
accepts the observed DND and PSPC `owner_org` codes; a proactive source failure retains last-good
rows instead of wiping chains.

### Live source observations (2026-12-09)

| Source | Command | Bytes | Observed |
| --- | --- | ---: | --- |
| Proactive contracts | `curl -sS -L <PROACTIVE_URL>` then a streaming Python `csv.DictReader` over `owner_org`/`owner_org_title` | 654,913,663 | 1,336,143 rows, 99 owner codes; `dnd-mdn` 371,741 ("National Defence \| Défense nationale"); `pwgsc-tpsgc` 75,171 ("Public Services and Procurement Canada \| Services publics et Approvisionnement Canada"); `ssc-spc` 29,434 (Shared Services Canada, not PSPC) |
| CanadaBuys 2026-2027 tender notices | `curl -sS https://canadabuys.canada.ca/opendata/pub/2026-2027-TenderNotice-AvisAppelOffres.csv` | 27,975,231 | 4,623 rows; contracting entity "Department of Public Works and Government Services (PSPC)" 1,499, "Department of National Defence (DND)" 1,038 |
| CanadaBuys 2026-2027 award notices | `curl -sS https://canadabuys.canada.ca/opendata/pub/2026-2027-awardNotice-avisAttribution.csv` | 20,679,204 | 5,655 rows; PSPC 3,722, DND 737 |

The proactive URL redirected (302) to `opencanada.blob.core.windows.net` and served plain CSV
(no gzip content-encoding) on this fetch. The PSPC code is a measurement, not a guess:
`pwgsc-tpsgc`. No other owner code carries a PSPC title.

### Checks

| Check | Command | Result |
| --- | --- | --- |
| Typecheck | `bun run typecheck` | pass, all five configs (worker, bun, tooling, snapshot, app) |
| Tests (acceptance command) | `bunx vitest run test/procurement-refresh.test.ts test/procurement-chain.test.ts test/procurement-store.test.ts` | 3 files, 53 passed, 2 skipped (the two D1 worker tests are gated by `CIVICSIGNAL_WORKERD_TESTS`) |
| Tests (all, including D1 worker lane) | `CIVICSIGNAL_WORKERD_TESTS=1 bunx vitest run test/procurement-refresh.test.ts test/procurement-chain.test.ts test/procurement-store.test.ts` | 3 files, 55 passed |
| Lint | `bunx eslint services/procurement-refresh/consolidate.ts services/procurement-refresh/worker.ts test/procurement-refresh.test.ts` | clean (exit 0, no warnings) |

New tests in `test/procurement-refresh.test.ts`: a PSPC tender/award/proactive row is kept; an
unrelated department is dropped; a DND row is still kept; `keepProactive` accepts the observed
`pwgsc-tpsgc` code (and rejects `ssc-spc`); the hosted run retains last-good proactive rows and
their original receipt when the proactive fetch fails.

**Remaining known gaps:** contract history is `outside-inventory` for every organization (the
PSPC-issued history has no DND contracts in the retained replay); the operator lane and Python
fixture builders stay DND-only; PSPC portfolio entities reporting under other owner codes
(`ssc-spc` etc.) are not covered; FIN-16 proactive stays private on public surfaces.
