# CivicSignal — GR demo screenshots

Date: 2026-12-04 (latest re-shoot 2026-12-07: frames 10 and 13; see provenance)
Workspace: Public Policy Desk
Data: preview/staging. Committees are partial; Hansard is a four-week excerpt preview with a search-only full-text index; Gazette is saved references plus partial coverage. Not production, not a release.

**Re-shoot provenance (2026-12-07, latest):** candidate commit `c851911cb16414d27b68c410ab8abf6aab379742` (origin/main head at shoot time). The live preview https://preview-home-member-gazette.chester-hill-solutions.workers.dev still serves version `3e449847-3bd2-483e-ac62-d166a6880651` (deployment `3fb2e923-1947-423d-9f1d-9d5fa4eb748c`, 100%, created 2026-12-07T05:49:38Z) built from origin/main `96a542a`; it is 54 commits behind the candidate. A candidate deploy from a fresh worktree at c851911 was attempted again on 2026-12-07 and remains blocked environmentally: `cf build` completes the Vite build, then fails with `Build Output Specification: no root config found at .../.cloudflare/output/v0/config.json` (BOS skew). No deploy was made and the preview stayed at version 22. Every 2026-12-07 re-shoot below is therefore from preview 3e449847, not from the candidate. Viewports are 1440x900 and 320x568 CSS px (device scale 1), headless Chromium, as in the earlier shoots.

Frame **13** (admin gate, 1440) was re-shot on 2026-12-07 from preview 3e449847 under the seeded password session: `/admin` returns HTTP 403 with **Staff access required** and a Go back link, and the image is pixel-identical to the 2026-12-06 frame. The admin gate source is unchanged between 96a542a and the candidate.

Frame **10** (EN/FR, 1440 and 320) was re-shot earlier on 2026-12-07 from preview 3e449847. The sign-in route source is unchanged between 96a542a and the candidate, so its copy is candidate-representative even though the worker predates the candidate. Every control on that page measures 44px tall in EN and FR at both widths, and neither width overflows horizontally at 320.

