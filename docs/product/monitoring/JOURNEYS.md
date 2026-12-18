# CivicSignal primary user journeys

**Status:** product map, 16 December 2026. Separates routes that exist today from the target monitoring experience.
**Basis:** current routes in `services/home/app/routes.ts`, the code-based evaluation, [MONITORING-STRATEGY.md](../../MONITORING-STRATEGY.md) and [EXPERIENCE.md](EXPERIENCE.md).
**Boundaries:** local product map only. No hosted data, source qualification, notifications, external publishing or pilot results are claimed.

## 1. Primary actors and jobs

| Actor | Core job | Success signal |
|---|---|---|
| Government relations account lead | Watch several clients, triage relevant changes and get reviewed updates to colleagues or clients | Never misses a client change, never leaks one client into another, hands off with clear ownership |
| Policy analyst | Follow a policy question across legislation, committees, Gazette and evidence; produce defensible briefs | Can trace every claim to a source revision and see what changed |
| Political staffer | Track committee meetings, votes, bills and statements during a sitting day | Finds the right change fast, knows the deadline, and can act from a phone |
| Specialist journalist | Follow a narrow beat for obscure revisions, quotes and primary documents | Finds primary material early, compares versions and shares a source-only packet |
| Workspace owner or admin | Manage membership, roles and safe configuration | Right people have right access; changes are audited; no accidental external exposure |
| Pipeline/support operator | Keep source lanes healthy and explain gaps | Can show acquisition, matching and delivery status and repair a gap |

## 2. Journey overview

```mermaid
flowchart LR
  A[Sign in] --> B[Open workspace]
  B --> C[Configure policy file]
  C --> D[Watch criteria and sources]
  D --> E[Monitoring and acquisition]
  E --> F[Morning inbox or digest preview]
  F --> G[Open evidence and compare revision]
  G --> H[Save evidence or flag]
  G --> I[Assign, resolve, handoff]
  H --> J[Prepare cited brief]
  J --> K[Review and save snapshot]
  K --> L[Share internally or publish externally]
  E --> M[Coverage and freshness check]
  M --> F
  L --> N[Correction or follow-up]
  N --> G
```

## 3. Journey map at a glance

| ID | Journey | Main actor | Entry | Current state | Target state |
|---|---|---|---|---|---|
| J1 | Configure a monitored policy file | Analyst, GR lead | `/:lang/workspaces/:workspaceId/files/setup` | Guided setup, draft, terminology and confirm exist | Bilingual terms, source coverage preview, outcome and expected cadence shown before confirmation |
| J2 | Triage the morning inbox | GR lead, analyst, staffer | `/workspaces/:workspaceId` and files | File-level feed preview, filters, flags and per-user review baseline | Cross-file personal unread inbox with groups, assignment, urgency and honest coverage |
| J3 | Investigate a change and compare revisions | Analyst, journalist | File feed / reader | Feed rows and reader sheet; some related search | Append-only timeline, before/after comparison, original language and linked corrections |
| J4 | Assign, resolve and hand off | Team member | File or inbox | Notes and flags exist; assignment and resolution do not | Member editors assign, claim, resolve and reopen with audit history |
| J5 | Check coverage and freshness | All users, operator | File feed and admin/pipeline views | Status copy being repaired; source qualification is local baseline only | Source-by-language state (verified, late, gap, unknown, not monitored), last success, processing lag |
| J6 | Opt in to urgent alerts or preview a digest | All users | Target inbox/settings | Not implemented; no scheduled delivery | Preview first, explicit opt-in, native notifications plus non-blocking toasts, quiet hours and caps |
| J7 | Prepare and save a cited brief | Analyst, GR lead, staffer | `.../files/:fileId/brief` | Brief and immutable saved briefs exist | Select evidence from inbox or timeline, separate fact/interpretation, review snapshot and correction markers |
| J8 | Share, correct and reissue | Author, owner/admin | `.../files/:fileId/briefs/:briefId`, member share route | Member-only file share links exist | Internal member shares plus externally published RBAC-gated snapshots, revocation and superseded notice |
| J9 | Manage membership and customize RBAC roles | Owner/admin | `/workspaces/:workspaceId/members` | Fixed owner/admin/member/viewer roles | Custom workspace roles and permission mappings, guarded and audited |
| J10 | Follow a niche beat | Journalist, specialist | `.../files/:fileId/watch`, reader, related search | Saved watches and live/preview retrieval exist | Durable beat history, source-only packet and traceable first-seen/official links |

