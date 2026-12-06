# Procurement reconnaissance — M1

**Status:** 2026-12-04. Local archives only. No publisher request, no deploy.
**Scope:** DND chains in the retained CanadaBuys replay, the public chain page, the store, and the
public-serving path.

## 1. What is already built

| Piece | Where | State |
| --- | --- | --- |
| Tender, award and contract-history acquisition | `scripts/canadabuys-tender-notices.py`, `scripts/federal-procurement.py`, `scripts/canadabuys-procurement-links.py` | Acquired and replayed. 33,802 tender/amendment identities, 5,106 awards, 2,905 fiscal history rows, 24,632 consolidated history rows. |
| Chain links | `scripts/canadabuys-procurement-links.py` | Tender→award→history statuses: `matched`, `issuer-disagrees`, `outside-tender-inventory`, `missing`. |
| Replay receipt | `docs/evidence/2026-11-29/canadabuys-procurement-links-replay.json` | 15 sources verified; manifest `1e4ee2…`; 2026-11-29T08:29:06Z. |
| FIN-15 identity/version findings | `docs/evidence/2026-11-29/fin15-issuer-and-version-findings.json` | 16 name variants, 3 genuine conflicts, 1 outstanding version difference. |
| Proactive contracts (FIN-16) | `data/corpus/federal-proactive-contracts/` | 1,336,147 current rows, 2,470 legacy rows, 82 nil returns, 646 aggregates. Local only. |
| Feed match/dismissal grammar | `src/web/policy-file-feed.ts` | M2 only. Not used in M1. |
| Store | `migrations/` | No procurement tables. The read model is new. |

## 2. What is local now, archived only, or missing

### Local now

- The 2026-11-29 consolidated links archive, 80 MB,
  `data/corpus/canadabuys-procurement-links/2026-11-29/links-modern/consolidated.json`.
  It contains 33,802 tender rows, 5,106 award rows, 2,905 fiscal history rows and 24,632
  consolidated history rows.
- The current-fiscal raw tender CSV, 26 MB, `official/annual-tender.csv` (2026-2027), with
  `contractingEntityName`, `endUserEntitiesName`, notice type and description.
- The FIN-16 proactive-contracts archive, 99 MB gzip, 654,913,949 decompressed bytes, sha256
  `09e6e578…`.
- DND slice: 4,877 tender rows, 1,235 award rows, 925 proactive rows, 4,795 chains.

### Archived only (retained, not in a serving store)

- The five fiscal tender exports and the award/history exports are in the replay archive and the
  source receipts, not in D1.
- Proactive disclosure is a local archive; no procurement table exists.

### Missing

- A serving store for procurement. No `migrations/` table, no D1 binding, no materialisation job.
- Supplier names in the chain extract. `federal-procurement.py` does not retain
  `supplierLegalName`. Supplier identity is out of M1.
- Historical end-user organization and notice descriptions. Only the current-fiscal raw tender CSV
  retains them; the five-year link archive does not. 399 of 4,877 DND tender rows carry an end
  user; 0 of the 22 fixture tender rows carry one for 2022-2025 editions.
- DND contract history in the consolidated export. 0 of 688 DND awards match a consolidated
  history row by contract number. The history issuer is PSPC, not DND.
- A branch-level organization mapping. The published end-user field is organization-level
  (`Department of National Defence (DND)`), not a branch.
- Contract end dates for recompete windows. The award extract does not retain them.
- A public route, auth gate, in-app alert/watch view and brief artifact. These are M1 tickets, not
  existing code.

## 3. Chain read model: how DND is assembled

A **chain** is one solicitation and its published editions, awards and disclosures. The chain id
is `pchain:<normalized solicitation>`. The chain does **not** include the issuer in its key, so a
tender that says DFO and an award that says DND remain one chain with two role claims.

### Assembly

1. **Group** tender and award rows by normalized solicitation. `N/A`, `S/O`, `-` and `X` are
   placeholders and cannot form a chain.
2. **Editions** are the tender rows, ordered by `publishedAt`, then amendment number. Each edition
   keeps `referenceNumber`, `amendmentNumber`, title EN/FR, closing date/time, status, notice type,
   notice URL and a citation.
3. **Changes** are field-level differences between consecutive editions:
   - closing date/time (with signed day delta)
   - requirement title (with a token-overlap significance)
   - notice type (RFQ→ACAN is high significance)
   - status (including cancellation)
   - notice URL
   Each change carries `before`, `after`, `changedAt`, `from`, `to`, `significance`,
   `provenance: publisher` and the citation.
4. **Diff state** is `first-edition`, `available`, or `amendment-arrived-diff-unavailable`. The
   last state is used when a new edition exists but no comparable field changed. The page says so;
   it never invents a diff.