Frames **01-09, 12 and 14** are retained-history: the seeded preview account (`preview-seed-20261207t124120z-bf763b7f@example.com`) belongs only to the freshly seeded workspace `ws-preview-seed-bf763b7f`, which has no policy files (0 files, 0 briefings; the app's Policy files page renders "No policy files yet."). The file, feed, reader, brief and link states these frames show live in other preview workspaces the account is not a member of, so the surfaces are unreachable with the seeded session; re-creating data would not reproduce the documented frames.

Frame **11** (both images) is retained-history because the seeded account now belongs to a workspace: `/workspaces` lists Preview Seed Workspace instead of the empty state.

Frames 01-09 come from the 2026-12-05 preview `e13f2093` (pre-B6/pre-Phase-5). The retained 11-12 and 14 frames come from the 2026-12-06 shoots (the superseded provenance recorded `e5bde084` for 14 (and earlier 10), `7affddb3` for 12-13 and `9de650bc` for 11). Sections 1-9, 11-12 and 14 below are retained verbatim from those earlier shoots; their claims apply to those shoots, not to the 2026-12-07 preview.

| Frame | Status on 2026-12-07 | Source / reason |
| --- | --- | --- |
| 01-policy-files.png | retained-history | 2026-12-05 preview e13f2093; not re-shot (seeded workspace has no policy files) |
| 02-file-feed.png | retained-history | 2026-12-05 preview e13f2093; not re-shot (seeded workspace has no policy files) |
| 03-reader.png | retained-history | 2026-12-05 preview e13f2093; not re-shot (seeded workspace has no policy files) |
| 04-priority.png | retained-history | 2026-12-05 preview e13f2093; not re-shot (seeded workspace has no policy files) |
| 05-brief.png | retained-history | 2026-12-05 preview e13f2093; not re-shot (seeded workspace has no policy files) |
| 06-no-relevant.png | retained-history | 2026-12-05 preview e13f2093; not re-shot (seeded workspace has no policy files) |
| 07-linked-records.png | retained-history | 2026-12-05 preview e13f2093; not re-shot (seeded workspace has no policy files) |
| 08-structural-row.png | retained-history | 2026-12-05 preview e13f2093; not re-shot (seeded workspace has no policy files) |
| 09-search-related.png | retained-history | 2026-12-05 preview e13f2093; not re-shot (seeded workspace has no policy files) |
| 10-sign-in-en-1440.png | re-shot 2026-12-07 | preview 3e449847; sign-in source unchanged since 96a542a |
| 10-sign-in-fr-1440.png | re-shot 2026-12-07 | preview 3e449847; sign-in source unchanged since 96a542a |
| 10-sign-in-en-320.png | re-shot 2026-12-07 | preview 3e449847; sign-in source unchanged since 96a542a |
| 10-sign-in-fr-320.png | re-shot 2026-12-07 | preview 3e449847; sign-in source unchanged since 96a542a |
| 11-workspaces-empty-en-1440.png | retained-history | 2026-12-06 preview 9de650bc; not re-shot (seeded account now belongs to a workspace) |
| 11-workspaces-empty-en-320.png | retained-history | 2026-12-06 preview 9de650bc; not re-shot (seeded account now belongs to a workspace) |
| 12-file-prompt-en-1440.png | retained-history | 2026-12-06 shoot; not re-shot (seeded workspace has no policy files) |
| 12-link-disclosure-b6-en-1440.png | retained-history | 2026-12-06 shoot; not re-shot (seeded workspace has no policy files) |
| 12-file-prompt-en-320.png | retained-history | 2026-12-06 shoot; not re-shot (seeded workspace has no policy files) |
| 12-file-fr-1440.png | retained-history | 2026-12-06 shoot; not re-shot (seeded workspace has no policy files) |
| 12-feed-empty-en-1440.png | retained-history | 2026-12-06 shoot; not re-shot (seeded workspace has no policy files) |
| 12-semantic-unavailable-en-1440.png | retained-history | 2026-12-06 shoot; not re-shot (seeded workspace has no policy files) |
| 13-admin-403-en-1440.png | re-shot 2026-12-07 | preview 3e449847; pixel-identical to the 2026-12-06 frame |
| 14-feed-en-1440.png | retained-history | 2026-12-06 preview e5bde084; not re-shot (seeded workspace has no policy files) |
| 14-reader-en-1440.png | retained-history | 2026-12-06 preview e5bde084; not re-shot (seeded workspace has no policy files) |
| 14-link-candidates-en-1440.png | retained-history | 2026-12-06 preview e5bde084; not re-shot (seeded workspace has no policy files) |
| 14-linked-en-1440.png | retained-history | 2026-12-06 preview e5bde084; not re-shot (seeded workspace has no policy files) |
| 14-dismissed-en-1440.png | retained-history | 2026-12-06 preview e5bde084; not re-shot (seeded workspace has no policy files) |
| 14-semantic-en-1440.png | retained-history | 2026-12-06 preview e5bde084; not re-shot (seeded workspace has no policy files) |
| 14-feed-filtered-en-1440.png | retained-history | 2026-12-06 preview e5bde084; not re-shot (seeded workspace has no policy files) |
| 14-weekchange-after-reviewed-en-1440.png | retained-history | 2026-12-06 preview e5bde084; not re-shot (seeded workspace has no policy files; migration 0013 has since landed, so the Reviewed state has moved on) |
| 14-feed-fr-1440.png | retained-history | 2026-12-06 preview e5bde084; not re-shot (seeded workspace has no policy files) |
| 14-feed-en-320.png | retained-history | 2026-12-06 preview e5bde084; not re-shot (seeded workspace has no policy files) |
| 14-feed-fr-320.png | retained-history | 2026-12-06 preview e5bde084; not re-shot (seeded workspace has no policy files) |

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
- Search related is wired in preview and remains untrusted (frame 09 is the 2026-12-05 preview; not pixel-verified on c9b79ce — see provenance above).
- On e5bde084 the populated policy-file states are pixel-verified (section 14) except deadline stated/not-stated rows (no action-bearing record in this feed) and a successful Reviewed baseline move (the action renders its error message and the baseline is unchanged).

## 10. Sign-in — staff Google plus email/password (3e449847, re-shot 2026-12-07)

![Sign-in EN 1440](10-sign-in-en-1440.png)
![Sign-in FR 1440](10-sign-in-fr-1440.png)
![Sign-in EN 320](10-sign-in-en-320.png)
![Sign-in FR 320](10-sign-in-fr-320.png)

The sign-in page renders exactly: **Staff sign-in** — "CivicSignal staff sign in with their @chsolutions.ca Google Workspace account." — **Continue with Google** — "Participants with a preview account: sign in with the email and password issued by the CivicSignal team." — Email / Password fields — **Sign in with email**. FR renders **Connexion du personnel** — "Le personnel de CivicSignal se connecte avec son compte Google Workspace @chsolutions.ca." — **Continuer avec Google** — "Participants disposant d’un compte d’aperçu : connectez-vous avec l’e-mail et le mot de passe fournis par l’équipe CivicSignal." — E-mail / Mot de passe — **Se connecter avec l’e-mail**. Re-shot 2026-12-07 on preview 3e449847: measured from the DOM, the Google button, both inputs and the email sign-in button are 44px tall in EN and FR at 1440 and 320, and neither width overflows horizontally at 320.

## 11. Workspaces empty state — seed-gap evidence (retained-history, 2026-12-06)

![Workspaces empty EN 1440](11-workspaces-empty-en-1440.png)
![Workspaces empty EN 320](11-workspaces-empty-en-320.png)

Signed in with the seeded preview account, `/workspaces` renders the full shell (brand, Workspaces nav, FR toggle, Sign out; nav compresses away at 320) and the empty state: **Your workspaces — No workspaces yet — Ask your workspace owner to add your account.** This is evidence of a provisioning gap, not a product tour frame: the seeded account belongs to no workspace and this build offers no create-workspace path, so no policy-file surface could be reached on this candidate. Admin frames were likewise not captured: `/admin` correctly returns "Staff access required" (403) for the password session, and the staff-Google browser session was unavailable (paired browser offline) — no 403 page is presented here as admin UI. (Frame 11 predates the workspace seeding described in section 12.)

## 12. Linking prompt, B6 disclosure, unavailable states (retained-history, 2026-12-06)

![File prompt EN 1440](12-file-prompt-en-1440.png)
![Link disclosure with bills note EN 1440](12-link-disclosure-b6-en-1440.png)
![File prompt EN 320](12-file-prompt-en-320.png)
![File FR 1440](12-file-fr-1440.png)
![Feed empty EN 1440](12-feed-empty-en-1440.png)
![Search related unavailable EN 1440](12-semantic-unavailable-en-1440.png)

On the seeded **Cosmetic labelling** file (question "What are the labelling requirements for cosmetics sold in Canada, including ingredient disclosure?", EN cosmetic / FR cosmétiques), Linked records renders the explicit prompt: "No structural link is recorded for this file. Choose a committee study, report or government response to connect directly to this file. Links are never inferred from watch terms." with a **Link a record** button (FR frame 12-file-fr-1440 renders the same prompt: "Aucun lien structurel n’est consigné pour ce dossier. … Lier un document"). Opening the disclosure shows the label **Find a study, report or response**, the hint "Search the covered committee sources by title or term.", and the B6 note **"Bills are not connected yet. Committee studies, reports and government responses can be linked."** — verified in pixels. Observed as rendered: the filled prompt button and the disclosure summary below it carry the same "Link a record" label stacked together.

The feed on this deploy renders its unavailable/empty grammar exactly: coverage "Gazette: saved references only — live feed not connected · 8 sources not connected", "No records mention these terms." with Adjust terms, and Search related headed "Semantic preview · untrusted · never merged into Likely related" followed by the typed "Semantic search is unavailable right now." The status region announces "0 likely, 0 passing, 0 dismissed · No new records in the last 7 days (Nov 30, 2026–Dec 6, 2026)." — that week-change segment is screen-reader-only in this empty-feed state (the visual strip and Reviewed button are not rendered when the feed is empty), verified in the DOM, not in pixels. No populated states (Likely rows, structural row, semantic results, deadline lines, Dismissed) could be captured on this candidate because the preview deploy carries no workspace-API binding; candidate search likewise renders "Search is unavailable right now."

## 14. Populated file — feed, structural row, semantic, dismissed (e5bde084, retained-history)

![Feed with structural row EN 1440](14-feed-en-1440.png)
![Reader structural EN 1440](14-reader-en-1440.png)
![Link candidates EN 1440](14-link-candidates-en-1440.png)
![Linked records EN 1440](14-linked-en-1440.png)
![Dismissed EN 1440](14-dismissed-en-1440.png)
![Semantic results EN 1440](14-semantic-en-1440.png)
![Feed filtered EN 1440](14-feed-filtered-en-1440.png)
![Week-change error EN 1440](14-weekchange-after-reviewed-en-1440.png)
![Feed FR 1440](14-feed-fr-1440.png)
![Feed EN 320](14-feed-en-320.png)
![Feed FR 320](14-feed-fr-320.png)

The seeded file (question "What are the labelling requirements for cosmetics sold in Canada, including ingredient disclosure?", EN cosmetic / FR cosmétiques) renders 20 feed records. Coverage stays separate: "Committees, Reports, Hansard, Gazette partial · 5 sources not connected". The week-change strip renders above Likely related: "No new records in the last 7 days (Nov 30, 2026–Dec 6, 2026)." with a Reviewed button (measured 44px tall) and the note "Reviewed moves the baseline to now. It does not delete this week." Clicking Reviewed on this candidate renders its error message "Couldn’t move the baseline. Try again." in red and the baseline is unchanged — captured in the week-change frame; no successful-baseline state is claimed.

Link-candidate search for "cosmetic" returns candidates headed by "FAAE · Response to report 6" (Government response) with "Link to file" actions. After linking, Linked records lists that record with "Government response · government-response · UI Preview" and an Unlink action, and the feed shows **Likely related · 1** with the row "FAAE · Response to report 6 / Canada’s Arctic Strategy / Linked to this file" and the count line "20 mentions · 1 directly related". Opening that row shows the reader ("Metadata only", Type Government response, Committee FAAE Foreign Affairs and International Development, Study Canada’s Arctic Strategy) with no deadline row, because its kind is not action-bearing.

No deadline line appears on any row in this feed: the 19 passing records are evidence, meetings, studies, reports and an order paper, and none carries a Due or not-stated line, so stated/not-stated deadline frames could not be captured from this data and are not claimed. Dismissing the structural row renders the Dismissed disclosure with "Off topic · Dismissed by UI Preview" and an Undo action; Undo restored the row (status counts returned to 1 likely, 19 passing, 0 dismissed). With a Nov 16–20, 2026 date filter the empty state reads "1 record mentions these terms for Nov 16, 2026–Nov 20, 2026. None appear to be about this file." followed by "No structural link appears in this view." (the link exists but the filter excludes it).

Search related renders its result rows under "Semantic preview · untrusted · never merged into Likely related" with the coverage line "Committees, Reports, Hansard partial", the disclosure "Saving adds this to shared notes and the trusted feed.", per-row "Save as note" actions, and no flag controls on semantic rows. Rows carry "Term match + semantic" or "Similarity 0.53" style meta with the matched query. FR frames render the same states in French ("1 probables, 20 en passant, 0 écartés · Aucun nouveau document dans les 7 derniers jours (30 nov. 2026–6 déc. 2026).", "Aucun lien structurel n’apparaît dans cette vue.").

## 13. Admin gate evidence (re-shot 2026-12-07, preview 3e449847)

![Admin 403 EN 1440](13-admin-403-en-1440.png)

`/admin` under the seeded password session renders **Staff access required** with a Go back link (HTTP 403). Re-shot on 2026-12-07 from preview 3e449847; the image is pixel-identical to the 2026-12-06 frame. This frame is gate evidence only — it is not admin UI, and no admin surface (runs table, attention count, status badges) is pixel-verified on the 2026-12-07 preview: those require a staff Google session.
