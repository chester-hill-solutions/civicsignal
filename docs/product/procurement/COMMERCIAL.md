# Procurement — commercial and buyer value hypotheses

**Status:** commercial hypotheses, not validated demand or pricing (2026-12-16).
**Product state:** public DND read-only beta; external seat validation is not complete.
**Scope authority:** [`BRIEF.md`](BRIEF.md), [`VALIDATION.md`](VALIDATION.md),
[`DECISIONS.md`](DECISIONS.md), and D-08. This note does not reopen product decisions.

> **Guardrail:** this is a planning document. It authorizes no outreach, contact, account
> creation, user session, deployment, or price quote. V5.3 remains **BLOCKED**; do not schedule
> it until every blocker and prerequisite in `docs/RECONCILED-PLAN.md` §2.1 and the dated
> V5.3 scheduling decision has cleared. D-08 authorizes public serving only for FIN-13/14/15.
> FIN-16 remains excluded from public pages, claims, and commercial examples.

## Commercial thesis

The first sellable value hypothesis is not “all federal procurement intelligence.” It is a
trusted, cited change record for a DND procurement chain: help a capture team notice and verify
an actionable change, and let a BD/GR team reuse the same evidence in a dated brief. Public
records and citations are the proof and sharing surface; a paid proposition, if evidence supports
one, is the saved monitoring workflow and team coordination around that public record.

The product answers **what changed and can I still act?** It does not yet explain why the
government is buying, provide a complete supplier graph, or replace a procurement portal.
Treat those as separate future hypotheses, not current benefits.

## Buyer and daily-user jobs

| Role | Daily job / trigger | Useful outcome to test | Likely economic buyer / buying concern |
|---|---|---|---|
| **Capture / proposal lead** | Track 3–10 live pursuits; review amendments, closing changes, cancellations, ACAN challenge windows, and awards; update the compliance matrix and go/no-go inputs. Trigger: a notice or amendment changes while a bid is active. | Find the official change, understand the field-level delta and deadline, record an action, and avoid rechecking every source manually. A false “yes” or missed watched amendment is a trust failure, not a minor usability issue. | Capture director, proposal director, or VP BD. Needs evidence that it catches a consequential change, fits the existing pursuit process, and is dependable enough not to add another inbox to check. |
| **BD / government-relations lead** | Monitor DND buying across pursuits; answer “what changed this week?”; prepare internal briefings with citations. Trigger: a leadership, client, or partner asks for a current view. | Produce a dated, cited brief from the same chain records, share it with a colleague who can open the link without an account, and use it in a real meeting without rebuilding citations. | Head of GR or VP BD. Needs recurring use, defensible sourcing, clear coverage/freshness, and a reason to add the tool alongside current monitoring. |
| **Procurement analyst / bid analyst** | Reconcile tender, amendment, award, buyer, contracting authority, and end-user details; verify source documents; maintain a watch ledger or answer an internal query. Trigger: an analyst is asked to validate a chain or explain a discrepancy. | Reduce source-hopping and make provenance, version history, conflicts, and missing coverage explicit. This is a plausible daily-user / champion role, not a V5.3 replacement seat or a separately validated segment. | Capture/proposal operations, competitive intelligence, or procurement operations manager. Needs repeatable accuracy, export/share fit, and clarity on what the record does not establish. |
| **Supplier / partner** | A supplier wants to verify what was publicly posted, understand a notice or award trail, cite the official record internally, or share a public opportunity with a teaming partner. A channel partner may refer qualified suppliers or help interpret public records. | A stable, citation-rich chain with source dates and explicit gaps can support verification and handoffs. This is a **use-case hypothesis only**: current M1 does not retain supplier names in its chain extract, has no supplier pages, and does not provide a complete vendor list or supplier relationship graph. | Supplier-side BD/capture leader or partner program owner. Needs source legitimacy, safe sharing, and proof the view adds value beyond CanadaBuys or its existing paid service. A referral source is not automatically a customer or design partner. |

The economic buyer and the daily user are different people. Record buyer approval and user task
performance separately; enthusiasm from an executive does not establish that the daily workflow
is served. V5.3 tests the two specified seats (capture and GR) only.

## Vendor-list and traceability use cases

### Traceability that M1 can test

- Follow one solicitation through the editions and any linked award; inspect what changed, when,
  and which publisher record supports it.
- Check the three roles independently: buyer, contracting authority, and end user. Preserve
  conflicts rather than silently choosing one identity.
