# CivicSignal monitoring experience

**Status:** target experience with a 18 December 2026 current-state boundary note, not a statement of hosted capability
**Scope:** morning inbox, file timeline, review and ownership, coverage/freshness, digest preview, and brief handoff.
**Product basis:** `docs/MONITORING-STRATEGY.md` §§1–6, 10–11; current file-feed and policy-file surfaces; `docs/product/monitoring/FRICTION.md`.

## Product boundary and design rules

**Locked baseline (16 Dec):** no shared team Reviewed baseline; revision history is append-only and the current file view is derived live. Preserve corrections, withdrawals, original translations and previous states; keep conflicts side by side rather than auto-merging facts. Per-user unread remains. Question-only files search only the question’s language until explicit terms exist. File editors can assign/resolve; viewers are read-only. Freshness follows source-specific cadence. External brief publication is permission-gated by customizable RBAC. Urgent alerts are per-person/per-file opt-in, using permissioned native notifications plus non-blocking in-app toasts. These are product decisions, not implementation claims.

The target is one morning desk across the files a member is authorized to read—not a cross-tenant search or export. Every item retains its file boundary, source, original language, event date, first-seen time, match reason, and official link. A combined personal inbox does not grant combined sharing rights. Client-ready output always names its audience and requires an explicit content review.

Current tree (18 December 2026, not a hosted deployment claim): the workspace Inbox is inbox-first with a **durable, cursor-paged cross-file personal unread Inbox** delivered in this source tree (M05 Stage 1: default page size 20, max 50, newest-first keyset cursor bound to the workspace over the existing Home D1 `policy_file_event` and `policy_file_event_read_receipt` tables, URL-backed page state, exact unread totals and per-file counts across pages, no migration, backfill or persisted snapshot; paging writes no read receipts and marks nothing read; personal unread stays separate from shared workflow) and coverage gaps; setup autosaves drafts that can be resumed or discarded in Policy files; existing files edit criteria in place with an audited revision; the cross-file Feed explains match reasons, supports flags, dismiss with undo, proof-gated Save to file / Add to brief only where server proof exists, and opens the shared reader in place; live clips have one-action `cite-clip-to-brief` alongside Cite this clip; saved briefs have immutable snapshots with RBAC-gated internal/external share links, revocation, correction status, revision and replacement links; custom workspace roles have guarded capability editing and append-only audit; and procurement has catalogue links, signed-in watch confirmation, server-paged brief search/pinning and observation-dated public briefs. Personal unread/review remains independent of shared workflow. S8 assignment, backup, due date, resolve and reopen are delivered in this source tree through additive migration `services/home/auth-migrations/0028_policy_file_event_workflow.sql`; hosted use requires an operator to apply migration 0028. M01 source-observation semantics still require conservative wording; do not infer a verified all-clear from current UI wording. Digest preview is preview-only; there is no scheduled digest or notification delivery. S4 proof expansion remains deferred; the S9 source×language coverage matrix Stage 1 is delivered in this source tree as additive live-preview API/UI only with optional `languages.en/fr` cells, closed states and structured reason codes, strict all-clear, and conservative mixed cross-file rollup, with live-preview cells kept separate from durable Gazette lanes in Inbox/Watchlist and no migration, backfill or persisted coverage snapshot (S9 Stage 2 persistence remains deferred), and no hosted deployment claim. M05 is **partial / Stage 1 only**: durable cross-file Inbox unread paging is delivered in this source tree, but durable source cursors and complete monitoring/replay guarantees for the cross-file Feed remain bounded (the Feed stays a bounded live preview), visible review snapshot-position semantics beyond the personal visit baseline and explicit filtered/selected-set truth are still not built, and the full M05 replay acceptance scenario (257 revisions, interrupt page 3, replay twice, older insert + correction), a unified evidence list, and full revision comparison/timeline remain outstanding. Still **target, not implemented**: urgent alert/notification delivery and external brief email delivery. No new data or legal-effect claims are made; procurement V5.3/FIN-15/FIN-16 rules are unchanged.

Use the existing paper/panel/aqua/deep-teal language and status grammar in the procurement UI spec: status is a dot plus a readable word, never color alone; counts are text, not badges. Keep the primary action and evidence visible before secondary controls. Use the existing UI-kit controls and native disclosure semantics when implemented. Do not copy procurement-specific visual tokens into a new palette.

## 1. Morning intelligence inbox — target

### Default view and item anatomy

Make the workspace home inbox-first: one personal inbox over all and only the member’s authorized files. Overview, file directory, watchlist, and saved brief lists become secondary destinations rather than competing starting points. Default to **Unread + actionable**, newest material development first; show urgent items, substantive changes, mentions, and coverage gaps as distinct persistent text counts. Group cross-file matches under one development only when an official identifier or reviewed structural link establishes the relationship. Similar titles alone never merge items. Each group lists every affected file separately and applies that file’s permissions independently.

Each item exposes, without opening it: change/action sentence; file; source and event type; event/publication time (including date precision/timezone when known); first observed time; original language; match reason; deadline only when the source states one; personal read state; owner/backup if assigned; and the relevant coverage caveat. “Why this matched” is plain text such as “Linked to this file” or “Matched French watch term ‘…’,” not an unexplained score. A translation enriches a development rather than generating a second urgent item; a substantive discrepancy remains visible as a discrepancy.

