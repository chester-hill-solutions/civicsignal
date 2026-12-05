# Procurement milestone 1 — engineering plan and queue

**Status:** planning and local build, 2026-12-04. Scope set by
[`BRIEF.md`](BRIEF.md). Public serving is the release gate.
**Owner:** Engineering Manager. **Product:** PM. **UX:** `UX-MILESTONE-1.md` states and grammar,
minus the why block. **Release authority:** Chief of Staff.

## What changed from the first draft

The first draft proposed a context panel and a workspace-only preview. The scope is now different:

- **M1 is public read-only.** D-08 is signed by the product owner on 2026-12-04 for FIN-13,
  FIN-14 and FIN-15. FIN-16 proactive rows are private validation only and are omitted from the
  public page. The private pilot remains a fallback only if a release gate fails.
- **The change layer is the product.** The page opens on the action verdict and the latest change.
  The requirement and the notice summary follow.
- **There is no reason block in M1.** ACAN justification, planned procurement, funding, committee,
  Hansard and statute are moved to the M2 section below. The ACAN challenge deadline stays as an
  action window.
- **Two seats, one record.** Capture/proposal and BD/GR share one chain, one watch model and one
  brief. There are two entry points — pursuit watch and organization watch — not two products.
- **Free public read, gated habit.** Reading, citations, anchors and the published brief are free.
  Watch, in-app alerts, organization watch and brief creation require an account. There is no
  email digest in M1. Human reading is not metered.
- **The watch view is the default home.** A since-last-visit ledger sorted by what needs action
  today, an unread count, and a "Reviewed" action that resets the baseline. Organization watch
  defaults to this week; pursuit watch sorts by needs action today.
- **Canonical URL is neutral.** `/{lang}/record/{chainId}`; no buyer segment. A role-conflict
  chain does not route under `/dfo/`.
- **No spend totals.** One per-chain value with its basis. Award notices, contract history and
  proactive disclosure are never summed.

## Delivery status — Wave 0 and Wave 1 (2026-12-04)

Completed locally:

- **P0.1** signed D-08 scope recorded and referenced.
- **P0.3** `migrations/0011_procurement.sql` plus local SQLite round-trip.
- **P0.4** replay fixture and extract receipt.
- **C1.1** newest-first edition timeline; original notice last.
- **C1.2** field-level diff and provenance.
- **C1.3** amendment-arrived / diff-unavailable state.
- **C1.4** action verdict.
- **C1.5** change-first page contract.
- **C1.6** not-observed and our-record correction states.
- **P0.2** `PROCUREMENT_DB` bound to the existing civicsignal D1; local connection and namespace
  guard tests pass.
- **V5.6** procurement-route licence enforcement gate and tests in
  `src/procurement/licensing.ts` / `test/licensing.test.ts`; the public route calls the gate.
- **P2.1** public route `/{lang}/record/{chainId}` with a route-level FIN-16 test.
- **P2.1a** French route content, citation block and explicit closing/act-by line with citation and time-zone note.
- **P2.2** three-role Who block against the fixture.
- **P2.3** award history, exact-contract-number contract history and FIN-16 omission.
- **P2.4** coverage/freshness, stale state and "not observed is not removed".
- **P2.5** HTTP JSON and MCP `procurement_chain` parity from one read function.
- **W3.5** entitlement matrix: record/citations/brief artifact public; watch, in-app alerts,
  organization watch and brief creation gated.
- **P2.6** signed-out gate entry and exact return-to-anchor handoff.
- **W3.1** watch view as the default procurement home: since-last-visit ledger, unread count and Reviewed.
- **W3.2** in-app alert state; no email.
- **W3.3** organization watch, this-week default; pursuit watch needs-action-today.
- **W3.4** dated cited brief, created behind the gate and public at an unguessable id.
- **V5.1** 20-chain comparison against the retained 2026-11-29 CanadaBuys edition; 0 data
  differences, 0 unexplained. See [`VERIFICATION.md`](VERIFICATION.md) and
  [`V5.1-TABLE.md`](V5.1-TABLE.md).
- **V5.2** six named adversarial chains with 0 false yes and a positive control. See
  [`VERIFICATION.md`](VERIFICATION.md).
- **V5.4/V5.6** shared-D1 restore audit: release gate **pass**; `assertCorpusRestoreBoundary`
  rejects any unlisted or `procurement_*` target. See [`VERIFICATION.md`](VERIFICATION.md).

