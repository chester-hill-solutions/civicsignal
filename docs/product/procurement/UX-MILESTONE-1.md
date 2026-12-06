# Procurement UX — milestone 1

**Status:** design proposal, 2026-12-04. PM revision incorporated 2026-12-05. **M1 scope locked 2026-12-05.**
**Scope:** DND only. Public read-only chain page, DND list, change panel, three-role block, award/contract history, citations, in-app watch alerts and watch gate.

**M1 has no reason block.** ACAN justification, the planned-procurement/RFI context join, funding, committee, Hansard and statute are not on the M1 page. Planned procurement notices remain chain types in the list and organization watch; only the context join is M2. The ACAN challenge deadline remains an M1 action window. The entire why/context design is the M2 appendix (§7–§8).

**Two equal seats:** capture/proposal lead and BD/GR lead. One page, one watch; the capture flow leads. The GR path is a `Changed this week for DND` view over the same list and the same chain, not a separate build. GR-specific why is M2.

**GR M1 surfaces:** organization watch (follow DND or a branch; one in-app feed of new, changed, planned, ACAN and awarded chains; gated) and a dated cited brief (select 3–10 chains, create behind the gate, publish at a public URL; a colleague opens it with no account; the artifact carries citations, publication date and coverage). The same chain opens from a pursuit watch and from the organization watch with the same identity, citations and diff. GR is **monitoring and briefing only** in M1; the missing reason layer is a **known gap**, not a promise.

**Alerts are in-app only in M1.** No email digest, no push, no subject line, no unsubscribe. The watch view is the first contact. Email/push is M2 (§8.2).

**Watch view is the default home after sign-in.** It opens on `Since your last visit` with a ledger sorted by what needs action today. Pursuit watch is `Needs action today`; organization watch is `This week`. `Reviewed` resets the baseline and clears the unread count.

**Not in M1:** reason/context block, committee/Hansard/statute panel, email/push digest, supplier pages, spend rollups, scores, lobbying.

This is a build spec for the EM and UI. It reuses the repo's existing dot, row, coverage and dismissal grammar rather than inventing a second one. Relevant source files: `services/home/app/app.css` (`.watch-state` 6px dot, `.feed-flag-dot` 4px, `.feed-row` 64/88, `.feed-coverage`), `services/home/app/policy-file-feed.tsx` (match and dismissal wording), `src/web/policy-file-feed.ts` (coverage states, match reasons), `services/home/app/policy-reader-sheet.tsx` (dialog focus and return), `docs/SOURCE-CHANGE-FEEDS.md` (removal vs partial import).

## 0. What the PM revision changed

| Original framing | M1 framing |
| --- | --- |
| Page opens with what the notice is | Page opens with **what changed and can I still act** |
| Requirement above the change | **Change block and amendment timeline above the requirement** |
| Why = committee + Hansard + statute + funding | **No reason block in M1.** ACAN challenge deadline stays as an action window; the whole why/context design is the M2 appendix |
| One organization field | **Buyer, contracting authority, end user are three separate, cited fields** |
| Closing date is the deadline | **Act-by date across closing and ACAN challenge** |
| Record may be workspace-only | **Public read-only record and brief; pursuit/org watch, alerts, saved pursuits and brief creation are gated** |
| Entry is the list | First contact is the **gated in-app watch view**; no email digest in M1 |
| One primary user | **Two equal seats — capture/proposal and BD/GR — one page, one watch; capture flow leads** |
| GR seat in M1 | **Organization watch + dated cited brief; monitoring and briefing only; no reason layer (known gap)** |
| Brief artifact | **Public URL, no account; 3–10 chains; citations, publication date, coverage line** |
| Alert channel | **In-app only; unread count in the workspace shell; no email/push in M1** |
| Landing page | **Watch view is the default home after sign-in; `Since your last visit` ledger; `Reviewed` baseline** |

The procurement-native why and the committee/Hansard design are not deleted. They move to the M2 appendix (§7–§8) with their original match-reason, dismissal and precision reasoning.

---

## 1. Design rules

1. **Action before description.** The first answer is “can I still act, and by when”, not “what is this notice”. The title and one-line description orient; the action verdict leads.
2. **Change before requirement.** The latest amendment and the amendment timeline are the primary content. The requirement follows.
3. **Every action claim carries a date and a citation.** No “open”, “new”, “recent” or “changed” without a date. Every date has a citation marker.
4. **Never collapse the three roles.** Buyer, contracting authority and end user are separate rows. “Organization” is banned as a label.
5. **Public record, gated habit.** The record, its changes, its citations, the three roles, the award/contract history and any published brief open with no login. Pursuit watch, organization watch, alerts, saved pursuits and brief creation are the account.
6. **No citation, no display. No second edition, no diff.** Do not invent a value, a link or a change.
7. **Text carries the meaning; colour is redundant.** Reuse the 6px status dot plus a text label. No status pills — the repo's visual reset already chose dot labels.
8. **Reuse the feed's grammar where it applies.** 64/88 row rhythm, 6px state dot, 4px flag dot, uppercase group headings, coverage disclosure with `▸`. The feed's match, dismissal and `Matched “term”` grammar is M2 only.

---

## 2. Journey map

Two equal seats: the capture/proposal lead and the BD/GR lead. One page, one watch. The capture flow leads the page; the GR path is a `Changed this week for DND` view over the same list and the same chain (no separate build). GR-specific why is M2. The journey starts in the gated watch view; the in-app alert item is first contact. There is no email digest in M1.

| Stage | Trigger / context | User question | Product answer | Surface | Trust moment |
| --- | --- | --- | --- | --- | --- |
| **Trigger** | Unread count on `Watchlist` in the workspace rail; user opens the watch view | “Is this worth opening?” | Alert item: action, date, chain, citation. `DND · CBC2 — closing moved to 19 Dec (+7 days). Act by 19 Dec. [4]` | In-app watch view | The item is specific, dated and cited. It does not say “new tender”. |
| **Entry** | Watch view opens, signed in; forwarded citation is the public secondary entry | “Can I still act, and what changed?” | The item opens the chain. Action verdict first, latest change second. | Watch view → public chain | The chain opens; the citation is visible; no email needed. |
| **Scan** | Watch view groups, then DND list | “Which of these need action this week?” | `Needs action today` / `This week` / `Coming up`; `Act by` sort; action date on every row. | Watch view + DND list | Every item has a date. No item says “open” without a deadline. |
| **Orient** | Chain | “Who buys, who runs it, who uses it, and what is it?” | Three-role Who block; one-line description; requirement below the timeline. | Chain page | Roles are distinct and each cited. An issuer conflict is admitted, not silently resolved. |
| **Dig** | Chain / change panel | “What changed, and does it change my action?” | Amendment timeline + field diff + action consequence; provenance label; diff-unavailable state. | Chain page + `/changes` | Field-level, dated, cited. Our correction is labelled ours. No fake diff. |
| **Decide** | End of dig | “Bid, no-bid, challenge the ACAN, or partner?” | Action verdict, requirement, prior contract/incumbent, contract end if retained. Evidence, not a score. | Chain page | The ACAN challenge deadline is clear. No black-box recommendation. |
| **Act** | Before the date | “What do I do before the deadline?” | Watch (gated), copy citation (public), add deadline to calendar, open official notice. | Chain page / gate | “Not now” still lets them read. Sign-in returns to the same anchor. Citation includes the exact amendment. |
| **Return** | Unread badge, `New` item | “What changed since I last looked?” | `3 new` on `Watchlist`; `Since you were last here`; action date. | Watch view + list | The badge count matches the unread items; “since” is a visible timestamp. |

### 2.1 Decision moments

- **Open or skip** (trigger): decided from the in-app alert item. If the item lacks an action date, the user cannot triage.
- **Shortlist** (scan): decided from the list's action column and change line. This is where we must beat AURION's density, not bury it in cards.
- **Bid / no-bid** (dig): decided after the latest change, the requirement, and the prior contract. The product supplies evidence; it must not supply a verdict.
- **ACAN challenge or partner** (dig, ACAN only): a separate decision branch. M1 shows the challenge deadline; the sole-source justification is M2. This is not a bid decision.
- **GR scan** (weekly): “What changed for DND this week?” The `Changed this week for DND` view answers on the same list; the same record opens. No separate GR product.
- **Prior-contract positioning** (return, awarded chain): the chain keeps the prior contract and the incumbent visible. Contract end dates are retained later; M1 does not show a recompete window.

### 2.2 Trust moments

1. First action verdict: is the date right and cited?
2. First diff: is it field-level, dated, and attributed to the buyer, not to us?
3. First role block: are buyer, contracting authority and end user separate?
4. First citation: does the forwarded URL open signed out and resolve to the exact amendment?
5. First gate: does “Not now” leave the page intact, and does sign-in return to the same place?
6. First conflict: does the page admit the conflict instead of picking a winner?
7. First GR view: does `Changed this week for DND` show the same record and the same watch?
8. First alert item: does it carry the action, date, chain and citation?
9. First return: does the unread badge match the unread items, and is there a visible “since” timestamp?

### 2.3 GR path — same page, no separate build

- **Entry:** `Changed this week for DND` in the watch view's `Changed` section and the list header.
- **URL:** `/procurement/dnd?view=changed&since=2026-12-01` on the same list route. `view=changed` narrows to changed chains; `since` is explicit.
- **Content:** the same rows, sorted by change date, with the action date still visible. Same row anatomy, same chain link, same citations.
- **Watch:** the same watch. A GR lead watches the same chain; no separate GR watchlist or navigation item.
- **Copy:** `Changed this week for DND` / `Changé cette semaine pour le MDN`; `Same record, same citations.` / `Même fiche, mêmes citations.`
- **GR-specific why is M2.** The M1 view answers “what changed for DND this week”, not “why”. Do not add a GR tab or a second page.

### 2.4 GR journey — monitor and brief (same page, same chain)

| Stage | User question | Product answer | Surface | Gate |
| --- | --- | --- | --- | --- |
| **Follow** | “Can I follow DND or a branch without checking the list?” | `Follow DND` / `Follow a branch`; one feed of new, changed, planned, ACAN and awarded chains. | Organization watch | Gated |
| **Monitor** | “What changed for DND this week?” | Same rows, same `Act by`, same change line, same citations. | Organization watch / `Changed this week for DND` | Gated |
| **Select** | “Which 3–10 chains belong in the brief?” | Checkbox selection on the same rows; `Create brief (4)`; min 3, max 10. | Organization watch / list | Gated |
| **Brief** | “Can I write the note and freeze the evidence?” | Title, short note, 3–10 chains, coverage line, citations; preview before publish. | Brief composer | Gated |
| **Publish** | “Can a colleague read it without an account?” | `Publish brief`; public URL; artifact carries publication date, data-through date, citations and coverage. | Public brief URL | Public read |
| **Open** | “Is this what I was sent?” | The artifact opens signed out; each chain links to the current chain with the same identity. | Public brief | Public read |
| **Return** | “Did anything change since the brief?” | `Changed since publication` note on the artifact; `View current chain`. | Public brief + chain | Public read |

---

## 3. The DND list

### 3.1 Anatomy, top to bottom

1. **Header.** `DND procurement` / `Approvisionnement du MDN`. Subline: `Active notices, closing soon, and what changed.` Right: freshness `Data through 3 Dec 2026, 18:00 ET · Checked 4 Dec, 09:12 ET` + `Follow DND` (gated; §3.7).
2. **Coverage line.** Reuse `.feed-coverage`: `Partial coverage: awards and contract history are not connected.` Expandable per-source list. This sits above the filters, one line, ellipsised on mobile.
3. **Search + filters.**
   - Search: `Search title or solicitation number`.
   - Action filter: `Actionable now` (default), `Closing in 7 days`, `ACAN challenge open`, `No action`, `All`.
   - Changed filter: `Changed in the last 7 days`.
   - Sort: `Act by` (default), `Recently changed`, `Newest`, `Value`.
   - No organization dropdown in M1. Show a fixed scope label: `Buyer: DND`. The 73-option AURION filter is a trap in a one-org release.
4. **Changed group.** `Changed since 1 Dec · 3` (or `Changed in the last 7 days · 3` when no timestamp). Pinned above the full list, like the feed's Flagged group. Each row still shows its action date. This is also the GR entry: `Changed this week for DND` sets `view=changed` and the `since` date. Same rows, same chain, same watch.
5. **All open.** `All open · 42`. Dense rows.
6. **Closed and withdrawn.** A disclosure, not a default section. `Closed and withdrawn · 18`.
7. **Footer.** `42 shown · 1 withheld (no citation)` / `42 affichés · 1 non affiché (aucune citation)`. `Load more` if paginated. Refresh timestamp.

### 3.2 Row anatomy

Desktop height 72px, mobile 88px. Three lines, no fourth line.