Primary row actions are **Open evidence**, **Save to file**, **Add to brief**, and **Mark read/unread**. Any owner, admin, or member who can edit that file may assign, claim, resolve, reopen, or hand off; viewers are read-only. An assignee must be able to read the file. If access is lost, open work returns to the team without exposing content to the former member. Snooze is secondary and reversible. Do not hide a changed deadline, missing-language state, or coverage warning behind a disclosure or filter. Use one unified grouped list and a single explicit **Show all N** expansion for the bounded visible set; do not stack “likely / passing / dismissed / all matches” disclosures. Counts remain visible when expanded, filtered, or sorted. The URL may preserve non-sensitive filter state only.

For a question-only file, search only the question’s language. The other language is explicitly **Not monitored**, with an inline **Add terms** action that opens in-place criteria editing. Never reuse raw tokens as a translation or imply bilingual coverage. Count a language as monitored only after explicit criteria are configured and the lane’s state supports that claim.

### States and EN/FR examples

| State | EN | FR |
|---|---|---|
| First-run, no monitors | “No files are being monitored yet. Set up a file to see matching changes here.” | « Aucun dossier n’est encore surveillé. Configurez un dossier pour voir les changements correspondants ici. » |
| Verified quiet period | “No matching changes through 08:00 ET across 4 verified sources. Check coverage.” | « Aucun changement correspondant jusqu’à 8 h HE dans 4 sources vérifiées. Vérifier la couverture. » |
| Loading | “Checking your authorized files…” | « Vérification de vos dossiers autorisés… » |
| Partial result | “3 changes found. 1 source check is incomplete; this is not an all-clear.” | « 3 changements trouvés. La vérification d’une source est incomplète; ce n’est pas une confirmation d’absence de changements. » |
| Inbox unavailable | “We couldn’t load the inbox. Your saved files and briefs are unchanged. Try again.” | « Impossible de charger la boîte de veille. Vos dossiers et notes enregistrés sont inchangés. Réessayez. » |
| No match under current filters | “No items match these filters. Clear filters to check the full inbox.” | « Aucun élément ne correspond à ces filtres. Effacez-les pour consulter toute la boîte de veille. » |
| Missing-language scope | “French not monitored. Add French terms” | « Veille en français non configurée. Ajouter des termes en français » |
| Expanded grouped list | “Showing all 24 matching items” | « Les 24 éléments correspondants sont affichés » |

Loading must not appear as an empty state. If some file lanes load and others fail, keep available items usable and show which files/sources are affected. Retry must not duplicate events or mark anything read.

## 2. File timeline and change comparison — target

Each file has a chronological, paged history of source observations and matched developments. Put the newest event first; retain the initial edition and every correction, withdrawal, translation, and late-arriving revision as history. Visually and verbally distinguish **proposed, adopted, published, and effective**. A publication date is not an effective date. Display exact source wording and original language alongside any translation. Store event time, first-seen time, retrieval/check time, date precision, and timezone as separate facts.

Opening a development shows: source edition and official URL; why it is linked to the file; before/after text or field values when both versions exist; added/removed/corrected labels; effective/deadline language exactly as published; and any unresolved or contrary evidence. The comparison must identify the two editions and their dates. If a valid predecessor or diff is unavailable, say so and link the official record—never synthesize missing “before” text. Suggestions to structurally link records require a person’s confirmation and retain who/when history.

Timeline pagination is not the 20-row live preview. The preview remains visibly bounded; “Load more history” pages durable history and preserves the cursor on retry. Saved evidence and notes remain visibly separate from discovered live matches, with links between them rather than an implied equivalence.

| State | EN | FR |
|---|---|---|
| No history yet | “No timeline events yet. This file may not have a connected source.” | « Aucun événement dans la chronologie. Aucune source n’est peut-être reliée à ce dossier. » |
| Loading next page | “Loading earlier events…” | « Chargement des événements antérieurs… » |
| Diff unavailable | “We can’t compare these editions. Read the official versions before acting.” | « Impossible de comparer ces éditions. Consultez les versions officielles avant d’agir. » |
| Partial history | “Some source history is missing for 12–14 May. Events shown below may not be complete.” | « Une partie de l’historique source manque du 12 au 14 mai. Les événements affichés ci-dessous peuvent être incomplets. » |

## 3. Review, unread, and assignment — target

Keep three independent concepts in the interface and data model:

1. **Read by me:** personal, per-user state. Reading one item does not mark its siblings or the whole file read.
2. **Owned by:** one accountable member, with an optional backup and due date. Assignment does not imply the owner has read it.
3. **Resolved:** shared workflow state with a reason or outcome; can be reopened. Resolution does not delete the event or change anyone’s personal read state.

Unread is based on durable event identity/position, not publication-day boundaries or the current filter. New or late-arriving items after a captured review position stay unread. “Mark all shown read” must name the exact captured set and count, exclude items arriving afterward, and offer Undo. A file-level “Review through now” advances only that member’s personal position, states the time, and does not delete history; there is no shared team Reviewed baseline. Do not offer a whole-file clear when the view is partial or coverage is not verified without explicitly stating that limitation.

