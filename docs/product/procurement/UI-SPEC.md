# Procurement M1 — UI spec

**Status:** design spec, 2026-12-04. Revision b (2026-12-04): bilingual surface, citation
system, and first-class data notes added after review of the current chain page.
**Scope:** public DND chain page, DND list rows, watch view (default home), watch gate. M1 only.
**Depends on:** `docs/product/procurement/UX-MILESTONE-1.md` (journey, anatomy, copy grammar),
`docs/product/procurement/BRIEF.md` (scope and gates).
**House system:** `services/home/app/app.css`, `services/home/styles/{base,ui-theme}.css`,
`docs/design/mockups/2026-12-02/` (Aqua Splash colour and layout study).
**Mockup:** `docs/design/mockups/2026-12-04/`.

This spec does not invent a brand. It uses the existing paper/panel/aqua/deep-teal system and the
existing dot, row, group-heading, coverage and dialog grammar. The only new visual objects are the
ones the change-first page needs: the action verdict band, the field-diff row, the citation marker,
the numbered source row, and the watch ledger row.

---

## 0. Revision b — the review delta

Three findings from review of the current page change the spec, not just the copy.

| Finding | What changes in this spec |
| --- | --- |
| The page is English-only in practice: `roleLabel()` returns `label.en`, headings, note fields, organization names and award copy are hardcoded English. The FR route renders English. | §7 is a full bilingual contract: every visible label, note, state, empty message and date format in EN and FR, plus the text-expansion cases and the no-concatenation rule. FR is a rendered surface with its own measurements, not a toggle. |
| The page renders no citations. Every fact is uncited, so the product's trust claim is invisible. | §4 is a citation system, not a footnote. Markers sit beside the closing time, every timeline edition, every Who role, every award value and every coverage note. A numbered source list is inline at all widths. §3 places it in the anatomy. |
| "Not observed is not removed" and "the source does not state a time zone" are the two honesty claims most likely to be read as errors. They currently render as raw enum text or 11px notes. | §5 makes both first-class 13px content blocks with labels, citations and a visible rule. Neither is behind a disclosure or a tooltip. |

Two deliberate departures from `UX-MILESTONE-1.md`, recorded in §14: the full Who block is not
hidden behind a mobile disclosure, and citations are never collapsed into a mobile sheet.

---

## 1. Design system this page inherits

### 1.1 Tokens (no new colours)

| Role | Token | Value | Use on this surface | Contrast |
| --- | --- | --- | --- | --- |
| Reading surface | `--background` | `#FCFCFC` | page | ink 15.31:1 |
| Chrome / band | `--surface` | `#F6F6F6` | verdict band, coverage notes, sticky bar | muted text 5.93:1 |
| Raised content | `--card` | `#FFFFFF` | change panel, gate dialog, sticky bar | ink 15.9:1 |
| Ink | `--foreground` | `#1E2427` | headings, values | — |
| Muted ink | `--muted-foreground` | `#5A6060` | labels, meta, before values | 6.25:1 on paper |
| Hairline | `--border` | `#E5E6E6` | all rules, row dividers | — |
| Action | `--primary` | `#0F555A` | primary button, active timeline dot | white 8.51:1 |
| Link | `#176F75` | `#176F75` | citation markers, inline links | 5.74:1 |
| Brand field | `--aqua` | `#85CED1` | brand mark only | ink 8.79:1 |
| State wash | `--aqua-pale` | `#E7F4F4` | targeted citation, selected row, insert diff | ink 13.95:1 |
| Yes / current | `--ui-success-text` | `#145C3B` | dot + word "Yes" | 7.80:1 |
| Caution / stale | `--ui-warning-text` | `#754508` | dot + word "Stale" / "Caution" | 7.84:1 |
| No / withdrawn | `--ui-destructive-text` | `#9F2027` | dot + word "No" / "Withdrawn" | 7.55:1 |
| Focus | `--ring` | `#1E8A91` | 2px ring, 2px offset | 4.01:1 on paper |

Rules:

- Aqua is never a text colour or a button fill. It is a field.
- Red is never the only signal. Every red dot has a word next to it.
- No gradients, no shadows on the page. One 4px radius on the change panel and dialog; hairlines do
  the separation.
- No coloured left border. Provenance is carried by a shape glyph plus words (§3.5).

### 1.2 Type scale

Fonts: `--style-font-sans` (Noto Sans) for everything; `--style-font-heading` (Instrument Sans)
for H1, H2 and the verdict number-word. Mono only for record ids and URLs.

| Step | Size / line | Weight | Where |
| --- | --- | --- | --- |
| H1 | `clamp(1.5rem, 1.1rem + 1vw, 2rem)` / 1.15 | 750 heading | chain title; 2 lines desktop, 3 at 320 |
| Verdict | `clamp(1.125rem, 1rem + .55vw, 1.375rem)` / 1.3 | 700 heading | "Yes — closes…" |
| Action sentence | 1rem / 1.4 | 650 | first line of change block |
| H2 section | 1.125rem / 1.25 | 700 heading | What changed, Amendments, Who, What is being bought, Award, Sources |
| Row title | 15px / 1.3 | 650 | chain list, watch ledger |
| Body | 13px / 1.55 | 400 | notes, descriptions, source metadata |
| Data | 13px / 1.35 | 500, `tabular-nums` | dates, deltas, values |
| Meta | 12px / 1.35 | 400 | buyer line, changed-at, citation used-for |
| Label | 11px / 1.2, `.06em` tracking, uppercase | 600 | section eyebrows, field labels, group heads |
| Micro | 10.5px / 1.2, `.08em` tracking, uppercase | 600 | provenance, `New`, `Bid-critical` |

Never smaller than 10.5px. Citation markers are 11px and are not superscripted (§4).

### 1.3 Spacing and rhythm

4px base. Named values used in the spec:

| Token | Value | Use |
| --- | --- | --- |
| `--s1` | 4px | dot gap, inline icon gap |
| `--s2` | 8px | label to value, row internal gap |
| `--s3` | 12px | panel padding mobile, diff row padding |
| `--s4` | 16px | panel padding desktop, page gutter at 320 |
| `--s6` | 24px | block padding, rail gap |
| `--s8` | 32px | section gap desktop, page gutter at 1440 |
| `--s12` | 48px | gap between major evidence blocks |

- Section gap: 32px desktop, 28px at 320.
- Rule above every H2 except the first: 1px `--border`, 16px above the label.
- Prose measure: 68ch (approx. 640px at 13px). Diff and citation rows may run the full 804px
  desktop column because they are tabular, not prose.

### 1.4 The dot and status grammar

One primitive, used everywhere:

```
● Yes — closes 19 Dec 2026, 14:00 (as of 29 Nov). 15 days left.
```

- 6px round dot, 6px gap, then the word. The dot is `aria-hidden`; the word is the state.
- Filled dot = affirmative / bid-critical. Hollow 1.5px ring = neutral / other.
- 4px dot = unread or watched flag only (`.feed-flag-dot`), never a status.
- No pills, no badges for state, no uppercase-only state. Counts are text: `3 unread`, `12
  shown`, never a red bubble.

---

## 2. Layout

### 2.1 Grid

```
page max: 1180px
gutter:   clamp(16px, 4vw, 32px)
desktop (>= 1024px):  minmax(0, 1fr) 320px; column-gap: 56px
tablet  (768-1023):   single column; rail becomes a 3-column facts strip
mobile  (< 768px):    single column; gutter 16px at 320
```

At 1440 the main column is 804px and the rail is 320px. The rail is sticky below the shell
(`position: sticky; top: 24px`) only at >= 1024px and only while its content is shorter than the
viewport. At 200% zoom (effective 720px) the layout is the tablet/mobile single column; nothing is
hidden to make it fit.

The page is one scroll. No tabs. The change panel has its own URL; citations are anchors on the
same page.

### 2.2 Above the fold — 1440 × 900

Order, top to bottom:

1. Shell header (56px), language toggle, sign-in.
2. Meta row: `← All DND notices` · `Public record` · `Stale` dot + `Data through 29 Nov`.
3. Kicker (11px): `DND · Request for proposals · cb-123456789`.
4. H1, max 2 lines.
5. One-line description, 2 lines max, citation at the end.
6. **Action verdict band** (surface, full content width, 1px top/bottom): dot + verdict, the
   as-of date, the time-zone note, and three actions.
7. **Change panel** (white, 1px border): eyebrow + amendment meta + citation, action sentence,
   up to 3 field rows, footer link.
8. Amendment timeline: heading and the first node at the bottom edge.
9. Right rail: Act by (3 rows), Who (3 labelled rows), Coverage (state + checked).

Everything above is reachable without scrolling at 1440 × 900 with EN and FR. If FR pushes the
timeline below the edge, that is allowed; the verdict and two diff rows must stay above it.