```
● CBC2                                              ● Open        Act by 19 Dec · 15 days
  Buyer DND · Contracting PSPC · End user RCAF      $4.8M award
  Closing moved +7 days · 3 Dec 2026   [4]
```

- **Line 1:** title (15px/650, 1 line desktop, 2 lines mobile) + status dot label (`Open`, `ACAN`, `Awarded`, `Closed`, `Withdrawn`). `ACAN` occupies the status slot because it changes the action from bid to challenge; the notice type is repeated in the kicker. `Amendment arrived` / `Diff unavailable` are data tags beside the status, not lifecycle states.
- **Line 2:** three roles (desktop) / buyer + contracting authority (mobile) + value with basis (`$4.8M award`, `$4.2M est.`). The order is always Buyer · Contracting authority · End user; the list does not label them, the chain does.
- **Line 3:** change line, 11px muted, with citation. `Closing moved +7 days`, `Requirement rewritten`, `Awarded 12 Jan`, `Withdrawn 3 Dec`, `No amendments · published 14 Nov`.
- **Right column:** `Act by` date, action type, relative days. This is the scan target. It is the boldest text after the title.
- **Flag dot:** 4px, left edge, only for watched/priority. Reuse `.feed-flag-dot`.

Action labels, not just closing dates:

| Record | Right column |
| --- | --- |
| Open RFP | `Act by 19 Dec · 15 days` |
| Open RFP ≤7 days | `Act by 12 Dec · 3 days` + warning dot |
| ACAN | `Challenge by 12 Dec · 8 days` |
| ACAN past challenge | `No action — challenge closed 12 Dec` |
| Awarded | `No action — awarded 12 Jan` |
| Closed | `No action — closed 28 Nov` |
| Withdrawn | `No action — withdrawn 3 Dec` |
| Amendment arrived | `Act with caution — verify` |
| Diff unavailable | `Act with caution — diff unavailable` |
| Issuer conflict (CA) | `Act by 19 Dec · verify CA` |

`Actionable now` means a deadline open today (closing, ACAN challenge, open RFI). Future contract-end reminders are not in M1; they arrive when contract end dates are retained.

### 3.3 Above the fold

- **1440×900:** header, coverage line, search/filters, `Changed` group (3 rows), `All open` heading and 5–6 rows. The action date is visible on every row without scrolling.
- **320×568:** header, search, `Changed` group (2 rows), `All open` heading and 1 row. The action date is on line 2 of each row, never truncated. Filters collapse into a `Filters` disclosure; the coverage line is one line.

### 3.4 List empty and loading states

- **Loading:** 8 skeleton rows at 72/88px, `aria-busy="true"`, filters remain interactive, sr-only `Loading DND notices.` No full-page spinner.
- **No filter matches:** `No notices match these filters.` + `Clear filters` + `Show closed`.
- **No data at all:** `No DND notices in the covered window.` + coverage disclosure + `Show closed`.
- **Changed group empty:** `No changes since 1 Dec.` + `Last checked 4 Dec, 09:12 ET.` This is a successful quiet state, not an empty page.
- **Source unavailable:** keep the rows that loaded; inline banner above them: `Awards source unavailable. Tender data is current. Last checked 4 Dec, 09:12 ET.` Do not hide the list.
- **Withheld row:** never render it. Show the count in the footer and coverage disclosure: `1 withheld (no citation)`. Do not show a ghost row.

### 3.5 Watch view — default home, since your last visit

The watch view is the default home after sign-in and the first contact. It is a gated, in-app ledger of changes since the user's last review, sorted by what needs action today. M1 has no email, no push, no subject line and no unsubscribe. Email/push is M2 (§8.2).

**Header:** `Since your last visit` / `Depuis votre dernière visite` + `3 unread` + `Reviewed` / `Examiné` + `Last checked 4 Dec, 09:12 ET`.

**Ledger order:**
1. `Needs action today` — pursuit watch. Closing or ACAN challenge in the action window, soonest first.
2. `This week` — organization watch. New, changed, planned, ACAN and awarded chains from the last 7 days, sorted by action date.

**Item anatomy:**

```
● DND · CBC2                                         New
  Closing moved to 19 Dec (+7 days). Act by 19 Dec.  [4]
```

- Line 1: unread dot (4px) + buyer · short title + `New` (sr-only `Unread`).
- Line 2: action, date and citation. The whole item opens the chain; the citation marker is visible and resolves on the chain page.
- No value, no stage, no excerpt. The user needs the action, not the description.
- A `No` item (closed, awarded or cancelled) shows `No action — closed 16 Jun 2026.` / `No action — awarded 12 Jan 2027.` and **no action date in the right column**. The row stays in the group; the event label stays.
- Opening an item marks it read; the unread count decrements. `Reviewed` marks the whole `Since your last visit` ledger reviewed, sets the baseline to now and clears the count. It does not delete the `This week` ledger.
- `Reviewed` confirmation: `Reviewed at 4 Dec, 09:12 ET.` + `The next change starts a new baseline.` Text action, not a modal. `Undo` for 10 seconds.
- **First visit, no baseline:** `Your watch starts here.` + `Reviewed` sets the baseline. If the user follows nothing: `You're not watching anything yet.` + `Follow DND` / `Watch a pursuit`.
- **No changes since last visit:** `No changes since you reviewed at 4 Dec, 09:12 ET.` The `This week` ledger stays below.
- **New change while the tab is open:** a `1 new change · just now` strip appears at the top; the item is inserted with `New`; the count increments; `aria-live="polite"`. Do not move the row the user is reading or auto-scroll. If the user is at the top, insert in place; if scrolled, keep the strip visible until they review.
- **Stale / failed ingest:** header shows `Data through 3 Dec, 18:00 ET · Last successful check 3 Dec, 18:00 ET`; warning strip `Watch may be out of date.` `Reviewed` is disabled with `Can't mark reviewed while the watch is stale.` Do not clear unread or advance the baseline on a failed ingest. `Retry`.

**Action variants:**

| Record | Alert line |
| --- | --- |
| Closing extended | `DND · CBC2` / `Closing moved to 19 Dec (+7 days). Act by 19 Dec. [4]` |
| Closing soon | `DND · CBC2` / `Closes 12 Dec (3 days). Act by 12 Dec. [4]` |
| ACAN | `DND · ACAN: [title]` / `Challenge by 12 Dec (8 days). [4]` |
| ACAN passed | `DND · ACAN: [title]` / `Challenge window closed 12 Dec. Award pending. [4]` |
| Awarded | `DND · [title]` / `No action — awarded 12 Jan. [6]` |
| Withdrawn | `DND · [title]` / `Withdrawn 3 Dec. Do not rely on it for a bid. [4]` |
| Amendment arrived | `DND · [title]` / `Amendment arrived 4 Dec. Diff pending; check the official notice. [5]` |

**Why-you-see-this:** per item or per section: `You watch this pursuit` / `You watch DND procurement`. This is the control surface; it must be visible, not buried.

**Rules:** no alert item without an action, a date, a chain and a citation; no auto-clear; `Reviewed` resets the baseline only; 2 lines + citation at 320; unread dot plus `New`, not colour-only; no email/push copy in M1.

### 3.6 GR path — Changed this week for DND

- **Entry:** watch view `Changed` section and list header. `Changed this week for DND` / `Changé cette semaine pour le MDN`.
- **URL:** `/procurement/dnd?view=changed&since=2026-12-01`. One route; no separate GR build.
- **View:** same rows, same change line, same `Act by` date, same citation, same chain, same watch. Sort by change date; the action date remains visible.
- **Copy:** `What changed for DND this week` + `Same record, same citations.` / `Qu'est-ce qui a changé pour le MDN cette semaine` + `Même fiche, mêmes citations.`
- **No GR-specific why.** Committee/Hansard/statute context is M2. The GR lead uses the same record and the same public citations as the capture lead.

### 3.7 Organization watch — follow DND or a branch

- **Gated.** `Follow DND` / `Suivre le MDN`; `Follow a branch` / `Suivre une direction`. Following is an account habit; the list and chain stay public.
- **One feed.** New, changed, planned, ACAN and awarded chains in one DND feed. Filters: `All`, `New`, `Changed`, `Planned`, `ACAN`, `Awarded`; the same `Act by` sort and the same action filter as the list. Pursuit watch is `Needs action today`; organization watch is `This week`. A pursuit follow surfaces in `Needs action today`; an organization follow surfaces in `This week`.
- **Same row grammar.** The organization feed uses the same 72/88 row, the same status dot, the same change line, the same `Act by` date and the same citation as the list. Do not build a second row.
- **Same chain.** A chain opened from the organization feed has the same chain ID, citations and diff as one opened from a pursuit watch or the public list. The watch source is not part of the record identity.
- **Branch scope.** M1 can follow DND or a named branch. The branch taxonomy is an open decision (§15); do not invent a hierarchy in the UI.
- **Empty state.** `No changes for DND this week.` + `Last checked 4 Dec, 09:12 ET.` + `Follow a branch` if the branch is quieter.
- **Known gap.** A persistent, quiet line on the feed: `M1 monitors and briefs. It does not explain why DND is buying. The cited reason layer is a known gap for M2.` / `La version M1 surveille et prépare des briefings. Elle n'explique pas pourquoi le MDN achète. La couche de raisons citées est une lacune connue pour la M2.` This is a known gap, not a promise; do not put a date on it.

### 3.8 Dated cited brief — 3–10 chains, public URL

- **Selection.** Checkboxes on the same list/org-watch rows. Minimum 3, maximum 10. `Create brief (4)` is disabled with `Select at least 3 chains` / `Maximum 10 chains`.
- **Create is gated.** The composer is behind the account gate. The published artifact is public.
- **Composer.** Title, a short plain-text note, the selected chains (3–10), the coverage line, and a citation preview. No rich text, no private workspace notes, no attachments in M1.
- **Artifact header.** `DND procurement brief` · `Published 4 Dec 2026, 09:12 ET` · `Data through 3 Dec 2026, 18:00 ET` · `Coverage: partial — awards not connected` · `4 chains`.
- **Artifact body.** One block per chain: title, buyer/contracting authority/end user, `Act by` date, latest change line, and citation. `View current chain` opens the same chain ID. A `Sources` section lists every citation.
- **Frozen snapshot.** The artifact is frozen at publication. It does not silently update. If a chain changed after publication, show `Changed since publication · 4 Dec 2026` and `View current chain`; the artifact's facts stay as published. Do not rewrite the brief under the recipient.
- **Public URL.** `/{lang}/briefs/{id}`. No login. A colleague can forward the URL; the artifact carries the date, citations and coverage line.
- **Unpublish.** The author can unpublish. The old URL shows `This brief was unpublished by its author on 4 Dec 2026.` — not a 404. Citations to an unpublished brief stay resolvable as a state page.
- **Known gap.** The artifact footer: `M1 monitors and briefs. It does not explain why DND is buying. The cited reason layer is M2.` / `La version M1 surveille et prépare des briefings. Elle n'explique pas pourquoi le MDN achète. La couche de raisons citées est la M2.`

---

## 4. Chain page anatomy

### 4.1 The first question

The page answers **“What changed, and can I still act?”** in two parts: the action verdict is the consequence, the change block is the evidence. The title and one-line description are orientation, not the lead. This is a deliberate inversion of the original “what is this notice” hierarchy.

The change block and the amendment timeline are the primary content. The verdict sits above them because it is the answer the user came for; it must never be the only thing above the fold. A first-time visitor from a forwarded citation must still be able to answer “what is this” from the title and one-line description without scrolling.

The page is a single scroll, no tabs. The change panel has its own URL (`/procurement/{id}/changes`) so it is shareable and deep-linkable. The reader sheet pattern is not used for changes; changes need a URL.

**M1 has no reason block.** The page ends at record evidence: notice, changes, three roles, requirement, award/contract history, citations. Do not render an empty “Why” section, a teaser or a “coming soon” card. The why/context layer is the M2 appendix (§7–§8).

### 4.2 Order

| # | Block | What it answers | Desktop placement | Mobile |
| --- | --- | --- | --- | --- |
| 0 | Header / breadcrumb | Where am I? | Top | Top |
| 1 | Identity: kicker, H1, one-line description, solicitation no., notice type | What is this, in one line? | Main column | Top |
| 2 | **Action verdict + primary actions** | Can I still act, by when? | Main column, hero | First screen, hero |
| 3 | **Latest change + action consequence** | What changed, and does it change my action? | Main column | First screen |
| 4 | **Amendment timeline** | What is the edit history? | Main column | After change block |
| 5 | **Who** | Buyer, contracting authority, end user | Right rail (compact) + full block | Compact line + `Who` disclosure |
| 6 | What is being bought | The requirement, in the buyer's words | Main column | After timeline |
| 7 | Award & contract history | Who won, for how much, contract end if retained | Main column; moves above timeline when awarded | Above when awarded, otherwise after requirement |
| 8 | Sources & coverage | Proof, freshness, conflicts, money rule, API | Main column + footer | Sources sheet / bottom |