Assignment is limited to eligible members of the same workspace/file boundary. Show assignee, assigner, and time in the activity history. If the person loses access, retain the event history and return open work to the team queue for an eligible editor to claim; never expose its content to a former member. Permission failure leaves the prior state unchanged.

| Action feedback | EN | FR |
|---|---|---|
| Mark read | “Marked read for you. Undo” | « Marqué comme lu pour vous. Annuler » |
| Assign | “Assigned to Maya Chen. Due 16:00 ET.” | « Attribué à Maya Chen. Échéance : 16 h HE. » |
| Remove owner | “Unassigned. The item remains in the inbox.” | « Attribution retirée. L’élément reste dans la boîte de veille. » |
| Resolve | “Resolved: response sent. Reopen” | « Résolu : réponse envoyée. Rouvrir » |
| Save failed | “Couldn’t update review state. Nothing was changed. Try again.” | « Impossible de mettre à jour l’état de lecture. Rien n’a été modifié. Réessayez. » |

Controls acknowledge input immediately, show pending state, and announce the result once through a polite live region. Failed optimistic updates revert visibly and keep keyboard focus on the initiating control.

## 4. Truthful coverage and freshness — target contract

Coverage belongs to **source × language × event family/partition**, not to the app or file as a whole. A source can be current in English and partial in French. Separate last attempt, last successful check, coverage-through (the verified source position/time), latest document date, matching/indexing position, and delivery position. “Checked at” alone proves no completeness. A saved evidence date is never a health signal. Each state shows affected scope, time, known gap, next expected check when qualified, and an action or explanation.

| State | Meaning and required behavior | EN / FR label |
|---|---|---|
| **Not checked** | No trustworthy successful observation yet, or no check evidence. Do not say “current,” “no changes,” or “all clear.” State the expected first check only when known. | “Not checked” / « Pas encore vérifié » |
| **Verified** | Complete, independently qualified check through an explicit source position/time, for this source × language × partition only. Quiet copy names scope and cutoff. | “Verified through …” / « Vérifié jusqu’au… » |
| **Late** | Exactly one expected source-specific schedule/grace window missed. Show the last successful check and expected window; stop all-clear for affected scope. | “Late — one check window missed; last success …” / « En retard — une fenêtre de vérification manquée; dernière réussite… » |
| **Gap** | Two expected windows missed, or a failed attempt leaves an uncovered window. Show attempt/failure separately from last success and name the uncovered interval. Never convert a failed attempt into a success. | “Coverage gap — changes may be missing since …” / « Lacune de couverture — des changements peuvent manquer depuis… » |
| **Not monitored** | Source/language/partition is outside configured coverage or has no explicit criteria. Say why and offer an authorized setup action where available. | “French not monitored” / « Source en français non surveillée » |
| **Processing delayed** | Acquisition may be current, but normalization/matching/indexing is behind. Show acquisition and processing positions separately; new matches may still arrive. This is not a source freshness state. | “Processing delayed — matching is behind the source” / « Traitement retardé — le rapprochement est en retard sur la source » |

Freshness is source-specific: each lane declares its expected schedule and grace; there is no universal fixed-hour threshold. A failed attempt can cause **Gap** only when a scheduled window is left uncovered; retain the earlier last-success timestamp as historical evidence. Successful partial checks may update last-success at completion but cannot claim all-clear. **Late** and **Gap** stop all-clear for affected scope. Processing lag is a separate axis, not another acquisition state. Show actual last success, attempt, coverage-through, and processing position separately. Apply M01’s repaired API semantics before treating these labels as runtime truth. Until then, render conservative/not-checked language rather than infer status from document dates or an attempted check.

Coverage has a first-class place in the inbox, file page, digest preview, and brief. Clicking an affected-source line opens the specific source/language gap. When recovery occurs, identify the affected interval, label replayed/late events, reconcile before saying recovered, and preserve the original gap in history.

## 5. Digest preview and urgent opt-in — target; delivery not implemented

There is no scheduled delivery or notification service enabled locally. Build a preview-only experience first; the preview must not imply a send is queued. Digest remains the default delivery mode; preview a weekday local time with an afternoon handoff option, inspect included/omitted items and coverage warnings, and copy or save the preview internally. A future service defaults to off until the member explicitly opts in, names recipients, selects an eligible file/scope, sets local delivery time and quiet hours, and confirms the preview. Re-check authorization and preferences immediately before any send. Show accepted, bounced, failed, suppressed, and unknown separately; provider acceptance is not delivery or readership.

Urgent alerts are a separate explicit opt-in per person and file for selected trigger classes: moved/cancelled meetings and added or shortened source-stated deadlines in the next 7 days. Deliver via explicitly permissioned native notifications and non-blocking, dismissible in-app toasts—never a modal or focus-stealing interruption. Both deep-link to the exact inbox item; corrections to an urgent item stay urgent and thread to the original. Translation alone, replay, and historical backfill do not create a second urgent alert. Preview example events before activation; explain caps and quiet hours; allow pause/unsubscribe independently of inbox access. Respect denied permission and unsupported platforms without pretending native delivery is active; the in-app inbox remains usable. Never put private notes, client names, or sensitive query terms in external subjects/previews by default.