- Verify an award value against its award-notice source and displayed basis. Do not imply a
  complete contract-history match or combine award, history, and proactive-disclosure values.
- Forward a public record or cited brief so a colleague can inspect the same evidence without an
  account.
- See freshness, partial coverage, stale state, and “amendment arrived, diff unavailable” before
  acting. A citation proves where a fact came from; it does not prove that the source is complete
  or current.

### Vendor-list hypothesis, with a hard boundary

Potential future jobs include checking whether a named supplier appears in a source-supported
award record, tracing a supplier’s publicly documented contract history, or preparing a sourced
vendor shortlist for a pursuit. **M1 cannot credibly promise these jobs:** RECON.md records that
supplier names are not retained in the chain extract; there are no supplier pages, supplier
identity resolution, or complete DND contract-history links. Do not generate or market a vendor
list from incomplete names, infer supplier identity from a notice, or imply that absence means a
supplier has no government work. First establish lawful source scope, supplier-field coverage,
identity precision, disambiguation, and a useful source trail; then test this as a separate
product decision.

## Value propositions and proof metrics

These are propositions to falsify, not marketing claims. Use the existing V5.3 thresholds and
report capture and GR separately.

| Hypothesis | Evidence that would support it | Evidence that is not enough |
|---|---|---|
| **Capture: reduce the chance and cost of missing a material DND change.** | Per the frozen V5.3 protocol: ≥4/5 capture users complete ≥4/5 tasks correctly; ≥3/5 record actions on ≥3 tasks; ≥2/5 confirm a change they would have missed; median find-and-state time ≤5 minutes; ≥80% of watched changes opened and marked Reviewed within one business day; no false actionable verdict or watched amendment missed. Report task denominators, cohort dates, firms, and counterexamples. | Internal demos, page views, stated interest, a high chain count, or task completion with incorrect facts. Do not turn the sample into a market-wide time-saved or revenue claim. |
| **GR: make recurring DND brief production faster and more reusable.** | Organization watch setup ≤5 minutes; “changed this week” in ≤20 minutes with at least three cited items; 3-chain brief in ≤20 minutes with ≥90% of claims cited and zero re-keyed citations; ≥4/5 users use it in a real meeting within five business days; ≥3/5 find an unknown planned/ACAN item; logged-out colleague opens a shared brief. | Brief creation without real meeting use, citations copied manually, or a one-off demo. Do not claim policy explanation: the reason/context layer is deferred. |
| **Analyst: make discrepancies and provenance cheaper to inspect.** | In addition to V5.1’s 20-chain comparison: count time to resolve each labelled discrepancy, citation-open success, role-conflict comprehension, and cases where the explicit “not stated / not observed / outside inventory” state prevents a wrong conclusion. Define a separate protocol before testing this role. | Treating “no unexplained difference” on a fixed snapshot as proof of continuous accuracy or complete coverage. |
| **Supplier / partner: make a public record easier to verify and pass along.** | Only after a supplier data product is in scope: source-backed identity matches audited against named official records; precision, coverage, false matches, and absence-of-evidence handling measured; partner handoff completed without unsupported endorsement. | M1 chain coverage, a list assembled from partial data, or referral interest. No supplier-page or vendor-list claim is supported now. |

Cross-cutting guardrails: V5.2 must retain zero false “yes” across six adversarial chains; V5.1
must have zero unexplained discrepancies against the retained edition; any wrong watched fact,
missed watched amendment, silent issuer merge, or public FIN-16 field is a stop signal. Count
confirmed actions and verified sources, not “intelligence,” “coverage” or “accuracy” without a
defined denominator.

## Packaging and pricing hypotheses

No price is validated. Do not publish a price, quote one as tested, or infer willingness to pay
from V5.3: that gate explicitly does not decide willingness to pay or market size.

| Hypothesis | Candidate boundary | What must be learned before commitment |
|---|---|---|
| **Public read — free** | Public DND chain records, citations, anchors, visible coverage/freshness, and public brief artifacts. Human reads remain unmetered. | Does a public record earn trust and forwarding without implying completeness or Government endorsement? This is the locked M1 access model, not a freemium price experiment. |
| **Individual watch / brief — gated** | Account-required pursuit watch, in-app alerts, organization watch, and brief creation. Published brief remains public. No email digest in M1. | Which saved workflow is valuable enough to justify setup and account friction? Does in-app-only support the required repeat habit? Respect W3.6 and the V5.3 week-two stop gate; never promise email/push as current functionality. |
| **Team plan — later hypothesis** | Shared pursuit and organization watches, team handoff, and repeatable cited briefing. Potentially seat- or workspace-based; do not choose a unit yet. | Who owns budget, procurement/security approval, collaboration needs, active users, and acceptable scope? Test only after the relevant user job is served. Establish a separate WTP method and report price points as experimental, not validated. |
| **Supplier / partner / API plan — not an M1 offer** | Possible later supplier traceability or machine access, only if data rights, supplier identity, coverage, and a distinct job are proven. | Source permission and field-level coverage, licensing terms, match precision, support obligations, and whether API economics belong in this product line. Existing API/MCP commercial rules do not establish human-seat pricing. |