5. **Action verdict** is computed at render time, not at acquisition time:
   - open tender closing in the future → `yes`, action `bid`, deadline `closing`
   - open ACAN with a challenge window still open → `yes`, action `challenge`,
     deadline `acan-challenge` (publication + 7 calendar days, derived)
   - open RFI → `yes`, action `respond`
   - cancelled → `no`, action `none`
   - awarded → `no`, action `none`
   - closed → `no`, action `none`
   - open but diff unavailable → `caution`, action `bid`, with the current date and a caveat
   - conflicting contracting authority → keep the affirmative verdict and add a caveat
   - stale snapshot → append the snapshot date to the caveats
6. **Three roles**, never collapsed:
   - `contracting-authority`: `contractingEntityName` from the notice/award.
   - `end-user`: `endUserEntitiesName` from the current-fiscal raw tender CSV, split on `/`.
   - `buyer`: derived only when an end user is published. Otherwise null and the page says
     “not stated”.
7. **Awards** are award-notice rows grouped by contract number. The canonical value is the highest
   cumulative `totalContractValue` per contract, summed across distinct contracts in the chain.
   Non-CAD currencies stay separate. No cross-source sum, no portfolio total.
8. **Contract history** is public only where an exact contract-number match exists; otherwise the
   page says it is not connected. Proactive disclosure rows match by `procurement_id` in private
   validation. Their `contract_value`, `original_value` and `amendment_value` are never added to
   the award value and are not emitted on the public page.
9. **Coverage** carries the snapshot time, age, stale threshold, source receipts, field coverage,
   and notes about the missing contract history and the unstated closing timezone.

### DND reality check

| Metric | Value |
| --- | ---: |
| DND-involved chains | 4,795 |
| Tender rows | 4,877 |
| Award rows | 1,235 |
| Proactive rows matched | 925 |
| Awarded / cancelled / closed / open / closing-soon / planned | 667 / 240 / 3,792 / 42 / 53 / 1 |
| Chains with a non-published change | 732 |
| Chains with a high-significance change | 693 |
| Diff states: first-edition / available / diff-unavailable | 4,709 / 85 / 1 |
| Award-value chains | 501 |
| Chains with proactive disclosure | 584 |
| Chains whose action verdict is `yes` at 2026-12-04 | 94 |
| Chains whose action verdict is `no` at 2026-12-04 | 4,701 |
| Future award dates (after 2026-12-04) | 3 |

The 94 `yes` verdicts are open/planned chains with a future closing date; no cancelled, closed or
awarded chain is `yes`.

## 4. Store schema

The read model is materialised from the replay. It is safe to truncate and rebuild. The schema
lives in `src/procurement/store.ts` and is proposed as `migrations/0011_procurement.sql` (draft,
not applied remotely).

### Tables

| Table | Key | Purpose |
| --- | --- | --- |
| `procurement_sources` | `source_url` | Acquisition receipt: collection, sha256, bytes, observedAt, cadence. |
| `procurement_chains` | `chain_id` | Scalar chain index: solicitation, title JSON, stage, closing, days to close, edition count, change count, `diff_state`, latest change JSON, `action_verdict_json`, money JSON, organisations JSON, contract history JSON, coverage JSON, updatedAt. |
| `procurement_chain_roles` | `(chain_id, role, org_id)` | Buyer / contracting authority / end user, with resolved flag, basis and citation. |
| `procurement_chain_editions` | `(chain_id, reference_number, amendment_number)` | Each published tender edition, with title EN/FR, closing, status, notice type, URL and citation. |
| `procurement_chain_changes` | `change_id` | Field-level change: kind, field, before/after JSON, changedAt, from/to, significance, deltaDays, `provenance`, summary JSON, citation. |
| `procurement_chain_awards` | `award_id` | Award-notice row: contract number, reference/amendment, awardedAt, `date_anomaly`, amount, currency, citation. |
| `procurement_chain_proactive` | `(chain_id, reference_number)` | Proactive-disclosure contract row: procurement id, vendor, contract/original/amendment value, period, citation. |

### Statuses and checks

- `stage`: `open`, `closing-soon`, `closed`, `awarded`, `cancelled`, `planned`, `unknown`.
- `role`: `buyer`, `contracting-authority`, `end-user`.
- `change.kind`: `published`, `closing-date`, `requirement`, `notice-type`, `status`,
  `cancellation`, `re-tender`, `award`.
- `significance`: `high`, `medium`, `low`.
- `diff_state`: `first-edition`, `available`, `amendment-arrived-diff-unavailable`.
- `provenance`: `buyer`, `publisher`, `our-record`.
- `contract_history.state`: `available`, `partial`, `outside-inventory`, `not-acquired`.

There is **no context/reason table** in M1. The M2 context join gets its own migration.

### Indexes

