# CivicSignal primary user journeys

**Status:** product map updated 19 December 2026 for the Feed/Inbox/policy-file IA reductions, the monitoring-surface IA reduction pass (Policy files and setup, Saved sources, Watchlist, Gazette, policy-watch, briefings/editor/share, Calendar, Live and ParlVu) and shell/docs truth pass (18 December 2026 baseline retained). Current-state columns describe the source tree after journey waves 1–2, the S8 workflow slice, the S9 Stage 1 source×language coverage matrix slice, the M05 Stage 1 durable cross-file Inbox paging slice with personal shown-set review/Undo via migration 0030, the M15 Stage 1 unified saved-evidence list and bounded revision comparison slice, the Feed-first workspace landing and rich unified cross-file stream redesign, and the IA reduction pass (flat divider-separated Feed, triage-only Inbox canvas with Coverage details disclosure, policy-file feed/history/evidence flow with footer disclosures, and grouped workspace rail); migration-gated behavior is stated explicitly and is not a hosted deployment claim. The 16 December 2026 baseline is preserved only as marked historical context.
**Basis:** current routes in `services/home/app/routes.ts`, route loaders/actions/components, [MONITORING-STRATEGY.md](../../MONITORING-STRATEGY.md), [EXPERIENCE.md](EXPERIENCE.md) and [FRICTION.md](FRICTION.md).
**Boundaries:** local product map only. No hosted data, source qualification, scheduled delivery, external brief email delivery, pilot results, new data claims or legal-effect claims are made. Digest is preview-only; urgent alerts and notification delivery are not implemented and remain blocked; S4 proof expansion for funding evidence, publications, written questions and other source types beyond the signed D-08 consultations catalogue metadata-only scope remains not built and deferred; the S9 source×language coverage matrix Stage 1 is delivered in this source tree as additive live-preview API/UI only (optional per-language `languages.en/fr` cells, closed state and structured reason vocabulary, strict all-clear, conservative cross-file rollup, no migration, backfill or persisted coverage snapshot), while S9 Stage 2 durable per-language persistence and backfill remain deferred; the M05 cross-file Inbox unread read delivers durable cursor-paged Stage 1 in this source tree over the existing policy_file_event and policy_file_event_read_receipt tables (default page size 20, max 50, URL-backed workspace-bound keyset cursor, exact unread totals and per-file counts, personal unread separate from shared workflow, paging writes no read receipts and marks nothing read; reads write nothing by themselves), and Home Inbox adds personal Mark shown read shown-set review over the exact captured visible set with Undo through additive migration 0030_policy_file_event_review.sql (append-only policy_file_event_read_review, policy_file_event_read_review_event and policy_file_event_read_review_undo tables, legacy policy_file_event_read_receipt untouched; hosted use requires operator migration 0030 plus existing 0028/0029 status; without 0030 the Inbox reads with legacy semantics and reports review actions temporarily unavailable as reviewAvailable: false; no shared Reviewed baseline and one member’s review never clears another member’s Inbox; one member’s review leaves later or unshown events unread and filtered/partial/cursor pages never imply a whole-file clear with no whole-file clear-all offered); M05 remains partial and not complete: durable cross-file Feed read/paging/read history is not built (the Feed stays a bounded live preview: 12 files, 60 rows, 20 per file), durable source cursors and complete monitoring/replay guarantees across lanes are not built (source lanes and observations exist; Gazette manual checks are single-page and always incomplete by construction; other sources remain preview-only), explicit filtered/selected-set truth for the Feed is not built, and the full M05 replay acceptance scenario (257 matching revisions across three lanes and both languages, interrupt page 3, replay twice, insert an older item, correct one, exact identities with zero lost or duplicated matches, unfinished lanes never complete) is not yet proven end-to-end; M15 Stage 1 is delivered in this source tree as a bounded unified saved-evidence list and bounded revision comparison: the Policy-file Evidence section presents all synchronously loaded typed saved evidence families (statutes, Gazette, committees, Hansard, bills, consultations/source evidence) in one accessible grouped list with source-type and language filters (evidenceType/evidenceLang URL query parameters, client-side replaceState) and embeds streamed saved clips as a grouped section inside the same evidence landmark while notes remain a separate interpretation section, preserving saved state/author/time/revision id and basis/language/official links/attribution/excerpt disclosures, keeping bills and consultations metadata-only under D-08 with no invented excerpt or description, preserving statute follow/unfollow and cite-to-note/cite/prepare-brief actions and proofs, streamed clip loading/unavailable/empty states, and adding no duplicate store or API; filtering is client-side and clips without transcript excerpts do not match a specific language filter; timeline/history comparison renders bounded word/segment-level `<del>/<ins>` for changed string values (bounded LCS; very long strings fall back to a focusable bounded scrollable full value), field-level path labels and semantic `<del>/<ins>` for non-string values, source-language tagging where known, preserved source/native ID/official citation/revision context, responsive side-by-side/320px stacking, and explicit comparison unavailable with official source link rather than inference when a side is missing or both null for meaningful event kinds (added/published both-null uses not available in this event); no payload inference or legal-effect claims; M15 remains partial: full unified timeline and full revision comparison remain bounded (comparison only where before and after are retained; no full timeline), and S4 proof expansion remains deferred; Feed remediation is delivered in this source tree: Feed auto-sorts newest source-reported date first (source publication/event/deadline/note/followed date, never an invented pipeline/check timestamp; undated last; deterministic tie-breaks; sorted before per-file/global caps; API worker groups sort date-first), transient live-preview failures no longer overwrite a healthy durable check outcome or last success (one bounded retry, at most two attempts total, definitive parsed response only, honest `previewUnavailable` read-time signal shown as Preview unavailable — last check …, legacy hosted failed rows not bulk-reset, no migration), and the presentation is consolidated (compact plain header, one flat divider-separated stream, quiet footer files/coverage sections separated by flat dividers with one footer coverage/boundary/no-all-clear note (no right-hand rail), exceptional partial/failed/preview-unavailable states inline next to affected files, flattened one-container cards with compact meta row and More details disclosure holding metadata/attribution/Copy citation, one primary action per card, desk-language EN/FR parity) while remaining a bounded live preview (12 files, 60 rows, 20 per file) with M05/M15 still partial; no behavior, rights or proof changes; no new source-rights expansion is claimed; procurement V5.3/FIN-15/FIN-16 rules and public scope are unchanged; Gazette manual checks remain a dark feature that reports unavailability where gated off. Consultation catalogue metadata-only proof-gated Save to file / Add to brief is delivered in the source tree under signed D-08 OGL terms with attribution/OGL/dataset links and no descriptions, reports, notices, submissions or excerpts; hosted use requires operator migration 0029 plus API worker and Home redeploy (not a hosted deployment claim).

## Historical note (16 December 2026, superseded)

The original version of this map was dated 16 December 2026. It predated the journey work now in the tree: single-workspace post-login Inbox landing, setup draft autosave with resumable/discardable drafts, proof-gated cross-file Feed actions and the in-place reader, in-place criteria editing, saved brief snapshot sharing/revision/correction, custom workspace roles, procurement Find-a-chain/watch confirmation/server-side brief search, live clip cite-to-brief, consultations catalogue metadata-only proof-gated Save to file / Add to brief under D-08 through additive migration 0029, the S8 assignment/backup/due/resolve/reopen workflow delivered through migration 0028, the M05 Stage 1 durable cursor-paged cross-file personal unread Inbox over existing tables (paging itself needed no migration), the later personal shown-set review/Undo delivered through additive migration 0030_policy_file_event_review.sql, and the M15 Stage 1 unified saved-evidence list and bounded revision comparison. Earlier current-state statements are kept only as dated history and must not be read as current behavior.