## 4. J1 Configure a monitored policy file

**Goal:** Turn a client or beat question into a bounded, explainable monitoring file.
**Trigger:** New client issue, election promise, committee study, regulatory consultation or beat assignment.

| Step | Screen / route | Action | Current | Target |
|---|---|---|---|---|
| 1 | `.../files/setup` | Enter title, question, terms, exclusions | Guided setup exists; EN and FR term fields exist | Show what each language will search and mark missing language as not monitored |
| 2 | `.../files/setup` | Confirm scope and sources | Confirmation and Gazette availability checks exist | Show expected cadence, source coverage, first check time and known gaps before confirming |
| 3 | `.../files/setup` | Save and open file | File created and feed opens | Explain no all-clear until a qualified check finishes |

```mermaid
flowchart TD
  A[Start setup] --> B[Question and terms]
  B --> C{Terms in second language?}
  C -->|No| D[Show other language not monitored]
  C -->|Yes| E[Both languages configured]
  D --> F[Preview scope and sources]
  E --> F
  F --> G[Confirm file]
  G --> H[File timeline with pending check]
```

**Outcome:** A file exists with explicit scope, monitored languages and coverage expectations.
**Pain to remove:** Silent search only in interface language, no preview of coverage, and checking status inferred from document dates.

## 5. J2 Triage the morning inbox

**Goal:** Know what changed across authorized files, what needs action and what can wait.
**Trigger:** Start of workday or return after time away.

| Step | Screen / component | Action | Current | Target |
|---|---|---|---|---|
| 1 | Workspace home or inbox | Open default unread/actionable view | Workspace home and file feeds exist separately | One personal inbox across authorized files, newest material first |
| 2 | Inbox row | Read change sentence, file, source, date, first seen, match reason, owner, coverage caveat | File feed rows show record info and flags | Row exposes all decision fields without opening |
| 3 | Inbox item | Open evidence, mark read, assign, snooze or resolve | Saved flag/review per file; no durable item unread or assignment | Personal read, shared assignment and resolution independent |
| 4 | Coverage control | Inspect any gap affecting displayed files | Partial coverage notes exist; status repair in progress | Clear verified/late/gap/unknown scope; no blanket all-clear |
| 5 | Digest/urgent controls | Decide whether to opt in | None | Preview only first; explicit opt-in later |

```mermaid
flowchart LR
  A[Open inbox] --> B{Unread actionable items?}
  B -->|No| C[Show verified quiet or coverage gap]
  B -->|Yes| D[Open item]
  D --> E[Mark read]
  D --> F[Assign owner]
  D --> G[Snooze or resolve]
  D --> H[Open evidence]
  H --> I[Save to brief or flag]
```

**Outcome:** Urgent work is visible; the user knows what is unread for them and what a colleague owns.
**Pain to remove:** 20-row preview mistaken for a complete inbox, item-level triage absent, and unclear read versus responsibility.

## 6. J3 Investigate a change and compare revisions

**Goal:** Understand exactly what changed, from which authoritative source and whether it matters.
**Trigger:** A row in the inbox or file timeline looks material.

| Step | Screen / component | Action | Current | Target |
|---|---|---|---|---|
| 1 | File reader / source link | Open original source and metadata | Feed reader and official links exist | Show original wording, language, edition, URL, event time and first seen |
| 2 | Revision view | Compare before and after | Not built as durable revision history | Exact diff for provision, field or notice; state missing diff honestly |
| 3 | Revision chain | Follow correction, withdrawal or translation | Individual records only | Same development history with superseded/corrected labels and side-by-side conflicts |
| 4 | File action | Flag, add note, save evidence or link structurally | Flags, notes, evidence and links exist | Actions attach to source revision and remain in history |

