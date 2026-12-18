# Policy-file IA audit - 2026-12-07

Surface: /workspaces/:workspaceId/files/:fileId (policy-file.tsx, policy-file-feed.tsx, policy-file-evidence.tsx).
Jobs: D = daily work, O = occasional admin, S = one-time setup.

| # | Section / control | Job | Who | Disposition |
|---|---|---|---|---|
| 1 | Workspace breadcrumb link | O | all | keep (wayfinding) |
| 2 | h1 file title | D | all | keep |
| 3 | Goal line: watch question (fallback "No watch terms yet") | D | all | keep - goal line |
| 4 | "Prepare brief" CTA (only when brief ready) | D | writers | keep - primary action when ready |
| 5 | Tab: File (current) | D | all | keep |
| 6 | Tab: Saved briefs | O | all | keep |
| 7 | Tab: Followed provisions (/watch) | O | all | keep (own sub-route) |
| 8 | Tab: Canada Gazette (/gazette) | O | all | keep |
| 9 | Settings entry (new) | O | writers | one entry in header actions -> /settings |
| 10 | Feed h2 + checked-at status + count badge | D | all | keep |
| 11 | sr-only live status (likely/passing/dismissed) | D | AT | keep |
| 12 | New-file goal block + 3-step progress | S | writers | keep (goal / set-up prompt) |
| 13 | "Set watch terms" (empty state) | S | writers | keep as the single primary when no criteria |
| 14 | "Find provision" (empty state) | O | writers | drop duplicate entry; finder disclosure in Saved sources remains |
| 15 | "Write note" (empty state) | O | writers | drop duplicate entry; Add a note in Team notes remains |
| 16 | Type select | D | all | keep - inside the one toolbar |
| 17 | Filters disclosure: flag, language, from, to, include excluded, hidden count | O | all | keep - same toolbar |
| 18 | Coverage disclosure (summary + per-source list) | O | all | keep as labelled disclosure |
| 19 | Week change strip + Mark reviewed | D | writers | keep (in-context action, not a toolbar) |
| 20 | Likely group h3 + count + rows + Show all | D | all | keep (primary list) |
| 21 | Passing disclosure | O | all | keep as labelled disclosure |
| 22 | Dismissed disclosure | O | all | keep as labelled disclosure |
| 23 | All matches (audit) disclosure | O | all | keep as labelled disclosure |
| 24 | Semantic related disclosure (search, results, save to file) | O | all | keep as labelled disclosure |
| 25 | Row: open reader | D | all | keep |
| 26 | Row: why clause / passing why | D | all | keep |
| 27 | Row: state + language marker | D | all | keep |
| 28 | Row: Gazette "Save to file" | O | writers | keep |
| 29 | Row: flag menu - 3 flags, dismiss reason, dismiss, undo | D | writers | keep |
| 30 | Reader sheet dialog | D | all | keep |
| 31 | "Adjust terms" (empty states) | S | writers | retarget to /settings |
| 32 | "Review passing" anchor | O | all | keep inside passing disclosure |
| 33 | "Show all likely" | O | all | keep |
| 34 | Saved sources h2 + item: citation link, language, attribution | D | all | keep |
| 35 | Excerpt disclosure | O | all | keep |
| 36 | Saved by / date | D | all | keep |
| 37 | Follow / unfollow provision | O | writers | keep |
| 38 | "Use citation in note" | D | writers | keep |
| 39 | Saved sources empty message | D | all | keep |
| 40 | "Find a federal provision" disclosure + statute lookup | O | writers | keep as labelled disclosure |
| 41 | Team notes h2 + add-note trigger/form (body, citation, source URL, save, status) | D | writers | keep |
| 42 | Notes list (author, date, body, citation link) | D | all | keep |
| 43 | Notes empty | D | all | keep |
| 44 | File settings h2 stack | O | writers | replaced by one Settings entry |
| 45 | Watch setup disclosure (summary, edit/set terms, no-terms) | O | writers | move to /settings (h2 Watch setup) |
| 46 | Linked records disclosure (list, unlink, search, link, notices) | O | writers | move to /settings (h2 Linked records) |
| 47 | Share preview disclosure (hint, duration, create, one-time link, errors, list, revoke) | S/O | writers (+ readers saw list) | move to /settings (h2 Share a preview) |

Deliberate changes on record: (a) entries 14/15 leave the empty state - both capabilities remain reachable in their own sections; (b) readers no longer see the read-only share list (entry 47) because the Settings entry is writers-only per the wave instruction; (c) "Adjust terms" now routes to /settings instead of opening the watch details.