**Not above the fold, by design:** the requirement body, award history, the source list, the
coverage table, older amendment bodies. They are not removed; they are below.

### 2.3 Above the fold — 320 × 568

1. Shell header, compressed: back link + wordmark + `EN/FR`. No nav.
2. H1, max 3 lines.
3. **Verdict**: dot + verdict (2–3 lines), `Watch` + `Official ↗` at 44px, time-zone note.
4. Change panel: eyebrow + amendment meta + citation, action sentence, **one** diff row.
5. `All 3 amendments ↓`.

A compact who line follows the change panel on mobile: `DND (buyer) · PSPC (contracting authority) · RCAF (end user) [1]`. It is a summary, not a disclosure; the full cited rows are after the timeline. Putting it after the change panel keeps the diff above it. The one-line description moves **below** the change panel at < 768px. The title and kicker carry
"what is this" until then. This is the only reorder between widths and it is required to keep the
verdict and a diff row inside 568px.

After the verdict scrolls out, a 56px sticky bar shows `● Act by 19 Dec · 15 days` + `Watch`.
It is not fixed at 200% zoom or when `max-height: 36rem`; it becomes a static row at the end of the
verdict.

### 2.4 What moves behind a disclosure

| Behind a disclosure (`<details>`, 44px summary) | Never behind a disclosure |
| --- | --- |
| Full requirement text beyond 3 lines (`Read the full requirement`) | The verdict, its date and its time-zone note |
| Older amendment bodies and inline text diffs | The latest change, its action sentence and 3 diff rows |
| `How we classify changes` | Citation markers and the numbered source list |
| `What "not observed" means` | The not-observed / observed state itself |
| Source-table detail by field | The stale/current state and last-checked time |
| The licence and redistribution terms | Who, all three roles, with their citations |
| Contract-history rows when none are connected | The money basis sentence next to the value |

Mobile does **not** move citations into a sheet. The source list is inline at the bottom and a
`Sources (5)` text link at the top jumps to it. `UX-MILESTONE-1.md` §4.6 proposed a bottom sheet;
this spec replaces it because a citation you have to open is a footnote.

### 2.5 Reading order vs visual order

The DOM is the reading order: verdict → change → timeline → Who → requirement → award → sources.
At >= 1024px, Who is visually placed in the rail via CSS grid, not by moving it in the DOM, so a
screen reader still hears the change evidence before the roles. On mobile the compact who line follows the change block; the full cited block stays after the
timeline. Do not use `order` to put the full Who block before the change block.

---

## 3. Chain page anatomy

### 3.1 Meta row and identity

```
← All DND notices                                    Public record · Stale ● · Data through 29 Nov
DND · Request for proposals · cb-123456789
Cloud Based Command and Control (CBC2)
DND seeks a cloud-based command and control system for deployed operations. [1]
Published 7 Nov 2026 · Changed 28 Nov 2026 · 3 amendments
```

- Back link and `Public record` are 12px links, 44px hit area.
- The stale marker is the same `●` primitive plus the word `Stale`; it links to `#coverage`.
- Kicker is 11px label, muted, with the solicitation number in mono at 11.5px.
- H1 and description are localized. Description is the buyer's first sentence, not our summary.
- The meta line dates are `<time>` and each carries a citation: published [1], changed [4].
- At 320 the meta row wraps to two lines; nothing is truncated.

### 3.2 Action verdict band

The band is the only full-width surface above the change panel. It answers the first question and
sets the action hierarchy.

```
┌──────────────────────────────────────────────────────────────────────────────┐
│ ● Yes — closes 19 Dec 2026, 14:00 (as of 29 Nov). 15 days left.   [1]        │
│   Closing time is shown as published. The source does not state a time zone. │
│                                                                              │
│   [Watch this pursuit]  [Open official notice ↗]  Copy citation              │
└──────────────────────────────────────────────────────────────────────────────┘
```

| Property | Spec |
| --- | --- |
| Background | `--surface`; 1px top and bottom `--border`; no radius; padding 20px 24px (16px at 320) |
| Dot | 6px, colour by verdict: yes `--ui-success-text`, caution/stale `--ui-warning-text`, no/withdrawn `--ui-destructive-text`, not-yet `--muted-foreground` |
| Verdict | 18–22px, 700, max 54ch. Contains the verdict word, the action type, the absolute date, and the as-of when stale |
| Relative days | Same line, 13px 650; at 320 it wraps to its own line, never truncated |
| Time-zone note | 12.5px, ink (not muted), directly under the verdict, with citation. Full wording in §5.2 |
| Actions | Primary `Watch this pursuit` filled `--primary`, 44px min; `Open official notice ↗` outline 44px; `Copy citation` text link 44px. Wrap with 8px row gap 12px; at 320 two buttons side by side (44px each) and Copy citation on its own line |
| Gate | `Watch` opens the existing dialog, focus lands on `Not now`; page does not move |
| No extra buttons | Maximum three actions. `Add deadline to calendar` is a text link under the note, 44px hit |
| Stale | Append `(as of 29 Nov)` after the date. Do not replace the date |
| Verification caveat | Keep the affirmative verdict, append the caveat sentence at 13px under it: `Verify the contracting authority before you submit. [2]` |

The verdict is not a card. It has no radius and no shadow; the surface change and the rule do the
work.

### 3.3 Change panel

The primary content. One panel, up to three diff rows, one action sentence.

```
WHAT CHANGED                                              AMENDMENT 3 · 28 NOV 2026 · ■ BUYER [4]
You have 7 more days to act.

● CLOSING DATE                 12 Dec 2026  →  19 Dec 2026            +7 days     [4]
  Bid-critical                  before          after                  Extended

● REQUIREMENT                  2 paragraphs changed · 41 words added, 12 removed   Compare ▸ [4]
  Bid-critical

● SUBMISSION METHOD            Email  →  CanadaBuys portal             Changed     [4]
  Other change

View all 3 amendments ↓                                      How we classify changes ▸
```

| Element | Spec |
| --- | --- |
| Container | `--card`, 1px `--border`, 4px radius, padding 20px 24px (16px at 320), max 3 rows |
| Eyebrow | `What changed` 11px label; meta right-aligned: `Amendment 3 · 28 Nov 2026`, provenance tag, citation |
| Action sentence | 16px/650, 1.4, max 52ch, first in DOM. This is the five-second answer; never a summary of the notice |
| Field row | Grid `16px 176px minmax(0,1fr) 128px 28px` at 1440; 56px min height; 1px top rule; 12px vertical padding |
| Field label | 11px uppercase, 600, with a 6px dot. Filled dot + `Bid-critical` (10.5px text); hollow dot + `Other change` |
| Before | 13px muted, with sr-only `Before` |
| Arrow | `→` 13px muted, aria-hidden |
| After | 15px/650, with sr-only `After` |
| Delta | 13px/700 tabular + 11px verb on line 2: `+7 days` / `Extended`, `−2 days` / `Shortened`, `+14%` / `Value changed`, `Rewritten` |
| Citation | 11px marker at the row end, linked to the source row |
| Text row | Collapsed by default: one sentence `2 paragraphs changed · 41 words added, 12 removed` + `Compare` button (44px) + citation |
| Text diff | Opens inline under the row, spanning labels + values. `<del>` / `<ins>` with a 16px gutter glyph `−`/`+`; sr-only `Removed text` / `Added text`. Two toggles: `Show changes only`, `Show full text` |
| Footer | `View all 3 amendments ↓` (link to `#amendments`, 44px) and `How we classify changes ▸` (details) |
| Max rows | 3 visible. The full panel is a URL, not a modal |
| Empty | `No amendments recorded. Checked 4 Dec 2026, 09:12 ET. Your action is unchanged.` + citation [5] |
| Diff unavailable | A 1-row state inside the panel: warning dot, `We can't show a field-level diff for this amendment.`, `Read the official amendment before you act. [4]`, `Open official notice ↗`. No invented rows |
| Amendment arrived | `An amendment arrived 4 Dec 2026. The dates below are from 28 Nov.` + `Retry` (if signed in) + official link. The verdict gains `Act with caution` |

#### Action sentence grammar

The change panel's action sentence must agree with the verdict at render time. A closed record must
never carry a present-tense countdown from its earlier open state. The sentence is about the
current action, not about what the amendment once offered.