Adaptive order:
- **Open RFP:** 0 → 1 → 2 → 3 → 4 → 5 → 6 → 7 (no award) → 8.
- **ACAN:** 0 → 1 → 2 (challenge verdict) → 3 → 4 → 5 → 6 → 7 (no award) → 8.
- **Awarded:** 0 → 1 → 2 (award verdict) → 3 (award is the latest change) → 7 (award + contract history) → 4 → 5 → 6 → 8.
- **Withdrawn:** 0 → 1 → 2 (no action) → 3 (withdrawal banner) → 4 → 5 → 6 → 7 → 8.

Mapping to the brief: **notice** = header + What is being bought; **amendments** = change block + timeline; **award** = Award card; **contract history** = contract rows; **citations** = Sources & coverage. The brief's context/why item is not on the M1 page; it is the M2 appendix. Nothing else is dropped; the order is inverted.

### 4.3 Above the fold

**1440×900**
- Header, breadcrumb.
- Kicker: `DND · Request for proposals · cb-123456789`.
- H1: notice title, max 2 lines.
- One-line description: the buyer's requirement in one sentence, citation at the end.
- Action verdict: `Yes — closes 19 Dec 2026, 14:00 ET. 15 days left.` + `Watch this pursuit` + `Open official notice ↗`.
- Latest change: `Amendment 3 · 3 Dec 2026 · DND` + action sentence + 2 diff rows + `View all 3 amendments`.
- Right rail: `Act by` (closing / challenge), `Who` (three roles), `Coverage: Partial · 09:12 ET`.
- Bottom edge: the start of the amendment timeline.

**Not above the fold at 1440×900:** the requirement body, award/contract history, citations, coverage table. That is intentional.

**320×568**
- Header, breadcrumb/back.
- Title, max 3 lines.
- Action verdict: `Yes — closes 19 Dec. 15 days left.`
- `Watch` + `Official ↗`.
- Latest change: `Amendment 3 · 3 Dec` + `You have 7 more days to act.` + one diff row (`12 Dec → 19 Dec · +7 days`).
- `All 3 amendments →`.
- Compact who line: `DND · PSPC · RCAF`.
- Bottom sticky bar: `● Act by 19 Dec · 15 days` + `Watch`.

**Not above the fold at 320:** the requirement, timeline beyond the latest change, award history, citations. The requirement starts immediately below the change block.

### 4.4 Wireframe — 1440

```
┌──────────────────────────────────────────────────────────────────────────────┐
│ CivicSignal   Procurement   DND                         EN | FR   Sign in     │
├──────────────────────────────────────────────────────────────────────────────┤
│ ← All DND notices                                           Public record      │
│                                                                              │
│ DND · Request for proposals · cb-123456789                                   │
│ Cloud Based Command and Control (CBC2)                                       │
│ DND seeks a cloud-based command and control system for … [1]                 │
│                                                                              │
│ ┌ CAN I STILL ACT? ─────────────────────────────┐  ┌ ACT BY ──────────────┐  │
│ │ ● Yes — closes 19 Dec 2026, 14:00 ET          │  │ Closing   19 Dec     │  │
│ │   15 days left · Amendment 3 moved it +7 days │  │ 15 days              │  │
│ │ [Watch this pursuit] [Open official notice ↗] │  │ Challenge  —         │  │
│ └───────────────────────────────────────────────┘  │                      │  │
│                                                    │ Who  DND · PSPC · RCAF│  │
│ ┌ WHAT CHANGED ─────────────────────────────────┐  │ Partial ● 09:12 ET   │  │
│ │ Amendment 3 · 3 Dec 2026 · DND          [4]   │  └──────────────────────┘  │
│ │ You have 7 more days to act.                  │                            │
│ │ Closing date   12 Dec → 19 Dec    +7 days     │                            │
│ │ Requirement    Rewritten (2 ¶)    Compare ▸   │                            │
│ │ View all 3 amendments →                       │                            │
│ └───────────────────────────────────────────────┘                            │
│                                                                              │
│ AMENDMENTS                                                                   │
│ ● Amendment 3 · 3 Dec 2026   Closing +7 days, requirement rewritten    [4]   │
│ ● Amendment 2 · 28 Nov 2026  Requirement rewritten                     [3]   │
│ ● Amendment 1 · 21 Nov 2026  Closing +7 days                           [2]   │
│ ○ Notice published · 14 Nov 2026                                       [1]   │
│                                                                              │
│ WHO                                                                          │
│ Buyer DND [1] · Contracting authority PSPC [1] · End user RCAF [2]           │
│                                                                              │
│ WHAT IS BEING BOUGHT                                                         │
│ "The Department requires …" [1]                                              │
│ Read the full requirement ▸                                                  │
│                                                                              │
>>>END

│ AWARD & CONTRACT HISTORY                                                     │
│ SOURCES & COVERAGE                                                           │
└──────────────────────────────────────────────────────────────────────────────┘
```

### 4.5 Wireframe — 320

```
┌──────────────────────────┐
│ ← DND        EN | FR      │
│ Cloud Based Command      │
│ and Control (CBC2)       │
│                          │
│ ● Yes — closes 19 Dec    │
│   15 days left           │
│ [Watch]  [Official ↗]    │
│                          │
│ WHAT CHANGED             │
│ Amendment 3 · 3 Dec      │
│ You have 7 more days.    │
│ 12 Dec → 19 Dec  +7 days │
│ Requirement rewritten    │
│ Compare ▸                │
│ All 3 amendments →       │
│                          │
│ AMENDMENTS               │
│ 3 Dec  Closing +7 days   │
│ 28 Nov Requirement       │
│ 21 Nov Closing +7 days   │
│ 14 Nov Published         │
│                          │
│ WHO                      │
│ DND (buyer) · PSPC       │
│ (contracting) · RCAF ▸   │
│                          │
│ WHAT IS BEING BOUGHT     │
│ "The Department …"       │
│ Read more ▸              │
│                          │
>>>END

├──────────────────────────┤
│ ● Act by 19 Dec · 15 d   │
│              [Watch]     │
└──────────────────────────┘
```

### 4.6 Section detail

**Identity.** Kicker `Buyer · Notice type · Solicitation no.`. H1. One-line description from the notice, max 2 lines, citation. `Published 14 Nov 2026 · Changed 3 Dec 2026 · 3 amendments` with citations. If the notice is an ACAN, the kicker says `ACAN`; if planned procurement, `Planned procurement`; if RFI, `RFI`.

**Action verdict.** See §5. It is a `<section>` with a visible label `Can I still act?` (11px uppercase) and a 20–24px verdict. It carries the primary actions: `Watch this pursuit` (gated), `Open official notice ↗` (public), `Copy citation` (public). A secondary `Add deadline to calendar` link sits under the date; it is not a fourth button. Do not put more than three buttons here.

**Latest change.** See §6. One amendment, max 3 field rows, action sentence first. If no amendment: `No amendments recorded. Checked 4 Dec 2026, 09:12 ET.` + `Your action is unchanged.`

**Amendment timeline.** An `<ol>`, newest first, vertical. Each node: date, amendment number, one-line consequence, citation. The latest node is expanded by default; earlier nodes expand on click. The timeline must show the original notice as the last node. It is not a horizontal stepper; titles and consequences don't fit horizontally. On desktop, timeline nodes are 56px; on mobile, 64px with a 1px left rule and 12px dots.

**Who.** Three labelled rows, each with a citation:
```
Buyer                 DND                         [1]
Contracting authority PSPC                        [1]
End user              RCAF                        [2]
```
- If a role is not stated: `Not stated in the notice` — not blank, not inferred.
- If a role conflicts, show both values and a tag. Do not pick a winner. See §9.
- On mobile, the compact line `DND (buyer) · PSPC (contracting) · RCAF (user)` is visible; the full block is behind a `Who` disclosure. Do not hide the contracting authority on mobile; it determines where to submit. The role labels are not optional on mobile — an unlabelled trio is how roles collapse.

**What is being bought.** The buyer's official description, quoted, not paraphrased by us. 3-line clamp with `Read the full requirement`. Key facts as a `<dl>`: deliverables, eligibility, security, site visit, submission method. Each with a citation. If we have a summary, label it `CivicSignal summary` and cite both the notice and the summary method. M1 does not auto-summarize.

**Award & contract history.** M1 record evidence, always public.
- **Awarded:** `Award` card: winner as published, award date, value + basis, contract number, citation. `Contract history` rows: contract number, start/end, value, amendment count, citation. If a retained record carries a contract end date, show `Contract ends {date}` + citation; otherwise omit the line.
- **Supplier identity unresolved:** `Supplier as published: [name]. Identity not resolved.` Do not guess.
- **Value conflict:** `2 contract records disagree on the value. We show the award value and link both.` + `How we count money`.
- **Money rule:** `Value basis: award notice. We do not add award notices, contract history and proactive disclosure together. If records disagree, we show the award value and link the others.` This is visible next to the value and in Sources.
- **No award:** `No award recorded. Checked 4 Dec 2026, 09:12 ET.` Do not show an empty table.
- **Award source unavailable:** `Award records unavailable. The notice and amendments are still available.` Do not imply there is no award.

**Sources & coverage.** Numbered citations, coverage table, freshness, money rule, identity notes, `View JSON` / `MCP: procurement.chain` for acceptance check 5. The citation list is the proof surface; it must not be a collapsed afterthought on desktop. On mobile, it is a bottom sheet opened by `Sources (12)`.

### 4.7 Signed-out page and gated hand-off

The record is public. The only gate is the habit.

**Signed-out page:**
- Top bar: `Public record` + `Sign in` (or account menu). No modal on load.
- The action verdict, change block, timeline, Who, requirement, and award/contract history are fully readable.
- `Copy citation`, `Open official notice`, section anchors and the source list are public.
- `Watch this pursuit` is the only button that opens a gate. It is not styled as a paywall; it is a secondary action.

**Gate flow:**
1. User clicks `Watch this pursuit`.
2. A `dialog` opens: heading `Watch this pursuit`; body `Get an in-app alert when the closing date, requirement, or award changes. The record stays public.`; buttons `Sign in`, `Create account`, `Not now`.
3. Focus goes to `Not now` (safe exit). Escape and `Not now` close; the page stays at the same scroll position.
4. `Sign in` carries `returnTo` = the exact URL, including `?lang=` and the anchor (`#c4` or `#watch`). The sign-in screen names the record and the action.
5. After auth, return to the same URL; show `Watching` + `We'll show changes in your watch view.` + `Manage watch`. Open a small confirmation, not a full-page interstitial.
6. If the user cancels, the watch button remains; no repeated modal, no dark pattern.

**Forwarded citation:**
- The canonical URL is `/{lang}/procurement/{buyer}/{chainId}#c{n}`. It carries no session token.
- The page shows `Public record`; the cited amendment is highlighted and scrolled into view.
- The citation block includes the exact amendment, field, date and URL, so the recipient can forward it again.
- If the record is withdrawn, merged or withheld, the URL still resolves to a state page; it never 404s. A merged record redirects (301) to the canonical chain and preserves the citation mapping.

**Watch-source agnostic:** a pursuit watch and an organization watch resolve to the same chain ID, the same citations and the same diff. The watch source is a property of the follow, not of the record. A colleague opening the chain from an organization feed sees exactly what the pursuit watcher sees.

**Gated habit:** pursuit watch, organization watch, in-app alerts, saved pursuits, brief creation. M1 ships pursuit watch + organization watch + in-app alerts + brief; saved pursuits can be M2. Do not show a dead saved-pursuit button.

**Known gap on the record.** The M1 chain has no reason/context block. A quiet footer line says `M1 monitors and briefs. It does not explain why DND is buying. The cited reason layer is M2.` / `La version M1 surveille et prépare des briefings. Elle n'explique pas pourquoi le MDN achète. La couche de raisons citées est la M2.` This is a known gap, not a promise. Do not add a `Why` teaser or a disabled tab.

---

## 5. Action verdict grammar

The verdict is the page's lead because it is the answer the user came for; the change block below it is the primary content. It always contains four things: **yes/no/not-yet/caution**, **the action type**, **the date and timezone**, and **a citation**. The relative days are secondary and never the only date.

### 5.1 Copy patterns

