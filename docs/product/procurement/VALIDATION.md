# V5.3 — Both-seat validation plan

**Status:** protocol for sign-off, 2026-12-04. Evidence lands in `VERIFICATION.md`.
**Scope:** M1, DND only, public read-only record, FIN-13/14/15, FIN-16 excluded, no reason block, in-app alerts only, free public read with gated watch.
**Gate owner:** PM. **Session lead:** not the person who built the page. **Cohort:** external only.

## 0. What this gate decides

V5.3 decides whether either seat is **served** by the M1 record and watch. It does not decide market size, willingness to pay, or whether AURION can be beaten. It is a falsification gate: five completed users per seat can kill a bad seat; they cannot prove demand.

This plan replaces the earlier V5.3 minimum of “≥2 users per seat.” The gate is **≥5 completed users per seat across ≥4 firms**, with both seats represented at each firm where possible.

**Preconditions**

- P2.1–P2.6 and W3.1–W3.4 are complete: public record, three-role block, coverage/freshness, watch view, organization watch, brief artifact, signed-out handoff.
- V5.1 (20-chain CanadaBuys side-by-side) and V5.2 (six adversarial chains) have evidence. A false “yes” in V5.2 blocks user sessions; do not let a user discover it first.
- D-08 is signed for FIN-13/14/15. No FIN-16 row, value, citation or total appears in any session.
- An external staging URL and accounts are available. If external access is not authorized, V5.3 is blocked; do not substitute internal testers.
- Thresholds in section 4 are frozen before session one. Any later change is recorded with its reason and date, and both versions are reported.

**Evidence per user:** consent; recording or notes; task timing sheet; fact-check table against official sources; counterfactual answer per task; action log; watch-event log; brief-use log. Evidence is stored with the cohort ID, not with the user's name in the public repo.

**Deferred, not tested here:** the reason/context block (committee, Hansard, funding, statute), supplier pages, spend rollups, email/push, MCP as a user-facing claim. The brief's context-panel acceptance check is not a pass/fail item in V5.3. HTTP/MCP parity is an engineering check; the user-facing read check is the public URL.

---

## 1. Design partners

### 1.1 Firm profile

- **5–10 firms; target 6** (12 users), minimum 5 firms and 5 completed users per seat.
- 50–500 employees, or a Canadian subsidiary of a prime with a local capture team.
- Has bid DND, or a PSPC defence file for DND, in the last 24 months.
- Has at least one active DND/PSPC defence pursuit at cohort start.
- Can nominate both a capture user and a GR user. At most two firms may supply only one seat; those firms count only toward that seat's five.
- Excludes current CivicSignal customers or partners, AURION/Dominion Dynamics staff, bid consultants who sell monitoring as a service (conflict), and firms with no recent DND bid.

### 1.2 Buyer and daily user, separately

| Seat | Daily user | Economic buyer | What the daily user owns | What “served” means |
|---|---|---|---|---|
| Capture | Proposal/capture lead, bid manager, or capture analyst | Capture director or VP BD | Amendment review, compliance matrix, pursuit file, go/no-go input | Finds a change, states its impact, and records an action within one business day |
| GR | GR/BD analyst or manager | Head of GR or VP BD | DND monitoring, internal briefings, citation pack | Produces a dated, cited DND brief in under 30 minutes and uses it in a real meeting without re-keying |

The buyer is not the test subject. Interview the buyer at intake and at close; do not treat buyer enthusiasm as evidence that the daily user is served.

### 1.3 Why they would care

- A missed amendment is a compliance failure, not only a missed opportunity.
- An ACAN publishes a reason, an incumbent, and a challenge window in one record.
- Awards and recompetes are visible before the next notice.
- GR briefings are citation-heavy and currently assembled by hand.
- A public, cited URL can be forwarded to a colleague without an account.

### 1.4 Recruitment path

Order: (1) two warm referrals from Ottawa capture consultants or former bid directors; (2) three CADSI members; (3) one prime supplier-development or industry-liaison contact; (4) LinkedIn and defence-association events only as fallback. Use CANSEC, CADSI and AIAC networks. Offer free cohort access and a findings briefing; no cash incentive.

---

## 2. Capture task script

**Session:** 75 minutes, think-aloud, screen and audio recorded with consent. The facilitator is not the builder. No help for the first three minutes of each task; record hesitation, do not rescue.

