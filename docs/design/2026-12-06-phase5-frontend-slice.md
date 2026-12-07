# Phase 5 frontend slice — deadline, week-change, file-linking prompt

**Status:** design spec for EM build, 2026-12-06. No app code in this slice.
**Grounding:** RECONCILED-PLAN Sec. 10 item 15 (reordered G-12 Phase 5:
(i) deadline-or-not-stated, (ii) deterministic week-change, (iii) explicit
file-linking prompt, then AI brief modes / onboarding 2-4 / digest);
docs/evidence/2026-12-05/grounded-uat.md (cosmetics file: feed truthful but
cannot verify the consultation deadline or a week-specific change);
components at origin/main 322b141+ (services/home/app/policy-file-feed.tsx,
workspace-procurement.tsx, routes/policy-file.tsx,
src/web/policy-file-feed.ts, src/routes/workspace-feed.ts,
src/procurement/workspace.ts + chain.ts).
**House system:** existing tokens only; no pills, no colour-only state,
44px interactive targets, EN/FR parity for every string, 64px desktop /
88px mobile feed rows unchanged, coverage line stays a separate grammar.

Global non-goals for all three slices: scheduled digest/delivery,
onboarding slices 2-4, AI brief synthesis/framing, semantic merging into
Likely/Passing. Semantic "Search related" stays separate/untrusted and is
untouched by this spec.

---

## (i) Deadline-or-not-stated on action-bearing rows

### Problem (UAT)

The cosmetics file note says "verify the closing date in the Gazette
notice"; the feed neither states a deadline nor admits that none is
stated. Today deadline renders only inside committee meta for
kind=call (policy-file-feed.tsx committeeMeta, "Due {date}") and in the
reader as a raw meta.deadline value. Gazette rows carry
consultation_deadline server-side but surface it only in the Gazette
reader metadata. Absence of a deadline is currently ambiguous: not
searched, not applicable, or genuinely not stated?

### Rule

Show a deadline line only on action-bearing kinds, defined by a
server-derived allowlist (see Data contract). On those kinds the line is
always present: stated date, or an explicit not-stated sentence. On all
other kinds, no deadline line at all — absence there means "not
applicable", never "not stated". Dates are never inferred, parsed out of
titles, or borrowed from a neighbouring record.

### Exact copy

Row line (the existing why-slot under meta; text, no dot/colour):

| State | EN | FR |
|---|---|---|
| Stated | Due {date} | Échéance {date} |
| Action-bearing, not stated | Due: not stated | Échéance : non indiquée |

Reader metadata row (label/value pair, replaces the raw value):

| State | EN label / value | FR label / value |
|---|---|---|
| Stated | Deadline / {date} | Échéance / {date} |
| Not stated | Deadline / Not stated in this record | Échéance / Non indiquée dans ce document |

{date} is always formatDate(value, language) from policy-file-feed.tsx
(en-CA/fr-CA, UTC for date-only strings). No raw ISO anywhere — this also
fixes the Gazette reader, which today prints meta.deadline verbatim.
No time-of-day is added when the source gives a date only; no time-zone
claim is invented.

### Where it renders

- Row: deadline takes the why-slot. Precedence in FeedRow:
  deadline line (action-bearing kinds only) replaces the matched-term why
  clause in the row; the match reason remains available in the reader
  ("Match reason" metadata row already exists). Structural-link
  provenance still wins over both (whyClause structural-first, G-21).
- Reader: one metadata row as table above, for action-bearing kinds
  only. Gazette reader keeps its existing metadata set; the deadline row
  value goes through the same stated/not-stated copy (no second grammar).

### Accessibility

Meaning is carried by words, never colour: stated vs not-stated differ
in text; no red/amber treatment for passed deadlines in v1. The row line
is plain text after title+meta in reading order; the reader row is a
dt/dd label-value pair, so screen readers announce "Deadline, Not
stated in this record" without extra sr-only scaffolding. Keep the line
outside the row-open button exactly as the current why-slot is, so the
button's accessible name stays title+meta.

### Components touched

