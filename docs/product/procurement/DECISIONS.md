# Procurement M1 — decision memo

**Status:** recommendations for the Chief of Staff and user, 2026-12-04.
**Authority:** `BRIEF.md` locked decisions. This memo does not reopen them; it records the
engineering choices inside them and the few decisions that remain open.

## Summary

| # | Decision | Recommendation | Status |
| --- | --- | --- | --- |
| D1 | Per-chain money spine | Award notices, highest cumulative value per contract, no cross-source sum | Locked by brief; implement |
| D2 | Identity model | Chain keyed by solicitation; buyer / contracting authority / end user separate; shared GEDS org id | Recommend; 3 conflicts stay visible |
| D3 | M1 surface | Public page in `services/home`; JSON/MCP in the existing API Worker; no new Worker; neutral `/record/` URL | Locked by brief; implement |
| D4 | Reason block | Excluded from M1; M2 with a precision gate | Locked by brief; recorded for scope |
| D5 | Access model | Free public record; watch, in-app alerts, organization watch, brief creation gated; published brief public; no email | Locked by brief; implement |
| D6 | Action verdict | Yes/no/not-yet/caution with date, action type and citation; ACAN challenge = publication + 7 days | Recommend |
| D7 | Context precision (M2) | Zero wrong links in a 20-link hand audit; publish reason; dismissals remove | Recommend for M2 |
| D8 | Diff-unavailable | Explicit state; never invent a diff | Locked by brief; implement |
| D9 | Spend totals | None in M1; per-chain value and basis only | Locked by brief |
| D10 | Two seats | One chain, two watch scopes, one brief; watch view is the default home; in-app only | Locked by brief |
| D11 | Licence enforcement | Procurement policy entry plus test before the public route ships; FIN-13/14/15 signed, FIN-16 excluded | Release task V5.6 |
| D12 | Second organization | Accept `org:dnd` and `org:pspc` in the hosted refresh; PSPC proactive `owner_org` read from the live CSV | Recommend; implement |

## D1 — Money spine: award notices

**Recommendation.** The canonical per-chain award value comes from **CanadaBuys award notices**.
For each `contractNumber`, take the highest published cumulative `totalContractValue`; add across
distinct contracts in the chain; keep each currency separate. Do not add contract history or
proactive disclosure. Do not publish a portfolio or organization total.

**Why.**

- The consolidated contract-history export contains **0 DND contracts for the 688 DND award
  notices**. Its issuer is PSPC, not DND. Using it as the DND spine would either empty the page or
  misattribute the buyer.
- Award notices cover 1,235 DND-involved award rows and 501 chains with a value in the retained
  replay.
- The dictionary defines `contractAmount` as the awarded contract value including taxes and
  `totalContractValue` as the cumulative value from award to present. The cumulative field is the
  defensible per-chain display value.
- Award rows can share a contract number (9 DND chains have 2–9 rows for one solicitation). Taking
  the highest cumulative value per contract avoids double counting when the extract cannot
  distinguish suppliers.
- Proactive disclosure is a separate contract-level view. It matches 82 of 551 DND award
  solicitations by procurement id and 925 rows in the DND population. It is useful, but it is not
  the same object and must not be summed.

**Consequences.**

- Proactive disclosure is FIN-16, which is not signed. It stays in private validation only and is
  omitted from the public page, its coverage, its embedded chain and its citations.
- The page states the rule and the basis beside the number.
- Chains with no priced award show no value; they do not show zero.
- Non-CAD awards stay in USD/EUR/GBP and are never converted.
- Contract history is labelled `outside-inventory` or `partial`, never “complete”.
- The one outstanding version difference (`EN966-140305/265/ZF`) remains a contract-history
  completeness issue, not a money-spine blocker.

**Alternative rejected.** Consolidated history as the spine: it would not serve DND in this
replay, and its issuer is the contracting authority, not the buyer.

## D2 — Identity: three roles, one chain, shared organization id

**Recommendation.**

- Chain id is `pchain:<normalized solicitation>`. The issuer is **not** part of the chain key.
- Keep three separate role fields: `buyer`, `contracting-authority`, `end-user`.
- `contracting-authority` comes from the published contracting entity on the notice/award.
- `end-user` comes from the published end-user field (current-fiscal raw CSV).
- `buyer` is derived only when an end user is published; otherwise it is null and the page says
  “not stated”. Do not infer the buyer from the contracting authority.
- Resolve organizations through the shared GEDS organization id. Do not add a local alias table.
- The 16 name variants are 7 organization groups. The 3 “conflicts” are role claims
  (DFO tender vs DND award; DND/CCG joint requirements). Show both; do not pick a winner.

**Why.** PSPC contracts for DND. Collapsing the roles hides the party that signs, the party that
uses, and the party that needs. The DFO/DND rows are the proof: the tender says DFO, the award says
DND, and the title names the Coast Guard. A single “issuer” field would be wrong in every direction.

**Consequences.**

- The Who block is three labelled rows, each cited; `Not stated in the notice` when absent.
- The DND list matches any role and tells the user which role matched.
- A conflict is admitted, not resolved. The action verdict keeps the date and adds “verify the
  contracting authority”.