**Shape:** 10 min current workflow; 5 tasks × 11 min (8 min task, 3 min debrief); 10 min close.

**Chain rule:** All five tasks use real chains from FIN-13/14/15, verified against CanadaBuys on the morning of the session and frozen in Appendix A. If an event type is absent from the current DND window, use the most recent DND example within 12 months and label it historical. Never select a chain after the session starts.

| # | Event | What the user must find | What they must state | What they must do | Time |
|---|---|---|---|---|---|
| 1 | Closing-date change | Old date, new date, amendment number, official source | Whether they gained or lost days, and the new action date | Add the chain to the pursuit watch; show where the change appears; mark **Reviewed** | 8 min |
| 2 | Requirement rewrite | The changed field, the changed clause, the amendment | One sentence on what changed and whether it affects eligibility, security, or scope | Record a one-line impact note and mark **Reviewed** | 8 min |
| 3 | Withdrawal | Status, date, and whether a replacement or reissue exists | What they would do with the pursuit | Close or remove the chain from the watch | 8 min |
| 4 | ACAN challenge deadline | Incumbent, challenge deadline, justification in one sentence | Days remaining and a decision: challenge, team, or no action | Record the decision and the deadline | 8 min |
| 5 | Award | Winner, award value with its source, and the basis shown on the page | What it means for the incumbent or the next recompete | Record a go/no-go or teaming note | 8 min |

**Task notes.**

- **Award:** use the award-notice money spine. Do not expect contract history for DND; the consolidated history has no DND contracts for DND awards. The task tests the award value, its source and its basis, not history completeness.
- **Three roles:** end user is often “not stated.” The task tests whether the page labels that honestly and keeps buyer, contracting authority and end user separate. A silent merge is a trust failure.
- **Closing time:** the source has no published timezone. Do not require “ET.” The page must preserve the published local time and say the zone is not stated. A fabricated zone is a trust failure.
- **ACAN:** the challenge deadline is derived as publication + 7 calendar days unless the official notice states otherwise. The page must label it as derived. Check the official notice; a mismatch is a trust failure.
- **Withdrawal:** “not observed” is not “removed.” The task tests the visible status and date, not a vanished row.

**Per-task measures:** success (correct / partial / fail); time to find and state; every stated fact checked against the official source; confidence 1–5; action recorded yes/no; counterfactual: “In your normal workflow, would you have seen this? How long would it have taken?”; one verbatim quote. A wrong stated fact is a trust failure, not a partial success.

---

## 3. GR task script

**Session:** 45 minutes, plus a 5-business-day follow-up.

**Shape:** 5 min current briefing workflow; 5 min set up the DND organization watch; 15 min **Changed this week for DND**; 15 min 3-chain dated brief; 5 min debrief.

**Scope note:** M1 has no committee, Hansard, funding or statute reason block. Do not test or demo those links. The GR brief is procurement-native: new, changed, planned/ACAN, and awarded chains, with citations.

| # | Task | What the user must produce | Measure | Time |
|---|---|---|---|---|
| 1 | Organization watch | Follow DND; set the **This week** window; find new, changed, planned/ACAN and awarded items | Setup completed without help; items correct | 5 min |
| 2 | **Changed this week for DND** | Five bullets, at least three cited; include one planned/ACAN item | Citation coverage; at least one item they did not know; time | 15 min |
| 3 | 3-chain dated brief | Select three chains (one changed, one planned/ACAN, one award); create the brief; publish the public URL | Brief produced; ≥90% of claims cited; zero re-keyed citations; colleague opens the link logged out | 15 min |

**Follow-up within five business days.** The GR user must use the brief in a real internal meeting. Log: meeting type and audience; whether they presented from the brief; citations re-keyed (target zero); whether a colleague asked for and opened a source; one thing they would change. A brief that is produced but not used does not pass.

**Do not promise email.** If a user asks for it, record the quote and time; it is a habit-gate signal, not a feature roadmap commitment.

---

## 4. Thresholds

### 4.1 Demoable (internal only; not a user claim)