Avoid arbitrary dollar anchors in early discovery. First establish the current alternative, the
cost of the specific workflow, who has budget authority, and what decision changes. If a later
pricing study is approved, test packaging and price separately from the V5.3 usefulness gate.

## Discovery questions

Ask for recent behaviour and artifacts, not hypothetical enthusiasm. These are a future interview
guide, **not permission to contact anyone**.

### Capture / proposal

1. Walk through the last DND amendment you reviewed. How did it reach you, what changed, and what
   did you do next?
2. Show (with sensitive material removed) how you track active pursuits and their deadlines.
   How many are active, and who reviews amendments?
3. Tell me about a change you found late or nearly missed. What was the consequence and what
   actually caught it?
4. Which facts must be exact before you update a compliance matrix or advise go/no-go? Where do
   you verify them?
5. What would make you reject a cited change record even if it saved time? What is the acceptable
   recovery when a diff is unavailable or the snapshot is stale?
6. Who approves a monitoring tool, which budget pays, and what existing service or process would
   it have to complement or replace?

### BD / GR

1. What recurring DND briefing was last produced, for whom, and from which source documents?
2. How long did it take to assemble and verify citations? Which steps were repeated by another
   colleague?
3. What changed in the last briefing that affected a real meeting, pursuit, or recommendation?
4. Which planned or ACAN items would be useful, and what source evidence would you require before
   forwarding them?
5. What does the brief need to disclose about date, language, freshness, missing sources, and
   uncertainty to be safe to circulate?
6. Who consumes the brief, who owns the monitoring workflow, and who can approve spend?

### Analyst and supplier / partner (later, separately scoped)

1. Which exact record do you use to reconcile a tender, amendment, award, issuer, and supplier?
2. What is the minimum source trail needed for audit or handoff? What false match is unacceptable?
3. When you say “vendor list,” what decision is it for, what fields are required, and how do you
   treat an absent or ambiguous supplier match?
4. For a partner referral, who benefits, who owns the relationship, and what could be mistaken
   for endorsement or resale of government data?

## Objections and trust barriers

| Objection / barrier | Honest response and evidence required |
|---|---|
| “CanadaBuys already has the notices and alerts.” | It may be sufficient. Test the specific amendment-comparison, action, and citation workflow against the participant’s current process. Do not claim replacement without observed evidence. |
| “Can I rely on this deadline or ‘yes’?” | Show the official citation, source date, timezone caveat, derived ACAN deadline label, freshness, and conservative verdict rules. A stale record may miss a newer amendment; direct users to verify the official notice. Zero false yes is a hard safety gate, not a promise of zero errors. |
| “Are these organizations the buyer?” | Buyer, contracting authority, and end user are distinct fields. Some are not stated and some conflict; expose the conflict and cite each claim rather than infer a single buyer. |
| “Is the award/history complete? Can I see total DND spend?” | No. DND contract history does not connect for the observed award population; per-chain award values have a stated basis. No spend totals are supported. Never sum overlapping sources. |
| “Can I find a supplier / build a vendor list?” | Not in M1. Supplier names are not retained in the chain extract; there are no supplier pages or complete supplier graph. Do not imply that missing data means no supplier activity. |
| “Why can’t I get email alerts or policy context?” | M1 has in-app alerts only; email/push and the reason/context block are deferred. Record the request as a signal, not a commitment. The in-app habit bet has a stop gate. |
| “Why does this page say stale or show a gap?” | State the snapshot and last-check dates, affected source, known limitation, and official link. Never echo a competitor’s freshness claim or hide partial coverage. |
| “Is this endorsed by CanadaBuys / the Government of Canada?” | No. Attribute CanadaBuys / PSPC and the Open Government Licence – Canada as required; make no endorsement implication. Explain correction and removal semantics. |
| “Can I forward this internally?” | Public records and published brief artifacts are designed to open without an account. Test actual recipient access and explain that public URLs are not confidential workspaces. |
| “Why not use AURION / our existing paid tool?” | Ask which job and evidence it handles. Public comparison observed on 2026-12-04 is context only, not a validated competitive win. Do not claim replacement or superiority. |