- services/home/app/policy-file-feed.tsx — FeedRow why-slot precedence;
  committeeMeta due segment (keep, now fed by the same helper);
  readerMetadata + gazetteReaderMetadata deadline rows; copy EN/FR
  additions above.
- services/home/app/app.css — no new rules expected; deadline reuses
  .feed-row-why. Verify at 320 that the not-stated line fits the 88px
  row (title 2 lines + meta 1 line + why 1 line); if it clips, the
  mobile meta-short segments must drop one segment for action-bearing
  rows (deadline outranks committee code on mobile).

### Data contract — EM gaps

1. Deadline-state generalization (required). meta.deadline is
   populated today only for committee kind=call
   (workspace-feed.ts metadataDate('call', …)) and Gazette
   consultation_deadline. The client cannot distinguish "not stated"
   from "not applicable" without a server signal. EM to add to
   FeedMeta: deadlineState: 'stated' | 'not-stated' present only on
   action-bearing kinds (committee call; Gazette records whose source
   schema has a consultation-deadline field). stated iff a deadline
   value was emitted. All other kinds: field absent.
2. Normalize emitted deadlines to ISO dates at the emission boundary
   (committee metadataDate, Gazette row). deadlineAt already must be
   ISO datetime (schema); deadline is an unconstrained string — tighten
   in feedRecordSchema or normalize before it, so formatDate never
   falls back to printing a raw source string.
3. Gazette supplement gap: gazetteSupplementRecord emits no
   deadline; if supplements can carry consultation deadlines, map them
   or leave deadlineState absent (not "not-stated") until source
   evidence exists. Never guess.

### Responsive

1440: unchanged 64px row, deadline in why-slot. 320: 88px row, title
clamps to 2 lines, meta switches to short segments; deadline line must
remain visible (it is the action answer) — drop a meta segment before
dropping the deadline.

### Acceptance screenshots

EN 1440: call-for-briefs row with stated deadline; Gazette consultation
row with stated deadline. EN 320: action-bearing row with not-stated
line visible in 88px row. FR 1440: reader open on a not-stated
action-bearing record showing Échéance / Non indiquée dans ce document.
Negative frame: Hansard row showing no deadline line.

### Non-goals (i)

No deadline sorting, no "closes in N days" countdowns, no passed-deadline
colouring, no calendar integration, no deadline extraction from
Hansard/bill text.

---

## (ii) Deterministic week-change per file

### Problem (UAT)

Answering "what changed this week?" currently requires hand-setting
From/To in Filters. The complete-week view works (0 likely + 1 passing)
but is undiscoverable and carries no baseline: every return visit looks
identical, so analysts cannot tell new from seen.

### Semantics copied from procurement watch

Reuse, do not reinvent (workspace-procurement.tsx,
src/procurement/chain.ts buildWatchView, src/procurement/workspace.ts):

- A per-user baseline (reviewedAt). Reviewed moves the baseline
  to now; it does not delete the current week view. Existing copy pattern:
  EN "Reviewed moves the baseline to now. It does not delete This week."
  FR "Examiné déplace la base à maintenant. Cela ne supprime pas Cette semaine."
- Header grammar: {n} new · Since {baseline date} plus a 44px
  Reviewed button (procurement pattern → house Button size=touch).
- Unread = item date strictly after baseline; window membership =
  date on/after since. Keep that asymmetry; it is what makes
  "Reviewed today, then one new record" read correctly.

Divergence from procurement, deliberate: procurement pursuit scope uses
since=0000-01-01 when never reviewed (everything unread). For a policy
file that would label the whole feed "new" on first visit. Instead:
no baseline → window = last 7 days ending at the feed's coverage
check time (or latest record date), labelled as a 7-day window, and
Reviewed establishes the baseline. Label copy below distinguishes the
two; the baseline date rides in the copy either way.

### What counts (v1, honest scope)

