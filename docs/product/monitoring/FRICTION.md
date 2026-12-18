# CivicSignal journey friction and pathway gaps

**Status:** living friction audit updated 18 December 2026 from current routes/components after journey waves 1–2 and the S8 workflow slice delivered in the source tree. The 16 December 2026 audit is retained as marked historical context through the status columns below; this is not a hosted deployment claim.
**Scope:** interaction friction, collapsed steps and missing pathway links. Excludes production data quality claims and unrelated procurement surfaces.
**Boundaries:** digest is preview-only; urgent alerts/notifications delivery is not implemented and remains blocked; S4 proof expansion and S9 source×language coverage matrix are not built/deferred; no external brief email delivery; S8 hosted use requires applying migration 0028; procurement V5.3/FIN-15/FIN-16 rules unchanged.

## 1. Highest-cost friction — status at 18 December 2026

| # | Friction (16 Dec baseline) | Status 18 Dec 2026 | Remaining friction or boundary |
|---|---|---|---|
| F1 | **Two different "create a file" paths** | **Resolved in tree.** Policy files has one primary "Set up a policy file" link to guided setup; the competing title-only blank-create form is gone. Saved setup drafts are listed with Resume and Discard. | Review → Confirm remains an explicit two-step decision; setup confirmation still shows retrieval-unit copy (see §4). |
| F2 | **Editing watch terms does not edit the current file** | **Partially resolved in tree.** The file page provides in-place `?criteria=edit` with preview and audited revision on the same file ID; it never starts a second file. | File settings still exposes an "Edit watch terms" link to the generic setup route rather than the file's in-place editor. |
| F3 | **A feed record cannot become evidence directly** | **Partially resolved in tree.** Proof-gated Save to file / Add to brief actions exist on file feed rows, cross-file Feed rows and the reader for proof-capable records (committee, committee-report, hansard, bill, saved statute and linked saved Gazette events). | Non-proof sources (consultations, publications, funding, written questions and ordinary Gazette watch rows) remain copy-citation / official-link / note only. S4 proof expansion is deferred. |
| F4 | **Prepare brief CTA is hidden until evidence exists** | **Partially resolved in tree.** Briefs tab is visible; Add to brief on a proof-capable Feed row or reader opens the brief with that source selected; a live clip can be cited and added in one action. | File header primary CTA is still gated on saved evidence/Gazette presence, and non-proof rows still need a note or manual citation before briefing. |
| F5 | **Saved briefs have no share or revise action** | **Resolved in tree.** Saved brief detail supports Share snapshot (internal/external audience, 7/30-day lifetime, RBAC capability check, revoke with reason), correction status, replacement link/reissue and Create revision; old links show superseded/correction states. | External brief delivery by email is not implemented; share links are copied manually. Member file shares in File settings remain separate and share the whole file. |
| F6 | **Evidence is split into three mental models** | **Partially addressed; open.** Proof-gated row actions reduce copy/paste for some sources, but saved sources, Gazette references, notes, provision checks and feed rows are still separate collections. | One typed Evidence list with type/source/language/revision filters is not built; notes remain separate interpretation objects. |
| F7 | **Daily work is spread across tabs** | **Resolved in tree (core).** Workspace home is Inbox-first with personal unread preview and coverage gaps; single-workspace post-login lands in Inbox; cross-file Feed is one click from Inbox navigation. | Inbox unread preview remains bounded until durable inbox paging (M05) lands; source/record/briefing lists remain secondary below the Inbox. |
| F8 | **Feed reveals information in layers** | **Partially resolved in tree.** Cross-file Feed explains "Why this matched", groups rows, shows coverage and truncation bounds (12 files / 60 rows / 20 per file, not an all-clear), supports flags/dismiss+undo, proof-gated actions and an in-place reader preserving filters/scroll/URL/focus. | The preview is bounded rather than durably paged; truncation notices remain; S9 source×language coverage matrix is deferred. |

## 2. Steps and pathways — baseline vs current