## 1. Primary actors and jobs

| Actor | Core job | Success signal |
|---|---|---|
| Government relations account lead | Watch several clients, triage relevant changes and get reviewed updates to colleagues or clients | Never misses a client change, never leaks one client into another, hands off with clear ownership |
| Policy analyst | Follow a policy question across legislation, committees, Gazette and evidence; produce defensible briefs | Can trace every claim to a source revision and see what changed |
| Political staffer | Track committee meetings, votes, bills and statements during a sitting day | Finds the right change fast, knows the deadline, and can act from a phone |
| Specialist journalist | Follow a narrow beat for obscure revisions, quotes and primary documents | Finds primary material early, compares versions and shares a source-only packet |
| Workspace owner or admin | Manage membership, roles and safe configuration | Right people have right access; changes are audited; no accidental external exposure |
| Pipeline/support operator | Keep source lanes healthy and explain gaps | Can show acquisition, matching and delivery status and repair a gap |
| Public procurement reader | Find, read and optionally watch a federal procurement chain | Reaches a cited record and understands coverage without needing an account |

## 2. Journey overview

```mermaid
flowchart LR
  A["Sign in"] --> B{"Exactly one readable workspace?"}
  B -->|Yes| C["Workspace Feed at /workspaces/:workspaceId/feed (Inbox secondary)"]
  B -->|No| B2["/workspaces list"]
  B2 --> C
  C --> D["Configure policy file with autosaved draft"]
  D --> E["Watch criteria and sources"]
  E --> F["Cross-file Feed / file feed and reader"]
  F --> G["Open evidence and compare revision"]
  G --> H["Save to file or flag / dismiss"]
  G --> I["Assign, backup, due, resolve, reopen"]
  H --> J["Prepare cited brief"]
  I --> J
  J --> K["Review and save snapshot"]
  K --> L["Share snapshot; revise or reissue"]
  F --> M["Coverage and freshness check"]
  M --> F
  L --> N["Correction or follow-up"]
  N --> G
  P["Public /procurement"] --> Q["Public record /:lang/record/:chainId"]
  Q --> R["Watch with sign-in"] --> C
  C --> S["Workspace Procurement watch"]
  S --> T["Server-paged brief builder, 3-10 chains"]
  T --> U["Public brief /:lang/brief/:briefId"]
```

## 3. Journey map at a glance

| ID | Journey | Main actor | Entry | Current state | Target state |
|---|---|---|---|---|---|
| J1 | Configure a monitored policy file | Analyst, GR lead | `/workspaces/:workspaceId/feed` (primary Feed), `/workspaces/:workspaceId` (Inbox secondary); `/workspaces/:workspaceId/files/setup` | Single-workspace post-login lands on Feed; workspace list and invite acceptance also open Feed; setup autosaves drafts with explicit Save and review/Confirm decisions; drafts resume or discard in Files; existing file criteria edit in place | Bilingual terms, source coverage preview, outcome and expected cadence shown before confirmation |
| J2 | Triage the morning Feed and inbox | GR lead, analyst, staffer | `/workspaces/:workspaceId/feed` (primary Feed) and `/workspaces/:workspaceId` (Inbox) | Feed is the primary workspace screen with one continuous rich cross-file stream of source cards below a compact plain header and one flat divider-separated list, a compact Filters disclosure including source (no source quick chips or icons), quiet footer files and full coverage sections below the stream (no right-hand Your files rail), and flattened one-container cards with More details disclosure (including Copy citation) and one primary action (bounded live preview: 12 files, 60 rows, 20 per file); Inbox remains the secondary personal unread triage destination with Durable cursor-paged cross-file personal unread Inbox in this source tree (M05 Stage 1: URL-backed keyset cursor, exact unread totals and per-file counts, page size 20 max 50, existing tables, paging writes no read receipts and marks nothing read; reads write nothing by themselves) and coverage gaps; personal Mark shown read shown-set review over the exact captured visible set with Undo delivered via additive migration 0030_policy_file_event_review.sql (hosted use requires operator migration 0030 plus existing 0028/0029 status; pre-0030 reads with legacy semantics and reports review actions temporarily unavailable as reviewAvailable: false; no shared Reviewed baseline; legacy receipts preserved); personal unread remains separate from shared workflow (migration 0028); cross-file Feed explains matches, supports proof-gated actions and in-place reader but remains a bounded live preview (12 files, 60 rows, 20 per file); Feed auto-sorts newest source-reported date first (no invented pipeline/check timestamp), preserves durable check outcome/last success on transient preview failures with one bounded retry and an honest `previewUnavailable`/Preview unavailable — last check … state (legacy hosted failed rows not bulk-reset; no migration), and uses a compact plain header with counts, one footer boundary/no-all-clear note with the secondary coverage footer section, exceptional states inline next to affected files, quiet footer files/coverage sections (no right-hand rail) and flattened one-container cards with More details disclosure (including Copy citation) and one primary action; consultations catalogue metadata rows support proof-gated Save to file / Add to brief under D-08 metadata-only scope (requires migration 0029 and API worker + Home redeploy hosted); Policy-file Evidence presents one unified grouped saved-evidence list with source-type and language filters (evidenceType/evidenceLang) and streamed saved clips embedded in the same evidence landmark while notes stay separate interpretation (M15 Stage 1, bills and consultations metadata-only under D-08); history comparison renders bounded word/segment <del>/<ins> and explicit comparison unavailable with official source link (bounded M15 Stage 1); M05 and M15 remain partial (durable cross-file Feed read/paging/history, Feed source cursors/monitoring/replay across lanes, Feed filtered/selected-set truth, full replay acceptance, full unified timeline/full revision comparison not built or bounded) | Cross-file personal unread inbox with groups, assignment, urgency and honest coverage |
| J3 | Investigate a change and compare revisions | Analyst, journalist | File feed / reader; cross-file Feed | Feed rows, in-place reader, history comparison rendered first with per-event source/date metadata under Event record details, legal/comparison/source-coverage disclaimers consolidated under Reading notes, evidence revision/date/ParlVu range under Record details, and criteria editing; the file page reads Feed → History → Evidence → Team notes with watch setup/criteria in a footer disclosure; full unified timeline/full revision comparison remain bounded (comparison only where before/after are retained; no full timeline) | Append-only timeline, full before/after comparison, original language and linked corrections |
| J4 | Assign, resolve and hand off | Team member | File event or Inbox item | Assignment, backup, due date, resolve and reopen delivered in the source tree via additive migration 0028 (requires operator migration apply for hosted use); personal unread/review independent; append-only history; viewers read-only; editors assign readable members; membership loss shown and history preserved | Team handoff queue across durable paging and views, with due/assignment visibility and full audit |
| J5 | Check coverage and freshness | All users, operator | Inbox coverage, Feed, file feed and admin/pipeline views | Conservative stored-observation coverage states and gaps surfaced; S9 Stage 1 live-preview source×language coverage matrix (optional per-language cells, closed states/reasons, strict all-clear, conservative cross-file rollup) delivered in this source tree; durable Gazette lane checks remain in Inbox/Watchlist and are not merged; S9 Stage 2 persistence/backfill deferred; source qualification remains a local baseline | Source-by-language state (verified, late, gap, unknown, not monitored), last success, processing lag |
| J6 | Opt in to urgent alerts or preview a digest | All users | Inbox digest preview (`?digest=preview`); settings target | Digest preview is preview-only; urgent alerts and notification delivery not implemented and blocked | Preview first, explicit opt-in, native notifications plus non-blocking toasts, quiet hours and caps |
| J7 | Prepare and save a cited brief | Analyst, GR lead, staffer | `/workspaces/:workspaceId/files/:fileId/brief`; Feed Add to brief | Proof-gated Save to file / Add to brief from Feed row/reader; saved sources, notes and checks; unified grouped saved-evidence list (statutes, Gazette, committees, Hansard, bills, consultations/source evidence) with source-type and language filters (`evidenceType`/`evidenceLang`, client-side replaceState) and streamed saved clips embedded in the same evidence landmark while notes stay separate interpretation (M15 Stage 1); bills and consultations metadata-only under D-08 with no invented excerpt or description; deterministic and AI-assisted skeleton paths behind gates; immutable saved briefs; live clip cite-to-brief | Select evidence from inbox or timeline, separate fact/interpretation, review snapshot and correction markers |
| J8 | Share, correct and reissue | Author, owner/admin | `/workspaces/:workspaceId/files/:fileId/briefs/:briefId`; `/brief-share/:token` | Saved brief snapshot share internal/external with RBAC capability and 7/30-day lifetime, revoke, correction states, create revision and replacement link; link copied manually; no external email delivery | Internal and external view-only snapshots with revocation, correction/superseded notice and explicit reissue |
| J9 | Manage membership and customize RBAC roles | Owner/admin | `/workspaces/:workspaceId/members`, `/workspaces/:workspaceId/roles` | Fixed owner/admin/member/viewer roles plus custom workspace roles with capability mappings, version checks, guarded saves and append-only audit | Guarded, audited role management with no self-escalation or last-owner removal |
| J10 | Follow a niche beat | Journalist, specialist | `/workspaces/:workspaceId/files/:fileId/watch`, reader, related search, Live clips | Saved watches, related search preview, proof-gated Feed actions, in-place reader, live clip cite-to-brief | Durable beat history, source-only packet and traceable first-seen/official links |
| J11 | Procurement discovery, watch and public brief | GR lead, public reader, analyst | `/procurement`, `/:lang/record/:chainId`, `/workspaces/:workspaceId/procurement`, `/workspaces/:workspaceId/procurement/briefs/new` | Find a chain link with safe `from`; Watch returns to exact record anchor with signed-in confirmation; workspace-gated server-paged brief builder over all published chains with watched/added chain pinning, hidden selection, 3–10 rule and observation-dated public brief | One coherent flow from public discovery to watch to cited public brief |

