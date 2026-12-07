# CivicSignal procurement — M1 visual mockup

Built 2026-12-04 for `docs/product/procurement/UI-SPEC.md`. Not production code.

| File | What it is |
| --- | --- |
| `chain.html` | Public DND chain page, open RFP, stale 29 Nov snapshot, 3 amendments |
| `watch.html` | Watch view, default home after sign-in, 3 unread |
| `styles.css` | Static copy of the house tokens and the new `proc-*` shapes |
| `chain-1440.png` / `chain-320.png` | Full-page chain page |
| `chain-1440-fold.png` / `chain-320-fold.png` | Above-the-fold chain page at 1440×900 and 320×568 |
| `chain-1440-fr.png` / `chain-320-fr.png` | French chain page, full width |
| `chain-320-fr-fold.png` | French above-the-fold at 320×568 |
| `watch-1440.png` / `watch-320.png` | Full-page watch view |
| `chain-implemented-*.png` | The implemented `ProcurementRecordPage` rendered from the retained fixture |
| `watch-implemented-*.png` | The implemented `ProcurementWatchPage` rendered from a design WatchView |
| `chain-implemented.html` / `watch-implemented.html` | Static renders of the production components |
| `render-implemented.tsx` | Renders the production components with the fixture; not production code |
| `shoot-implemented.ts` | Captures the implemented renders at 1440 and 320, EN and FR |
| `chain-implemented-1440-fold.png`, `chain-implemented-320-fold.png` | Above-the-fold implemented renders |
| `chain-implemented-1440-fr.png`, `chain-implemented-320-fr.png` | Implemented French renders |
| `watch-implemented-1440-fr.png`, `watch-implemented-320-fr.png` | Implemented French watch renders |

Add `?lang=fr` to either page to render the French surface. The page sets `<html lang>` and swaps
every `data-fr` string; the layout is the same, the rows grow.

## What is real

- The house tokens: `#85CED1` aqua, `#0F555A` action, `#F6F6F6` panel, `#FCFCFC` paper,
  `#E7F4F4` wash, `#1E2427` ink, `#5A6060` muted, the 6px/4px dot grammar, the 64/88px feed row
  rhythm, the uppercase group head and the `▸` coverage disclosure.
- The information model: `ChainPage`, `WhoBlock`, `AwardHistory`, `CoverageView`,
  `WatchView` (`src/procurement/chain.ts`, `src/procurement/view.ts`).
- The copy grammar from `UX-MILESTONE-1.md`: verdict, action sentence, field diff, timeline,
  three roles, no award, coverage, stale, `Reviewed`, `New`.

## Implemented renders

`chain-implemented-*.png` and `watch-implemented-*.png` are screenshots of the real
`services/home/app/procurement-chain.tsx` and `services/home/app/workspace-procurement.tsx`
components, rendered with `src/procurement/record-view.ts` and the retained fixture
`test/fixtures/procurement/dnd-chain-input.json`. The chain is `pchain:w8486-270882a`, a real
closed DND re-tender with two editions and two field changes. It shows a closed verdict, not the
open `Yes` state in `chain.html`; the diff, citations, coverage notes and 320 layout are the same
components the shipped route uses.

The watch render uses a design `WatchView` with three unread items and two `Yes` actions so the
ledger states are visible; the DND titles and citations come from the fixture. The production watch
route is gated and loads its own `WatchView` from the workspace database.

The static render wraps the page in a harness shell copied from the house header. The production
chain route wraps the same page in `CivicSignalShell`; the production watch route is inside the
workspace layout with its rail. Neither changes a `proc-*` class.

## No recompete dates

M1 has no recompete window. The chain and watch mockups contain no `Recompete` label, row or date;
the spec forbids one. If a retained record carries a contract end date, it is shown as
`Contract ends {date}`, never as a recompete window. The only remaining occurrences of the word in
the spec are the prohibition itself.

## What is illustrative

- The chain `cb-123456789` and the four amendable facts are plausible DND data, not a retained
  record. The dates, record ids and URLs are invented to test density and expansion.
- The watch list is seven rows with three unread; the badge and baseline are static.
- The citation set is five records. A real page numbers sources by first appearance and may have
  twelve or more.

## What is deliberately not shown

- The watch gate dialog. It reuses the reader sheet; see UI-SPEC §3.2 and §9.1.
- The awarded-chain order (award above the timeline), the ACAN challenge variant, the
  withdrawn banner, `amendment arrived`, `diff unavailable`, `not observed`, no-citation and
  issuer-conflict states. UI-SPEC §10 lists their visual treatment; the state fixtures belong in
  the implementation.
- A reason block, a spend total or a FIN-16 row. They are out of M1 by construction.

## Decisions on display

- **Stale does not disable `Reviewed`.** The 29 Nov snapshot is stale on 4 Dec but the last check
  succeeded. `Reviewed` advances the baseline and the confirmation names the data-through date.
  Only a failed ingest disables it. UI-SPEC §5.3.
- **The closing time has no zone.** `14:00` is followed by “The source does not state a time
  zone” in the verdict, the rail and coverage. No `ET` is asserted.
- **Citations are inline.** Every date, role, diff, award and coverage claim carries `[n]`; the
  numbered list is never inside a disclosure. On mobile the source list stays inline.
- **Who is one block.** Desktop: rail. Mobile: compact labelled line under the verdict, full cited
  block after the timeline. There is no `Who` disclosure.
- **No status pills.** State is a 6px dot plus a word; unread is a 4px dot plus `New`; provenance
  is a shape plus `Buyer`/`Publisher`/`Our record`.
- **The change sentence agrees with the verdict.** An open chain may say `You have N more days to
  act.` A closed or awarded chain says `Closing moved to {date} (+N days). The notice closed
  {date}.` with no countdown. The implemented chain screenshot shows the closed form.
- **No action date for a `No` watch row.** A closed or awarded row shows `No action — closed
  {date}.` / `No action — awarded {date}.` in the row and leaves the right column empty. The event
  label and the row stay in the group.

## Reproducing

Fonts are loaded from Google Fonts. Both capture scripts use the Chrome DevTools Protocol with
`Emulation.setDeviceMetricsOverride` at 1440 and 320 CSS pixels, so the 320 view is a real 320
viewport (headless Chrome on macOS clamps a plain window to 500px). The 320 capture is not an
iframe.

```sh
bun run docs/design/mockups/2026-12-04/shoot.ts             # the design mockup
bun run docs/design/mockups/2026-12-04/render-implemented.tsx # the production components
bun run docs/design/mockups/2026-12-04/shoot-implemented.ts  # the implemented renders
```

The mockup uses the production font stack where it is installed and falls back to system UI when
Google Fonts is unavailable. The screenshots include the loaded Instrument Sans / Noto Sans.