```mermaid
flowchart TD
  A[Open development] --> B[Official source and cited text]
  B --> C{Previous revision exists?}
  C -->|Yes| D[Show before and after]
  C -->|No| E[Say comparison unavailable]
  D --> F{Correction or translation?}
  E --> F
  F -->|Correction| G[Keep old version and show conflict]
  F -->|Translation| H[Link translation to original, no second urgent]
  F -->|None| I[Save, flag or assign]
```

**Outcome:** A defensible explanation of what changed, with no invented history.
**Pain to remove:** No durable revision identity, no live merged timeline, and publication dates confused with check or effective dates.

## 7. J4 Assign, resolve and hand off work

**Goal:** Make one person accountable and keep handoff visible.
**Trigger:** A colleague has better coverage, a backup is needed or a response is complete.

| Step | Action | Current | Target |
|---|---|---|---|
| 1 | Assign to eligible editor | Not implemented | Any owner, admin or member who can edit the file assigns; assignee must be able to read it |
| 2 | Optionally set backup and due date | Not implemented | Show owner, backup and deadline separately from read state |
| 3 | Mark resolved or reopen | Not implemented | Shared resolution with reason; preserves event and revision history |
| 4 | Losing access | Membership controls exist | Open items return to team; former member cannot see content; history remains audited |

```mermaid
flowchart LR
  A[Item unassigned] --> B[Assign owner]
  B --> C[Owner investigates]
  C --> D{Needs handoff?}
  D -->|Yes| E[Reassign or backup]
  D -->|No| F[Resolve with outcome]
  F --> G[Reopen if new evidence arrives]
```

**Outcome:** Ownership, due date and completion are unambiguous.
**Pain to remove:** No assignment permissions or audit trail today.

## 8. J5 Check coverage and freshness

**Goal:** Distinguish quiet government from broken or incomplete monitoring.
**Trigger:** Morning check, before sending a brief, or after a suspected miss.

| Step | Screen / component | Action | Current | Target |
|---|---|---|---|---|
| 1 | File/inbox coverage summary | Read current outcome | Status uses attempted/success flags being repaired | Show source and language states against declared cadence |
| 2 | Source detail | See last attempt, last success, coverage-through, latest document, processing position | Partial notes and dates | Each timestamp separate; late/gap/unknown/not monitored explicit |
| 3 | Gap explanation | Identify missing scope and expected next check | Some source notes | Named partition, affected files, recovery state and action |
| 4 | Operator recovery | Mark degraded, replay, reconcile, notify users | Local qualification baseline only | Audited runbook and visible recovery interval |

```mermaid
flowchart LR
  A[Coverage summary] --> B{State}
  B -->|Verified| C[Show scope and verified-through]
  B -->|Late/Gap/Failed| D[Stop all-clear; show affected source]
  B -->|Processing delayed| E[Show acquisition current, matching behind]
  B -->|Unknown| F[Show not verified; last success separate]
  D --> G[Operator repairs and replays]
  G --> H[Reconcile and label recovered interval]
```

**Outcome:** Users can trust what the product claims and operators can explain any gap.
**Pain to remove:** Document date shown as check, no per-source cadence, no durable health ledger.

## 9. J6 Opt in to urgent alerts or preview a digest

**Goal:** Get actionable changes without noise or unexpected interruptions.
**Trigger:** User wants notifications or reviews a proposed digest.

| Step | Action | Current | Target |
|---|---|---|---|
| 1 | Open digest preview | Not implemented | Preview shows items, coverage gaps and time in local timezone; no send implied |
| 2 | Select files, hours and quiet periods | Not implemented | Explicit opt-in per recipient and file; digest remains default |
| 3 | Choose urgent event classes | Not implemented | Opt-in moved/cancelled meeting, shortened deadline and similar source-confirmed classes |
| 4 | Receive urgent item | Not implemented | Native notification only after permission plus non-blocking in-app toast; deep link to evidence |
| 5 | Handle correction | Not implemented | Correction reaches original still-authorized audience, linked to original; translation alone not repeated urgent |