Remaining: V5.3 external both-seat validation, V5.5 release decision, the UI designer's visual CSS,
a clean-checkout run on the CSS commit, and the unrelated protected-state suite failure. Deploy,
push and remote migration still require the user's explicit authorization.

## M1 outcome

A DND chain page that answers **“what changed, and can I still act”**, with a citation and a
canonical URL. A capture lead can work a pursuit; a BD/GR lead can monitor DND, build a dated brief
and forward it. Both see the same chain identity, citations and diff.

## Workstreams and waves

### Wave 0 — gate and foundation (serial)

| ID | Outcome | Owned scope / files | Depends | Acceptance | Expected evidence |
| --- | --- | --- | --- | --- | --- |
| **P0.1** | Record the signed D-08 scope (FIN-13/14/15, 2026-12-04); confirm FIN-16 is excluded | `docs/product/procurement/RECON.md` §D-08; `docs/LICENCE-REGISTER.md`; `docs/MASTER.md` D-08 | — | Signed scope is reflected, not requested; FIN-16 is excluded from the public route; no stale "to be signed" copy remains | Links to the signed record; scope table; FIN-16 exclusion check |
| **P0.2** | Serving surface and data binding — complete | `services/home/wrangler.jsonc`, `wrangler.jsonc`, `src/types.ts`, `services/home/app/env.server.ts`, `src/procurement/connection.ts` | P0.1 | `PROCUREMENT_DB` is bound to the existing civicsignal D1 `8056b1a0-f858-4f89-a332-91f7f350eb7b`; local status test passes; no remote migration | `test/procurement-connection.test.ts`; binding diff |
| **P0.3** | Procurement read-model schema | `src/procurement/store.ts`, `migrations/0011_procurement.sql` (draft, not applied remote) | P0.1 | Tables, keys, checks and indices match the contract; migration applies to local SQLite and round-trips a chain | Schema SQL, `test/procurement-migration.test.ts`, no remote apply |
| **P0.4** | Replay fixture and extract receipt | `scripts/build-procurement-dnd-fixture.py`, `test/fixtures/procurement/dnd-chain-input.json`, `docs/evidence/2026-12-04/procurement-dnd-extract.json` | — | Fixture derived from retained 2026-11-29 archive; every row traceable to a receipt hash; no publisher request | Extract receipt with counts and hashes |

**Serialize:** P0.1 → P0.2 (complete) and P0.1 → P0.3. P0.4 is independent and can run in parallel.
**Do not deploy or apply a remote migration in M1 engineering.**

**D-08 is signed.** FIN-13/14/15 are signed on 2026-12-04. FIN-16 is not signed and is
private validation only: no proactive rows, source receipt or field-coverage entry on the public
page. The public route enforces the signed scope through V5.6.

**P0.2 resolved.** `PROCUREMENT_DB` reuses the existing civicsignal D1. Migration 0011 is not
applied remotely; it applies at release after the release checks and explicit authorization. The
procurement tables share the corpus database lifecycle; see RISKS R41.

### Wave 1 — change layer (first; parallel after P0.3/P0.4)

| ID | Outcome | Owned scope / files | Depends | Acceptance | Expected evidence |
| --- | --- | --- | --- | --- | --- |
| **C1.1** | Edition timeline from tender notices | `src/procurement/chain.ts` (`buildProcurementChains`, `sortEditions`) | P0.4 | Every chain has an ordered edition list, newest first; original notice is the last node; out-of-order amendment numbers flagged | Fixture chains `S5767070`, `W0107-275641`; timeline output |
| **C1.2** | Field-level diff with provenance | `src/procurement/chain.ts` (`diffEditions`, `changeSchema`) | C1.1 | Closing date, title, notice type and status changes carry before/after, date, from/to edition, `provenance: publisher`, citation | Tests: 32-day extension, cancellation, re-tender, RFQ→ACAN |
| **C1.3** | “Amendment arrived, diff unavailable” state | `src/procurement/chain.ts` (`diffStateFor`) | C1.1 | Two editions with no comparable field change produce `amendment-arrived-diff-unavailable`; page says so; no invented diff | Synthetic fixture test; page state; no fabricated values |
| **C1.4** | Action verdict | `src/procurement/chain.ts` (`actionVerdictFor`) | C1.1–C1.3 | Verdict is yes/no/not-yet/caution with action type, deadline, days left, citation and caveats; ACAN challenge window; stale/conflict caveats | Real chains + six adversarial chains; zero false yes |
| **C1.5** | Change-first page contract | `src/procurement/chain.ts` (`chainPageSchema`, `toChainPage`) | C1.2–C1.4 | `opening: 'changes'`; action verdict first; latest change second; timeline third; no reason block | `chainPageSchema.parse` on every fixture chain; no context key |
| **C1.6** | Observation and correction states | `src/procurement/chain.ts` (`observationState`, provenance) | C1.2 | A partial-import omission renders “not observed in this import”, never “removed”; our correction is `our-record`, labelled, and does not change the action | Synthetic observation/correction fixture; action unchanged |

