# CivicSignal: becoming the daily Canadian federal monitoring desk

**16 December 2026 · Active local Phase 4/5 work order · Code baseline: working tree at 129bd2e**

Companion to [the reconciled plan](RECONCILED-PLAN.md), particularly G-12 and §10. Existing foundation, source-use, evaluation, procurement and release gates still govern. Estimates run from staffing; targets below are proposals, not observed performance.

**Planning set (updated 16 Dec):** [JOURNEYS](product/monitoring/JOURNEYS.md), [FRICTION](product/monitoring/FRICTION.md), [EXPERIENCE](product/monitoring/EXPERIENCE.md), [PILOT](product/monitoring/PILOT.md), [EVALUATION](product/monitoring/EVALUATION.md), [POSITIONING](product/monitoring/POSITIONING.md), [SOURCE-LANES](product/monitoring/SOURCE-LANES.md), [SOURCE-CADENCE](product/monitoring/SOURCE-CADENCE.md), [SECURITY-RISKS](product/monitoring/SECURITY-RISKS.md), [evaluation kit](product/monitoring/evaluation/AUDIT-KIT.md) and [pilot kit](product/monitoring/pilot/INTAKE-SHEET.md). All product choices raised during planning are locked in §11; remaining owner/input gaps are listed in §10. No source lane is qualified from current local evidence.

## 1. The outcome

An analyst opens one inbox before the morning meeting, sees what changed across every authorized file, knows which sources were missed, and hands a colleague a cited update without repeating the research. During the day, urgent developments reach the right person. At handoff, everyone knows who owns each outstanding action.

**The test of becoming the default:** a team voluntarily retires one named manual check or competing alert for a defined file and source, keeps using CivicSignal for four weeks, and can explain how it would spot an outage. Continue independent official-source audits even after users stop duplicating work.

Start with bilingual federal GR firms and analysts managing several active files. They expose the hardest shared requirements: missed changes, noise, confidentiality, delegation and defensible writing. Include political desks and specialist reporters in discovery from day one. Build one underlying service with different default views and delivery rules.

**Active priority change to G-12 (user authorized build):** after trustworthy dates, deadlines, file links and review state, move scheduled monitoring and delivery ahead of expanded AI drafting and attachment onboarding. Keep API contracts first. Keep the setup, evidence-capture and brief-sharing paths coherent before building delivery on top of them. Continue collection work needed to qualify the pilot. Do not count a new collector as a monitored source.

## 2. Four jobs, one workflow

| User and moment | Product requirement | Pilot task and target |
|---|---|---|
| GR account lead, 07:00 | Cross-client inbox with strict client boundaries, shared issue matching, owner/backup and client-specific implications | Route one development to two accounts; prepare one approved update with no trace of the other client's name, notes or interests. Under 5 minutes. |
| Policy analyst, after publication | Compare a rule, provision or bill stage with its predecessor; see effective dates, supporting documents and contrary evidence | Explain what changed, what remains uncertain and what to do next, with verified citations, in under 10 minutes. |
| Political staffer, before Question Period or committee | Agenda changes, votes, speaker mentions, meeting moves and deadlines; distinguish scheduled, provisional and official events | Find an exact quote or vote, its context and the next action in under 2 minutes. Hand off to a backup and correct a preliminary report. |
| Specialist journalist, developing a beat | Follow a narrow institution, instrument, program or public office; surface obscure revisions and first mentions without keyword floods | Find a previously unnoticed primary document, compare versions and reproduce a quote from an official link in under 5 minutes. Keep private leads out of shared exports. |

Measure from opening the app to an independently checked result. Ask each participant for their last consequential miss, a routine they would stop, and an alert they ignored. Observe work rather than relying on stated preferences.

### The three daily surfaces

1. **Morning inbox:** urgent actions, substantive changes, mentions and coverage gaps have separate counts. Group by development across authorized files. Each item shows what changed, why it matched, source, event time, first seen, deadline and owner. Default to unread substantive changes; preserve full history. A mobile user can acknowledge, assign or snooze without opening a large document.
2. **File timeline:** related bill, committee, debate, consultation, Gazette and in-force events in order. Show exact before/after text, original language, official link, retrieval time and revision. Distinguish proposed, adopted, published and effective. Allow explicit links and reviewed suggestions. Never infer legal effect from a keyword.
3. **Brief and handoff:** select evidence once. Produce an internal note, client-ready update or source-only packet. Separate sourced facts, interpretation, unresolved questions and next action. Require explicit audience and content review. Preserve the snapshot and flag later corrections.

**Acceptance story (synthetic):** a French-only committee notice moves a Thursday deadline to Tuesday. An English-speaking analyst following the study sees the original wording and changed date in one alert. The English notice later enriches the event without a second urgent alert. A colleague owns the response. A Gazette outage is visible but does not suppress the committee alert. An older brief receives a correction indicator. Test this entire story before expanding sources.

## 3. First work order: close demonstrated gaps

The local assessment exercised 605 passing tests across 42 selected files plus disposable D1 and date probes. It did not establish production completeness. Preserve these reproductions as regressions. IDs are proposed work items, not tracker issues.

| ID / accountable role | Change and starting point | Acceptance evidence |
|---|---|---|
| M01 · API + web | Remove record-date fallback from `src/web/policy-file-feed.server.ts:102–124,289–306`. Split attempt, last success, coverage-through and latest document. Apply source-specific declared cadence and grace with states **verified, late (one expected window missed), gap (two missed or failed uncovered), not checked, not monitored**. Show processing lag separately from acquisition. Update `services/home/app/policy-file-feed.tsx` and EN/FR copy. | Run saved Nov 18 fixture with 503, timeout, invalid body, absent binding, empty success and partial/covered success. Failed or absent checks never become successful checks; a prior success remains historical only. Successful partial checks update last-success at completion time without claiming all-clear. Late/Gap stops all-clear. Both languages keep explicit monitored scope. |
| M02 · Platform | Replace the one-ID adapter in `services/home/app/workspace-api.server.ts` with server-resolved workspace entitlement and metered identity. Reuse `src/spine`, membership, access and billing. Evaluate feature permission before retrieval in file, share, watch, related, calendar and MCP paths. Define an operator credential provisioning/rotation workflow; the current environment map is local-only and not self-serve. | Two eligible tenants retrieve concurrently with independent accounting. Disabled, revoked, wrong-workspace, missing-credential and malformed-map cases make zero unauthorized calls. Reconcile retries to ledger. No shared tenant key; no revocation gap. Document rotation and cutover. |
| M03 · Retrieval | Decouple monitored languages and UI language at `src/web/policy-file-feed.server.ts` and `src/routes/workspace-feed.ts`. Send both configured EN/FR term and exclusion sets. For question-only files, search only the question’s language until explicit terms exist; show the other language as not monitored with an inline add-terms action. Never reuse raw tokens as translation or claim bilingual coverage. Optionally suggest reviewed translations later under explicit cost/evaluation controls. | Configured EN-only, FR-only, bilingual, accented names, conflicting exclusions and missing translation behave consistently from both interfaces. English UI discovers French-only records when French terms are configured. Question-only marks the missing language explicitly. No unapproved model translation. |
| M04 · Data + web | Replace the day-only review boundary in `src/web/policy-file-feed.ts` with append-only revision/file-event history and durable per-user unread positions. No shared team Reviewed baseline. Preserve corrections, withdrawals, original translations, previous states and conflict visibility; derive the current file view live from compatible projections without auto-merging facts. Keep assignment and resolution separate from read state. | Noon review sees an 18:00 event, a late-arriving yesterday publication and a correction. Replay preserves positions with no duplicate. Concurrent review cannot clear unseen items. Two members have independent unread state. Conflicts stay side by side; no silent overwrite or shared clear. |
| M05 · Data | Separate `boundedFeed` in `src/routes/workspace-feed.ts` from complete monitoring. Keep the 20-row preview for exploration. Add durable source cursors, per-file match history, paged reads and stable logical event identity. Capture the visible snapshot position on review; filtered/partial views require explicit selected-set or whole-file truth. | Replay 257 matching revisions across three lanes and both languages. Interrupt page 3, replay twice, insert an older item and correct one. Exact expected identities, zero lost or duplicated logical matches; unfinished lanes never report complete. Concurrent arrival during review stays unread. |
| M06 · Operations | Qualify each source/language against an independent official manifest, separate from implementation. Reuse `src/admin/` freshness monitors and `services/pipeline-control/` registry and ledger; follow [SOURCE-LANES](product/monitoring/SOURCE-LANES.md). Record replay, scheduled evidence, gaps and source-specific cadence. | Source card shows event types, date range, gaps, cadence, last success and recovery. Missing/malformed manifest cannot qualify. Failed newer attempt preserves last verified success as history but marks lane unqualified. Scheduled evidence is never replaced by replay; skipped run is detected. |