| Preview state | EN | FR |
|---|---|---|
| Not configured | “Digest preview only — nothing will be sent. Choose files and a local delivery time to configure a future digest.” | « Aperçu de note seulement — aucun envoi ne sera effectué. Choisissez les dossiers et l’heure locale pour configurer un futur envoi. » |
| Ready, preview | “Preview for Tue, 8:00 AM ET · 6 items · 1 coverage gap. No email is scheduled.” | « Aperçu du mar. à 8 h HE · 6 éléments · 1 lacune de couverture. Aucun courriel n’est programmé. » |
| Urgent opt-in confirmation | “Urgent alerts are off. Turn on moved-hearing alerts for this file?” | « Les alertes urgentes sont désactivées. Activer les alertes de changement de réunion pour ce dossier? » |
| Native permission not granted | “Device notifications are off. Your inbox still works; enable notifications in device settings to receive urgent alerts.” | « Les notifications de l’appareil sont désactivées. Votre boîte de veille reste accessible; activez-les dans les réglages pour recevoir les alertes urgentes. » |
| In-app urgent toast | “Meeting moved · ENVI · Open item · Dismiss” | « Réunion déplacée · ENVI · Ouvrir l’élément · Fermer » |
| Quiet-hours hold | “Urgent alert held until 08:00 local time. Open the inbox now.” | « Alerte urgente reportée jusqu’à 8 h, heure locale. Ouvrir la boîte de veille. » |
| Urgent correction | “Correction to an urgent item · Open original thread” | « Correction d’un élément urgent · Ouvrir le fil d’origine » |
| No matching items | “Nothing to include for this period. Coverage status is shown below; this is not proof that nothing changed.” | « Aucun élément à inclure pour cette période. L’état de couverture est indiqué ci-dessous; cela ne prouve pas qu’il n’y a eu aucun changement. » |
| Preview unavailable | “We couldn’t build this preview. No message was sent. Try again.” | « Impossible de créer cet aperçu. Aucun message n’a été envoyé. Réessayez. » |

If/when scheduling ships, additionally show next local send time, recipient list, quiet-hour hold, item cap, and delivery disposition. DST changes must not silently shift the selected wall-clock time. Toasts are dismissible and do not steal focus; native permission prompts appear only after a clear user action and explanation. No “sent” or “delivered” state before corresponding evidence exists.

## 6. Brief selection and correction handoff — target

From inbox or timeline, a member selects cited revisions into a **draft evidence set**. Each selection carries its source revision, exact URL, retrieval/edition metadata, original language, match reason, and selected text span where rights permit. Selection is not a claim that the item is relevant or verified; reviewers can remove an item without deleting it from history. Distinguish sourced fact, analyst interpretation, open question, and next action. Cite every factual claim; mark uncited text as draft interpretation, not fact. AI assistance remains optional and cannot be the sole critical-alert filter.

Before preparing an internal note, client-ready update, or source-only packet, the author names the audience and checks included file permissions. Cross-file personal inbox selection never silently crosses audiences. Show the exact evidence snapshot and “as of” time. Require review before marking ready to hand off; recipients get a link only if currently authorized, otherwise use an explicitly approved export path. Keep private leads/notes out of public or external packets unless selected and approved.

When evidence is corrected, withdrawn, or superseded, preserve the saved brief unchanged and add a prominent correction-needed marker. Link old and new revisions; show what changed and which statements cite the old revision. The author reviews affected claims, records a correction/replacement or “no change” rationale, and re-approves before reissue. Notify only the original still-authorized audience. Never silently rewrite a sent brief or assert publisher withdrawal from a failed/missing import.

### Per-brief snapshot sharing and revision — target (M16)

Actions live on the saved brief: **Share snapshot** and **Create revision from this snapshot**. Sharing publishes the exact reviewed, immutable snapshot—not the whole file, a live brief, workspace membership, notes, other files, or private sources. The author chooses an allowed internal or external audience and a fixed 7- or 30-day lifetime, then copies a view-only link; revocation is immediate. The server checks the `brief.publish.external`-equivalent workspace permission on each external publication action. Defaults may grant this permission to owner/admin and deny member/viewer, but the permission—not a hard-coded identity check—is authoritative and customizable through RBAC. Existing file-level sharing is not a substitute for sharing a brief.

An old shared link continues to identify its original snapshot and displays a visible superseded/correction notice when linked evidence changes; it is never silently rewritten. Create revision starts from that snapshot, preserves its evidence and history, allows additions/removals/edits, then requires review and a new snapshot before reissue. Only the original audience that remains authorized may receive a correction/reissue notice. An unauthorized user cannot publish; a recipient remains read-only. Expose link status and expiry beside the brief, not only in a workspace-level share list.