Publication-date novelty only: a record counts when its normalized
record date falls in (baseline, now]. Feed records are immutable
publications — there is no per-record changedAt for committee/Hansard
rows, so v1 says "New", never "changed", for the general feed. The
Gazette lane already has added/corrected/removed events
(policy-gazette-view.tsx); v1 does not fold those into the file strip —
flagged as a later unification, not silently approximated.

Window computed over classified Likely + Passing, non-dismissed rows
(respects relevance and dismissal, the file's own judgement), ignoring
type/language/date filters. Records with no usable date (Gazette watch
terms, dateless structural snapshots) are excluded from the count; when
count > 0, one muted footnote:
EN "{n} records have no date and are not counted."
FR "{n} documents n’ont pas de date et ne sont pas comptés."

### Placement and copy

A summary strip at the top of the Feed section, above Likely related,
below the coverage line. It is a strip, not a new page or tab.

| State | EN | FR |
|---|---|---|
| With baseline, n > 0 | {n} new since {date} + Reviewed button | {n} nouveaux depuis le {date} + Examiné |
| With baseline, n = 0 (quiet) | No new records since {date}. + Reviewed button | Aucun nouveau document depuis le {date}. + Examiné |
| No baseline (first visit) | {n} new in the last 7 days ({from}–{to}) + Reviewed button | {n} nouveaux dans les 7 derniers jours ({from}–{to}) + Examiné |
| No baseline, quiet | No new records in the last 7 days ({from}–{to}). | Aucun nouveau document dans les 7 derniers jours ({from}–{to}). |
| Baseline note (under strip, muted) | Reviewed moves the baseline to now. It does not delete this week. | Examiné déplace la base à maintenant. Cela ne supprime pas cette semaine. |
| Unavailable | Week change unavailable — coverage was not checked. | Changement de la semaine indisponible — la couverture n’a pas été vérifiée. |

Dates via formatDate (date only). The sr-only feed status string gains
the new-count ({n} new since {date}) so the existing live region
announces it without a second live region.

### States

- Quiet week: covered sources exist and window is empty → quiet copy
  above. Quiet is a checked claim; it requires coverage.
- Unavailable coverage: no source covered/partial, or loader failure
  → unavailable copy. Never render quiet when coverage is unchecked
  (quiet ≠ unavailable is the whole point of the strip).
- Partial coverage: strip renders, and the existing coverage line
  immediately above keeps its own grammar unchanged (e.g. "Committees,
  Hansard partial · 2 sources not connected"). The strip does not
  restate coverage per-source; no footnote is added. If the window
  contains zero records because a source is not connected, the
  coverage line directly above says so — proximity carries it.
- Error on Reviewed: role=alert line,
  EN "Couldn’t move the baseline. Try again."
  FR "Impossible de déplacer la base. Réessayez." Baseline unchanged.
- No criteria / empty feed: strip hidden; the feed's existing empty
  states own the page.

### Reviewed interaction

Button posts intent=review-file to the existing policy-file action
(fetcher, no navigation, focus stays on the button). On success the
strip recomputes in place: baseline = today, count 0, quiet copy. The
baseline is per-user (personal, like procurement review state): any
file member may set their own baseline; it writes no shared state.
EM to confirm gating: recommend file-read membership
(workspace.policy_view, already middleware on the route), not
canWritePolicy — but if the team prefers write-gated, readers see the
strip without the button, and copy must then not promise Reviewed.

### Components touched

- services/home/app/policy-file-feed.tsx — new WeekChangeStrip
  inside PolicyFileFeed (presentational + fetcher for Reviewed);
  feed status string extended; copy block.
- services/home/app/routes/policy-file.tsx — loader passes
  reviewedAt + checkedAt into feed props; action handles
  review-file intent behind workspace.file_feed.
- services/home/app/app.css — strip layout reusing .feed-group-head
  grammar (label + count, hairline), 44px button via Button touch.
- src/web/policy-file-feed.ts — dateISO normalization + types (below).

### Data contract — EM gaps

1. Review state (required, new). Migration mirroring
   procurement_review_state:
   policy_file_review_state(workspace_id, user_id, file_id, reviewed_at),
   PK per user+file. Read in loader, write via action. Stored
   date-only (procurement slices to day) — keep day granularity,
   compare date strings lexicographically as procurement does.
2. checkedAt is currently dropped. readPolicyFileFeed returns
   checkedAt: null; readPreviewFeed already parses it. Wire it
   through (fallback: max record date) — the no-baseline 7-day window
   and the "checked" honesty of quiet-week depend on it.
3. Normalized record date. meta.date arrives in at least four
   shapes (ISO date, ISO datetime, title-embedded YYYY-MM-DD, French
   long-form). Client-side parsing exists (parseFrenchDate) but must
   not multiply. EM to emit meta.dateISO (ISO date) at the workspace
   feed boundary for every record that has a date; window logic consumes
   only dateISO. Records without one stay uncounted (footnote above).
4. No change to relevance, dismissal, or coverage contracts.

### Responsive

1440: strip is one line (count · since · Reviewed right-aligned).
320: wraps to two lines (count+since, then baseline note; button stays
44px at row end); nothing truncates the count or date. The 7-day range
uses an en-dash and may wrap between dates, never inside one.

### Acceptance screenshots

EN 1440: strip with baseline + n>0 + Reviewed; quiet-week strip.
EN 320: strip wrapped, button 44px, coverage line separate above.
FR 1440: no-baseline 7-day strip. Unavailable state frame (coverage
not checked) — must not show quiet copy. After-Reviewed frame: quiet
copy with today's baseline.

### Non-goals (ii)

No per-record "changed" claims for immutable publications, no digest
email/push of the delta, no team-shared baseline, no replacing the
From/To filters, no Gazette event-stream unification in v1.

---

## (iii) Explicit file-linking prompt

### Problem (UAT + G-14 review)

When no structural link is recorded, the feed empty state says so in a
muted line with no action, and the Linked records section shows the same
sentence above a collapsed disclosure. Analysts must discover the flow;
meanwhile the contradiction (feed claiming "no structural link" in a
filtered view where one exists) undermines trust.

### Rule

The prompt is an explicit CTA into the existing Link-a-record flow.
It never pre-fills a search from watch terms, never suggests a candidate
record, and never infers a link. Diagnosis (no link recorded) comes only
from stored policy_file_structural_link rows.

### Placement (two anchors, one component behaviour)

1. Linked records section (PolicyFileStructuralLinks): when
   links.length === 0 and the user can write, the muted empty sentence
   is replaced by the prompt (copy below) + primary button
   "Link a record" / "Lier un document" (existing addStructuralLink).
   Read-only users keep the muted sentence, no button.
2. Feed no-relevant empty state: the noStructural muted line is
   replaced by the same prompt only when truly no link is recorded
   (computed over unfiltered feed.rows:
   rows.some(r => r.matchReasons.includes('structural-link'))).
   When a link exists but filters hide it, copy becomes
   EN "No structural link appears in this view."
   FR "Aucun lien structurel n’apparaît dans cette vue." — fixing the
   contradiction. The feed button anchors to #structural-links-title;
   on landing, the Linked records disclosure opens and the search input
   takes focus, reusing the existing sessionStorage focus pattern
   (civicsignal.feed.focus dismissal pattern in PolicyFileFeed) with a
   civicsignal.link.focus key consumed by PolicyFileStructuralLinks.

### Exact copy

| Element | EN | FR |
|---|---|---|
| Prompt (both anchors) | No structural link is recorded for this file. | Aucun lien structurel n’est consigné pour ce dossier. |
| Hint | Choose a committee study, report or government response to connect directly to this file. Links are never inferred from watch terms. | Choisissez une étude de comité, un rapport ou une réponse du gouvernement à relier directement à ce dossier. Les liens ne sont jamais déduits des termes de veille. |
| Button | Link a record | Lier un document |
| Filtered-view variant | No structural link appears in this view. | Aucun lien structurel n’apparaît dans cette vue. |
| Unavailable | Linked records are unavailable right now. | Les documents liés sont indisponibles pour le moment. |

Hint deliberately omits bills (B6: bills not connected; the disclosure
itself already renders the bills-not-connected note, PR #67). The
prompt's first sentence reuses the existing noStructuralLinks string
unchanged.

### States

- None recorded + can write: prompt + button in both anchors.
- None recorded + read-only: muted sentence only (existing copy).
- Link recorded, filtered out of view: filtered-view sentence, no
  prompt, no button (the link is one scroll up in Linked records).
- Links unavailable (list load fails): unavailable copy in Linked
  records section; prompt and button hidden; feed empty state shows
  neither sentence (it cannot claim a negative it did not check).
- Disclosure already open / navigated via prompt: focus lands on
  #structural-link-query; Escape/close returns focus to the button —
  follow the existing details+fetcher patterns, no new dialog.

### Components touched

- services/home/app/routes/policy-file.tsx —
  PolicyFileStructuralLinks: controlled open state, prompt block,
  sessionStorage focus consumption, focus the query input on open.
- services/home/app/policy-file-feed.tsx — FeedResults empty state:
  new props hasStructuralLink: boolean, canLink: boolean; prompt
  anchor button (44px min-height, link-styled like .feed-show-all
  but with touch sizing).
- services/home/app/app.css — prompt block reuses .muted +
  .feed-empty-actions; no new visual objects. Button uses existing
  Button touch in Linked records; feed anchor gets min-block-size: 44px.
- Loader passes canWritePolicy (already in record) — no new data.

### Data contract — EM gaps

None for the prompt itself: links already loads in the route loader,
and structural rows already carry structural-link in feed.rows.
One robustness gap: loader list(actor) failures currently propagate —
EM to catch and surface linksUnavailable so the state above exists
instead of a whole-page error. (Same pattern as flags/dismissals
catching in readPolicyFileFeed.)

### Responsive

1440: prompt block in Linked records under the section heading; feed
empty-state prompt under the no-relevant sentence. 320: hint wraps to
~4 lines, button full-row-start 44px; disclosure opens inline (existing
.feed-filters panel behaviour), input is size=touch, no horizontal
overflow — verify with a long file title above the section.

### Acceptance screenshots

EN 1440: Linked records prompt (empty file, writer) and feed
no-relevant prompt in the Nov 16-20 week view. EN 320: prompt + button
after navigating from feed (disclosure open, input focused). FR 1440:
reader-role file showing sentence-only state. Filtered-view frame:
link exists, date filter excludes it, filtered-view sentence shown.

### Non-goals (iii)

No suggested links, no term-derived candidates, no pre-filled search,
no bill linking, no auto-attach on save/flag. The prompt creates
nothing; only the existing explicit Link/Unlink flow mutates links.

---

## Build order and sizes (for EM scheduling)

| Order | Slice | Size | Why this order |
|---|---|---|---|
| 1 | (iii) File-linking prompt | S (FE-only, ~0.5d) | No backend contract; reuses existing disclosure + focus pattern; immediately actionable in the UAT week view where the gap was found. B6 bills-note already landed (PR #67). |
| 2 | (i) Deadline-or-not-stated | M (FE S + API M) | FE is small (why-slot + reader rows), but depends on EM's deadlineState generalization + ISO normalization. API contract can land in parallel with (iii) FE work. |
| 3 | (ii) Week-change | L (API L + FE M) | New review-state migration, checkedAt wiring, dateISO normalization, Reviewed action, strip UI, and the quiet-vs-unavailable honesty logic. Largest risk is date semantics, not pixels — schedule it after (i)'s date normalization exists, since both share the ISO-date boundary work. |

Shared prerequisite worth landing with (i): the ISO-date emission
boundary (dateISO / normalized deadline). It de-risks (ii) and kills
the raw-ISO class of bugs in both.

Acceptance for the whole Phase-5 frontend item: the three slices above
visible on the grounded cosmetics file — deadline answerable from the
row/reader without opening the Gazette notice, week-change answerable
without manual From/To, and the missing-link state one click from the
existing flow — in EN and FR, at 1440 and 320, with coverage always
stated separately from both relevance and novelty.