| Situation | EN | FR |
| --- | --- | --- |
| Open, closing extended | `You have 7 more days to act.` | `Vous avez 7 jours de plus pour agir.` |
| Open, closing shortened | `You have 2 fewer days to act.` | `Vous avez 2 jours de moins pour agir.` |
| Open, requirement changed | `Your deadline is unchanged. The requirement changed.` | `Votre échéance est inchangée. L’exigence a changé.` |
| **Closed, closing moved** | `Closing moved to 23 Nov 2026 (+56 days). The notice closed 23 Nov 2026.` | `Clôture reportée au 23 nov. 2026 (+56 jours). L’avis est fermé depuis le 23 nov. 2026.` |
| **Awarded, closing moved** | `Closing moved to 12 Jan 2027 (+3 days). The notice was awarded 12 Jan 2027.` | `Clôture reportée au 12 janv. 2027 (+3 jours). L’avis a été attribué le 12 janv. 2027.` |
| **Cancelled, closing moved** | `Closing moved to 17 Nov 2026 (+2 days). The notice was cancelled 17 Nov 2026.` | `Clôture reportée au 17 nov. 2026 (+2 jours). L’avis a été annulé le 17 nov. 2026.` |
| Closed/awarded, other field | Use the change summary; do not add a countdown. | Use the change summary; do not add a countdown. |

Rules:

- The present tense (`You have N more days`, `N days left`) is allowed only when the verdict is
  `Yes` or `Act with caution` and the action window is open. It is never shown on `No`,
  `Not yet`, `No action`, a closed notice or an awarded notice.
- A closed or awarded record uses the past tense: `The notice closed {date}.`,
  `The notice was awarded {date}.`, `The notice was cancelled {date}.`.
- The delta stays in the sentence (`+56 days`) but the follow-up is the current state.
- A non-closing change on a closed/awarded record keeps its factual summary and no countdown.
- The verdict and the action sentence must be read together and must not contradict.

#### Field-diff visual grammar

- **Criticality is the fixed list, not the significance score.** Closing date/time, ACAN challenge, submission, eligibility, security, scope/quantity, site visit, evaluation, contract term/value and withdrawal are `Bid-critical` even when the read model calls the diff `medium`. In the current read model, a closing-date extension is medium significance but must render `Bid-critical`; a notice-link change is `Other change`.
- **No pills.** The criticality is a dot plus the words `Bid-critical` / `Other change`.
- **No colour-only delta.** `+7 days` is signed text; `Extended` is a word.
- **No strikethrough-only deletion.** Inline text changes use the gutter glyph and the `Removed
  text` sr-only label, plus a `--ui-destructive-text` 1px underline on the deleted span.
- **Insertion** is `--aqua-pale` behind ink, with a 1px `--primary` underline. It reads as the
  current text, not as a highlight.
- **Provenance** is a shape + word: `■ Buyer`, `▨ Publisher`, `◌ Our record`. The shape is
  8px, aria-hidden. Buyer solid, publisher dashed outline, ours a ring. Never colour-only.
- **Our record** rows never use the buyer row layout. The sentence is `Our record. The buyer's
  notice did not change. Your action is unchanged.` and the action sentence never changes.

#### Grouping

1. Bid-critical first (closing, challenge, submission, eligibility, security, scope, site visit,
   evaluation, value, withdrawal).
2. Buyer changes, then publisher, then our corrections.
3. Newest first within a group.
4. At most 3 rows in the block; the rest behind `View all`.

### 3.4 Amendment timeline

```
AMENDMENTS · 3                                      Since publication 7 Nov 2026
● 28 Nov 2026   Amendment 3 · Closing +7 days, requirement rewritten      [4]
│               You have 7 more days to act. View diff ↓
○ 21 Nov 2026   Amendment 2 · Requirement rewritten                       [3]
○ 14 Nov 2026   Amendment 1 · Closing +7 days                             [2]
○  7 Nov 2026   Notice published                                          [1]
```

| Property | Spec |
| --- | --- |
| Structure | `<ol>`, newest first, original notice last. Not a horizontal stepper |
| Grid | `96px 12px minmax(0,1fr) 32px`; date right-aligned 12px tabular; 1px vertical rule in the dot column; consequence 13px; citation at the end |
| Node height | 56px desktop, 64px mobile; latest expanded to its consequence + `View diff` |
| Dots | 8px filled for the latest, hollow ring for earlier; 12px on mobile |
| Behaviour | Earlier nodes are disclosure buttons (`aria-expanded`), 44px hit. Opening reveals the consequence, the field summary and the citation. The latest is open by default |
| Citation | Every node has one; a node without a citation renders `Amendment 2 · citation unavailable — details not shown` and cannot change the verdict silently |
| Mobile | `12px 1fr` grid; date above consequence at 11px; citation inline after the consequence |
| Merged record | A node reading `Merged into cb-987654321 on 4 Dec. Your citation still resolves.` with the canonical link |

The timeline is the history; the change panel is the latest evidence. They are not duplicates: the
panel shows the field-level diff, the timeline shows every edition and its consequence.

### 3.5 Who

Three labelled rows, each cited. Never collapsed into one line of names.

```
WHO
Buyer                  DND                                      [1]
Contracting authority  PSPC                                     [1]
End user               RCAF                                     [1]
```

| Property | Spec |
| --- | --- |
| Placement | Desktop: right rail, after Act by. Tablet/mobile: the full block stays in the main flow after the timeline; a compact line after the change panel carries the three labelled roles and one citation so the contracting authority is never hidden. The full block is never behind a `Who` disclosure |
| Grid | `minmax(104px, 0.9fr) minmax(0, 1.4fr) auto`; label 10.5px uppercase muted; value 13px/650; citation right |
| Unstated | `Not stated in the notice` in 13px normal (not muted-only, not blank) with citation |
| Conflict | Both organizations on separate lines, each cited, plus a 10.5px `Issuer conflict` tag (text, no pill) and the caveat sentence 12px: `The published records disagree. Verify the contracting authority before you submit.` |
| Localized names | Use the published French name on FR: `Ministère de la Défense nationale (MDN)`, `Services publics et Approvisionnement Canada (SPAC)`, `Aviation royale canadienne (ARC)`. If a French name is absent, show the English name with `lang="en"` |
| Mobile | Labels above values, 44px min row; the three labels are mandatory |

The rail's Who block is the full block; there is no second, more complete copy in the main column.
One role block, one place.

### 3.6 What is being bought

- H2, then the buyer's official description in quotes, 13px/1.6, max 68ch, 3-line clamp with a
  `Read the full requirement` disclosure (44px).
- Key facts as a `<dl>` of label/value rows at 44px min, each with a citation.
- If a summary exists, label it `CivicSignal summary` and cite both the notice and the method.
  M1 does not auto-summarize.
- At 320, the label sits above the value.

### 3.7 Award and contract history

```
AWARD & CONTRACT HISTORY
● Awarded 12 Jan 2027                                              [6]
  Winner            As published: General Dynamics Mission Systems
  Value             $4.8M            Basis: award notice [6]
  Contract no.      W8476-123456/001

  Contract history   Connected · 2 contract records                [6]
  Money rule         We never add award notices, contract history and proactive disclosure. ▸
```

- Award value is 15px/700 tabular; the basis sentence sits directly under it at 11px, not in a
  footnote.
- No award: one sentence `No award recorded. Checked 4 Dec 2026, 09:12 ET. [5]`; no empty table.
- Award source unavailable: `Award records unavailable. The notice and amendments are still
  available.` Do not imply there is no award.
- Value conflict: `2 contract records disagree on the value. We show the award value and link
  both.` + `How we count money ▸`.
- Contract history not connected: a 13px note with a hollow dot and the citation; no table.
- FIN-16 is absent by construction. Do not render a proactive-disclosure row, a "private" label or
  a spend total.
- On an awarded chain this block moves above the timeline (order in UX §4.2); on an open RFP it
  stays after the requirement.
- **No recompete window in M1.** Do not render a recompete date, a recompete countdown or a
  `Recompete` rail row. If a retained record carries a contract end date, show
  `Contract ends {date}` with its citation; otherwise omit the line. A contract end date is not a
  recompete window.

### 3.8 Sources, coverage and citations

The proof surface. Three parts, in this order: freshness, data notes, numbered sources.

```
SOURCES & COVERAGE
● Stale · Data through 29 Nov 2026, 08:29 ET · Checked 4 Dec 2026, 09:12 ET   [5]
  121 hours old. More than 24 hours. Closing dates may have moved.

  TIME ZONE  The source does not state a time zone for the closing time.
             We show 14:00 exactly as published. [1]

  NOT OBSERVED IS NOT REMOVED
             If a later import omits this record, the page says "not observed".
             That does not mean DND removed it. [5]

  Observation   Observed in the 29 Nov import.
  Coverage      Partial — awards and contract history are not connected. ▸
  Sources (5)   CanadaBuys tender · CanadaBuys daily dataset · Open Government Licence

  [1] CanadaBuys — Tender notice, cb-123456789, original edition      [View source ↗]
      7 Nov 2026 · English and French · Used for: closing date, Who, award record
      https://canadabuys.canada.ca/...
```

