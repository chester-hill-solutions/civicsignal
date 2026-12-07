# ParlVu wave 1 - reuse survey

Scope: live listening/updates, video, quick clipping with live transcription, internal
workspace only. This document inventories what CivicSignal already has and decides
reuse / extend / new per need. It is a survey, not a design: no code or schema is changed.

Worktree: `/Users/ladmin/WebProjects/civicsignal-wt/parlvu-wave1` (branch `feat/parlvu-discovery`,
based on `origin/main`). Everything below was read from that worktree.

Method: read `CONTEXT.md`, `house-rules/index.mjs`, `services/home/app/routes.ts`, the
`src/web/*` workspace modules, the D1 migrations in `migrations/`,
`services/home/auth-migrations/` and `preview/*/migrations/`, and the collector services
`services/hansard`, `services/chamber-agenda`, `services/committee-replay`,
`services/committee-senate`, `services/house`. Grep terms: `parlvu`, `webcast`, `live`,
`transcript`, `clip`, `timestamp`, `bookmark`, `audio`, `video`, `m3u8`, `HLS`, `WebSocket`,
`text/event-stream`, `upload`, `agenda`, `sitting`, `watchlist`.

Headline: CivicSignal has a strong post-publication spine (Hansard, committee corpus,
source change journals, policy files, citations, workspace gates). It has **no** live
media path, no time-indexed transcript segments, no clip records and no moment marks.
The wave is therefore mostly "new", with the existing citation, feed, policy-file and
gate machinery reused around it.

## 1. Need-by-need survey