| Pathway | 16 Dec baseline (historical) | Current 18 Dec tree | Remaining change |
|---|---|---|---|
| Create a monitored file | Fill setup → Save and review → Review → Confirm; competing Save draft branch. | Guided setup autosaves a draft while editing with optimistic version/conflict handling; explicit Save draft, Save and review, review/Confirm decisions; drafts resume or discard in Files. | Reduce lingering setup billing-cost copy; keep explicit review/confirm decisions. |
| Add missing French terms | Feed warning → generic setup route as separate draft. | File page has in-place criteria editor (`?criteria=edit`) with preview/save and audited revision on same file ID. | File settings' Edit watch terms link still targets the generic setup route. |
| Preserve a feed match | Open row → reader → Copy citation → close → notes/sources → paste → Prepare brief. | Proof-capable Feed row/reader offers Save to file / Add to brief; reader opens in place; flags and dismiss+undo available. | Non-proof sources still copy/note only; S4 proof expansion deferred. |
| Share a reviewed brief | Saved brief detail offered Copy/back only; file-level member share shared whole file. | Saved brief has Share snapshot with audience, 7/30-day lifetime, RBAC capability, revoke, correction statuses and replacement link. | Manual link copy; no email delivery. |
| Revise a saved brief | Saved brief → back to file → re-select sources/notes → save new snapshot. | Saved brief has Create revision; correction review can attest/save exact Gazette corrections and reissue while marking prior link superseded. | Automatic correction detection beyond attested exact Gazette events is limited. |
| Reach a file from a watch result | Overview/Watchlist -> file -> locate feed item. | Procurement watch rows preserve record/return context and workspace watch links; monitoring Inbox/Feed rows link to file events. | Durable cross-view deep-link context remains limited by bounded inbox paging (M05). |
| Find a chain from workspace procurement | No link from workspace procurement to public catalogue. | **Resolved in tree.** Workspace watch views include Find a chain to public `/procurement` with safe `from` return context; catalogue links back to workspace watch. | None in scope. |
| Confirm a watch saved after returning to record | Watch redirect returned to record with no confirmation or workspace link. | **Resolved in tree.** Watch returns to exact record anchor `#watch` with signed-in saved-watch confirmation, Open your watch and Add to brief; cookie-bearing HTML is `private, no-store`; anonymous HTML/JSON stay publicly cached without viewer state. | None in scope. |
| Build procurement brief from watched/added chains | Brief builder loaded only first 100 chains and filtered client-side; watched chains outside slice unavailable. | **Resolved in tree.** Server-side bounded search/pagination over all published chains; watched and added chains pinned/selectable on every page; hidden selections preserved across search/page; 3–10 enforced; Add to brief preselects chain; public brief remains observation-dated. | Drafts/edits not added; no external brief email delivery. |
| Cite a saved live clip into a brief | Saved clip could be cited into saved sources; brief selection was a separate trip. | **Resolved in tree.** Saved/duplicate clip offers `cite-clip-to-brief` in one action from live panel and file clip list; existing Cite this clip remains; server derives citation/excerpt/rights from stored clip. | No rights/excerpt expansion; gate applies. |
| Assign, resolve and hand off an event | No assignment or resolution controls. | **Delivered in tree via additive migration `services/home/auth-migrations/0028_policy_file_event_workflow.sql`.** Assignment, backup, due date, resolve/reopen, per-user unread separate, append-only history, viewers read-only, editors assign readable members, membership loss shown and history preserved. | Hosted use requires an operator to apply migration 0028. |

## 3. Missing pathway links — status

1. **Discover → save:** resolved for proof-capable rows/reader; non-proof sources remain copy/note until S4 (deferred).
2. **Save → brief:** resolved via proof-gated Add to brief and live clip `cite-clip-to-brief`; non-proof rows still require note path.
3. **File → change criteria:** resolved on file page via in-place `?criteria=edit`; file settings link cleanup remains (§4).
4. **Alert → action:** S8 assignment/backup/due/resolve/reopen delivered in tree via migration 0028 (requires migration apply hosted); personal unread/review remains independent; urgent alert delivery is blocked and digest is preview-only.
5. **Brief → share/correct:** resolved for saved brief snapshot share, revoke, correction status, revision and replacement link; manual link copy remains because email delivery is not implemented.
6. **Coverage gap → repair context:** conservative stored-observation gaps and links exist; S9 source×language coverage matrix and operator runbook remain deferred.
7. **Admin → role management:** custom workspace roles with capability mappings and append-only audit exist; admin operational controls remain separate.
8. **Persona setup → source-only packet:** source-only brief audience/export template with arbitrary feed records is not built; briefs still assemble saved sources, notes and checks.

## 4. Micro-friction and copy — current

- Setup review still renders "Preview and confirmation use zero retrieval units." operational billing language in a user's setup task.
- File settings and file page split watch/criteria controls: the inline criteria editor is on the file page, while File settings' "Edit watch terms" still links to the generic setup route. "File settings", "Watch setup", "Links", "Shares" and "Watch terms" remain separate disclosures.
- File header primary CTA still hides "Prepare brief" until saved evidence/Gazette exists; proof-capable Feed rows mitigate this through Add to brief, but non-proof rows still rely on notes/copy citation.
- Feed bounds and counts are now stated explicitly (12 files / 60 rows / 20 per file and truncation notices), but the bounded preview still requires a reader to understand that it is not all history or an all-clear; durable paging (M05) is not built.
- Brief selection no longer defaults every saved source to selected; Add to brief selects only the added source.
- Evidence empty copy now names supported feed rows ("Search for a federal provision or save a supported source from its feed row."); one unified evidence list is still unbuilt.
- Invitations and saved brief share links are shown once and must be copied manually; no email delivery exists for either.
- Digest preview is explicitly preview-only; urgent alerts/notifications delivery is blocked and not implemented.
- S4 proof expansion and S9 source×language coverage matrix are deferred; no new data or legal-effect claims are added.

## 5. Remaining fix order

1. **Close the file settings → setup detour** so Edit watch terms opens the file's in-place criteria editor.
2. **S4 proof expansion** for remaining non-proof source families. **S9 source×language coverage matrix** for source granularity. Both deferred pending rights/product decisions.
3. **Durable inbox paging (M05)** to replace bounded unread preview and reduce remaining Feed/Inbox truncation friction.
4. **Notify delivery gates (M09):** keep digest preview-only and urgent alerts blocked until opt-in, permission and delivery prerequisites are separately approved.
5. **Manual invite/share copy and email delivery:** keep one-time links copyable; external brief email delivery remains out of scope.
6. **Operator coverage runbook and source-specific cadence** (J5) remain open.
