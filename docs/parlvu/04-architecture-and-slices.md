# ParlVu wave 1 - architecture and slices

| | |
|---|---|
| Status | Design for review. Docs only: no code, migrations or tests in this wave. |
| Worktree | `/Users/ladmin/WebProjects/civicsignal-wt/parlvu-wave1` (branch `feat/parlvu-discovery`, based on `origin/main`) |
| Date | 2026-12-07 |
| Inputs | `docs/parlvu/01-source-mechanics.md` [01], `docs/parlvu/02-rights-terms.md` [02], `docs/parlvu/03-reuse-survey.md` [03], the EM locked decisions and the accepted PM/UX findings |
| User scope decision | "B + transcription", workspace only |
| Deploy | No production deploy in this wave. Every surface ships dark behind flags. **Amendment 2026-12-09:** the metadata-only live layer is now enabled on the single public surface; current flag, rollback, fetch policy and rights position are in [05-live-operations.md](05-live-operations.md), which supersedes the flag statements below. |

## 1. Context and locked decisions

Policy staff need to follow a live House of Commons sitting or committee meeting, read a running transcript, mark a moment, and turn it into a cited clip inside a policy file. This document consolidates the three discovery documents with the accepted product findings and the Engineering Manager's locked decisions into one buildable design.

All three inputs exist and are consistent with each other. One item in [03] is superseded (see 1.3). Inherited source facts are cited as [01] §(a)-(g), rights facts as [02] §(a)-(d), reuse facts as [03] §1-8.

### 1.1 Locked decisions

These are stated, not debated.

| ID | Decision | Source |
|---|---|---|
| L1 | Playback is the official ParlVu player link for the channel/session. No media proxying. If a session is live, the surface shows the link and the live identity; playback controls belong to ParlVu. | EM |
| L2 | Transcription is server-side ingest of the audio-only HLS stream. The Floor track is primary for alignment with Hansard; EN and FR tracks are selectable so the transcript language is independent of the UI language. Ingest is transient: no media is persisted. ASR runs on Workers AI (`@cf/openai/whisper` is the platform option; no ASR is used in the repo today [03] §1). Segments are time-indexed with model/version and a confidence flag, labelled unofficial, with a documented TTL. Clip excerpts and metadata survive transcript purge. | EM |
| L3 | The ASR pump runs only while the live surface is open, stops on close, is visibly indicated, and is cost-bounded. A Durable Object owns the live session/ASR pump (alarms + segment fetch), with a hard concurrency cap and a per-day audio-minute cap. Off by default behind a feature flag. | EM |
| L4 | A new `FeatureKey` in `services/home/app/gates.ts` plus a `PARLVU_PREVIEW`-style env var on `Env`. Starts at 0. No production deploy in this wave. | EM |
| L5 | Workspace-only: routes under `/workspaces/:workspaceId/...`. No public route and no share token. | EM |
| L6 | Tests: mocked ASR with a deterministic clock, duplicate detection, citation idempotency, and a 3-hour sitting with bounded memory. | EM |
| L7 | No media storage. Clips are records against official playback. CivicSignal never stores, proxies or re-hosts audio or video. No R2 media bucket, no upload route, no transcoding. | EM correction to [03] |
| L8 | Never treat ASR text as the official record. The official record is Hansard or the committee transcript; the ParlVu player is the official playback. | PM/UX + [02] §(b) |
| L9 | No ninth permanent rail item. A "Live now" entry appears on Overview only while a channel is live. | PM/UX |

### 1.2 Product shape in one paragraph

A writer opens Overview while the House is sitting, follows "Live now" to the workspace live surface, and lands on a page that shows the official ParlVu player link, the channel/session identity, and a running transcript with a persistent unofficial-record caveat. Pressing M starts a mark; pressing it again ends it; +/-1 s and +/-5 s nudge either edge. The writer adds a note, picks a policy file, and saves. The save creates a clip record with a transcript excerpt, detects an overlapping clip in the same file instead of creating a duplicate, and can cite the clip into the policy file's evidence and brief. A viewer sees playback and transcript but no save controls. Everything is behind a workspace gate and a `PARLVU_PREVIEW` env flag, both off.

### 1.3 Correction to [03]

[03] §1 (media/file storage row) and §3 items 5 and 7 describe a new R2 media bucket, an upload route and media storage for clips. That is out of scope. This document supersedes those statements: v1 stores no audio or video. Clip rows hold timestamps, text excerpts, metadata and links to official playback. The only transient media is the HLS segment held in memory by the ASR pump long enough to transcribe it, then discarded (section 3.7).

### 1.4 Conventions used below

- All times are integer milliseconds on the official stream clock (`*_ms`), except wall-clock columns which are Unix epoch milliseconds (`*_at`).
- Every user-facing string is listed in English and French. Translation is never applied to transcripts (L8): the product offers the other official track instead.
- Facts about ParlVu mechanics come from [01] only. Where [01] marks something unconfirmed, this design treats it as a risk (section 12), not an assumption.

## 2. Source and rights gate summary

### 2.1 Source facts this design relies on

| Fact | Evidence |
|---|---|
| ParlVu is the House of Commons Harmony player; live and archive playback are HLS. | [01] §(a), §(b) |
| A direct audio-only stream exists (`AL` tracks: English, French, Floor). | [01] §(a), §(d) |
| Stream languages are `en`, `fr` and `fl` (Floor = original speech); the URL path selects the interface language, which is a separate field from the stream language. | [01] §(d) |
| Event identity is the content entity id + date + title; the id also appears in the stream query and the list API. | [01] §(f) |
| Archive discovery is the `GetListViewData` API; archive VOD is HLS from `parlvuvod01.azureedge.net`. | [01] §(b) |
| No public embed surface was found. | [01] §(c) |
| `robots.txt` is `User-agent: * / Disallow: /`. | [01] Evidence E11 |
| The live page exposes `availableStreams`, `mediaStartTime` and `maxRewindDuration = 43200` (12 h DVR). | [01] §(a), §(g) |

### 2.2 Rights posture

[02] is a summary of published terms, not legal advice. This document draws no legal conclusion.

| Topic | What [02] records | Gate? |
|---|---|---|
| Linking | ParlVu provides hyperlink sharing; no fetched term requires permission for a plain hyperlink. Embedding is not addressed. | No gate found for plain links |
| Embedding | Not addressed in the terms; no public embed surface in [01]. | Gate |
| Recording | Reproduction is permitted if accurate and not presented as official, excluding commercial use; whether a live-stream recording is "reproduction" is not stated. | Gate |
| Transcription | The word does not appear in the fetched terms. Whether a machine transcript is a "reproduction" under the permission is not stated. | Gate |
| Redistribution | Distribution appears only in the exclusion; there is no affirmative distribution permission. | Gate |
| Commercial purpose | The permission excludes reproduction, distribution or use for commercial gain. Whether a workspace or downstream product is commercial is a rights-review question. | Gate |
| Third-party committee briefs | Authorization from authors may be required for briefs included in a reproduction. | Gate |
| Official-record presentation | Reproduction must be accurate and "not presented as official"; privilege is reserved. | Design constraint (L8) |