**Parallel:** C1.1 is the spine. C1.2, C1.3 and C1.4 can run in parallel once C1.1 lands.
C1.5 serializes after C1.2–C1.4.

### Wave 2 — public chain page (parallel after C1.5)

| ID | Outcome | Owned scope / files | Depends | Acceptance | Expected evidence |
| --- | --- | --- | --- | --- | --- |
| **P2.1** | Public route and canonical citation URL | `services/home/app/routes/procurement.tsx` (new), `services/home/app/routes/procurement.server.ts`, `services/home/app/routes.ts` | C1.5, P0.2 | Signed-out URL opens; `/{lang}/record/{chainId}#c{n}`; no login; 404 state for missing/withheld; merged redirect preserves anchor | Route render at 320/1440 EN/FR; signed-out curl; anchor test |
| **P2.1a** | Route review follow-up: French content, citations block, explicit closing line | `src/procurement/record-view.ts`, `services/home/app/procurement-chain.tsx`, `services/home/app/routes/procurement-record.tsx` | P2.1 | `/fr/record/{id}` renders French title, role labels, award note, coverage note and timeline; every displayed fact has a citation; closing/act-by line carries the date, citation and time-zone note | `test/procurement-route.test.ts` (9 tests) |
| **P2.2** | Three-role Who block | `src/procurement/view.ts`, `services/home/app/procurement-chain.tsx` (new) | C1.5 | Buyer, contracting authority and end user are separate labelled rows, each cited; “not stated” when absent; conflict shows both | Layout evidence for PSPC-for-DND and DFO/DND conflict |
| **P2.3** | Award history per chain; contract history only on exact match | `src/procurement/chain.ts` (`moneyFor`, `contractHistory`), `src/procurement/view.ts`, `services/home/app/procurement-chain.tsx` | C1.5 | Award value with basis; contract history only where an exact contract-number match exists, otherwise "not connected"; proactive rows are private validation only and absent from the public page; no spend total; currencies separate; future award dates flagged | `W8486-270966/A` (9 awards), `W8485-269119/A` (USD/CAD), FIN-16 public-omission check |
| **P2.4** | Coverage and freshness line | `src/procurement/chain.ts` (`chainCoverageSchema`), `src/procurement/view.ts`, `services/home/app/procurement-chain.tsx` | C1.5 | Last check, source dates, partial sources, stale state, closing-timezone caveat; no “2h” claim | Stale fixture page; coverage disclosure |
| **P2.5** | Public JSON/MCP parity | `src/routes/procurement.ts` (new), `src/index.ts`, `src/routes/procurement-openapi.ts` (new) | C1.5, P0.2 | HTTP and MCP return the same chain id, action verdict, changes, citations and coverage as the page | Contract test; response diff page vs JSON |
| **P2.6** | Signed-out gate hand-off | `services/home/app/procurement-chain.tsx`, auth route | P2.1 | “Watch” opens a dialog; “Not now” closes at same scroll; sign-in returns to same anchor; no modal on load | Playwright/workerd flow; returnTo with `?lang=` and `#c4` |

**Parallel:** P2.2, P2.3, P2.4 and P2.5 can run in parallel after P2.1's route contract.
P2.6 depends on P2.1 and the existing auth route.

### Wave 3 — watch, in-app alerts, organization watch, brief (parallel after P2.1/P2.6)