- Supplier identity is out of M1; the award extract does not retain supplier names.

**Open.** The shared GEDS crosswalk must carry the 7 groups before production. The fixture
crosswalk is provisional and must be replaced, not copied.

## D3 — M1 surface: home route set plus existing API Worker

**Recommendation.**

- Public chain page and public brief: new routes in `services/home`, outside the workspace auth
  middleware.
- Gated watch, organization watch and brief creation: same home app, existing auth and membership.
- Public JSON/MCP: a new route in the existing `civicsignal` API Worker, sharing
  `src/procurement/chain.ts`.
- One new D1 binding, `PROCUREMENT_DB`, in `services/home/wrangler.jsonc`.
- No new Worker.

**Why.** The home app already has the auth, sign-in returnTo, UI shell, accessibility patterns and
gated workspace membership. A public record does not need the API Worker's metering, but agents do
need the existing API/MCP surface. A new Worker would duplicate auth and the UI shell for one page.

**Consequences.**

- The public route must be mounted before/outside the workspace gate; a signed-out request is 200,
  not 302.
- No per-user content in the public page; cache it briefly.
- The API Worker returns the same `chainId`, action verdict, changes and citations as the page.
- D-08 is signed for FIN-13/14/15 on 2026-12-04. FIN-16 is not signed and is excluded from the
  public route. If a release gate fails, the fallback is the same route set behind workspace auth
  (private pilot). That fails the M1 acceptance; it is a fallback, not a substitute.
- The public URL is `/{lang}/record/{chainId}`. No buyer segment, so a DFO-tender/DND-award chain
  is not filed under `/dfo/`.

## D4 — No reason block in M1

**Recommendation.** M1 has no ACAN justification, planned-procurement, funding, committee,
Hansard or statute block. The ACAN **challenge deadline** stays as an action window. The reason
work is M2.

**Why.** The brief locks it. The reason layer is where a wrong link is worse than no link. It needs
served sources, identifier links and a precision audit. Shipping it beside the change layer would
delay the public release and blur the wedge.

**Consequences.**

- `chainPageSchema` has no `context`, `why` or `reason` field.
- The action verdict for an ACAN says “challenge by …”; it does not state the justification.
- M2 owns the context join and the 20-link audit.

## D5 — Free public read, gated habit

**Recommendation.** The chain, citations, anchors and published brief are public and free. Watch,
in-app alerts, organization watch and brief creation require an account. There is no email digest
in M1. Human reads are not metered. The published brief artifact is public.

**Why.** The record is the wedge; the habit is the product. Gating the record would lose the
forwarded-citation distribution. Metering humans would make the public proof unreadable.

**Consequences.**

- `access` on the page: `record: public`, `metering: none`, `watch: gated`, `alerts: gated`,
  `organizationWatch: gated`, `briefCreation: gated`, `signInPath: /sign-in`.
- The watch dialog is the only gate on the chain page.
- The brief creation flow is gated; the resulting URL is a public unguessable id.
- API/MCP access follows the existing commercial gate; the human page does not.

## D6 — Action verdict

**Recommendation.** The verdict is `yes` / `no` / `not-yet` / `caution`, with an action type
(`bid`, `challenge`, `respond`, `recompete`, `none`), a date, a timezone caveat, a citation and
explicit caveats.

Rules:

- `yes` only when a current deadline is open: closing date, ACAN challenge window, or open RFI.
- ACAN challenge deadline = publication date + 7 calendar days. It is **derived**, because the
  export does not publish a separate challenge date. Label it as derived and cite the notice.
- `no` for cancelled, closed and awarded records.
- `caution` for an amendment arrived with no diff, a stale snapshot, or a conflicting contracting
  authority (the last keeps the affirmative date and adds a caveat).
- Never use an award date after the snapshot as an action date. Three DND awards have future
  `awardedAt` values; flag `dateAnomaly` and use the publication date for the label.
- Recompete windows are not produced in M1 because contract end dates are not retained. Awarded
  chains say `No action — awarded …`; recompete is M2.

**Why.** The page's first question is “can I still act”. A false yes is the worst failure. The
verdict must be conservative.

**Consequences.**

- Six adversarial cases must return zero false yes before release.
- The page shows the snapshot date in a caveat when the data is stale.
- A future award date is flagged, not silently displayed as the action date.

## D7 — Context precision (M2)

**Recommendation.** Do not publish a policy/context link in M2 unless:

- the source is served and cited;
- the link has a visible reason (`term` or `study-link`) and a dismissal path
  (`off-topic`, `term-ambiguity`, `wrong-subject`);
- a hand audit of 20 links finds **zero wrong links**. Precision beats recall. If the audit finds
  one wrong link, fix the rule or drop the link.

Do not ship term-only links in M1. Do not use an LLM summary as the justification.

**Why.** The context join is the only place a wrong link is worse than no link. A single bad
committee or Hansard link destroys the “proof” promise.

**Consequences.** M2 has its own gate and migration. The feed's match/dismissal grammar is reused
there, not in M1.

