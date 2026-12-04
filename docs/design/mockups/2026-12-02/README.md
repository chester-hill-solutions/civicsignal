# CivicSignal — Aqua Splash test

Built December 2, 2026. Not approved. This is a colour and layout study against
the [approved November 23 mockup](../2026-11-23/civicsignal-workspace.html),
using **PANTONE 14-4812 TCX Aqua Splash** as the guiding colour, a neutral panel
system, and a red accent for deadlines.

[Open the interactive mockup](civicsignal-aqua.html)

The workspace, source records, briefings and brand guide carry the approved
behaviour with the new palette. The calendar is new.

| View | Screenshot |
|---|---|
| Workspace | ![Workspace](shot-workspace.png) |
| Calendar | ![Calendar](shot-calendar.png) |
| Calendar, next week | ![Calendar, next week](shot-calendar-next.png) |
| Calendar, French | ![French calendar](shot-calendar-fr.png) |
| Palette knobs | ![Palette knobs](shot-knobs.png) |
| Source records | ![Source records](shot-records.png) |
| Brand guide | ![Brand guide](shot-brand.png) |
| Workspace, French | ![French workspace](shot-fr.png) |

## The palette

Aqua Splash is a light, low-chroma colour: `#85CED1` is 1.8:1 on white, so it
cannot carry text or a primary action label. It stays the brand field; neutral
panels do the large surfaces, and a warm accent does the small signals.

| Role | Token | Value | Contrast |
|---|---|---|---|
| Brand field (mark, sitting chips) | `--aqua` | `#85CED1` | 8.79:1 with ink |
| Senate field | `--aqua-haze` | `#D8EFF1` | 8.30:1 with deep teal |
| State wash (current nav, hover) | `--aqua-pale` | `#E7F4F4` | — |
| Panels (mast, inspector) | `--panel` | `#F6F6F6` | 5.28:1 with muted text |
| Accent (deadlines, notices, review flag) | `--accent` | `#AE3229` | 6.39:1 with white |
| Reading surface | `--paper` | `#FCFCFC` | 15.28:1 with ink |
| Text | `--ink` | `#1E2427` | 15.28:1 on paper |
| Action fill | `--action` | `#0F555A` | 8.51:1 with white |
| Inverse field | `--aqua-deep` | `#0F4A4F` | 9.94:1 with white |
| Links | `--link` | `#17787F` | 5.07:1 on paper |
| Focus ring | `--focus` | `#1E8A91` | 3.44:1 on panel, 4.01:1 on paper |
| Validation (Cardinal Red) | `--danger` | `#C41E3A` | 5.84:1 with white |

## What changed and why

- **Signal red is retired.** `#A63D2E` and its brick link `#6F3A32` are gone.
  Aqua occupies the identity slots red held: the wordmark block, the Royal
  Assent milestone, the inverse lockup field.
- **The big panels are neutral.** The mast and inspector are `#F6F6F6`, not
  aqua haze and wash. Neutral panels keep the workspace calm and let the
  sitting chips be the main aqua moment instead of tinting every surface.
- **Aqua is now a field, not a mood.** The mark, the Commons chips, the current
  nav item and the state washes are aqua. Everything else is paper, panel or
  ink.
- **A red accent does the small signals.** The default is `#AE3229` for
  notices, bill stages and the review flag in the queue. Aqua owns identity
  now, so red is free to mean operational attention. It is the complement to
  a blue-green field, and it is close enough to the old signal red that the
  brand still reads at a glance when the accent appears.
- **Buttons stay deep teal.** An Aqua Splash button with ink text passes
  contrast (8.79:1) but a pale fill cannot outrank the page the way a primary
  action must. Deep teal keeps the action hierarchy and still belongs to the
  same hue family.
- **Links are a lighter teal than actions.** `#17787F` separates a link from a
  filled button while staying AA on paper and in the inspector.
- **Brand guide updated.** The palette block shows the working roles and a
  one-line rationale in English and French, including live accent and panel
  values. The reversed-lockup caption also gets a light caption colour; the
  approved mockup left it dim grey on a dark panel.
- **The shipped landing page uses the same system.** `src/routes/landing-page.ts`
  (also served by `services/home`) carries the neutral mast and panels, the
  Aqua Splash mark on ink bars, deep-teal actions, and red markers for the
  connect steps.

## Density and flow

The first pass was roomy: a 43px page title, 44px nav rows, a 12px list inset and a
subtitle under every heading. It read as a document, not a workspace. The second
pass tightens the shell toward a Linear-like app:

- **Type scale.** 13px body, 23px page title, 18px section title, 15px item title.
  Subtitles that only restate the screen are gone (Workspace, Calendar, Source
  records, Briefings). What remains is data: the bill's long title, the session,
  the palette rationale.
- **Rail.** 28px rows, 8px horizontal inset, 14px icons, 6px radius. The current
  item is a quiet wash with no outline. `Browse` is a small caps label. Labels
  never wrap.
- **No left emphasis.** The timeline step was the last inset bar; it is a wash
  now, and the rule between date and label is gone. Nothing in the product uses
  a coloured left border.
- **Chrome.** Mast, rail and inspector are `#F6F6F6`; the reading column is
  `#FCFCFC`. The app is framed by chrome and the content sits on paper.
