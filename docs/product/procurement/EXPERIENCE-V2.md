# Procurement experience — target V2

**Status:** target UX, 2026-12-16. This is a product/design target, not a claim that the
surfaces or data below are built.
**Scope:** public record evidence, vendor discovery/profile, saved lists and watch states,
two-seat workflows, and dated cited briefs/corrections. EN/FR, mobile and assistive technology
are first-class.
**Authority:** M1 boundaries in [BRIEF.md](BRIEF.md), [DECISIONS.md](DECISIONS.md), and
[PLAN.md](PLAN.md) remain in force. V2 does not reopen public access, chain identity, citation,
licence, or money decisions.

## 1. Status labels and guardrails

- **CURRENT** means present in the inspected code/docs.
- **TARGET** means a proposed experience; do not describe it as available.
- **DATA GATE** means the UI must not appear until source coverage, identity, and public-serving
  permission are established.

V2 keeps the M1 promise: **show what changed, whether the reader can still act, and the evidence
behind every material claim.** Vendor discovery extends that evidence graph; it does not turn it
into an endorsement, ranking, or spend-intelligence product.

### Current baseline

| Surface | CURRENT | Not currently established |
|---|---|---|
| Public record | `/{lang}/record/{chainId}`; change-first verdict and amendment panel, three distinct organization roles, award/contract section, coverage and citations. | A traceability drawer; evidence stays in the page's numbered source list and anchors. |
| Entry/list | `procurement-entry.tsx` looks up a federal notice by solicitation number. | A searchable public procurement catalogue or supplier directory. |
| Workspace | Pursuit, organization and unread-alert views reuse the watch ledger. `Reviewed` resets its baseline; pursuit rows can be unwatched. | Vendor watches, user-created vendor lists, alert preferences, or a full pause/snooze state model. |
| Brief | Gated form selects 3–10 chains and creates a dated public cited artifact. | A review/publish step, revision history, or a public correction-submission workflow. |
| Supplier evidence | The M1 award spine intentionally does not retain supplier identity. Contract-history input has a `vendorName` field, but available/matched rows do not establish complete, canonical vendor coverage. Supplier pages are deferred in M2. | A complete vendor corpus, stable vendor identifiers, safe entity resolution, or vendor-level totals. |
| Corrections | Read model distinguishes publisher facts from `our-record` corrections; omissions are not treated as removals. | A public user-facing correction intake, triage queue, or correction SLA. |

**DATA GATE — vendor launch:** do not populate a directory from inferred name matches, an
unapproved source, or a few contract-history rows. Require (1) a source permitted for public
serving under the applicable licence register, (2) source-level citations and retrieval dates,
(3) stable entity identity or an explicit unresolved/ambiguous state, (4) field coverage and
freshness, and (5) review of duplicates and aliases. Until then, show no vendor directory entry
point, no empty promise card, and no fabricated “no contracts” result. Keep FIN-16 proactive
disclosure and its PII excluded as locked in D-08.

## 2. Information architecture

### Target navigation

Keep the current CivicSignal shell and procurement path; add only two public destinations when
the data gate passes:

1. **Procurement** — solicitation lookup/current covered notices; search and filters.
2. **Vendors** — directory/search, only when vendor coverage is public and useful.
3. **Watch** (signed in) — one home for pursuits, organizations, and vendor lists.
4. **Briefs** (signed in to create; public to read) — dated snapshots and their correction state.

Do not fork the chain page by persona or create separate “capture” and “GR” products. Public
records remain readable without an account. Watch/list management and brief creation remain
gated; a published brief remains public.

### Page hierarchy

**A. Public procurement record (CURRENT, refined TARGET)**

1. Shell, language, back link, public/freshness state.
2. Record identity: notice type, title, solicitation, published language.
3. Action verdict and official-source action.
4. Latest change and field-level diff (or explicit diff-unavailable state).
5. Amendment timeline.
6. Who: buyer, contracting authority, end user as separate labelled, cited roles.
7. Requirement and, where supported, award/contract evidence.
8. Sources, coverage, observation state, licence/attribution.