| Need | Existing asset (exact file/package/schema) | Verdict | Notes |
| --- | --- | --- | --- |
| Live session status (is a sitting/meeting live now) | `src/web/workspace-calendar.ts` + `src/web/house-sitting-calendar.json` (scheduled sitting days only); `services/chamber-agenda/worker.ts` + `services/chamber-agenda/run.py` (archived agendas, R2); `services/committee-replay/notices.py` + `scripts/committee-notices.py` (committee notices); `services/house/publish.ts` (calls with deadline state); `src/admin/monitoring.ts` (pipeline occurrence state, admin only) | **new** | The schedule spine exists, but there is no live state, no "now" source and no player. Nothing in `src/` or `services/` opens a WebSocket or emits `text/event-stream`; `m3u8`/HLS was not found. Calendar and notices can seed "what should be live", not "what is live". |
| Live transcript segment (timestamped, streaming) | `src/corpora/hansard.ts` (speech ID + citation grammar); `src/ingest/hansard.ts` (parses a published XML edition); `preview/hansard/migrations/0002_hansard_search.sql` (`hansard_search`); `preview/committees/migrations/0001_committee_preview.sql` (`cc_passages`: position, speaker, affiliation, text); `src/types.ts` `AiBinding` (Workers AI binding exists, but only embeddings are used in `src/index.ts` and `src/routes/workspace-related.ts`) | **new** | Every transcript in the product is post-publication. There is no ASR/speech-to-text call, no streaming ingest, no segment time column. Reuse the ID/citation grammar and the passage/reader shapes. |
| Moment mark (bookmark at a time in a session) | None. Nearest concepts: `services/home/auth-migrations/0009_policy_file_flags.sql` (`policy_file_feed_flag`, flags a whole record) and `services/home/auth-migrations/0003_workspace_policy_files.sql` (`policy_file_note`, free-text note with citation) | **new** | No timestamped bookmark exists in `src/`, `services/` or any migration. A mark needs a (session, media time, author) row; nothing today stores media time. |
| Clip record (start/end, owner, transcript slice) | None. Nearest storage patterns: `src/corpora/text-store.ts` (SHA-256 content-addressed R2 keys, `statute-text/sha256/`); `services/committee-replay/worker.ts` (`noticesGateway`: content-addressed writes verified by `sha256`); `wrangler.jsonc` (`CORPORA` R2 binding) | **new** | No media capture, transcode, upload or clip table exists. Reuse the content-addressed object discipline and the archive-gateway pattern; do not reuse the corpus bucket for user media. |
| Policy-file citation of a transcript or clip | `services/home/auth-migrations/0004_policy_file_evidence.sql` (`policy_file_evidence`: corpus_id, source_id, citation, source_url, excerpt, observed_at); `src/web/policy-evidence.server.ts` (signed proof, `isOfficialStatutesUrl`); `src/web/policy-files.server.ts` (`saveEvidence`); `services/home/app/policy-file-evidence.tsx`; `services/home/app/routes/policy-file.tsx` | **extend** | The table is hard-restricted: `CHECK (corpus_id = 'statutes-canada')` and the proof only accepts `https://laws-lois.justice.gc.ca`. ParlVu citations need a new allowed corpus/source-URL rule and a versioned proof domain (`civicsignal-policy-file-evidence-v1` today). The signed-proof and dedupe mechanics are reusable as-is. |
| Policy-file note citation (human-written) | `services/home/auth-migrations/0003_workspace_policy_files.sql` (`policy_file_note.citation`, `source_url`); `policyNoteForm` in `src/web/policy-files.server.ts` | **reuse** | Notes already accept any HTTPS source URL with a citation. No corpus restriction. A transcript quote or clip URL can be cited without schema change. |
| Policy-file watch / follow a source | `services/home/auth-migrations/0005_policy_file_watch.sql`; `0006_policy_file_gazette.sql`; `src/web/policy-watch.ts`; `src/web/policy-watch-state.ts`; `services/home/app/workspace-watch.server.ts`; `src/routes/changes.ts` (`/api/changes`) | **extend** | Watch is per provision or Gazette term, with a bounded recorded window and `last_result`. A live/clip watch is a new kind in the same pattern; the check-window and result-code discipline is reusable. |
| Transcript search (published Hansard and committees) | `src/routes/hansard.ts` + `src/corpora/adapters.ts` (`debateCorpus`, LIKE over `hansard_speeches.search_text`); `preview/hansard/migrations/0002_hansard_search.sql`; `src/routes/committee-corpus.ts` (`cc_fts MATCH`); `src/routes/workspace-feed.ts`; `src/routes/workspace-related.ts` | **reuse** | Two working engines over two stores. Live segments should land in the same record shape so the existing feed/related paths keep working; no new search service is needed for v1. |
| Unified feed surfacing (new record kinds) | `src/web/policy-file-feed.ts` (`feedSourceKeys`, `FeedRecord`, reader contract); `src/web/policy-file-feed.server.ts`; `src/routes/workspace-feed.ts` (`/api/workspace/feed`); `services/home/app/policy-file-feed.tsx` | **extend** | Add a source kind (e.g. live/clip) to `feedSourceKeys` and a row builder; `recordKey`, `meta`, `reader.contentState` and coverage already carry the needed contract. |
| Workspace routes and navigation | `services/home/app/routes.ts`; `services/home/app/workspace-copy.ts` (`workspaceDestinations`); `services/home/app/routes/workspace-scope.tsx`; `services/home/app/routes/workspace-home.tsx` | **extend** | Add a route under `/workspaces/:workspaceId/...` and one destination. The rail list is pure and pinned by a test, so the addition is small and testable. |
| Feature gating / rollout flags | `services/home/app/gates.ts`; `services/home/app/gates.server.ts`; `services/home/app/middleware.server.ts`; `services/home/auth-migrations/0002_workspace_membership.sql`; `src/types.ts` (`Env` `*_PREVIEW` vars); `wrangler.jsonc` vars | **reuse** | See section 6. Add a `FeatureKey` and an env flag rather than a new mechanism. |
| Source change journal (transcript revisions) | `src/routes/source-feed.ts` (`/api/debates/house/changes`, `/api/debates/senate/changes`, `/api/gazette/changes`); `preview/source-feed/migrations/0001_source_feed.sql` (`source_feed_identity`, `source_feed_editions`, `source_feed_events`); `scripts/lib/source-feed-store.ts` | **reuse** | A monotonic journal of added/corrected/removed records keyed by edition. It fits "the transcript was corrected" but has no time/moment semantics and no media fields. |
| Hansard speech identity and citation | `src/corpora/hansard.ts` (`hansard:en:sitting:intervention`); `src/routes/hansard-contract.ts` | **extend** | The grammar has no time offset. A live segment needs one more component, and `hansardCitation` already enforces the official ourcommons/sencanada origins. |
| Media/file storage | `wrangler.jsonc` (`CORPORA` R2); `services/home/wrangler.jsonc` (`STAGING_*` R2); `src/corpora/text-store.ts` | **new** | Policy files are D1 text only; there is no user upload path anywhere in `services/home`. Clips need a new R2 bucket/binding and an upload route. |

## 2. Reuse in place