## 4. J1 Configure a monitored policy file

**Goal:** Turn a client or beat question into a bounded, explainable monitoring file.
**Trigger:** New client issue, election promise, committee study, regulatory consultation or beat assignment.

| Step | Screen / route | Action | Current | Target |
|---|---|---|---|---|
| 1 | `/workspaces/:workspaceId/files/setup` | Enter title, question, terms, exclusions | Guided setup exists with one primary action per step; EN and FR term fields and optional exclusions exist (exclusions live in a native disclosure that auto-opens when a saved value or validation error is present); draft autosaves while editing with visible save state/conflict handling; errors still surface, jump and open the affected field | Show what each language will search and mark missing language as not monitored |
| 2 | `/workspaces/:workspaceId/files/setup` | Save and review, then confirm | Explicit Save draft, Save and review, review/Confirm decisions; preview and confirmation use zero retrieval units, with the preview scope and zero-retrieval-unit copy inside the About this preview disclosure | Show expected cadence, source coverage, first check time and known gaps before confirming |
| 3 | `/workspaces/:workspaceId/files` | Resume or discard a saved draft; open file | Saved drafts are listed in Policy files with Resume and Discard; confirmed file opens; feed remains bounded | Explain no all-clear until a qualified check finishes |
| 4 | `/workspaces/:workspaceId/files/:fileId?criteria=edit` | Edit criteria on the same file | Audited criteria revision with preview/save on same file ID; creates no second file | Show language/source coverage delta and expected first check |

Signed-in users with exactly one readable workspace land directly on the workspace Feed at `/workspaces/:workspaceId/feed` after sign-in (preserving `?lang=fr`); workspace-list links and invitation acceptance also open the Feed; multi- and zero-workspace users stay on `/workspaces`; explicit safe `continue` targets, admin routes, procurement gates and fragments are preserved; the personal Inbox remains available at `/workspaces/:workspaceId` as a secondary destination. Workspace routes are `/workspaces/:workspaceId/...` with `?lang=fr`, not `/:lang/workspaces/...`.

```mermaid
flowchart TD
  A["Start setup"] --> B["Question and terms with autosaved draft"]
  B --> C{"Explicit Save and review?"}
  C -->|Resume later| D["Policy files > Drafts: Resume or Discard"]
  C -->|Review| E["Review saved draft"]
  E --> F["Confirm and create"]
  F --> G["Policy file timeline with pending check"]
```

Policy files is a flat canvas with a compact header, Set up a policy file as the primary action where the member can write, drafts/shared lists where available and concise empty/viewer states; the long monitoring and access onboarding prose sits in an About monitoring and access disclosure shown with the empty state, and the list shows titles only without per-file monitoring status (status stays on the file and Watchlist surfaces). Setup keeps question → terms → review → confirm with one primary action per step, and autosave, resume, discard, conflict, validation, question-only truth, creation security and audit are unchanged.

**Outcome:** A file exists with explicit scope, monitored languages and coverage expectations; work in progress is not lost on close.
**Pain to remove:** Silent search only in interface language, no preview of coverage, and checking status inferred from document dates. **Historical (16 Dec 2026):** setup lacked autosave and failed single-workspace landing; those statements are superseded.

## 5. J2 Triage the morning inbox

**Goal:** Know what changed across authorized files, what needs action and what can wait.
**Trigger:** Start of workday or return after time away.

