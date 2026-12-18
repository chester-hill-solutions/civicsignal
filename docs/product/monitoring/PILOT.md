# CivicSignal monitoring pilot playbook

**Protocol only: all recruitment, intake, observations, scorecards, interviews, and continuation decisions below are future work.** This document authorizes no outreach, account creation, participant data collection, customer delivery, or production activity.

This playbook operationalizes the **M13 intake and weekly scorecard** in `docs/MONITORING-STRATEGY.md` §11. M13 remains the source of truth for measurements and substitution. Use anonymized team/file IDs in working notes. Never put real client data in this repository.

## 1. Purpose, cohort, and eligibility

Learn whether CivicSignal can reduce repeated checking for teams monitoring authorized Canadian federal public-policy files, without hiding source gaps or creating confidentiality risk. This is a learning cohort, not a representative survey or coverage guarantee.

Recruit **10 independent teams**:

| Team type | Places | Main learning question |
|---|---:|---|
| Government-relations firms | 4 | Multi-file/client boundaries, delegation, bilingual monitoring and brief handoff |
| Policy organizations or associations | 2 | Consultation, committee, regulatory and member-update routines |
| Political offices | 2 | Time-sensitive agenda, meeting, vote and handoff work |
| Specialist newsrooms | 2 | Beat discovery, primary-source verification and corrections |
| **Total** | **10** | |

Include French-first users across the cohort, not only people comfortable working in English. Record preferred working language and language used for each task; do not infer preference from organization or location.

A team is eligible when it:
- Is an independent team, not an affiliate/seat counted twice.
- Monitors at least one active federal public-policy file using public or authorized sources and can describe its ordinary routine.
- Has a participant who performs monitoring and, where possible, a colleague who receives or acts on results.
- Can identify one routine worth testing and safely use public-only or synthetic material.
- Can run alongside its current process and report misses, noise, and non-use candidly.
- Gives specific, voluntary consent under §2.

Seek variation in team size and roles, file/event type, source and language mix, frequency, incumbent tools, technical comfort, and sitting/recess exposure. Include established monitoring systems and ad hoc manual checkers; do not recruit only enthusiasts. Track unmet quotas and uncertainty. Do not silently replace declined or withdrawn teams in the enrolled denominator.

Exclude a team if participation requires confidential client/source material, bypassing security or procurement rules, or using CivicSignal as the sole monitor before the relevant source lane is qualified. Do not promise unverified coverage.

## 2. Consent and privacy ground rules

Before any future recruitment or observation, obtain informed consent for each activity, and decision-maker approval where required. Explain what will be observed, recorded, who can see it, retention/deletion, and withdrawal. Consent to participate, observe, quote anonymously, and record are separate; default to no recording and no quotation. Participation is voluntary and may be stopped without penalty.

- **No real client data in this repository:** no client names, files, notes, private search terms, contact details, raw transcripts, screenshots, exports, credentials, or identifiable observations. Even public URLs can reveal interests; use synthetic or explicitly approved public examples here.
- Keep participant keys and identifiable raw notes outside git in a location approved by the organization and participant. Use random pilot IDs in scorecards; never commit a reversible key or contact list.
- Prefer a synthetic/public example. If confidential, privileged, embargoed, personal, or client-specific material appears, stop capture, ask the participant to close/mask it, and switch to a safe example. Do not copy or paraphrase identifying facts into notes.
- Observe only the authorized monitoring task. Do not access unrelated inboxes/accounts, credentials, or tabs.
- Set and explain a retention/deletion date. Restrict raw notes to the named pilot team; delete identifiable notes on request when legally and organizationally permitted.
- On accidental disclosure: stop capture; do not copy, forward, or commit it; notify the privacy lead through the approved internal channel; record only a non-identifying incident reference; follow incident/deletion procedures before resuming.
- No pilot alert goes to a real client or public audience. Use internal, approved recipients only, opt-in, with a tested off switch. Keep existing checks until any separate, approved substitution decision.

## 3. Intake and observation script (45–60 minutes)

