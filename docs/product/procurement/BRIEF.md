# Procurement product path — brief

**Status:** scoped public read-only beta live 2026-12-05 (deployed `4ed79a1`, receipt `7d9704c`).
  Waves 0–3 and V5.1/V5.2/V5.4/V5.6 done. Live at `/en/record/{chainId}` (FR: `/fr/record/{chainId}`).
  V5.3 external validation open. This is a beta, not a validated release. Ticket queue:
  `docs/product/procurement/PLAN.md`.
**Frame:** `docs/AURION-FRAME.md`
**Working title:** TBD. Do not ship a brand name yet.
**Path:** distinct product line inside this repository. Shared pipeline, citations, and change
semantics. Not a fork.

## Why a separate path

The legislative product answers "what was said or enacted". The procurement product answers
"what is being bought, what changed, and can I still act". They share the acquisition, identity,
citation, and change machinery. They do not share a user, a home screen, or a buying trigger.

A separate repository would fork the data layer. That is the one thing we will not do.

## Outcome

A public, cited procurement record that wins on the change. It starts with one department. It
opens on "what changed and can I still act", not on a notice summary.

One line: **they index the purchase; we index the change.**

The "why" layer is deferred. It is not in milestone 1.

## Users

**Both seats, equal weight in milestone 1:**

- **Capture/proposal lead** at a mid-size Canadian defence supplier. Owns 3–10 pursuits. Feels
  every amendment. Needs bid/no-bid, the compliance matrix, and the date they can still act.
- **BD / government relations lead** tracking DND's buying. Episodic. Needs what changed, what
  is coming, and a citation they can forward.

They share one chain record and one watch model with two scopes: a pursuit watch and an
organization watch. The capture flow leads. The GR flow adds the organization watch and a dated,
cited brief. The GR **reason** layer arrives in M2. Call the GR seat served at the monitoring and
briefing layer, not the policy-explanation layer.

**Not the user:** casual browsers and consumers.

## Job to be done

When a buyer publishes or amends a notice, know whether it matters, what changed since the last
version, and what to do before the closing date. With a citation.

## Wedge

Defence procurement. AURION reports DND at $36.97B of $81.36B and 5,059 lifetime chains. Our
retained 2022–2027 replay has 4,795 DND-involved chains. Quote AURION as AURION's number; do not
present it as ours. DND has the strongest committee, Hansard, and policy coverage in the corpus.
Beat AURION on one organization before all fifty.

## Milestone 1

- A **public read-only** DND chain page, no login.
- **Change-first order:** action verdict, latest change, field-level diff, amendment timeline.
- **Watch and in-app alerts**, gated. The alert carries the action and the date. No email
  digest in M1.
- **The watch view is the default home:** a since-last-visit ledger sorted by what needs action
  today, an unread count, and a `Reviewed` action that resets the baseline. In-app only is a
  habit transfer for users who already check CanadaBuys each morning, not habit creation.
- **Organization watch**, gated: follow DND or a branch; see new, changed, planned, ACAN, and
  awarded chains for that organization in one feed.
- **A dated, cited brief**, created behind the gate, published at a public URL. Select 3–10
  chains; a colleague opens the artifact with no account.
- A thin DND list/search as the front door: active, closing, changed since, organization filter.
- **Three roles, separate:** buyer, contracting authority, end user. PSPC often contracts for DND.
- **Award history** per chain, with the value and its basis. Contract history only where an
  exact contract-number match exists; otherwise the page says it is not connected. Proactive
  disclosure stays in private validation until D-08 extends. No spend totals.
- **Citations** on every record, English and French.
- **Coverage and freshness** on the page, including partial sources and conflicts. The retained
  chain snapshot is 2026-11-29T08:29:06Z. Every page shows `stale` at 2026-12-04. Do not claim
  the competitor's "2h". Closing times are shown as published; the timezone is not stated.
- A visible **"amendment arrived, diff unavailable"** state. Never invent a diff.

Explicitly out of milestone 1:

- The reason block: ACAN justification, planned procurement, funding, committee, Hansard,
  statute. All of it is M2.
- Supplier pages, organization spend rollups, signal cards, lobbying.
- All other organizations.
- Spend totals. Show per-chain value with its source; never sum award notices, history, and
  proactive disclosure.

The ACAN **challenge deadline** stays in milestone 1 as an action window. The ACAN
**justification** does not.

## Acceptance checks

**Demoable**