**TARGET refinement:** add a nearby **Evidence** action to citation markers and evidence-bearing
fields. It opens a traceability drawer without replacing the inline evidence list (§3).

**B. Vendor directory/search (TARGET; DATA GATE)**

1. Heading, concise scope and coverage/freshness summary.
2. Search field (“Vendor name or identifier” only for identifiers actually supported).
3. Filters: source coverage, contract/award evidence, date range, and optional buyer/organization.
   Show only filters whose values are in covered data; do not imply a complete market.
4. Result count and active filters with individually removable chips rendered as text, not
   colour-only pills.
5. Dense results: published vendor name, identity confidence/state, recent cited contract evidence,
   coverage date, and an explicit compare/select control.
6. Empty/error/partial state with reset or retry action; never imply that no result means no
   contracts.

**C. Vendor profile (TARGET; DATA GATE)**

1. Published name and known aliases, with source/citation and identity state.
2. Coverage statement: sources, date range, last checked, known gaps.
3. Contract and amendment timeline, newest event first; each event links to its procurement chain
   and source evidence.
4. Evidence table by contract, with buyer/contracting authority/end-user roles kept distinct,
   dates and any value shown only with its basis/currency.
5. Related public procurement records, not an unexplained recommendation.
6. “Report a correction” entry point and correction history, if that intake is staffed.

No supplier score, risk label, inferred relationship, total spend, or “incumbent” claim without
separately approved evidence and methodology. Never add amounts across notices, contract history,
or excluded disclosure sources. An unresolved identity is a visible boundary, not a forced merge.

**D. Saved lists and watch (CURRENT foundation, TARGET extension)**

1. Watch home: “Since your last visit”, unread count, last checked, `Reviewed`.
2. Scope switcher/sections: **Pursuits**, **Organizations**, **Vendor lists**. Keep one ledger and
   one chain identity; scope is context, not a duplicate record.
3. Saved vendor list: name, member count, last updated, sharing state, and visible coverage.
4. Each list item: entity name, watch state, most relevant dated evidence/change, citation, and
   remove/manage action.
5. Alert state per item/list: **Watching**, **Paused**, **Removed**; explain what events are
   included and last successful check. No email/push is implied by M1. Add channels only after a
   separate product and delivery decision.

**E. Briefs (CURRENT creation/public artifact, TARGET refinement)**

1. Select 3–10 existing public chains; search/filter without losing selected items.
2. Review title, prepared-by label, language, included chains, citations, coverage and date.
3. Publish one immutable, unguessable public snapshot; copy/share its URL.
4. Brief reader: publication date, data-through date, coverage/gaps, ordered chain sections,
   citations, current-record links, and correction/version banner where applicable.

Do not silently rewrite an already shared artifact when a source changes. A correction produces a
new dated revision/superseding snapshot, while the old URL explains its status and links to the
current revision.

## 3. Record evidence drawer

**TARGET, additive only.** Inline citation markers (`[n]`), exact source URLs and the numbered
source list remain visible and linkable as they are today. A drawer is a faster inspection path,
not the sole place evidence can be found and not a replacement for a durable `#citation-n` URL.

- Desktop: non-modal side panel when opened from a citation; preserve the record in view.
- Mobile/320px: full-height modal dialog with a clear title, close button, and return focus. It
  must not cover the cited fact without a reliable way back.
- Content: cited source and record ID, edition/amendment, field supported, published/retrieved
  dates, source language, exact URL, provenance (`Buyer` / `Publisher` / `Our record`), and
  licence/coverage note when relevant. Show both sides of a conflict; do not adjudicate silently.
- Include `Open official source` and `View all sources`. Copyable citation includes the public URL
  and anchor, without session tokens.
- Clicking a citation marker still resolves its page anchor for signed-out readers. The drawer
  may open from a separate “Evidence” control; do not change citation links into drawer-only
  buttons.