- Freshness is a dot + word + dates. `Stale` is 13px/650, not 11px fine print; the reason sentence
  is 13px normal.
- Coverage table columns: Source · State · Observed · Cadence · Fields. On mobile it becomes one
  stacked block per source; no horizontal scroll.
- The source list is a numbered `<ol>`, full width, always open. It is the last block before the
  known-gap footer.
- Cite the licence line separately: `Open Government Licence – Canada` + version + attribution.

---

## 4. Citation system

### 4.1 Marker anatomy

```
Closing date   19 Dec 2026, 14:00 [4]
```

- Visible text: `[4]` in 11px/600, link colour `#176F75`, no superscript, baseline aligned with
  the value, 2px top offset. Not italic, not a pill.
- The hit area is 44 × 44px via an absolutely positioned `::after` (inset -14px -12px). The
  marker does not change the row height.
- Accessible name: `Citation 4: CanadaBuys tender notice, amendment 3, 28 November 2026`.
- Target: `<li id="c4">` in the source list. On `:target`, the row gets `--aqua-pale` and a
  1px `--ring` outline; `scroll-margin-block-start: 96px`.
- Keyboard: every marker is in tab order. Activating it moves focus to the source row
  (`tabindex="-1"`), not just the scroll position. `Back to closing date` returns focus.
- Print: markers print as `[4]`; URLs print in the source list.
- Hover: underline appears; no tooltip. The source row is the explanation.

### 4.2 What must carry a marker

| Fact | Marker on | Source row uses |
| --- | --- | --- |
| Closing / challenge date and time | the date, in the verdict and rail | the edition the date came from |
| Verdict | at the end of the verdict sentence | the edition + the coverage snapshot |
| Every timeline edition | node end | that edition |
| Every diff row | row end | the amendment that made the change |
| Every Who role | role row end | the notice field/organization record |
| Award date, value, contract number, contract end | value/row end | award notice or contract record |
| Coverage state, observed date, partial note | line end | acquisition receipt / dataset |
| Observation note | note end | dataset + import receipt |
| Time-zone note | note end | the edition that should have carried it |
| Requirement quote and facts | quote/fact end | the notice |

If a fact cannot be cited, it is not shown. The page has no uncited numbers, dates or organization
names. A withheld record shows the no-citation state, never a ghost row.

### 4.3 Numbered source row

Desktop grid: `32px minmax(0,1fr) auto`; row 1 source + id, row 2 metadata, row 3 URL.

```
[4]  CanadaBuys — Tender notice                               View source ↗
     cb-123456789 · Amendment 3 · 28 Nov 2026
     English and French · Used for: closing date, requirement, Who
     https://canadabuys.canada.ca/en/...
```

| Field | Spec |
| --- | --- |
| Number | 12px/700 tabular, 28px column; same number as the marker |
| Source | 13px/650 + an em dash + record type. Localized source label, not the raw source id |
| Record id | 12px mono, muted; never translated |
| Date | 12px tabular; the edition date, not the retrieval date (retrieval is in coverage) |
| Language | `English and French` / `English only` / `French only` → `Anglais et français` etc. This describes the source document, not the page |
| Used for | 12px muted; comma list of the visible facts; each is a back-link |
| URL | 11.5px mono, `overflow-wrap: anywhere`, visible in full or truncated at 80ch with the full URL in the link title. Do not hide it behind an icon-only link |
| Retrieval | 12px: `Retrieved 4 Dec 2026, 09:12 ET` only where it differs from the edition date |
| Language of the page | The source row's `Language` is about the cited document; the page itself is FR or EN |

Sources are ordered by first appearance in the reading order, not alphabetically. The list is
inline at 320 and 1440. `Sources (5)` at the top is a jump link, not a disclosure.

### 4.4 Citation anchors and forwarded URLs

- Canonical: `/{lang}/procurement/{buyer}/{chainId}#c4`; the record is public and the anchor
  resolves signed out.
- The cited amendment is highlighted in the timeline (aqua-pale row + 2px ring), and the page does
  not auto-scroll past it on first paint.
- The forwarded URL carries no token. `?lang=fr#c4` must keep the language and the anchor.
- A merged record 301s to the canonical chain and preserves the mapping; a withdrawn record still
  resolves with its state.
- The citation block includes the exact amendment, field, date and URL so the recipient can forward
  it again.

---

## 5. First-class data notes

### 5.1 Not observed is not removed

Where it appears: **Sources & coverage**, immediately under the freshness row, before the coverage
table; and as a state on any list/watch row whose chain is not observed.

```
NOT OBSERVED IS NOT REMOVED
If a later import omits this record, the page says "not observed".
That does not mean DND removed it.                                  [5]
```

- 13px/1.55, ink, max 58ch, label 10.5px uppercase muted. Not 11px, not muted-only, not in a
  disclosure.
- When the current state is `not-observed-in-import`, the observation row becomes the lead:
  `Observation  Not observed in the 4 Dec import.` with a warning dot and the same sentence. The
  verdict only gains `(as of 29 Nov)` if a cited date is affected; it does not become "removed".
- `Removed` / `Withdrawn` appears only when the publisher's own record says so. The visual
  difference is the word and the verdict, not a red bar.

### 5.2 The source does not state a time zone

Where it appears: the verdict band, the Act-by rail row, and Sources & coverage.

```
● Yes — closes 19 Dec 2026, 14:00 (as of 29 Nov). 15 days left. [1]
  Closing time is shown as published. The source does not state a time zone.
```

- The time is formatted as published: `14:00` (EN) / `14 h` (FR). Never append `ET`, `EST` or
  `local`.
- The note is 12.5px ink (not muted), directly under the verdict, with citation [1]; in the rail,
  the `Time zone` row reads `Not stated by the source` in 12px ink.
- `Add deadline to calendar` uses a floating time with the published time and a note
  `Time zone not stated`, never a guessed zone.
- The coverage block repeats it as a 13px note, so a reader who lands on Sources sees it too.
- If a source later adds a zone, the note is replaced by the zone and the citation; the visual slot
  stays.

### 5.3 Stale vs failed ingest

Two different states, two different treatments. This is a correction to UX §3.5, which disables
`Reviewed` on "stale".

| State | Header | `Reviewed` | Baseline |
| --- | --- | --- | --- |
| **Stale** — snapshot older than 24h, last check succeeded | `Stale · Data through 29 Nov · Checked 4 Dec 09:12` + reason sentence | Enabled | Advances; the confirmation says `Reviewed at 4 Dec, 09:12 ET. Data through 29 Nov.` |
| **Ingest failed** — the last successful check is old and retry is pending | `Watch may be out of date. Last successful check 3 Dec, 18:00 ET.` + `Retry` | Disabled, with the reason `Can't mark reviewed while the watch is out of date.` | Does not advance; unread count unchanged |

The distinction is visible in words, not only in the dot. A stale page is usable; a failed feed is
not silently markable as read.

---

## 6. Watch view — default home after sign-in

### 6.1 Layout

- 1180px max, same shell. Main ledger 800px; right rail 280px at >= 1024px.
- Rail: `Your watch` (DND organization + 4 pursuits), `Coverage` (state, checked, what counts), `Baseline`
  (last reviewed). This rail is informational only; no settings in M1.
- At 320: single column; rail becomes a footer block after the ledger.

### 6.2 Header

```
Since your last visit                                      [Reviewed]
Since 1 Dec 2026, 09:12 ET · 3 unread · Last checked 4 Dec 2026, 09:12 ET
```

- H1 1.5rem/700. `3 unread` is text at 13px/650; no bubble.
- `Reviewed` is a 44px outline button, right aligned; at 320 it moves below the subline, full width
  or 44px high.
- After review: subline `Reviewed at 4 Dec 2026, 09:12 ET. The next change starts a new baseline.`
  + `Undo` text link 44px; count `0 unread` or omitted. Inline strip, not a toast.
- Stale line under the header: warning dot + `Stale · Data through 29 Nov 2026` + `Why`. If ingest
  failed, `Watch may be out of date.` + `Retry`, and `Reviewed` is disabled with a visible reason.

### 6.3 Ledger groups

| Group | Contents | Order | Count |
| --- | --- | --- | --- |
| `NEEDS ACTION TODAY` | pursuit watch: closing or ACAN challenge open today | soonest deadline first | `· 2` |
| `THIS WEEK` | organization watch: new, changed, planned, ACAN, awarded from the last 7 days | action date, then changed date | `· 4` |

There is no recompete group in M1. Recompete windows are deferred until contract end dates are retained; a contract end date, when present, is a row in the award block, not a watch date.

Group head is the existing `.feed-group-head`: 11px uppercase muted label, count right, 1px rule
under. Gap between groups 24px.