- chains: `(stage, closing_at)`, `(updated_at DESC)`.
- roles: `(org_id, role)` for the DND list and organization watch.
- editions: `(chain_id, published_at)`.
- changes: `(chain_id, changed_at DESC)`.
- awards: `(chain_id, contract_number)`.
- proactive: `(chain_id, reporting_period)`.

### Reuse

The shape follows `migrations/0003_pipeline.sql`: scalar columns for filtering, JSON for nested
detail, a change table separate from the record, and `corpus_state`-style source receipts. It does
not reuse the corpus tables because procurement rows have a different identity (solicitation,
edition, contract) and no statute citation.

## 5. Serving path options

### Option A — new Worker `services/procurement`

- Separate public page, D1, R2 and release cadence.
- Clean isolation from workspace auth.
- Cost: a second Worker, a second auth integration for watch/brief, a second UI shell, and a
  second deploy surface. The gated habit needs the same account system.
- Verdict: not for M1.

### Option B — route set inside `services/home` (recommended)

- Add a public route outside the workspace auth middleware:
  `/{lang}/record/{chainId}` and `/{lang}/brief/{briefId}`.
- Add a gated route for watch, in-app alerts, organization watch and brief creation behind the
  existing `services/home` auth and membership.
- Bind the existing `civicsignal` D1 (`8056b1a0…`) as `PROCUREMENT_DB` in
  `services/home/wrangler.jsonc` and the API Worker. Do not create a new database and do not reuse
  the auth database.
- Put the public JSON/MCP read in the existing `civicsignal` API Worker (`src/routes/procurement.ts`),
  so agents get the same contract without a new Worker.
- Why: one deploy surface, existing auth and sign-in returnTo, existing UI shell and accessibility,
  and the public record does not need the API Worker's metering.
- Verdict: **recommended for M1**.

### Option C — private pilot only

- The same home route set behind workspace auth, no public URL, no public brief.
- Use only if a release gate fails, including the licence enforcement in V5.6. It does not satisfy
  the M1 acceptance; it is a fallback, not a substitute.

### Public route requirements

- Signed-out 200 for the chain and the brief; no auth redirect.
- Canonical URL `/{lang}/record/{chainId}` with a citation anchor; citation URLs never 404 on auth.
- `Cache-Control` with a short public max-age; no per-user content in the public page.
- The watch dialog is the only gate; “Not now” leaves the page intact.
- `returnTo` preserves `?lang=` and `#c4`/`#watch`.
- The brief artifact is public at an unguessable id; creation is gated.
- No FIN-16 proactive rows, source receipt or field-coverage entry on the public page; private
  validation only.
- The V5.6 policy entry and test enforce the signed scope before the route ships.
- No metering of human reads. JSON/MCP access follows the existing API key/billing policy.

## 6. D-08 signed scope for FIN-13/14/15

D-08 was signed by the product owner on 2026-12-04 for FIN-13, FIN-14 and FIN-15. FIN-16 is not
signed and is private validation only. The signed record is in `docs/LICENCE-REGISTER.md` and
`docs/MASTER.md` D-08; the pack below records what it covers:

1. **Publisher and dataset.** CanadaBuys / PSPC; CKAN package ids for tender notices
   (`6abd20d4-…`), award notices (`a1acb126-…`) and contract history (`4fe645a1-…`); the
   consolidated history resource (`c2b7c21c-…`).
2. **Terms.** Open Government Licence – Canada; confirm the licence covers the export and any
   third-party content; record the attribution string. The source support pages EN/FR and the
   dictionary EN/FR are in the archive.
3. **Cadence.** Tender notices are daily: publication receipts on 2026-12-02, 2026-12-03 and
   2026-12-04 are `complete`. Award and contract-history exports are current-fiscal, with a
   consolidated history. State the observed cadence and the last-good pointer.
4. **Bilingual coverage.** Titles, statuses, notice types and organization names are published in
   EN/FR. Closing dates are language-neutral. Some status/notice-type fields are blank in both
   languages. The page must show `French version not published` when a field is EN-only.
5. **Permitted use.** Public read, citation, excerpt and redistribution of facts; no resale of the
   raw export as a competing dataset; no removal of attribution; no implication of Government of
   Canada endorsement.
6. **Personal information.** The tender and award extracts do not need personal contact fields.
   Proactive disclosure contains `buyer_name` with names, emails and phone numbers. M1 must omit
   `buyer_name` and any contact field. Do not republish personal information.
7. **Attribution.** “Source: CanadaBuys, Public Services and Procurement Canada. Open Government
   Licence – Canada.” with the source URL and retrieval date on every page.
8. **Corrections and removals.** A partial import omission is not a buyer removal. The page says
   “not observed in this import”, not “removed”. Our correction is labelled `our-record` and does
   not change the action.