M01–03 and M06 can start together. Define M04 and M05 identity and position semantics together before building either. M01 is worth shipping independently under existing gates. The first-pass implementation in the working tree is under review; 102 focused tests passed locally but typecheck narrowing and M01 semantic defects returned for repair before acceptance.

### 3.1 Journey friction and pathway remediation

Derived from [FRICTION.md](product/monitoring/FRICTION.md) and [JOURNEYS.md](product/monitoring/JOURNEYS.md). These are not polish; they remove drop-offs between discovery, evidence and sharing.

| ID / accountable role | Change and starting point | Acceptance evidence |
|---|---|---|
| M14 · Setup + web | Unify the two file-creation entries (guided setup and blank inline create). Remove the dead-end blank file path or make title the first setup field. Add true in-place criteria editing for an existing file, versioned and audited, without creating a second file or draft. Make missing-language warning open inline term editing. Auto-save drafts and keep one primary create/review action. | From Policy files, a user creates a monitored file in at most two submissions: configure → confirm, with visible live scope preview. Editing EN/FR terms on an existing file preserves file ID, history and links; refresh shows new terms. No duplicate file. Abandoned setup remains recoverable. |
| M15 · Evidence + web | Add universal **Save to file** and **Add to brief** on every feed row and reader sheet for committee, Hansard, bill, Gazette, consultation, publication and evidence records. Carry source ID, revision, language, official URL and selected span. Replace split statute/Gazette/notes evidence mental models with one typed evidence list; keep notes as interpretation. Keep Prepare brief visible with a guided state when no evidence selected. | A user saves any supported record from the row or reader in one action and finds it selected for a brief without copy/paste. Duplicate saves are idempotent; permissions and tenant boundaries hold; original language and citation survive. Brief can cite the saved revision. |
| M16 · Brief + sharing | Add per-brief **Share snapshot** with server-checked RBAC permission for internal/external audiences, existing 7/30-day lifetimes, revocation and view-only recipient view. Exclude notes, membership, other files and private sources by default. Add **Create revision** from a saved brief and correction-needed flags when linked evidence is superseded; show superseded notices on old links. | Owner/admin or custom role with permission publishes only the reviewed snapshot. Unauthorized viewer cannot publish; viewer role remains read-only. Revoked/expired links fail. Corrected source marks affected brief and only original authorized audience receives reissue. Revision preserves old snapshot. |
| M17 · Product + web | Make the workspace home inbox-first: authorized unread + actionable items, distinct coverage gaps, owner/backup and truthful state. Consolidate overlapping Overview/Files/Watchlist paths, keep counts visible and replace stacked feed disclosures with one unified grouped list plus explicit show-all. Surface coverage warning and missing-language status inline, not only in collapsed details. | A GR lead sees relevant changes and coverage gaps across files without visiting each file. Persona task timing in EXPERIENCE passes; keyboard, mobile and EN/FR checks pass; no filter hides unread/coverage counts; preview remains honestly bounded until M05. |
| M18 · Platform + product | Implement customizable workspace RBAC: explicit permission catalogue, defaults for owner/admin/member/viewer, manager permission to create/edit roles and mappings, audited changes, self-escalation and last-owner safeguards. Include assignment permissions (any file editor), external brief publication and member management in the same authorization contract. | Custom role can grant/revoke external brief publication and assignment without code change. Unauthorized managers cannot escalate or remove last owner. Role change is audited; revoked capability is enforced server-side next request; assignment behavior and ownership return follow the locked rule. |
| M20 · Web + platform security | Confirmed share-route entitlement bypass: `services/home/app/routes/policy-file-share.tsx` resolves a member share and returns notes/evidence/feed without applying `workspace.policy_files`/`workspace.policy_view` gates. Evaluate same server-side entitlement after resolving share metadata and before loading any file content or API adapter; disable/content-free response when denied. Also fix best-effort swallowed share-audit inserts and add trusted API-origin allowlist for `CIVICSIGNAL_API_URL` in M02; do not reuse the member share path for external briefs (see SECURITY-RISKS.md). | Disposable regression with feature disabled returns no notes, evidence, feed or file payload and performs zero API fetches. Revoked token or non-entitled member fails closed. Audit write failure is visible/retried, not silently success. Hostile HTTPS origin config rejected before bearer key attachment; two-tenant/revocation tests stay green. |
| M19 · Admin portal + platform | Put every operational setting behind the authenticated admin portal as the runtime source of truth, not an environment-only edit or redeploy. Shared settings service and validation for platform and workspace UI: source-lane cadence/grace/enablement/pause, freshness states, feature gates/plans/allowlists/overrides, per-workspace retrieval credential provisioning/rotation/revocation (write-only secrets, one-time reveal), RBAC permission catalogue and default templates, external-brief lifetime/permission defaults, notification event classes/caps/quiet hours, and source qualification/runbook controls. Preview effective change, optimistic concurrency, actor/reason audit log, rollback where safe, secret masking. Per-user preferences (timezone, opt-in, read state) remain user-owned, not admin-edited. | Every configurable setting used by M01–M18/M06/M09/M11/M16/M18 is read from the shared settings store with no deploy needed. Authorized admin portal user can change it, see a validated preview and audit entry; unauthorized/revoked sessions cannot. Secrets never returned after creation or written to logs/docs. Changing a cadence, permission, credential or gate takes effect server-side on next request/run and tests cover old-value rollback and locked-out safety. Workspace UI and admin portal use one contract, not duplicate config code. |

Order: M14 and M15 should land alongside or before M04–M05 UI integration so durable history does not inherit dead-end paths. M16 and M18 precede external brief delivery; M17 follows durable history once M01–M03 are sound.

## 4. Build one complete monitoring path