Reuse these directly, without a new package or service:

- **Licence and item shape** - `@chester-hill-solutions/corpus` (vendored at
  `vendor/@chester-hill-solutions/corpus`): `RawCorpusItem`, `emitCorpusItem`, `truncate`,
  `attributionFor`, `parseCitation`. A transcript segment is another raw item with a
  policy.
- **Query parameters** - `@chester-hill-solutions/search-params` (used in
  `services/home/app/routes/workspace-calendar.ts` and `workspace-sources.tsx`) for the new
  route's paging/filter params.
- **Form validation** - `@chester-hill-solutions/validation` (used in
  `services/home/app/routes/policy-file.tsx` and `workspace-members.tsx`).
- **Workspace auth and roles** - `@chester-hill-solutions/auth` / `auth-d1` through
  `src/web/auth.server.ts` and `src/web/workspace-access.server.ts`; the permission
  tables are `workspace_feature` / `workspace_feature_permission`
  (`services/home/auth-migrations/0002_workspace_membership.sql`).
- **Commercial gates** - `services/home/app/gates.ts`, `gates.server.ts`,
  `middleware.server.ts` (`featureMiddleware`, `requireFeature`, `featureState`).
- **Policy-file storage** - the `policy_file*` tables and `src/web/policy-files.server.ts`
  (`createPolicyFiles`: `list`, `read`, `readFile`, `create`, `addNote`, `saveEvidence`,
  `issueEvidenceProof`).
- **Feed record contract** - `src/web/policy-file-feed.ts` (`FeedRecord`, `FeedMeta`,
  `FeedCoverage`, `readerContentStates`) and `src/web/policy-file-feed.server.ts`.
- **Reader contract** - `src/web/policy-reader.ts` (`ReaderRecord`, content labels,
  `readerParam`).
- **Content-addressed storage** - `src/corpora/text-store.ts` (SHA-256 keys) and
  `services/committee-replay/worker.ts` (`noticesGateway`, sha256-verified immutable writes).
- **ParlVu link validation** - `scripts/lib/committee_publications.py`:
  `_official_player_url` already accepts only `https://*.parl.gc.ca` ParlVu hosts with
  `/harmony/`, `/powerbrowser` or `/player` paths and `fk|globalstreamid|eventid|meetingid`
  query keys. `publication_metadata` returns them as `playerUrls`. Real examples are in
  `docs/evidence/2026-11-29/house-board-publications-replay.json`; the Senate host
  (`senparlvu.parl.gc.ca`) is exercised in `test/test_committee_publications.py`.
- **Source change journal** - `src/routes/source-feed.ts` and
  `preview/source-feed/migrations/0001_source_feed.sql`.
- **Hansard identity/citation** - `src/corpora/hansard.ts` and
  `src/routes/hansard-contract.ts`.
- **Committee passage store** - `preview/committees/migrations/0001_committee_preview.sql`
  (`cc_records`, `cc_links`, `cc_passages`, `cc_fts`).

## 3. Must be new

These have no existing asset to extend:

1. **Live session state and media playback.** No player, no stream URL handling, no
   live/adjourned state, no WebSocket or SSE endpoint in `src/` or `services/`. The
   archived agendas (`services/chamber-agenda/run.py`) and notices
   (`services/committee-replay/notices.py`) are documents, not a live signal.
2. **Live caption/ASR ingest.** Workers AI is bound (`src/types.ts` `AiBinding`,
   `services/home/cloudflare.config.ts` `AI: bindings.ai({})`) but used only for
   embeddings (`src/index.ts`) and related-search embeddings
   (`src/routes/workspace-related.ts`). No speech-to-text model is called anywhere.
3. **Time-indexed transcript segments.** Neither `hansard_speeches`
   (`migrations/0001_init.sql`) nor `cc_passages`
   (`preview/committees/migrations/0001_committee_preview.sql`) has a time/offset
   column; Hansard has only `sitting_date`, committee passages only an ordinal
   `position`.
4. **Moment marks.** No bookmark/timestamp table exists in any migration.
5. **Clip records and media storage.** No clip table, no media upload route, no media
   R2 binding. `services/home/wrangler.jsonc` binds only staging publication/report
   buckets, and `wrangler.jsonc` binds `CORPORA` for corpus text.