### 2.3 Gates for CoS/product

These must be decided before any production ingest or public exposure. The wave ships dark and internal while they are open.

1. **robots Disallow policy.** [01] E11 shows `Disallow: /` for all user agents. Question: does the policy apply to a negotiated product integration or a workspace tool? Needs a rights/access decision. Proposed probe: a written request to the Office of the Speaker / House of Commons describing the workspace-only, non-redistributed use. Fallback until decided: no automated ingest in production; the link-only surface still works.
2. **Embed.** No public embed surface exists [01] §(c), and [02] §(a) does not address iframe embedding. Question: is an embed surface obtainable and permitted? Fallback: prominent official link (L1).
3. **Transcription.** [02] §(c) found no terms permitting or prohibiting it. Question: is machine transcription of the stream acceptable for internal workspace use, and under what conditions (retention, access, no redistribution)? Fallback: playback + manual marking without ASR (the "Transcript unavailable" state is designed).
4. **Redistribution.** [02] §(d): there is no affirmative distribution permission and a commercial exclusion. Question: is workspace display to subscribed customers "distribution"? This gates any non-internal use and any public clip page (already NEVER in product scope). Fallback: workspace-only, no share token (L5).

Additional gates recorded for completeness: commercial-purpose classification, third-party briefs inside reproductions, transcript retention limits, and privilege/contempt risk. None are resolved here.

## 3. Architecture

### 3.1 Components

| Component | Responsibility | Why here |
|---|---|---|
| Home worker (`services/home`) | Workspace UI and file-scoped state: live surface, marking UI, clip list, clip save, policy-file citation, brief readiness, role checks. | [03] §8: Home is the only workspace UI; file-scoped state lives in the Home auth DB. |
| API worker (`src/`) | ParlVu capture and serving: page/stream discovery, live-session status, transcript storage, realtime endpoint, ASR pump. | [03] §8: capture/serving stays in the API worker. |
| `ParlvuLiveSession` Durable Object (API worker) | One per sitting session. Owns the ASR pump: alarm schedule, HLS segment fetch, ASR call, segment write, broadcast, subscriber counting, start/stop. | Only a DO gives a single owner, alarms and WebSocket hibernation per session (L3). |
| `ParlvuAsrBudget` Durable Object (API worker, singleton) | Enforces the global concurrency cap and the per-day audio-minute cap; records usage. | Caps must be atomic across sessions; a singleton DO is the smallest correct place. |
| Workers AI (`@cf/openai/whisper`) | Speech-to-text for one segment at a time. | Platform ASR option named in L2. |
| API D1 (`CIVIC_DB`) | `parlvu_live_session`, `parlvu_transcript_segment`. | Capture state lives with the API worker. |
| Home auth D1 (`APP_AUTH_DB`) | `policy_file_clip`, `policy_file_clip_excerpt`, extended `policy_file_evidence`, saved briefs. | File-scoped state lives with the Home worker. |
| ParlVu origin | Official playback page and HLS playlists; the only media source. | L1/L7: no proxying. |

No R2 media binding, no upload route and no transcoding service exist in this design.

### 3.2 Text diagram

```
Browser (Home UI, same-origin)
  |
  |-- SSR / form actions -----------> Home worker ------> APP_AUTH_DB
  |                                      |                (clips, excerpts,
  |                                      |                 evidence, briefs)
  |                                      +-- workspace API request --> API worker --> CIVIC_DB
  |                                                                     |            (live_session,
  |                                                                     |             transcript_segment)
  |-- WebSocket (signed stream token) ---------------------------------->|
  |                                                                     v
  |                                                          ParlvuLiveSession DO
  |                                                            |  alarm: fetch HLS segment
  |                                                            |  --> Workers AI ASR
  |                                                            |  --> write segment (D1)
  |                                                            |  --> broadcast to sockets
  |                                                            v
  |                                                          ParlvuAsrBudget DO
  |                                                            (concurrency + daily minutes)
  |
  +-- official playback: link out to parlavu.parl.gc.ca (no proxy, no embed in v1)
```

### 3.3 Data flow

1. **Discovery.** The API worker fetches the ParlVu player page for the current channel, parses the metadata described in [01] §(f)-(g), and upserts `parlvu_live_session` keyed by `content_entity_id:event_date`. It never downloads media in this step.
2. **Overview entry.** The Home loader asks the API worker for live status (server-side workspace request). If and only if a session is confirmed live and fresh (last seen <= 60 s), Overview renders the "Live now" entry. No rail item is added.
3. **Open surface.** The Home loader authorizes the workspace member, reads live status and the next sitting date (reusing `src/web/house-sitting-calendar.json`), and mints a short-lived signed stream token bound to workspace, user, session and track.
4. **Stream.** The browser opens a WebSocket to the API worker. The API worker verifies the token and Origin, then forwards to the `ParlvuLiveSession` DO for that session. The DO counts the subscriber.
5. **ASR pump.** On the first subscriber for the active track, the DO arms its alarm, fetches the audio-only HLS chunklist and segments, sends each segment to Whisper, writes `parlvu_transcript_segment` rows with the model/version and confidence flag, and broadcasts each segment with a clock message. On the last disconnect it stops the pump and disarms. The `ParlvuAsrBudget` DO must grant a slot and audio-minute budget before the first ASR call.
6. **Mark and save.** Marks live in the browser (sessionStorage). Saving is a Home form action: it validates role and file access, applies duplicate detection, inserts `policy_file_clip` + `policy_file_clip_excerpt` with an operation id, and optionally inserts an evidence row.
7. **Cite and brief.** The file page lists clips. A clip can be cited into `policy_file_evidence` (corpus `parlvu-hoc`) and therefore into a saved brief. Citing the same clip twice is a no-op.

### 3.4 Responsibility split

| Concern | API worker | Home worker |
|---|---|---|
| ParlVu page/stream discovery | Yes | No |
| Live status and identity | Yes (source of truth) | Reads it through the workspace API |
| Transcript segments, ASR, caps, TTL | Yes | Reads via WebSocket |
| Stream clock anchor | Yes (anchor + ASR offset) | Displays and applies user nudges |
| Marks (unsaved) | No | Browser sessionStorage |
| Clip records and excerpts | No | Yes (`APP_AUTH_DB`) |
| Duplicate detection | No | Yes (same DB as clips) |
| Policy-file citation, brief readiness, briefs | No | Yes |
| Role and workspace gates | Token audience only | Yes (session, membership, feature gates) |

### 3.5 Realtime transport and authentication

- **Transport: WebSocket** to the API worker, handled by the DO so idle sockets can hibernate. Server-to-client messages are JSON: `state`, `segment`, `clock`, `asr`, `history`.
- **Auth:** the Home loader mints an HMAC token with `APP_AUTH_SECRET` (already the evidence-proof secret) containing workspace, user, session, track and a 5-minute expiry. The API worker verifies it with the same secret, checks the `Origin` against `ALLOWED_ORIGINS`, and rejects a session/track mismatch. Both workers must be configured with the same secret; this is a deployment requirement, recorded in the runbook.
- **Alternative considered:** proxying the WebSocket through Home (service binding). It avoids sharing the secret but doubles Worker duration for the whole sitting. Recorded as the fallback if sharing the secret is rejected in review.
- **Track switching:** one active track per connection. Switching sends `track` and the DO stops the old pump if no other subscriber uses it, then starts the new one subject to the budget.