Use a Gazette Part II instrument from the saved-reference fixture, then a qualified source under existing approvals. Follow it from scheduled acquisition through normalization, revision detection, bilingual matching, durable file event, inbox, email preview, acknowledgement and saved brief. Exercise correction, replay, disconnected workspace and failed email. Prove this path before generalizing adapters.

### Contracts and invariants

| Contract | Minimum information and behavior |
|---|---|
| Source observation | Source, language, partition, run, cursor range, start/end, outcome, coverage-through, known gaps and official head evidence. HTTP success alone does not establish completeness. |
| Record and revision | Native ID, jurisdiction and session, language, revision fingerprint, source URL, published/effective/event dates with precision and timezone, first observed, predecessor and provenance. Preserve withdrawal history subject to rights. |
| Development | Group revisions and translations using official IDs or verified links. Never merge by similar title alone. Preserve each text and flag substantive discrepancies. |
| Monitoring rule | Tenant, file, version, effective interval, languages, entities, phrases, exclusions, structural links, event types, priority and recipients. Question-only files search only the question language until explicit terms exist. Explain matches. A rule edit creates a versioned change on the same file, previews delta and keeps historical backfills out of urgent delivery. |
| File event | Workspace + file + revision + event kind as logical identity, all match reasons and a monotonic file position. Individual personal read/unread, shared assignment, resolution and delivery are distinct. No shared team Reviewed baseline. Revisions and workspace actions append to history; the live view derives compatible projections and keeps conflicts side by side. |
| Delivery intent | Recipient membership, channel, event or fixed digest window, idempotency key, attempts, provider receipt and disposition. Urgent channels are opt-in native notifications and non-blocking in-app toasts; digest is the default. Recheck RBAC permission, membership and preferences immediately before sending. |

**Adapter fingerprint decision (16 Dec, CoS):** Approve a versioned source-feed fingerprint **v1** over stable observable fields: source, language, native `recordId`, verbatim event `kind`, `publicationDate`, `citationUrl`, `editionId`, optional `part`, and `label`. Exclude topic-dependent `matches`, cursor/page and feed sequence `id`; store feed sequence, `observedAt`, raw provenance and first-observed separately. Do not include `observedAt` in logical identity: re-observation changing its timestamp must not create a duplicate. This fingerprint proves observable metadata identity only; it is not a content-level revision fingerprint. If the source emits repeated corrections with identical metadata, do not force uniqueness with observation time: either record them as observations under one logical event or mark revision detail unavailable until the source supplies a canonical revision ID/digest. UI must say source-reported added/corrected/removed, never baseline `added` = newly enacted or generic `removed` = legal withdrawal. Store match/rule associations in the separate append-only event↔criteria relation with rule version and match reasons; never put query-dependent matches in canonical event payload or fingerprint. Honor `redistribution` metadata-only/cite-only and attribution. Source-feed completeness never proves independent official head or Verified status.

- Collect public records once where permitted. Match private criteria inside tenant boundaries. Keep private notes, client lists and search terms out of shared indexes, telemetry and other tenants' messages. Combined personal views do not imply combined export rights.
- Commit revisions and checkpoint advancement atomically within a store. Across stores use a durable outbox, idempotent consumers and reconciliation. Replay with overlap plus periodic full comparison for late records. A failed fetch is never a withdrawal.
- Track acquisition, normalization, matching and delivery positions separately. Quarantine malformed items with explicit gaps. Bound backfills independently of live work. Reconcile before claiming recovery.
- Capture the visible snapshot position on review. For filtered views mark explicit revisions seen or ask before clearing the whole file. Preserve old review dates as historical labels; initialize new positions with an explained catch-up window. Never invent past receipts.
- Authorization is permission-based, never UI-only or role-name hardcoded. Workspace managers can customize roles and mappings; server checks guard self-escalation, last-owner removal and audit every role change. External brief links are fixed snapshots, revocable/expiring, view-only, and exclude private notes and membership.
- Operational settings are admin-portal managed through a shared settings contract (M19), with validation, effective preview, audit and secret masking. No operational setting requires editing environment variables or redeploying; per-user preferences stay user-owned.
- Urgent notifications require explicit browser/OS permission, deep-link to evidence and never block the workflow. Provider acceptance is not readership. Corrections only reach still-authorized original audiences; a translation alone is not a second urgent alert.
- Define typed changes, coverage and acknowledgement contracts before UI work. Reuse them for web, authorized HTTP and appropriate MCP clients. Keep existing public contracts compatible or version them. Private file state stays separate from public corpus endpoints.
- Reuse `src/routes/changes.ts`, `src/routes/source-feed.ts`, `src/procurement/chain.ts`, existing policy flags, saved briefs and feature gates. Evaluate CHS `corpus`, `api-billing`, `jobqueue`, `datetime`, `email-core`, `email-server` and `email-providers` before adding infrastructure. Verify lease, retry and receipt semantics in the target runtime. Extend shared packages for cross-product gaps.

### What “checked” means

| State / condition | User-facing result |
|---|---|
| Not checked / no observation | No successful observation yet; when to expect first attempt if known |
| Verified | Complete observation within declared cadence and grace; show verified-through and named sources/languages |
| Late | One expected window missed; show last verified success separately; stop all-clear |
| Gap | Two expected runs missed, or failed attempt left window uncovered; show last success and affected interval; stop all-clear |
| Processing delayed | Acquisition current but matching/indexing behind; show each position separately |
| Not monitored | Outside entitlement, coverage or rights; explain why and setup action |
| Recovery | Label delayed events, affected interval and residual gaps; reconcile before claiming complete |

Freshness belongs to source × language × partition and uses that lane’s declared schedule and grace, never a universal fixed hour limit. Show actual last success and separate attempt, success, verified-through, latest document and matching positions. Show affected gaps in inbox, digest and brief; a saved evidence date is never a health signal.

## 5. Source qualification order

| Priority | Event family | Must detect | Independent comparison |
|---|---|---|---|
| 1 | Gazette Parts I–II, then extras and supplements separately | Proposal, instrument, correction, comment window, stated commencement | Official tables of contents, instrument text and corrections |
| 2 | Committees, studies, reports and calls for briefs | Meeting moved/cancelled, agenda/witness change, deadline added or shortened, report and response | Notice versions, meeting calendar, study pages and reports |
| 3 | Bills, amendments, votes and chamber agendas | Stage, amendment, recorded vote, scheduled business and assent | LEGISinfo history, Journals, recorded divisions, orders of business |
| 4 | House and Senate debates and committee evidence | Speaker, quote in context, correction and official transcript availability | Official sitting/meeting indexes and transcript passages, chamber by chamber |
| 5 | Consultations and statutory versions | Opening, extension, closure, outcome, changed provision and effective date | Departmental notices, consultation registers and consolidations |
| 6 | Beat-specific publications, funding and procurement | Revised plan, award, funding window, amended opportunity | Publisher listings and revision history; respect separate procurement gates |

For every lane require rights, identity, cadence and history checks. Progress **unconnected → replay verified → scheduled shadow → pilot → monitored**. Regress to degraded automatically when evidence lapses. A provisional source and official transcript need separate labels and clocks. Never promise real-time speech detection from delayed transcripts. Show only source-stated deadlines with original text and timezone. Unknown time is not midnight.

**Current local qualification evidence (not live):** no lane is qualified as monitored. See [SOURCE-LANES](product/monitoring/SOURCE-LANES.md) for the lane matrix and operator runbook. Priority blockers:

- **Gazette Part II:** per-language and edition manifests exist locally; supplement/history gaps, hosted receipt verification and D-08 approval remain open.
- **Committees:** no recurring registry job; incomplete chamber/language coverage, broken study links and no scheduled shadow evidence.
- **Bills, amendments and votes:** registry family mapping needs reconciliation; Journal/division coverage and known count discrepancies remain open.
- **Hansard and committee evidence:** Hansard jobs are weekly; committee evidence is manual/local with French-link, full-original and serving gaps.
- **Consultations and statutory lifecycle:** different denominators and jobs, documented degraded outcomes, incomplete proposal-to-law links and rights/privacy review.

Select expansion by audited misses, user impact, rights and operating cost. Consider one provincial legislature or regulator when at least three committed pilot teams name the same missing jurisdiction and a sustainable qualification path exists. Federal coverage is not national coverage.

## 6. Relevance, delivery and trust

**M07 · Retrieval lead — relevance.** Begin with explicit identifiers, entities, aliases, exact phrases, bilingual synonyms, exclusions and confirmed links. Question-only files search only the question language until explicit terms exist; optionally suggest reviewed bilingual terms without claiming automated translation. Explain “matched ENVI study X / French term Y” with text. Rank explicit links and material revisions ahead of passing mentions. Preview up to 30 days of matches and expected volume before enabling a rule; label missing history. Mute one term, entity or file without losing the record. Keep semantic suggestions separate until blind testing shows incremental recall without unacceptable noise.

**M08 · Product lead — inbox.** Ship personal unread, assignment, backup, due date, snooze, resolve/reopen, cross-file grouping and action history. Any owner, admin or member who can edit the file may assign, claim, resolve, reopen or hand off; viewers are read-only. The assignee must be able to read the file; losing access returns open items to the team. Keep “I've read it,” “someone owns it,” and “resolved” distinct, and never add a shared Reviewed baseline. Revision history is append-only with a live derived view; conflicts stay side by side. Move the workspace home to an authorized-files inbox (M17). Show evidence in one click. Add “what did we miss?” to capture a source URL and expected file. Test keyboard, screen reader, mobile and bilingual layouts with genuine long titles.

**M09 · Delivery lead — digest preview, native notifications and toasts.** Digest stays the default and begins as preview-only for a local weekday time, with afternoon handoff option. Urgent alerts are explicitly opt-in per person and file for specific trigger classes such as moved/cancelled meetings and added or shortened source-stated deadlines in the next 7 days. Deliver urgent items through explicitly permissioned native notifications and non-blocking, dismissible in-app toasts; never modal or focus-stealing. Deep-link to the item and thread corrections. Keep correction to an urgent item urgent and linked to the original; a translation alone is not a second urgent alert. Group related updates; respect quiet hours and daily caps; state what was held. No notification service is enabled locally.

- Pilot preview-only, then internal recipients, then explicit opt-in. Exercise DST, weekends, recipient removal, renderer failure, timeout after provider acceptance, duplicate callbacks, bounces, permission denial, unsubscribe and unsupported platforms. Provider acceptance is not inbox delivery or readership. Reconcile ambiguous sends before retrying.
- Minimal subjects and authenticated deep links. Put no private notes, client names or sensitive query terms in external previews by default. External brief publication requires the RBAC permission in M16/M18, not simple approval. Add calendar subscriptions or Teams/Slack only when pilot evidence identifies friction; reuse delivery intents.
- Measure collection, storage, matching, egress, delivery, support and optional inference cost per active file and team. Separate shared acquisition from marginal tenant cost. Test busy sitting days and backfills separately. Avoid billing for retries.

**M10 · Research lead — evidence, briefs and corrections.** Link facts to source revisions and quote spans; show original language and separate interpretation. Unify evidence capture with M15 and add per-brief snapshot sharing with M16. Saved briefs remain immutable, can be revised from a snapshot, and show correction-needed flags when linked evidence is superseded. Show superseded notices on old links; require re-review before reissue and notify only still-authorized original audiences. With AI disabled the entire monitor, timeline and briefing workflow must work. AI drafts stay optional, reviewed and subject to existing D-01/D-02 gates. Never use a model as the sole filter for critical alerts.

**M11 · Operations lead — coverage desk and source lanes.** Track official head vs acquired vs indexed vs matched vs delivered, affected files, gap age, next check and replay status. Apply source-specific schedule/grace and the verified/late/gap/not checked/not monitored states from M01/M06. Alert operators on missed runs, unexpected zero volume, schema drift, one-language loss and queue lag. Follow the [SOURCE-LANES](product/monitoring/SOURCE-LANES.md) runbook. Rehearse a source outage and delivery outage: mark degraded, identify affected interval, suspend misleading quiet messages, restore, replay, reconcile, notify affected users and record cause.

## 7. Delivery sequence

Assume three engineers covering collection/data, API/reliability and product/delivery; a product/research owner with bilingual editorial review and design support. With fewer people preserve order and reduce simultaneous lanes. Reserve one day per engineer per week for repair and verification. External decisions, release dependencies and sitting calendars can extend elapsed time.

| Window | Engineering | Product and evidence | Exit decision |
|---|---|---|---|
| Days 1–10 | M01–03, M06 baseline; M04–05 contracts and Gazette fixture; M14 setup/criteria path; M15 universal evidence capture | Observe routines; freeze priority events and reference cases; inventory source eligibility | No false freshness, two-workspace replay, bilingual parity, one setup path and reviewable event contract |
| Weeks 3–5 | M04–05 durable slice; M14–M15 integrated; shadow one scheduled lane if permitted; M11 health and replay | Compare daily to official listings; classify every omission | Backfill preserves identities/review state; in-place term editing and one-action save to evidence work; gaps visible |
| Weeks 6–8 | M07–09 inbox, owner, digest previews, opt-in native/toast alerts; M16 brief share/revise; M17 inbox home; M18 customizable RBAC; second qualified lane | Sitting-day drills, paired EN/FR checks, client boundary tests, time baseline | No lost critical fixture or audience leak; assignment/RBAC/sharing rules hold; available sources named |
| Weeks 9–12 | M10 correction-aware briefs; qualify bills/votes where ready; failure drills | Private pilot over at least one complete sitting week with independent parallel checks | Publish pilot scorecard internally; expand, narrow or pause per lane |
| Weeks 13–16+ | Fix most costly misses, improve onboarding and exports | Four-week repeat-use and priced continuation test, including a quiet week where feasible | Commercial decision based on substitution, reliability and cost |
| Months 5–6 | Add highest-demand integration or jurisdiction | Demonstrate second cohort can onboard without custom engineering | Expand only if quality holds and support per file falls |

### First ten working days

1. **Days 1–2:** freeze starter jobs and event classes. Map one source through existing ledgers. Capture 503, language, tenant, noon-review, dual-file-create, in-place criteria and universal-save fixtures. Record scheduled availability, permissions, costs and unknowns.
2. **Days 3–4:** land M01 contract and rendering together. Exercise empty, partial, late/gap, failed and successful-partial status in file, share and brief. Define M02 entitlements, credential provisioning and billing behavior with a disabled-feature spy.
3. **Days 5–6:** prove two tenants with disposable data, bilingual retrieval and deduplication. Write event, identity, cursor, revision, assignment, RBAC and delivery contracts using real source shapes. Select Gazette reference items independently of search results. Land M14 setup/criteria contract.
4. **Days 7–8:** replay an instrument and correction through a thin durable path. Simulate interrupted publication and replay. Prototype one row/reader save-to-evidence flow, inbox list and notification preview using the same event. Review with one person from each audience where available.
5. **Days 9–10:** run the synthetic deadline story, score baseline failures without hiding missing capabilities, estimate cadence and cost, and choose first shadow lane. Record blockers, owners and next verification date in the reconciled plan.