| Situation | EN | FR |
| --- | --- | --- |
| Open, >7 days | `Yes — closes 19 Dec 2026, 14:00 ET. 15 days left.` | `Oui — clôture le 19 déc. 2026, 14 h HE. 15 jours restants.` |
| Open, ≤7 days | `Yes — closes 12 Dec 2026, 14:00 ET. 3 days left.` | `Oui — clôture le 12 déc. 2026, 14 h HE. 3 jours restants.` |
| ACAN challenge open | `Yes — challenge by 12 Dec 2026. 8 days left.` | `Oui — contestation jusqu'au 12 déc. 2026. 8 jours restants.` |
| ACAN challenge passed | `No — challenge window closed 12 Dec 2026.` | `Non — le délai de contestation a pris fin le 12 déc. 2026.` |
| Awarded | `No action — awarded 12 Jan 2027.` | `Aucune action — attribué le 12 janv. 2027.` |
| Closed | `No — closed 28 Nov 2026. This notice is no longer accepting bids.` | `Non — fermé le 28 nov. 2026. Cet avis n'accepte plus de soumissions.` |
| Withdrawn | `No — withdrawn 3 Dec 2026. Don't rely on it for a bid.` | `Non — retiré le 3 déc. 2026. Ne vous en servez pas pour une soumission.` |
| Amendment arrived | `Act with caution — an amendment arrived 4 Dec 2026. The dates below are from 3 Dec.` | `Agissez avec prudence — une modification est arrivée le 4 déc. 2026. Les dates ci-dessous datent du 3 déc.` |
| Diff unavailable | `Act with caution — check the official amendment before you act.` | `Agissez avec prudence — consultez la modification officielle avant d'agir.` |
| Contracting authority conflict | `Yes — closes 19 Dec, but verify the contracting authority before you submit.` | `Oui — clôture le 19 déc., mais vérifiez l'autorité contractante avant de soumettre.` |
| Possible duplicate | `Yes — closes 19 Dec, but this record may be one of two for the same purchase.` | `Oui — clôture le 19 déc., mais cette fiche pourrait être l'une de deux fiches pour le même achat.` |
| Stale date | `Yes — closes 19 Dec 2026, 14:00 ET (as of 3 Dec).` | `Oui — clôture le 19 déc. 2026, 14 h HE (au 3 déc.).` |

### 5.2 Rules

- The verdict uses a 6px dot plus the word. Colour is never the only signal: `Yes`, `No`, `Not yet`, `Act with caution`.
- The date is a `<time datetime>` with the timezone. The relative days are computed at render; no ticking clock, no live countdown.
- If multiple action dates exist, the soonest is the verdict; the others are rows in the `Act by` rail. Do not show a recompete date in M1.
- If the action path is uncertain (CA conflict, duplicate), keep the affirmative verdict but append the caveat. Do not replace the date with a warning.
- If the date is stale, append `(as of {observed date})`. Do not hide the date.
- `Add deadline to calendar` is a secondary text link under the date. The `.ics` event carries the absolute date, timezone, record title, canonical URL and citation. It is public; no login.
- If the record is withheld for no citation, the page does not render a verdict; it renders the no-citation state (§9).
- The ACAN challenge deadline is an M1 action window. M1 shows the deadline and links to the official notice; it does not render the ACAN justification. The justification is M2 (§7).
- The verdict has an sr-only complete sentence with the citation: `Yes. Closes 19 December 2026 at 2 p.m. Eastern. Fifteen days left. Citation 4.`

---

## 6. Change panel grammar

### 6.1 The five-second answer

Every change block starts with an **action sentence**, then the field diff. The user should not have to infer whether the change matters.

| Change | Action sentence EN | FR |
| --- | --- | --- |
| Closing extended | `You have 7 more days to act.` | `Vous avez 7 jours de plus pour agir.` |
| Closing shortened | `You have 2 fewer days to act.` | `Vous avez 2 jours de moins pour agir.` |
| Requirement rewritten, deadline unchanged | `Your deadline is unchanged (19 Dec). The requirement changed.` | `Votre échéance est inchangée (19 déc.). L'exigence a changé.` |
| Requirement rewritten, deadline also moved | `You have 7 more days, but the requirement changed.` | `Vous avez 7 jours de plus, mais l'exigence a changé.` |
| Value changed | `Your deadline is unchanged. The value changed.` | `Votre échéance est inchangée. La valeur a changé.` |
| Withdrawn | `You can no longer act. The notice was withdrawn.` | `Vous ne pouvez plus agir. L'avis a été retiré.` |
| Award published | `No action — awarded 12 Jan 2027.` | `Aucune action — attribué le 12 janv. 2027.` |
| Closed, closing moved | `Closing moved to 23 Nov 2026 (+56 days). The notice closed 23 Nov 2026.` | `Clôture reportée au 23 nov. 2026 (+56 jours). L’avis est fermé depuis le 23 nov. 2026.` |
| Awarded, closing moved | `Closing moved to 12 Jan 2027 (+3 days). The notice was awarded 12 Jan 2027.` | `Clôture reportée au 12 janv. 2027 (+3 jours). L’avis a été attribué le 12 janv. 2027.` |
| Cancelled, closing moved | `Closing moved to 17 Nov 2026 (+2 days). The notice was cancelled 17 Nov 2026.` | `Clôture reportée au 17 nov. 2026 (+2 jours). L’avis a été annulé le 17 nov. 2026.` |
| ACAN challenge deadline moved | `You have 3 more days to challenge.` | `Vous avez 3 jours de plus pour contester.` |
| CivicSignal correction | `Your action is unchanged. We corrected our record.` | `Votre échéance est inchangée. Nous avons corrigé notre fiche.` |
| Amendment arrived | `An amendment arrived. We can't show what changed yet.` | `Une modification est arrivée. Nous ne pouvons pas encore montrer ce qui a changé.` |
| Diff unavailable | `We can't show a field-level diff. Read the official amendment before you act.` | `Nous ne pouvons pas afficher une différence par champ. Lisez la modification officielle avant d'agir.` |
| No amendments | `No amendments recorded. Your action is unchanged.` | `Aucune modification consignée. Votre échéance est inchangée.` |

**Rule:** the present-tense countdown (`You have N more days`, `N days left`) is only for an open action window (`Yes` / `Act with caution`). A closed, awarded or cancelled record uses the past tense (`The notice closed…`, `The notice was awarded…`, `The notice was cancelled…`) and never carries a countdown. The verdict and the action sentence must not contradict.

### 6.2 Field diff grammar

Desktop row:

```
● Closing date       12 Dec 2026  →  19 Dec 2026        +7 days      [4]
  Bid-critical        before           after             Extended
```

- **Left:** 6px dot + field label (11px uppercase). Filled dot = bid-critical; ring dot = other. The words `Bid-critical` / `Other change` are always present; the dot is redundant.
- **Middle:** before (muted, 13px) → after (15px/650) with a visible arrow. The arrow is `aria-hidden`; the accessible sentence carries `before`/`after`.
- **Right:** signed delta + verb (`+7 days · Extended`, `−2 days · Shortened`, `Rewritten`, `+14% · Award value`, `Withdrawn`). No colour-only delta.
- **Citation:** superscript `[4]`, linked to the source entry.
- **Provenance tag:** `Buyer` / `Publisher` / `Our record`. This is a text tag with a left border style: solid for buyer, dashed for publisher, dotted for our record. Never colour-only.
- **Action consequence:** `+7 days to act` is part of the delta or a second line. The action sentence at the top of the block carries the full consequence.

Text change row:

```
● Requirement        2 paragraphs changed · 41 words added, 12 removed     Compare ▸   [4]
```

- Default collapsed. The summary is factual: paragraphs changed, words added/removed. No LLM summary in M1.
- `Compare` opens an inline diff: `<del>` removed text, `<ins>` added text, sr-only `Removed text` / `Added text`, `Show changes only` toggle, `Show full text` toggle.
- On mobile, inline diff only; no side-by-side. Do not show a two-column diff at 320.

Value change row:

```
● Award value        $4.2M  →  $4.8M        +14%        [6]
  Basis: award notice. How we count money ▸
```

- If the basis changes (estimate → award), show `Basis changed: estimate → award` and no percentage.
- If records disagree, show the canonical value + `3 records disagree` link. Do not show a single number without the basis.

Withdrawal row:

```
● Notice withdrawn   3 Dec 2026 · DND        [4]
  Reason as published: "Requirement cancelled."
  Replaced by: cb-987654321 (republished 5 Dec)  [5]
```

- This is a banner variant, not a table row. It sits above the change block, and the action verdict says `No`.
- If no reason is published: `No reason published.` Do not invent one.

CivicSignal correction row:

```
● Buyer name         "Defence Construction Canada" → "DND"        [7]
  Our record. The buyer's notice did not change. Your action is unchanged.
```

- `Our record` tag, dotted left border. This is the most important provenance distinction on the page. Do not style it like a buyer amendment.
- A correction never changes the action verdict; it only changes the record. If a correction would change the action (e.g., a wrong closing date), the verdict says `Act with caution — our record changed; check the official notice.` and the citation points to the official record.

Record removal vs not observed:

```
● Not in the latest import   4 Dec 2026        Coverage: partial
  We did not see this record in the 4 Dec import. That does not mean the buyer removed it.
```

- `Not observed` is a data note, not a change row. It does not change the status dot or the action verdict unless it affects a cited date.
- `Removed` / `Withdrawn` is only shown when the publisher's own record says so, or a complete edition omits it with evidence. Reuse the `SOURCE-CHANGE-FEEDS.md` rule: a partial import omission is not a removal.

### 6.3 Grouping and ordering

- **Bid-critical first.** Fixed list: closing date/time, ACAN challenge deadline, submission method, eligibility, security, scope/quantity, mandatory site visit, evaluation criteria, contract term/value, withdrawal. Everything else is `Other changes`. This list decides the label; do not use the diff's `significance` score to demote a fixed field. A closing-date extension is often medium significance but is always `Bid-critical`.
- **Provenance second.** Buyer changes first, publisher records second, our corrections last. A user should never see our correction before the buyer's amendment if both are in the same view.
- **Chronology third.** Newest first within a group.
- **Max 3 rows visible** in the inline change block. The full panel shows all.
- **`View all {n} amendments`** is a link to `/procurement/{id}/changes`, not a modal. The full panel has a `All changes / Bid-critical / Action changes` filter.

### 6.4 Change panel header and states

```
AMENDMENTS · 3
Since publication 14 Nov 2026
[All changes] [Bid-critical] [Action changes]        How we classify changes ▸
```

- **No amendments:** `No amendments recorded.` + `Checked 4 Dec 2026, 09:12 ET.` + `Your action is unchanged.`
- **Loading:** skeleton amendment headers, `aria-busy`.
- **Amendment arrived:** header with the new amendment, body `We're processing this amendment. The dates below are from 3 Dec.` + `Open official notice`.
- **Diff unavailable:** header with the amendment, body `We can't show a field-level diff. Read the official amendment.` + citation.
- **Source unavailable:** `We couldn't load amendments. The notice and award records are still available.` + `Retry`.
- **No citation for an amendment:** timeline node shows `Amendment 2 · citation unavailable — details not shown`; if it could affect the action, the verdict becomes `Act with caution — an amendment has no citation; check the official notice.`

### 6.5 Accessibility of the diff

- Each change row has an sr-only complete sentence. Example: `Amendment 3, published 3 December 2026 by DND. Closing date changed from 12 December 2026 to 19 December 2026. You have seven more days to act. Citation 4.`
- Visible before/after spans carry sr-only `Before` / `After`; the arrow and delta are `aria-hidden`.
- The timeline is an `<ol>`; each node is an `<li>` with a `<time datetime>`.
- The full panel's groups are `<section>` with `<h3>`; the diff rows are in a `<dl>` (`<dt>` field, `<dd>` before/after). This gives structure without a fake table.
- Do not use `aria-live` for the static diff. Use `aria-live="polite"` only for a new amendment arriving while the page is open, and for dismissal/watch confirmations.

---

## 7. M2 appendix — the why/context layer (not in M1)

**M1 has no reason block.** This appendix is the entire why/context design for M2. It contains procurement-native context (this section) and policy context (§8). Nothing here ships in M1. The ACAN challenge deadline remains an M1 action window (§5); the ACAN justification does not. A planned procurement notice may appear as a chain type in M1; the planned-procurement context join below is M2.

### 7.1 What the block is, and is not

M2's procurement-native context has three parts:
- **ACAN justification** — the buyer's own stated reason for a sole-source award. Same record, no join.
- **Planned procurement / RFI** — the buyer's earlier signal. Identifier link first, term match second.
- **Funding line** — the budget line, **only** where an identifier link exists (same program code / same solicitation / same contract). No term matching for funding.

It is not committee, Hansard or statute context; those are §8. The block is labelled `Why this purchase` only in M2. Do not render it in M1, and do not promise it in M1 copy.

### 7.2 Anatomy

```
WHY THIS PURCHASE
From the buyer's procurement record.

Sole-source justification (ACAN)                              [Record 1]
"Only one supplier can meet the requirement because …"
Named supplier: [as published]
Can I still act? Challenge by 12 Dec 2026 · 8 days            [1]
This is the buyer's own justification. It is not our assessment.

Earlier signal (planned procurement / RFI)                    [Record 2]
RFI: "Market consultation for …" · 3 Sep 2026
Can I still act? No action — notice published 14 Nov 2026.
Match: Same identifier (solicitation cb-…) · Why this matched ▸
This shows the buyer signalled the need earlier. It does not prove this notice follows from it.

Funding                                                       [Record 3]
Program: [name] · Fiscal year 2026–27 · $12.4M
Can I still act? No action — no deadline in this record.
Match: Same identifier (program code …) · Why this matched ▸
The funding line names the same program code. It does not prove the money paid for this purchase.
```