## Distribution hypotheses

1. **Forwarded cited records and briefs:** the best-fit organic loop for a public evidence object.
   Measure recipient opens and subsequent useful actions, not raw shares alone.
2. **Capture / proposal and GR practitioner referrals:** warm referrals from former bid directors
   and capture consultants are in the existing V5.3 recruitment plan. Any future use must follow
   its consent, conflict, cohort, and approval rules.
3. **Industry association communities:** CADSI and AIAC member communities/events, and CANSEC
   exhibitor networks, are named in `OUTREACH.md` as possible discovery routes. They are
   hypotheses, not approved placements or endorsements.
4. **Prime supplier-development / industry liaison:** possible route to mid-tier suppliers, but
   validate referral incentives, conflict, and who owns the buying decision. Do not count the
   prime as a test user unless the protocol says it qualifies.
5. **Public web discovery:** neutral public record URLs may be discoverable and linkable. Measure
   whether qualified users arrive and complete a task before investing in SEO or content claims.
6. **LinkedIn / public events:** fallback discovery channel per `OUTREACH.md`; no scraping of
   personal data. No posting or outreach is authorized by this document.
7. **API / agent distribution:** a later route only. M1 human read is public and unmetered, while
   API/MCP uses existing commercial access rules. Do not market agent parity as a procurement
   customer outcome before a separate user-facing validation.

## Conditional 90-day validation plan

This is a sequence of evidence gates, **not a calendar booking plan**. The clock starts only when
the accountable owner authorizes the relevant step. If a gate is not clear, hold; do not compress,
substitute internal testers, or schedule around the blocker.

| Window | Work, only when authorized | Decision / evidence |
|---|---|---|
| **Days 1–30: clear prerequisites, no V5.3 sessions while blocked** | Keep V5.3 marked BLOCKED. Complete user/legal-owned consent/NDA, recording method, evidence-store plan, staging URL, participant one-pager, and authorized participant provisioning; clear the first fresh hosted receipt and freeze Appendix A chains; resolve screenshot credentials/environment. Confirm V5.1’s 20-chain comparison and V5.2’s six adversarial cases are evidenced at the required release head, and re-check the D-08 enforcement boundary. Do not contact or provision participants from this plan. | Owner records each blocker as cleared with evidence. If any blocker remains, V5.3 stays BLOCKED and no session is scheduled. FIN-16 remains absent. |
| **Days 31–60: V5.3 only after all gates clear** | With explicit owner approval, run the frozen external-only protocol in `VALIDATION.md`: ≥5 completed users per seat across ≥4 firms, target 6 firms; use its consent, tasks, timeboxes, counters, stop criteria, and evidence handling. Do not change thresholds after session one without recording both versions. No price test is folded into this gate. | Report capture and GR independently; task accuracy, action, time, review latency/habit, brief meeting use, sources checked, stop signals, and denominators. Apply immediate trust stop and seat stop. Make only the claims permitted by VALIDATION.md §6. |
| **Days 61–90: commercial follow-up only if the seat passes** | If a seat passes, obtain a separate decision to test its buyer workflow and packaging. Interview economic buyers separately from daily users; test current alternative, approval path, budget owner, team need, and packaging before price. Keep analyst and supplier/vendor-list research separate from M1 acceptance and scope. If a seat fails, stop claiming it is served and decide whether to narrow, change audience/job, or stop. | Written decision per seat: continue, change, or stop. Any future price result is labelled exploratory with method/sample; no public price or market-size claim without stronger evidence. No supplier-list offer until supplier sources, identities, rights, and traceability pass their own gates. |

### V5.3 no-schedule checklist

Before any V5.3 session may be scheduled, the accountable PM/CoS must verify the current
`docs/RECONCILED-PLAN.md` §2.1 and `docs/decisions/2026-12-07-V5.3-session-scheduling.md`;
at minimum:

- legal/ops item 9 has user-owned approval: consent/NDA arrangements, recording tool, evidence
  store, participant one-pager, French-session arrangement, and observer/scribe arrangement are
  ready;
- the preview URL is confirmed as the external staging URL; staging-only authentication is
  working; signed-out and signed-in checks pass for both seats; and the planned one-workspace-per-
  firm provisioning and account-close procedure are approved;