```mermaid
flowchart LR
  A[Digest preview] --> B{Opt in?}
  B -->|No| C[Remain internal inbox only]
  B -->|Digest| D[Review local time and coverage]
  B -->|Urgent| E[Choose event classes and permission]
  D --> F[Future scheduled send after gates]
  E --> G[Native notification + non-blocking toast]
  G --> H[Open evidence]
  H --> I[Correct link if superseded]
```

**Outcome:** High-value changes reach the right person; no surprise sends or duplicate alerts.
**Pain to remove:** No scheduled delivery or notification service exists yet.

## 10. J7 Prepare and save a cited brief

**Goal:** Turn selected evidence into a reviewable, defensible note.
**Trigger:** Client update, committee prep or publishable story.

| Step | Screen / route | Action | Current | Target |
|---|---|---|---|---|
| 1 | File / inbox | Select source revisions into an evidence set | Save evidence, notes, flags, brief UI exist | Selection carries source revision, language, URL and span |
| 2 | `.../brief` | Draft internal note, client update or source-only packet | Deterministic and AI-assisted skeleton paths exist behind gates | Separate facts, interpretation, open questions and next action; optional reviewable AI assistance |
| 3 | `.../brief` | Review citations and audience | Brief saving exists | Uncited text marked interpretation; audience and file permissions checked |
| 4 | `.../briefs` | Save immutable snapshot | Saved briefs immutable and persisted | Show as-of time and evidence snapshot with correction state |

```mermaid
flowchart TD
  A[Select evidence] --> B[Choose audience and format]
  B --> C[Draft with citations]
  C --> D{Every fact cited?}
  D -->|No| E[Mark uncited as interpretation]
  D -->|Yes| F[Human review]
  E --> F
  F --> G[Save immutable snapshot]
```

**Outcome:** A saved note can be traced to exact sources and reviewed before sharing.
**Pain to remove:** Selection is not yet revision-aware; AI output correctness remains unmeasured.

## 11. J8 Share, correct and reissue

**Goal:** Deliver the right snapshot to the right audience, and handle later changes.
**Trigger:** Brief is reviewed, or underlying evidence is corrected.

| Step | Action | Current | Target |
|---|---|---|---|
| 1 | Share internally | Member-only file share links exist | Keep member-only previews |
| 2 | Publish externally | Not implemented | Requires explicit RBAC permission checked server-side; snapshot view only |
| 3 | Set lifetime and revoke | Existing 7/30-day share settings | Same controls; revoke immediately; access counts visible |
| 4 | Underlying source corrected | Saved briefs exist unchanged | Flag correction needed; author reviews affected claims and reissues explicitly |
| 5 | Recipient opens old link | Not applicable | Shows superseded notice, never silently rewritten content |

```mermaid
flowchart LR
  A[Reviewed brief] --> B{Internal or external?}
  B -->|Internal| C[Member-only share]
  B -->|External| D{RBAC permission?}
  D -->|No| E[Denied; owner manages role]
  D -->|Yes| F[Publish snapshot]
  F --> G[Recipient views snapshot]
  H[Source corrected] --> I[Flag brief]
  I --> J[Review affected claims]
  J --> K[Reissue with superseded notice]
```

**Outcome:** External distribution has a checkpoint, a limited lifetime and a correction trail.
**Pain to remove:** No external brief flow or RBAC permission exists; notes must never leak.

## 12. J9 Manage membership and customize RBAC roles

**Goal:** Give each person the right capabilities without code changes.
**Trigger:** New team member, client separation, role change or offboarding.

| Step | Screen / route | Action | Current | Target |
|---|---|---|---|---|
| 1 | `/workspaces/:workspaceId/members` | Invite or change member | Membership and owner/admin/member/viewer roles exist | Same plus custom role assignment |
| 2 | Role settings | Create or edit role permissions | Fixed roles only | Authorized manager customizes permission mapping, including external brief publishing |
| 3 | Guarded save | Prevent self-escalation and last-owner removal | Workspace role policy exists | Server checks permission on every action; audit role changes |
| 4 | Offboarding | Remove access | Membership removal exists | Open assignments return to team; existing links governed by revocation policy |