### 3.6 Stream clock

The official stream clock is the authority for in/out (PM/UX). The design keeps a per-session anchor `{anchor_stream_ms, anchor_wall_ms, source}`:

- `source = 'page'`: initial estimate from `mediaStartTime` [01] §(g) plus elapsed wall time.
- `source = 'asr'`: corrected from the first transcribed segment's stream position. The ASR offset (`asr_offset_ms`) is recorded on the session and on every clip; the UI never hides it.
- `source = 'wall'`: fallback when ASR is unavailable; the clock is labelled approximate and in/out remain editable by +/-1 s and +/-5 s.

The client displays `stream_now = anchor_stream_ms + (Date.now() - anchor_wall_ms)` clamped to the DVR window (`maxRewindDuration` = 12 h [01] §(a)). A stream drop freezes the last known stream clock and keeps the wall clock so a mark can still be saved (section 6). Lag is `now - last_segment_end` and is displayed as "~n seconds".

### 3.7 No media storage

The DO holds at most the HLS segment currently being transcribed plus a small queue (bounded, section 8.2). It writes no audio to D1, R2, KV or disk. The transcript text is the only derived artifact stored, with a TTL (section 4.4). Nothing in this design re-hosts or proxies playback: the user leaves for ParlVu to watch or listen (L1/L7).

## 4. Data model

Conventions: ids are opaque text; timestamps are epoch milliseconds unless a column says ISO; every table is created by a numbered migration in the existing directories. The next migration numbers are `0014` in both stores ([03] §5).

### 4.1 API D1 (`CIVIC_DB`), migration `0014_parlvu_live.sql`

**`parlvu_live_session`** - one row per event identity.

| Column | Type / constraint | Notes |
|---|---|---|
| `id` | TEXT PRIMARY KEY | `{content_entity_id}:{event_date}`, e.g. `46229:2026-12-07` |
| `content_entity_id` | TEXT NOT NULL | [01] §(f) |
| `event_date` | TEXT NOT NULL | `YYYY-MM-DD` |
| `title` | TEXT NOT NULL | e.g. `HoC Sitting No. 180` |
| `category_id` | TEXT | ParlVu taxonomy id [01] §(e) |
| `venue` | TEXT | [01] §(g) |
| `channel_kind` | TEXT CHECK IN (`chamber`,`committee`,`joint`,`other`) | Presentation only |
| `player_url` | TEXT NOT NULL | Canonical ParlVu player URL; validated by the [03] §2 allowlist rules |
| `status` | TEXT CHECK IN (`live`,`adjourned`,`unknown`) | From the page's live streams/meeting status [01] §(a) |
| `media_start_at` | TEXT | ISO, from `mediaStartTime` |
| `media_end_at` | TEXT | ISO, archive only |
| `streams_json` | TEXT | Validated track list (language, kind, audio-only flag). Playlist URLs are kept for capture; never media. |
| `clock_anchor_ms` | INTEGER | Stream clock anchor |
| `clock_anchor_wall_ms` | INTEGER | Wall clock at anchor |
| `clock_source` | TEXT CHECK IN (`page`,`asr`,`wall`) | Section 3.6 |
| `asr_offset_ms` | INTEGER NOT NULL DEFAULT 0 | Recorded offset |
| `discovered_at` | INTEGER NOT NULL | |
| `last_seen_at` | INTEGER NOT NULL | Freshness for the Live now entry |
| `updated_at` | INTEGER NOT NULL | |

Keys and indexes: `UNIQUE(content_entity_id, event_date)`; index `(status, last_seen_at)`; index `(event_date)`.
Retention: 30 days after `event_date`, then pruned. It contains no transcript text.

**`parlvu_transcript_segment`** - one row per ASR output.

| Column | Type / constraint | Notes |
|---|---|---|
| `id` | TEXT PRIMARY KEY | UUID |
| `session_id` | TEXT NOT NULL | References `parlvu_live_session(id)` |
| `track` | TEXT CHECK IN (`fl`,`en`,`fr`) | Source stream [01] §(d) |
| `language` | TEXT CHECK IN (`en`,`fr`,`und`) | Language of the text; Floor can be either |
| `seq` | INTEGER NOT NULL | Monotonic per session+track |
| `start_ms`, `end_ms` | INTEGER NOT NULL, `CHECK (end_ms > start_ms)` | Stream clock |
| `text` | TEXT NOT NULL, `CHECK (length(text) <= 4000)` | Unofficial ASR output |
| `confidence_flag` | TEXT CHECK IN (`high`,`medium`,`low`,`unknown`) NOT NULL DEFAULT `unknown` | PM/UX confidence flag |
| `asr_model` | TEXT NOT NULL | e.g. `@cf/openai/whisper` |
| `asr_version` | TEXT | Model version string at call time |
| `asr_offset_ms` | INTEGER NOT NULL DEFAULT 0 | Offset applied |
| `created_at` | INTEGER NOT NULL | |
| `expires_at` | INTEGER NOT NULL | TTL, section 4.4 |

Keys and indexes: `UNIQUE(session_id, track, seq)`; index `(session_id, track, start_ms)`; index `(expires_at)` for the purge job.

### 4.2 Home auth D1 (`APP_AUTH_DB`), migration `0014_policy_file_clips.sql`

PM/UX calls these `clip_record` and `clip_excerpt`; the physical names follow the existing `policy_file_*` convention ([03] §5).

**`policy_file_clip`** (clip record).

| Column | Type / constraint | PM/UX field |
|---|---|---|
| `id` | TEXT PRIMARY KEY | clip id |
| `workspace_id`, `file_id` | TEXT NOT NULL, FK to `policy_file(workspace_id, id)` ON DELETE CASCADE | workspace, file |
| `session_key` | TEXT NOT NULL | session/channel identity |
| `channel` | TEXT NOT NULL | channel label (e.g. `HoC Sitting No. 180`) |
| `official_url` | TEXT NOT NULL, `CHECK (length BETWEEN 1 AND 1500)` | official URL |
| `in_ms`, `out_ms` | INTEGER NOT NULL, `CHECK (out_ms > in_ms)` | in/out on the stream clock |
| `clock_source` | TEXT CHECK IN (`stream`,`asr`,`wall`) NOT NULL | clock provenance |
| `asr_offset_ms` | INTEGER NOT NULL DEFAULT 0 | recorded ASR offset |
| `note` | TEXT, `CHECK (length <= 4000)` | note |
| `author_id` | TEXT REFERENCES `user(id)` ON DELETE SET NULL | author |
| `created_at` | INTEGER NOT NULL | created time |
| `operation_id` | TEXT NOT NULL | idempotency |
| `asr_model`, `asr_version` | TEXT | ASR model/version |
| `confidence_flag` | TEXT CHECK IN (`high`,`medium`,`low`,`unknown`) | confidence flag |
| `transcript_available` | INTEGER NOT NULL CHECK IN (0,1) | "Transcript unavailable at save time" |
| `official_record_url` | TEXT | official record link when available |