| ID | Outcome | Owned scope / files | Depends | Acceptance | Expected evidence |
| --- | --- | --- | --- | --- | --- |
| **W3.1** | Pursuit watch and watch view | `src/procurement/watch.ts` (new), `services/home/app/procurement-watch.server.ts` | P2.6, auth | Watch view is the default home; since-last-visit ledger sorted by needs action today; unread count; `Reviewed` resets the baseline; in-app alert line carries action and date; no email | Watch/unwatch test; ledger, unread, Reviewed, six alert states |
| **W3.2** | In-app alert state and watch-view defaults | `src/procurement/watch.ts`, `services/home/app/procurement-watch.tsx` | W3.1 | In-app only; no email digest; alert carries action and date; watch view opens on "since your last visit"; organization watch defaults to this week; pursuit watch to needs action today | Alert/watch render; no email path; unread/Reviewed tests |
| **W3.3** | Organization watch | `src/procurement/chain.ts` (`toOrganizationWatch`), `services/home/app/procurement-organization.tsx` | W3.1 | Follow DND; feed of new/changed/planned/ACAN/awarded; defaults to this week; same chain id/citations as pursuit watch; branch scope flagged if data present | DND feed counts; this-week default; same-chain identity test |
| **W3.4** | Dated, cited brief | `src/procurement/chain.ts` (`buildCitedBrief`), `services/home/app/procurement-brief.tsx`, `services/home/app/routes/procurement-brief.tsx` | W3.1, P2.1 | Select 3–10 chains; create behind gate; publish public artifact; colleague opens with no account; citations copied, not re-keyed | Brief of 3 chains; 2/11 rejection; public URL render |
| **W3.5** | Entitlements and gate | `services/home/app/gates.ts`, `gates.server.ts`, new procurement gates | P0.2, P2.6 | Free read: no meter; watch, in-app alerts, org watch and brief creation require account; brief artifact public; no email unsubscribe needed | Gate matrix; unauth read 200; unauth watch 302; brief 200 |
| **W3.6** | Week-two habit gate | product instrumentation, no new serving code | W3.1–W3.3 | In-app only is a habit bet, not a delivery detail. At week two: if visits are below three per week, unread counts grow without being cleared, or users ask "can you email me?", stop and reassess the in-app-only decision before widening | Week-one/two visit ledger; unread trend; user quotes; go/no-go note |

**Parallel:** W3.1 first; W3.2, W3.3, W3.4 and W3.5 can then run in parallel. W3.6 runs after
the first full week of use and gates the in-app-only bet, not the public page.
**Branch scope:** current data has organization-level end users only; branch requires a GEDS branch
mapping. Ship organization scope for DND in M1 and label branch as provisional.

### Wave 4 — thin DND list / search (parallel after C1.5/P2.1)

| ID | Outcome | Owned scope / files | Depends | Acceptance | Expected evidence |
| --- | --- | --- | --- | --- | --- |
| **L4.1** | DND list rows | `src/procurement/chain.ts` (`selectChains`, `toChainListItem`), `services/home/app/procurement-list.tsx` | C1.5 | 72/88px rows; title + status dot; three roles; change line; action date; no fourth line | 320/1440 EN/FR render |
| **L4.2** | Action and change filters | same | L4.1 | Actionable now (default), closing 7 days, ACAN challenge open, no action, changed in 7 days; changed group pinned | Filter counts; empty states |
| **L4.3** | Search title or solicitation | same | L4.1 | Exact normalized search; no false matches; result count announced | Search tests; 320 render |
| **L4.4** | Loading, empty, partial, withheld | same | L4.1 | Skeleton rows; no-match copy; source-unavailable banner keeps rows; withheld count, no ghost row | State gallery |

**Parallel:** L4.2, L4.3 and L4.4 can run in parallel after L4.1.
The list is the front door, not the product; do not let it delay C1 or P2.

### Wave 5 — verification and release (serial gate)

| ID | Outcome | Owned scope / files | Depends | Acceptance | Expected evidence |
| --- | --- | --- | --- | --- | --- |
| **V5.1** | 20-chain side-by-side against the **retained 2026-11-29 CanadaBuys edition** | `docs/product/procurement/VERIFICATION.md` (new) | P2.2–P2.4 | Zero unexplained discrepancies; each difference labelled and carries a snapshot label and a receipt. Never compare to the live site | 20-row table with snapshot label, archive URL/hash, our record and a receipt per difference |
| **V5.2** | Six adversarial chains | test suite + verification doc | C1.4 | Zero false “yes”; one false yes blocks release | Six named cases and verdicts |
| **V5.3** | Both-seat task test per `VALIDATION.md` | `docs/product/procurement/VERIFICATION.md` | P2.1–P2.6, W3.1–W3.4 | ≥5 completed users per seat across ≥4 firms, both seats where possible; review latency ≥80% within one business day; brief used in a real meeting; thresholds in `VALIDATION.md` | Task scripts, recordings/notes, completion times, counters, watch-event logs |
| **V5.4** | D-08 signed-record verification and shared-D1 restore audit | `docs/LICENCE-REGISTER.md`, `docs/MASTER.md`, restore path | P0.1 | Signed scope matches the register and the route; FIN-16 excluded; the restore path uses an explicit corpus table allowlist and never drops `procurement_*` | Signed record; restore audit receipt; namespace guard test |
| **V5.6** | Procurement route licence enforcement and shared-D1 restore boundary | `src/procurement/licensing.ts`; `test/licensing.test.ts`; restore path | P0.1, V5.4; P2.1 consumes it | Policy entry declares FIN-13/14/15 open and FIN-16 private/excluded; gate blocks FIN-16/missing attribution/missing retrieval date; restore path never drops `procurement_*` | Policy diff; 12 licence tests; route wiring; restore audit |
| **V5.5** | Public release decision | release ledger | P0.2, V5.1–V5.4, V5.6 | The user authorizes deploy, remote migration and key/route changes; otherwise private pilot | Release decision record; no deploy before authorization |