```mermaid
flowchart TD
  A[Manage members] --> B{Need custom capability?}
  B -->|No| C[Assign standard role]
  B -->|Yes| D[Edit or create role]
  D --> E{Allowed to manage?}
  E -->|No| F[Denied unchanged]
  E -->|Yes| G[Save guarded mapping and audit]
  G --> H[Permission takes effect server-side]
```

**Outcome:** Custom roles are safe, explicit and auditable.
**Pain to remove:** Fixed roles and hardcoded checks; customizable RBAC not built yet.

## 13. J10 Follow a niche beat

**Goal:** Let a specialist catch an obscure revision or primary document before it becomes news.
**Trigger:** A narrow beat watch on one institution, instrument, program or public office.

| Step | Screen / route | Action | Current | Target |
|---|---|---|---|---|
| 1 | `.../files/:fileId/watch` or reader | Follow a provision or term | Saved watches and related search preview exist | Follow entity, instrument, study or person with explicit bilingual aliases |
| 2 | File timeline | Find new revision or first mention | Records shown when retrieved | Revision history with first seen, original text and source link |
| 3 | Brief | Build source-only packet | Brief exists | Exclude private leads, preserve quote context and source-only audience |
| 4 | Share | Send to editor or authorized audience | Member-only share | RBAC external snapshot, correction notice |

**Outcome:** Early discovery of primary material with reproducible citations.
**Pain to remove:** No durable timeline, no reliable alert of obscure revisions and no source-only packet template yet.

## 14. Priority user stories from journey gaps

| Priority | Story | Journey | Gap to close |
|---|---|---|---|
| Must | As an analyst, I want truthful check status and last success per source so I can distinguish quiet from broken | J1, J5 | M01 correction and source-specific freshness |
| Must | As an English-speaking GR lead, I want French-only changes discovered or explicitly marked unmonitored so I do not miss them | J1, J2 | M03 question-only decision plus configured bilingual terms |
| Must | As a team analyst, I want durable item-level unread and a revision timeline so handoff does not lose work | J2, J3, J4 | M04–M05 durable history and per-user positions |
| Must | As a workspace manager, I want independent tenant retrieval and customizable RBAC so teams can safely scale | J8, J9 | M02 and RBAC permission model |
| Should | As a political staffer, I want assignment with backup and due date so someone owns the response | J4 | Assignment, resolution, audit |
| Should | As a policy analyst, I want reviewed cited briefs flagged when sources change so I do not reissue stale facts | J7, J8 | Revision-linked brief corrections |
| Should | As a user, I want preview-only digests and opt-in toast/native alerts so I control interruptions | J6 | M09 preview and permissioned notifications |
| Should | As a specialist journalist, I want obscure revisions with exact before/after text and original language | J3, J10 | Revision diff and source-only packet |
| Could | As an operator, I want a coverage health board and replay runbook so gaps are explained and recovered | J5 | M11 operations surface |

## 15. Current route anchors

| Surface | Route |
|---|---|
| Workspace home | `/:lang/workspaces/:workspaceId` |
| Policy files | `/:lang/workspaces/:workspaceId/files` |
| File setup | `/:lang/workspaces/:workspaceId/files/setup` |
| File feed and reader | `/:lang/workspaces/:workspaceId/files/:fileId` |
| File watch and Gazette | `.../watch`, `.../gazette` |
| Brief and saved briefs | `.../brief`, `.../briefs`, `.../briefs/:briefId` |
| Member-only share | `/:lang/workspaces/share/:token` |
| Members | `/:lang/workspaces/:workspaceId/members` |
| Source records and library | `.../sources`, `.../records`, `.../briefings`, `.../watchlist` |
| Calendar and live | `.../calendar`, `.../live` |