Keys and indexes: `UNIQUE(workspace_id, file_id, operation_id)`; index `(workspace_id, file_id, created_at DESC)` for the clip list; index `(workspace_id, file_id, session_key, in_ms, out_ms)` for overlap detection.

**`policy_file_clip_excerpt`**.

| Column | Type / constraint | Notes |
|---|---|---|
| `id` | TEXT PRIMARY KEY | |
| `clip_id` | TEXT NOT NULL REFERENCES `policy_file_clip(id)` ON DELETE CASCADE | |
| `language` | TEXT CHECK IN (`en`,`fr`,`und`) | PM/UX "excerpt(s) with language" |
| `track` | TEXT CHECK IN (`fl`,`en`,`fr`) | |
| `start_ms`, `end_ms` | INTEGER NOT NULL, `CHECK (end_ms > start_ms)` | Stream clock |
| `text` | TEXT NOT NULL, `CHECK (length(text) <= 4000)` | Copied at save time |
| `asr_model`, `asr_version` | TEXT | |
| `confidence_flag` | TEXT CHECK IN (`high`,`medium`,`low`,`unknown`) | |
| `created_at` | INTEGER NOT NULL | |

Index `(clip_id)`. No TTL: this row is what survives transcript purge.

### 4.3 Citation link: extending `policy_file_evidence`

**Current restriction.** `services/home/auth-migrations/0004_policy_file_evidence.sql` has `CHECK (corpus_id = 'statutes-canada')`, and `src/web/policy-evidence.server.ts` only accepts `https://laws-lois.justice.gc.ca` with the proof domain `civicsignal-policy-file-evidence-v1`.

**Proposed change (0014).** SQLite cannot alter a CHECK constraint, so 0014 rebuilds the table (new table, copy, drop, rename, recreate indexes) with `CHECK (corpus_id IN ('statutes-canada','parlvu-hoc'))`. All other columns and the primary key `(workspace_id, file_id, corpus_id, source_id, language)` stay unchanged.

**Clip citation row shape.**

| Column | Value for a ParlVu clip |
|---|---|
| `corpus_id` | `parlvu-hoc` |
| `source_id` | `parlvu:clip:{clip id}` (prefix guarantees no collision with statute ids, so `policyBriefSourceKey` in `src/web/policy-brief.ts` keeps its current format `[gazette, sourceId, language]` and saved-brief replay stays stable) |
| `language` | Excerpt language |
| `act` | Session title |
| `section` | `HH:MM:SS-HH:MM:SS` |
| `citation` | Stable citation, <= 240 chars: EN `ParlVu - {title} - {date} - {start}-{end} - unofficial transcript`; FR `ParlVu - {title} - {date} - {start}-{end} - transcription non officielle` |
| `source_url` | Official ParlVu player URL |
| `attribution` | EN `House of Commons - unofficial transcript`; FR `Chambre des communes - transcription non officielle` |
| `excerpt` | Clip excerpt text, truncated to 1800 chars |
| `observed_at` | Clip `created_at` as ISO |
| `saved_by`, `saved_at` | Actor and time |

**Signed proof.** The statute path keeps its signed proof. A clip citation does not take a browser-supplied proof: the clip row already exists server-side in the same database, and the insert selects the clip with the actor's workspace/file and write permission in one statement (the `policy_file_note` pattern in `src/web/policy-files.server.ts`). The ParlVu URL is validated when the clip is created, not when it is cited. If a future ParlVu lookup surface ever issues browser-side evidence, the proof domain must move to v2 with a ParlVu origin rule; that is not needed for this wave.

**Concrete code changes.**

1. `services/home/app/routes/policy-file.tsx` loader: `briefReady = record.evidence.length > 0 || gazette.savedKeys.length > 0` becomes `... || clipCount > 0`, where `clipCount` comes from the new clip list added to the existing `Promise.all`. The header condition (`workspace.canWritePolicy && briefReady`) does not change.
2. Same file, copy: `briefUnavailable` EN becomes `Add a source or a clip before preparing a brief.`; FR becomes `Ajoutez une source ou un extrait avant de préparer une note de breffage.`
3. `src/web/policy-files.server.ts`: add `saveClipCitation(actor, clipId, language)` that inserts into `policy_file_evidence` with the values above, `ON CONFLICT ... DO NOTHING RETURNING`, and returns `saved` or `already-saved` exactly like `saveEvidence` (lines ~168-190). Share one insert helper so the statute and clip paths cannot drift.
4. `src/web/policy-saved-briefs.server.ts` (~line 172): the hard-coded `evidence.corpus_id = 'statutes-canada'` in the saved-brief existence check becomes `evidence.corpus_id IN ('statutes-canada','parlvu-hoc')`.
5. `services/home/app/policy-file-evidence.tsx`: render a ParlVu source label and the unofficial caveat for `parlvu-hoc` rows.

**Idempotency.** The evidence primary key makes citing twice one row. The UI disables the cite action after `already-saved`. Brief selection keys are unique (`parseKeys` + `unique` in `policy-saved-briefs.server.ts`), and a saved brief is an immutable snapshot, so one evidence row yields one reference. The clip itself is protected by `UNIQUE(workspace_id, file_id, operation_id)` and by overlap detection.

### 4.4 TTL and retention

| Data | Retention | Mechanism |
|---|---|---|
| `parlvu_transcript_segment` | 72 hours after session end (`PARLVU_TRANSCRIPT_TTL_HOURS`, default 72, documented in the runbook) | `expires_at` set on insert; scheduled purge deletes expired rows in batches of 500 |
| `parlvu_live_session` | 30 days after `event_date` | Same purge job |
| `policy_file_clip` / `policy_file_clip_excerpt` | Until the policy file is deleted (FK cascade) | No TTL |
| `policy_file_evidence` (clip rows) | Until the policy file is deleted | No TTL |
| Saved briefs | Immutable snapshots | Existing `policy_file_saved_brief` rules |
| Media | Zero retention | Nothing is stored (L7) |

Purge survival: clip excerpts copy the text at save time, and citations copy the excerpt and metadata. No clip or citation holds a foreign key to a transcript segment, so purging transcripts can never delete or break a clip. The session ends when the DO stops the pump or when `media_end_at` is observed; if neither happens, the expiry is last segment time + TTL.

### 4.5 `moment_mark` (not persisted in v1)

Unsaved marks live in `sessionStorage` under `civicsignal.parlvu.mark.{workspaceId}.{sessionKey}` as `{inMs, outMs, note, clockSource, asrOffsetMs, operationId}`. They survive reload and navigation within the tab as required, and are cleared on successful save. No `moment_mark` D1 table is created in v1: a mark is a client draft, and a saved mark is a clip. If cross-device draft recovery is wanted later, the shape would be `(id, workspace_id, file_id, session_key, author_id, in_ms, out_ms, note, created_at, expires_at)` with the same TTL discipline; that is deferred, not built.