- If no valid citation exists, do not show the unsupported fact as established evidence. Explain
  “Not shown: no official citation available” where a withheld count helps explain coverage.

## 4. Search, compare, save

### Search and filters

Use the platform search field and existing list/filter grammar. Search is explicit and forgiving
of ordinary punctuation/case, but exact identifiers must not fuzzy-match a different entity.
Filters update the URL and announce result counts; `Clear all` restores the default view. Display
active filter names and values in EN/FR. Preserve current query, filters, sort and focus when
opening a result and returning.

Do not expose an unsupported vendor filter in procurement notices, or vendor fields in a directory
before the DATA GATE. A coverage note travels with search results: “No matching records in the
covered sources” is not “this supplier has never held a contract.”

### Compare list

**TARGET:** select up to three vendors for a compact side-by-side comparison. Compare only
source-backed dimensions: identity status/aliases, cited contract records, buyer and contracting
authority, contract dates, amendments, and field-level coverage. Each cell has its evidence link.
Missing information is “Not available in covered sources”; it is not a zero or a negative signal.
No composite score, rank, or default “best” ordering. At 320px, stack vendor columns as labelled
sections with the dimension heading repeated; no horizontal scrolling.

### Saving and watching

- Save a vendor to a named list or create a list inline; preserve selection if sign-in is required,
  returning to the same results and query after authentication.
- Removing a member is reversible with an inline Undo; deleting a list names the list and member
  count and requires confirmation.
- Watch controls announce their exact event scope: e.g. new award, published amendment, or source
  correction. Do not promise events a source/cadence cannot support.
- `Paused` stops new alerts but retains the saved item; `Removed` is reversible from Undo and does
  not erase the public record. `Reviewed` advances the workspace baseline only after a successful
  check; a failed check leaves unread state unchanged.
- Alert rows contain the entity/chain, what changed, date, action if one exists, and citation.
  Opening marks one item read; `Reviewed` clears the current ledger without deleting the
  organization’s “This week” history.

## 5. Two equal seats, one evidence model

| Seat | Primary job | Default path | Key actions |
|---|---|---|---|
| Capture / proposal lead | Decide which pursuits need attention; track bid-relevant changes and relevant suppliers. | Pursuit watch → actionable chain → evidence → saved vendor list. | Watch a pursuit, inspect a diff/source, compare up to three verified vendors, save a vendor list, include the chain in a brief. |
| BD / government-relations lead | Monitor an organization’s activity and share a dated, citable view with colleagues. | Organization watch → “Changed this week” → same public chain → brief review/publish. | Follow an organization, review new/changed/planned/ACAN/awarded chains within actual coverage, compile and share a brief, correct/supersede it when facts change. |
| Procurement analyst | Verify source lineage and reconcile partial/conflicting records. | Search → record/profile → evidence drawer → source/correction history. | Trace every key field to a source, compare editions, see conflicts and missing coverage, submit a correction with evidence. |
| Supplier | Understand public record and discover how to correct a factual error; no special account assumed. | Public record/profile → evidence → report correction. | Read without a login, see what is published vs CivicSignal’s own note, submit a correction safely, track a public status/reference if offered. |

Same chain IDs, citations, diff and correction semantics apply in pursuit watch, organization watch,
vendor profile links and briefs. The GR “why/context” layer remains separate and follows its M2
precision gate; this UX does not relax it.

## 6. Brief sharing and corrections

### Brief creation

**CURRENT:** one form collects title, prepared-by/name, seat and 3–10 chain selections, then
publishes on submit.

**TARGET:** two deliberate steps, not a wizard:

1. **Choose evidence:** search/select 3–10 chains; sticky count on mobile; selected items remain
   selected when filtered.
2. **Review and publish:** edit title/prepared-by, choose EN or FR, inspect the snapshot date,
   sources/coverage and selected-chain order; explicit `Publish public brief`.

Return to the same selection and preserve it on validation failure. Before publish, explain that
the brief is public and dated. After publish, provide `Copy link`, the public preview and a
human-readable publication timestamp. Avoid a separate share step; copying the URL is sufficient.