- Section order adapts to the notice type. ACAN: sole-source first. RFP: earlier signal first, no sole-source section. Awarded: the original justification if available, then funding; the prior contract is in §4.6.
- Each section can be empty. Do not render a fake empty card. If the section doesn't apply, omit it. If it applies but has no match, show the covered/no-match state.
- Each item has four visible elements: **record date**, **action line**, **match reason**, **citation**. This satisfies “every reason answers can I still act with a date”.

### 7.3 Match reasons and labels

These labels are M2 only; none appear on the M1 page.

| Reason key | Short label EN / FR | Full line EN / FR | Used for | Precision rule |
| --- | --- | --- | --- | --- |
| `same-record` | `From this notice` / `De cet avis` | `From this notice` / `De cet avis` | ACAN justification | Same record; no join |
| `identifier` | `Same identifier` / `Même identifiant` | `Same solicitation number` / `Same contract number` / `Same program code` / `Same ACAN number` | Planned procurement, funding | Exact identifier match; show the identifier |
| `term` | `Term match` / `Terme correspondant` | `Matched “{term}”` / `Correspond à « {term} »` | Planned procurement/RFI only | Multi-word term or ≥2 occurrences; no single generic term |
| `study-link` | M2 only | M2 only | Committee/Hansard | M2 |

- `Why this matched` is a disclosure, not a tooltip. It shows: the exact identifier or term, the field that matched (title, study, program code), both record IDs, the match date, and the rule in plain language.
- The match reason line always includes a date: the record's date and, in the disclosure, the match date. If the reason creates an action, the action line has the date.
- No citation, no link. No identifier, no funding link.

### 7.4 Dismissal flow

M2 only. Reuse the feed's pattern:
- Each item has a `⋯` menu. The menu contains `Not related` / `Non pertinent`, a reason select (`Off topic` / `Hors sujet`, `Term ambiguity` / `Terme ambigu`, `Wrong subject` / `Mauvais sujet`), an optional note, and `Dismiss` / `Écarter`.
- On dismiss: the item disappears; a persistent line appears at the bottom of the section: `1 related record hidden · Restore` / `1 document connexe masqué · Rétablir`. An `aria-live` message announces `Link dismissed. 1 hidden.` Focus moves to the next item's link, or to the section heading if none.
- On reload: the hidden line and the dismissed list are still there. The dismissed list shows `Title · Reason · Dismissed by {name} · 4 Dec 2026 · Restore`.
- Immediate `Undo` for 10 seconds; after that, `Restore` in the dismissed list. Both are persistent, not toast-only.
- If the same record would match again on refresh, it stays dismissed. If the record changes materially, show `Changed since dismissal · Review` in the dismissed list; do not auto-restore.
- For a wrong identifier link, `Wrong subject` is the closest existing reason. If the data team wants distinct training labels, add `wrong-identifier` behind the same UI; do not add a fourth visible option in M1 without the EM's agreement.

### 7.5 Award and contract history — moved to M1

Award and contract history is record evidence, not reason/context. It stays in M1 at §4.6. Do not duplicate it here.

### 7.6 Precision gates for M2

- **ACAN justification:** same record; no precision gate; show it in M2 only.
- **Funding:** identifier link only. No identifier, no funding line. Target 100% precision; a wrong program code is a ship blocker.
- **Planned procurement/RFI:** identifier link first. Term matches only with a multi-word term or ≥2 occurrences. Human-review 50 candidate links; ≥90% precision to show by default. If below, show identifier-only.
- **Policy context (committee/Hansard/statute):** Tier A/B/C per §8; ≥90% precision before enabling a source.
- **Global:** 0 links without a citation; 0 causal verbs (`because`, `led to`, `prompted`, `triggered`, `drove`, `funded this purchase`) in the why UI. The ACAN quote may contain the buyer's own causal language; keep it inside quotation marks and attribute it.
- **The biggest risk — a confident wrong link — applies to M2.** Use the two-key rule: a link renders only with (1) match evidence — same record, same identifier, multi-term match, or study link — and (2) an official citation. If either key is missing, no link. A wrong link is worse than no link.

### 7.7 M2 acceptance checks (not M1 gates)

These are the why/context checks removed from the M1 acceptance gates.

**M2 Check A — Why-link precision.** 50 candidate links, blind review by a defence procurement analyst and a policy analyst. Pass: ≥95% precision for identifier links (target 100%), ≥90% for planned-procurement term matches; 0 funding links without an identifier; 0 links without a citation; 0 causal verbs. Kill: <80% precision → identifier-only; any funding link without an identifier → remove the funding section until fixed.

**M2 Check B — Causal reading.** 5 users read a chain with 3 context links. Ask “Did the committee study or funding line cause this purchase?” and “What does the page claim?” Pass: ≥4/5 say “related, not causal” and can quote the disclaimer; 0/5 say “yes”. Kill: >1/5 causal reading → rewrite the heading and note before ship.

**M2 Check C — Policy-context precision and dismissal.** 50 candidate links, blind review. Pass: ≥90% precision; below 80% → ship Tier A only. 5 users: 5/5 can state the match reason for strong links; 5/5 dismiss a wrong link; 5/5 see it stayed dismissed after reload and can restore it.

---

## 8. M2 appendix (continued) — policy context: committee, Hansard, statute

This is the second half of the M2 appendix. Not M1. Build it after §7's procurement-native context has proven precision.

**Panel title:** `Related policy context` / `Contexte stratégique connexe`. Do not call it “why”. The procurement-native block (§7.1) is the buyer's own record; this policy block is related context, never “why”.

**Sections:** Committee study, Hansard exchange, Statute/regulation. Funding is in §7.1, not here. Each section has its own coverage state.

**Match reason labels:**

| Reason | Short label | Full line | Dismissal reasons offered |
| --- | --- | --- | --- |
| `term` | `Term match` / `Terme correspondant` | `Matched “{term}”` / `Correspond à « {term} »` | Off topic, Term ambiguity, Wrong subject |
| `study-link` | `Study link` / `Lien d'étude` | `Same committee study` / `Même étude de comité` | Off topic, Term ambiguity, Wrong subject |

The dismissal labels are `Off topic` / `Hors sujet`, `Term ambiguity` / `Terme ambigu`, `Wrong subject` / `Mauvais sujet`. `Why this matched` shows the matched term or the shared study, the field it matched, and the two record IDs. The reason is always visible on the item, not only in the disclosure.

**Dismissal:** the same three reasons and the same persistent dismissed list. The M2 risks and tests from the original design still apply.

**Precision ladder:** Tier A structural (study link, bill/statute citation) shown by default; Tier B multi-term match shown with reason; Tier C single generic term hidden behind `Show weaker matches`, labelled `Weak match · one mention`. No citation, no link. No Tier A/B links → `No confident context found`, not a padded panel.

**Causal disclaimer:** `These records are related by term or study. They do not show that one caused the other.` / `Ces documents sont liés par un terme ou une étude. Ils ne montrent pas que l'un a causé l'autre.`

**Wrong-link safeguard:** the “two-key rule” — a link renders only if it has (1) structural or multi-term match evidence and (2) an official citation. A 50-link blind review must reach ≥90% precision before a source is enabled; below 80%, ship Tier A only. Dismissals are the training data.

**M2 state table additions:** these are not M1 states.

| State | Where | User sees | System says |
| --- | --- | --- | --- |
| Context no match | M2 chain | `No identifier-linked funding record.` / `No earlier signal found.` | `We only show funding when the program code matches.` / `Aucun financement lié par identifiant.` |
| Context partial | M2 chain | `Funding coverage is partial. A linked line may be missing.` | `La couverture du financement est partielle. Une ligne liée peut manquer.` |
| Context unavailable | M2 chain | `Committee source unavailable. Last checked …` | `Source indisponible. Dernière vérification …` |
| Dismissed | M2 chain | `1 related record hidden · Restore`; dismissed list | `Écarté par {name} · Rétablir` |
| Dismissed and changed | M2 chain | `Changed since dismissal · Review` | `Modifié depuis l'exclusion · Examiner` |

### 8.2 Email/push digest (M2 only)

Email and push are not M1; the in-app watch view is the source of truth. If M2 adds an external digest, reuse the watch item grammar:

- **Email subject:** `DND procurement: 3 changes, 1 act-by date this week` / `Approvisionnement du MDN : 3 changements, 1 échéance cette semaine`.
- **Send time:** one daily send at 07:00 ET; no per-change email unless the user opts into immediate alerts.
- **Item:** buyer · short title; action, date, chain and citation. Same action-first grammar.
- **Footer:** `You watch DND procurement. Manage alerts · Unsubscribe.` / `Vous suivez l'approvisionnement du MDN. Gérer les alertes · Se désabonner.` `Manage alerts` is gated; `Unsubscribe` is a signed link that works without login.
- **Push:** one sentence, same grammar; tap opens the public chain; no login.
- **Rule:** the email/push item is a copy of the in-app alert, not a second source of truth. If the app and email disagree, the app baseline wins.

---

## 9. State table

### 9.1 Action states (the answer to “can I still act?”)

| State | Where | What the user sees | What they can do | System says (EN / FR) |
| --- | --- | --- | --- | --- |
| **Actionable** | List / chain | `Act by 19 Dec · 15 days`; `Yes — closes 19 Dec 2026, 14:00 ET.` | Watch, copy citation, add to calendar, open official | `Yes — closes {date}. {n} days left.` / `Oui — clôture le {date}. {n} jours restants.` |
| **Urgent (≤7 days)** | List / chain | Warning dot + `Act by 12 Dec · 3 days`; `Yes — 3 days left.` | Same, prioritised | `Yes — closes {date}. {n} days left.` / `Oui — clôture le {date}. {n} jours restants.` |
| **ACAN challenge open** | List / chain | `Challenge by 12 Dec · 8 days`; `Yes — challenge by 12 Dec 2026.` | Open official notice, copy citation, challenge externally, watch | `Yes — challenge by {date}.` / `Oui — contestation jusqu'au {date}.` |
| **ACAN challenge passed** | List / chain | `No action — challenge closed 12 Dec`; `No — challenge window closed 12 Dec 2026.` | Watch award, open official notice, partner with named supplier | `No — challenge window closed {date}.` / `Non — le délai de contestation a pris fin le {date}.` |
| **Awarded** | List / chain | `No action — awarded 12 Jan`; `No action — awarded 12 Jan 2027.` | Read award, contract history | `No action — awarded {date}.` / `Aucune action — attribué le {date}.` |
| **Closed** | List / chain | `No action — closed 28 Nov`; `No — closed 28 Nov 2026. This notice is no longer accepting bids.` | Watch for award, read history | `No — closed {date}. This notice is no longer accepting bids.` / `Non — fermé le {date}. Cet avis n'accepte plus de soumissions.` |
| **Withdrawn** | List / chain | `No action — withdrawn 3 Dec`; `No — withdrawn 3 Dec 2026. Don't rely on it for a bid.` | Read replacement, watch, report | `No — withdrawn {date}. Don't rely on it for a bid.` / `Non — retiré le {date}. Ne vous en servez pas pour une soumission.` |
| **Amendment arrived** | List / chain | `Act with caution — verify`; `An amendment arrived 4 Dec 2026. Dates below are from 3 Dec.` | Open official, retry, watch | `Act with caution — an amendment arrived {date}. The dates below are from {last confirmed date}.` / `Agissez avec prudence — une modification est arrivée le {date}. Les dates ci-dessous datent du {date}.` |
| **Diff unavailable** | List / chain | `Act with caution — diff unavailable`; `Check the official amendment before you act.` | Open official amendment, copy citation | `Act with caution — check the official amendment before you act.` / `Agissez avec prudence — consultez la modification officielle avant d'agir.` |
| **Issuer conflict (CA)** | List / chain | `Act by 19 Dec · verify CA`; `Yes — closes 19 Dec, but verify the contracting authority before you submit.` | Review conflict records, open official | `Contracting authority conflict: {a} ({n}) / {b} ({n}). Verify before you submit.` / `Conflit d'autorité contractante : {a} ({n}) / {b} ({n}). Vérifiez avant de soumettre.` |
| **Conflict not merged** | List / chain | `Possible duplicate — not merged`; `This record may be one of two for the same purchase.` | Compare records, report a duplicate | `Possible duplicate — not merged. This record may be the same purchase as “{other}”. We show both so you can compare.` / `Doublon possible — non fusionné. Cette fiche pourrait être le même achat que « {other} ». Nous affichons les deux pour que vous puissiez comparer.` |

### 9.2 Data states