### 6.4 Ledger row

```
● DND · Cloud Based Command and Control (CBC2)                       New
  Closing moved to 19 Dec 2026 (+7 days). Act by 19 Dec. [4]     Act by 19 Dec · 15 days
```

| Property | Desktop | 320 |
| --- | --- | --- |
| Height | 72px (grows with FR; `min-block-size`) | 88px |
| Grid | `4px minmax(0,1fr) auto` | `4px minmax(0,1fr)`; action moves under line 2 |
| Unread dot | 4px at the far left, aligned to line 1 | same |
| Buyer | 11px/650 muted + `·` then title | same |
| Title | 15px/650, 1 line | 2 lines |
| `New` | 10.5px uppercase, 600, letterspacing .08em, muted; +dot redundant | same |
| Line 2 | action sentence 12px, citation at end | 12px, wraps, citation stays at the end |
| Right | `Act by 19 Dec` 13px/700 + `15 days` 11px; urgent word in warning text. **Empty for `No`** | line 3: `Act by 19 Dec · 15 days`; **empty for `No`** |
| Hover | background `--aqua-pale` only | n/a |
| Watched flag | 4px primary dot between unread and title; only for watched | same |
| No value | Never show value, stage or excerpt | same |

Action variants are `Act by`, `Challenge by`, `No action — awarded`, `No action — closed`,
`Act with caution — verify`. Do not add a `Recompete` variant in M1.

For a `No` item (closed, awarded or cancelled), the row line is
`No action — closed 16 Jun 2026.` / `No action — awarded 12 Jan 2027.` / `No action — cancelled
17 Nov 2026.` The **right column is empty**: no `Act by`, no relative days, no date. The event
label (`Changed`, `Awarded`) and the row stay in the group. Only `Yes`, `Act with caution` and
`Not yet` rows may show an action date. The action date is the boldest text after the title only
when it exists.

Row link: title is the link; whole row is clickable via a stretched pseudo-element, but the `⋯`
menu (if any) sits above it. Accessible name includes the title, the action sentence and, when one exists, the action date. A `No` row has no action date.

### 6.5 Reviewed behaviour

- Opening a row marks it read; the dot and `New` disappear; the count decrements; the row stays in
  place (no reorder while reading).
- `Reviewed` marks the `Since your last visit` ledger reviewed, sets the baseline to now, clears
  the count, and does not delete `This week`.
- Confirmation is visible text under the header, with `Undo` for 10 seconds. `aria-live="polite"`
  announces `Reviewed. 0 unread.` Focus stays on `Reviewed`, which becomes `Reviewed ✓` for the
  session? No — the button becomes disabled with `Reviewed at 09:12` as text. Do not leave a dead
  control unnamed.
- A new change while the tab is open: a 44px strip `1 new change · just now` at the top; the row
  is inserted with `New`; count +1; `aria-live="polite"`; no auto-scroll; if the user is scrolled,
  the strip stays visible until reviewed.
- First visit: `Your watch starts here.` + `Reviewed sets the baseline.` + `Follow DND` /
  `Watch a pursuit` (gated).
- No changes: `No changes since you reviewed at 4 Dec 2026, 09:12 ET.` + the `This week` ledger.
- No follows: `You're not watching anything yet.` + the two follow actions; no dead rows.

### 6.6 Density discipline

The watch is a ledger, not a feed of cards. Every row is a 72/88px hairline row. No avatars, no
summaries, no value, no stage, no "2h ago" without a date source. The visible scan targets are the
title, the `New` marker, the action sentence and the action date. Nothing else earns a line.

---

## 7. Bilingual surface

### 7.1 The rule

Every visible string comes from the read model or a locale dictionary keyed by a stable key —
never from a concatenated English sentence. **No component may read `.en` directly**, including
`roleLabel()`, note fields, coverage labels, award copy and the timeline title. The route passes
`lang` and the resolved localized strings; the components render them.

### 7.2 Labels and copy

| Key | EN | FR |
| --- | --- | --- |
| `publicRecord` | Public record | Fiche publique |
| `backToAll` | All DND notices | Tous les avis du MDN |
| `canIStillAct` | Can I still act? | Puis-je encore agir ? |
| `yes` | Yes | Oui |
| `no` | No | Non |
| `notYet` | Not yet | Pas encore |
| `caution` | Act with caution | Agissez avec prudence |
| `noAction` | No action | Aucune action |
| `closing` | Closing | Clôture |
| `challenge` | Challenge | Contestation |
| `actBy` | Act by | À traiter avant le |
| `daysLeft` | {n} days left | {n} jours restants |
| `whatChanged` | What changed | Ce qui a changé |
| `amendment` | Amendment | Modification |
| `amendments` | Amendments | Modifications |
| `published` | Published | Publié |
| `changed` | Changed | Modifié |
| `viewAllAmendments` | View all {n} amendments | Voir les {n} modifications |
| `howWeClassify` | How we classify changes | Comment nous classons les changements |
| `bidCritical` | Bid-critical | Déterminant pour la soumission |
| `otherChange` | Other change | Autre changement |
| `before` | Before | Avant |
| `after` | After | Après |
| `compare` | Compare | Comparer |
| `showChangesOnly` | Show changes only | Afficher seulement les changements |
| `showFullText` | Show full text | Afficher le texte complet |
| `buyer` | Buyer | Acheteur |
| `contractingAuthority` | Contracting authority | Autorité contractante |
| `endUser` | End user | Utilisateur final |
| `who` | Who | Qui |
| `notStated` | Not stated in the notice | Non indiqué dans l'avis |
| `issuerConflict` | Issuer conflict | Conflit d'émetteur |
| `whatIsBought` | What is being bought | Ce qui est acheté |
| `readFullRequirement` | Read the full requirement | Lire l'exigence complète |
| `awardHistory` | Award & contract history | Attribution et historique du contrat |
| `awarded` | Awarded | Attribué |
| `noAward` | No award recorded | Aucune attribution consignée |
| `valueBasis` | Value basis | Base de la valeur |
| `contractHistory` | Contract history | Historique du contrat |
| `connected` | Connected | Relié |
| `notConnected` | Not connected | Non relié |
| `sourcesCoverage` | Sources & coverage | Sources et couverture |
| `dataThrough` | Data through | Données au |
| `lastChecked` | Checked | Vérifié |
| `stale` | Stale | Périmé |
| `current` | Current | À jour |
| `partial` | Partial | Partiel |
| `hoursOld` | {n} hours old | {n} heures |
| `timeZone` | Time zone | Fuseau horaire |
| `timeZoneNote` | The source does not state a time zone. We show the time as published. | La source n'indique pas de fuseau horaire. Nous affichons l'heure telle que publiée. |
| `notObserved` | Not observed is not removed | Non observé ne signifie pas retiré |
| `notObservedNote` | If a later import omits this record, the page says "not observed". That does not mean DND removed it. | Si une importation ultérieure omet cette fiche, la page indique « non observé ». Cela ne signifie pas que le MDN l'a retirée. |
| `source` | Source | Source |
| `record` | Record | Document |
| `observed` | Observed | Observé |
| `language` | Language | Langue |
| `englishFrench` | English and French | Anglais et français |
| `englishOnly` | English only | Anglais seulement |
| `usedFor` | Used for | Utilisé pour |
| `viewSource` | View source | Voir la source |
| `retrieved` | Retrieved | Récupéré le |
| `ourRecord` | Our record | Notre fiche |
| `publisher` | Publisher | Éditeur |
| `watchThis` | Watch this pursuit | Suivre cette poursuite |
| `watching` | Watching | Suivi |
| `openOfficial` | Open official notice | Ouvrir l'avis officiel |
| `copyCitation` | Copy citation | Copier la citation |
| `addDeadline` | Add deadline to calendar | Ajouter l'échéance au calendrier |
| `sinceLastVisit` | Since your last visit | Depuis votre dernière visite |
| `reviewed` | Reviewed | Examiné |
| `needsActionToday` | Needs action today | À traiter aujourd'hui |
| `thisWeek` | This week | Cette semaine |
| `new` | New | Nouveau |
| `unread` | {n} unread | {n} non lus |
| `noChangesSince` | No changes since you reviewed at {time}. | Aucun changement depuis votre examen du {time}. |
| `watchStartsHere` | Your watch starts here. | Votre veille commence ici. |
| `watchOutOfDate` | Watch may be out of date. | La veille peut être périmée. |
| `retry` | Retry | Réessayer |
| `knownGap` | M1 monitors and briefs. It does not explain why DND is buying. The cited reason layer is M2. | La version M1 surveille et prépare des briefings. Elle n'explique pas pourquoi le MDN achète. La couche de raisons citées est la M2. |