- **Shell height.** The layout fills the viewport (`100dvh - 5.5rem`) instead of
  stopping at 35rem, so the rail and inspector reach the footer.
- **Controls.** Buttons are 30px tall, inputs 34px, focus rings 2px. The secondary
  button border is a hairline; the primary stays deep teal.
- **Links in lists.** Record titles are plain until hover or selection, so a list
  of eight results does not read as eight underlines.
- **Search.** `/` focuses the search field; the key cap fills the right edge of
  the input at full height.
- **Calendar.** Week navigation, chips and day headers drop to the same scale, so
  the grid gains about 60px of height without losing a row.

## Palette knobs

A fixed panel in the bottom-right corner of the mockup lets you dial the system
live:

- **Accent** — hue, saturation and lightness sliders plus five presets
  (signal, clay, amber, plum, slate). The text colour on the accent is
  recomputed for contrast on every change, so white and ink swap when they
  should.
- **Panel** — a single tone slider from white to `#ECECEC`, defaulting to
  `#F6F6F6`. It moves the mast and inspector together.
- **Reset** returns to signal `#AE3229` on `#F6F6F6`.

The brand-guide swatches and their hex labels update from the same state. The
panel is exploratory, not product UI; screenshots hide it.

## The calendar

The question it answers is *who is sitting, and what is due*. Three bands, top
to bottom:

1. **All day** — bills and publications that belong to a date, not a time slot.
   These are the accent surfaces: a gazette issue and a report-stage deadline.
2. **Sittings** — the Commons and the Senate, one chip per chamber per day.
   Commons is Aqua Splash; the Senate is the haze step.
3. **Committees** — a real time grid, 8 a.m. to 6 p.m. Two-hour meetings read
   as cards with the committee and the time; the room and members are in the
   inspector.

Chambers sit in their own strip rather than on the time axis on purpose: a
House sitting runs all afternoon, so every weekday column would split into
60-pixel slivers and none of the labels would survive. The strip answers "who"
at a glance; the grid keeps "when" precise for the meetings that need it.

- Today is Wednesday, December 2, 2026. The day number sits in an Aqua Splash
  disc, the column gets the palest tint, and a now-line marks 1:30 p.m.
- Selecting any chip fills the right inspector with the body, time, type, feed,
  members, location and source, and the primary action opens the institution's
  own record.
- The filter chips double as the legend. Turning one off removes that type and
  updates the count; the selection stays in the inspector.
- Every string exists in French: the whole screen switches with EN/FR,
  including dates, times and the week range.

### Weeks and feeds

The week is a window over a date-keyed event store, not a hard-coded layout.
Three weeks are seeded — November 23–29, November 30 – December 6, and
December 7–13 — and the arrows move between them. *Today* returns to the week
of December 2; the arrows disable at the ends of the seeded range so the
control never promises a week with no data.

The store is described by a small feed registry: House sitting calendar, Senate
sitting calendar, committee schedules, LEGISinfo and the Canada Gazette. Each
event resolves to a feed, the inspector shows it under **Feed**, and the line
under the grid names every feed and when it was checked. This is the shape a
live version would keep: four timetabled or date-only sources behind one event
model.

The data is illustrative, like the rest of the preview. There is no live
ingestion, no month view and no `.ics` export yet.

## Open questions

1. **The accent is red and so is danger.** `--accent` `#AE3229` is a brick
   red; `--danger` is Cardinal Red `#C41E3A`, a cooler crimson. They are
   1.09:1 apart in luminance and 14° apart in hue, so they still read as
   relatives. If validation errors ship they will need an icon and a label —
   colour alone will not separate "this failed" from "this is due". See
   [danger-check.html](danger-check.html) for the two swatches side by side.
2. **How far should the accent travel?** It currently means "deadline or
   attention": notices, bill stages, the review flag. It should not also mean
   selected, primary or error.
3. **Panel tone.** `#F6F6F6` is the requested value. The slider shows how much
   darker it can go before the inspector stops feeling like paper.
4. Live calendar ingestion is the next real job. House and Senate sitting
   calendars, committee schedules, LEGISinfo stages and the *Canada Gazette*
   do not share a time model — sittings and meetings are timetabled, gazette
   issues are date-only — so the three-band layout is doing real work, not
   just styling. The registry is where those adapters attach.
5. A month view and an `.ics` export are the obvious follow-ons; both reuse
   the same event store.
6. Dark mode is not in the approved mockup; the aqua would need a darker,
   desaturated step rather than a straight reuse of `#85CED1`.

## Reproducing the screenshots

The mockup is a single self-contained file. Screenshots were taken with headless
Chrome at 1440×1100 CSS px, 2× scale:

```sh
"/Applications/Google Chrome.app/Contents/MacOS/Google Chrome" \
  --headless=new --hide-scrollbars --force-device-scale-factor=2 \
  --window-size=1440,1100 --virtual-time-budget=7000 \
  --screenshot=shot-calendar.png \
  "file://$PWD/civicsignal-aqua.html"
```

Views other than the workspace need a click first (the mockup does not read
`location.hash` on load), and the knobs panel is hidden for the clean shots:

```sh
<script>addEventListener('load',()=>{
  document.querySelector('[data-lab]').hidden = true;
  document.querySelector('[data-view=calendar]').click();
  document.activeElement.blur();
})</script>
```