9. **Sign-off.** Named product owner and source owner; date; scope (FIN-13, FIN-14, FIN-15); licence
   version; any exclusion. Recorded in `docs/LICENCE-REGISTER.md` and `docs/MASTER.md` D-08.
   FIN-16 is excluded: no proactive rows, source receipt or field-coverage entry on the public
   page.

**What is still missing:** route wiring. The V5.6 gate and tests are in
`src/procurement/licensing.ts` and `test/licensing.test.ts`; the public route is blocked on P0.2
and must emit through the gate. The archive already has the source terms, dictionary, support
pages, receipts and bilingual field counts.

## 7. Freshness: what we can honestly claim

The competitor says “data through 2026-12-05, 2h ago”. We cannot claim that.

- The chain snapshot is **2026-11-29T08:29:06Z**. At 2026-12-04 it is about 133 hours old and the
  page reports `stale`.
- CanadaBuys tender notices have daily publication receipts on 2026-12-02, 2026-12-03 and
  2026-12-04, all `complete`. The chain archive has not ingested those runs.
- The honest line is: “Chain observed 29 Nov 2026, 08:29 UTC. CanadaBuys publishes tender notices
  daily; this snapshot is stale. Last tender publication receipt: 4 Dec 2026, 14:30 UTC.”
- The action verdict is computed at render time, so a stale snapshot cannot produce a false `yes`
  for a date that has already passed. It may still be missing a newer amendment; the caveat says so.
- The 2026-11-29 chain archive is the evidence for the read model. A production M1 needs a
  daily materialisation job and a last-good pointer. That is a ticket, not an assumption.

## 8. Slice evidence

Commands and results are in [`SLICE.md`](SLICE.md). The short version:

- `python3 -B scripts/build-procurement-dnd-fixture.py` → 15 fixture chains, 22 tender rows,
  22 award rows, 6 proactive rows; 4,795-chain population.
- `bunx bun@1.3.5 scripts/build-procurement-dnd-slice.ts` → all 38 checks pass; population
  verdicts `yes: 94`, `no: 4,701`; diff states `first-edition: 4,709`, `available: 85`,
  `diff-unavailable: 1`; organization watch `new: 1,176`, `awarded: 613`, `acan: 56`,
  `changed: 34`, `planned: 1`.
- `bunx bun@1.3.5 x vitest run test/procurement-chain.test.ts test/procurement-store.test.ts test/procurement-migration.test.ts` →
  89 tests pass.
- `bunx tsc -p tsconfig.json --noEmit` and `tsconfig.bun.json` → pass.

The slice proves the read model, the public page contract, the action verdict, the organization
watch and the brief contract. It does **not** prove the HTTP route, the auth gate, the 20-chain
side-by-side, the both-seat task test, the watch-view UI or the full app typecheck.

## 9. Findings that change the brief

1. **Contract history is not a DND source in the consolidated export.** 0 of 688 DND award notices
   match a consolidated history row. The award notice is the only DND award record. Proactive
   disclosure is a partial separate view (925 rows; 82 of 551 DND award solicitations match by
   procurement id). The chain page must not imply contract history is complete.
2. **The three “issuer conflicts” are role claims, not name variants.** The tender says DFO, the
   award says DND, and the title names DFO/CCG or a joint requirement. Keeping buyer, contracting
   authority and end user separate is what makes the conflict visible instead of resolving it
   wrongly.
3. **End-user coverage is thin.** 399 of 4,877 DND tender rows carry an end user, all from the
   current-fiscal raw CSV. Most chains will show “end user not stated”. The Who block must say
   that, not infer a buyer from the contracting authority.
4. **Closing times have no timezone.** The export publishes `2026-11-27T16:00:00` with no zone.
   The page must show the published time and say the zone is not stated; it must not label it ET
   without a source.
5. **Future award dates exist.** Three DND awards have `awardedAt` after 2026-12-04 (2027-02-22,
   2027-04-22, 2029-08-31). The read model flags `dateAnomaly` and does not use the future date as
   an action date.
6. **The 16 name variants are not a local alias problem.** They are 7 organization groups. The
   production resolver must use the shared GEDS organization id. The fixture crosswalk is
   provisional and labelled.
7. **One version difference remains.** `EN966-140305/265/ZF` has an additional consolidated
   version with a published-count difference. It does not block the award-notice money spine; it
   blocks a claim that contract history is complete.
8. **The reason layer is genuinely separate.** ACAN justification, RFI, funding and policy context
   are not in the chain read model now. Removing them made the page contract smaller and the
   public-serving path easier to review.

## 10. What is not proven yet

- The public HTTP route and the signed-out page.
- The auth gate, returnTo and unsubscribe.
- The 20-chain CanadaBuys side-by-side.
- The both-seat task test and the weekly-return test.
- V5.6 route wiring, the public route and the user's release decision.
- A daily materialisation job and last-good pointer.
- Branch-level organization watch.
- Recompete windows (no contract end dates).