| Handoff/correction state | EN | FR |
|---|---|---|
| No evidence selected | “Select a source item to start a brief. Saved file evidence is separate from live matches.” | « Sélectionnez une source pour commencer une note. Les preuves enregistrées dans le dossier sont distinctes des résultats en direct. » |
| Draft | “Draft · 3 sources · Audience: internal team · Not reviewed” | « Brouillon · 3 sources · Public : équipe interne · Non révisé » |
| Correction required | “Source corrected on 16 May. Review the 2 claims that cite the earlier version before reissuing.” | « Source corrigée le 16 mai. Révisez les 2 affirmations qui citent l’ancienne version avant de rediffuser. » |
| Source unavailable | “We can’t verify this source right now. The saved brief is unchanged; review before sharing.” | « Impossible de vérifier cette source pour le moment. La note enregistrée est inchangée; révisez-la avant de la partager. » |
| Ready to hand off | “Reviewed against 3 cited sources · Snapshot as of 08:42 ET · Share with authorized members” | « Révisé à partir de 3 sources citées · État au 8 h 42 HE · Partager avec les membres autorisés » |
| Share snapshot | “Share this reviewed snapshot · External sharing requires permission” | « Partager cet instantané révisé · Le partage externe nécessite une autorisation » |
| Permission denied | “You don’t have permission to publish this brief externally. Ask a workspace manager.” | « Vous n’avez pas l’autorisation de publier cette note à l’externe. Demandez à une personne responsable de l’espace de travail. » |
| Snapshot link created | “View-only link created · Expires 23 May · Revoke” | « Lien en lecture seule créé · Expire le 23 mai · Révoquer » |
| Old link superseded | “This snapshot has a correction. View the original or open the revised brief.” | « Cet instantané a fait l’objet d’une correction. Consulter l’original ou ouvrir la note révisée. » |
| New revision | “Revision created from snapshot 2. The earlier snapshot is unchanged.” | « Révision créée à partir de l’instantané 2. L’instantané précédent est inchangé. » |

## 7. Setup and evidence pathways — target (M14–M15)

### One setup path and in-place criteria editing (M14)

From the workspace file list, **New policy file** opens the same guided setup used to monitor the file; remove the competing title-only blank-create path. Enter title, policy question, and explicit EN/FR terms/exclusions in one configure step. Show a scope preview (languages, sources, expected volume and known gaps) before the single **Create file** confirmation. The journey is at most two submissions: configure → confirm/create. Auto-save the draft as the user types, show save state, and resume abandoned drafts. Do not expose retrieval-unit/billing jargon in setup.

For an existing file, **Edit criteria** opens an in-place editor scoped to that file. Preview what changed (new/removed matches and language/source coverage), then save a versioned, audited criteria update; preserve the file ID, links, event history, saved evidence, and briefs. Refresh must show the saved criteria. An inline missing-language action opens the same editor focused on that language’s terms; saving adds monitoring criteria to the existing file, never starts a second file or generic setup draft. Question-only files stay monitored in the question language until explicit terms are added for the other language.

| Setup/edit state | EN | FR |
|---|---|---|
| Single entry | “New policy file” | « Nouveau dossier de politiques » |
| Configure step | “Set up monitoring · File name · Policy question · English terms · French terms · Exclusions” | « Configurer la veille · Nom du dossier · Question de politique · Termes anglais · Termes français · Exclusions » |
| Scope preview | “Scope preview · English monitored · French not monitored · Add French terms · 3 sources connected · 2 known gaps” | « Aperçu de la portée · Anglais surveillé · Français non surveillé · Ajouter des termes français · 3 sources connectées · 2 lacunes connues » |
| Confirm/create | “Create monitored file” | « Créer le dossier surveillé » |
| Existing file edit | “Edit criteria for this file” | « Modifier les critères de ce dossier » |
| Autosave | “Draft saved just now” | « Brouillon enregistré à l’instant » |
| Save criteria | “Save criteria · File history and links will be kept” | « Enregistrer les critères · L’historique et les liens du dossier seront conservés » |
| Updated criteria | “Criteria updated. File history and links are unchanged.” | « Critères mis à jour. L’historique et les liens du dossier sont inchangés. » |
| Save unavailable | “Couldn’t save your criteria. Your current monitoring setup is unchanged; retry when connected.” | « Impossible d’enregistrer vos critères. La configuration actuelle de la veille est inchangée; réessayez lorsque la connexion sera rétablie. » |

If the scope preview is unavailable or partial, say so and do not manufacture expected volume or bilingual coverage. Draft autosave failure must remain visible and allow retry without discarding entered text.

### Universal evidence capture and one evidence list (M15)

Every eligible committee, Hansard, bill, Gazette, consultation, publication, and evidence record has **Save to file** and **Add to brief** on both the feed row and reader. Each action carries the source ID, immutable revision, original language, official URL, retrieval/edition data, and selected text span where allowed. A save is idempotent: repeating it updates the same evidence reference rather than duplicating it. Add-to-brief is explicit; do not preselect every saved item and make removal the user’s default task.

All structured sources appear in one typed **Evidence** list with type/source/language/revision filters and clear saved/selected state. Notes remain a separate **Interpretation** collection and are never silently presented as source evidence. A selected item links back to the exact source revision and can be removed from a draft selection without deleting the saved evidence or its history. **Prepare brief** stays visible even when empty and opens a guided explanation with the same item-level Add to brief path.

