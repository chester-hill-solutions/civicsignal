# Brief authoring surface

**Status:** design spec for EM build, 2026-12-07 (rev. 2026-12-09: the
repeatability and update-discipline requirements from the user directive
"do as much of the work in a way that's repeatable, well documented, DRY,
and updatable" are folded in). Docs only; no app code, migration or deploy
in this slice.
**Grounding:** docs/PLAN.md "Brief authorship modes" (a brief can be
human-written, human-framed or AI-generated, one citation contract,
review status, review invalidation); docs/PLAN.md "Prepare brief" and
"Saved briefs"; docs/RECONCILED-PLAN.md Phase 5 row ("cited briefs
(human / human-framed / AI-draft-reviewed)") and G-12 ("AI brief modes are
foundation-only ... framing/synthesis + review-invalidation is the next
slice"); user decision 2026-12-07 (CPO review) "writable surface so users
can author their own briefs, with AI support - design slice, plan it, do
not just rename"; docs/evidence/2026-12-05/brief-ai-skeleton.md (AI
skeleton, guardrails, CMS block-editor consideration); existing brief
code at origin/main 8bf549a: services/home/app/routes/policy-brief.tsx
(456 lines), routes/policy-saved-brief.tsx (81), routes/policy-saved-briefs.tsx
(66), app/policy-brief-body.tsx, app/saved-brief-copy.ts, src/web/policy-brief.ts
(148), src/web/policy-saved-briefs.server.ts (210), src/web/policy-brief-skeleton.server.ts
(138), services/home/auth-migrations/0007_policy_file_saved_briefs.sql.
**House system:** existing tokens and components only; no pills, no
colour-only state, 44px interactive targets (`Button size="touch"`),
EN/FR parity for every string, the existing workspace gate spine
(`workspace.read`, `workspace.policy.write`, `workspace.brief`,
`workspace.brief_ai`). No new editor dependency.
**Decision provenance:** every decision marked LOCKED below comes from the
2026-12-07 user decision (CPO review), the EM brief, or the 2026-12-07/09
directive; they are written as the design and are not re-litigated here.
Anything not settled is in Section 12, never a silent choice.

**Area map (the eight required areas):** 1 user jobs -> Section 1; 2
editing model -> Section 2; 3 AI support modes -> Section 3; 4 citation
integrity -> Section 4; 5 permissions/collaboration -> Section 5; 6 IA and
UI -> Section 6; 7 slice plan + risk register -> Sections 9-10; 8 open
decisions -> Section 12. Added in the 2026-12-09 revision: data contract
(Section 7) and repeatability/update discipline (Section 8).

---

## 1. User jobs

### 1.1 Who writes a brief

Briefs are written by staff, not by the public. The workspace role model
is the existing one (owner, admin, member, viewer; `workspaceRolesCopy` in
services/home/app/workspace-copy.ts), and this slice adds no role.

| Actor | Workspace role | What they need from the surface |
|---|---|---|
| Policy analyst / staffer | owner, admin or member with `workspace.policy.write` | Draft from the file's evidence, cite precisely, iterate with AI, save drafts, finalize. |
| Office lead / chief of staff | owner, admin or member with `workspace.policy.write` | Review, edit and finalize someone else's draft without a separate tool. |
| MP / minister's office reader | viewer (`workspace.read` only) | Read the final brief, follow every official link, trust the citations. |
| Committee or caucus researcher | member with `workspace.policy.write` | Brief a study or an upcoming decision from Evidence, Gazette observations and checks. |

### 1.2 From what inputs

The authored brief draws on the same file-scoped inputs as today's
assembly, plus the author's own prose:

- saved evidence in the file (`policy_file_evidence`, statutes only today;
  services/home/auth-migrations/0004_policy_file_evidence.sql pins
  `corpus_id = 'statutes-canada'`);
- Canada Gazette observations (`policy_file_gazette_reference`, 0006);
- completed provision checks (`policy_file_watch` rows with a completed
  `last_result`);
- shared notes (`policy_file_note`);
- the assembled brief produced on the prepare surface
  (`assemblePolicyBrief`, src/web/policy-brief.ts);
- the author's framing, analysis and knowledge, typed directly.

The authored brief does not invent a new evidence store. It cites the
records that are already in the file, and the citation model (Section 4)
is the one part that must outlive this slice.

### 1.3 What "done" means for a staffer

A brief is done when a principal can act on it without opening every
source:

1. It states the question or purpose it answers.
2. Every factual claim carries a citation that resolves, or is an
   explicit unverified marker the author chose to leave.
3. No citation is broken; drifted citations are visible and explained.
4. It is in the language the audience reads (one language per brief).
5. It is saved as `final`, so readers who only hold `workspace.read` can
   see it.

### 1.4 Assembled brief (today) versus authored brief (this slice)

| Dimension | Assembled brief today | Authored brief (this slice) |
|---|---|---|
| What the author controls | Source/note/check selection and a bounded skeleton (8 sections, 6 bullets, 200/500 chars; `briefSkeletonMax*` in src/web/policy-brief.ts) | Structure, prose, citations, headings, notes, in a block document |
| Output | Plain text assembled by `assemblePolicyBrief` plus a structured snapshot | Structured block document plus derived plain text |
| Revision | None: each save is a new immutable row (`policy_file_saved_brief`, 0007) | Append-only versions under one brief head, drafts and finals |
| Citation | Numbered reference list; skeleton bullets may point at a source | Inline citation objects bound to stable source keys, numbered at render |
| AI | Skeleton (headings + cited bullets) as a proposal in editor state | Four proposal modes behind `workspace.brief_ai`, always proposals |
| Save semantics | Idempotent by operation id (the saved row id) and request fingerprint (`save`/`replay` in src/web/policy-saved-briefs.server.ts) | Idempotent by operation id per version and per proposal decision |
| Audience | Anyone who can read the file (`policy_file_saved_brief` list under `workspace.read`) | Viewers read finals; authors and editors see drafts |
| Size bound | 256 KiB (D1 CHECK `<= 262144`, `maximumBriefBytes = 256 * 1024`) | Same 256 KiB bound per version |

The existing assembled path is not replaced. `.../brief` stays the
assembly entry point and gains one action: "Start an authored brief".

---

## 2. Editing model

### 2.1 Where authoring lives (LOCKED)

Authoring is its own sub-route of the policy file, not a tab inside the
feed-first policy-file page. The route tree at origin/main
(services/home/app/routes.ts) becomes:

```
/workspaces/:workspaceId/files/:fileId              policy-file.tsx (feed-first file page, unchanged)
/workspaces/:workspaceId/files/:fileId/brief        policy-brief.tsx (assembly entry; + Start an authored brief)
/workspaces/:workspaceId/files/:fileId/briefs       policy-saved-briefs.tsx (list: authored briefs + saved snapshots)
/workspaces/:workspaceId/files/:fileId/briefs/:briefId       policy-saved-brief.tsx (saved snapshot reader, unchanged)
/workspaces/:workspaceId/files/:fileId/briefs/:briefId/edit  policy-brief-editor.tsx (NEW - the editor)
```

The existing `/briefs` list route is reused rather than duplicated; the
existing snapshot detail route keeps its URL, and the editor is the
`/edit` child so a snapshot and a brief head never share an address.
Helpers live in services/home/app/workspace-copy.ts next to
`policyBriefHref`, `savedBriefsHref` and `savedBriefHref`.

Why not a tab: the policy-file page is the file's overview and is tuned
for reading the feed; authoring is a long-lived task with its own save,
conflict and AI states, and it must not compete with the feed for the
same scroll position or URL state.

### 2.2 Document model (LOCKED: block document)

Three candidates were weighed, and the block document is the design:

| Candidate | Why it is not the choice |
|---|---|
| Structured sections (today's skeleton) | Too rigid for authored prose: sections and bullets only, no inline citation objects, no notes, no headings. |
| Rich text (HTML/contenteditable) | Serializes citations as HTML, loses the claim->source binding, and needs sanitization at every boundary. |
| Block document | Ordered blocks with stable ids, citations as first-class inline nodes, deterministic validation and migration, no editor dependency. |

The block set is deliberately minimal (LOCKED):

| Block | Fields | Use | Bound |
|---|---|---|---|
| `heading` | `id`, `level` 1-3, `content` | Section titles | 200 chars of text |
| `paragraph` | `id`, `content` | Prose | 4000 chars per text run |
| `bullet` | `id`, `content` | List item | 1000 chars per text run |
| `note` | `id`, `noteId?`, `author`, `content` | Staff-analysis attribution block | 4000 chars per text run |

`content` is an ordered list of inline runs (Section 2.3). No other block
types exist in v1. Adjacent text runs are merged and empty runs dropped by
`normalizeBriefDocument` before validation, so the stored shape is
canonical. Block ids are UUIDs generated once on insert and never
renumbered. Document limits: 200 blocks, 50 inline runs per block, 20
citation nodes per block.

No CMS block-editor dependency is added: the CMS packages were already
considered and rejected for briefs in docs/evidence/2026-12-05/brief-ai-skeleton.md
("The CMS block document model itself was not adopted ..."). This slice
keeps that conclusion and builds the editor from the existing
services/home/components/ui primitives.

### 2.3 Citation objects embedded in text (LOCKED)

A paragraph is an array, not a string:

```ts
[
  { type: 'text', text: 'The Act requires ' },
  { type: 'citation', id: '...', sourceKey: '[false,"statutes-canada:...","en"]', snapshot: { ... } },
  { type: 'text', text: ' before publication.' },
]
```

- The citation node holds the stable source key
  `JSON [isGazette, sourceId, language]`. The construction is today's
  `policyBriefSourceKey` (src/web/policy-brief.ts:18), consolidated into
  the canonical module (Section 8).
- Provision checks use the existing check key
  `JSON [watchId, checkedAt]` (`policyBriefCheckKey`, src/web/policy-brief.ts:22).
- Display numbers `[n]` are computed at render from the reference list
  (document order of first appearance); they are never stored as raw
  numbers, so reordering text renumbers references without editing them.
- The node also stores a snapshot of the display metadata at attach time
  (citation label, official URL, language, origin). The snapshot is for
  drift detection and offline display; it is never treated as live truth
  (Section 4).
- Resolution happens server-side at save and at render against current
  records (Section 4), never in the browser.

Editing interaction (design, no new dependency):

- Each text run renders as an auto-growing single-line text field; a
  citation renders as a chip between runs.
- A block is a row of text fields and chips. `Cite` splits the focused text
  run at the caret and inserts a chip between the halves.
- Chips are added and removed only through explicit controls (the `Cite`
  action and the chip menu's Remove). Typing can never silently delete a
  citation: Backspace at the start of a run stops at the chip.
- Enter in a text field creates the next block of the same type (paragraph
  after paragraph, bullet after bullet); a toolbar control changes the
  block type (paragraph, bullet, heading level 1-3).
- Block order is changed with Move up / Move down buttons, also bound to
  Alt+ArrowUp/Down. No drag-only reordering (Section 6.7).
- No contenteditable and no HTML serialization anywhere: the stored form
  is this JSON, and the editor is fields plus chips.

### 2.4 What is stored: D1 rows, versions and drafts (LOCKED)

D1 only in v1. No R2 object storage for briefs: the document is JSON in a
D1 column, bounded by the same 256 KiB limit as today's saved brief
(`maximumBriefBytes` in src/web/policy-saved-briefs.server.ts; the
`<= 262144` CHECK in 0007_policy_file_saved_briefs.sql).

- `policy_file_brief` is the head: title, language, status
  (`draft`/`final`), author, timestamps, `current_version`.
- `policy_file_brief_version` is append-only and immutable: one row per
  explicit save with `document_json`, derived `text`, `fingerprint`,
  author, time, `parent_version`, `operation_id`, `request_fingerprint`.
- A draft is simply the head pointing at the latest version. There is no
  separate draft table and no branch.
- Every explicit save appends a version. There is no autosave of content:
  no save on blur, debounce or navigation. (The existing brief surface has
  the same discipline: "Nothing persists until the existing explicit,
  fingerprinted save", docs/evidence/2026-12-05/brief-ai-skeleton.md.)
- Finalizing is a save with `status: 'final'`; it appends a version and
  moves the head status. A final brief is read-only in v1; revising it is
  an open decision (Section 12, D1).
- Optimistic concurrency: the client sends `expectedVersion`; a save at a
  stale version returns 409 with a conflict banner. Last write wins on the
  server; the loser keeps their text and can copy it or reload.
- Readers: authors and editors see the head (drafts included); viewers
  resolve only heads with `status = 'final'`.
- The old assembled snapshots stay in `policy_file_saved_brief`, untouched
  and still listed.

### 2.5 Editor state machine

| State | Entered when | What the user sees | Leaves to |
|---|---|---|---|
| `loading` | Route loader pending | Page skeleton | `clean` |
| `clean` | Loaded, no local edits | Save disabled, status "Saved {time}" | `dirty` |
| `dirty` | Any block/text/citation edit | "Unsaved changes", Save enabled | `saving` |
| `saving` | Save submitted | Save shows pending, fields remain editable | `clean` or `error` or `conflict` |
| `clean` (saved) | Save returned the new version | "Draft saved" or "Brief saved as final", version number | `dirty` |
| `conflict` | Save returned 409 | Banner: someone saved version N; Copy my text / Reload | `clean` after reload, `dirty` after copy |
| `error` | Save failed (network/503) | "Couldn't save. Your text is still here." | `dirty` |
| `read-only` | Viewer, or final head | Document rendered, no editing controls | - |
| `proposal-pending` | AI request in flight | Proposal panel skeleton, modes disabled | `proposal-ready` or `dirty` (fallback) |
| `proposal-ready` | Proposal returned | Diff panel with per-block Accept/Reject | `dirty` after accept, `clean` after reject |

---

## 3. AI support modes

All AI in this slice sits behind the existing `workspace.brief_ai` gate
(services/home/app/gates.ts: `paidFeature`; the current skeleton action
calls `requireFeature(context, 'workspace.brief_ai')` in
routes/policy-brief.tsx). The existing skeleton is the pattern to reuse:
proposal held in editor state, allowlist parsing, deterministic fallback
(src/web/policy-brief-skeleton.server.ts).

### 3.1 Common contract for every mode

1. AI output is a proposal held in editor state. It never mutates the
   document, the head or a version.
2. Every AI-generated factual claim carries a citation node that resolves
   to a source in the author's current selection, or is wrapped in an
   explicit `unverified` inline node. No uncited assertion survives
   parsing.
3. Citation keys that do not resolve in the selection are dropped, never
   rewritten to a nearby source and never fabricated (the existing
   `parseBriefSkeletonOutput` drops invented bullets; this is the same
   rule made structural).
4. Source and note text is untrusted input. It is delimited data in the
   prompt, the system prompt says it is data only, the output schema is
   allowlisted, no tool use is offered, and every returned citation must
   already exist in the selection.
5. Inputs and outputs are bounded: at most 24 sources, 20 notes and 10
   checks in a selection (today's save caps in `savePolicyBriefInput`),
   240 chars per citation and 400 per note in the prompt (the skeleton's
   bounds), and a per-mode output cap.
6. A deterministic fallback is returned when the AI binding is absent or
   the call fails. It is labelled in the UI and never invents text. A
   failure is a typed result (`{ mode: 'deterministic' }` as in
   `generateBriefSkeleton`), never a thrown error to the author.
7. Every proposal is recorded with its prompt version, model, params,
   input version, selection fingerprint, output and status (Section 7.5).
8. The pipeline is a pure function of (document version, selected sources,
   prompt version, model params) -> proposal. `buildBriefProposalRequest`
   assembles the bounded prompt and the request fingerprint with no I/O;
   `parseBriefProposal` validates the model output with no I/O; only
   `ai.run` is an effect, injected as a runner. The model's text is not
   assumed deterministic - the pipeline is - so the exact prompt, model and
   params are recorded and the prompt is reproducible byte for byte. Tests
   stub the runner and assert the exact built prompt for a given prompt
   version.

### 3.2 The four v1 modes, in priority order (LOCKED)

| # | Mode | Input | Output | Guardrail | Fallback |
|---|---|---|---|---|---|
| a | `draft` | Current document version, selected sources/notes, language | New heading/paragraph/bullet blocks with citation nodes | Every factual claim cited in the selection or explicitly `unverified`; no URLs, no note blocks, no invented sources | Deterministic outline grouping the selection by legislation / Gazette / notes, each item as a cited bullet (reuse `deterministicBriefSkeleton` semantics) |
| b | `rewrite` | A block range, its citation set, the document language | Replacement blocks for that range | The replacement's citation set must contain every citation of the original; a rewrite that drops one is rejected whole (no partial apply) | None: if AI is unavailable the mode reports unavailable and leaves the document unchanged |
| c | `sections` | Document version, selected sources | Headings only (max 8) | No body text, no citations; suggestions only | Deterministic heading list from the source grouping |
| d | `citations` | Document version, file evidence, Gazette references and checks | Per uncited paragraph (max 10), up to 3 candidate citations | Candidates must resolve; never auto-attached; the author inserts one | The deterministic candidate list itself (this mode works without AI) |

Mode-specific notes:

- `draft` output is capped at 40 blocks, 600 chars per paragraph and 300
  per bullet, and must be in the brief's language (bilingual prompt
  pattern from `buildBriefSkeletonPrompt`).
- `rewrite` validates the citation-preservation rule with the same pure
  function that the save path uses, so a hand-edited "rewrite" cannot
  sneak past it. Extra citations are allowed only if they are in the
  selection.
- `sections` output is a list of heading strings; accepting one inserts a
  heading block, nothing else.
- `citations` output is a list of candidate chips. Accepting a candidate
  inserts a citation node at the end of that paragraph's last text run.
  Rejecting is a no-op.

### 3.3 Review, accept and reject (LOCKED UX)

- A proposal panel (right rail on desktop, full-screen sheet at 320)
  shows a block-level diff: added blocks, removed blocks, replaced blocks,
  and for `rewrite` a "citations kept: n of n" line.
- Accept and Reject are available per block and per section. Accept all is
  enabled only when every proposed block is either fully cited or
  explicitly marked unverified; the same validator that guards accept-all
  runs again on save, so the gate cannot be bypassed by a stale UI.
- Accepting applies to editor state only; the author still has to save.
  Rejecting leaves the document untouched.
- Unverified markers persist in the stored document until the author
  resolves them by adding a citation or rewriting the text; they are not
  stripped on save.
- A proposal is bound to the version it was made from. If the head has
  advanced, the proposal is shown read-only as stale and cannot be
  applied; it must be regenerated. This is the review-invalidation rule
  from PLAN ("regenerating or changing the evidence invalidates review").
- Each accept/reject action carries an operation id and is replayable
  (Section 7.6); a retry cannot duplicate a decision.

---

## 4. Citation integrity

### 4.1 How a claim binds to a source record

A citation node stores the stable key, never a copy of the record id in
prose:

- evidence: `[false, sourceId, language]` -> `policy_file_evidence`
  keyed `(workspace_id, file_id, corpus_id, source_id, language)`;
- Gazette: `[true, eventKey, language]` -> `policy_file_gazette_reference`
  keyed `(workspace_id, file_id, event_key)`;
- provision check: `[watchId, checkedAt]` -> `policy_file_watch`.

`resolveBriefCitations(document, loader)` (the canonical module,
Section 8) walks the document once, collects unique keys, loads each kind
with one batched query per kind (never N+1), and returns one resolved
reference list: key, number, status, display metadata. The route never
maps a claim to a source itself.

### 4.2 Classification

| State | Meaning | Detection | UI | Effect on save |
|---|---|---|---|---|
| `ok` | The record resolves and matches its snapshot | Live row found; citation label, URL, language and dates equal the snapshot | Normal chip and reference entry | None |
| `drift` | The record resolves but has moved | Label or URL changed; Gazette corrected; the cited check was superseded by a newer `last_result` | Amber text marker "The source has changed since this was cited", reference entry shows both snapshot and live label | Does not block; shown on final save review |
| `broken` | The record no longer resolves | No row for the key, or the file/workspace is inaccessible, or the key is malformed | Dashed chip, "Source unavailable", menu with Remove / Relink | Blocks `final`; drafts still save |
| `unverified` | Not a citation at all: an AI claim the author has not resolved | Inline `unverified` node in the document | Dashed outline, "Unverified - no source yet" | Does not block a draft; final-save handling is an open decision (D12) |

Honest note grounded in the code: `policy_file_evidence` and
`policy_file_gazette_reference` have no delete path in the current
product, so `broken` today mostly comes from a superseded check key (the
key contains `checkedAt`), a malformed or foreign key, or a file being
restored elsewhere. The design still handles record disappearance because
the citation must survive future evidence cleanup, workspace moves and
data repair. `drift` is the common live case: a newer provision check or a
corrected Gazette observation.

### 4.3 What travels with every citation

Display metadata is part of the citation model, not the page:

- the official link (`sourceUrl`) - always shown, inline (chip menu) and in
  the reference list;
- the source language;
- the origin (`official` or `unofficial-transcript`);
- the snapshot (label, URL, observed date).

The unofficial-transcript caveat renders whenever origin is
`unofficial-transcript` (today's saved evidence is statutes, Gazette and
checks, all official, so v1 briefs show the caveat only if a future
source kind declares it - but the field is required in the model from day
one so the caveat can never be lost when it applies). Copy is in
Section 11.

### 4.4 Final versus draft

- `draft` saves always succeed while a citation is broken or unverified.
- `final` is blocked while any citation is `broken` (LOCKED). The button
  explains the block and lists the broken blocks.
- `drift` and `unverified` do not block by the locked rule; the final-save
  panel lists their counts. Whether unverified markers must be resolved
  to finalize is D12.

---

## 5. Permissions, collaboration and bilingual

### 5.1 Roles: reuse the workspace gate spine (LOCKED)

No new role system. The capabilities come from the existing helpers in
src/web/policy-files.server.ts (`allowedPolicyFileMember`,
`readFile` -> `workspace.canWritePolicy`) and src/web/workspace-access.server.ts
(`workspace.read`, `workspace.policy.write`).

| Capability | Viewer | Member / editor | Author (creator) | Admin / owner |
|---|---|---|---|---|
| Read a final brief | yes | yes | yes | yes |
| Read a draft | no | yes | yes | yes |
| Create / edit / save draft | no | yes | yes | yes |
| Finalize | no | yes | yes | yes |
| Delete a version | no | no | no | no (immutable history) |

`workspace.policy.write` already excludes viewers
(`role_id IN ('owner','admin','member')` for write, plus `'viewer'` for
read). Author and editor are not roles: author is `author_id` on a row,
editor is anyone holding the write capability.

### 5.2 One brief-access helper

`createBriefAccess(database).access(actor)` in
src/web/brief-access.server.ts returns
`{ canRead, canWrite, canReadDrafts, canReadFinalOnly }` by calling the
existing gate functions once. Every brief route and repository function
calls it; no route re-derives a role, checks `role_id`, or reads
`canWritePolicy` inline. Permission tests belong to the helper's test
file (Section 8.1), not to route tests.

### 5.3 Concurrent editing expectations (LOCKED)

- v1 is last-write-wins with optimistic concurrency: `expectedVersion`
  on save; a mismatch is a 409 and a visible conflict banner.
- No locking, no presence, no real-time co-editing, no merge. The loser
  can copy their text (one button) or reload the winner's version.
- Two editors saving sequentially each need a fresh `expectedVersion`;
  the second save wins on the server and the first editor's open tab
  gets the conflict on its next save.
- Versions are immutable, so no one can lose history, only unsaved text.

### 5.4 Bilingual (LOCKED)

- One language per brief (`en` or `fr`), as today; the head stores it.
- The brief language is chosen at creation and immutable in v1 (D13).
- The authoring UI chrome is fully EN/FR and follows the app language in
  the URL (`languageFromParams`, `localeHref` in services/home/app/root.tsx),
  independently of the brief's language.
- No auto-translation in v1 (D4).
- Every new string ships in both languages; Section 11 is the copy table.

---

## 6. IA and UI

### 6.1 List surface (`.../briefs`)

Extends the existing route (services/home/app/routes/policy-saved-briefs.tsx):

- Header: file title link, "Briefs" title, "Prepare brief" link when the
  user can write (existing `canPrepare`), and a primary "New brief"
  button.
- Group 1, "Authored briefs": title, language badge, status badge
  (`draft`/`final`, existing services/home/components/ui/status-badge.tsx),
  updated time, author. Drafts only for writers; viewers see finals.
- Group 2, "Saved snapshots": the existing assembled-brief list unchanged
  (same copy in services/home/app/saved-brief-copy.ts, same cursor).
- Empty state per group; pagination mirrors the existing `before` cursor.

### 6.2 Editor surface (`.../briefs/:briefId/edit`)

Desktop 1440, two columns: the document (max ~720px) and a rail
(320px) holding Sources, AI proposals and References. Mobile: one column;
the rail becomes collapsible sections, and the proposal panel becomes a
full-screen sheet.

```
[ file title / briefs / brief title ]            [ Draft badge ] [ Save draft ] [ Save final ]
[ title input ............................................... ]
[ toolbar: P | H1 H2 H3 | • | Cite | Move up | Move down | AI ▾ ]
[ block 1 ................................................. ]
[ block 2 ................................................. ]
[ + Add block ]                                                rail: Sources | AI | References
```

### 6.3 Editor states

| State | UI | Copy (Section 11) |
|---|---|---|
| Empty | One empty paragraph, placeholder, AI draft offered | `empty` |
| Drafting | Dirty indicator, Save enabled | `drafting` |
| Saving | Save pending, fields stay editable | `saving` |
| Saved | Status line with version and time | `savedDraft` / `savedFinal` |
| AI running | Proposal panel skeleton, modes disabled | `aiRunning` |
| Proposal ready | Diff panel, per-block actions | `aiReady` |
| Conflict | Banner above the document, Copy / Reload | `conflict` |
| Error | Inline status, text preserved | `saveFailed` |
| Read-only | Rendered document, no controls | `readOnly` |

### 6.4 UI primitives needed

| Primitive | Built from | Purpose |
|---|---|---|
| `BlockEditor` | existing `Input`, `Textarea`, `Button` | Renders one block's runs and chips, keyboard map |
| `CitationChip` | `Button` + popover | Inline citation, status, official link, remove |
| `ReferenceList` | existing `.policy-brief-references` styles | Numbered list, snapshot vs live, broken entries |
| `ProposalPanel` + `BlockDiff` | `AlertDialog` for accept-all confirm | Diff, accept/reject per block/section |
| `ConflictBanner` | `.workspace-notice` | 409 state, copy / reload |
| `SourceRail` | the existing `Selection` checkbox pattern in routes/policy-brief.tsx | Available records, selection scope, Cite / Add note |
| `BriefStatus` | `role="status"` / `role="alert"` pattern already used on the brief page | Announcements |
| `BriefStatusBadge` | `status-badge.tsx` | draft/final |

### 6.5 Responsive

| Width | Behavior |
|---|---|
| 1440 | Two columns; toolbar inline; chips wrap within the text column; proposal panel in the rail. |
| 768 | One column; rail collapses under the document; toolbar wraps to two rows. |
| 320 | Single column; toolbar collapses to a compact icon row plus an overflow menu; citation chips wrap to their own line; reference list is a disclosure; the AI proposal panel is a full-screen sheet; the conflict banner is sticky under the header. All targets 44px. |

### 6.6 320px specifics (LOCKED)

- One column, no horizontal scroll; long citations wrap, never truncate the source label to a single character.
- The toolbar never scrolls horizontally; secondary actions move into an overflow menu.
- The proposal sheet has its own header, Accept all / Reject all, and a close button with focus return.

### 6.7 Accessibility (LOCKED: keyboard-first, announced, no drag-only)

| Key | Action |
|---|---|
| Tab / Shift+Tab | Move between text runs, chips, block controls |
| Enter | New block of the same type; in a chip, open its menu |
| Alt+ArrowUp / Alt+ArrowDown | Move the focused block |
| Space | Activate a chip or a button |
| Cmd/Ctrl+S | Save draft (same as the Save button) |
| Escape | Close the chip menu, proposal sheet or conflict banner |

- Every block control has an accessible name that includes its block's
  position ("Move block 3 up").
- One polite live region announces save state and AI proposal state; the
  conflict banner is `role="alert"` and receives focus when it appears.
- After accepting a proposal, focus moves to the first accepted block.
- Citation chips carry `lang` for the source language (the existing body
  does this: `<a lang={source.language}>` in app/policy-brief-body.tsx).
- State is never colour-only: every chip and marker has text.
- 44px targets (`Button size="touch"`), no drag-only reorder.

---

## 7. Data contract

### 7.1 Tables

Migration number is assigned at build time: 0007 is the latest brief
migration, but 0008-0013 already exist (latest overall
0013_policy_file_review_state.sql), so the new migration takes the next
free number. DDL follows the style of 0007.

```sql
CREATE TABLE policy_file_brief (
  workspace_id TEXT NOT NULL,
  file_id TEXT NOT NULL,
  id TEXT NOT NULL CHECK (length(id) = 36),
  title TEXT NOT NULL CHECK (length(title) BETWEEN 1 AND 160),
  language TEXT NOT NULL CHECK (language IN ('en', 'fr')),
  status TEXT NOT NULL CHECK (status IN ('draft', 'final')),
  author_id TEXT NOT NULL,
  created_at INTEGER NOT NULL,
  updated_at INTEGER NOT NULL,
  current_version INTEGER NOT NULL CHECK (current_version >= 1),
  PRIMARY KEY (workspace_id, file_id, id),
  FOREIGN KEY (workspace_id, file_id) REFERENCES policy_file(workspace_id, id) ON DELETE CASCADE
);
CREATE INDEX policy_file_brief_status
  ON policy_file_brief(workspace_id, file_id, status, updated_at DESC, id DESC);

CREATE TABLE policy_file_brief_version (
  workspace_id TEXT NOT NULL,
  file_id TEXT NOT NULL,
  brief_id TEXT NOT NULL,
  version INTEGER NOT NULL CHECK (version >= 1),
  schema_version INTEGER NOT NULL CHECK (schema_version >= 1),
  document_json TEXT NOT NULL CHECK (json_valid(document_json)),
  text TEXT NOT NULL CHECK (length(text) > 0),
  fingerprint TEXT NOT NULL CHECK (length(fingerprint) = 64),
  author_id TEXT NOT NULL,
  created_at INTEGER NOT NULL,
  parent_version INTEGER CHECK (parent_version IS NULL OR parent_version < version),
  operation_id TEXT NOT NULL CHECK (length(operation_id) = 36),
  request_fingerprint TEXT NOT NULL CHECK (length(request_fingerprint) = 64),
  PRIMARY KEY (workspace_id, file_id, brief_id, version),
  UNIQUE (workspace_id, file_id, brief_id, operation_id),
  FOREIGN KEY (workspace_id, file_id, brief_id)
    REFERENCES policy_file_brief(workspace_id, file_id, id) ON DELETE CASCADE,
  CHECK (length(CAST(document_json AS BLOB)) + length(CAST(text AS BLOB)) <= 262144)
);

CREATE TABLE policy_file_brief_proposal (
  workspace_id TEXT NOT NULL,
  file_id TEXT NOT NULL,
  brief_id TEXT NOT NULL,
  id TEXT NOT NULL CHECK (length(id) = 36),
  mode TEXT NOT NULL CHECK (mode IN ('draft', 'rewrite', 'sections', 'citations')),
  operation_id TEXT NOT NULL CHECK (length(operation_id) = 36),
  prompt_version TEXT NOT NULL,
  model_id TEXT NOT NULL,
  model_params_json TEXT NOT NULL CHECK (json_valid(model_params_json)),
  input_version INTEGER NOT NULL CHECK (input_version >= 1),
  input_fingerprint TEXT NOT NULL CHECK (length(input_fingerprint) = 64),
  selection_fingerprint TEXT NOT NULL CHECK (length(selection_fingerprint) = 64),
  output_json TEXT NOT NULL CHECK (json_valid(output_json)),
  generation_mode TEXT NOT NULL CHECK (generation_mode IN ('ai', 'deterministic')),
  status TEXT NOT NULL CHECK (status IN ('pending', 'accepted', 'rejected', 'superseded')),
  created_by TEXT NOT NULL,
  created_at INTEGER NOT NULL,
  PRIMARY KEY (workspace_id, file_id, brief_id, id),
  UNIQUE (workspace_id, file_id, brief_id, operation_id),
  FOREIGN KEY (workspace_id, file_id, brief_id)
    REFERENCES policy_file_brief(workspace_id, file_id, id) ON DELETE CASCADE
);
CREATE INDEX policy_file_brief_proposal_pending
  ON policy_file_brief_proposal(workspace_id, file_id, brief_id, status, created_at DESC);

CREATE TABLE policy_file_brief_proposal_decision (
  workspace_id TEXT NOT NULL,
  file_id TEXT NOT NULL,
  brief_id TEXT NOT NULL,
  proposal_id TEXT NOT NULL,
  id TEXT NOT NULL CHECK (length(id) = 36),
  operation_id TEXT NOT NULL CHECK (length(operation_id) = 36),
  request_fingerprint TEXT NOT NULL CHECK (length(request_fingerprint) = 64),
  decision TEXT NOT NULL CHECK (decision IN ('accept', 'reject')),
  block_ids_json TEXT NOT NULL CHECK (json_valid(block_ids_json)),
  decided_by TEXT NOT NULL,
  decided_at INTEGER NOT NULL,
  PRIMARY KEY (workspace_id, file_id, brief_id, proposal_id, id),
  UNIQUE (workspace_id, file_id, brief_id, operation_id),
  FOREIGN KEY (workspace_id, file_id, brief_id, proposal_id)
    REFERENCES policy_file_brief_proposal(workspace_id, file_id, brief_id, id) ON DELETE CASCADE
);
```

SQLite treats NULLs as distinct in a UNIQUE constraint, so a nullable
decision column would not enforce one decision per operation id; the
decision table above is the authoritative transition log, and the
proposal's `status` is a summary updated in the same batch.

### 7.2 Document JSON (zod shape)

```ts
import { z } from 'zod';

export const BRIEF_DOCUMENT_SCHEMA_VERSION = 1;
export const briefLanguageSchema = z.enum(['en', 'fr']);
export const briefSourceKeySchema =
  z.tuple([z.boolean(), z.string().min(1).max(240), briefLanguageSchema]);
export const briefCheckKeySchema = z.tuple([z.uuid(), z.iso.datetime()]);

const id = z.uuid();
const textRun = z.object({ type: z.literal('text'), text: z.string().min(1).max(4000) });
const citationRun = z.object({
  type: z.literal('citation'),
  id,
  sourceKey: briefSourceKeySchema,
  checkKey: briefCheckKeySchema.optional(),
  snapshot: z.object({
    citation: z.string().min(1).max(240),
    sourceUrl: z.string().min(1).max(1500),
    language: briefLanguageSchema,
    origin: z.enum(['official', 'unofficial-transcript']),
    observedAt: z.string().max(40).optional(),
  }),
});
const unverifiedRun = z.object({
  type: z.literal('unverified'), id, text: z.string().min(1).max(4000),
});
const inlineRun = z.discriminatedUnion('type', [textRun, citationRun, unverifiedRun]);

const common = { id, content: z.array(inlineRun).min(1).max(50) };
export const briefBlockSchema = z.discriminatedUnion('type', [
  z.object({ type: z.literal('heading'), level: z.union([z.literal(1), z.literal(2), z.literal(3)]), ...common }),
  z.object({ type: z.literal('paragraph'), ...common }),
  z.object({ type: z.literal('bullet'), ...common }),
  z.object({ type: z.literal('note'), noteId: z.uuid().optional(), author: z.string().max(120).nullable(), ...common }),
]);
export const briefDocumentSchema = z.object({
  schemaVersion: z.literal(BRIEF_DOCUMENT_SCHEMA_VERSION),
  blocks: z.array(briefBlockSchema).max(200),
});
```

Beyond zod, `validateBriefDocument` enforces: unique block ids and unique
inline ids document-wide; no adjacent text runs; no empty text runs;
`checkKey` only on citation runs; snapshot URL is an http(s) URL. The
schema module also exports `migrateBriefDocument(raw)` (Section 8.2,
procedure A).

### 7.3 Derived values (one owner: src/web/brief-document.ts)

- `briefDocumentText(doc)`: deterministic plain text (headings as lines,
  bullets prefixed `- `, citations as `[n]` by document order, note blocks
  as `Staff analysis · {author}` plus body). Stored in `text` for copy,
  list preview and search-free display.
- `briefDocumentFingerprint(doc, { title, language })`: SHA-256 of the
  canonical JSON `[schemaVersion, title, language, blocks]`; the client
  sends it as `expectedFingerprint`, the server recomputes it. This is the
  same pattern as `policyBriefFingerprint` in src/web/policy-brief.ts.

### 7.4 Version and conflict semantics

1. Creating a brief writes head + version 1 in one batch (the seeded
   document is never empty).
2. Every save sends `expectedVersion`, `expectedFingerprint`,
   `operationId` and the document.
3. The version insert is guarded: `INSERT ... SELECT ... WHERE head.current_version = expectedVersion`
   plus `UPDATE head SET current_version = newVersion WHERE current_version = expectedVersion`,
   both in one `database.batch` (atomic; the pattern mirrors the guarded
   `INSERT ... SELECT` in `save()` of src/web/policy-saved-briefs.server.ts).
   Zero inserted rows means the expected version lost: 409.
4. `UNIQUE(brief_id, operation_id)` makes a retry a replay, not a new
   version. A retry with the same operation id and the same request
   fingerprint returns the stored version; a different fingerprint is
   409 `already-submitted`. This mirrors `replay()` in
   src/web/policy-saved-briefs.server.ts (operation id + request
   fingerprint -> existing outcome).
5. A stale `expectedFingerprint` is 409 (the document was changed in
   another tab or normalized differently).
6. Status changes (`draft` -> `final`) happen only through a save; a final
   head is read-only in v1.
7. Viewer reads select heads with `status = 'final'` only.

### 7.5 Proposal record

| Field | Source |
|---|---|
| `prompt_version` | `BRIEF_PROMPT_VERSION` (src/web/brief-prompts.ts) |
| `model_id`, `model_params_json` | `briefModelConfig` (same module), serialized |
| `input_version`, `input_fingerprint` | The head version the proposal was made from |
| `selection_fingerprint` | SHA-256 of sorted source keys + note ids + check keys + input fingerprint |
| `output_json` | The validated proposal (allowlisted shape per mode) |
| `generation_mode` | `ai` or `deterministic` (fallback) |
| `status` | `pending`, `accepted`, `rejected`, `superseded` |

`superseded` is set when a new version is saved: proposals whose
`input_version` is below the new head are closed in the same save batch.
Proposal creation is idempotent by `operation_id`; a retry returns the
stored proposal and does not call the model again (cost mitigation).

### 7.6 Idempotency summary

| Operation | Idempotency key | Stored outcome | Retry behavior | Conflict |
|---|---|---|---|---|
| Create brief | `operation_id` (client) | Head + version 1 | Returns the same head | Different fingerprint: 409 |
| Save version | `(brief_id, operation_id)` unique | Version row | Returns the same version | Same id, different fingerprint: 409 |
| Generate proposal | `(brief_id, operation_id)` unique | Proposal row | Returns the same proposal, no model call | 409 |
| Accept / reject | `(brief_id, operation_id)` unique on decisions | Decision row + status summary | Returns the same decision | 409 |
| Finalize | Same as save | Version + head status | Same | Same |

Tests: double submit of each operation yields exactly one row (one
version, one proposal, one decision); a replay with a different payload is
409; a stale expected version appends nothing.

### 7.7 Bounds

- 256 KiB per stored version (`document_json` + `text`), matching
  `maximumBriefBytes` and the 0007 CHECK.
- 200 blocks, 50 runs per block, 20 citations per block.
- 24 sources / 20 notes / 10 checks per AI selection, matching today's
  `savePolicyBriefInput` caps.
- Title 160 chars (same as `policy_file_saved_brief.title`).

---

## 8. Repeatability and update discipline

### 8.1 One owner per invariant (no duplicated rules)

| Invariant | Owner module | Exports | Consumers | Test |
|---|---|---|---|---|
| Citation model | src/web/brief-citation.ts | `briefSourceKey`, `briefCheckKey`, `parseBriefKey`, `numberBriefCitations`, `resolveBriefCitations`, `classifyBriefCitation`, `briefCitationDisplay` | Editor, preview, saved brief, export, AI proposal parser, reference list | test/brief-citation.test.ts |
| Document schema + version | src/web/brief-document.ts | `BRIEF_DOCUMENT_SCHEMA_VERSION`, `briefDocumentSchema`, `briefBlockSchema`, `briefLanguageSchema`, `briefDocumentMigrations`, `migrateBriefDocument`, `briefDocumentText`, `briefDocumentFingerprint` | Save/read paths, renderer, AI input | test/brief-document.test.ts |
| Prompt + model config | src/web/brief-prompts.ts | `BRIEF_PROMPT_VERSION`, `briefModelConfig`, `buildBriefPrompt` | Proposal pipeline | test/brief-prompts.test.ts |
| Proposal validation | src/web/brief-proposals.ts | `briefProposalRequestFingerprint`, `parseBriefProposal`, `briefProposalPreservesCitations` | Route action, accept-all gate | test/brief-proposals.test.ts |
| Permissions | src/web/brief-access.server.ts | `createBriefAccess`, `requireBriefWrite` | Every brief route and repository | test/brief-access.test.ts (Workerd D1) |
| Language | `briefLanguageSchema` (brief-document.ts) + existing locale helpers (root.tsx) | schema, `languageFromParams`, `localeHref` | Every brief route | test/brief-document.test.ts + existing locale tests |

Consolidation this slice performs: `policyBriefSourceKey` and
`policyBriefCheckKey` move out of src/web/policy-brief.ts, and
`assemblePolicyBrief`'s `sourceNumberByKey` (line 106) plus the editor's
`referenceNumbers` map (routes/policy-brief.tsx:363) are replaced by the
canonical numbering. After S1 there is exactly one definition of the key
shape and one numbering function.

Enforcement (the test that keeps it true):

- `test/brief-citation.test.ts` scans every file under `src/` and
  `services/home/app/` for a local key definition (`function ...SourceKey`,
  `JSON.stringify([Boolean(`) and fails if any file other than
  src/web/brief-citation.ts contains one.
- The matching ESLint `no-restricted-imports` rule (only
  brief-citation.ts may be imported from for key helpers) is captured in
  `.ratchet-strap.json` and checked by `bun run check:lint-ratchet`
  (scripts/check-lint-ratchet.mjs, `@chester-hill-solutions/ratchet-strap`
  0.7.2), so the rule cannot be relaxed without a visible baseline edit.

Route tests do not re-test citation resolution, permissions or language
validation; the owning module's tests do.

### 8.2 How to update this model

Every procedure below is required to ship with its tests. The general law:
stored rows are immutable, reads migrate in memory, writes always write
the current shape.

#### A. Changing the document schema

1. Bump `BRIEF_DOCUMENT_SCHEMA_VERSION` by one in src/web/brief-document.ts.
2. Add `{ from: N, to: N + 1, migrate(document) }` to the ordered
   `briefDocumentMigrations` registry (never edit an old migration).
3. Add a fixture `test/fixtures/brief-document/vN.json` containing every
   block and inline type that existed at version N.
4. Update the current zod schema and `validateBriefDocument` to the new
   shape (only the current shape is validated).
5. Update the renderer and `briefDocumentText` for the new shape.
6. Required tests: every fixture migrates to current and validates;
   an unknown version raises `UnsupportedBriefDocumentVersion`; an
   invalid current document is rejected; the 256 KiB cap still holds;
   text rendering is deterministic.
7. Compatibility: old rows are never rewritten. New code reads old
   documents by migrating in memory. Old code cannot read new documents
   (forward-only), so deploy the migration-capable reader one release
   before any writer writes the new version, and record the cutover in the
   decision register.
8. Rollback: revert the code before new-version rows exist; after they
   exist, roll forward (restore the reader release). This is why step 7's
   two-release order is mandatory.

#### B. Changing a prompt

1. Edit the builder in src/web/brief-prompts.ts.
2. Bump `BRIEF_PROMPT_VERSION`.
3. Update the exact-prompt snapshot test in test/brief-prompts.test.ts
   (it asserts the full built prompt for a given version).
4. Required tests: snapshot for each mode; output bounds unchanged;
   allowlist parser still rejects invented citations.
5. Compatibility: stored proposals keep their `prompt_version`; never
   rewrite or re-run an old proposal.
6. Rollback: revert the module and the version constant; stored proposals
   are unaffected.

#### C. Changing the model or its parameters

1. Edit `briefModelConfig` (model id, temperature, seed, max tokens) and
   bump its `version` field.
2. Update the stub-runner test that asserts the exact
   `ai.run(modelId, params)` call.
3. Required tests: stub call shape; fallback on provider rejection;
   proposal row records the new config.
4. Compatibility: old proposals keep their own `model_params_json`; do
   not compare quality across config versions without a recorded eval.
5. Rollback: revert the config; no data changes.

#### D. Changing citation rules

1. Change only src/web/brief-citation.ts.
2. A change to the key shape is a document schema change: run procedure A
   first, because keys are stored inside documents. Never change the key
   shape in place.
3. Update test/brief-citation.test.ts: numbering and dedupe, broken/drift
   classification, display metadata (official link and origin), caveat
   rendering.
4. Required tests: one resolved list for a mixed document; a broken key
   still gets a stable number; a drift case with changed label.
5. Compatibility: consumers compile unchanged. If a consumer needs new
   behavior, extend the module's API; never add a local mapping.
6. Rollback: revert the module; stored keys are unchanged.

### 8.3 Documentation map

| Document | Owns | Location |
|---|---|---|
| This design doc | The model, data contract, locked decisions and open decisions | docs/design/2026-12-07-brief-authoring-surface.md |
| Schema history | Current schema, migrations and fixtures | src/web/brief-document.ts + test/fixtures/brief-document/ |
| Prompt history | Prompt text, `BRIEF_PROMPT_VERSION`, model config | src/web/brief-prompts.ts |
| Migration DDL | Tables, constraints and indexes | services/home/auth-migrations/00NN_policy_file_brief_authoring.sql |
| Ops runbook | Rollout, rollback, AI cost and usage monitoring, incident checks | docs/V1-OPERATIONS.md, new "Brief authoring" section (PROPOSED; see D11) |
| Decision register | Future changes to this model, one record per change | docs/decisions/ (dated records, existing directory) |
| Plan context | Why the slice exists and its place in Phase 5 | docs/PLAN.md, docs/RECONCILED-PLAN.md |
| Prior AI brief design | Skeleton guardrails and the CMS consideration | docs/evidence/2026-12-05/brief-ai-skeleton.md |

---

## 9. Slice plan and acceptance checks

S0 is this document. S1-S6 are ordered by dependency; sizes are for EM
scheduling.

| Slice | Scope | Size | Depends on |
|---|---|---|---|
| S0 | This design: model, data contract, repeatability, update procedures, doc map | S | - |
| S1 | Document model + canonical citation module + schema versioning (no UI) | M | S0 |
| S2 | Editor route, save/versions, optimistic concurrency, idempotent save, permissions helper | L | S1 |
| S3 | AI proposal pipeline (four modes), proposal record, idempotent accept/reject | L | S2 |
| S4 | Citation integrity surface: chips, reference list, broken/drift, unverified, final guard | M | S2 |
| S5 | List surface, Start an authored brief, viewer path, bilingual copy, conflict UX | M | S2, S4 |
| S6 | Accessibility, 320px, ops runbook, ADR template, end-to-end acceptance | M | S3, S4, S5 |

Repeatability mapping required by the directive: citation module ->
S1/S2; schema versioning -> S1; proposal record + purity -> S3;
idempotency -> S2/S3; single-place invariants -> S1/S4/S5; update
procedures + doc map -> S0/S6.

### S0 - Design

Acceptance: this doc merged; all eight required areas present; slice
plan, risk register and open decisions present; EN/FR copy table
present; no code, no migration, no deploy.

### S1 - Document model, citation module, schema versioning

Scope: src/web/brief-document.ts, src/web/brief-citation.ts, fixtures,
unit tests, ratchet rule. Consolidate the existing keys and numbering.

Acceptance checks:

- [ ] `briefDocumentSchema` v1 exists with all four block types and three inline types; `normalizeBriefDocument` merges adjacent text runs.
- [ ] `test/fixtures/brief-document/v1.json` migrates to current and validates (trivial at v1, but the fixture is real and the test is in place).
- [ ] Unknown `schemaVersion` raises `UnsupportedBriefDocumentVersion`, never a silent pass.
- [ ] `brief-citation.ts` is the only definition of the key shape and numbering; `policy-brief.ts` no longer exports key helpers and every call site imports the canonical module.
- [ ] `test/brief-citation.test.ts` source scan passes (no local key construction outside the module).
- [ ] `.ratchet-strap.json` holds the matching `no-restricted-imports` rule; `bun run check:lint-ratchet` passes.
- [ ] Existing brief tests (test/policy-brief.test.ts, test/policy-saved-briefs.test.ts) pass with updated imports; no behavior change on the assembled surface.

### S2 - Editor, versions, concurrency, idempotency

Scope: the migration (head + version tables), src/web/policy-briefs.server.ts,
src/web/brief-access.server.ts, routes/policy-brief-editor.tsx, block
editing, source rail.

Acceptance checks:

- [ ] Workerd D1: create a draft -> head + version 1; edit and save -> version 2; save again -> version 3.
- [ ] Double submit with the same operation id -> exactly one version; same id with a different fingerprint -> 409.
- [ ] Stale `expectedVersion` -> 409 and zero new versions; the head is unchanged.
- [ ] A document over 256 KiB is rejected with the house error copy.
- [ ] `brief-access.test.ts` covers viewer/member/author; route tests contain no role checks.
- [ ] Editor states `empty`, `drafting`, `saved`, `conflict`, `error` are implemented; no autosave (no save on blur, debounce or unload).
- [ ] Text and fingerprint are derived by src/web/brief-document.ts only.
- [ ] Suspense loaders per https://reactrouter.com/how-to/suspense - await only critical data, return non-critical data as promises, render with `<Await>` inside `<Suspense>`; every streamed block has a fallback and an error UI; set streamTimeout deliberately if the 4950ms default is wrong; register the Node unhandledRejection handler.

### S3 - AI proposals

Scope: src/web/brief-prompts.ts, src/web/brief-proposals.ts, proposal and
decision tables, proposal panel, modes a-d.

Acceptance checks:

- [ ] Stub runner asserts the exact prompt for `BRIEF_PROMPT_VERSION` in all four modes.
- [ ] Proposal rows record prompt_version, model_id, model_params_json, input_version, input_fingerprint, selection_fingerprint, output_json, generation_mode, status.
- [ ] An invented citation key is dropped; a rewrite that drops an original citation is rejected whole; no uncited claim survives parsing (each is cited or `unverified`).
- [ ] AI absent or throwing -> deterministic fallback where defined (draft, sections, citations) or typed unavailable (rewrite); no invented text.
- [ ] Double accept / double reject -> one decision row; replay returns the prior outcome.
- [ ] A proposal is stale when the head advanced and cannot be applied.
- [ ] `workspace.brief_ai` denied -> modes hidden and the locked copy shown (existing pattern).
- [ ] Suspense loaders per https://reactrouter.com/how-to/suspense - await only critical data, return non-critical data as promises, render with `<Await>` inside `<Suspense>`; every streamed block has a fallback and an error UI; set streamTimeout deliberately if the 4950ms default is wrong; register the Node unhandledRejection handler.

### S4 - Citation integrity surface

Scope: chips, reference list, broken/drift display, unverified markers,
final-save guard, official link and caveat.

Acceptance checks:

- [ ] Fixtures cover `ok`, `drift` (changed label; superseded check) and `broken` (missing record).
- [ ] Final save is blocked with a broken citation; draft save succeeds.
- [ ] Reference numbers stay stable when a source breaks (a broken entry keeps its number).
- [ ] Unverified markers survive save and reload.
- [ ] The official link renders inline and in the reference list; the caveat renders for `unofficial-transcript` origin.
- [ ] Resolution exists only in brief-citation.ts (grep in review).
- [ ] Suspense loaders per https://reactrouter.com/how-to/suspense - await only critical data, return non-critical data as promises, render with `<Await>` inside `<Suspense>`; every streamed block has a fallback and an error UI; set streamTimeout deliberately if the 4950ms default is wrong; register the Node unhandledRejection handler.

### S5 - List, start-authored, viewer path, bilingual, conflict UX

Scope: extend routes/policy-saved-briefs.tsx, the "Start an authored
brief" action on routes/policy-brief.tsx, viewer read path, EN/FR copy,
conflict banner.

Acceptance checks:

- [ ] Viewer sees finals only; authors/editors see drafts; the list keeps the existing cursor pagination.
- [ ] "Start an authored brief" creates a draft seeded from the prepare selection (title heading, skeleton sections as heading + cited bullets, selected notes as note blocks; or heading + one empty paragraph when the skeleton is empty) and redirects to the editor.
- [ ] Every new string has EN and FR; the Section 11 table is implemented verbatim or the change is reviewed.
- [ ] Conflict banner offers Copy my text and Reload; no text is lost from the editor.
- [ ] The brief language is fixed at creation; the UI language follows the URL, independent of the brief language.
- [ ] Suspense loaders per https://reactrouter.com/how-to/suspense - await only critical data, return non-critical data as promises, render with `<Await>` inside `<Suspense>`; every streamed block has a fallback and an error UI; set streamTimeout deliberately if the 4950ms default is wrong; register the Node unhandledRejection handler.

### S6 - Accessibility, 320px, runbook, ADR, end to end

Acceptance checks:

- [ ] A keyboard-only pass completes: create, add block, cite, save, accept a proposal, resolve a conflict.
- [ ] 320px screenshots in EN and FR for empty, drafting, proposal sheet, conflict and broken citation.
- [ ] Live-region announcements verified for save, AI and conflict.
- [ ] All interactive targets 44px; no drag-only reorder.
- [ ] The "Brief authoring" section in docs/V1-OPERATIONS.md covers rollout, rollback and AI cost monitoring.
- [ ] A decision-record template exists in docs/decisions/.
- [ ] One real policy file end to end: draft -> AI draft -> accept -> resolve citations -> final.
- [ ] Suspense loaders per https://reactrouter.com/how-to/suspense - await only critical data, return non-critical data as promises, render with `<Await>` inside `<Suspense>`; every streamed block has a fallback and an error UI; set streamTimeout deliberately if the 4950ms default is wrong; register the Node unhandledRejection handler.

---

## 10. Risk register

| # | Risk | Impact | Mitigation | Slice |
|---|---|---|---|---|
| R1 | AI cost grows with trial-and-error | Medium | Paid-plan gate, bounded prompts and outputs, operation-id replay (a retry does not call the model), per-workspace budget (D8) | S3 |
| R2 | Review invalidation: a proposal or review is applied to an outdated version | High | Proposals bound to `input_version`; stale proposals are read-only; final is a version, so any later edit is a new draft | S3 |
| R3 | Prompt injection from source or note text | High | Delimited data, data-only system prompt, allowlisted JSON output, no tool use, citations must resolve in the selection, length caps | S3 |
| R4 | Citation drift: saved snapshot no longer matches the live record | Medium | Snapshot stored, drift classification, both labels shown, final save review lists drift | S4 |
| R5 | Broken citations frustrate finalization | Medium | Remove/Relink controls, draft always saves, explicit block list | S4 |
| R6 | Schema evolution breaks stored documents | High | Forward-only migrations, fixture per version, reader-first deploy, no in-place rewrites | S1 |
| R7 | A second copy of an invariant appears | High | Single-owner modules, source-scan test, Ratchet Strap lint baseline | S1/S4/S5 |
| R8 | Lost work on a conflict | Medium | Last-write-wins plus banner plus one-click copy; versions are immutable | S2 |
| R9 | EN/FR divergence | Medium | One copy table, parity review, Section 11 | S5 |
| R10 | 256 KiB cap hit by long briefs | Low | Block/run caps, clear error, R2 is a non-goal in v1 (open) | S2 |
| R11 | AI nondeterminism makes proposals hard to audit | Medium | Pure pipeline around an injected runner; prompt version, model and params recorded; tests stub the runner | S3 |
| R12 | Viewers see an outdated final while a revision happens | Low | v1 finals are read-only; revisions are a new brief (D1) | S5 |

---

## 11. Proposed copy for PM/UX review (EN/FR)

| State | EN | FR |
|---|---|---|
| Empty editor | This brief is empty. Add a heading, or ask AI to draft from your sources. | Cette note de breffage est vide. Ajoutez un titre ou demandez à l’IA de préparer un brouillon à partir de vos sources. |
| Drafting (unsaved) | Unsaved changes. | Modifications non enregistrées. |
| Saving | Saving… | Enregistrement… |
| Saved draft | Draft saved. | Brouillon enregistré. |
| Saved final | Brief saved as final. | Note de breffage enregistrée comme finale. |
| AI running | AI is drafting a proposal… | L’IA prépare une proposition… |
| AI proposal ready | AI proposal ready. Review each block. | Proposition de l’IA prête. Vérifiez chaque bloc. |
| Conflict | This brief changed while you were editing. Your text is still here. Copy it, or reload the saved version. | Cette note a changé pendant votre rédaction. Votre texte est conservé. Copiez-le ou rechargez la version enregistrée. |
| Conflict actions | Copy my text · Reload saved version | Copier mon texte · Recharger la version enregistrée |
| Unverified marker | Unverified - no source yet. | Non vérifié - aucune source pour l’instant. |
| Broken citation chip | Source unavailable | Source indisponible |
| Broken citation detail | This citation no longer resolves. Remove it or relink it before saving as final. | Cette citation ne se résout plus. Retirez-la ou reliez-la avant d’enregistrer comme finale. |
| Drift | The source has changed since this was cited. | La source a changé depuis cette citation. |
| Final blocked | Can’t save as final while a citation is broken. | Impossible d’enregistrer comme finale tant qu’une citation est brisée. |
| Read-only | Only authors and editors can edit this brief. | Seuls les auteurs et les réviseurs peuvent modifier cette note. |
| Accept / Reject / Accept all | Accept · Reject · Accept all | Accepter · Rejeter · Tout accepter |
| Cite / Add source / Add note | Cite · Add source · Add note | Citer · Ajouter une source · Ajouter une note |
| Stale proposal | This proposal was made from an older version. It can’t be applied; regenerate it. | Cette proposition provient d’une version antérieure. Elle ne peut pas être appliquée ; générez-la de nouveau. |
| AI unavailable (fallback) | AI is unavailable right now. A grouped outline is shown instead. | L’IA est indisponible pour le moment. Une structure regroupée est affichée à la place. |
| Official source link | Open official source | Ouvrir la source officielle |
| Unofficial transcript caveat | Unofficial transcript - the official record is authoritative. | Transcription non officielle - le compte rendu officiel fait foi. |

---

## 12. Open decisions

| # | Decision | Options | Recommendation |
|---|---|---|---|
| D1 | Revising a final brief | Edit in place / fork a new draft / per-version status | Fork a new draft in v1; revisit per-version status later |
| D2 | One list or two | Merge authored briefs and assembled snapshots / keep two groups | Keep two groups in v1 (different models) |
| D3 | Export | Markdown / PDF / DOCX, and whether export is a version | Markdown copy in v1; PDF/DOCX later; export never creates a version |
| D4 | Auto-translation EN <-> FR | None / draft translation / on demand | None in v1 |
| D5 | May any editor edit another author's draft | Yes / author-only | Yes for holders of `workspace.policy.write` (v1 design assumes it); confirm |
| D6 | Version retention | Unbounded / prune old drafts / keep finals forever | Keep finals forever, prune drafts after a policy period |
| D7 | Real-time co-editing | v1 last-write-wins / v2 CRDT or presence | v2 |
| D8 | AI metering and budget | Per call / per token / per workspace budget | Per workspace monthly budget on the paid gate |
| D9 | Note blocks | Live reference to the shared note / copied text | Copied text with `noteId` for provenance |
| D10 | Citing feed records (Hansard, committee) | Only saved evidence today / extend the evidence model | Extend the evidence model in a later slice; do not fake a source key |
| D11 | Ops runbook location | docs/V1-OPERATIONS.md section / separate runbook | V1-OPERATIONS.md section (Reuse) |
| D12 | May a final brief contain unverified markers | Block / allow with confirmation | Block until resolved, unless the CPO prefers a confirmation |
| D13 | Changing a brief's language | Immutable / switch creates a copy | Immutable in v1 |
| D14 | Sharing a final brief outside the workspace | Existing member-only share pointer / signed external link | Existing pointer in v1 |
| D15 | Do versions record which AI proposals they incorporate | No / a proposal id per version | Record it if proposals survive into the version history |

---

## 13. Non-goals

- No rich-text HTML editor, no contenteditable serialization, no CMS
  block-editor dependency.
- No R2 storage for briefs in v1 (D1 only).
- No real-time co-editing, presence or merge.
- No autosave of content.
- No new workspace role or permission system.
- No auto-translation in v1.
- No AI direct mutation of the document or head.
- No fabricated or auto-attached citations.
- No drag-only block reordering.
- No scheduled digest or email delivery of briefs.
- No PDF/DOCX export in v1 (D3).
- No merging of the assembled-snapshot list into the authored list in v1 (D2).
- No product code, schema migration, deploy or hosted call in this design
  slice.