### Correction model

**TARGET; no correction intake is currently built.** Distinguish:

- **Publisher amendment/correction:** new source edition; appears in the existing chain timeline
  with publisher provenance and a field diff only when two comparable editions exist.
- **CivicSignal correction:** clearly labelled “Our record”; never presented as a buyer change and
  never changes the buyer’s action verdict by itself.
- **User report:** private submission until reviewed. Ask for the affected field, explanation,
  optional contact details, and an official supporting URL/document. Make contact optional where
  possible; warn not to submit sensitive or personal information. A submission does not alter the
  public page or alert users that a claim has been accepted.

Correction states: **Received** (private reference), **Under review**, **Accepted** (dated
`Our record` correction with rationale/evidence), **Not applied** (plain explanation), **More
evidence needed**, **Superseded**. Public correction history shows accepted changes and source
provenance; it does not expose reporter identity or private notes. If review is unavailable, hide
the intake rather than collect reports without an owner.

When a brief includes a corrected chain, retain its original snapshot and show a dated notice:
“This brief has a newer correction” with links to the corrected revision and current chain. Never
silently mutate citations, titles or evidence inside a published snapshot.

## 7. States and bilingual labels

Every page defines loading, empty, error, partial, stale, conflict and success before implementation.
Keep the M1 dot-plus-word status grammar; no colour-only state or invented confidence score.

| State | Target behaviour/copy (EN / FR) |
|---|---|
| Loading | Skeletons with `aria-busy`; keep filters/selection usable where safe. “Loading vendors…” / “Chargement des fournisseurs…” |
| Empty search | “No vendors match these filters.” / “Aucun fournisseur ne correspond à ces filtres.” Offer `Clear filters` / `Effacer les filtres`; distinguish this from absent source coverage. |
| No covered data | “Vendor records are not available in the covered sources.” / “Les dossiers de fournisseurs ne sont pas disponibles dans les sources couvertes.” No zero-results claim about the market. |
| Error/store unavailable | Preserve query, filters and list selection; state that saved changes were not deleted; offer `Try again` / `Réessayer` and official-source links where available. |
| Partial | “Partial coverage — some contracts or amendments may be missing.” / “Couverture partielle — certains contrats ou avenants peuvent manquer.” Name the source/fields and last check. Keep good sections visible. |
| Stale | “Data through {date}; checked {date}. Verify the official source before acting.” / “Données au {date}; vérifiées le {date}. Vérifiez la source officielle avant d’agir.” Never convert a stale date into a current alert. |
| Conflict | “Sources disagree about {field}. We show both claims.” / “Les sources ne concordent pas sur {field}. Nous affichons les deux affirmations.” Cite each claim and avoid forced vendor/organization merges. |
| Diff unavailable | “An amendment arrived; we can’t show a field-level diff. Read the official amendment before acting.” / “Un avenant est arrivé; nous ne pouvons pas afficher les différences par champ. Consultez l’avenant officiel avant d’agir.” |
| No citation / withheld | “Not shown because no official citation is available.” / “Non affiché, car aucune citation officielle n’est disponible.” Never render a ghost row or unsupported detail. |
| Compare unavailable | Keep other verified columns; “Not available in covered sources” / “Non disponible dans les sources couvertes.” Do not imply a negative finding. |
| Correction pending | “Report received; this has not changed the public record.” / “Signalement reçu; cela n’a pas modifié la fiche publique.” Only show if a real, staffed workflow exists. |
| Brief superseded | “A newer corrected version is available. This snapshot remains dated {date}.” / “Une version corrigée plus récente est disponible. Cet instantané demeure daté du {date}.” Preserve the old snapshot. |
| Successful save/watch | Announce “Saved to {list}” / “Enregistré dans {list}”; offer Undo. For watch, name the entity and alert scope. |

### Bilingual rules

- All navigation, filters, validation, alerts, correction states and empty/error copy have EN/FR
  strings; French is a full surface, not English fallback.