**Clean-checkout evidence:** [`VERIFICATION.md`](VERIFICATION.md) records the validated commit
`3be1686`, tree `9cb5e3e` and the full-validation result. The UI CSS is included. V5.4/V5.5 must
not use the shared tree. If the CSS changes again, re-run before V5.5.

**Serialize:** V5.1–V5.3 can run in parallel; V5.4 and V5.6 gate V5.5. No deploy, remote
migration, push or merge by the EM. The user's deploy and remote-migration authorization is a
separate, explicit gate.

## Acceptance map

| Brief acceptance | Proving ticket |
| --- | --- |
| Demo 1 public URL, title/buyer/CA/closing match, stale banner | P2.1, P2.2, P2.4, V5.1 |
| Demo 2 field-level diff, EN/FR citation | C1.2, P2.1 |
| Demo 3 action verdict + latest change first | C1.4, C1.5 |
| Demo 4 freshness and partial sources | P2.4 |
| Demo 5 forwarded anchor, gate return | P2.1, P2.6 |
| Demo 6 same chain from pursuit and org watch | W3.1, W3.3 |
| Demo 7 public 3-chain brief | W3.4 |
| Demo 8 no reason block, no spend total, no FIN-16 public rows | C1.5, P2.3, V5.6 |
| Demo 9 watch view default home, unread, Reviewed | W3.1, W3.2 |
| Useful 1 in-app alert viewed and acted on within 24h | W3.1, W3.2, V5.3 |
| Useful 2 amendment caught | C1.2, V5.3 |
| Useful 3 20-chain side-by-side | V5.1 |
| Useful 4 six adversarial | V5.2 |
| Useful 5 both seats complete | V5.3 |
| Useful 6 review latency: 80% opened within one business day; visits on 4 of 5 weekdays for three weeks; dismissals do not outnumber saves | W3.1, W3.2, W3.6, post-launch |
| Useful 7 ≥2 users/seat, GR brief used | W3.4, V5.3 |
| Useful 8 org watch finds planned/ACAN | W3.3 |
| Useful 9 three chains opened by both seats | V5.3 |
| Release gate: licence policy entry + test; FIN-16 excluded | V5.6 |

## Independent vs serial

- **Independent:** P0.4; C1.2/C1.3/C1.4 after C1.1; P2.2/P2.3/P2.4/P2.5 after P2.1; W3.2/W3.3/W3.4/W3.5 after W3.1; L4.2/L4.3/L4.4 after L4.1.
- **Serial:** signed D-08 → licence enforcement → public release; schema → store; C1.1 → diff → action verdict → page; public page → watch/brief; verification → release. W3.6 runs after week one and gates the in-app-only bet.
- **No parallel work may add a second chain identity or a second watch model.** Both seats read the same `chainId`.

## M2 — deferred, not in the M1 queue

M2 adds the reason layer after M1 ships and after the relevant sources are served:

1. ACAN justification from the buyer's own notice.
2. Planned procurement / RFI as an earlier signal.
3. Funding only where an identifier link exists.
4. Committee, Hansard and statute context using the feed's `term` / `study-link` reasons and the
   `off-topic`, `term-ambiguity`, `wrong-subject` dismissals.
5. A 20-link hand precision audit before any policy link is published.
6. Supplier identity and supplier pages.
7. Organization spend rollups, signal cards, lobbying (only if REG-09 has a supported route).

M2 does not reopen M1's public read, chain identity, money rule or no-spend-total rule.

## Team and ownership

- **EM:** queue, contracts, integration, review, verification. Owns `src/procurement/` and the
  store.
- **PM:** product taste, both-seat acceptance, 20-chain side-by-side sign-off.
- **UX:** states and grammar, signed-out/gated flows, accessibility. The UX why block is M2.
- **UI:** joins after P2.2/P2.4 anatomy is set.
- **CoS:** D-08, public release, deploy, remote migration, brand.