| Evidence action/state | EN | FR |
|---|---|---|
| Row/reader actions | “Save to file” · “Add to brief” | « Enregistrer dans le dossier » · « Ajouter à la note de breffage » |
| Saved | “Saved to Evidence · Revision 3 · French” | « Enregistré dans Preuves · Révision 3 · Français » |
| Added | “Added to this brief · Undo” | « Ajouté à cette note · Annuler » |
| Already saved | “Already in Evidence · Open item” | « Déjà dans Preuves · Ouvrir l’élément » |
| Brief empty | “Prepare a brief · Add a source from any feed row or reader to get started.” | « Préparer une note de breffage · Ajoutez une source depuis un résultat ou son lecteur pour commencer. » |
| Save denied | “You can read this file but can’t save evidence to it.” | « Vous pouvez consulter ce dossier, mais pas y enregistrer des preuves. » |
| Save failed | “Couldn’t save this source. Nothing was added. Try again.” | « Impossible d’enregistrer cette source. Aucun élément n’a été ajouté. Réessayez. » |

The saved item appears in the unified Evidence list and can be selected into a brief without copy/paste. Keep its original language and citation visible throughout. If a revision is no longer available, retain the reference and mark its source state; do not replace it with a newer revision without the user’s choice.

## 8. Customizable roles and permission safeguards — target (M18)

Workspace managers with role-management permission can open **Roles & permissions**, create named roles, and edit role-to-permission mappings without a code change. Present an explicit permission catalogue with defaults for owner, admin, member, and viewer; defaults are starting mappings, not hard-coded authorization. Include file read/edit, assign/claim/resolve/reopen/handoff, member management, role management, internal brief sharing, and external brief publication. A person can assign only if they can edit that file; the assignee must also be able to read it. Viewers are read-only unless an authorized manager deliberately changes the mapping within their own authority.

Before saving a mapping, summarize affected members and capabilities. Prevent self-escalation, granting permissions the actor is not allowed to manage, and removing or demoting the workspace’s last owner. Confirm high-impact changes; record actor, time, old mapping, new mapping, and affected roles in an append-only audit history. Enforce every permission server-side on each action; a revoked capability is denied on the next request, not merely hidden in the UI. Do not use client-side visibility as authorization.

| Role editor state | EN | FR |
|---|---|---|
| No access | “You don’t have permission to manage workspace roles.” | « Vous n’avez pas l’autorisation de gérer les rôles de l’espace de travail. » |
| Editor | “Roles & permissions · Create role · Edit permissions” | « Rôles et autorisations · Créer un rôle · Modifier les autorisations » |
| High-impact review | “This change gives the Policy lead role permission to publish briefs externally for 3 members. Save change?” | « Cette modification autorise le rôle Responsable des politiques à publier des notes à l’externe pour 3 membres. Enregistrer? » |
| Self-escalation blocked | “You can’t grant yourself a permission you aren’t allowed to manage.” | « Vous ne pouvez pas vous accorder une autorisation que vous n’êtes pas habilité à gérer. » |
| Last owner blocked | “At least one workspace owner must remain. Choose another owner before changing this role.” | « Au moins une personne propriétaire doit rester dans l’espace de travail. Désignez-en une autre avant de modifier ce rôle. » |
| Saved/audited | “Role updated. Change recorded in the workspace audit history.” | « Rôle mis à jour. La modification est consignée dans l’historique d’audit de l’espace de travail. » |
| Permission revoked | “You no longer have permission to publish this brief. Your draft is unchanged.” | « Vous n’avez plus l’autorisation de publier cette note. Votre brouillon est inchangé. » |

Custom role mappings govern M16 external brief publication; a role name alone never grants access. Configure neither external publishing nor member/role management as an implicit consequence of being able to read a file.

## 9. Admin portal operational settings — target (M19)

Every operational setting used by M01–M18 is configurable in the **authenticated admin portal**, backed by one shared validated settings contract used by both admin and workspace surfaces. The settings store is the runtime source of truth: an environment value may seed a setting, but changing it must not require editing an environment file or redeploying. This portal and these workflows are **target behavior, not currently implemented**.

Group settings by operational job, not by raw configuration key:

| Group | Settings managed | Effective preview must explain |
|---|---|---|
| **Sources & cadence** | Source/language/partition enable, pause, recovery; expected schedule and grace; freshness-state policy; source qualification and runbook controls. | Affected lanes/files, current → proposed schedule, which become Late/Gap, and whether an all-clear will stop. |
| **Access & RBAC** | Permission catalogue, role templates/mappings, who may manage which permissions, external-brief permission defaults, assignment/member-management capabilities. | Affected roles/members and exact capabilities gained/lost; block self-escalation, unauthorized grants, and last-owner removal. |
| **Notification policy** | Eligible urgent event classes, policy caps, quiet-hour constraints, and supported delivery channels/platforms. | Who/files/event classes are affected and what can be held or suppressed. Policy does not silently opt a person in. |
| **Brief defaults** | Internal/external audience defaults, allowed 7/30-day snapshot lifetimes, view-only behavior and default exclusions (membership, notes, other files/private sources). | Previewed snapshot scope and audience; never broaden a saved brief or publish externally as a side effect of changing defaults. |
| **Feature gates & plans** | Feature gates, plans, allowlists and explicit workspace overrides. | Which workspaces/roles gain or lose access and what is unavailable after the change. |
| **Workspace credentials** | Per-workspace retrieval credential provisioning, rotation, validation and revocation. | Target workspace, source integrations affected, validation result and cutover/rollback behavior; never display the secret in the preview. |