Dates: `19 Dec 2026` / `19 déc. 2026`; `14:00` / `14 h`; `4 Dec 2026, 09:12 ET` /
`4 déc. 2026, 9 h 12 HE` (system check times only; source times have no zone). Use `<time
datetime>` and one formatter per locale. Never hand-concatenate `day + ' ' + month`.

Number and money: `$4.8M` / `4,8 M $` (or spell out in the basis line); `+7 days` / `+7 jours`;
`2 paragraphs changed` / `2 paragraphes modifiés`; `41 words added, 12 removed` /
`41 mots ajoutés, 12 retirés`. Use `Intl.NumberFormat('fr-CA')`, decimal comma.

Organization names: use the published French name and abbreviation on FR. `DND`→`MDN`,
`PSPC`→`SPAC`, `RCAF`→`ARC`. Do not translate `CanadaBuys`, record ids, contract numbers,
amendment numbers or URLs. If a French name is missing, render the English name with `lang="en"`
and no apology.

### 7.3 Text expansion — cases that must be designed

| Element | EN | FR | Growth | Rule |
| --- | --- | --- | --- | --- |
| Verdict | `Yes — closes 19 Dec 2026, 14:00 (as of 29 Nov). 15 days left.` | `Oui — clôture le 19 déc. 2026, 14 h (au 29 nov.). 15 jours restants.` | +12% | max 54ch; allow 3 lines at 320; no clamp |
| Caution verdict | `Act with caution — diff unavailable.` | `Agissez avec prudence — différence indisponible.` | +34% | allow 2 lines; the caveat sentence goes below |
| Primary action | `Watch this pursuit` | `Suivre cette poursuite` | +17% | button grows; at 320 stack with 8px gap |
| Secondary action | `Open official notice` | `Ouvrir l'avis officiel` | +20% | 44px min; no truncation |
| Rail label | `Contracting authority` | `Autorité contractante` | +25% | wrap to 2 lines, 10.5px; value stays aligned |
| Watch action line | `Closing moved to 19 Dec (+7 days). Act by 19 Dec.` | `Clôture reportée au 19 déc. (+7 jours). À traiter avant le 19 déc.` | +20% | row grows from 72 to 88/104; no ellipsis |
| No-action row | `No action — awarded 12 Jan` | `Aucune action — attribué le 12 janv.` | +22% | right column may wrap to 2 lines |
| Source metadata | `English and French` | `Anglais et français` | +18% | wrap; `·` separators become line breaks at 320 |
| Uppercase group | `NEEDS ACTION TODAY` | `À TRAITER AUJOURD'HUI` | +21% | 11px; allow wrap at 320; count stays on the same line if it fits, else its own line |
| Data note | `Not observed is not removed` | `Non observé ne signifie pas retiré` | +33% | label wraps, no clamp |
| Footer gap | `M1 monitors and briefs...` | `La version M1 surveille...` | +15% | 12px, max 72ch |

Rules for both languages:

- `min-block-size`, never fixed `block-size`, on any row containing prose (watch rows, timeline
  nodes, diff rows, source rows).
- `line-clamp` only on the H1 (2 desktop / 3 mobile) and watch/list titles (1 desktop / 2 mobile).
  Never clamp the action sentence, verdict, time-zone note, data notes, or file names.
- No `white-space: nowrap` on a whole row. Dates and citations may be nowrap individually.
- Buttons wrap their label; they do not shrink below 44px or truncate.
- Uppercase labels keep `.06em` tracking in both languages; accented capitals are not a reason to
  lower contrast.
- The FR page is tested at the same widths and at 200% zoom. If a string does not fit, the row
  grows; the layout does not clip.

---

## 8. Component composition

### 8.1 Reused

| House component / class | Reused for | Note |
| --- | --- | --- |
| `CivicSignalShell` / `AppShell` (`app-shell.tsx`) | header, brand lockup, nav, locale link, skip link | no new shell |
| `Button` (`button.tsx`) | Watch, Reviewed, Retry, Compare, dialog actions | 44px min at this surface |
| `AlertDialog` / `policy-reader-sheet` focus pattern | watch gate | `showModal`, Escape, return focus, `Not now` first |
| `DescriptionList` (`description-list.tsx`) | requirement facts, source metadata, Act-by rail | label/value rows, no new table |
| `Table` (`table.tsx`) | coverage table | only at >= 768; stacked below |
| `Empty` (`empty.tsx`) | no award, no changes, no follows | copy from §7 |
| `.watch-state` (6px dot) | verdict, status, coverage, award state | extend `data-state` values; keep the primitive |
| `.feed-flag-dot` (4px) | unread, watched | no new dot size |
| `.feed-row` geometry | watch/list rows | 64/88 → 72/88 via `--proc-row` |
| `.feed-group-head` | group headings | uppercase label + count + rule |
| `.feed-coverage` | coverage disclosure | `▸` / `▾`, 44px summary |
| `.feed-meta-*` truncation pattern | list/watch meta | full/short spans, no layout jump |
| `--aqua-pale` row wash | targeted citation, hover, selected | one meaning each; hover is not selection |
| `policy-brief-choice` checkbox row | brief selection (list) | not on the chain |

### 8.2 New

| Component | Responsibility | CSS prefix |
| --- | --- | --- |
| `ProcurementMetaRow` | back link, public record, stale marker, language | `proc-meta` |
| `ActionVerdict` | dot + verdict + as-of + time-zone note + 3 actions | `proc-verdict` |
| `ChangePanel` | eyebrow, amendment meta, action sentence, rows, footer | `proc-change` |
| `FieldDiffRow` | label, criticality, before/after, delta, citation | `proc-diff` |
| `TextDiff` | `<del>`/`<ins>` gutter, toggles | `proc-textdiff` |
| `ProvenanceTag` | shape + word | `proc-prov` |
| `AmendmentTimeline` | `<ol>`, nodes, disclosure, citation | `proc-timeline` |
| `WhoBlock` (rewrite) | 3 labelled, cited roles; conflict | `proc-who` |
| `AwardCard` (rewrite of `AwardHistoryView`) | award rows, basis, contract state | `proc-award` |
| `CoverageBlock` (rewrite) | freshness, data notes, coverage table | `proc-coverage` |
| `CitationMarker` | visible `[n]`, 44px hit, focus target | `proc-cite` |
| `SourceList` / `SourceRow` | numbered source, language, used-for, URL | `proc-sources` |
| `WatchLedger` / `WatchGroup` / `WatchRow` | default home, unread, action date | `proc-watch` |
| `ReviewedControl` | Reviewed, confirmation, Undo, disabled reason | `proc-reviewed` |
| `DataNote` | time zone, not-observed, coverage reason | `proc-note` |
| `StickyActBy` | 320 act-by bar after the verdict | `proc-sticky` |

Do not add a second button style, a second dot, a second card, or a second status vocabulary.

---

## 9. Accessibility and resilience

### 9.1 Keyboard path — chain

1. Skip link.
2. Back to list.
3. Language toggle.
4. `Watch this pursuit` → gate dialog (focus `Not now`).
5. `Open official notice`.
6. `Copy citation`.
7. Section jump nav: Action · Changes · Amendments · Who · Requirement · Award · Sources. Each
   moves focus to the `<h2 tabindex="-1">`, not just the scroll.
8. Verdict (read-only) and its citation.
9. Change panel: `Compare` buttons, citation markers.
10. Timeline disclosures.
11. Who citations, requirement disclosure, award links.
12. Source list; each row is a focus target when reached by a citation.
13. Known-gap footer.

- Visible focus: 2px `--ring`, 2px offset, on every interactive element including citation
  markers and timeline dots (the whole node row is the control).
- `aria-expanded` on `Compare` and timeline disclosures; `aria-controls` to the region.
- Citation markers have full accessible names; the visible `[4]` is not the only label.
- The verdict has an sr-only complete sentence with the citation: `Yes. Closes 19 December 2026 at
  2 p.m. The source does not state a time zone. Fifteen days left. Citation 1.`
- Diff rows are a `<dl>`: `<dt>` field, `<dd>` before/after; sr-only `Before`/`After`; the
  arrow and delta glyphs are `aria-hidden`.
- No `aria-live` for the static diff. `aria-live="polite"` only for a new amendment while open,
  Reviewed confirmation and watch insertion.

### 9.2 200% zoom

- Effective viewport at 1440 is 720: single column, no rail, no horizontal scroll.
- Sticky rail and sticky act-by bar turn off at `max-height: 36rem` or with
  `prefers-reduced-motion`; the bar becomes a static row.
- No text in a fixed-height box. Watch rows, diff rows and source rows use `min-block-size`.
- The coverage table stacks at < 768; it never scrolls sideways.
- The H1 clamp stops at 2rem; at 200% it renders 2rem, not 4rem.