- A live DND chain opens from the public URL, logged out; title, buyer, contracting authority and closing date match CanadaBuys.
- At least one amendment diff shows a field-level change with an EN/FR citation.
- The action verdict and latest change appear before the requirement.
- The three roles are separate and cited; “not stated” appears where the source is silent.
- The award value has a source and a basis; no spend total; no FIN-16 row or value.
- Coverage and freshness are stated by source; partial and stale states are visible.
- The same chain opens from the pursuit watch and the DND organization watch with the same identity, citations and diff.
- A 3-chain dated brief opens for a logged-out colleague.
- The watch view opens on **Since your last visit**, with an unread count and a **Reviewed** action.

### 4.2 Useful (external; per seat, not averaged)

**Capture — at least 5 completed users across ≥4 firms**

- ≥4 of 5 users complete ≥4 of 5 tasks within the timebox; every stated fact is correct.
- ≥3 of 5 users record an action on ≥3 tasks.
- ≥2 of 5 users confirm a change they would have missed in their current workflow.
- Median time to find and state is ≤5 minutes across tasks.
- Review latency: ≥80% of changes on watched chains opened and marked **Reviewed** within one business day; p50 <1 business day, p90 <2.
- Watch-view visits on 4 of 5 weekdays for three weeks; dismissals do not outnumber saves.
- At least one forward per user.

**GR — at least 5 completed users across ≥4 firms**

- Organization watch set up in ≤5 minutes without help.
- **Changed this week for DND** produced in ≤20 minutes with ≥3 cited items.
- 3-chain dated brief produced in ≤20 minutes with ≥90% of claims cited and zero re-keyed citations.
- ≥4 of 5 users use the brief in a real meeting within five business days.
- ≥3 of 5 users find at least one planned/ACAN item they did not know about.
- Weekly return for three weeks; at least one colleague opens a shared link logged out.

**Both seats**

- A 10-chain side-by-side with CanadaBuys finds zero unexplained discrepancies; every difference is labelled.
- Zero silent merges of issuer-disagrees records. The three known conflicts stay visible: `cb-57-26056500`, `cb-967-15142274`, `cb-404-86136286`.
- No user says they would return to CanadaBuys or AURION for the task.
- Three chains are opened by both a capture user and a GR user in the same week.

**Review latency definition:** ingest timestamp → first opening of the diff followed by **Reviewed**, business hours ET, weekends excluded. In-app only means this is measurable from event logs; use the logs, not recollection.

### 4.3 Fails

- Any wrong closing date, award amount, or issuer on a watched chain.
- Any watched amendment the user finds first on CanadaBuys.
- More than one wrong citation in a 10-item GR audit.
- Fewer than 3 of 5 capture users complete 4 of 5 tasks.
- Fewer than 4 of 5 GR users use the brief in a real meeting.
- More than half of active users miss the week-two habit gate.
- More than half of capture users say their real pipeline is outside DND.
- No user can name a decision changed, no forward, and no brief used: that is a demo, not a product.

---

## 5. Stop criteria

### 5.1 Trust stop (immediate)

Any wrong fact on a watched chain, any missed watched amendment, any silent issuer merge, or any FIN-16 value in public M1. Stop the cohort for that chain or source, root-cause, and re-run with a fresh chain before continuing.

### 5.2 Seat stop

Capture fails its useful threshold; GR fails its useful threshold. Report each seat separately. Do not average a strong capture result with a weak GR result, or the reverse.

### 5.3 Week-two habit gate (the in-app-only bet)

- **Week 1 checkpoint:** each active user has ≥3 watch-view visits and ≥1 review action.
- **Week 2 gate:** by the end of business day 10, each active user has ≥6 visits in the last 10 business days (≥3 per week), ≥1 review action in each week, and no run of 3 or more consecutive business days without a visit during an active pursuit.
- **Stop:** if more than half of active users miss the week-two gate, the in-app-only bet is failing. Pause the cohort and test an external trigger (email or push) before recruiting more firms. This is a product decision for the user, not a facilitator judgment.

### 5.4 Scope stop

If more than half of capture users cannot complete the protocol because their real pipeline is PSPC/DFO or outside defence, DND-only is the wrong study boundary. Do not broaden M1 silently; report the boundary failure.

### 5.5 Claim stop

If no user names a decision changed, no user forwards a page, and no GR brief is used, stop claiming a seat. The product is demoable, not useful.

### 5.6 Do not recycle

After a fix, validate with a new cohort. Prior users may be re-interviewed but do not count as fresh evidence; the protocol has coached them.

---