Before apply, show a validated **effective preview** with old → new values, scope/impact, constraints, and the next request/run at which the change takes effect. Use optimistic concurrency: if another admin has changed the settings since this editor loaded, stop and show the newer values/diff rather than overwrite them. Require an actor and reason for operational changes. Append an audit entry with actor, timestamp, reason, changed fields, prior/new non-secret values, and outcome; keep a readable history and rollback action where safe.

Rollback restores the prior validated configuration and records a new audit event; it does not erase the original change. For credential rotation, validate the replacement before cutover, retain a secure prior version only as needed for rollback, and never return plaintext after initial creation. A new credential may be revealed **once** after creation so the admin can store it; after leaving that confirmation it is permanently masked. Reads, previews, audit entries, logs, exports, and error messages must never include secret values. If reveal is missed, rotate again—do not recover or display the prior secret.

Per-user preferences remain user-owned: timezone, urgent-alert opt-in by file/person, quiet-hour choices within policy, and personal read/unread state cannot be edited by an admin. These settings encode personal consent, local context, and private review state; central policy can constrain available choices but cannot silently opt a person in or mark items read for them.

| Admin-portal state | EN | FR |
|---|---|---|
| Loading | “Loading operational settings… No changes have been made.” | « Chargement des paramètres opérationnels… Aucune modification n’a été effectuée. » |
| Unauthorized | “You don’t have permission to manage operational settings.” | « Vous n’avez pas l’autorisation de gérer les paramètres opérationnels. » |
| Load failure | “Couldn’t load settings. No changes were made. Try again.” | « Impossible de charger les paramètres. Aucune modification n’a été effectuée. Réessayez. » |
| Validation failure | “This schedule conflicts with the source lane’s allowed cadence. Review the highlighted fields.” | « Cet horaire est incompatible avec la cadence autorisée de cette source. Vérifiez les champs signalés. » |
| Concurrent edit | “These settings changed since you opened this page. Review the latest values before saving.” | « Ces paramètres ont changé depuis l’ouverture de cette page. Vérifiez les dernières valeurs avant d’enregistrer. » |
| Apply | “Apply change · Takes effect on the next run” | « Appliquer la modification · Prendra effet à la prochaine exécution » |
| Applied/audited | “Settings updated by Alex Morgan · Reason recorded · Effective next run” | « Paramètres mis à jour par Alex Morgan · Motif consigné · Prise d’effet à la prochaine exécution » |
| Safe rollback | “Restore previous cadence · This creates a new audit entry.” | « Rétablir la cadence précédente · Une nouvelle entrée d’audit sera créée. » |
| One-time secret | “Credential created. Copy it now; it will be shown only once.” | « Identifiant créé. Copiez-le maintenant; il ne sera affiché qu’une seule fois. » |
| Secret masked | “Credential stored · Last validated 08:42 · Rotate or revoke” | « Identifiant enregistré · Dernière validation à 8 h 42 · Faire tourner ou révoquer » |

## 10. Mobile, keyboard, and assistive technology

- One-column flow at narrow widths and 200% zoom; no horizontal scrolling for inbox rows, coverage, timeline diffs, or source citations. At 320 CSS px, keep the change/action sentence, file/source identity, status word, and primary action visible; wrap long French text instead of clipping it. Older metadata may move below, not disappear.
- Touch targets are at least 44×44 CSS px with separation. Keep read, assign, and open-evidence reachable without opening a wide table or relying on hover. Use full visible labels, not icon-only controls.
- Entire flow works by keyboard: logical DOM/focus order; visible focus; native buttons/links/inputs; disclosures expose expanded state; Escape closes overlays and returns focus to the opener; no keyboard trap. Inbox item actions have names that include the item/file context. Bulk actions announce the exact count/scope before confirmation.
- Use headings and list semantics for grouped inbox/timeline; `<time datetime>` for timestamps; `<del>/<ins>` plus accessible “removed/added text” labels for diffs. State is text plus a non-essential shape/color. Never use color, icon, motion, or position alone to convey urgency, unread, partial, or corrected.
- Announce async completion/error once with polite status or alert for blocking failure; do not announce every feed refresh. Keep focus stable after filtering, paging, assignment, and optimistic updates. Respect reduced motion; no auto-refresh that steals focus or moves the reader’s position.
- Support EN/FR independently of source language. Label source language explicitly and retain original text; use `lang` on excerpts in the other language. Localize dates, timezone labels, pluralization, empty/error states, and controls. At 200% zoom and enlarged text, no content or action is hidden.
- Text contrast meets WCAG AA (4.5:1 normal text); focus indicator is visible. Do not use text below the project’s established micro-label floor for essential information.

## 11. Acceptance scenarios by persona

These are product acceptance targets; they do not imply every collection, delivery, assignment, or history capability is available in a hosted environment. See the current-state boundary note above.