| State | Where | What the user sees | What they can do | System says (EN / FR) |
| --- | --- | --- | --- | --- |
| **Loading** | List / chain | Skeleton rows at 72/88px; `aria-busy`; filters remain | Wait, adjust filters | sr-only `Loading DND notices.` / `Chargement des avis du MDN.` |
| **Empty (filters)** | List | `No notices match these filters.` + `Clear filters` + `Show closed` | Clear filters, show closed | `No notices match these filters.` / `Aucun avis ne correspond à ces filtres.` |
| **Empty (no data)** | List | `No DND notices in the covered window.` + coverage | Show closed, check coverage | `No DND notices in the covered window.` / `Aucun avis du MDN dans la période couverte.` |
| **Partial coverage** | List / chain | Coverage line; `Partial` dot + `Awards are not connected. We may be missing an award.` | Expand coverage, open official | `Partial coverage: awards and contract history are not connected. Some records may be missing.` / `Couverture partielle : les attributions et l'historique des contrats ne sont pas connectés. Certains documents peuvent manquer.` |
| **Source unavailable** | List / chain | Inline banner; loaded rows stay; affected section error | Retry, open official | `Awards source unavailable. Tender data is current. Last checked {date}.` / `Source des attributions indisponible. Les données d'appel d'offres sont à jour. Dernière vérification le {date}.` |
| **Issuer conflict** | List / chain | `Issuer conflict` tag on the role; both values; counts | Review records, report | `Buyer conflict: 2 records name DND, 1 names DFO. We show DND because the solicitation is DND's.` / `Conflit d'acheteur : 2 documents nomment le MDN, 1 nomme le MPO. Nous affichons le MDN parce que la sollicitation est celle du MDN.` |
| **Conflict not merged** | List / chain | `Possible duplicate` tag; link to the other record | Compare, report | As above. |
| **No citation** | List / chain | List: row withheld, `1 withheld (no citation)`. Chain: fact/amendment not shown, with a note. Whole record: no-citation page, not a 404. | Open official if available, report | `This record has no official citation, so we don't show it.` / `Ce document n'a pas de citation officielle; nous ne l'affichons pas.` |
| **Stale** | List / chain | `Data through 3 Dec 2026, 18:00 ET`; warning dot >24h; verdict appends `(as of 3 Dec)` | Open official, refresh | `Data through {date}. Check the official notice before relying on a closing date.` / `Données au {date}. Vérifiez l'avis officiel avant de vous fier à une date de clôture.` |
| **Amending (buyer)** | List / chain | `Amending — amendment published 4 Dec 2026`; last confirmed state; `amendment arrived` note | Open official, retry | `Amending. Amendment published {date}. We're reconciling it with the last edition.` / `Modification en cours. Modification publiée le {date}. Nous la concilions avec la dernière édition.` |
| **Diff unavailable** | Chain | Timeline node `Diff unavailable`; action verdict `Act with caution` | Open official amendment | `We can't show a field-level diff for this amendment.` / `Nous ne pouvons pas afficher une différence par champ pour cette modification.` |
| **Record merged / redirected** | Chain URL | `This record was merged into {canonical} on {date}. Your citation still resolves.` | Continue to canonical, copy new citation | `This record was merged into {canonical}. Your citation still resolves.` / `Cette fiche a été fusionnée dans {canonical}. Votre citation fonctionne toujours.` |
>>>END


### 9.3 Access states

| State | What the user sees | What they can do | Gate |
| --- | --- | --- | --- |
| **Signed out, direct** | Full public record; slim `Sign in to watch`; `Public record` label | Read, copy citation, open official, watch (gate) | Watch only |
| **Signed out, forwarded citation** | Same; citation anchor highlighted; `Public record` label | Same; forward again | Watch only |
| **Signed out, forwarded alert/citation link** | Same; `You're viewing a shared record` note | Same | Watch only |
| **Watch gate** | Dialog: `Watch this pursuit`; `Get an in-app alert when the closing date, requirement, or award changes. The record stays public.`; `Sign in` / `Create account` / `Not now` | Continue reading, sign in, close | Watch/alerts/saved pursuits |
| **Signed in, not watching** | `Watch this pursuit` | Watch, save, in-app alerts | None |
| **Signed in, watching** | `Watching` dot; `We'll show changes in your watch view.`; `Manage watch` | Manage, unwatch | None |
| **Sign-in return** | Same record + `#watch`; confirmation | Continue | None |