## 8. Proving the product works

**M12 · Independent evaluation owner.** Follow [EVALUATION.md](product/monitoring/EVALUATION.md). Establish ground truth separately from implementation. The scored unit is a **development**, identified by an official native ID or reviewer-verified link; use one scored case per development and keep source/language manifestations in an evidence ledger. Never score duplicate manifestations as separate developments or let one development cross splits. Before tuning, sample at least 200 distinct official developments across initial families, including 40 critical changes and 40 examples per language; categories can overlap. Include spelling variants, date-only notices, translation delays, corrections, cancellations and late arrivals. Add irrelevant near matches. Supplement rare cases with labeled synthetic fixtures and report separately. Freeze a held-out portion and retire it if its labels influence a change.

For a full sitting week, two bilingual reviewers independently enumerate official changes for a predefined file list, adjudicate relevance and severity, and compare with the actual inbox and receipt trail. Sample quiet days too. Count undiscovered official items in the denominator. Report counts, gaps and lag by family, language and severity, not just pooled percentages. Record official source evidence, reviewer rationale, receipt and adjudication data locally with anonymized IDs.

| Proposed gate | Measurement and decision |
|---|---|
| Coverage honesty | Zero false all-clears in fault injection and audited windows. Every missed scheduled run visible within one expected interval. |
| Acquisition | ≥99% of eligible official revisions acquired by declared source deadline per lane. Report late recoveries separately. Unknown denominator means partial coverage. |
| End-to-end recall | ≥95% of independently relevant developments reach the correct file on time per language and family. Zero critical misses in audit; any such miss pauses expansion pending repair. |
| Precision | ≥90% of urgent alerts judged actionable; ≥80% of sampled digest items useful. Review ignored items as well as opened ones. |
| Speed | Fast lanes: proposed p95 ≤15 minutes from official availability to provider acceptance where cadence permits; separately p95 ≤5 minutes from ingestion to acceptance. Other lanes use a published source-specific window. Never substitute ingestion time for unknown publication time. |
| Delivery | ≥99% of scheduled digests accepted within 10 minutes of local target, excluding opt-outs. Report bounced, failed, suppressed and unknown separately. Zero duplicate sends in replay; investigate every pilot duplicate. |
| Confidentiality and citation | Zero wrong-audience disclosures. Every exported fact has a resolvable source revision; every audited critical deadline and quote matches the original. Stop affected delivery on failure. |
| Adoption | ≥6 of 10 teams retire one named manual check for four consecutive weeks, with ≥30% median reduction in observed triage time. Include dropouts. |
| Commercial | ≥4 of 10 accept priced continuation or enter a documented purchasing process at sustainable pricing. Report actual paid conversions separately. |

Require at least 30 relevant audited cases per language per lane and two real scheduled cycles before promotion. Extend observation for sparse sources. Report raw fractions and uncertainty; a small sample cannot certify rare-event reliability. Do not promote on replay alone. Isolate any lane with a critical miss or false all-clear, retain working lanes with explicit scope and rerun failures after repair.

Measure **officially available → observed → acquired → ingested → indexed → matched → queued → accepted → acknowledged → acted on**. Record availability-to-ingestion timing separately from ingestion-to-acceptance. Keep time bounds for imprecise publication dates. Log opaque IDs and failure stages, not confidential content. Review the three most costly misses and three noisiest alerts each week.

**Harness follow-ups before treating M12 output as complete evidence:** score rows only through distinct development identity (deduplicate manifestations), add observer-cycle and adjudication records, record availability-to-ingestion timing, and enforce scheduled-cycle and promotion gates in code/runbook. Synthetic fixtures never count toward official sample minimums. No pilot or source qualification is claimed until real scheduled cycles pass.

## 9. Adoption and distribution

**M13 · Product owner.** Follow [PILOT.md](product/monitoring/PILOT.md) and [POSITIONING.md](product/monitoring/POSITIONING.md). Recruit ten independent teams: four GR firms, two policy/association teams, two political offices and two specialist newsrooms, including French-first users. Use real files with permission. This is a learning cohort, not a representative survey. Bilingual federal GR firms with multiple active files are the beachhead hypothesis to validate, not an established market. Keep procurement validation separate. No recruitment, outreach, observations or price validation has happened yet.

- **Before onboarding:** inventory subscriptions, manual tabs, minutes, misses, privacy constraints and spending. Pick one high-stakes and one noisy file per team. Agree on urgency before sending anything.
- **First session:** paste a bill, committee or official URL or import terms. Suggest explicit bilingual aliases and exclusions. Show recent results, expected volume, gaps and first digest. Target first useful monitor in 10 minutes without engineer assistance.
- **Week one:** run alongside existing tools. Compare discoveries and false positives daily. Attribute every miss to publisher, collection, indexing, matching, ranking, delivery or interface.
- **Weeks two to four:** observe delegation, circulation of a brief and willingness to retire a routine. Keep backups until the lane qualifies. Extend observation to measure four full weeks after substitution.
- **Purchase test:** offer a solo beat plan, team desk and multi-client firm plan. Test predictable monthly pricing with explicit coverage, seats and delivery limits. Separate developer usage and optional inference. Set price hypotheses from cost and existing spend before interviews. Record offers, objections, purchasing steps and signed renewals.
- **Distribution:** demonstrate one real week of a public file with permissions and citations. Publish source-level coverage and correction history where allowed. Make approved client briefs and invitations useful entry points without disclosing private files. Prioritize analyst referrals.

If teams like briefs but keep every monitoring routine, diagnose recall and delivery before expanding. If precision is high but usage low, test timing and routing. If unmet demand clusters around one source, qualify it before adding a dashboard. If trust and use are high but buyers decline, revisit packaging and cost.

## 10. Release decisions and exclusions

- **Replay → shadow:** contracts, failure tests, source rights and existing environment approvals satisfied. No user delivery.
- **Shadow → pilot:** scheduled observations, independent reconciliation, correct audience boundaries, opt-in recipients, tested correction and rollback. Only named eligible lanes.
- **Pilot → commercial:** reliability, substitution, economic and existing release gates met. State coverage commitments and support ownership. Switch delivery off independently of reading. Preserve pending events and reconcile before resuming.
- **Defer:** general chatbot expansion, automatic client-facing synthesis, unrestricted national promises, full CRM, social listening and separate apps per persona. Reconsider when a pilot identifies a specific unmet job.

### 10.1 Remaining owner and input gaps

These are not open product-preference questions; all route-changing choices are locked in §11. They require source evidence, operator design or user confirmation before promotion:

1. Record exact cadence and grace values per source × language × partition from each lane’s schedule, and name who owns updating them. No universal fixed hour threshold.
2. Implement per-workspace retrieval credential provisioning, rotation and revocation in the admin portal (M19) for self-serve onboarding. The local JSON environment map is a boundary, not the final onboarding UX or settings source.
3. Choose notification implementation details and platform support (browser/PWA permissions, unsupported platforms, caps, quiet hours) while keeping native + non-blocking toast behavior. No notification service enabled locally.
4. Define the permission catalogue and default role mappings for customizable RBAC, including external brief publishing, assignment, member management and audit rules.
5. Resolve source rights/use decisions (including D-08), hosted receipt verification, retention/privacy review and legal copy for external briefs.
6. Run independent M12 sample collection and promotion audits; close duplicate-development scoring, availability-to-ingestion and scheduled-cycle gate gaps in the harness.
7. Test commercial packaging and pricing with pilot teams; treat all price bands as hypotheses until purchasing evidence exists.
8. Complete pilot recruitment, consent and observations with no client data committed to the repository.

## 11. Delivery record

**2026-12-16 — Build authorized.** Gazette instruments first, committee changes second.
Chief of Staff owns product acceptance, pilot design and this record. Standing EM
`ses_d80757120ffeI7Y47WqHOHrAF6` owns engineering integration, worker assignments
and verification, after the prior OpenAI-backed manager hit its provider limit.
Use bounded `opencode/gpt-6-luna#medium` and `#high` workers; sequence shared files.
Current scope is local development and disposable verification. No hosted starts,
outreach, billable evaluation, customer delivery or production rollout.

**16 Dec local checkpoint accepted (first checkpoint):** EM verified M01–M03, M02 adapter/metering, M06 local qualification projection, M12 local scorer and M20 share-gate/audit/origin fixes in the working tree. Evidence: focused suites 107 passed (19 opt-in Workerd skipped); disposable Workerd suites 27/27 passed, including M01/M03 `workspace-feed-gazette` 15/15 after reproducing 5 failures and M20 `policy-file-share` 11/11; root `bun run typecheck` passed all five stages; `git diff --check` clean. No hosted validation, deployment, commits, pushes, credential reads, spend or external traffic occurred. M06/M12 remain local qualification/scorer baselines, not live qualification or official M12 audit evidence. M19's authenticated admin-portal settings runtime/store is not implemented; tenant credentials remain a local bootstrap seam. Friction audit added M14–M18 and security added M19–M20. All five route-changing product choices are locked in §11; no checkpoint implies release or customer delivery.

| Checkpoint | Owner | State / evidence required |
|---|---|---|
| M01–03, M06 baseline, M12 scorer, M20 security | EM | Local checkpoint accepted 16 Dec per evidence above; hosted/live gates remain open |
| M04–05, M11 | EM | Active next: durable revision history, per-user unread, recovery and coverage positions |
| M07–10 | EM + Experience team | Design protocol done: [EXPERIENCE](product/monitoring/EXPERIENCE.md); implementation pending |
| M12 | Evaluation team + EM | Protocol done: [EVALUATION](product/monitoring/EVALUATION.md); independent audit outstanding, harness gaps in §8 |
| M13 | Pilot & Adoption team + Commercial team + Chief of Staff | Protocols done: [PILOT](product/monitoring/PILOT.md), [POSITIONING](product/monitoring/POSITIONING.md); recruitment/pricing observations outstanding |
| Source operations | Sources & Coverage team | Matrix/runbook done: [SOURCE-LANES](product/monitoring/SOURCE-LANES.md); no lane qualified live |
| M14–M15 friction fixes | EM | Next queue after M04–05: single setup path/in-place criteria edit and universal Save to file/Add to brief |
| M16–M18 sharing, inbox, RBAC | EM | Queued: brief snapshot/RBAC, inbox-first home and customizable roles after durable history |
| M19–M20 admin settings and security | EM | M20 local fixes verified (11/11 share tests, 45/45 origin tests, typecheck); M19 admin-portal runtime settings unimplemented, security requirements in [SECURITY-RISKS](product/monitoring/SECURITY-RISKS.md) |

**16 Dec support handoffs complete:** Experience added M14–M19 interactions to [EXPERIENCE](product/monitoring/EXPERIENCE.md); Evaluation audit kit and schemas in [evaluation/](product/monitoring/evaluation/AUDIT-KIT.md) (synthetic example validated locally); Sources schedule matrix in [SOURCE-CADENCE](product/monitoring/SOURCE-CADENCE.md); Pilot templates in [pilot/](product/monitoring/pilot/INTAKE-SHEET.md); Security review in [SECURITY-RISKS](product/monitoring/SECURITY-RISKS.md). None are hosted evidence or proof of live qualification.

**Journey product set (16 Dec):** [JOURNEYS](product/monitoring/JOURNEYS.md) maps ten
primary journeys across four personas plus workspace admin and operator, separating
current routes from target behavior. [FRICTION](product/monitoring/FRICTION.md)
records code-observed interaction friction, step collapses and missing pathway links
(F1–F8 and fix order).

**Non-code team handoffs (16 Dec):** protocols are complete and local-only, without
recruitment or external verification. All five product choices are resolved in the
Product decisions section below. Remaining owner/input gaps are in §10.1. Evaluation
harness follow-ups: score one case per development, record availability-to-ingestion
timing and enforce scheduled-cycle promotion gates. No source lane is qualified on
current local evidence.

**Teams and handoffs (16 Dec):** Engineering Manager `ses_d7f1955c7ffe9vlgj5zBM5GpT3`
(repeated provider outages: paid balance empty, OpenCode free limit, OpenRouter route
error; current manager runs on free Muse Ember override after releasing all settled
worker claims. M15 eligible sources locally verified 65/65 + five-stage typecheck;
M18 backend/roles UI accepted; M16/M17/M19 partial work on disk); Product & Experience
`ses_d8074850effer4gh98fsCVKtaY`; Pilot & Adoption `ses_d80748509ffeluLmPyP0UTwazV`;
Independent Evaluation `ses_d80748502ffeCeLWUpNyP2b7YO`; Commercial & Competitive
`ses_d807484e9ffeEuL03yha8Rgm9s`; Sources & Coverage
`ses_d807484e3ffeATKaT92daOv0fL`. The five non-engineering teams completed their
first protocol handoffs; targeted follow-ups now active: Experience updating
EXPERIENCE.md for M14–M18; Sources & Coverage writing SOURCE-CADENCE.md; Independent
Evaluation writing docs/product/monitoring/evaluation/ audit kit; Pilot & Adoption
writing docs/product/monitoring/pilot/ templates; new Security/Privacy reviewer
`ses_d8060e6a1ffenXd2iUvkv56pQ1` completed SECURITY-RISKS.md read-only:
one confirmed medium same-workspace share gate bypass (M20), plus design
requirements for M02/M09/M16/M18/M19. All non-engineering teams write only their
owned files under `docs/product/monitoring/`; local work only, no code/tests
edits, outreach or hosted changes.

### M13 intake and weekly scorecard

Use anonymized team and file IDs. Keep case details and contact information outside
the repository. Freeze criteria before showing CivicSignal results.

1. Ask “Show me yesterday's monitoring routine.” Time the check, list the sources,
   terms and languages used, and identify who receives the result. Pick one routine
   whose replacement would matter and record its frequency and required deadline.
2. Ask for one costly miss and one noisy alert. Agree in advance which changes
   require interruption, which belong in a digest and what makes an alert useless.