6. **New migrations.** There is no ParlVu migration. The latest files are
   `migrations/0013_procurement_events.sql` and
   `services/home/auth-migrations/0013_policy_file_review_state.sql`; the next ones
   would be `0014_*` in each directory (and possibly a committee-store migration in
   `preview/committees/migrations/`).
7. **A dedicated media bucket/binding.** Reusing `CORPORA` for user recordings would
   mix corpus snapshots with workspace media; a separate R2 bucket is the clean new
   asset.

## 4. CHS package candidates

Rule: extract only with **2+ consumers**. Under that rule:

- **Not a candidate yet: live transcript / clip / media packages.** This wave is the
  only consumer. Keep the code in CivicSignal until a second CHS product needs it.
- **Already shared, keep using:** `@chester-hill-solutions/corpus` (item/policy
  emission), `@chester-hill-solutions/search-params` (route params),
  `@chester-hill-solutions/validation` (forms),
  `@chester-hill-solutions/api-billing` (metering, if live listening is billable),
  `@chester-hill-solutions/auth` / `auth-d1` (workspace identity).
- **Possible future extraction (needs a second consumer first):** a transcript-passage
  schema shared by Hansard, committee and live segments would have three consumers
  inside this repo; that justifies extracting it into `@chester-hill-solutions/corpus`
  only when the live schema stabilizes. The signed evidence-proof helper
  (`src/web/policy-evidence.server.ts`) has two in-repo consumers (policy files and
  source records) but no CHS product consumer yet.

## 5. D1 tables and migrations likely involved

Existing (read, do not duplicate):

- **API / corpus D1** (`migrations/`): `0001_init.sql` (`hansard_speeches`,
  `statute_sections`, `bills`), `0003_pipeline.sql` (`corpus_state`, `corpus_runs`,
  `corpus_changes`), `0005_workspace_auth.sql` (`workspace`, `workspace_api_key`,
  `civic_workspace_billing`), `0007_provision_text_refs.sql`, `0009_corpus_publication_guard.sql`,
  `0012_procurement_workspace.sql` (the per-user review-state pattern that
  `policy_file_review_state` mirrors), `0013_procurement_events.sql`.
- **Home auth D1** (`services/home/auth-migrations/`): `0001_browser_auth.sql`
  (user/session/account/verification), `0002_workspace_membership.sql`
  (`workspace`, `workspace_role`, `workspace_member`, `workspace_feature`,
  `workspace_feature_permission`), `0003_workspace_policy_files.sql`
  (`policy_file`, `policy_file_note`), `0004_policy_file_evidence.sql`,
  `0005_policy_file_watch.sql`, `0006_policy_file_gazette.sql`,
  `0007_policy_file_saved_briefs.sql`, `0008_policy_file_setup.sql`,
  `0009_policy_file_flags.sql`, `0010_policy_file_feed_dismissal.sql`,
  `0011_policy_file_structural_link.sql`, `0012_policy_file_share.sql`,
  `0013_policy_file_review_state.sql`.
- **Committee D1** (`preview/committees/migrations/0001_committee_preview.sql`):
  `cc_records`, `cc_links`, `cc_passages`, `cc_fts`, `cc_snapshot`, `cc_revision`,
  `cc_changes`, `cc_link_changes`, `cc_extracted`; plus
  `services/house/migrations/0001_call_observations.sql` (`cc_house_runs`,
  `cc_house_guard`).
- **Hansard preview** (`preview/hansard/migrations/`): `0001_hansard_preview.sql`,
  `0002_hansard_search.sql`.
- **Source feed** (`preview/source-feed/migrations/0001_source_feed.sql`):
  `source_feed_identity`, `source_feed_editions`, `source_feed_events`.

Not found (would have to be created in this wave):

- A live-session table, a transcript-segment table with time offsets, a moment-mark
  table, a clip table and any media-reference table. Searched: `migrations/`,
  `services/home/auth-migrations/`, `preview/*/migrations/`, all `CREATE TABLE` statements
  in `src/`, `services/` and `scripts/`.

## 6. Feature flag pattern used in this repo

Two layers, both simple env/registry mechanisms, no flag service:

1. **API capability flags** - string env vars ending in `_PREVIEW` (or similar), declared
   on `Env` in `src/types.ts`, set in `wrangler.jsonc` `vars` and
   `services/api-worker/cloudflare.config.ts` as `bindings.text("on")`, and checked in
   the route as `env.<FLAG> === 'on'`. Example: `HANSARD_PREVIEW` in
   `src/routes/hansard.ts` (throws `AccessError('UNSUPPORTED_COVERAGE', ..., 501)` when
   off); `COMMITTEE_CORPUS_PREVIEW` in `src/routes/committee-corpus.ts`;
   `GAZETTE_PREVIEW` in `src/routes/gazette.ts`.
