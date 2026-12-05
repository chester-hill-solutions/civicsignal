# CivicSignal — GR demo screenshots

Date: 2026-12-04 (screenshots refreshed 2026-12-05 after the relevance merge)
Workspace: Public Policy Desk
Data: preview/staging. Committees are partial; Hansard is a four-week excerpt preview with a search-only full-text index; Gazette is saved references plus partial coverage. Not production, not a release.

## 1. Policy files — the workspace

![Policy files](01-policy-files.png)

The team's policy files in one place: privacy in health and environmental oversight, AI and privacy, Canada Gazette monitoring, cosmetics regulation. This is the workspace and file structure the user asked to keep.

## 2. File feed — relevance-ranked

![File feed](02-file-feed.png)

Inside the cosmetics file, the default feed shows **Likely related · 7** only: the file's saved notes/evidence and Gazette watch terms. It does not mix in Cuba, tax-haven or foreign-affairs rows. Below it is **Mentioned in passing · 20** (collapsed) and **All matches · 27** (collapsed audit view). The line **27 mentions · 7 directly related** reconciles the counts. Dismissed is 0 and therefore not shown.

## 3. Reader — excerpt in the app

![Reader](03-reader.png)

Opening the CEPA s. 64 saved source shows the excerpt, type and date inside the app. It remains excerpt-only; the official source is available from the saved evidence below. No full-text rendering.

## 4. Priority — triage inside Likely related

![Priority](04-priority.png)

Marking the Food and Drugs Act saved source Priority adds the flag dot. The row stays in Likely related; there is no separate Flagged group in the relevance model. Passing mentions remain behind their own disclosure.

## 5. Saved brief — the cited deliverable

![Saved brief](05-brief.png)

A saved brief shows the analyst's note and numbered official citations, with Copy brief. The current slice builds the cited foundation; framing and AI-assisted drafts remain the next brief slice.

## 6. No relevant record — complete week 16–20 Nov

![No relevant record](06-no-relevant.png)

With the date range set to 2026-11-16 to 2026-11-20, the feed says **“1 record mentions these terms… None appear to be about this file.”** It records that no structural link to a bill, study, report or response exists, offers Review passing mentions and Adjust terms, and keeps the one C-231 mention behind **Mentioned in passing · 1**. Coverage remains separately stated.

## Suggested 60-second narrative

1. "These are the team's policy files."
2. "Open one and the default feed shows Likely related only; passing mentions stay behind a count."
3. "Open a record and read the excerpt in the app."
4. "Flag what matters; it stays in Likely related with a dot."
5. "Save the brief with its citations and hand it over."
6. "When the week has no relevant record, the feed says so instead of pretending otherwise."

## Caveats to say out loud

- Preview/staging data, not production.
- Committees are partial; Hansard covers four weeks; live Gazette is not connected yet.
- Excerpts are shown within source-policy limits; full text is not exposed.
- The week view is reached through the From/To date range in Filters.
- Search related is planned and not wired into the feed.

## 7. Linked records — an explicit structural link

![Linked records](07-linked-records.png)

The cosmetics file now carries one structural link, chosen by the analyst: **Bill C-224, An Act to amend the Food and Drugs Act (natural health products)**, a HESA committee study. The link is stored on the file and is shown with its type, author and an Unlink action. It is not inferred from the semantic index or the watch term.

## 8. Structural link in Likely related

![Structural row](08-structural-row.png)

The linked study appears in **Likely related** as a direct row. The count is **28 mentions · 8 directly related** (the seven saved/Gazette rows plus the structural link). The row carries the explicit **Linked to this file** clause because it is a direct link, not a body mention.

## 9. Search related — separate, untrusted

![Search related](09-search-related.png)

**Search related** sits below the deterministic feed and is clearly labelled **Semantic preview · untrusted · never merged into Likely related**. It calls the preview API, shows the similarity score or the **Term match + semantic** label, and offers Save as note and flags. Up to three exact-term rows from the existing committee/Hansard full-text indexes are merged first, so the cosmetics top five now begins with the Animal-Free Science brief (Cosmetics Alliance), cosmetics manufacturers evidence and an NFFN cosmetics submission, followed by the semantic pesticide/specialty-products results. The remaining semantic precision gap is recorded, not promoted. Results never enter the trusted groups.

## Caveats to say out loud

- Preview/staging data, not production.
- Committee feed coverage is partial; the semantic index covers the full committee corpus and the full retained 45-1 Hansard, excerpt-only.
- Hansard feed coverage remains the four-week preview; its semantic vectors are broader.
- Excerpts are shown within source-policy limits; full text is not exposed.
- The week view is reached through the From/To date range in Filters.
- Search related is wired in preview and remains untrusted. The cosmetics semantic top five is a precision limitation; structural links are the precision complement.