3. Observe the §2 task without coaching. Record time, evidence accuracy, handoffs,
   wrong-audience risk and every place the user returned to an incumbent tool.
4. Each week record eligible working days, completed checks by tool, median minutes
   per matched task, relevant official events, timely matches, useful/total alerts,
   critical misses and whether the named routine resumed. Treat zero denominators
   as unmeasured. Separate sitting and recess periods.
5. Count substitution only after four consecutive eligible weeks of voluntary use
   without that duplicate routine. Record withdrawals and unknowns in the enrolled
   denominator. Compare paired baseline and follow-up minutes per team before
   reporting the median percentage reduction. Track verbal interest, procurement,
   signed agreement and payment separately.

### Product decisions

- **16 Dec — M15 source revision, Add to brief and excerpt rules (CoS decision).**
  1. *Revision identity:* Prefer a source-native canonical revision ID/digest. Otherwise
     use a versioned adapter metadata fingerprint (as Gazette v1), recorded with
     revisionBasis so UI can say metadata-only. Stable ID without a changed canonical
     revision or fingerprint is one logical record; additional feed observations
     attach as provenance/observations with revision-detail-unavailable, never as
     invented content revisions. Never label a change as legal correction/withdrawal
     without source-reported evidence.
  2. *Add to brief:* Add to brief persists the item as file evidence if not already
     saved (idempotent, no duplicate evidence) and places it in the explicit brief
     selection/open draft. Save to file alone saves evidence without selecting it for
     a brief. New briefs still start empty; automatically selecting every saved
     source is prohibited and the legacy UI default must be fixed.
  3. *Excerpt capture:* Respect each source's redistribution policy. Metadata-only or
     cite-only stores metadata and citation only, with no body text. When body text
     is permitted, prefer the user's explicit text selection with source span; if no
     selection exists, capture only a bounded permitted excerpt or source-provided
     excerpt with exact anchors (never whole document/transcript). Show what will be
     stored and allow omission/edit before save; preserve original language.
- **16 Dec — Partial or unavailable delta preview can save with explicit future-only acknowledgement (CoS decision, M14).**
  Missing/partial retained history or an unavailable adapter must not block creating
  or revising criteria. Show the partial preview and available window truthfully,
  require an explicit acknowledgement that monitoring starts from the current cursor
  with no historical backfill and that no preview/all-clear was established, then
  save the rule version. First-run workspaces and disconnected sources remain
  usable; coverage stays not checked/not monitored until a real check completes.
  Automatic backfill stays disabled; a later explicit bounded backfill follows the
  rule-change backfill decision.
- **16 Dec — External source-text decision: statute open-licence excerpts allowed; others cite/metadata only (CoS decision update, M16).**
  Persist a rights snapshot on each evidence revision or derive it server-side from
  the trusted corpus policy at publish time; missing/unknown rights always fail
  closed to citation/metadata only. Federal/Ontario statutes may include a bounded
  excerpt (policy excerptMaxChars, currently 4000) only when the policy is
  redistribution=open and the snapshot carries full attribution, licence URL,
  official source link and policy conditions (not official version; due diligence).
  Gazette (metadata-only), Hansard (cite-only) and committee evidence (no confirmed
  redistribution permission) remain citation/metadata only for external snapshots
  until a rights/policy path explicitly permits excerpts. Internal authorized
  members may see selected excerpts with provenance when internal terms allow.
  Never infer rights from source type alone when the evidence lacks policy data.
- **16 Dec — External brief snapshots fail closed on source excerpts without explicit rights (CoS decision, M16).**
  Each evidence item used for external publication must carry an explicit
  redistribution/rights value plus attribution. Missing, unknown or metadata-only/
  cite-only rights mean external snapshots omit source excerpts, source body text
  and any skeleton bullets quoting them; include only permitted citation metadata,
  official URL, as-of date and reviewed user-authored text with citations. Internal
  member snapshots may show selected source excerpts to currently authorized
  members with provenance when internal access terms allow. Add evidence-contract
  rights fields only through the source licensing path; until then fail closed and
  test missing-rights omission separately from explicit excerpt permission.
- **16 Dec — Shared brief skeletons are note-safe by audience (CoS decision, M16).**
  Internal member-only brief snapshots may contain notes explicitly selected for
  that brief only when every resolver rechecks current workspace membership, file
  access and entitlement; label note-derived content so it is distinguishable from
  sourced facts. External published snapshots are built from an explicit allowlist
  (reviewed user-authored body, public source citations/metadata, as-of date) and
  must exclude workspace notes, note-derived skeleton bullets/content, private
  sources, member data and other files by construction. If a skeleton bullet depends
  on a note, reject or strip it for external publishing unless the author rewrites
  it as reviewed text with permissible public citations. Test with a note-derived
  skeleton fixture; never serialize the whole internal brief object to a share.
- **16 Dec — Internal brief links require member authentication and current access (CoS decision, M16).**
  A member brief link is a pointer, not a bearer grant: require authenticated workspace
  membership, current file access and the relevant feature entitlement before
  returning the snapshot. Revoked/removed members lose access even with the token.
  External published brief links are a separate RBAC-permissioned immutable view-only
  snapshot with expiry/revocation, no membership grant and no private notes/member data.
- **16 Dec — Workspace retrieval credentials are write-only replacements (CoS decision, M19).**
  The admin portal accepts a replacement secret once, stores the raw value server-side
  in the approved secret store/Vault, and never returns it in reads, logs or client
  state. UI exposes status, metadata, rotation/revocation times and audit only.
  Authorized admin can enter a replacement or revoke; changes are validated, audited
  and use safe cutover/overlap semantics so a failed replacement does not break the
  lane. This supersedes the earlier "one-time reveal" wording. A future key generator
  may write directly into storage without displaying the secret. Local development
  uses fixtures only: no real credentials or hosted provisioning.
- **16 Dec — M19 source-lane settings core is only the first tranche (CoS decision).**
  Accept the reviewed shared settings contract/audit/preview/concurrency and
  source-lane controls as a local first tranche, labelled incomplete M19. Full M19
  acceptance still requires the admin-portal matrix for feature gates/plans/overrides,
  per-workspace retrieval credential provisioning/rotation/revocation with write-only
  secrets, RBAC catalogue/default templates, brief sharing defaults, notification
  policy and qualification/runbook controls, all with permissions, preview, audit and
  rollback. Settings for capabilities not yet built must be admin-portal managed when
  those capabilities land; do not mark M19 complete on the source-lane slice alone.
- **16 Dec — New briefs start with explicit evidence only (CoS decision, M15).**
  Opening a new brief starts with no sources, notes or checks selected unless the
  user explicitly clicked Add to brief on those items. Show an empty-state guide to
  select evidence; offer an explicit select-all action only as a labelled bulk
  choice. Revisions from a saved brief preselect that snapshot's included evidence.
  Never auto-include all saved sources merely because they exist on the file.
- **16 Dec — Rule-change delta preview uses local retained history by default (CoS decision, M14).**
  Previewing a criteria revision computes matches only from local retained history
  for the file, labels the retained-history window and known gaps, and states that
  it is not a complete live preview. It uses zero retrieval units and never calls
  the source feed implicitly on typing, save or review. Any future explicit
  "preview from source" action requires separate entitlement/cost/rights controls
  and must still label provisional coverage; it cannot create notifications or
  claim Verified status.