### 9.3 Targets, contrast, colour

- Every interactive target >= 44 × 44 CSS px: buttons, links in rows, citation markers (via
  pseudo-element), disclosure summaries, `⋯`, `Reviewed`, language toggle.
- Contrast: all text pairs in §1.1 pass 4.5:1; focus and borders pass 3:1. Do not use
  `--muted-foreground` below 12px on `--surface` for anything a user must read (note: 5.93:1 is
  fine, but size still matters).
- No colour-only meaning: every state dot has a word; every diff has a sign and a verb; every
  provenance has a shape and a word; every unread has `New`; every citation has a number.
- `prefers-reduced-motion`: no row insertion animation; the new-change strip appears in place.
- Dark mode is not in M1. Do not ship a half-mapped dark surface.

### 9.4 No horizontal scroll

- 320 and 1440 are screenshot-tested with `document.documentElement.scrollWidth <= clientWidth`.
- Long URLs, contract numbers and record ids use `overflow-wrap: anywhere` and `min-width: 0` on
  their grid track.
- The coverage table and the diff grid are the two risk points; both stack at < 768.
- `time` may be nowrap; the line around it may wrap.

---

## 10. State inventory (visual)

| State | Where | Visual |
| --- | --- | --- |
| Open / actionable | verdict, rows | success dot + `Yes`; action date bold |
| Urgent ≤ 7 days | verdict, rows | warning dot + `3 days left` bold; no red fill |
| ACAN challenge | verdict, rows | success dot + `Challenge by 12 Dec`; kicker says `ACAN` |
| No action (awarded/closed) | verdict, rows | hollow/muted dot + `No` / `No action`; date still present |
| Withdrawn | verdict, banner | destructive dot + `No — withdrawn 3 Dec`; replacement row if any |
| Amendment arrived | change panel | warning dot + sentence + official link; no fake diff |
| Diff unavailable | change panel | warning dot + sentence + official link; no rows |
| Stale | meta, coverage, verdict | warning dot + `Stale` + dates; verdict appends `(as of …)` |
| Ingest failed | watch header | warning line + `Retry`; `Reviewed` disabled with reason |
| Partial coverage | coverage, list header | warning dot + `Partial` + what is missing; expandable table |
| Not observed | coverage | 13px data note + observation row; verdict unchanged unless a date is affected |
| No citation | row withheld / record | no ghost row; footer count + no-citation page |
| Issuer conflict | Who | both values + `Issuer conflict` text tag + caveat |
| Possible duplicate | meta | text tag + link to the other record; verdict appends caveat |
| Loading | list/watch/chain | skeleton rows at 72/88, `aria-busy`, filters live; no full-page spinner |
| Empty | list/watch | copy from §7 + one action; not a blank page |

---

## 11. Implementation notes for the EM

1. **Kill the hardcoded `.en`.** `roleLabel()` becomes `role.label[lang]`; every `summary.en`,
   `note.en`, `label.en`, `title.en` call takes `lang`. Add a lint/test that fails on `.en` in
   `services/home/app/procurement-*.tsx` and `routes/procurement-*.tsx`. This is the cheapest
   bilingual gate.
2. **Add the citation map to the read model.** The page already has `citations[]`; derive a stable
   `citeNumber(citation)` by first visible use: verdict/date → timeline → Who → award → coverage.
   Pass `sources: Array<{ n, sourceLabel, recordId, date, languages, usedFor, url, retrievedAt }>`
   to the page. Do not number by array index at render time; forwarded `#c4` must stay stable.
3. **Add `#c{n}` anchors and `scroll-margin-block-start`.** The source row is a focus target.
4. **CSS lives in one new file** `services/home/app/procurement.css`, imported once from
   `app.css`; prefix every class `proc-`. No inline styles except the diff gutter glyph.
5. **Remove the raw enum render** at `procurement-chain.tsx:66` (`{coverage.state}` and
   `{coverage.asOf}`); use the formatter and the localized label.
6. **Timeline is `<ol>`; diff rows are `<dl>`.** Do not fake a table.
7. **Order:** verdict, change, timeline, Who, requirement, award, sources in the DOM. Use grid
   placement for the rail; do not use `order`.
8. **Do not add** a reason block, a spend total, a FIN-16 row, a status pill, a second status dot,
   a dark theme, or a mobile citation sheet.
9. **Fixture states to render:** open with diff, ACAN challenge, awarded, withdrawn,
   amendment arrived, diff unavailable, stale, ingest failed, not observed, no citation, conflict,
   partial coverage, FR for each of the first three.
10. **Screenshot gate:** 1440 × 900 and 320 × 568, EN and FR, for the chain and the watch.

---

## 12. Review of the current chain page — top five visual problems

Evidence: `services/home/app/routes/procurement-record.tsx`,
`services/home/app/procurement-chain.tsx`; `services/home/app/app.css` contains **zero**
`.procurement-` rules.

| # | Problem | Why it fails | Fix |
| --- | --- | --- | --- |
| 1 | **The page has no layout.** The `procurement-*` classes have no CSS, so the record renders as browser-default full-width paragraphs and headings: no measure, no grid, no rail, no vertical rhythm, no 320 layout. | At 1440 the text runs ~1400px; at 320 there is no hierarchy and the verdict competes with body copy. The product reads as an unstyled debug page. | Implement §2: 1180px page, 804/320 grid, 68ch measure, 32px section rhythm, the single-column 320 layout, and the sticky-off rules. Put the rules in `procurement.css`, not inline. |
| 2 | **The verdict is not a verdict.** It is a `<strong>` inside a `<p>`: no dot, no date, no time zone, no relative days, no actions, no citation. The first thing on the page is visually indistinguishable from a paragraph. | The product's whole claim is "can I still act"; the answer has no visual weight and cannot be scanned. A forwarded reader has to read the sentence to find the date. | §3.2: the surface band, 6px dot + word, 18–22px verdict, absolute date and as-of, the time-zone note, the three actions, and the citation. |
| 3 | **The change block and timeline are duplicated and unstructured.** The latest change is a summary line plus one `before → after` paragraph; the timeline is a raw `<ol>` of `date · number · titleEn` strings with no consequence, no diff, no provenance, no citation. | The change evidence — the reason the product exists — has less structure than the Who block and cannot be compared field by field. `titleEn` also breaks FR. | §3.3–§3.4: the change panel with the action sentence, three-row field diff, criticality dots, deltas, provenance shapes and citations; the timeline with nodes, consequences, disclosures and citations. |
| 4 | **Who is in the wrong place and is not really three roles.** The block sits between the change and the timeline, splitting the change-first story; the `<dl>` has labels but the values are unlabelled inline spans, no citations, and the conflict sentence is a separate English paragraph. | It interrupts the primary content and does not prove the three-role claim. A DFO/DND conflict is a text afterthought. | Move Who to the rail (DOM after timeline); three labelled rows with citations; conflict values on separate lines with the `Issuer conflict` tag and the caveat; localized labels and names. §3.5. |
| 5 | **The page is English-only and uncited.** `roleLabel` returns `.en`; headings, award copy, coverage notes and the conflict sentence are hardcoded English; the coverage block prints raw enum tokens and ISO timestamps; there is not a single citation marker or source row. | The FR route silently lies about being French, and every number, date and role is unproven. The trust surface is a `<details>` of URLs with no mapping to the facts. | §4 and §7: a citation system with markers and a numbered source list; localized labels, notes, dates, org names and states; formatted coverage; the time-zone and not-observed notes as first-class content. |

A sixth, smaller issue worth fixing in the same pass: the page has no `lang`-aware date
formatting and prints `2026-11-29T08:29:06Z` verbatim. Fix it with the shared formatter, not a
second one.

---

## 13. Three visual acceptance checks for M1

### Check 1 — The change is above the fold, at both widths

Render the open-RFP fixture with a diff at 1440 × 900 and 320 × 568, EN and FR.

Pass:
- At 1440, the verdict, its date, the time-zone note, the change action sentence and at least two
  diff rows are fully above 900px. The first timeline node begins above the fold.
- At 320, the verdict and at least one diff row are fully above 568px; the action date is not
  truncated; the actions are both visible.
- At both widths, no element that carries the verdict or the change sentence is inside a
  `<details>` or clipped by `overflow: hidden`. `document.scrollingElement.scrollWidth ===
  clientWidth`.
- Method: Playwright/Chrome screenshots plus `getBoundingClientRect().bottom < 900/568` assertions
  on `[data-proc-verdict]`, `[data-proc-change]`, `[data-proc-diff-row]` (>= 2 desktop, >= 1
  mobile). Kill: any diff row below the fold at 1440, or a verdict below 568 at 320.

### Check 2 — Bilingual, legible, and reachable with one input