## D8 — Diff-unavailable state

**Recommendation.** If a new edition exists but no comparable field changed, the chain is
`amendment-arrived-diff-unavailable`. The page says: “An amendment arrived. We can’t show what
changed yet. Read the official amendment before you act.” It does not fabricate a diff or hide the
edition.

**Why.** The brief requires it. A missing diff is a data state, not a reason to guess.

**Consequences.** The action verdict becomes `caution` when the chain is otherwise actionable.
The timeline still shows the edition and its citation.

## D9 — No spend totals

**Recommendation.** No portfolio, organization or DND total in M1. One per-chain value with its
basis and currency. Proactive disclosure is private validation only, not a public view.

**Why.** The three sources overlap. A total would be a number we cannot defend. The brief locks it.

**Consequences.** The list shows `$4.8M award` or `$4.2M est.` with the basis; never a DND
aggregate. The organization watch has counts, not spend.

## D10 — Two seats, one record

**Recommendation.** Build one chain, one watch model with two scopes (pursuit and organization),
and one dated cited brief. The capture flow leads; the GR flow is the same record plus the
organization watch and brief. Do not build two products or split navigation.

**Why.** The brief locks it. The two seats answer different questions from the same evidence.

**Consequences.**

- `chainId`, citations and diff are identical in pursuit watch, organization watch and brief.
- The watch view is the default home after sign-in: a since-last-visit ledger, an unread count and
  a `Reviewed` action that resets the baseline.
- Pursuit watch sorts by what needs action today; organization watch defaults to this week.
- Alerts are in-app only. No email digest, no external trigger; the week-two habit gate checks
  whether users return without one.
- In-app only is a habit bet. The week-two gate W3.6 and review latency (80% of watched changes
  opened within one business day; visits on 4 of 5 weekdays for three weeks) decide whether to
  widen.
- The brief selects 3–10 chains and copies their citations; it does not re-key them.
- Both seats must complete their tasks on the same record in user testing.

## D11 — Licence enforcement on the public procurement route

**Recommendation.** Before the public route ships, add a procurement policy entry and a test in the
same pattern as `src/corpora/policies.ts` and `test/licensing.test.ts`. The policy declares FIN-13,
FIN-14 and FIN-15 as the signed open scope; FIN-16 is private/excluded. The route must emit through
the policy boundary, so it cannot return a source it has no right to redistribute.

**Why.** The licence register is the written fact; the policy is the enforcement point. The
register says the procurement enforcement point is not written yet. A public route without it
would depend on convention.

**Consequences.**

- V5.6 is a release gate, not a documentation task.
- The test fails if a public procurement response carries FIN-16, lacks attribution, or lacks a
  retrieval date.
- The policy entry and the register change together.

## D12 — Second organization: PSPC joins DND in the hosted refresh

**Recommendation.** The hosted procurement refresh builds chains for
`org:dnd` and `org:pspc`. The accepted set is explicit
(`ACCEPTED_ORG_IDS` in services/procurement-refresh/consolidate.ts): being
resolvable in the CROSSWALK does not enrol an organization. Published names
are resolved through the CROSSWALK; DND keeps its legacy substring match so
its selection is unchanged. Proactive `owner_org` codes come from the live
CSV, never from a guess: `dnd-mdn` and `pwgsc-tpsgc` (observed 2026-12-09).

**Why.** PSPC issues the largest share of CanadaBuys notices: on 2026-12-09 the
2026-2027 exports held 1,499 PSPC tender rows of 4,623 and 3,722 PSPC award
rows of 5,655. Many are defence files where DND is the end user, so a DND-only
refresh under-counts the chains a DND watcher can act on. The CROSSWALK
already carried `org:pspc`, and the M1 identity model already separates
contracting authority from end user.

**Consequences.**

- PSPC-issued tenders and awards are kept even when no DND role appears;
  chains grow accordingly.
- `ssc-spc` (Shared Services Canada, `org:ssc`) and other portfolio entities
  are not PSPC for this refresh; they stay out until accepted explicitly.
- Contract history remains outside the inventory for both organizations.
- If the proactive source fails, last-good rows and their original receipt
  are retained and labelled; they are never re-dated as a fresh observation.
- Public page copy is shared; organization names come from the CROSSWALK in
  EN and FR, so no DND-specific string is added to the read model.

## Open decisions for the user / Chief of Staff

1. **Public deploy and remote migration.** The user authorizes `cf` deploy, remote D1 migration and
   route/key changes after V5.1–V5.4 and V5.6. No deploy is authorized in this session.
2. **Working name and brand.** TBD; do not ship a brand name yet.
3. **French brief artifact.** EN first, or both languages in M1. The brief lists this open.
4. **Branch-level organization watch.** Department-level DND scope is locked. Branch needs a GEDS
   branch mapping; ship it as provisional only when the data exists.
5. **Week-two habit threshold.** W3.6 uses three visits per week, unread growth and "can you email
   me?" as the stop signals. Confirm the exact threshold with the PM before the experiment.
6. **Brief artifact id.** Public unguessable id is locked; confirm whether the id is generated or
   caller-supplied before the route ships.