## 6. What we may claim

| Evidence | May claim | May not claim |
|---|---|---|
| Internal testers only | “Public beta; records verified internally against official sources; demoable; data integrity checked.” | “Useful,” “validated,” “design partners,” “teams rely on it,” “beats AURION,” “policy context.” |
| External capture only | “Capture seat validated with N users at M firms; X% of watched changes reviewed within one business day; Y/5 tasks; Z confirmed missed changes.” | GR seat served; market demand; willingness to pay; all defence procurement. |
| External both seats | “Both seats validated in a small qualitative sample of N users at M firms, DND only, [dates].” | Market size; all federal procurement; policy/reason context; AURION replacement. |

**Public beta wording:** “CivicSignal Procurement is in public beta. It resolves live DND tender, amendment, ACAN, award and contract-history records to official bilingual sources and shows what changed. Coverage and freshness are stated on every page. Records have been verified internally against CanadaBuys. It has not yet been validated with external capture or GR teams.”

**Private pilot wording** (use if the public route is not yet authorized): “CivicSignal Procurement is in a private pilot with [N] Canadian defence firms. The record and change view are working; the public beta is not yet open.”

**Validated seat wording** (only after the external threshold): “Validated with [N] [seat] users at [M] Canadian defence suppliers between [dates]: [X]% of watched changes were reviewed within one business day, [Y]/5 tasks were completed correctly, and [Z] users confirmed a change they would have missed. DND only; small qualitative sample.”

Never use “validated” for internal sessions, and never call internal testers “design partners.”

---

## 7. First five design-partner conversations

Each conversation answers one question. The answer, not the enthusiasm, decides whether to advance.

| # | Who (in order) | The one question | Advance if | Stop if |
|---|---|---|---|---|
| 1 | Warm referral: capture director at a mid-tier Ottawa defence supplier | “Tell me about the last amendment you almost missed — what happened, and what would have caught it?” | A specific story with a date, a cost, and a manual workaround | “We never miss amendments; CanadaBuys email is enough” |
| 2 | Warm referral: GR/BD lead at a different firm | “What DND briefing do you have to produce, who reads it, and where do the citations come from?” | A recurring briefing with manual citation assembly | No recurring briefing; GR work is ad hoc |
| 3 | CADSI member: proposal manager | “Which five DND or PSPC defence pursuits are you tracking this quarter, and how do you know when one changes?” | Five or more tracked pursuits and manual monitoring | Fewer than three pursuits, or everything delegated to a consultant |
| 4 | Prime supplier-development or industry liaison | “Which mid-tier suppliers ask you for earlier warning on DND recompetes, and who signs off on a tool like this?” | Names three or more firms and a buyer role | “Our suppliers do not ask; we control the channel” |
| 5 | A firm that already pays for GovWin IQ or a bid consultant | “What does the paid tool give you that CanadaBuys and email do not, and what would make you add or replace it?” | A named gap we cover and a budget owner | “Free tools are enough” or “we would never replace” |

Do not ask about price in conversations 1–4. Conversation 5 is the only competitive-frame test, and it comes after the pain and the deliverable are established.

---

## Appendix A — Chain selection record

Complete before the first session; freeze. One row per task.

| Task | Chain ID | Official URL | Event date | Buyer | Contracting authority | End user | Source family | Event evidence | Verified by / at |
|---|---|---|---|---|---|---|---|---|---|
| Closing change | | | | | | | FIN-13 | | |
| Requirement rewrite | | | | | | | FIN-13 | | |
| Withdrawal | | | | | | | FIN-13 | | |
| ACAN | | | | | | | FIN-14 | | |
| Award | | | | | | | FIN-15 | | |

A chain is eligible only if the event is visible in the corpus and confirmed against the official source on the morning of the session. If the record changed overnight, use the new state and note it; do not substitute a friendlier chain.

## Appendix B — Facilitator rules

- One script across firms; no leading language; no feature tour before the tasks.
- Do not help for the first three minutes; record where the user hesitates.
- Separate “could not find” from “found but did not trust” from “found and would not act.”
- Ask the counterfactual after each task, before showing the next.
- Capture verbatim quotes; do not paraphrase them into enthusiasm.
- Lock thresholds before session one; report any change with its reason.
- Do not demo the reason block, the spend total, email/push, or FIN-16. They are not in M1.