- **16 Dec — Rule-change backfill is bounded, labelled and non-urgent (CoS decision, M14).**
  A new rule version may match existing retained history, but only inside an
  explicit previewed window (default at most 30 days or available retained history,
  whichever is smaller) and rights limits. Store the match against the rule version
  with origin=backfill; never duplicate canonical events or rewrite prior history.
  Backfilled matches never trigger urgent or digest delivery, never appear as new
  since a review baseline, and live in a clearly labelled history/backfill view.
  Show expected volume before applying; cap or require explicit opt-in for large
  backfills. Removing or changing a term keeps prior events and rule-version
  associations auditable; it does not delete evidence.
- **16 Dec — Admin portal owns configurable settings (user decision).** Any operational
  setting exposed in the product (source cadence/grace, gates/plans, workspace
  retrieval credentials, RBAC permissions/templates, notification policy, brief
  sharing defaults, source lane pause/recovery controls) must also be configurable
  through the authenticated admin portal as the runtime source of truth. Use one
  shared validated settings service, effective preview, optimistic concurrency,
  actor/reason audit and rollback where safe. Secrets are write-only/one-time reveal
  after creation, never returned in reads or logged. Per-user preferences remain
  user-owned. Local environment configuration may seed values but cannot be the
  only way to change them.
- **16 Dec — Question-only files search one language until explicit terms exist (user decision).**
  Derive terms only for the question's language. Do not reuse the same tokens
  against the other language and claim bilingual coverage. Show the missing language
  as not monitored with an add-terms action. Any later model-assisted translation
  suggestion requires explicit review, cost controls and evaluation before counting
  as monitored coverage.
- **16 Dec — External brief publication uses RBAC (user decision).** Gate external
  publishing on an explicit workspace permission checked server-side (not a
  hard-coded owner/admin identity check). Default role mapping may grant it to
  owner/admin and deny members/viewers, but the authorization contract is the
  permission. Workspace roles and permission mappings are customizable: authorized
  workspace managers can create roles and edit permissions without code changes.
  Permission checks remain server-side on every action, with safeguards against
  removing the last owner or granting permissions the actor cannot manage, and all
  role changes are audited. Shared links remain a fixed view-only snapshot with
  existing 7/30-day lifetimes, revocation, superseded-notice behavior and no
  workspace membership or private notes exposure.
- **16 Dec — Freshness follows source-specific cadence (user decision).** Each
  source declares its expected schedule and grace. States: verified, late (one
  expected window missed), gap (two missed or failed uncovered window), not checked
  and not monitored. Show actual last success; stop all-clear on any affected Late
  or Gap. Show processing lag separately from acquisition.
- **16 Dec — Urgent delivery uses native notifications and in-app toasts (user decision).**
  Urgent alerts remain opt-in per person and file. Deliver them through explicitly
  permissioned native notifications and non-blocking, dismissible in-app toasts,
  not modal interruptions. Preserve the existing workflow; deep-link to the item
  and thread corrections. Digest delivery remains the default. No notification
  service is enabled in local development.
- **16 Dec — File editors can assign and resolve (user decision).** Any owner,
  admin or member who can access and edit a file may assign, claim, resolve, reopen
  or hand off items. Viewers are read-only. Assignees must be able to read the file;
  loss of access returns open items to the team. Actions retain actor and time.
- **16 Dec — Revision history replaces shared Reviewed baseline (user decision).**
  Do not add a shared team Reviewed baseline. Record source revisions and workspace
  actions as an append-only, dated history and derive the current file view live
  from those revisions. Preserve corrections, withdrawals, translation originals
  and previous states. Do not auto-merge conflicting facts; show them side by side.
  A “merge” combines compatible timeline/state projections, not legal or factual
  conclusions. Per-user unread state remains unless changed later.

## 12. Workstream traceability

| Journey | Primary work IDs | Decisions / artifacts | Evidence required to close |
|---|---|---|---|
| J1 Configure a monitored file | M14, M03, M01, M06 | Question-only language; freshness; EXPERIENCE; FRICTION F1–F2 | One setup path, inline term edit, bilingual scope preview, truthful pending/verified states |
| J2 Morning inbox | M17, M05, M04, M08, M15, M01 | Revision history; assignment; EXPERIENCE; FRICTION F4, F7–F8 | Unread/actionable across files, per-user unread, visible coverage, reliable save action |
| J3 Investigate change | M04, M05, M15, M11 | Revision history; source cadence; EXPERIENCE; FRICTION F3 | Revision identity, before/after or honest unavailable state, conflicts side by side |
| J4 Assign and hand off | M08, M18, M04 | Assignment rule; revision history; FRICTION missing links | File editor assignment/resolve/reopen, access loss handling, audited actor/time |
| J5 Coverage and freshness | M01, M06, M11 | Source-specific cadence; SOURCE-LANES; EVALUATION | Per source/language/partition states, last success, late/gap, replay/recovery evidence |
| J6 Alerts and digest preview | M09, M06, M01 | Native + toast opt-in; freshness; PILOT; POSITIONING | Preview honesty, explicit permissions/opt-in, caps/hours, correction threading, no duplicates |
| J7 Prepare cited brief | M10, M15, M04 | Revision history; legal/AI gates; FRICTION F3–F4 | Revision-linked evidence selection, saved snapshot, traceable claims, deterministic no-AI path |
| J8 Share, correct and reissue | M20, M16, M18, M10 | RBAC external publishing; revision history; FRICTION F5; SECURITY-RISKS | Existing member share gated before content; permission-checked snapshot, expiry/revocation, excluded notes, superseded notice/reissue |
| J9 Membership, RBAC and admin settings | M18, M19, M02 | Customizable RBAC; admin portal settings; safe guards; POSITIONING | Custom roles/mappings, server-side permission checks, admin portal settings edit/audit/rollback, no self-escalation/last-owner loss or secret exposure |
| J10 Niche beat | M07, M05, M10, M15, M16 | Question-only language; revision history; PILOT; SOURCE-LANES | Narrow-beat discovery, original language, source-only packet, private lead exclusion |

## 13. Completeness checklist

- [ ] Every locked product decision in §11 has implementation tests and UI/EN/FR evidence, or an explicit owner gap in §10.1.
- [ ] Every primary journey J1–J10 has a current route anchor, target steps, friction mapping and acceptance scenario.
- [ ] Every friction F1–F8 in FRICTION.md maps to M14–M18 or a named later gate; no orphan finding.
- [ ] Every source/language lane has an independent manifest, replay evidence, scheduled shadow evidence and operator owner before "monitored".
- [ ] Every brief claim traces to a source revision; corrections flag affected briefs and old links; no silent rewrite.
- [ ] Every permission check is server-side and tested for disabled, revoked, wrong-workspace, member-share and custom-role cases; audit failures are never silently treated as success.
- [ ] Every operational setting is editable through the authenticated admin portal via one shared settings contract, with validation, preview, audit, rollback where safe and no secret leakage.
- [ ] All team protocol assumptions are marked target vs implemented; no document claims hosted coverage, adoption, pricing or AI effectiveness without dated evidence.
- [ ] M12 harness closes distinct-development scoring, availability-to-ingestion timing and scheduled-cycle promotion gates before any quality claim.
- [ ] Local vs hosted evidence is separated in the delivery record; no release/deploy/outreach authority implied by this plan.