## 5. States and bilingual wording

Every state named by PM/UX. Copy lives in per-route `copy` objects like the rest of the Home app.

| # | State | EN | FR | Behaviour |
|---|---|---|---|---|
| 1 | Live | `Live` | `En direct` | Shown with the session title and a live dot plus text (never colour alone) |
| 2 | Reconnecting | `Reconnecting…` | `Reconnexion…` | WebSocket retry with backoff; transcript keeps the last lines |
| 3 | Offline with next sitting | `Offline. Next sitting: {date}.` | `Hors ligne. Prochaine séance : {date}.` | Date from the existing House sitting calendar; playback link stays |
| 4 | Transcript lagging ~n seconds | `Transcript lagging ~{n} seconds` | `Transcription en retard d’environ {n} secondes` | n >= 10 only; computed from the last segment |
| 5 | Transcript unavailable (listening and marking still work) | `Transcript unavailable. You can still listen and mark moments.` | `Transcription indisponible. L’écoute et le marquage restent possibles.` | Marking and saving stay enabled |
| 6 | ASR stopped (listening and marking still work) | `Transcription stopped. You can still listen and mark moments.` | `Transcription arrêtée. L’écoute et le marquage restent possibles.` | Cap, kill switch or error; reason not exposed in detail |
| 7 | Persistent unofficial-record caveat | `Transcript may contain errors. It is not the official record.` | `La transcription peut contenir des erreurs. Elle ne constitue pas le compte rendu officiel.` | Always visible near the transcript and repeated in copied citations |
| 8 | Transcript language independent of UI language | `Transcript language` / `The interface language does not change the transcript language.` | `Langue de la transcription` / `La langue de l’interface ne change pas celle de la transcription.` | Selector: Floor, English, French; the UI language is separate |
| 9 | Mark moment (M) | `Mark moment (M)` | `Marquer le moment (M)` | Starts a mark; second press ends it |
| 10 | Incomplete mark | `Mark incomplete. Set a start and an end.` | `Marque incomplète. Indiquez un début et une fin.` | Save disabled until both edges exist |
| 11 | Saved to {file} | `Saved to {file}.` | `Enregistré dans {file}.` | Polite status; mark cleared |
| 12 | Duplicate | `This moment is already saved. Opening the existing clip.` | `Ce moment est déjà enregistré. Ouverture de l’extrait existant.` | No second row; scroll to and highlight the existing clip |
| 13 | Save failed (mark retained) | `Couldn’t save. Your mark is kept.` | `Échec de l’enregistrement. Votre marque est conservée.` | Mark stays in sessionStorage |
| 14 | Uncertain save (check the list, no blind retry) | `No confirmation received. Check the clip list before trying again.` | `Aucune confirmation reçue. Vérifiez la liste des extraits avant de réessayer.` | Same operation id on an explicit retry; never auto-retry |
| 15 | Empty clip list | `No clips yet.` | `Aucun extrait pour le moment.` | File page section |
| 16 | Permission | `You can view this file but not add clips.` | `Vous pouvez consulter ce dossier, mais pas y ajouter d’extraits.` | Viewer: playback and transcript, no save controls |

Additional control copy named by the design: `Start` / `Début`, `End` / `Fin`, `−1 s`, `+1 s`, `−5 s`, `+5 s`, `Note` / `Note`, `Policy file` / `Dossier`, `Save clip` / `Enregistrer l’extrait`, `Copy citation` / `Copier la référence`, `Save what I have` / `Enregistrer ce que j’ai`, `Reconnect` / `Reconnecter`, `Open ParlVu` / `Ouvrir ParlVu`, `Jump to live` / `Aller au direct`, `Announce new lines` / `Annoncer les nouvelles lignes` (off by default), `Transcript unavailable at save time.` / `Transcription indisponible au moment de l’enregistrement.`

## 6. Failure and recovery matrix

| Case | Detection | User sees | Recovery | Data outcome |
|---|---|---|---|---|
| Stream drop mid-moment | WebSocket close / no segments while mark open | Reconnecting (state 2) plus the frozen clock | `Save what I have`, `Reconnect`, `Open ParlVu` | Mark keeps last stream clock + wall clock; `clock_source` recorded; save allowed |
| Transcript drop | ASR error or no segments | Transcript unavailable (state 5) | Keep listening/marking; reconnect | Save allowed with `transcript_available = 0` and the message "Transcript unavailable at save time" |
| Sitting ends while marking | Live status turns adjourned | Offline with next sitting (state 3) | Mark stays editable; save with the official link | Clip saves with `official_url` and no live dependency |
| Save timeout | Home action fetch rejects/times out | Uncertain save (state 14) | User checks the clip list; explicit retry reuses the same operation id | At most one row: `UNIQUE(workspace_id, file_id, operation_id)` + `ON CONFLICT DO NOTHING` |
| Duplicate save | Overlap query finds a clip | Duplicate (state 12) | Existing clip opened and highlighted | No new row |
| ASR stopped mid-session | Budget cap, kill switch or repeated ASR errors | ASR stopped (state 6) | Marking continues; ASR may resume on a later track switch if budget allows | Existing segments remain until TTL |
| Permission revoked mid-session | Home action returns 403 | Permission (state 16) | Mark retained; user can copy the citation manually | No row |
| File deleted mid-session | Home action returns 404 | Save failed, mark retained (state 13) | Choose another file | No row |
| Reconnect succeeds | WebSocket open + state message | Live (state 1) | Transcript backfills from D1 | No duplicate segments (`UNIQUE(session_id, track, seq)`) |
| Clock unavailable | No page start time and no ASR | Approximate clock note | +/-1 s and +/-5 s nudges | `clock_source = 'wall'`, `asr_offset_ms = 0` |
| Budget cap reached | Budget DO denies | ASR stopped (state 6) | Marking continues | No ASR rows; no charge |
| Token expired | API 401 on upgrade | Reconnecting (state 2) | Home mints a new token on the next page action | No data loss; marks are client-side |

**Uncertain-save pattern (detail).** The client generates `operationId` once per mark and stores it with the mark. The save action inserts with `ON CONFLICT(workspace_id, file_id, operation_id) DO NOTHING RETURNING id`; if no row is inserted it compares the stored row's content and returns `saved` (same content), `already-submitted` (same id, different content) or `duplicate` (overlap). The UI never retries automatically after a timeout; it shows state 14 until the user checks the list or explicitly retries. This mirrors `policy_file_note` (`addNote` in `src/web/policy-files.server.ts`) and the saved-brief replay by operation id + fingerprint.

## 7. Accessibility checklist