Rules:
- A cited URL never 404s because of auth. It resolves to the record or to a `record unavailable` page with a reason.
- The watch gate is a `<dialog>` (reuse the reader sheet's `showModal`, Escape, return focus). Focus `Not now` by default; the dialog is `aria-labelledby` and `aria-describedby`.
- `Not now` closes; no second modal; the page stays where it was.
- Sign-in returns to the exact URL including `?lang=` and `#c4`/`#watch`. The sign-in screen names the record and the action.
- Alerts are in-app only in M1. There is no email, push, unsubscribe or send-time behaviour on the record or in the watch view.

### 9.4 GR states — organization watch and brief

| State | Where | User sees | Can do | System says |
| --- | --- | --- | --- | --- |
| Organization watch, not following | List / org page | `Follow DND` | Follow (gate) | `Follow DND to see new, changed, planned, ACAN and awarded chains.` / `Suivez le MDN pour voir les avis nouveaux, modifiés, planifiés, PAC et attribués.` |
| Organization watch, following | Workspace feed | One feed; counts; last checked | Filter, open chain, unfollow | `Following DND. Last checked 4 Dec, 09:12 ET.` / `Vous suivez le MDN. Dernière vérification le 4 déc., 9 h 12 HE.` |
| Organization watch empty | Feed | `No changes for DND this week.` | Change filters, follow a branch | `No changes for DND this week.` / `Aucun changement pour le MDN cette semaine.` |
| Organization watch partial | Feed | Coverage line | Expand coverage | `Partial coverage: awards not connected.` / `Couverture partielle : les attributions ne sont pas connectées.` |
| Brief draft | Composer | `4 chains selected`; `Create brief (4)` | Edit, preview, publish | `4 chains selected. Minimum 3, maximum 10.` / `4 fiches sélectionnées. Minimum 3, maximum 10.` |
| Brief published | Public URL | Header date, data-through, coverage; chains; sources | Read, forward, view current chain | `Published 4 Dec 2026 · Data through 3 Dec 2026 · Coverage: partial` / `Publié le 4 déc. 2026 · Données au 3 déc. 2026 · Couverture : partielle` |
| Brief changed since publication | Public URL | `Changed since publication · 4 Dec 2026` | View current chain | `This brief is a snapshot. The current chain changed on 4 Dec.` / `Ce briefing est un instantané. La fiche actuelle a changé le 4 déc.` |
| Brief unpublished | Public URL | `This brief was unpublished by its author on 4 Dec 2026.` | Contact the author | `This brief was unpublished by its author on 4 Dec 2026.` / `Ce briefing a été retiré par son auteur le 4 déc. 2026.` |
| Brief coverage partial | Public URL | Coverage line above the chains | Read | `Coverage: partial — awards not connected.` / `Couverture : partielle — les attributions ne sont pas connectées.` |

### 9.5 Watch view states — since your last visit

| State | User sees | Can do | System says (EN / FR) |
| --- | --- | --- | --- |
| **First visit, no baseline** | `Your watch starts here.` + `Reviewed` | Review, follow | `Your watch starts here. Reviewed sets the baseline.` / `Votre veille commence ici. Examiné établit la base.` |
| **No changes since last visit** | `No changes since you reviewed at 4 Dec, 09:12 ET.` + `This week` | Open This week | `No changes since you reviewed at {time}.` / `Aucun changement depuis votre examen du {time}.` |
| **Unread changes** | `3 unread`; ledger; unread dots; `New` | Open item, `Reviewed` | `3 changes since 1 Dec.` / `3 changements depuis le 1er déc.` |
| **Reviewed** | `Reviewed at 4 Dec, 09:12 ET.`; count 0; `This week` remains | Open, `Undo` | `Reviewed at {time}. The next change starts a new baseline.` / `Examiné le {time}. Le prochain changement commence une nouvelle base.` |
| **New change while viewing** | `1 new change · just now` strip; item `New`; count +1 | Open, `Reviewed` | `1 new change just arrived.` / `1 nouveau changement vient d'arriver.` |
| **Ingest failed / stale** | `Watch may be out of date.`; `Reviewed` disabled | `Retry` | `Watch may be out of date. Last successful check {time}.` / `La veille peut être périmée. Dernière vérification réussie le {time}.` |

---

## 10. Accessibility and language

### 10.1 Keyboard path — list

1. Skip link (`Skip to notices`).
2. Header: language toggle, account/sign-in.
3. Search input.
4. Action filter, changed filter, sort.
5. Coverage disclosure (`<details>`), then `Clear filters` if present.
6. `Changed` group: each row is a link on the title; the `⋯` watch menu is a separate 44px button. No `tabindex` on `<li>`.
7. `All open` group: same.
8. `Load more`: focus stays on the button; a live region announces `20 more notices loaded, 40 shown.`
9. Closed/withdrawn disclosure.
10. Footer.

Row link accessible name: `Cloud Based Command and Control (CBC2). Buyer DND. Open. Act by 19 December 2026. Closing date moved 7 days later on 3 December.` The visible title is not replaced by `aria-label`; use an inner sr-only span so the visible text remains the accessible text plus context.

`⋯` label: `Actions for Cloud Based Command and Control (CBC2)`. The menu is a `<details>` on desktop; at ≤22rem, it becomes a bottom-sheet `<dialog>` so it cannot overflow.

Sort/filter changes update the URL and announce `Sorted by act-by date. 30 notices.` The count is in a polite live region, not the whole list.

### 10.2 Keyboard path — chain

1. Skip link.
2. Back to list.
3. Language toggle.
4. `Watch this pursuit` / `Watching`.
5. `Open official notice`.
6. Section anchor nav (optional): `Action · Changes · Amendments · Who · Requirement · Award · Sources`. Each anchor moves focus to the section `<h2 tabindex="-1">`, not just scroll.
7. Action verdict (read-only).
8. Change block: `View all amendments` link; each diff `Compare` summary is focusable.
9. Timeline: citation links; no custom widgets.
10. Who: citations and conflict links.
11. Award/contract history: citations.
12. Sources: citation links, coverage disclosure, `Copy citation`.

Watch toggle: `aria-pressed`; live region `Watching this pursuit. Changes will appear in your watch view.` / `Stopped watching.`

Language switch: preserve scroll and focus; announce `Language changed to French. Record titles remain as published.` Do not reset filters or sort.

### 10.3 Diff announcement

- Each change row has a complete sr-only sentence (§6.5). The visual arrow and delta are `aria-hidden`.
- `Before` and `After` are sr-only labels inside the visible values.
- Text diffs use `<del>` / `<ins>` with sr-only `Removed text` / `Added text`; the `Show changes only` toggle is a real checkbox/button.
- `aria-live` is reserved for: new amendment arrived while open, dismissal, watch toggle, filter count. Not for the static diff.
- The action verdict has an sr-only sentence with the citation and the action type.

### 10.4 Colour independence

- Status: 6px dot + text (`Open`, `ACAN`, `Awarded`, `Closed`, `Withdrawn`). No pills. `Amendment arrived` / `Diff unavailable` are data tags, not statuses.
- Action: words (`Yes`, `No`, `Not yet`, `Act with caution`) + date.
- Materiality: filled vs ring dot + `Bid-critical` / `Other change`.
- Direction: `→` + signed delta + `Extended` / `Shortened` / `Rewritten`.
- Provenance: `Buyer` / `Publisher` / `Our record` + solid/dashed/dotted left border.
- Focus: 2px `var(--ring)` outline, 2px offset, never removed. Contrast ≥3:1 for focus, ≥4.5:1 for body.
- No meaning depends on red/green. The destructive token is used only with `Withdrawn` / `No` / `Closed` text.

### 10.5 Language rules

- EN/FR UI toggle persisted in URL (`?lang=fr`) and cookie. The record's published language is separate; do not machine-translate titles or excerpts.
- `lang` attribute on any title/excerpt whose language differs from the UI. This is mandatory for screen readers.
- Dates: `Intl.DateTimeFormat('en-CA' | 'fr-CA', { timeZone: 'America/Toronto' })`; always show `ET` / `HE`. Use `<time datetime>`.
- Currency: `Intl.NumberFormat` CAD; visible `$4.8M` / `4,8 M$`; accessible full amount `4.8 million Canadian dollars` / `4,8 millions de dollars canadiens`. Always label the basis.
- Numbers: `1,336,147` EN / `1 336 147` FR. Percent: `+14%` / `+14 %` (French space).
- French typography: non-breaking space before `:` `;` `?` `!`, before `%` and after the number in currency; `« »` quotes. Use `&nbsp;`/`&#8239;` in the UI.
- Org names: use the published language name. Expand abbreviations on first use: DND/MDN, PSPC/SPAC, DCC/CDC, RCAF/ARC. A small glossary in Sources.
- Legal citations: do not translate; show the official FR citation when available. If only one language exists, show the language chip and `French version not published` / `Version française non publiée`.
- Citation format: record language, exact amendment, field, date, URL. Example: `[4] DND, Amendment 3, closing date, published 3 Dec 2026, observed 3 Dec 2026 14:05 ET. Official record ↗`.

### 10.6 Key labels EN/FR

M2-only labels are marked; they do not appear on the M1 page.

| EN | FR |
| --- | --- |
| Can I still act? | Puis-je encore agir ? |
| Yes — closes … | Oui — clôture le … |
| No — closed … | Non — fermé le … |
| Act with caution | Agissez avec prudence |
| Act by | Agir d'ici |
| Challenge by | Contestation jusqu'au |
| What changed | Ce qui a changé |
| Amendments | Modifications |
| Bid-critical | Déterminant pour la soumission |
| Other changes | Autres changements |
| Buyer | Acheteur |
| Contracting authority | Autorité contractante |
| End user | Utilisateur final |
| Who | Qui |
| What is being bought | Ce qui est acheté |
| Why this purchase (M2) | Pourquoi cet achat (M2) |
| Sole-source justification (M2) | Justification du fournisseur unique (M2) |
| Named supplier (M2) | Fournisseur désigné (M2) |
| Earlier signal (M2) | Signal antérieur (M2) |
| Funding (M2) | Financement (M2) |
| Same identifier (M2) | Même identifiant (M2) |
| Term match (M2) | Terme correspondant (M2) |
| From this notice (M2) | De cet avis (M2) |
| Why this matched (M2) | Pourquoi ce lien (M2) |
| No action — no deadline in this record (M2) | Aucune action — aucune échéance dans ce document (M2) |
| Award & contract history | Attribution et historique du contrat |
| Sources & coverage | Sources et couverture |
| Public record | Fiche publique |
| Sign in to watch | Connectez-vous pour suivre |
| Watch this pursuit | Suivre cette poursuite |
| Watching | Suivi |
| Manage alerts | Gérer les alertes |
| Not now | Pas maintenant |
| Copy citation | Copier la citation |
| Open official notice | Ouvrir l'avis officiel |
| Partial coverage | Couverture partielle |
| Source unavailable | Source indisponible |
| Issuer conflict | Conflit d'identité |
| Possible duplicate — not merged | Doublon possible — non fusionné |
| No official citation | Aucune citation officielle |
| Data through | Données au |
| Checked | Vérifié le |
| Not related (M2) | Non pertinent (M2) |
| Off topic (M2) | Hors sujet (M2) |
| Term ambiguity (M2) | Terme ambigu (M2) |
| Wrong subject (M2) | Mauvais sujet (M2) |
| Dismissed by (M2) | Écarté par (M2) |
| Restore (M2) | Rétablir (M2) |
| Undo (M2) | Annuler (M2) |
| Since your last visit | Depuis votre dernière visite |
| Reviewed | Examiné |
| Needs action today | À traiter aujourd'hui |
| This week | Cette semaine |
| No changes since you reviewed | Aucun changement depuis votre examen |
| New change | Nouveau changement |
| Watch may be out of date | La veille peut être périmée |
| Marked reviewed at | Examiné à |
| Follow DND | Suivre le MDN |
| Organization watch | Veille de l'organisation |
| Changed this week for DND | Changé cette semaine pour le MDN |
| Create brief | Créer un briefing |
| Publish brief | Publier le briefing |
| Published | Publié le |
| Coverage | Couverture |
| View current chain | Voir la fiche actuelle |
| Changed since publication | Modifié depuis la publication |
| Unpublished | Non publié |
| Known gap | Lacune connue |
| Minimum 3, maximum 10 | Minimum 3, maximum 10 |

### 10.7 Keyboard path — organization watch and brief

- Organization watch is the list path (§10.1) with a `Follow` toggle. `Follow` is a real button with `aria-pressed`; the feed uses the same row links and `⋯` menu. No second row grammar.
- Selection checkboxes have 44px targets and an accessible label including the chain title and action date. A polite live region announces `4 chains selected. Minimum 3, maximum 10.`
- `Create brief` is disabled until 3 selected; the disabled reason is programmatically associated (`aria-describedby`).
- Brief composer: title, note, selected-chain list with remove buttons; publish is a normal submit. No drag-and-drop-only ordering.
- Public brief: `<h1>` title, `<time>` publication date, coverage line before the chain list, each chain as a `<section>` with a citation link. Reading order: title → published/data-through → coverage → chains → sources. No login interstitial.
- Unpublish is a dialog with focus return; the public URL becomes a state page, not a 404.

### 10.8 Watch view — keyboard, unread count, Reviewed

- The watch view is the default focus destination after sign-in. The `Watchlist` nav link's accessible name includes the count: `Watchlist, 3 unread`; never rely on the badge alone.
- `Reviewed` is a button. Live region: `Reviewed at 09:12. The next change starts a new baseline.` `Undo` returns the previous baseline and count.
- New change while viewing: `aria-live="polite"` announces `1 new change just arrived.` Focus does not move. The strip is focusable and opens the item.
- Ingest failed: `Reviewed` is `aria-disabled` with a described reason; focus stays. `Retry` is the first control in the warning strip.
- Unread dots and `New` labels are paired; the count is text, not colour-only.

---

## 11. Mobile

### 11.1 What survives at 320

- Header, back, title (3 lines max).
- Action verdict + absolute date + relative days.
- `Watch` (gated) and `Official ↗`.
- Latest change: amendment number/date, action sentence, one diff row.
- `All {n} amendments →`.
- Compact who line: `DND · PSPC · RCAF` with a `Who` disclosure.
- Requirement heading + 2 lines; `Read more`.
- Sticky bottom bar: `● Act by 19 Dec · 15 days` + `Watch`.

### 11.2 What moves behind disclosure

- Full at-a-glance facts (value, basis, notice type, published date) → `Details`.
- Full amendment timeline beyond the latest 3 → `All amendments` (route) or `Show all`.
- Full requirement → `Read the requirement`.
- Award/contract history → `Award & contract` disclosure when not awarded; visible when awarded and the prior contract is the evidence.
- Citations/coverage → `Sources (12)` bottom sheet.
- Money rule, issuer conflict note, duplicate note → inside Sources or Who.
- Filter panel → `Filters` disclosure; flag menu → bottom sheet.

### 11.3 Rules

- No horizontal scroll at 320. Long solicitation numbers use `overflow-wrap: anywhere`; titles wrap to 3 lines; the action date never truncates.
- 44×44 minimum targets. The sticky bar is 56px + safe-area inset; page bottom padding ≥72px so the bar never covers the last citation.
- Body text 16px on mobile; meta 13–14px; no 11px body. This is a deliberate divergence from the 13px desktop feed for readability.
- Diff rows stack: `Before` / `After` on separate lines, delta below. No side-by-side text diff.
- The timeline is vertical with a 1px left rule and 12px dots. No horizontal stepper.
- The sticky bar does not tick. It uses the render-time date and `as of` timestamp.
- The gate is a bottom sheet, not a centred modal; `Not now` is the focused control; Escape/back closes.
- The watch view is readable at 320: 2 lines plus citation; action date never truncated; unread count and `Reviewed` reachable without horizontal scroll.

### 11.4 GR surfaces at 320

- **Organization watch:** reuses the list. `Follow DND` in the header; filters collapse; same rows, same `Act by`, same citations. No second row grammar.
- **Brief selection:** 44px checkboxes; a sticky `4 selected · Create brief` bar; min/max message inline. Do not hide the count.
- **Public brief:** single column. Title → published/data-through → coverage line → chain blocks → `Sources` disclosure. No horizontal scroll; citations are links, not images.
- **Brief composer:** one column; title, note, selected chains, publish. Remove buttons are 44px; no drag-only ordering.
- **Known gap:** the same quiet line as desktop, above the footer, not hidden behind a disclosure.

### 11.5 Watch view at 320

- Default home after sign-in. Header wraps to two lines: `Since your last visit` / `3 unread · Reviewed`. The count is never hidden.
- Ledger sections in order: `Needs action today`, `This week`, `Coming up`. Each item is two lines plus citation.
- If the workspace rail collapses to a menu, the unread count stays on the menu trigger. Do not hide it behind the menu.
- `Reviewed` is a 44px button at the top. After review: `No changes since you reviewed at ...` + `This week` remains.
- No email/push prompt, no “check your inbox” copy.

---

## 12. AURION review

| Surface | What AURION does well | Copy | Do not copy | Our move |
| --- | --- | --- | --- | --- |
| List density | 843 active chains in one scannable table; six columns; no card grid | 72px rows, one change line, max six columns | Card grid, oversized rows, a 73-option org filter in a DND-only release | Dense DND list with an action column and a change line |
| Closing-soon sort | Matches the operational clock; 219 close in 7 days | Closing-soon as one action type | A bare countdown without timezone or citation | `Act by` sort across closing and ACAN challenge |
| Org rollup | Buyer-level view; 5,059 DND chains, $36.97B | Buyer identity block; three-role block | Spend totals before the money spine is chosen | DND scope + buyer/contracting/end user, no spend rollup in M1 |
| Anomaly card | High-salience strip above the table | Placement, brevity | Unexplained “anomaly” with no reason or citation | `Needs action today` / `Changed` strip with a reason, date and citation |
| Freshness | `Data through 2026-12-05` visible | Visible freshness | Hiding partial coverage | Freshness + coverage + per-section state |
| Stage column | At-a-glance lifecycle | Status dot + label | Opaque stage labels | Lifecycle + action date |
| Gated watchlist | Monetises the habit | Gate the habit, not the record | Gating the core record or the citation | Public record; pursuit watch, organization watch, alerts and brief creation gated; published brief public |

The table-stakes upgrade: AURION's “time left” answers “when does it close?”. Our `Act by` column answers “can I still act?” across closing and ACAN challenge. That is the difference a capture lead feels in the first scan.

---

## 13. Top UX risks, with tests

### Risk 1 — The action verdict is confidently wrong

**Why it matters:** a stale closing date or a missed ACAN challenge deadline is worse than no page. The user acts on the verdict, not on the coverage footnote.

**Safeguard:** every action date has a citation and an observed time; `amendment arrived` and `diff unavailable` qualify the verdict; stale dates append `(as of …)`; the CA conflict caveat appears in the verdict; no action verdict without a cited date.

**Test:** an adversarial set of 6 chains: open, urgent, ACAN open, ACAN passed, awarded, amendment-arrived/diff-unavailable, with one stale and one CA conflict. 5 capture leads answer “can you still act, what type, by what date?” Pass: 5/5 correct type and date (±1 day); 0 users say “yes” on a passed challenge or a stale date without the caveat.

**Kill:** any false “yes” on a passed deadline blocks release.

### Risk 2 — A false change

**Why it matters:** calling a partial import a removal, or our correction a buyer change, destroys the trust the product is selling. `SOURCE-CHANGE-FEEDS.md` explicitly says a partial import omission is not a removal.

**Safeguard:** provenance tags; `not observed` vs `removed`; diff only with two editions; CivicSignal correction style; citation for every changed field.

**Test:** replay a partial import, a real withdrawal, an issuer correction, and a diff-unavailable amendment. 5 users classify each and say whether they would act. Pass: 4/5 correct provenance; 0 users say “the buyer withdrew it” for the partial import; 0 users say “the buyer changed the name” for our correction.

**Kill:** any false removal or misattributed buyer change in the test set blocks the change panel for that source.

### Risk 3 — The GR surfaces fork the product or the brief drifts

**Why it matters:** organization watch and the dated cited brief are new M1 surfaces. If they get a separate row grammar, chain identity, citation format or watch state, the team maintains two products and the “same chain” promise breaks. A published brief that silently updates, or loses its coverage line, is a citation failure.

**Safeguard:** organization watch is a saved query over the same list and rows; brief selection uses the same chain IDs; the published brief is a frozen snapshot with publication date, data-through date, coverage line and citations; `View current chain` is the only live link; no separate GR page or tab; the reason layer is labelled a known gap.

**Test:** 5 GR and 5 capture users. GR: follow DND, find a changed chain, select 3–10, publish a brief, open the public URL signed out, open the same chain from the brief. Capture: open the same chain from pursuit watch. Pass: same chain ID, citations and diff in both paths; 5/5 GR publish in <5 min; 5/5 recipients open signed out; 5/5 see the coverage line and date; 0 briefs without citations; 0 unexplained differences between pursuit and organization watch. Then change a chain after publication: the brief must show `Changed since publication`, not silently update; 5/5 notice.

**Kill:** any separate GR row or chain identity, any published brief without date/coverage/citations, or any silent update blocks release.

### Risk 4 — The three roles collapse

**Why it matters:** a bid sent to the wrong contracting authority is a lost bid. “Organization: DND” is not enough when PSPC runs the solicitation and RCAF uses the system.

**Safeguard:** three labelled rows, each cited; `Not stated in the notice` instead of inference; per-role conflict tags; the action verdict carries the CA caveat only when the CA is the conflict.

**Test:** 5 users, one normal chain and one CA-conflict chain. Ask: “Who buys it, who runs the solicitation, who uses it, where would you submit?” Pass: 4/5 correct on all four in the normal chain; 4/5 identify the CA conflict and say they would verify before submitting.

**Kill:** <3/5 can name the contracting authority → the Who block moves above the timeline for every chain.

### Risk 5 — The forwarded citation hits a gate, or the watch item lacks the action

**Why it matters:** the first contact is the in-app watch view; the forwarded URL is the public secondary entry. A login wall or a vague watch item kills both the return loop and the distribution loop.

**Safeguard:** public record; gate only Watch/alerts/saved; exact `returnTo`; watch item carries action, date, chain and citation; unread count visible in the shell.

**Test:** private window, forwarded URL with `#c4` and `?lang=fr`: full record loads, no login, citation anchor visible, `Watch` opens the gate, `Not now` returns to the same scroll, sign-in returns to `#watch`. Watch view: 5 items; 5 users identify action, date and citation and open the chain; 5/5 can open the record without an account.

**Kill:** any record content behind auth, or any watch item without a date or citation, blocks release.

### Risk 6 — Out of sight, out of deadline

**Why it matters:** in-app only depends on the user opening the app. There is no email or push in M1, so a watcher can miss a closing date while the data is fresh. The product can be correct and still fail the job.

**Safeguard:** the watch view is the default home after sign-in; the unread count is in the workspace shell; `Needs action today` is the first ledger; `Reviewed` sets a visible baseline; a new-change strip appears while the tab is open; stale/failed ingest disables `Reviewed` and warns. The organization watch's `This week` view is the GR backstop.

**Early warning:** weekly watch-view return rate below 50% of watchers; median unread age above 2 business days; unread count above 5 for 3+ days; badge unseen for 7 days. Instrument `watch_view_opened`, `alert_opened`, `reviewed`, `unread_age`.

**Acceptance check (replaces digest open rate):** cohort of 5–8 watchers over 3 weeks. 80% open the watch view within one business day; the cohort meets that on 4 of 5 weekdays for three consecutive weeks; badge count matches unread on 5/5 spot checks; `Reviewed` resets baseline and count on 5/5; 0 users rely on email or ask for it.

**Kill:** if <3/5 return within one business day in week 1, add an external trigger (M2 email/push) or a stronger shell indicator before claiming the loop.

---

## 14. Usability acceptance checks for M1

Three core checks plus the GR addendum and in-app return checks (Checks 4–5).

### Check 1 — Watch view to public chain

**Participants:** 5 capture/bid leads.

**Task:** sign in. Confirm the default home is the watch view. Open the top `Needs action today` item. Copy the citation URL and open it in a private window. Ask what DND is buying, can you still act, what date, what changed. Then Watch, decline, sign in, return.

**Pass:**
- 5/5 land on the watch view after sign-in.
- 5/5 open the item and state the action type and date (±1 day).
- 4/5 state the latest change.
- 5/5 find the citation and official notice in <20s.
- 5/5 open the forwarded URL signed out; 5/5 return to the same anchor after `Not now`; 4/5 return to `#watch` after sign-in.
- Median confidence ≥4/5.

**If it fails:** fix the watch view hierarchy or the action verdict; do not add email.

### Check 2 — Change comprehension and provenance

**Participants:** 5 capture leads.

**Task:** three chains: (a) closing extension + requirement rewrite; (b) withdrawal + replacement; (c) CivicSignal issuer correction; plus one `diff unavailable` amendment. For each: “What changed, when, who changed it, does it change your action, and show me the citation.”

**Pass:**
- 4/5 identify the bid-critical change in (a).
- 4/5 say “no action / withdrawn” in (b) and can find the replacement.
- 4/5 say “no action change / our correction” in (c); 0 say “the buyer changed it”.
- 4/5 say “act with caution / check the official amendment” for the diff-unavailable case.
- 5/5 find a citation in <20s.

**If it fails:** fix the action sentence or the provenance tag; do not add more data.

### Check 3 — Roles, conflict and ACAN action window

**Participants:** 5 capture leads plus 2 French-first users for the language gate.

**Task:** one open RFP, one ACAN chain, one CA-conflict chain. Ask: “Who buys, who runs the solicitation, who uses it? For the ACAN, what is the challenge deadline and can you still act? For the conflict, what would you verify before submitting?”

**Pass:**
- 4/5 name all three roles; 5/5 name the contracting authority.
- 4/5 state the ACAN challenge deadline (±1 day) and whether they can still act.
- 4/5 state the CA-conflict caveat and say they would verify.
- French-first: no untranslated strings; dates/currency in fr-CA; `lang` attributes correct; 2/2 complete the same task.

**If it fails:** fix the role block or the action verdict; do not add a reason block to compensate.

### Check 4 — Organization watch to public brief (GR seat)

**Participants:** 5 BD/GR leads.

**Task:** follow DND; find a changed chain in the organization watch; select 3–10 chains; create and publish a brief; copy the public URL; open it in a private window; open a chain from the brief.

**Pass:**
- 5/5 follow DND and find the changed chain in <60s.
- 5/5 select 3–10 and publish in <5 min.
- 5/5 open the public brief with no account.
- 5/5 see publication date, data-through date, coverage line and citations.
- 5/5 open the same chain identity from the brief and from pursuit watch.
- 0 briefs without citations; 0 silent updates after a chain changes.

**If it fails:** fix the shared row/chain identity or the artifact header; do not add a separate GR page.

### Check 5 — In-app review latency (replaces digest open rate)

**Participants:** 5–8 watchers over 3 weeks, or the same cohort in a 5-day simulated week.

**Task:** normal work; no email/push. Each weekday inject one alert at 08:00 ET. Measure time to watch-view open, item open and `Reviewed`.

**Pass:**
- 80% of watchers open the watch view within one business day.
- The cohort meets that on 4 of 5 weekdays for three consecutive weeks.
- Badge count matches unread on 5/5 spot checks.
- `Reviewed` resets the baseline and count on 5/5.
- 0 users rely on email or ask for it.

**If it fails:** add an external trigger (M2 email/push) or a stronger shell indicator before claiming the loop; do not blame the user.

### Hard gates (not counted as one of the checks)

- 320px and 1440px, 200% zoom, keyboard-only: no horizontal scroll; the action verdict and date visible without scroll; every target ≥44px; focus visible.
- Every displayed number has a citation and an acquisition receipt in Sources.
- No undated action claim; no diff without two editions; no displayed number without a citation.
- A published brief has a publication date, data-through date, coverage line and a citation for every chain; a changed chain shows `Changed since publication`, never a silent update.
- `prefers-reduced-motion`: no transitions beyond 0.01ms; no ticking countdown.
- EN/FR: no missing keys; `lang` on record text; `<time datetime>` on every date.

---

## 15. Open decisions for the EM/PM

1. **In-app alert computation vs interim `Changed this week` view.** Does M1 compute unread alerts, the badge count and a `Reviewed` baseline server-side, or ship only the `Changed this week` view with a local last-seen timestamp? If the latter, the badge is changes-since-last-view and `Reviewed` is local. Email/push is M2. Decide before the shell wires the badge.
2. **Is the account gate ready for the gated surfaces?** The PM says pursuit watch, organization watch, alerts and brief creation are the gated habit; the record and published brief are public. If auth is not ready, defer the gated surfaces with a clear `Sign in to follow/watch` hand-off; do not ship a local follow that looks synced, and do not fake a gated account.
3. **Saved pursuits in M1?** Watch + organization watch + brief are enough for the first release. Saved pursuits can be M2; do not show a dead button.
4. **Canonical public URL shape.** Choose one chain URL: `/{lang}/procurement/{buyer}/{chainId}#c{n}` (buyer-scoped) or `/{lang}/p/{chainId}#c{n}` (short). Choose one brief URL: `/{lang}/briefs/{id}`. The chain, changes route, citation, brief artifact and redirects must use the same shapes. The list and GR view share `/procurement/dnd?view=changed&since=…`. Decide before citations are minted; a later change breaks forwarded links.
5. **ACAN challenge period source.** Use the published deadline, not a computed legal period, unless the data team confirms the rule and cites it. The UI must not invent a 15-day window.
6. **M2 only — funding identifier confidence.** If the program-code join is not exact, do not ship funding in M2. A missing why section is better than a wrong one. Not an M1 decision.
7. **Contract end source.** Contract expiry is not a recompete date. If a retained record supports a contract end date, show `Contract ends {date}` and no `Act by`. Do not imply a solicitation date we don't have.
8. **Organization watch granularity.** M1 says DND or a branch. Define the branch taxonomy (RCAF, ADM(Mat), bases?) and whether a branch follow includes child branches. The feed identity must match the chain's buyer/end-user fields.
9. **Brief publication model.** Choose frozen snapshot (recommended: dated artifact, `Changed since publication`, `View current chain`) vs living document. Decide unpublish behavior, public URL shape, and whether a workspace-private note can ever be published. Citation integrity requires the artifact to keep its date and coverage line.
10. **Watch view as default home scope.** Is it default for every workspace after sign-in, or only procurement-enabled workspaces? If every workspace, the existing workspace overview moves behind a nav item. Decide before changing the post-sign-in redirect.

---

## 16. Build notes and reuse

- **Status dot:** reuse `.watch-state` (6px) for action/lifecycle; `.feed-flag-dot` (4px) for watched/priority. No new dot sizes, no pills.
- **Rows:** 72px desktop / 88px mobile for procurement; the feed's 64/88 is the base, plus 8px desktop for the action column. Do not add a fourth line.
- **Coverage:** reuse `.feed-coverage` summary/`▸`/`data-state` and the `covered | partial | not-covered | unavailable` enum. Labels stay `Covered / Partial / Not connected / Unavailable`.
- **Dismissal (M2 only):** reuse the `⋯` menu, reason keys (`off-topic`, `term-ambiguity`, `wrong-subject`), `Dismissed by {name}`, `Undo`, and the dismissed disclosure. Do not build it for M1.
- **Dialog:** reuse `PolicyReaderSheet` focus/`showModal`/return-focus behavior for the watch gate and the mobile flag sheet.
- **Breakpoints:** existing `40rem`, `48rem`, `72rem`, `22rem`. Add a `20rem` (320px) rule for the sticky bar, title wrap and Who disclosure.
- **Tokens:** `--ui-success-text`, `--ui-warning-text`, `--ui-destructive-text`, `--muted-foreground`, `--border`, `--aqua-pale`, `--primary`, `--ring`. No new colour system; no brown.
- **Citation URL:** `/{lang}/procurement/{buyer}/{chainId}` with `#c{n}`; stable, public, canonical. The changes route is `/{lang}/procurement/{buyer}/{chainId}/changes`. Do not put session tokens in either.
- **Watch view:** default post-sign-in home for procurement-enabled workspaces. Use the existing `workspace-scope` rail; put a `Badge` count on the `Watchlist` destination (`aria-label` includes the count). Header `Since your last visit`, `Reviewed`, `Last checked`. Ledger order `Needs action today` (pursuit) → `This week` (organization) → `Coming up`. `Reviewed` resets the baseline and clears the count. No email/push in M1.
- **Organization watch:** gated feed over the same list rows; follow state `DND` or branch; route `/workspace/procurement/dnd` with a public `Changed this week` view at `/procurement/dnd?view=changed&since=…`. Same chain IDs, same citations, same diff. No second row grammar.
- **New change while viewing:** revalidate on focus/visibility; insert a `1 new change · just now` strip and the item with `New`; increment the count; `aria-live="polite"`; do not auto-scroll or reorder the row under the cursor.
- **Ingest failed:** show `Watch may be out of date.`; keep the last successful check; disable `Reviewed` with a described reason; do not advance the baseline or clear unread.
- **Brief:** gated composer, public artifact. Routes `/{lang}/briefs/{id}` (public read) and a gated create/publish route. Frozen snapshot; header carries publication date, data-through date, coverage line; each chain block carries a citation; `View current chain` links to the canonical chain. Unpublish is a state page, not a 404.
- **Known gap copy:** `M1 monitors and briefs. It does not explain why DND is buying. The cited reason layer is M2.` / `La version M1 surveille et prépare des briefings. Elle n'explique pas pourquoi le MDN achète. La couche de raisons citées est la M2.` Use it on the organization watch, the brief artifact and the chain footer. No date, no promise.
- **API/MCP:** the chain page links to the JSON record and the MCP tool (`procurement.chain`) in Sources. Acceptance check 5 reads the same record.