- Published titles, organization/vendor names and source quotations stay in their published
  language. Mark differing-language text with `lang`; use an official French source/version when
  available and disclose when it is not.
- Keep language choice in the URL and preserve search, filter, sort, selected rows, citation anchor
  and focus when switching.
- Localize dates, decimal/group separators, currency and punctuation (`fr-CA` conventions).
  Preserve the source’s time and timezone caveat; never infer a timezone.
- Suggested labels: **Vendor directory / Répertoire des fournisseurs**; **Search vendors /
  Rechercher des fournisseurs**; **Compare / Comparer**; **Saved lists / Listes enregistrées**;
  **Watching / Suivi**; **Paused / En pause**; **Report a correction / Signaler une correction**;
  **Evidence / Preuves**; **Source coverage / Couverture des sources**.

## 8. Mobile, keyboard and screen-reader contract

- At 320 CSS px and 200% zoom: one column, no horizontal scroll, no clipped dates/IDs, visible
  labels and results count. Search/filter controls wrap; filters can use a labelled disclosure.
- All interactive targets are at least 44×44 CSS px with visible focus. Do not make a whole row a
  single ambiguous control when it also contains compare, save, cite, or remove actions.
- Use semantic headings, lists, `<dl>` for labelled facts, real buttons/links, and table headers for
  desktop comparison. Mobile comparison stacks with repeated headings, not a sideways table.
- Drawer/dialog traps focus only while modal; Escape closes; focus returns to the exact citation or
  button that opened it. Non-modal desktop evidence panel does not steal focus or block page use.
- Citation navigation announces source number/title and moves focus to the matching inline source
  row; drawer open/close state is announced. Source link names identify destination, not just
  “Open”.
- Search result count, filter changes, save/watch, new alerts, correction submission and publish
  success use concise polite live announcements. Do not announce a whole refreshed result list.
- Diff remains static reading content, not a live region. Label before/after, insertion/deletion,
  provenance and action in text; colour and arrows are supplementary.
- Respect reduced motion; no auto-scroll or row reorder under the pointer/focused item. No fixed
  sticky action bar when it obscures the keyboard focus or screen magnifier.
- Preserve the M1 fail-closed action rule: no guessed deadline, timezone, vendor identity,
  completeness, or action verdict. Link the official notice/source when coverage is incomplete.

## 9. Step counts and component reuse

| Task | Target steps | Reduction rationale |
|---|---:|---|
| Find a public procurement record | 1: enter solicitation or search/filter covered notices; 2: open result. | Keep direct solicitation lookup; don't add an organization-selection step for a single scope. |
| Verify a cited fact | 1: activate citation/Evidence; 2: inspect source or open official record. | Drawer is an optional shortcut; inline source anchors remain one-step deep links. |
| Find and compare vendors | 1: search/filter and select up to 3; 2: compare evidence. | Don't require a saved list or account just to compare public data. |
| Save/watch vendor | 1: choose/create list and watch scope; 2: confirm saved state/alert coverage. | Inline list creation; no separate settings wizard. Sign-in return preserves the task. |
| Follow an organization/pursuit | 1: activate Follow/Watch; 2: confirm scope and resulting ledger state. | Reuse current gate/toggle pattern; don't create another onboarding flow. |
| Create/share a brief | 1: select 3–10 chains; 2: review and publish/copy URL. | Consolidate title, seat, language and coverage into review; no separate share wizard. |
| Report a correction | 1: choose affected field and provide evidence; 2: review privacy/publication note and submit. | Do not ask for account creation or reporter biography before the evidence. Staffed workflow is a gate. |

### Reuse before adding components

**CURRENT patterns to extend:** `CivicSignalShell`; house Button/Input/checkbox/dialog; procurement
dot/status and row grammar; `.feed-coverage` disclosure; `DescriptionList`/table patterns; current
`ProcurementRecordPage`, numbered `CitationLink` + inline source rows; `ProcurementWatchPage`
ledger, `Reviewed` baseline, and error surface; existing brief selection/count validation and
public artifact. Keep state text-based, cited, bilingual and URL-addressable.