**Prepare:** consent form; blank timing sheet; timer; agreed language; public/synthetic example; task prompts. Do not demo CivicSignal until baseline and expected-relevant set are captured. Ask permission before screen sharing. If safe material is unavailable, use verbal walkthrough and mark behavioral evidence unknown.

| Time | Prompt / activity | Record |
|---|---|---|
| 0–5 | **Consent:** “This is about the workflow, not judging you. You can skip anything or stop. Please use public or synthetic material; we will not put client data in our notes or repository. May I observe and take anonymized timing notes? May I record?” (Default no.) Confirm preferred language, safe screen and withdrawal route. | Consent per activity; language; safe example; recording permission separately. |
| 5–12 | **Context:** “What public developments do you need to catch? Who checks, who acts, and what happens when the usual person is away? Which sources and languages matter?” | Role, team-size band, file/source/language categories, handoff and backup. |
| 12–20 | **Baseline:** “Show me yesterday’s ordinary monitoring routine, from deciding where to look through sharing or recording what matters. Think aloud; I’ll stay quiet.” Time the agreed task boundary; do not coach. | Named routine (anonymized), cadence, tool/source sequence, active minutes, completed checks by tool, result, interruptions/handoffs. |
| 20–28 | **Miss/noise/urgency:** “Without identifying a client or confidential matter, describe one consequential change that was missed or late, and one alert that was not useful. What made the first consequential? What belongs in an interruption versus a digest?” | Miss/noise category, expected action and deadline, urgency threshold, disagreement/unknown. |
| 28–40 | **Observed task:** “Using your normal process, find the latest relevant change for this file, verify it against the official source, and show what you would hand to the next person.” If an approved pilot build exists, repeat the same task after baseline. | Start/end; evidence and accuracy; handoff/owner; return to incumbent tools; confusion, audience risk, unavailable capability. |
| 40–48 | **Rule/alert preview:** “Which terms, entities, languages, exclusions, or linked proceedings would you monitor? What should interrupt you, arrive in a digest, or remain searchable?” Freeze expected-relevant set before showing results. | Safe rule outline, expected volume, relevance/noise, source/language gaps, urgency mapping. |
| 48–55 | **Continuation discovery:** “If this saved time and showed gaps honestly, what must be true to continue? Who evaluates, approves, funds, and signs? What would it replace? What price unit and limits would be understandable? What would stop a purchase?” | Buyer/user roles, process/timing, budget known/estimated/unknown, unit, objections, next evidence; no commitment implied. |
| 55–60 | **Close:** summarize neutrally; ask what is wrong or missing. Remind about withdrawal and retention. Ask separately whether participant wants a sanitized summary to correct. | Corrections, follow-up preference, unknowns, withdrawal/retention reminder. |

Keep baseline boundary identical in follow-up. Distinguish observed behavior, contemporaneous logs, recalled estimates, and opinion. Record assistance and interruptions. If time is short, never omit consent or baseline; mark skipped material unknown.

## 4. Baseline routine and time capture

Before any product walkthrough, identify one **named routine** the participant might voluntarily retire (e.g., a recurring manual check of a named public source for a named file). Record a neutral routine ID, normal cadence, performer/backup role, required response window, tools, source/language coverage, and participant confirmation. A trial is not retirement.

During the baseline week, log each routine instance:
- Date/week and sitting/recess context; routine ID; eligible check expected and completed.
- Tool/source category and language; active minutes; completed checks by tool.
- Relevant official events found; whether timely for the agreed task; useful result; any critical miss.
- Handoff, duplicate check, incumbent-tool return, and whether the named routine resumed.
- Evidence basis: observed, logged contemporaneously, or recalled.

Use the same task boundary and capture method in follow-up. Pair baseline/follow-up **minutes per matched task for each team first**, then report the median percentage reduction across measurable teams. Label different task mix and sitting/recess context. Missing entries are unknown, not zero. Do not impute time saved.

## 5. Agreed urgency taxonomy

Classify by required action/time sensitivity, not a keyword or model score. Agree examples **before** CivicSignal results are shown. The same event can have different urgency for different teams. This routes delivery; it does not define factual importance.