| Requirement | Design |
|---|---|
| Transcript as a live log | `role="log"` on the transcript list; `aria-live="off"` by default |
| New-line announcements | Toggle `Announce new lines` / `Annoncer les nouvelles lignes`, off by default; when on, `aria-live="polite"` |
| Status announcements | Live/offline/clip-saved use `role="status"` (polite), never `alert` for routine updates |
| Line semantics | Each line contains `<time>` with the stream timestamp and `lang` matching the text language |
| Speaker labels | Rendered only when the source provides them; v1 has none (diarization is WAIT) |
| M shortcut | Active only outside inputs/textareas/selects/contenteditable; `aria-keyshortcuts="M"` on the mark button |
| Escape | Cancels an in-progress mark and returns focus to the mark button |
| In/out controls | Labelled buttons (`Start`, `End`) with visible values; +/-1 s and +/-5 s each labelled |
| Touch targets | All controls use the 44 px touch convention (`size="touch"` in the existing UI kit) |
| Reduced motion | No auto-scroll under `prefers-reduced-motion`; auto-scroll pauses on user scroll; `Jump to live` is always available |
| Dialogs | Save/duplicate/permission dialogs trap focus, have an accessible name, and restore focus to the invoking control |
| Zoom/reflow | Usable at 320 px width and 200% zoom without two-dimensional scrolling |
| Keyboard-only path | Overview -> Live -> mark -> adjust -> note -> file -> save -> cite, fully keyboard operable |
| Language | `lang` on the document and on transcript lines; EN/FR UI complete; transcript language selector independent |
| Colour | Live/ASR/error states carry text, not colour alone |

## 8. Operations and cost envelope

### 8.1 ASR lifecycle

`idle -> starting -> running -> stopping -> idle`, owned by the DO.

- `starting`: first subscriber for a track; the budget DO grants a slot and audio minutes; the DO fetches the chunklist and anchors the clock.
- `running`: an alarm every segment interval (target 5 s, bounded between 2 s and 15 s) fetches one segment, calls ASR, writes the row, broadcasts, and reschedules.
- `stopping`: last subscriber disconnects, the session ends, the cap is hit, the kill switch flips, or the max session length (6 h) is reached. The DO finishes the current segment, releases the budget slot, and disarms.
- The surface shows a visible ASR indicator at all times (states 5, 6 or the transcript header).

### 8.2 Caps and bounds

| Bound | Default | Env |
|---|---|---|
| Concurrent ASR sessions (global) | 2 | `PARLVU_ASR_MAX_SESSIONS` |
| Audio minutes per day (global) | 240 | `PARLVU_ASR_DAILY_MINUTES` |
| Per-workspace share of the daily cap | Equal split, floor 30 min | Derived |
| Segment queue in the DO | 8 segments | Constant |
| Transcript lines held by the client | Last 500, with history request | Constant |
| Max ASR session length | 6 h | Constant |
| Max text per segment | 4000 chars | Schema check |

These are design defaults, not measured costs; they are tuned after the first load test.

### 8.3 Metrics and logs

Counters: sessions started/stopped, ASR audio minutes consumed, segments written, ASR failures by class, cap denials, lag p50/p95, reconnect count, DO active seconds. Logs carry session id, workspace id, track, durations and error class only. Never log transcript text. Alerts: ASR failure rate > 20% over 10 minutes, lag p95 > 60 s, budget exhausted.

### 8.4 Feature flags and kill switch

- `PARLVU_PREVIEW?: string` on `Env` (`src/types.ts`), set in `wrangler.jsonc` vars and `services/api-worker/cloudflare.config.ts` as `bindings.text("off")`. Checked as `env.PARLVU_PREVIEW === 'on'`.
- `workspace.parlvu` added to `featureKeys` and `featureRegistry` in `services/home/app/gates.ts`. Registry plans start all `false` so the gate starts at 0; rollout uses the existing `WORKSPACE_GATE_ALLOW` allowlist or per-workspace overrides.
- `featureMiddleware('workspace.parlvu')` on the live route; the save action additionally requires `workspace.policy.write` through the existing file membership check.
- `PARLVU_ASR_ENABLED?: string` is the ASR kill switch checked by the DO before each alarm. `WORKSPACE_GATE_KILL=workspace.parlvu` hides the UI. Flipping either stops the pump within one alarm interval.

### 8.5 Cost envelope

ASR cost scales with audio minutes transcribed, not with listeners: one pump per session/track regardless of how many workspace members watch. With the caps above, worst-case daily ASR is 240 audio minutes. DO duration scales with active sessions x sitting length, bounded by 6 h and 2 concurrent sessions. D1 write volume is roughly one row per 5 s of speech (about 2,160 rows for a 3-hour sitting), pruned by TTL. Playback costs CivicSignal nothing because it is the official ParlVu link (L1). Unit prices are taken from the Workers AI and Durable Objects pricing at deploy time; no dollar figure is asserted here.

### 8.6 Deploy posture

No production deploy in this wave (L4). The wave merges dark: both flags off, no allowlist entries. A runbook slice (S10) documents how to enable a single workspace for a pilot after the rights gates in section 2.3 are decided. Slice 1's current flag posture, Hansard-retention numbers, supersession contract and capture decision are in [05-live-operations.md](05-live-operations.md).

## 9. Scope split

Each PM/UX item appears in exactly one bucket. Items marked † are engineering deferrals, not PM/UX items.

### 9.1 V1 (ship) - 10 items

| # | Item | Notes |
|---|---|---|
| V1-1 | Official ParlVu playback for the current channel with clear channel/session identity (link in v1; embed deferred) | L1; embed is an open decision (13) |
| V1-2 | Live ASR transcript EN/FR per channel, timestamped, labelled unofficial, with lag indication | L2; track default is an open decision |
| V1-3 | Mark -> in/out (+/-1 s, +/-5 s) -> note -> policy file -> save | |
| V1-4 | Clip list on the file page | |
| V1-5 | Copy citation | Stable format in 4.3 |
| V1-6 | Duplicate detection (same session + overlapping in/out opens the existing clip) | File-scoped |
| V1-7 | Role-aware read/write | Viewer: no save controls |
| V1-8 | Workspace-only, no public route or share token | L5 |
| V1-9 | "Live now" entry on Overview only while a channel is live; no ninth rail item | L9 |
| V1-10 | ASR runs only while the surface is open, stops on close, visibly indicated, cost bounded | L3 |

### 9.2 WAIT - 8 items

| # | Item | Why deferred |
|---|---|---|
| W-1 | Watch-term highlighting in the live transcript | PM/UX |
| W-2 | Speaker names / diarization | PM/UX; no speaker source in [01] metadata for live |
| W-3 | Cross-sitting transcript search | PM/UX; TTL removes old transcript text |
| W-4 | Clip merging | PM/UX |
| W-5 | Auto-summary | PM/UX |
| W-6 | Inline correction | PM/UX |
| W-7 | Committee discovery beyond what ParlVu exposes (list actual channels; do not infer live from the House calendar) | PM/UX; v1 uses the ParlVu page status |
| W-8 † | Archive/VOD transcription and archive clips | Engineering deferral; archive HLS is documented in [01] §(b) but v1 is live-only |

### 9.3 NEVER - 7 items

| # | Item | Reason |
|---|---|---|
| N-1 | Downloading/proxying/re-hosting audio or video | L7, [02] §(b) |
| N-2 | Media clipping | L7 |
| N-3 | Public clip pages | L5, [02] §(d) |
| N-4 | Social posting | [02] §(d) |
| N-5 | Auto-generated "top moments" | PM/UX; ASR is not a reliable editorial source |
| N-6 | Treating ASR text as the official record | L8, [02] §(b) |
| N-7 | Translating the transcript instead of offering the other official language | L8; [01] §(d) provides EN/FR tracks |