**TARGET compositions (not claims of existing components):**

- `EvidenceDrawer` composed from the existing dialog/focus-return behaviour and citation data.
- `VendorSearchResults` reusing feed/list rows and coverage disclosures.
- `VendorCompare` using existing table/list semantics, stacked on narrow screens.
- `SavedVendorList` reusing watch-row, count, undo and empty-state patterns.
- `VendorTimeline` reusing the chain amendment timeline and provenance labels.
- `BriefReview` reusing current selection/count and public cited chain blocks.
- `CorrectionStatus` reusing text status + citation/provenance grammar; only after workflow ownership.

Do not introduce a second shell, badge/status vocabulary, colour system, custom select, or
unlabelled icon control. Extend the shared procurement data/read model only after the data gate;
do not make a parallel vendor identity table in the UI.

## 10. Persona acceptance scenarios

These are **TARGET** acceptance scenarios; current M1 code is not evidence that vendor scenarios
pass.

### Capture/proposal lead

1. From a 320px phone, searches a solicitation, opens the public chain, reads the latest change,
   and follows its citation to the exact official edition without signing in.
2. Adds a sourced, identity-resolved vendor to a saved list and compares it with up to two others.
   Every displayed contract/amendment has a citation; missing/ambiguous vendor evidence is labelled,
   not guessed. If the vendor corpus is not ready, the directory is absent rather than misleading.
3. Watches a pursuit/vendor list, sees alert scope and last checked time, then pauses without
   deleting the saved list. A stale/failed feed cannot be marked reviewed as current.

### BD / government-relations lead

1. Opens organization watch and “Changed this week” with the same chain IDs and citations as the
   capture lead; there is no separate GR copy of a record.
2. Selects 3–10 chains, reviews coverage and language, publishes a dated brief, and copies a
   public URL. A colleague opens it signed out and can follow each citation.
3. When evidence changes, the old brief remains a dated snapshot and points to a new corrected
   revision; no link or claim is silently overwritten. No unvalidated M2 context is presented as
   causal explanation.

### Procurement analyst

1. Keyboard-navigates from a field to its citation and evidence drawer; reads source, edition,
   field, date, language and provenance; returns focus to the originating field.
2. Encounters a conflicting buyer/vendor identity and sees each cited claim plus an explicit
   unresolved state. No hidden merge or synthesized total is shown.
3. Submits a correction with an official source, receives a reference and pending-state message,
   and sees that submission did not change the public record. On acceptance, public correction
   history identifies CivicSignal’s correction and its evidence without exposing reporter details.

### Supplier

1. Opens a public record/profile and understands which facts came from the buyer/publisher and
   which are CivicSignal annotations; no account or paywall blocks evidence.
2. Reports a factual error in two steps, can omit contact information, receives a clear privacy
   notice and reference, and is not told the correction is accepted until review is complete.
3. If a record is stale, partial or not linked confidently to the supplier, sees that limitation
   and the official source instead of a false “no record” or a mistaken profile.

## 11. Release gates for this target

Before any vendor directory/profile is described as available:

1. Document source and public-serving permission, field-level coverage, freshness/cadence and
   exclusions; keep FIN-16 out unless separately authorized.
2. Establish stable vendor identity and alias/conflict behaviour; audit a representative sample,
   including ambiguous and shared contract rows. No name-only auto-merge.
3. Verify every displayed value, date, award/amendment and identity link against its cited record;
   never sum across unlike sources.
4. Test no-data, partial, stale, conflicting, correction-pending and unavailable states in EN/FR.
5. Test 320px, 200% zoom, keyboard-only, screen-reader focus/announcements, and no horizontal
   overflow.
6. Validate capture and BD/GR tasks with users separately; supplier and analyst scenarios require
   independent usability review. Do not infer market usefulness from engineering fixtures.

Until these gates pass, ship the existing M1 procurement experience honestly and leave the vendor
entry point out.