1. A DND chain served from the retained snapshot opens from a public URL with no account.
   Title, buyer, contracting authority, and closing date match CanadaBuys side by side. The page
   says `stale` when the snapshot is older than 24 hours.
2. At least one amendment diff shows field-level changes with the official amendment cited in
   English and French.
3. The page opens on the action verdict and the latest change, not a notice summary.
4. A freshness line states the last check and the source dates, and names any partial source.
5. A forwarded citation URL with an anchor opens signed out. The watch gate returns the user to
   the same anchor after "Not now" and after sign-in.
6. The same chain opens from a pursuit watch and from the DND organization watch, with the same
   identity, citations, and diff.
7. A dated cited brief of three chains opens at a public URL for a colleague with no account.
8. No reason block and no spend total appear in milestone 1.
9. The watch view is the default home, opens on "since your last visit", shows an unread count,
   and `Reviewed` resets the baseline.

**Useful**

1. Three named users each add five real pursuits. At least one in-app alert is viewed and leads
   to an action within 24 hours.
2. The product catches at least one amendment the user would otherwise have missed, confirmed by
   the user.
3. A 20-chain side-by-side with CanadaBuys finds zero unexplained discrepancies. Every difference
   is labelled, for example "award issuer disagrees" or "outside tender inventory".
4. Six adversarial chains produce zero false "yes, you can still act". One false yes kills the
   release.
5. A capture lead completes the change task and a GR lead completes "what changed for DND this
   week", on the same record, without a separate build.
6. Review latency: at least 80% of changes on watched chains are opened within one business day
   of ingest, and each active user visits the watch view on 4 of 5 weekdays for three consecutive
   weeks. Dismissals do not outnumber saves.
7. At least two users per seat. A GR user produces an internal brief and uses it in a meeting
   without re-keying citations.
8. The organization watch surfaces at least one planned or ACAN record the GR user did not
   already know about.
9. At least three chains are opened by a capture user and a GR user in the same week.

## What the local slice proves

The EM built `src/procurement/chain.ts` and `src/procurement/store.ts` against 15 real chains and a
38-check contract. The focused tests pass under Bun 1.3.5: 89 tests — 30 chain, 5 store, 2 migration, 8 view, 12 licensing, 3 connection, 3 access, 9 route, 5 workspace, 3 gate, 2 entry and 7 restore boundary. TypeScript
passes under both configs.

The population run reports 4,795 chains, 4,877 tender rows, 1,235 award rows, and 925 proactive
rows. At 2026-12-04 it classifies 94 chains `yes` and 4,701 `no`; 85 chains have an available
diff and one is `diff-unavailable`; 732 chains have a non-published change and 693 a
high-significance change.

The public route `/{lang}/record/{chainId}` loads with no auth, serves HTML and `?format=json`,
and passes every response through the licence gate. MCP parity returns the same chain. It does
not yet prove the signed-out handoff, the watch UI, the 20-chain side-by-side, both-seat tasks,
the shared-D1 restore audit (R41), a remote migration, or a deploy. Do not call M1 live until
those pass. Full `typecheck:app` is red on the unrelated `policy-file.tsx`.

## Data contracts

1. **Identity.** One chain, keyed by solicitation. Buyer, contracting authority, and end user are
   separate fields. Queue: 16 issuer name variants and three role conflicts, where a DFO tender
   and a DND award claim the same solicitation. Use a shared GEDS organization id, not a local
   alias table.
2. **Money.** Award notices are the spine: the highest cumulative `totalContractValue` per
   contract number, across distinct contracts in the chain. Never add contract history or
   proactive disclosure. One value per chain with its basis. No total in milestone 1.
3. **Change.** Diff only when two editions exist. Marked "not in the latest import" is not
   "removed by the buyer". Our correction is labelled as ours and does not change the action.

## Decisions

**Locked**

- Same repository, distinct product path.
- Both seats, equal weight for milestone 1.
- Public read-only milestone 1. D-08 is signed by the product owner on 2026-12-04 for FIN-13,
  FIN-14, and FIN-15. Public M1 omits FIN-16 proactive rows; FIN-16 is not signed.
- In-app alerts only in milestone 1. No email digest.
- Award notices are the money spine. No totals.
- Surface: a route set inside `services/home` plus JSON/MCP in the existing API Worker. No new
  Worker. `PROCUREMENT_DB` binds to the existing `civicsignal` D1 (`8056b1a0-f858-4f89-a332-91f7f350eb7b`);
  no new database. The procurement tables stay in `procurement_*` and a corpus restore must not
  drop them. Migration 0011 applies at release, not before.