2. **Workspace commercial gates** - `services/home/app/gates.ts` defines
   `featureKeys` and `featureRegistry`; `services/home/app/gates.server.ts` reads
   `WORKSPACE_GATE_PLAN`, `WORKSPACE_GATE_KILL`, `WORKSPACE_GATE_ALLOW` and
   `WORKSPACE_GATE_OVERRIDES`; `services/home/app/middleware.server.ts` exposes
   `featureState`, `featureDenial`, `requireFeature` and `featureMiddleware`.
   Example: `export const middleware = [featureMiddleware('workspace.policy_files')]`
   in `services/home/app/routes/workspace-files.tsx`, and
   `featureMiddleware('workspace.policy_files'), featureMiddleware('workspace.policy_view')`
   in `services/home/app/routes/policy-file.tsx`.
3. **Role permissions** - the `workspace_feature` / `workspace_feature_permission`
   rows in `services/home/auth-migrations/0002_workspace_membership.sql`
   (`workspace.read`, `workspace.policy.write`, `workspace.members.manage`), enforced in
   `src/web/policy-files.server.ts` via `allowedPolicyFileMember`.

For the ParlVu wave, the smallest consistent move is a new `FeatureKey` in
`services/home/app/gates.ts` plus a `PARLVU_PREVIEW`-style var on `Env`
(`src/types.ts`, `wrangler.jsonc`, `services/api-worker/cloudflare.config.ts`).

## 7. Not found (and where it was searched)

- **Live stream / player / realtime transport.** Searched `src/`, `services/` for
  `WebSocket`, `EventSource`, `text/event-stream`, `m3u8`, `HLS`, `live stream`,
  `livestream`. Only the MCP `Accept: text/event-stream` example in
  `services/home/app/api-docs-content.ts`, binary/image false positives, and one Chrome
  DevTools Protocol `WebSocket` in `scripts/capture-health-surveillance-exports.mjs`
  (a capture script, not a product transport) were found.
- **ParlVu as a data source.** Searched `src/`, `services/`, `scripts/`, `test/`,
  `docs/`. Found only link validation/extraction (`scripts/lib/committee_publications.py`,
  `scripts/house-board-publications.py`, `test/test_committee_publications.py`) and
  evidence JSON; no ParlVu API client, stream resolver or persisted ParlVu table.
- **Transcript timestamps.** Searched all migrations and the schemas in
  `src/corpora/committee-corpus.ts`, `src/routes/hansard-contract.ts`,
  `preview/hansard/migrations/`, `preview/committees/migrations/`. No time/offset column.
- **Clip / moment / bookmark / upload.** Searched `src/`, `services/`, `migrations/`
  for `clip`, `bookmark`, `moment`, `marker`, `timestamp`, `upload`, `multipart`,
  `type="file"`. Only unrelated hits (button CSS `clip-padding`, KV/occurrence timestamps,
  FormData parsing of ordinary forms).
- **Agenda D1 table.** Searched `migrations/` and `preview/*/migrations/`. Agendas live
  only in the R2 archive produced by `services/chamber-agenda`; there is no agenda table.

## 8. Constraints worth carrying into the design

- Crown copyright: Hansard is `cite-only`, and the committee API delivers text only when
  `metadata.delivery = "excerpt"`, capped at 400 characters
  (`docs/COMMITTEES-API.md`, `docs/HANSARD-API.md`, `src/corpora/policies.ts`). Clips and
  live transcripts inherit the same redistribution question; the existing policy
  objects are the place to encode it.
- The workspace DB is separate from the corpus DB: `APP_AUTH_DB`
  (`civicsignal-app-auth`) vs `CIVIC_DB` / `COMMITTEE_DB` / `HANSARD_DB`
  (`services/home/wrangler.jsonc`, `services/api-worker/cloudflare.config.ts`). A clip
  saved to a policy file crosses that boundary the same way evidence does today.
- The Home worker is the only workspace UI (`services/home`); the API worker serves the
  corpus/feed endpoints (`src/index.ts`). Keep the split: capture/serving in the API,
  file-scoped state in Home.