## 10. Slice plan

Every slice is independently mergeable and ships behind the wave flag (`workspace.parlvu` + `PARLVU_PREVIEW`, both off). S4 and S4b additionally sit behind `PARLVU_CAPTIONS`. The owner roles are the team roles named in the brief.

### 10.1 V1 coverage

| V1 item | Slices |
|---|---|
| V1-1 | S0, S1, S2 |
| V1-2 | S4, S5 |
| V1-3 | S3, S6 |
| V1-4 | S6, S7 |
| V1-5 | S7 |
| V1-6 | S6 |
| V1-7 | S2, S6 |
| V1-8 | S0 |
| V1-9 | S2 |
| V1-10 | S4, S10 |

### 10.2 Slices

**S0 - Player shell, route and flags** (Owner: Workspace UI; with Rights/ops for the link policy)
- Register `route('live', 'routes/workspace-live.tsx')` under the workspace scope; add `workspace.parlvu` to `gates.ts`; add `PARLVU_PREVIEW` to `Env`.
- Render the official link and identity placeholders; no media fetch, no ASR.
- Acceptance: flag off gives feature denial or 404 and no public route; the link is only a validated `parlavu.parl.gc.ca` player URL (same allowlist rules as `scripts/lib/committee_publications.py`); EN/FR copy; keyboard reachable; `workspaceDestinations` unchanged (the navigation test still passes).

**S1 - Live session discovery** (Owner: API/data)
- ParlVu page parser, `parlvu_live_session` (0014), `GET /api/parlvu/live`, 30 s cache, status/freshness rules.
- Acceptance: fixture tests from [01] E2/E7/E8 shapes (no live network in CI); a session is `live` only with a fresh page signal; stale > 60 s is not shown as live; no media is downloaded; `PARLVU_PREVIEW` off returns 404/501.

**S2 - Live surface, identity, states and Overview entry** (Owner: Workspace UI; depends on S0, S1)
- Channel/session identity, official link, Live/Reconnecting/Offline states, next sitting date from the existing calendar, "Live now" entry on Overview.
- Acceptance: writer reaches Live in <=2 clicks from Overview while live; the entry is absent when offline or stale; no ninth rail item; states 1-3 bilingual; viewer can open the surface.

**S3 - Stream clock and marks** (Owner: Workspace UI; depends on S2)
- Clock display and provenance, M to start/end, +/-1 s and +/-5 s, sessionStorage persistence, incomplete mark, Escape.
- Acceptance: M works only outside inputs; mark survives reload and navigation; +/- nudges update each edge; incomplete mark blocks save; `clock_source` and `asr_offset_ms` are recorded in the draft.

**S4 - ASR pump and transcript storage** (Owner: Realtime/ASR; depends on S1) - delivered by `services/parlvu-captions` ([05](05-live-operations.md), [06](06-captions.md), [08](08-capture.md)), not by a DO pump.
- "pump starts on first subscriber and stops on last" -> NOT APPLICABLE: capture is cron/Workflow driven, not subscriber driven. Deferred (see below).
- "concurrency and daily-minute caps deny correctly" -> `CAPTIONS_MAX_LIVE=6` bounds concurrent live runs per tick (`services/parlvu-captions/worker.ts` `scheduled`); the daily audio-minute cap is added by this slice (`CAPTIONS_DAILY_MINUTES`).
- "segments carry model/version/confidence/expiry" -> `caption_run.model`, per-segment language confidence via `captionLanguage` (low confidence -> `'und'`) in `capture.ts`; retention/supersession in `migrations/0016` and [05](05-live-operations.md).
- "no media persisted" -> [08](08-capture.md) section 3 storage contract: R2 holds content-addressed publisher bytes and transcripts; D1 holds `caption_run`/`caption_segment` rows, no media.
- "ASR failure degrades to state 5/6" -> bounded capture failure (`MAX_CONSECUTIVE_FAILURES`), live-end detection and run status in `capture.ts`; transcript states in `services/home/app/parlvu-transcript.tsx`.
- "PARLVU_ASR_ENABLED off means no pump" -> `PARLVU_CAPTIONS` is the single ASR kill switch (there is one ASR path; no duplicate flag). This slice enforces it at every entry point.

Deferred to a future re-plan. The unresolved rights gates (robots, embedding, transcription, redistribution - section 2.3) are the prerequisite for any realtime ASR work:
1. Durable Object pump - the delivered service already captures through cron + Workflow; a DO pump would be a second ASR path.
2. Subscriber-counted start/stop - no subscriber transport exists; capture runs whether or not anyone is watching.
3. WebSocket realtime feed - no realtime transport is built; the surface reads stored transcripts from D1/R2.
4. A DO-owned `ParlvuAsrBudget` - the daily cap is enforced in `captureStep` from `caption_run.audio_ms`, so a singleton DO would duplicate it.

**S4b - Caption cost safety** - enforces the single `PARLVU_CAPTIONS` kill switch at every entry point (cron, `POST /capture`, `POST /capture-day`, `startRun`) and adds the `CAPTIONS_DAILY_MINUTES` daily audio-minute cap (default 240), checked before any ASR call in `captureStep`.

**S5 - Transcript UI** (Owner: Workspace UI + Accessibility/QA; depends on S3, S4)
- `role="log"`, announcements toggle off by default, `<time>`/`lang`, lag indicator, transcript language selector, persistent caveat, ASR stopped state.
- Acceptance: no announcement by default; lag shows only above threshold; switching track does not change the UI language; the caveat is always visible; keyboard and screen-reader checks pass.

**S6 - Clip save and duplicate detection** (Owner: Workspace UI + API/data; depends on S3)
- `policy_file_clip` / `policy_file_clip_excerpt` (0014), save action, operation id, overlap query, role checks, states 10-14, 16.
- Acceptance: overlapping save opens the existing clip and creates no row; retry with the same operation id creates one row; viewer gets no save controls and a 403; save works with `transcript_available = 0`; timeout shows uncertain and never auto-retries.

**S7 - Clip list and copy citation** (Owner: Workspace UI; depends on S6)
- Clip list on the policy file page, empty state, copy citation with timestamps, official link and caveat.
- Acceptance: list is file-scoped and newest-first; empty state bilingual; copied text contains the time range, the official link and the unofficial caveat; permission state for viewers.

**S8 - Policy-file citation and brief readiness** (Owner: Policy-file integration; depends on S6)
- Evidence table rebuild (0014), `saveClipCitation`, `briefReady` change, brief corpus filter, evidence UI label.
- Acceptance: citing twice yields one evidence row and `already-saved`; a clip alone makes `briefReady` true and the blocked hint updates; a saved brief contains one reference with the ParlVu citation and link; the statute path is unchanged; purging the transcript leaves the citation intact.