- Canonical URL: neutral `/record/{chainId}`. Do not route by buyer segment; role conflicts would
  put a DND award under `/dfo/`.
- Organization watch at department level. Branch scope is provisional.
- Recompete windows deferred until contract end dates are retained.
- Brief artifact: public unguessable id, not a signed URL.
- No reason block in milestone 1.
- Free public read. Watch, alerts, saved pursuits, organization watch, and brief creation are
  gated. The brief artifact is public.
- One chain record, two entry points: pursuit watch and organization watch, plus a dated cited
  brief. Not two products.
- DND first.
- Citations and change reasons are mandatory.
- No black-box scores and no spend totals.
- Public read-only beta authorized 2026-12-05. Deploy only after the production materializer, UI
  integration, 89 procurement tests, clean procurement validation, and the public smoke. Migration
  0011 applies at release.
- V5.3 design-partner recruitment starts now. The beta is scoped, not validated.

**Open**

- Working name and brand.
- French brief artifact: EN first, or both languages in M1.

## D-08 public-serving gate

D-08 is signed by the product owner on 2026-12-04 for FIN-13, FIN-14 and FIN-15. FIN-16 is not
signed and is private validation only. The public route must enforce the signed scope before
release. The signed record covers:

- publisher and package ids for FIN-13, FIN-14, and FIN-15, plus the consolidated history resource;
- the Open Government Licence – Canada terms, attribution, permitted use, and redistribution of
  facts;
- daily tender cadence with a last-good pointer, and the current-fiscal award source;
- bilingual coverage for titles, status, notice type, and organization names;
- PII omission: no proactive `buyer_name` or contact fields;
- correction and removal rules: "not observed in this import" is not "removed";
- a source URL and retrieval date on every page;
- a named product owner and source owner, the date, the licence version, and the exclusions,
  recorded in `LICENCE-REGISTER.md` and D-08 in `MASTER.md`.

## Release gates

- Production materializer: retained 2026-11-29 archive into `PROCUREMENT_DB`, 4,795 chains, a
  count receipt, archive sha256, a last-good pointer, and an idempotence check.
- UI integration: procurement CSS, chain and watch components, EN/FR shell.
- 89 procurement tests, slice 38/38, and clean-checkout procurement validation at the release head.
- Migration 0011 and deploy with `cf`; smoke `/en/record/{id}`, `/fr/record/{id}`, citations,
  FIN-16 absence, 404 and 503.
- Scoped exception: the protected-state and endpoints full-suite failures are unrelated and
  recorded. Do not call the full validate green.
- V5.3 external validation is open. Call the release a public beta, not a validated seat.

## Team

| Role | Owner | Session |
| --- | --- | --- |
| Chief of Staff | this session | — |
| Engineering Manager | subagent, general | `ses_dbbf167bcffeY8bCwYt8Fh4tjV` |
| Product Manager | subagent, general | `ses_dbbf167bbffeffqarUveKiOVJq` |
| UX | subagent, general | `ses_dbbf167bbffdVzHdQK8J3FwC10` |
| UI | subagent, general | `ses_dbb9cc783ffeslx03m1Pp2JCbC` |

**Model routing (2026-12-05):** EM resumed on `opencode/tinsel-alpha-free` after the inherited
model hit an empty OpenCode balance. UI resumes on `opencode/deepseek-v4.1-flash-free` (free
variant of the unavailable model). PM and UX completed under inherited models. Spawn no paid
subagent without asking the user.

The EM owns the queue, assignments, integration, review, and delivery verification. The PM owns
product taste and user acceptance. UX owns the journey, states, wording, recovery, and
accessibility. The Chief of Staff owns the brief, the locked decisions, and escalations.

## Evidence

- `docs/AURION-FRAME.md` — competitor surfaces, scorecard, mog axes.
- `docs/PIPELINE-INVENTORY.md` — FIN-13, FIN-14, FIN-15, FIN-16, REG-09, GOV-18.
- `scripts/canadabuys-procurement-links.py` — chain link statuses and version reconciliation.
- `src/web/policy-file-feed.ts` — match reasons and dismissal reasons, for M2 context.
- `docs/SOURCE-CHANGE-FEEDS.md` — correction and removal rules.
- `docs/product/procurement/VALIDATION.md` — design-partner plan and V5.3 thresholds.
- `docs/MASTER.md` — live serving state and D-08.
- `migrations/` — no procurement tables yet.

## Resume

Read this brief, then the board note for the session IDs. Continue the same EM session. Do not
re-open a locked decision without the user.