- both provisioning gates have cleared: a first fresh hosted receipt exists and Appendix A is
  frozen with chains verified against CanadaBuys on the morning of each session;
- V5.1 and V5.2 evidence is current at the candidate revision, and the VALIDATION.md thresholds
  have a freeze attestation; a false V5.2 “yes” blocks sessions;
- session dates, a separate buyer interview, French-capable facilitation or interpretation where
  needed, and the GR follow-up are arranged;
- screenshot credentials/environment issue is cleared; defer French sessions until the recorded
  locale leaks are fixed;
- external-only cohort and threshold freeze are preserved; internal testers are not substitutes;
- public serving still complies with D-08 and FIN-16 is absent from page, citations, coverage,
  and participant tasks.

This checklist records constraints, not evidence that they have cleared. The status in the
reconciled plan is **BLOCKED** until the owners update it with evidence.

## Procurement-specific evidence required before selling

“Selling” here means making a commercial offer or claiming the product solves the job; the
following are evidence requirements, not authorization to sell.

1. **Source rights and route boundary:** D-08 remains signed for FIN-13/14/15; the public route
   enforces that scope, attribution, source URL and retrieval date. FIN-16 and its rows, receipts,
   and coverage are not public. No PII or Government endorsement implication.
2. **Operational freshness:** a fresh hosted receipt, daily tender materialization with a last-good
   pointer, visible source-by-source freshness and recovery behaviour. The retained
   2026-11-29 snapshot was stale in the 2026-12-04 evidence; do not sell “live” or competitor-like
   freshness from that snapshot.
3. **Record correctness:** V5.1 against the retained official edition; V5.2 six adversarial cases
   with zero false yes; no unexplained discrepancies, silent role merges, fabricated diffs,
   timezone inference, or “not observed means removed” claims.
4. **Traceability in use:** citations open signed out; users can identify source, retrieval date,
   edition, value basis, role, and caveat; EN/FR availability and missing fields are clear.
5. **External usefulness:** complete V5.3 only after unblocking; meet the frozen per-seat
   thresholds; include real action and meeting-use evidence. Report cohort size, firm count, dates,
   DND-only boundary, failures, and small-sample limitation. No cross-seat averaging.
6. **Repeat workflow:** establish the watch-view habit and in-app-only result against W3.6 and the
   week-two gate. If users need an external trigger, pause and get a product decision; do not imply
   email/push exists.
7. **Buyer and commercial process:** after the usefulness gate, identify the economic buyer,
   approval/security path, budget owner, alternative, usage unit, and a separately designed
   willingness-to-pay study. User interest alone is not a purchase signal.
8. **Separate future evidence for supplier products:** supplier data rights, exact field
   availability, identity-match precision/recall with audited denominators, source-linked
   corrections, and absence/ambiguity semantics. M1 cannot satisfy this bar.

## Public context and internal source trail

- AURION public-site surfaces and competitor figures (including its reported DND 5,059 chains and
  $36.97B) were observed **2026-12-04**; attribute them to AURION and treat as dated context, not
  independently verified market facts: <https://aurion.ddc2.com/>. CivicSignal’s retained DND
  replay is 4,795 chains, not a like-for-like lifetime comparison.
- Internal evidence and constraints: [`BRIEF.md`](BRIEF.md), [`VALIDATION.md`](VALIDATION.md),
  [`DECISIONS.md`](DECISIONS.md), [`RECON.md`](RECON.md), [`OUTREACH.md`](OUTREACH.md),
  [`docs/AURION-FRAME.md`](../../AURION-FRAME.md), and procurement §2.1 in
  [`docs/RECONCILED-PLAN.md`](../../RECONCILED-PLAN.md). The reconciled plan records V5.3
  **BLOCKED** and do-not-schedule conditions; the V5.3 scheduling decision is dated 2026-12-07.

## Accountability

- **Searched:** the procurement brief, validation protocol, decisions, recon, outreach kit,
  AURION frame, and procurement section of the reconciled plan.
- **Used:** existing M1 scope, V5.3 thresholds/stop rules, D-08 rights boundary, source
  limitations, and existing discovery channels; no new dependency, data source, or feature is
  proposed as already available.
- **Not enough:** existing product documents do not establish buyer value, a served analyst or
  supplier job, willingness to pay, or validated packaging. These remain explicit hypotheses and
  require authorized evidence before claims or offers.