Render every M1 state in EN and FR at 1440 and 320.

Pass:
- FR pages contain no English UI string from the §7 dictionary; `<html lang="fr">`; every visible
  date is `19 déc. 2026` and every French org is `MDN/SPAC/ARC` where the source has a French name.
- No text is clipped in FR: every row grows; the H1 is <= 3 lines at 320; the verdict, watch action
  line and data note are fully visible; no `text-overflow: ellipsis` on them.
- Every state dot, diff delta, provenance glyph and unread marker is accompanied by visible words
  in the same block (DOM assertion: each `[data-dot]` has a sibling text node or label).
- Every interactive element has a rendered box of at least 44 × 44 CSS px (including citation
  markers, tested with `getBoundingClientRect` on the hit area) and a visible 2px focus ring when
  focused by keyboard. Tab order follows the §9.1 path; no focus trap outside the gate dialog.
- All text contrast >= 4.5:1 and focus/borders >= 3:1 against their actual background, measured
  from computed styles.
- Method: screenshot diff + DOM assertions + a keyboard walk at 200% zoom. Kill: one untranslated
  string on FR, one clipped string, one 32px target, one colour-only marker, or horizontal scroll.

### Check 3 — Every claim shows its citation, and the two honesty notes are visible

Use the open-RFP fixture and the not-observed fixture.

Pass:
- Every visible date, value, role, amendment and award fact has a citation marker in the same row
  or block, and every marker resolves to a source row with source, record id, date, language and
  URL. Count: 0 visible facts without a marker.
- The numbered source list is inline (not inside `<details>`) at 320 and 1440; the source count in
  the jump link equals the list length; `#c4` opens signed out, highlights the source row and
  moves focus to it.
- The time-zone note is visible at 12.5px or larger in the verdict and the coverage block; the
  closing time is never given a zone. The not-observed note is visible at 13px in coverage and the
  observation state is a word, not a colour.
- The diff-unavailable fixture renders the caution verdict, the official link and the note, and
  **zero** field rows; no invented before/after values.
- Method: DOM/source-map assertion over the rendered page plus two manual reads (signed out,
  forwarded `#c4`). Kill: any uncited fact, a collapsed source list, a guessed time zone, or a
  fabricated diff row.

---

## 14. Deliberate deviations from UX-MILESTONE-1

| UX M1 said | This spec | Why |
| --- | --- | --- |
| Mobile shows a compact Who line and the full block behind a `Who` disclosure | Full three labelled rows below the verdict on mobile; no disclosure | Hiding the contracting authority hides where to submit; the three-role claim is the product's trust differentiator |
| Mobile sources sheet opened by `Sources (12)` | Inline numbered source list; `Sources (5)` is a jump link | A citation you must open is a footnote; the forwarded citation is a primary entry |
| `Reviewed` disabled when the watch is stale | Disabled only when ingest failed; stale shows a warning but stays reviewable | The 29 Nov snapshot is stale by design; a stale-but-successful check should not block the daily baseline |
| Verdict shows `14:00 ET` | `14:00` + "source does not state a time zone" | The source does not state a zone; asserting ET is an invented fact |
| Timeline on desktop 56px, mobile 64px | Kept; latest node expands | No conflict |

If the PM prefers the UX wording, the visual slots do not change; only the copy and the disclosure
do.

---

## 15. Mockup

`docs/design/mockups/2026-12-04/`:

- `chain.html` — open-RFP chain page, stale snapshot, EN and `?lang=fr`.
- `watch.html` — watch view default home, 3 unread, EN and `?lang=fr`.
- `chain-1440.png`, `chain-320.png`, `watch-1440.png`, `watch-320.png` — the design mockup.
- `chain-1440-fr.png`, `chain-320-fr.png` — expansion evidence.
- `chain-implemented-1440.png`, `chain-implemented-320.png` — the production
  `ProcurementRecordPage` rendered from the retained fixture, EN and FR, plus fold variants.
- `watch-implemented-1440.png`, `watch-implemented-320.png` — the production
  `ProcurementWatchPage` rendered from a design `WatchView`, EN and FR.
- `README.md` — what is real, what is illustrative, how the screenshots were taken.

The mockup uses the house tokens and component shapes, not production code. It is a design target,
not an implementation.

---

## 16. Public front door and public brief (slice 3, 2026-12-09)

The two anonymous surfaces: `/procurement` (the front door) and `/:lang/brief/:briefId`
(the forwarded brief). Both are public, both use `CivicSignalShell`, and both follow the
standing frontend standard (Suspense loaders, critical data awaited, secondary data
streamed).

### 16.1 Front door behaviour

`/procurement` is now a browsable list of the procurement read model, not only a
solicitation lookup. The lookup stays on the same URL as a utility.

| Param | Meaning | Default / fallback |
| --- | --- | --- |
| `q` | Case-insensitive substring of the stored title or solicitation number | absent = no text filter |
| `organization` | An organization id the stored chains name (`org:pspc`), fed by `listProcurementOrganizations` | absent = all organizations |
| `sort` | `active`, `closing` or `changed` | `active`; an unknown value falls back to `active` |
| `page` | 1-based page, 25 rows per page | 1; a non-number or < 1 falls back to 1 |
| `lang` | `fr` renders French | English |
| `solicitation` | Lookup utility: a matching number redirects to its record; an unknown one shows an alert above the list | no lookup |
| `intent`, `returnTo`, `workspaceId` | The signed-in gate, unchanged: watch/brief links still perform their action or land in the workspace view | no gate |

Back-compatibility: the lookup URL shape, the French `?lang=fr`, the intent values and
`returnTo` all keep their previous meaning. The only change is that a bare request now
renders the list (and an unknown solicitation no longer replaces the page).

The organization filter is data, never a hardcoded department: options are the
organizations the stored chains actually name, unresolved placeholders excluded,
most chains first (the same list the workspace watch uses).

### 16.2 Sort definitions

The store keeps its historical order when no sort is asked, so existing workspace
callers do not move. The front door asks for one explicitly.

| Sort | Order | Why |
| --- | --- | --- |
| `active` (default) | currently open (`open`/`closing-soon`) first, then `planned`, then the rest; most recently updated first within a group | The front door's job is "what is live now"; a closing date alone would bury planned notices and put long-closed rows first |
| `closing` | soonest closing date first, undated rows last; stage rank and update time break ties | The reader who is chasing a deadline wants the nearest date, not the most recently touched row |
| `changed` | most recently changed first (`latestChange.changedAt`), then most recently updated | "What moved" is the product's change-first promise |

`active` is the default because it is the most useful anonymous entry: it answers
"what can I act on" before "what is newest". `closing` is one click away for a deadline
reader, and the URL keeps the choice (`?sort=closing`).

### 16.3 Suspense split

| Page | Critical (awaited in the loader) | Deferred (object of promise keys, rendered with `Await`) |
| --- | --- | --- |
| Front door | the page of records, total, next offset, active filters, the solicitation lookup outcome | `deferred.organizations` — the organization choices that fill one select |
| Public brief | the brief row (header, chains, citations, sources), validated against the FIN-16 boundary | `deferred.catalogue` — the materialisation pointer for the footer's catalogue date |

Both deferred blocks have a real fallback and an error UI:

- Front door: a labelled, disabled select saying organizations are loading (the active
  filter is kept in a hidden input so submitting cannot drop it), and on rejection a
  `role="alert"` line with a reload link while the search stays usable.
- Brief: a loading line for the catalogue date and a `role="alert"` line on rejection;
  the brief above is unaffected.

No page awaits its secondary read: the loader starts it after the critical read and
returns it inside an object key (`{ organizations }`, `{ catalogue }`), never as a bare
promise.

### 16.4 streamTimeout

`services/home/app/entry.server.tsx` exports `streamTimeout = 5_000`, this React Router
version's default, kept deliberately. The slowest deferred read is a single indexed D1
query, so 5s is several times its expected latency while still bounding a hung stream;
the render abort signal fires 1s later, giving rejected `Await` boundaries time to flush
their error UI. The entry also registers the Node `unhandledRejection` handler for early
rejections (a no-op on Workers, which have no `process`).

### 16.5 First-paint proof

`test/procurement-route.test.ts` → "first paint: returns the record list before the
deferred organization query settles": the deferred organization read is a controlled
promise; the test calls the loader, asserts the records and total are already returned,
asserts `deferred.organizations` is that same pending promise (not an awaited array),
and only then resolves it and asserts the resolved value. So a slow secondary query
cannot block first paint by construction, not by a timing guess.

`test/procurement-public.test.ts` does the same for the brief's catalogue promise, and
also proves the public brief boundary refuses a stored brief carrying a FIN-16
proactive citation or a proactive-disclosure source receipt (404, never rendered).