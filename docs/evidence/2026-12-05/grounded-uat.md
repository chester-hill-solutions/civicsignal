# Policy feed validation — 2026-12-05

## Hansard full-text index

- Preview store: `civicsignal-preview-hansard-45-1`
- Range: 2026-11-02 to 2026-11-27
- Speeches: 10,818 (House 8,844; Senate 1,974; 5,409 EN / 5,409 FR)
- Search index: 10,818 rows, 13,283,934 normalized characters
- `hansard_speeches`: permitted excerpt only
- `hansard_search`: normalized full text for matching only, never returned
- Preview D1 size: about 52 MB

`termEn=personal information` returned 6 Hansard rows: 3 House, 3 Senate.
`termFr=renseignements personnels` returned 6 Hansard rows: 3 House, 3 Senate.
Both responses used `contentState: excerpt`; the reader exposed the capped
excerpt, metadata and official transcript URL only.

## Synthetic harness — labelled regression fixture

File: `UAT — Privacy in health and environmental product oversight`
(`ee877913-6436-4472-b881-112d11915a51`)

This file remains the controlled state harness. It covers empty, partial,
unavailable, excluded, flagged, stale, bilingual, metadata-only, long-title and
mobile states. It is not deleted and its tests remain.

Exact-term feed evidence:

- 22 rows, coverage `Committees, Reports, Hansard, Gazette partial`
- Hansard rows in both chambers and both languages
- 64px desktop / 88px mobile
- Reader: excerpt + metadata + official transcript
- Flagged rows are promoted to Likely related while a flag is open; cleaned afterward
- No horizontal overflow at 1440 or 320

Fixture-only findings: the saved Gazette watch rows, the mixed saved evidence
and any state that exists only because the fixture seeds it.

## Grounded pass — real policy file

File: `Cosmetics regulation watch`
(`b7c9c410-8f4c-4c39-9c2e-7f6a5d1e2a10`)

Complete sitting week checked: 2026-11-16 to 2026-11-20. The file carries real
saved notes and evidence for a Health Canada proposal to expand the prohibited
substances list.

### What an analyst can answer

- **What changed:** the saved note records that Health Canada proposes expanding
  the prohibited substances list. The feed does not surface a relevant new
  committee or Gazette record for the checked week.
- **Does it require action:** yes, if the consultation remains open. The file
  note says to verify the closing date in the Gazette notice; the feed does not
  establish that deadline.
- **What can be cited:** Canadian Environmental Protection Act, 1999, s. 64 and
  Food and Drugs Act, R.S.C., 1985, c. F-27, s. 2. The note correctly says s. 64
  is an assessment trigger, not a ban.

### Relevance repair: before and after

Before the repair, the file feed exposed one unfiltered "All matches" queue of
**27 rows**. Cuba, tax-haven, foreign-affairs, Bill C-231 and unrelated committee
rows sat beside the file's own saved notes and evidence. No row was ranked, and
the week view still presented the C-231 row as a result.

After the repair, the full file view is:

- **27 rows = 7 Likely related + 20 Mentioned in passing + 0 Dismissed**
- Likely related: the 5 saved notes/evidence rows and 2 Gazette watch terms
- Passing: 20 rows, including C-231, Cuba, tax-haven and foreign-affairs material
- No Cuba, tax-haven or foreign-affairs row appears in Likely related
- C-231 is passing, not likely

The complete-week view (from=2026-11-16, to=2026-11-20) is:

- **1 row = 0 Likely related + 1 Mentioned in passing + 0 Dismissed**
- State: "1 record mentions these terms for Nov 16–20, 2026. None appear to be
  about this file."
- No structural link to a bill, study, report or response is recorded for the
  file
- C-231 is the one passing mention

Dismissing C-231 as "term ambiguity" changed the week view to **0 likely + 0
passing + 1 dismissed**. The dismissed list showed the record, the reason and
"Dismissed by Avery Chen"; Undo restored the passing state. No record was
deleted.

The full file's 27 rows reconcile exactly: 7 likely + 20 passing + 0 dismissed.
The week's 1 row reconciles as 0 likely + 1 passing + 0 dismissed.

### What the feed showed in the week

- One Hansard row: Christine Normandin, House sitting 165, 2026-11-16.
- Its excerpt concerns Bill C-231, not cosmetics regulation.
- No relevant committee, Gazette, bill or consultation row appeared in the
  checked week.
- Coverage remains separate: "Committees, Reports, Hansard, Gazette partial ·
  5 sources not connected".
- The term "cosmetic" also produced unrelated matches in foreign affairs, Cuba,
  tax havens and other committee work; those are now passing only.

### Grounded findings

- The saved file supports the legal citation and the change note.
- The feed no longer mixes Cuba, tax-haven or foreign-affairs material into the
  likely group; the C-231 row is passing.
- The feed still does not let the analyst verify the consultation deadline or
  identify a week-specific official change.
- The real file is useful as a truthful negative: coverage is honest, and the
  feed does not fabricate a cosmetics-specific record for the week.

## Classification

- **Grounded:** real file content, saved notes/evidence, the one Hansard row,
  official citations, coverage states, the relevance split and the remaining
  week-specific gap.
- **Fixture-only:** synthetic watch terms, seeded saved rows, empty/partial/
  unavailable state coverage, flag and exclusion state checks.

## Search related plan

A separate preview Vectorize index is planned in
[SEARCH-RELATED-PLAN.md](../../SEARCH-RELATED-PLAN.md). It is not wired into the
feed, is labelled semantic and is never merged into Likely related or Passing.

## Relevance follow-ups

- After Irrelevant, focus moves to the open Dismissed summary and the status region announces the new likely/passing/dismissed counts. Undo is the next tab stop.
- The Filters disclosure now exposes From/To date inputs, so the complete-week view is reachable without editing the URL.
- The five GR screenshots were retaken from the relevance UI; the no-relevant week state is a sixth screenshot.
- Structural links remain unavailable in the current file schema: there is no recorded bill/study/report/response link for the cosmetics file. The no-relevant state says so rather than inferring one from the watch term.