| Step | Screen / component | Action | Current | Target |
|---|---|---|---|---|
| 1 | `/workspaces/:workspaceId/feed` Feed (primary); `/workspaces/:workspaceId` Inbox (secondary) | Open the daily workspace main screen | Workspace home is Feed-first with a rich unified cross-file stream below a compact plain header and one flat divider-separated stream, auto-sorted newest source-reported date first (no invented pipeline/check timestamp), a compact Filters disclosure including source (no source quick chips or icons), quiet footer files and full coverage sections below the stream (no right-hand Your files rail), flattened one-container cards with More details disclosure (including attribution and Copy citation) and one primary action, and a secondary full coverage matrix with one footer boundary/no-all-clear note and exceptional partial/failed/preview-unavailable states inline next to affected files; transient preview failures preserve the durable check outcome and last success with one bounded retry and an honest `previewUnavailable` signal (legacy hosted failed rows not bulk-reset; no migration); durable cursor-paged cross-file personal unread Inbox remains available in this source tree (M05 Stage 1: URL-backed keyset cursor bound to the workspace, exact unread totals and per-file counts across pages, page size 20 max 50, existing tables, paging writes no read receipts and marks nothing read; reads write nothing by themselves) and coverage gaps, with a triage-only Inbox canvas (compact visit bar, screen-reader-only review legend, combined unread/page summary, no repeated per-item file label, compact More in this workspace links to Policy files, Briefings and Watchlist, and a Coverage details disclosure for per-file lanes, configured languages and criteria edit links while state badges, missing/unconfigured warnings and boundary notes stay inline); personal Mark shown read shown-set review over the exact captured visible set with Undo delivered via additive migration 0030_policy_file_event_review.sql (hosted use requires operator migration 0030; pre-0030 reads with legacy semantics and review actions temporarily unavailable as reviewAvailable: false; no shared Reviewed baseline; one member’s review never clears another’s Inbox (the Inbox canvas is triage-only with a compact visit bar, screen-reader-only review legend, combined unread and page summary, no repeated per-item file label, compact More in this workspace links to Policy files, Briefings and Watchlist instead of repeated recent lists, and a Coverage details disclosure for per-file lanes, configured languages and criteria edit links while state badges, missing/unconfigured warnings and boundary notes stay inline); personal unread remains separate from shared workflow (migration 0028); cross-file Feed remains a bounded live preview (12 files, 60 rows, 20 per file); M05 remains partial (durable cross-file Feed read/paging/history, Feed source cursors/monitoring/replay across lanes, Feed filtered/selected-set truth, full replay acceptance not built) | Full M05 personal inbox across authorized files, newest material first, plus durable Feed read/paging/history, Feed source cursors, replay and full acceptance proof |
| 2 | Inbox row / cross-file Feed | Read change sentence, file, source, date, first seen, match reason, owner, coverage caveat | Inbox shows unread items and file coverage; Feed row explains “Why this matched”, file/source/language/date/deadline, flags and bounds | Row exposes all decision fields without opening |
| 3 | Inbox item / Feed row | Open evidence, mark read, assign, snooze or resolve | Personal review baseline remains per-user; personal Mark shown read shown-set review/Undo over exact shown events is delivered via migration 0030 (hosted apply required; pre-0030 fallback to legacy semantics with review actions temporarily unavailable as reviewAvailable: false). S8 assignment/backup/due/resolve/reopen delivered in tree via migration 0028 (requires migration apply hosted); proof-gated Save/Add and flags/dismiss+undo on Feed rows | Personal read, shared assignment and resolution independent and visible across durable views |
| 4 | Coverage control | Inspect any gap affecting displayed files | Coverage gaps and stored-observation caveats present; S9 Stage 1 live-preview source×language coverage matrix renders accessible EN/FR-localized source × language tables in the file Feed "Coverage by source and language" disclosure and the cross-file Feed quiet footer coverage section; S9 Stage 2 persistence/backfill deferred | Clear verified/late/gap/unknown scope; no blanket all-clear |
| 5 | Digest/urgent controls | Decide whether to opt in | Digest preview-only; urgent alerts and delivery not implemented/blocked | Preview only first; explicit opt-in later |

Inbox personal shown-set review (Mark shown read) names the exact shown count, captures the exact shown event identities and positions for the current page (max 50) as a server-time snapshot, leaves later or unshown events unread, never implies a whole-file clear on filtered, partial or cursor pages, offers no whole-file clear-all, and offers Undo unless an earlier permanent legacy receipt covers those events; it is delivered via additive migration `services/home/auth-migrations/0030_policy_file_event_review.sql`, requires operator migration 0030 for hosted use (pre-0030 fallback to legacy reads with review actions temporarily unavailable as `reviewAvailable: false`), and introduces no shared Reviewed baseline. The cross-file Feed is the primary workspace screen and default landing surface (`/workspaces/:workspaceId/feed`), presenting one continuous rich cross-file stream of source cards auto-sorted newest source-reported date first (source-reported date is the only truthful ordering key; no invented pipeline/check timestamp) with a flat divider-separated stream below a compact plain header, a compact Filters disclosure including source (no source quick chips or icons), quiet footer files and full coverage/source×language matrix sections below the stream separated by flat dividers (no right-hand Your files rail; extra facts in disclosures), flattened one-container cards with compact meta row, More details disclosure (metadata, attribution and Copy citation) and one primary action, and one footer coverage/boundary/no-all-clear note with the secondary coverage section; exceptional partial/failed/preview-unavailable states appear inline next to affected files, and transient preview failures preserve the durable check outcome and last success with an honest `previewUnavailable` signal and one bounded retry (legacy hosted failed rows not bulk-reset; no migration); it is bounded to 12 policy files, 60 rows and 20 rows per file and states that a quiet or partial view is not an all-clear. Its coverage section renders an accessible EN/FR-localized source × language table from optional `languages.en/fr` cells with closed state and structured reason vocabulary, strict all-clear and conservative mixed cross-file rollup; it is a per-file live preview and observation layer only, not durable per-language history, and is not merged with durable Gazette lane checks in Inbox/Watchlist. Proof-backed rows offer Save to file / Add to brief; non-proof rows remain read-only for structured save with copy citation, official link and reader. Consultation catalogue rows carry strict metadata-only fields and proof/attribution; proof-backed consultation rows offer Save to file / Add to brief under D-08 OGL metadata-only scope, while rows without a server proof remain read-only. Funding evidence, publications, written questions and other S4 source types remain read-only and deferred. Opening a row opens the reader in place and preserves filters, scroll, URL and focus.

```mermaid
flowchart LR
  A["Open Inbox"] --> B{"Unread actionable items?"}
  B -->|No| C["Show coverage state; not an all-clear"]
  B -->|Yes| D["Open item or Feed row"]
  D --> E["Mark reviewed for you"]
  D --> F["Assign owner / backup / due (S8 in tree)"]
  D --> G["Resolve or reopen (S8 in tree)"]
  D --> H["Open reader in place"]
  H --> I["Save to file or Add to brief (proof-gated)"]
```

**Outcome:** Urgent work is visible; the user knows what is unread for them, what a colleague owns and what is bounded.
**Pain to remove:** Bounded preview mistaken for a complete inbox, item-level triage absent, and unclear read versus responsibility. **Historical (16 Dec 2026):** the Inbox/Feed and workflow gaps recorded in that baseline are superseded by the current columns above.

## 6. J3 Investigate a change and compare revisions

**Goal:** Understand exactly what changed, from which authoritative source and whether it matters.
**Trigger:** A row in the inbox, cross-file Feed or file timeline looks material.

| Step | Screen / component | Action | Current | Target |
|---|---|---|---|---|
| 1 | File reader / source link / Feed in-place reader | Open original source and metadata | Cross-file Feed opens the shared reader in place; file reader and official links exist; metadata-only vs excerpt states are explicit | Show original wording, language, edition, URL, event time and first seen |
| 2 | Revision view / history | Compare before and after | History events and reader show bounded word/segment-level `<del>/<ins>` comparison for changed string values (bounded LCS; very long strings fall back to a focusable bounded scrollable full value), field-level path labels and semantic `<del>/<ins>` for added/removed/changed non-string values, source-language tagging where known, preserved source/native ID/official citation/revision context, responsive side-by-side/320px stacking, and explicit comparison unavailable with official source link rather than inferring when a side is missing or both null for meaningful event kinds (added/published both-null uses not available in this event; no payload inference or legal-effect claims); comparison only where before/after are retained and no full timeline | Exact diff for provision, field or notice; state missing diff honestly |
| 3 | Revision chain | Follow correction, withdrawal or translation | Individual records plus file event history; corrections not fully merged | Same development history with superseded/corrected labels and side-by-side conflicts |
| 4 | File action | Flag, dismiss/undo, note, save evidence or link structurally | Flags, notes, evidence and structural links exist; Feed supports flags, dismiss+undo and proof-gated Save/Add | Actions attach to source revision and remain in history |
| 5 | Criteria action | Edit watch terms on the same file | `?criteria=edit` audited criteria editor with preview/save; no second file | Inline missing-language action opens focused criteria editing |

```mermaid
flowchart TD
  A["Open development"] --> B["Official source and cited text"]
  B --> C{"Previous revision exists?"}
  C -->|Yes| D["Show before and after"]
  C -->|No| E["Say comparison unavailable"]
  D --> F{"Correction or translation?"}
  E --> F
  F -->|Correction| G["Keep old version and show conflict"]
  F -->|Translation| H["Link translation to original, no second urgent"]
  F -->|None| I["Save, flag, dismiss or assign"]
```

**Outcome:** A defensible explanation of what changed, with no invented history.
**Pain to remove:** No durable revision identity, no live merged timeline, and publication dates confused with check or effective dates. **Historical (16 Dec 2026):** earlier notes about missing in-place criteria editing and Feed row actions are superseded.

## 7. J4 Assign, resolve and hand off work

**Goal:** Make one person accountable and keep handoff visible.
**Trigger:** A colleague has better coverage, a backup is needed or a response is complete.

| Step | Action | Current | Target |
|---|---|---|---|
| 1 | Assign to eligible editor | Delivered in tree: assignment workflow on policy-file events via additive migration `services/home/auth-migrations/0028_policy_file_event_workflow.sql`; owners, admins and members who can edit the file assign readable workspace members; viewers are read-only | Any owner, admin or member who can edit the file assigns; assignee must be able to read it |
| 2 | Optionally set backup and due date | Delivered in tree: optional backup and due date stored separately from personal read state | Show owner, backup and deadline separately from read state |
| 3 | Mark resolved or reopen | Delivered in tree: shared resolution with reason, reopen supported; append-only history; personal unread/review remains independent | Shared resolution with reason; preserves event and revision history |
| 4 | Losing access | Membership controls exist; S8 membership loss is shown clearly and preserves event history; former member cannot see content | Open items return to team; former member cannot see content; history remains audited |

**Migration boundary:** hosted use requires an operator to apply migration 0028. Until it is applied, these workflow controls are not available in a hosted environment; this document describes the source tree and is not a hosted deployment claim.

```mermaid
flowchart LR
  A["Item unassigned"] --> B["Assign owner"]
  B --> C["Owner investigates"]
  C --> D{"Needs handoff?"}
  D -->|Yes| E["Reassign or backup"]
  D -->|No| F["Resolve with outcome"]
  F --> G["Reopen if new evidence arrives"]
```

**Outcome:** Ownership, due date and completion are unambiguous.
**Pain to remove:** Missing assignment permissions or audit trail. **Historical (16 Dec 2026):** assignment/resolve controls were absent at that baseline; that statement is superseded by the current tree delivery above.

## 8. J5 Check coverage and freshness

**Goal:** Distinguish quiet government from broken or incomplete monitoring.
**Trigger:** Morning check, before sending a brief, or after a suspected miss.

| Step | Screen / component | Action | Current | Target |
|---|---|---|---|---|
| 1 | Inbox/file coverage summary | Read current outcome | Coverage gaps and configured/not-checked/not-monitored/unavailable states shown in Inbox and Feed with conservative boundaries; S9 Stage 1 source×language coverage matrix renders accessible EN/FR-localized source × language tables in the file Feed "Coverage by source and language" disclosure and the cross-file Feed quiet footer coverage section from optional `languages.en/fr` cells with closed state vocabulary (`checked`, `partial`, `failed`, `unavailable`, `not-checked`, `not-configured`, `not-connected`, `not-retained`, `unknown`) and closed structured reason codes (no raw operator prose); a cell is `checked` only when the API producer explicitly reports that source+language as covered/checked, any other state stops all-clear, and aggregate source state is never copied into language cells; no all-clear from a quiet view | Show source and language states against declared cadence |
| 2 | Source detail | See last attempt, last success, coverage-through, latest document, processing position | Stored observation notes, last success and lane states where retained; transient live-preview failures preserve the prior durable check outcome and last success (never a false durable `failed`) with one bounded retry and an honest `previewUnavailable`/Preview unavailable — last check … state (legacy hosted failed rows not bulk-reset; no migration); processing-lag axis incomplete; durable source cursors and complete monitoring/replay guarantees across lanes remain unbuilt (source lanes and observations exist; Gazette manual check is single-page and always incomplete by construction; other sources remain preview-only); the coverage matrix is a per-file live-preview/observation layer from the feed coverage response and durable Gazette lane checks remain in existing Inbox/Watchlist surfaces, not merged into those cells | Each timestamp separate; late/gap/unknown/not monitored explicit |
| 3 | Gap explanation | Identify missing scope and expected next check | Gap scope where stored; S9 Stage 1 marks producers that cannot distinguish languages (committees, Hansard and similar) with explicit `not-retained`/`unknown` and `producer-language-not-reported` rather than duplicating aggregate coverage, bounded or metadata-only producers (bills, funding, consultations, Gazette and similar) with honest `partial`/limited states, and local evidence/note and unconnected publication/written-question cells as explicit `not-retained`/`not-connected`/`unknown` as implemented; S9 Stage 2 persistence/backfill is not built and remains deferred | Named partition, affected files, recovery state and action |
| 4 | Operator recovery | Mark degraded, replay, reconcile, notify users | Local qualification baseline only; audited runbook not built | Audited runbook and visible recovery interval |

```mermaid
flowchart LR
  A["Coverage summary"] --> B{"State"}
  B -->|Verified| C["Show scope and verified-through"]
  B -->|Late/Gap/Failed| D["Stop all-clear; show affected source"]
  B -->|Processing delayed| E["Show acquisition current, matching behind"]
  B -->|Unknown| F["Show not verified; last success separate"]
  D --> G["Operator repairs and replays"]
  G --> H["Reconcile and label recovered interval"]
```

**Outcome:** Users can trust what the product claims and operators can explain any gap.
**Pain to remove:** Document date shown as check, no per-source cadence, no durable health ledger. **Remaining:** S9 Stage 1 live-preview source×language coverage matrix is delivered in the source tree as additive API/UI only with no migration, backfill or persisted coverage snapshot; workspace cross-file rollup uses conservative mixed truth, not strongest-state-only; S9 Stage 2 durable per-language persistence is not built and remains deferred; source qualification remains local baseline. Feed remediation and the IA reduction (source-reported-date sort, preview check-state resilience, compact plain header, flat divider-separated stream, quiet footer files/coverage sections with no right-hand rail, and flattened one-container cards with disclosures) improve truthfulness and scannability without making the Feed preview durable or complete.

## 9. J6 Opt in to urgent alerts or preview a digest

**Goal:** Get actionable changes without noise or unexpected interruptions.
**Trigger:** User wants notifications or reviews a proposed digest.

| Step | Action | Current | Target |
|---|---|---|---|
| 1 | Open digest preview | Digest preview exists in Inbox (`?digest=preview`) and is preview-only; no send is queued | Preview shows items, coverage gaps and time in local timezone; no send implied |
| 2 | Select files, hours and quiet periods | Not implemented; preview-only boundary is stated | Explicit opt-in per recipient and file; digest remains default |
| 3 | Choose urgent event classes | Not implemented; urgent alerts are blocked | Opt-in moved/cancelled meeting, shortened deadline and similar source-confirmed classes |
| 4 | Receive urgent item | Not implemented; no notification delivery service | Native notification only after permission plus non-blocking in-app toast; deep link to evidence |
| 5 | Handle correction | Not implemented with urgent delivery | Correction reaches original still-authorized audience, linked to original; translation alone not repeated urgent |

```mermaid
flowchart LR
  A["Digest preview"] --> B{"Opt in?"}
  B -->|No| C["Remain internal inbox only"]
  B -->|Digest| D["Review local time and coverage"]
  B -->|Urgent| E["Choose event classes and permission"]
  D --> F["Future scheduled send after gates"]
  E --> G["Native notification + non-blocking toast"]
  G --> H["Open evidence"]
  H --> I["Correct link if superseded"]
```

**Outcome:** High-value changes reach the right person; no surprise sends or duplicate alerts.
**Pain to remove:** No scheduled delivery or notification service exists yet. **Remaining boundary:** digest is preview-only; urgent alerts/notifications delivery is not implemented and blocked; external brief email delivery does not exist.

## 10. J7 Prepare and save a cited brief

**Goal:** Turn selected evidence into a reviewable, defensible note.
**Trigger:** Client update, committee prep or publishable story.

| Step | Screen / route | Action | Current | Target |
|---|---|---|---|---|
| 1 | File / cross-file Feed row or reader / saved source / live clip | Select source revisions into an evidence set | Saved evidence, notes, flags, brief UI and proof-gated Save to file / Add to brief exist; Policy-file Evidence presents all synchronously loaded typed saved evidence families (statutes, Gazette, committees, Hansard, bills, consultations/source evidence) in one accessible grouped list with source-type and language filters (`evidenceType`/`evidenceLang` URL query params, client-side `replaceState`) and streams saved clips as a grouped section inside the same evidence landmark while notes remain separate interpretation; saved state/author/time/revision id and basis/language/official links/attribution/excerpt disclosures preserved; statute follow/unfollow and cite-to-note/cite/prepare-brief actions and proofs unchanged; streamed clip loading/unavailable/empty states preserved; no duplicate store or API; live clip has one-action `cite-clip-to-brief`; consultations catalogue metadata rows support metadata-only Save to file / Add to brief under D-08 OGL scope (migration 0029 required hosted); non-proof rows (funding evidence, publications, written questions and other S4 source types) still copy citation or note (S4 deferred); M15 remains partial (full unified timeline/full revision comparison bounded; filtering client-side over saved evidence; clips without transcript excerpts do not match a specific language filter; empty and filtered-empty copy truthful) | Selection carries source revision, language, URL and span |
| 2 | `/workspaces/:workspaceId/files/:fileId/brief` | Draft internal note, client update or source-only packet | Deterministic and AI-assisted skeleton paths exist behind gates; the brief document and explicit evidence/note/check selection remain primary; selection and skeleton help prose sit in quiet disclosures and brief-editor scaffold/version history are disclosed; lists lead with title/status/date/action; auth/authored brief flows | Separate facts, interpretation, open questions and next action; optional reviewable AI assistance |
| 3 | Brief page | Review citations and audience | Brief saving and citation review exist; proof-gated selection; audience boundary enforced on share | Uncited text marked interpretation; audience and file permissions checked |
| 4 | `/workspaces/:workspaceId/files/:fileId/briefs` | Save immutable snapshot | Saved briefs immutable and persisted; saved brief detail supports share, revision and correction review | Show as-of time and evidence snapshot with correction state |

```mermaid
flowchart TD
  A["Select evidence"] --> B["Choose audience and format"]
  B --> C["Draft with citations"]
  C --> D{"Every fact cited?"}
  D -->|No| E["Mark uncited as interpretation"]
  D -->|Yes| F["Human review"]
  E --> F
  F --> G["Save immutable snapshot"]
```

**Outcome:** A saved note can be traced to exact sources and reviewed before sharing.
**Pain to remove:** Selection is not yet revision-aware for all sources; AI output correctness remains unmeasured. **Remaining:** S4 proof expansion is deferred for funding evidence, publications, written questions and other non-proof-capable source types; consultations catalogue metadata-only rows are supported under D-08 scope. M15 Stage 1 unified saved-evidence list (grouped source families, source-type/language filters, embedded saved clips, notes separate interpretation, bills/consultations metadata-only under D-08, no duplicate store/API) and bounded revision comparison (word/segment `<del>/<ins>`, source-language tagging, explicit comparison unavailable with official link, 320px stacking) are delivered in this source tree; full unified timeline and full revision comparison remain bounded (comparison only where before/after are retained; no full timeline); S4 proof expansion and full universal capture remain deferred/partial. Hosted use of consultation evidence requires operator migration `services/home/auth-migrations/0029_policy_file_consultation_evidence.sql` plus API worker and Home redeploy; this document describes the source tree and is not a hosted deployment claim.

## 11. J8 Share, correct and reissue

**Goal:** Deliver the right snapshot to the right audience, and handle later changes.
**Trigger:** Brief is reviewed, or underlying evidence is corrected.

| Step | Action | Current | Target |
|---|---|---|---|
| 1 | Share internally | Saved brief `Share snapshot` supports internal audience for members; fixed view-only snapshot; share audience boundary and per-link management/revoke/correction controls sit in native disclosures with one shared reason hint; recipient page states audience/fixed-snapshot/redaction boundary once at top plus one quiet fixed-snapshot/expiry/as-of line; links use `/brief-share/:token` | Keep member-only previews and fixed snapshots |
| 2 | Publish externally | External snapshot links supported only through server-checked `workspace.brief.publish.external` capability; external view is citation/metadata plus rights-validated statute excerpts only; no narrative/notes/private data | Requires explicit RBAC permission checked server-side; snapshot view only |
| 3 | Set lifetime and revoke | 7/30-day lifetime; revoke with reason; link copied manually; no email delivery | Same controls; revoke immediately; access counts visible |
| 4 | Underlying source corrected | Saved briefs unchanged; correction-needed marker stays visible while correction scope/limits, Gazette attestation and candidate lists sit in native disclosures; replacement workflow sits in a disclosure that auto-opens on result/actionData and link management keeps one shared reason hint; attest/save Gazette correction review; replacement link marks original superseded | Flag correction needed; author reviews affected claims and reissues explicitly |
| 5 | Recipient opens old link | Recipient route for an old link shows active, correction-needed or superseded notice; never silently rewrites content | Shows superseded notice, never silently rewritten content |

```mermaid
flowchart LR
  A["Reviewed brief"] --> B{"Internal or external?"}
  B -->|Internal| C["Member-only snapshot share"]
  B -->|External| D{"RBAC permission?"}
  D -->|No| E["Denied; owner manages role"]
  D -->|Yes| F["Publish snapshot"]
  F --> G["Recipient views snapshot"]
  H["Source corrected"] --> I["Flag brief / correction review"]
  I --> J["Review affected claims"]
  J --> K["Reissue with superseded notice"]
```

**Outcome:** Distribution has a checkpoint, a limited lifetime and a correction trail.
**Pain to remove:** Brief-level sharing absent and correction handoff unclear. **Remaining:** external brief delivery by email is not implemented; copy-link is manual; member file shares in File settings are separate and still share the whole file. **Historical (16 Dec 2026):** the earlier note that saved briefs had no share/revise action is superseded.

## 12. J9 Manage membership and customize RBAC roles

**Goal:** Give each person the right capabilities without code changes.
**Trigger:** New team member, client separation, role change or offboarding.

| Step | Screen / route | Action | Current | Target |
|---|---|---|---|---|
| 1 | `/workspaces/:workspaceId/members` | Invite or change member | Membership and fixed owner/admin/member/viewer roles exist; invitations show a one-time link to copy manually | Same plus custom role assignment |
| 2 | `/workspaces/:workspaceId/roles` | Create or edit role capabilities | Custom workspace roles with capability mappings, reason, version checks and append-only audit exist | Guarded mapping for capability delegation |
| 3 | Guarded save | Prevent self-escalation and last-owner removal | Workspace role policy and server checks exist; custom role save requires reasons and rejects unheld/owner capabilities | Server checks permission on every action; audit role changes |
| 4 | Offboarding | Remove access | Membership removal exists; S8 preserves workflow history and shows membership loss clearly | Open assignments return to team; existing links governed by revocation policy |

```mermaid
flowchart TD
  A["Manage members"] --> B{"Need custom capability?"}
  B -->|No| C["Assign standard role"]
  B -->|Yes| D["Create or edit custom role"]
  D --> E{"Allowed to manage?"}
  E -->|No| F["Denied unchanged"]
  E -->|Yes| G["Save guarded mapping and append-only audit"]
  G --> H["Permission takes effect server-side"]
```

**Outcome:** Custom roles are safe, explicit and auditable.
**Pain to remove:** Hardcoded capability checks. **Remaining friction:** invite links are copied manually (no email send); admin-level operational templates remain outside this journey map's product scope. **Historical (16 Dec 2026):** fixed roles only was superseded by custom workspace roles.

## 13. J10 Follow a niche beat

**Goal:** Let a specialist catch an obscure revision or primary document before it becomes news.
**Trigger:** A narrow beat watch on one institution, instrument, program or public office.

| Step | Screen / route | Action | Current | Target |
|---|---|---|---|---|
| 1 | `/workspaces/:workspaceId/files/:fileId/watch` or reader | Follow a provision or term | Saved watches and related search preview exist; followed-provision checks render flat rows with last check/result primary, recording window/source-as-of/revision hash in Check details, coverage caveat once per view; Watchlist keeps five compact columns with type/language in term meta, filters and add-to-watchlist in disclosures and follow form preserved; Canada Gazette lanes are primary/flat with terms editor and Editions checked disclosures and visible blocked/exclusion explanations | Follow entity, instrument, study or person with explicit bilingual aliases |
| 2 | File timeline / cross-file Feed | Find new revision or first mention | Records shown when retrieved; Feed explains match reasons and offers proof-gated actions; reader opens in place | Revision history with first seen, original text and source link |
| 3 | Brief / saved brief | Build source-only packet | Brief exists; saved brief share supports external citation/metadata snapshot with limited rights-validated statute excerpts; proof-gated evidence capture; live clip cite-to-brief | Exclude private leads, preserve quote context and source-only audience |
| 4 | Share | Send to editor or authorized audience | Member-only file shares and RBAC-gated brief snapshot links exist; link copy manual; no email delivery | RBAC external snapshot, correction notice |

```mermaid
flowchart LR
  A["Watch term or reader"] --> B["Feed row or timeline"]
  B --> C{"Proof-capable source?"}
  C -->|Yes| D["Save to file / Add to brief"]
  C -->|No| E["Copy citation or write note"]
  D --> F["Saved brief snapshot"]
  E --> F
  F --> G["Share snapshot / revise / correct"]
```

**Outcome:** Early discovery of primary material with reproducible citations.
**Pain to remove:** No durable revision diff, no reliable alert of obscure revisions and no source-only packet template yet. **Remaining:** alerts blocked; S4 proof gaps limit funding evidence, publications, written questions and other source types (consultations catalogue metadata-only proof exists under D-08); S9 Stage 1 live-preview coverage matrix is delivered in the source tree and S9 Stage 2 persistence remains deferred.

## 14. J11 Procurement discovery, watch and public brief

**Goal:** Find a federal procurement chain, understand its timeline and evidence, watch it in a workspace, and produce a dated public cited brief.
**Trigger:** Public catalogue browse/search, solicitation lookup, or a watched chain changing.

| Step | Screen / route | Action | Current | Target |
|---|---|---|---|---|
| 1 | `/procurement` | Search, lookup, filter, page | Public catalogue search, solicitation lookup, organization/sort filters and pagination | Fast discovery with clear coverage and citation context |
| 2 | `/:lang/record/:chainId` | Inspect record and watch | Public timeline, evidence drawer, official source, citations; Watch gate signs in with safe `continue`; returns to exact record anchor `#watch` with signed-in saved confirmation and Open your watch / Add to brief | Watch confirmation and workspace context |
| 3 | `/workspaces/:workspaceId/procurement` | Review watch views and find more chains | Workspace Procurement has Find a chain to public `/procurement` with safe `from` return context; record page links back to workspace watch; alerts/organization/brief views exist | One coherent flow across views |
| 4 | `/workspaces/:workspaceId/procurement/briefs/new` | Build a cited brief | Server-side search and pagination over all published chains; watched and added chains pinned/selectable on every page; hidden selections preserved across search/page changes; 3–10 enforced; Add to brief preselects chain | Bounded, explainable selection |
| 5 | `/:lang/brief/:briefId` | Open public brief | Public cited brief remains observation-dated and immutable; public scope and FIN rules unchanged | Shareable cited public record |

Cache boundary: record HTML with a session cookie is served `private, no-store` with `Vary: Cookie`; anonymous HTML and JSON remain publicly cached (`public, max-age=60`) and JSON never contains viewer state. Workspace search/pagination and watched-chain pinning are workspace-gated. Procurement V5.3/FIN-15/FIN-16 boundaries, FIN-16 exclusion and public scope are unchanged; no new data or legal-effect claims are made.

```mermaid
flowchart TD
  A["Public /procurement"] --> B["Search, lookup, filters"]
  B --> C["Public record /:lang/record/:chainId"]
  C --> D["Watch this"]
  D --> E{"Signed in?"}
  E -->|No| F["Sign in with safe continue"]
  F --> G["Watch saved in workspace"]
  E -->|Yes| G
  G --> H["Return to record #watch with signed-in confirmation"]
  H --> I["Find a chain / workspace watch"]
  I --> J["Brief builder: server search, watched and added chains, 3-10"]
  J --> K["Public brief /:lang/brief/:briefId"]
```

**Outcome:** A watched chain appears in the workspace watch views and can be turned into an observation-dated public cited brief.
**Pain to remove:** Dead-end watch return, no catalogue link from workspace, and brief selection limited to a client-side slice of chains. **Historical (16 Dec 2026):** those earlier gaps are superseded by the current tree behavior above.

## 15. Priority user stories from journey gaps

| Priority | Story | Journey | Current gap / status |
|---|---|---|---|
| Must | As an analyst, I want truthful check status and last success per source so I can distinguish quiet from broken | J1, J5 | M01 corrections and source-specific freshness remain; S9 Stage 1 live-preview source×language coverage matrix delivered in tree; Stage 2 persistence deferred |
| Must | As an English-speaking GR lead, I want French-only changes discovered or explicitly marked unmonitored so I do not miss them | J1, J2 | Question-only decision plus configured bilingual terms; missing-language states remain conservative |
| Must | As a team analyst, I want durable item-level unread and a revision timeline so handoff does not lose work | J2, J3, J4 | M04–M05: durable cursor-paged cross-file personal unread Inbox delivered in this source tree (M05 Stage 1: URL-backed cursor, exact unread totals, personal unread separate from shared workflow, paging writes no read receipts and marks nothing read; reads write nothing by themselves), plus personal Mark shown read shown-set review over the exact captured visible set with Undo delivered via additive migration 0030_policy_file_event_review.sql (hosted use requires operator migration 0030; pre-0030 legacy semantics and review actions temporarily unavailable as reviewAvailable: false; no shared Reviewed baseline; legacy receipts preserved); M05 remains partial: durable cross-file Feed read/paging/history is not built, Feed durable source cursors and complete monitoring/replay guarantees across lanes remain bounded (Feed is a bounded live preview of 12 files, 60 rows, 20 per file; Gazette manual check single-page and always incomplete; other sources preview-only), Feed filtered/selected-set truth is not built, and the full M05 replay acceptance scenario (257 matching revisions across three lanes and both languages, interrupt page 3, replay twice, insert an older item, correct one, exact identities with zero lost or duplicated matches, unfinished lanes never complete) is not yet proven end-to-end; M15 Stage 1 unified saved-evidence list (source-type/language filters, embedded saved clips, notes separate, bills/consultations metadata-only D-08) and bounded revision comparison (word/segment <del>/<ins>, explicit comparison unavailable) delivered in tree, while full unified timeline/full revision comparison remain bounded and S4 proof expansion remains deferred. S8 assignment/resolve delivered in tree via migration 0028 (requires migration apply) |
| Must | As a workspace manager, I want independent tenant retrieval and customizable RBAC so teams can safely scale | J8, J9 | M02 and workspace custom roles exist; admin/operations controls remain scoped separately |
| Should | As a political staffer, I want assignment with backup and due date so someone owns the response | J4 | S8 delivered in tree via migration 0028; hosted use requires operator apply |
| Should | As a policy analyst, I want reviewed cited briefs flagged when sources change so I do not reissue stale facts | J7, J8 | Saved brief correction review, statuses, revision and replacement link exist; automatic propagation beyond attested exact Gazette events is limited |
| Should | As a user, I want preview-only digests and opt-in toast/native alerts so I control interruptions | J6 | Digest preview-only; urgent alerts/notification delivery not implemented and blocked |
| Should | As a specialist journalist, I want obscure revisions with exact before/after text and original language | J3, J10 | Revision diff and source-only packet remain partial; S4 proof expansion deferred |
| Could | As an operator, I want a coverage health board and replay runbook so gaps are explained and recovered | J5 | M11 operations surface not built |

## 16. Current route anchors

Workspace routes use `/workspaces/:workspaceId/...` and carry French as `?lang=fr`, not `/:lang/workspaces/...`. Public localized routes use the `/:lang/...` prefix.

| Surface | Route |
|---|---|
| Landing and workspace list | `/`, `/workspaces`, `/workspaces/:workspaceId/feed` (single-workspace redirect, workspace-list link and invite acceptance land on Feed) |
| Workspace Feed (primary) | `/workspaces/:workspaceId/feed` |
| Workspace Inbox (secondary) | `/workspaces/:workspaceId` |
| Cross-file Feed | `/workspaces/:workspaceId/feed` |
| Policy files | `/workspaces/:workspaceId/files` |
| File setup and drafts | `/workspaces/:workspaceId/files/setup` |
| File feed, history and reader | `/workspaces/:workspaceId/files/:fileId` (history events, `?reader=...`, `?criteria=edit`) |
| File watch and Gazette | `.../watch`, `.../gazette` |
| Brief and saved briefs | `.../brief`, `.../briefs`, `.../briefs/:briefId`, `.../briefs/:briefId/edit` |
| File member-only share | `/workspaces/share/:token` |
| Saved brief snapshot share | `/brief-share/:token` (public capability link; `?lang=fr`) |
| Members, roles and keys | `/workspaces/:workspaceId/members`, `.../roles`, `.../keys` |
| Source records and library | `.../sources`, `.../records`, `.../briefings`, `.../watchlist` |
| Calendar and live | `.../calendar`, `.../live` |
| Workspace procurement | `.../procurement`, `.../procurement/alerts`, `.../procurement/organization`, `.../procurement/briefs/new` |
| Public procurement | `/procurement`, `/:lang/record/:chainId`, `/:lang/brief/:briefId` |
| Public ParlVu | `/:lang/parlvu/:sessionId` |
| Sign-in and docs | `/sign-in?continue=...`, `/docs` (French on docs via `?lang=fr`) |

## 17. Monitoring-surface IA reductions (19 December 2026)

These reductions change presentation and disclosures only; every fact, control, gate and truth boundary remains, and the source tree is not a hosted deployment claim.

| Surface | Current layout and disclosures | Preserved truth and controls |
|---|---|---|
| Policy files | Flat canvas; compact header with primary Set up a policy file action when the member can write; drafts and shared file lists where available; concise empty/viewer states; long monitoring and access onboarding prose inside an About monitoring and access disclosure (shown with the empty state); no per-file monitoring status on the list (status stays on the file and Watchlist surfaces). | Workspace gate/denial copy, resume/discard conflicts, viewer read-only access, creation security and audit. |
| Guided setup | Question → terms → review → confirm with one primary action per step; removed repeated descriptions/card chrome; optional exclusions fields in native disclosures that auto-open when a saved value or validation error is present; preview scope/zero-retrieval-unit copy inside the About this preview disclosure; errors still surface, jump and open. | Autosave/resume/discard/conflict/validation, question-only language truth, creation security and audit unchanged; preview/confirmation zero retrieval units retained in disclosure. |
| Saved sources | Library, search and filters primary; provision lookup in a quiet disclosure above the saved library; flat rows with concise metadata and screen-reader labels for type/language, official and file-evidence links; no excerpts in saved rows because the existing API does not return them (evidence via file link). | Workspace/read-only gates, lookup availability gates, empty/filtered/page empty copy, save-time attribution. |
| Watchlist and followed provisions | Items/state/last check/result/file/official link primary; filters and add-to-watchlist in disclosures; five compact columns with type/language folded into term meta; follow form preserved; followed-provision (policy-watch) rows flat with last check/result primary, recording window/source-as-of/revision hash in Check details, coverage caveat once per view. | Check/usage/charge gates, partial/uncertain/quota/unavailable audit states, no false all-clear, follow state truth. |
| Canada Gazette | Review lanes primary and flat; terms editor in a quiet disclosure; editions/coverage in Editions checked; blocked/exclusion explanation visible; feed boundary and charge stated once per surface. | Watch/check/add-to-brief/save conversion gates, dark-feature availability honesty, single-page incomplete manual check truth, D-08 metadata-only proof rules. |
| Briefs, editor and share | Brief document and explicit evidence/note/check selection primary; selection/skeleton help prose in quiet disclosures; brief editor scaffold and version history disclosed; saved-brief correction-needed marker visible with correction scope/limits, Gazette attestation and candidate lists in native disclosures; share audience boundary, per-link manage/revoke/correction and replacement workflow in native disclosures (replacement auto-opens on result/actionData; one shared reason hint); lists lead with title/status/date/action; recipient share states audience/fixed-snapshot/redaction boundary once at top plus one quiet fixed-snapshot/expiry/as-of line. | Explicit Add-to-brief selection/initialSelection/skeleton, immutable snapshots, RBAC internal/external links, expiry/revocation, correction/revision/replacement status, manual copy-only external delivery (no external email), token-once display, external redaction, no rights expansion. |
| Calendar, Live and ParlVu | Calendar removes generic description/circular date-badge chrome: day status text + agenda primary, official chamber link secondary; live source/timezone consolidated on one line, schedule sources in a disclosure; Live merges official player into session details, removes duplicate headings, compact offline availability strip, sitting-answer/marks panels reduced to dividers via scoped CSS; transcript unofficial/official caveat once, follow/announce controls in one toolbar, follow help disclosure; public ParlVu chrome de-emphasized via scoped CSS only. | Live source attribution, official links, ParlVu caveat, auth/availability/offline/no-session states, transcript languages/skip/download, marks/clips/citation actions, retention/permission rules, conditional live/status regions; no hosted, complete or all-clear claim. |