| Level | Meaning | Default handling to agree |
|---|---|---|
| **U1 Interrupt / critical** | Waiting for the next digest could plausibly cause a missed deadline, meeting, vote, response window, or other named consequential action. | Opt-in immediate alert only for qualified source/lane; named recipient + backup; show evidence, source-stated time/timezone, uncertainty and delivery status. |
| **U2 Same-day action** | Same-day review or handoff needed; immediate interruption not justified. | Same-day queue or agreed afternoon handoff; name action/owner. |
| **U3 Digest / routine review** | Relevant but no agreed same-day action. | Scheduled digest/inbox; group related updates and preserve source/revision. |
| **U4 Record / no push** | Context, low-confidence suggestion, duplicate translation, or useful-to-search item without current action. | Search/history only; explain uncertainty where shown. |

For U1/U2 record classifier/decision owner, expected action, latest useful arrival, recipient/backup, quiet-hours behavior, and fallback for late/unavailable source. Never turn an unverified date or inferred legal consequence into U1. Unclear urgency/deadline is **unknown**, not silently downgraded or invented. Track false urgency and critical misses separately.

## 6. Weekly scorecard: M13 measures, denominators, and unknowns

Use M13’s measures, not a replacement metric. Keep one row per team/week, plus roll-up; label sitting/recess. The enrolled cohort denominator remains **10**. Include withdrawals and unknowns, not just active users.

| Measure from M13 | Numerator / denominator and rule | Unknown handling |
|---|---|---|
| Eligible working days | Days expected for the routine / calendar working days, annotated for holidays, leave, sitting/recess and agreed non-operating days; retain raw eligible-day count. | Unconfirmed schedule = unknown; do not assume five. |
| Completed checks by tool | Completed routine checks / eligible checks scheduled for that tool; show each incumbent and CivicSignal separately. | Missing log = unknown, not failure or zero. Distinguish not used, unavailable, not reported. |
| Median minutes per matched task | Per-team median active minutes for comparable baseline/follow-up tasks; show task count and observed/logged/recalled basis. | No matched task/timing = unmeasured; no imputation. |
| Relevant official events | Count of independently identified relevant developments for the pre-agreed file/source window. | No independent audit or incomplete source inventory = unknown denominator, not “none.” |
| Timely matches | Relevant events reaching correct file/person within agreed useful window / relevant events with independently established expected window. Show late matches separately. | Unknown official-availability time or incomplete ground truth makes affected cases unknown. |
| Useful / total alerts | Alerts participant judges useful for agreed task / all alerts delivered in period. Include channel/urgency; unopened is not automatically useless. | No alerts = unmeasured, not 100%; unrated remains visible, not assumed useful. |
| Critical misses | Count of independently confirmed U1-equivalent events missed, late, misrouted, or unsupported. | Incomplete audit = “unknown/partial,” never zero misses. |
| Named routine resumed | Yes/no/unknown whether exact named incumbent routine was performed that week; evidence/reason. | No observation/log = unknown, not “not resumed.” |
| Four-week substitution | Confirm only after **four consecutive eligible weeks of voluntary CivicSignal use without the named duplicate routine**, per M13. Record each week and routine ID. | Unknown week means continuity unconfirmed; resumption resets consecutive count. |
| Adoption | Teams meeting substitution / **10 enrolled teams**. Show confirmed, not-yet-eligible, withdrawn, unknown; counts must reconcile to 10. | Withdrawals remain in denominator and show last observed state. |
| Paired time reduction | Per team `(baseline minutes - follow-up minutes) / baseline minutes`; then median across measurable teams. Show paired minutes and measurable count. | Zero baseline, unmatched task, or absent timing = unmeasured; report measurable teams `/10`. |
| Continuation funnel | Counts over **10 enrolled** separately for verbal interest, procurement process, signed agreement, and payment. | Unanswered/unresolved = unknown; do not collapse stages. |

Each weekly report shows week dates; sitting/recess; enrolled `10`; active/not-started/withdrawn/unknown counts; every raw numerator, denominator and count; data completeness; audited source/language/family breakdown; critical misses; and changes from prior week. Zero denominator: **unmeasured (0/n)**. Incomplete ground truth: **unknown/partial**, with affected scope. Report each miss and withdrawal even if aggregate looks favorable. This is a learning record, not a release gate or an external claim.