**S9 - Accessibility/QA sweep, EN/FR copy, 3-hour test** (Owner: Accessibility/QA; depends on S2-S8)
- Full checklist, copy parity, keyboard-only path, 320 px/200% zoom, 3-hour bounded-memory test.
- Acceptance: zero critical axe issues; all EN/FR keys present; keyboard path completes; 3-hour simulation stays responsive with memory bounded; no media artifact exists in the test output.

**S10 - Operations hardening and runbook** (Owner: Rights/ops + Realtime/ASR; depends on S4)
- Caps, metrics, alerts, kill switch, purge schedule, runbook, pilot enablement steps.
- Acceptance: kill switch stops the pump within one alarm; purge deletes only expired segments; metrics contain no transcript text; the runbook documents the shared secret, flags, caps and rights gates; no production deploy.

### 10.3 V1 acceptance gates

The wave is accepted only when all of these hold:

- [ ] Writer reaches Live in <=2 clicks from Overview while live.
- [ ] Viewer sees playback/transcript but no save controls.
- [ ] No media is proxied, recorded or re-hosted (code search + no media binding).
- [ ] Everything works with ASR down (marking and saving still possible).
- [ ] Keyboard-only full path works.
- [ ] Duplicate saves produce one row.
- [ ] EN/FR UI is complete.
- [ ] Unauthenticated access returns sign-in or 404.
- [ ] A 3-hour sitting stays responsive with bounded memory.

## 11. Test strategy

### 11.1 Layers

- **Unit:** stream-clock math and clamping, ASR offset, overlap predicate, citation formatting and truncation, TTL computation, token signing/verification, copy key parity.
- **Integration (D1):** each 0014 migration applies to a fresh database; save idempotency; overlap detection (touching intervals are not overlaps; nested intervals are); evidence idempotency; brief readiness; brief corpus filter; purge survival.
- **Worker/UI:** Home routes with the flag on/off, role matrix (owner/admin/member/viewer), 403/404 paths, sessionStorage restore.
- **End-to-end (mocked):** Overview -> Live -> mark -> save -> cite -> brief, keyboard only.

### 11.2 Mocked ASR with a deterministic clock

A fake ASR provider returns fixed segments for a fixed audio fixture, and the DO receives an injected clock and a fake HLS fetcher. Tests assert: segment stream times, lag, confidence flags, model/version persistence, stop-on-close, resume after reconnect without duplicate `seq`, and cap denial. No test calls ParlVu or Workers AI. No media fixture is committed; the fake fetcher returns playlist text and a tiny synthetic audio buffer only.

### 11.3 Duplicate and citation idempotency

- Save the same mark twice with one operation id -> one `policy_file_clip`.
- Save an overlapping mark -> duplicate response, no second row.
- Save adjacent/touching marks -> two rows.
- Cite one clip twice -> one `policy_file_evidence` row, second response `already-saved`.
- Build the same brief selection twice -> unique keys, one reference.

### 11.4 3-hour bounded memory

Simulate 10,800 s at a 5 s segment cadence (2,160 segments). Assert: the DO queue never exceeds 8; the client keeps at most 500 lines and can request history; D1 writes are batched; the test process heap does not grow with sitting length; the surface responds within the agreed budget after the simulation. The same test runs with ASR down to prove marking stays responsive.

### 11.5 EN/FR copy

A key-parity test over each `copy` object (EN and FR have the same keys), plus a snapshot of the 16 states in section 5. A missing translation fails the build.

### 11.6 Not covered

Real Whisper accuracy, real ParlVu availability and real HLS formats are not testable in CI; they are covered by the probes in section 12 and by manual QA during the pilot.

## 12. Open engineering risks

Risks, not assumptions. Each has a probe and a fallback.

| # | Risk | Probe | Fallback |
|---|---|---|---|
| R1 | HLS audio segments are not in a format Whisper accepts (AAC in MPEG-TS vs the model's supported inputs) | In a dev environment, fetch one segment and inspect the container; try a short synthetic clip against `@cf/openai/whisper` | Ship playback + marking with the Transcript unavailable state; do not add a media pipeline (L7) |
| R2 | CORS or Referer restrictions on playlists/segments | Fetch the chunklist and one segment from a Worker with no Referer (server-side fetch is not CORS-limited) | If blocked, treat as a rights/access gate (section 2.3) and ship link-only |
| R3 | robots `Disallow: /` applies to this ingest | Written request to the House; rights review | No production ingest until decided |
| R4 | DO cost/lifecycle surprises | Load test one session for 30 minutes with the mock ASR; measure duration, alarms and storage | Tighten caps; stop the pump on idle |
| R5 | Stream clock accuracy (latency, DVR window, no program-date-time guarantee) | Compare the computed clock with the player at known moments; record offsets | `clock_source = 'wall'` labelled approximate; user nudges; always record the offset |
| R6 | Archive VOD URL stability (not v1) | Re-fetch a known archive URL over a week before archive work | Read URLs from the event page, never construct them [01] §(b) |
| R7 | Whisper accuracy and language detection | Evaluate on recorded public Hansard audio in a spike (no retention) | Confidence flag, official record link, never official (L8) |
| R8 | ParlVu markup/API changes | Fixture tests + a daily canary against the live page | Degrade to `unknown`/offline; the link still works |
| R9 | D1 write volume and hot rows | 3-hour simulation; measure write latency | Batch writes; TTL; cap segments |
| R10 | Shared `APP_AUTH_SECRET` across two workers is rejected in review | Security review of the token design | Proxy the WebSocket through Home with a service binding |
| R11 | Audio-only stream missing for a channel | Check `availableStreams` for `AL` per channel [01] §(a) | Transcript unavailable; marking still works |
| R12 | Rights classification (commercial, distribution) blocks the product | Rights review with [02] | Workspace-only pilot; no share; no public pages |

## 13. Open decisions

Where a PM/UX requirement and a locked decision differ, both are recorded. This document continues with the stated v1 resolution; the decision owner confirms.

| # | PM/UX says | Locked decision says | v1 resolution in this design | Needs |
|---|---|---|---|---|
| O1 | "embed if permitted, else a prominent official link" | Official player link; no embed surface found [01] §(c) | Link only; embed is not in v1 | CoS + rights |
| O2 | "live ASR transcript EN/FR per channel" | Floor track primary for Hansard alignment; EN/FR selectable | One active track at a time, Floor default, user can switch to EN/FR; never translated | Product: default track and whether two tracks may run at once (cost) |
| O3 | Transcript segments get "a documented TTL" (no number) | Documented TTL | 72 h after session end, configurable | Product/rights: confirm the retention period |
| O4 | Duplicate = same session + overlapping in/out opens the existing clip | Not specified | File-scoped duplicate detection | Product: should duplicates across files also open? |
| O5 | Flow includes a note | Not specified | Note is optional, max 4000 chars | Product: require a note before save? |
| O6 | Transcript language independent of UI language | EN/FR tracks selectable | Language follows the selected track; the UI language is separate | Product: confirm the wording for Floor (mixed language) |
| O7 | "official record link when available" | Not specified | Nullable `official_record_url`, filled when a matching Hansard sitting is found; never blocks save | Product: matching rule |