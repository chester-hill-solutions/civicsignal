# CivicSignal journey friction and pathway gaps

**Status:** product friction audit, 16 December 2026. Based on current routes/components, [JOURNEYS.md](JOURNEYS.md), [EXPERIENCE.md](EXPERIENCE.md) and agreed decisions.
**Scope:** interaction friction, collapsed steps and missing pathway links. Excludes production data quality claims and unrelated procurement surfaces.

## 1. Highest-cost friction

| # | Friction | Where observed | User consequence | Recommended change |
|---|---|---|---|---|
| F1 | **Two different "create a file" paths** | Files page has "Set up a policy file" (guided draft) and an inline "Create policy file" form that creates a file with only a title | Users can create an empty file that is not monitored, land on an empty feed, then restart setup | One primary "New policy file"; reuse the setup route with title prefilled. Remove the competing blank-create form or make it the first step of setup |
| F2 | **Editing watch terms does not edit the current file** | File settings "Edit watch terms" links to the generic setup route; setup drafts are separate records and confirmed setups redirect to their own file | A user who needs to add French terms can land in a new draft or be returned to the same unchanged file | In-place "Edit criteria" for the current file, with versioned update and preview delta; never create a second file implicitly |
| F3 | **A feed record cannot become evidence directly** | Only Gazette rows have "Save to file". Other reader/footer actions are copy citation, open source or related links. Saved sources are provisioned statute evidence; other records become free-text notes | The user copies and pastes citations manually, then rebuilds context in a note. Committee, Hansard and bill matches are hard to preserve as structured evidence | One "Save to file" and "Add to brief" action on every source row and reader, carrying source ID, revision, language and official URL |
| F4 | **Prepare brief CTA is hidden until evidence exists** | File header renders "Prepare brief" only when `briefReady` (saved evidence or Gazette reference exists) | A user looking at a promising match sees no path to a brief and does not know what prerequisite is missing | Keep the action visible with a guided empty state or put "Save to brief" directly on each item |
| F5 | **Saved briefs have no share or revise action** | Saved brief detail only offers Copy and back to list. Member-only file shares are created in File settings and share the whole file including notes | Users copy text into email, or share the whole file with more than they intended. Updating a brief means starting over from the file | Per-brief "Share snapshot" with RBAC/internal/external choice, expiry and revocation; "Create revision from this snapshot" |
| F6 | **Evidence is split into three mental models** | Saved sources (statutes), Gazette references, notes with citation fields, provision checks and feed rows appear as separate collections | Users cannot predict where a saved item will appear or what the brief will cite | One evidence list with type/source/language/revision filters; notes remain separate interpretation objects |
| F7 | **Daily work is spread across tabs** | Overview shows saved watch results and briefings; Files lists files; Watchlist shows checks; the actual feed is inside each file | A GR lead must visit each file and several top-level destinations to build a morning picture | Make an authorized-files inbox the workspace home; keep source/record/briefing lists as secondary views |
| F8 | **Feed reveals information in layers** | Top likely items are truncated to 8 behind "Show all"; passing mentions, dismissed items and all-match audit are separate disclosures; coverage is another disclosure | Users cannot quickly answer "is this everything?" and may miss a passing item or hidden exclusion | Unified grouped list with sticky counts and one explicit "show all N" expansion; keep coverage warning visible above the list |

## 2. Steps that should collapse

| Pathway | Today | Target | Why |
|---|---|---|---|
| Create a monitored file | Fill setup -> Save and review -> Review page -> Confirm and create -> land on file. Also a competing "Save draft" branch | Enter or edit title, question and terms -> inline live scope preview -> Create file (with auto-saved draft) | Three primary controls and a separate blank-create flow make the start ambiguous. Keep one confirmation point, not three decisions |
| Add missing French terms | Feed warning -> "Add terms" navigates to setup route -> edit full form -> review/confirm flow, currently as separate draft | Inline edit criteria on the file -> save -> feed reloads with both language lanes | Task is small; full setup detour and new-file risk are disproportionate |
| Preserve a feed match | Open row -> reader -> Copy citation -> close reader -> scroll to notes/sources -> add note or finder -> paste citation/URL -> save -> return to top -> Prepare brief | Save to file or Add to brief from row/reader -> item appears in evidence/brief selection | Six or more actions and copy/paste is the main drop-off in the discovery-to-brief journey |
| Share a reviewed brief | Prepare brief -> Save brief -> View saved brief -> copy text (or back to file -> File settings -> create member share -> copy link) | Saved brief -> Share snapshot -> choose permitted audience/lifetime -> copy link | Sharing should act on the exact artifact the user reviewed. Current shortcut exposes the whole file and notes |
| Revise a saved brief | Saved brief -> back to file -> Prepare brief -> re-select sources/notes -> save new snapshot | Saved brief -> Create revision -> edit or add evidence -> review -> save as new snapshot | Avoids reselecting and reduces duplicate/stale briefs |
| Reach a file from a watch result | Overview/Watchlist -> click file or item -> file page -> locate feed item | Watch/inbox row -> open exact development in file timeline | Preserve context and avoid searching the file again |

## 3. Missing pathway links

1. **Discover -> save:** non-Gazette records have no structured save path from row or reader.
2. **Save -> brief:** no "add to brief" action on an item; brief selection only sees already saved evidence, Gazette and notes.
3. **File -> change criteria:** no true edit of an existing file's terms; setup is new-file oriented.
4. **Alert -> action:** no assign, snooze, resolve or handoff controls on an item; no owner visible.
5. **Brief -> share/correct:** saved brief detail has no share action; source corrections do not mark affected briefs; no superseded/reissue path.
6. **Coverage gap -> repair context:** feed shows a gap note, but no direct source history, affected scope detail, next check or operator explanation.
7. **Admin -> role management:** Members page exists, but custom role/permission editing does not.
8. **Persona setup -> source-only packet:** journalist needs a source-only brief/export template; current brief assembles saved sources, notes and checks rather than arbitrary feed records.

## 4. Micro-friction and copy

- Setup mentions "retrieval units" in the confirmation view; operational billing language leaks into a user's setup task.
- "File settings", "Watch setup", "Links", "Shares" and "Watch terms" are separate disclosures in the file page. A user adding French terms or linking a committee study must hunt below the feed.
- "Saved sources" empty copy speaks only about official provisions, making the panel feel inapplicable to committees or Hansard.
- Brief selection defaults every saved source to selected. This reduces clicks but increases accidental inclusion and makes removing irrelevant sources a manual task.
- Feed counts mix saved rows, live preview rows and filters; the status line now names a 20-row preview, but the count badge and hidden disclosures still require reconciliation by the reader.
- "Prepare brief" is hidden rather than disabled or explanatory when prerequisites are missing.

## 5. Fix order

1. **Single file setup path and in-place criteria editing** (J1, J3).
2. **Universal Save to file / Add to brief from every feed row and reader** with revision identity (J2, J3, J7).
3. **Brief-level share and revision from saved brief** with RBAC snapshot rules (J7, J8).
4. **Unified evidence list and inbox-first workspace home** (J2, J7).
5. **Unified feed expansion and visible coverage explanation** (J2, J5).
6. **Assignment/resolve controls directly on items** (J4).