## 7. Drop-out, pause, and withdrawal

Participation may be stopped or paused without justification or penalty.

1. Acknowledge through the approved contact route; stop observation, reminders and pilot delivery. Disable access/delivery only through the approved process and with authorization.
2. Ask only whether they want identifiable notes deleted or retained under the previously explained terms. Do not pressure them to finish or explain.
3. Apply consented retention/deletion terms; remove identifiable notes and operational key when requested and permitted. Keep only the minimum non-identifying withdrawal status needed for honest denominators, if permitted.
4. Record a volunteered reason only if consented, in a broad category (time, fit, privacy, procurement, technical barrier, unknown). Do not score withdrawal as negative feedback.
5. Keep the team in the enrolled denominator of 10; later measures are **withdrawn / not observed**, not zero. A future replacement is a new enrollment and does not erase the original record.
6. A pause creates unknown weeks and breaks confirmable consecutive substitution. Restart the four-week run only on voluntary resumption with the named routine still retired.

## 8. Procurement and priced-continuation interview

After the agreed evaluation period, including a quiet period if feasible, distinguish user enthusiasm from purchase authority. Establish price hypotheses from existing spend and sustainable cost before interviewing. Do not improvise a quote, promise coverage/security/features, or imply commitment.

Suggested 20–30 minute guide:
1. “What would you keep, change or stop? What did you still verify elsewhere?”
2. “Was the named routine retired for four consecutive eligible weeks? If not, what prevented it?”
3. “Which coverage, language, freshness, evidence, correction, access, support or export commitments are mandatory?”
4. “Who uses, sponsors, funds, reviews security/privacy, procures and signs? What are the steps and typical timing?”
5. “What budget line or existing tool/routine could fund this? Is spend known, estimated or unknown? Please don’t share confidential contract terms.”
6. “Which unit is understandable: team, monitored file, seat, or another? What limits make cost predictable?”
7. If an approved hypothesis exists, present its price and scope exactly: “At this price and scope, would you decline, need a change, start procurement, or authorize continuation? What is the next concrete step?” Otherwise do not present a price.
8. “What evidence is needed before signing? What could prevent renewal even if it works?”
9. Restate that verbal interest is not purchase/commitment; ask separately before using an anonymized quote.

Record price/scope version, respondent role (not name here), budget known/estimated/unknown, approval roles/process/timing, objections/evidence required, next step, and separate stage: **verbal interest / procurement process / signed / paid / unknown**. Keep identifying procurement details outside this repo.

## 9. First two weeks: future-work checklist

“Day” means a working day after authorization and participant consent. This checklist is not evidence that any recruitment or observation happened.

| Day | Future action | Completion evidence |
|---|---|---|
| 1 | Confirm owner, consent/retention, approved note location, withdrawal route, privacy process; freeze quotas and eligibility/diversity log. | Approved protocol and blank templates; no participant data in repo. |
| 2 | Prepare participant description, consent, baseline/timing sheet, urgency worksheet, safe examples and withdrawal process. | Materials reviewed; no outreach unless separately authorized. |
| 3 | If authorized, start category-specific recruitment and French-first inclusion; screen only necessary eligibility information. | Quota gaps/status; no slot counted until consent. |
| 4 | Continue authorized screening; verify team independence and role mix; offer French-first materials. | Category counts and unresolved gaps; operational details kept outside repo. |
| 5 | Schedule consented sessions in chosen language using safe examples; request no client records or credentials. | Consent/logistics confirmed outside repo. |
| 6 | Run first intake(s): consent, baseline first, freeze expected-relevant set and urgency before any product output. | Anonymized notes with evidence type and unknowns. |
| 7 | Continue intake; participant confirms routine, frequency, task boundary, source/language scope and U1–U4. | Confirmed baseline/worksheet or explicit unknowns. |
| 8 | Review per-team access/recipient boundaries; preview-only unless separate gates approve delivery. | Readiness/permission checklist; no external/client delivery. |
| 9 | Begin follow-up logging only for consented teams with approved setup; retain incumbent checks; reconcile against official evidence. | Scorecard row with denominators and unknowns; no substitution claim. |
| 10 | Weekly review of gaps, noise, misses, timing completeness and burden; mark sitting/recess. | Scorecard + issue list; critical miss escalated internally. |
| 11 | Continue ordinary use/logging; never prompt users to stop incumbent checks. | Completed checks/timing or explicit unknown. |
| 12 | Recheck language parity, handoff/backup and urgency routing; invite correction of anonymized notes. | Correction/delivery disposition; no private content copied. |
| 13 | Update relevant-event audit where authorized; distinguish no event from no audit. | Event denominator complete, partial, or unknown. |
| 14 | Review consent/retention/withdrawal; summarize learnings and claims still unsupported; continue only with consent. | Counts reconcile to 10; no premature four-week or pricing conclusion. |