| Persona / scenario | Pass condition |
|---|---|
| **GR account lead, 07:00:** one committee development matches two client files; one file’s private note is sensitive; a Gazette lane has an uncovered window. | Inbox shows one linked development with two permission-separated file entries, each with its own match reason and owner. No client name/private note leaks across files or into a digest/brief. The Gazette **Gap** names its affected scope and last success, does not suppress the committee change, and prevents an all-clear for that scope. Lead assigns a colleague and drafts an audience-specific update in under 5 minutes. |
| **Policy analyst after publication:** French-only notice shortens a deadline; an English translation arrives later; a prior saved brief cites the old date. | Analyst sees original French wording, source-stated date/time and exact before/after, with translation attached to the same development and no duplicate urgent alert. The old brief is flagged correction-needed; only claims tied to superseded evidence are identified. Analyst can hand off a reviewed, cited correction in under 10 minutes. |
| **Political staffer before Question Period:** committee meeting moves; source monitoring is current but inbox matching is delayed; a backup must take ownership. | Meeting change is clearly differentiated from a processing-delay warning. Staffer can mark personally read and assign a backup independently; assignment is visible with history, without claiming the backup read it. On a phone, they can open the official notice and act with keyboard/screen reader/touch. No real-time transcript promise is made. |
| **Specialist journalist on a narrow beat:** obscure revision arrives while another source check fails; journalist wants to quote and share a source-only packet. | The available revision remains accessible with official URL and exact source text. Failed lane and last successful check are separate; no blanket quiet state. Journalist selects evidence, preserves source language and citation, chooses “source-only” audience, and can exclude a private lead. A missing diff is stated rather than invented. |

## Resolved decisions

The following are locked product decisions, not implementation claims or open preference questions:

- **One setup path and in-place edits (M14):** one guided new-file route; auto-saved draft; configure → confirm/create in at most two submissions; edit existing criteria in place with version/audit and scope delta; missing language opens inline term editing. No duplicate file.
- **Question-only language (M03):** search only the question language until explicit terms exist for another language. Show that language as not monitored with Add terms. Never infer translation or bilingual coverage.
- **Universal evidence (M15):** Save to file and Add to brief on every supported feed row and reader; one typed evidence list, notes separate as interpretation, idempotent saves, explicit selection, visible empty-state brief CTA.
- **Revision and unread (M04–M05):** append-only dated event/action history, live derived file view, per-user unread only (cross-file Inbox unread is durably cursor-paged in this source tree as M05 Stage 1, with URL-backed page state, exact totals and no read side effects on paging; M05 remains partial because Feed durable source cursors/monitoring/replay, review snapshot-position semantics and filtered/selected-set truth are still outstanding), no shared Reviewed baseline, corrections/withdrawals/translations preserved, conflicting facts shown side by side.
- **Inbox first (M17):** authorized-files inbox is workspace home; counts and coverage remain visible; one unified grouped list with one explicit Show all N action; cross-file Inbox unread paging is durable in this source tree (default page size 20, max 50) as M05 Stage 1, while the cross-file Feed remains a bounded live preview (12 files, 60 rows, 20 rows per file).
- **Assignment (M08):** any owner/admin/member who can edit a file may assign, claim, resolve, reopen, or hand off; viewers are read-only. Assignee must be able to read. Loss of access returns open work to the team. Actor and time are retained.
- **Freshness (M01/M06):** source-specific schedule and grace; verified, late, gap, not checked, and not monitored states; processing lag separate; affected late/gap stops all-clear. No universal stale-hours rule.
- **Digest and urgent notifications (M09):** digest is default and starts preview-only; urgent is opt-in per person and file for specified event classes. Future urgent delivery uses explicitly permissioned native notifications and non-blocking dismissible in-app toasts, not modal interruption. Corrections thread to the urgent original; translation alone is not a second alert. No service is enabled locally.
- **Briefs and sharing (M10/M16):** immutable per-brief snapshots; Create revision from snapshot; correction-needed markers and claim-level review before reissue; snapshot links are view-only, fixed 7/30-day lifetime, revocable, exclude membership/private notes/other files by default, and external publication is server-checked through customizable RBAC.
- **Custom RBAC (M18):** explicit permission catalogue and customizable mappings; safe against self-escalation, unauthorized grants, and removing the last owner; every role change audited and enforced server-side.
- **Operational settings (M19):** every M01–M18 operational setting is editable through an authenticated admin portal using a shared validated settings contract as runtime source of truth; preview effective impact, use optimistic concurrency, audit actor/reason, roll back safely, and never reveal/log stored secrets. Per-user preferences remain user-owned.

## Remaining owner/input gaps

These are evidence, operations, legal, or configuration gaps from strategy §10.1—not unsettled product behavior:

1. **Source/Coverage + operations:** publish exact cadence and grace per source × language × partition and name the update owner. Until qualified, do not imply a source-specific schedule or verified coverage.
2. **Platform + operations:** implement and validate self-serve workspace credential provisioning, rotation, and revocation in the M19 portal. The portal path is locked; the local environment map is not the onboarding workflow or runtime-only source of truth.
3. **Platform + Product:** validate native notification permission behavior, browser/PWA support, unsupported platforms, caps, quiet hours, and denial/recovery copy. No notification service is enabled locally.
4. **Platform + Security/Privacy:** finalize the permission catalogue and default role mappings, who may manage which permissions, and audit/retention rules. The locked safeguards remain mandatory.
5. **Legal + Security/Privacy + Product:** resolve source rights, retention/privacy review, and legal copy for external brief snapshots before external publication.
6. **Independent Evaluation + Product:** validate the experience in the independent pilot, including M12 gates, bilingual fixtures, audience boundaries, correction paths, and no false all-clears. No live lane is currently qualified by this design artifact.