## 10. Five core pilot instruments

Completed identifiable records belong only in the approved location outside this repository. Keep these templates blank or use synthetic examples.

### 1 — Eligibility and consent register
`Pilot ID T__` · category and quota (4/2/2/2) · independent team confirmed yes/no/unknown · eligibility pending/eligible/ineligible · reason category · preferred language/French-first · role mix · diversity dimensions (team size, routine frequency, source mix, sitting/recess, tool maturity, technical comfort) · consent separately for participation/observation/quote/recording · safe example · retention and withdrawal explained · status (screened/consented/declined/withdrawn/unknown) · cohort tally (`GR __/4; policy __/2; office __/2; newsroom __/2; total __/10; French-first __`) · non-identifying gap/unknown.

### 2 — Intake, observation, baseline timing sheet
`Pilot ID` · session/week/language/sitting-recess · consent/safe example · routine ID and neutral description · cadence/eligible days · performer/recipient/backup roles · source/language categories · tool order · task boundary · evidence basis (observed/logged/recalled) · checks per tool · active minutes · relevant event/evidence · timely yes/no/unknown · handoff/duplicate/incumbent return · miss/noise categories · accuracy/audience risk/capability gap · corrections/unknowns.

### 3 — Urgency and monitoring-rule worksheet
`Pilot ID` · synthetic/non-identifying file alias · source types/languages · terms/entities/aliases/exclusions (safe values only) · expected volume known/estimated/unknown · event class · agreed U1/U2/U3/U4/unknown · reason/action · useful arrival/deadline/timezone or unknown · recipient role/backup/quiet hours · evidence required · unavailable-source fallback · frozen before results yes/no · disagreement/history.

### 4 — Weekly M13 scorecard
`Pilot ID/week/sitting-recess/status` · eligible days `completed/expected` · checks per tool `completed/eligible` · baseline and follow-up median matched-task minutes plus `n`/evidence basis · relevant-event count and audit completeness · timely matches `n/d`, late, unknown windows · useful/total alerts, unrated, no-alert flag · critical misses/audit scope · named routine resumed yes/no/unknown · substitution week `__/4` or unknown · cohort tally `confirmed/not yet eligible/withdrawn/unknown` summing to 10 · paired reduction/measurable teams `__/10` · continuation funnel verbal/procurement/signed/paid each `__/10` · gaps/actions · zero-denominator and partial labels.

### 5 — Continuation, procurement, and withdrawal record
`Pilot ID` · period and discussion consent · use/substitution status · approved price/scope version or none · buyer/user/sponsor/security/procurement/signatory roles · budget known/estimated/unknown · process/timing · required evidence/coverage/support · pricing unit/limits · objections · response stage (decline/change/verbal/procurement/signed/paid/unknown) · next step · withdrawal/pause and stop/deletion actions · no identifying/client data confirmed.

## 11. Reporting discipline

A report states cohort makeup, period, source/language scope, sitting/recess exposure, missingness and withdrawals before interpretation. Separate observed facts, participant reports and unknowns. Put each numerator next to its denominator. Small-cohort learning does not establish market demand or rare-event reliability.

Do not claim substitution before four consecutive eligible weeks without the named routine; a critical-miss rate without a complete independent event denominator; usefulness from an opened alert; procurement from verbal interest; or complete monitoring from a quiet feed. Recruitment, observation, pricing tests and continuation decisions remain future work until separately authorized.
