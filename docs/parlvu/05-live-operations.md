# ParlVu live operations

**Status: enabled on the single public surface.** `PARLVU_PREVIEW=on` for the
Home Worker `civicsignal-home` (`civicsignal.chesterhillsolutions.ca`) and the
API Worker `civicsignal` (`api.civicsignal.chesterhillsolutions.ca`) that serves
it. This is the staging deployment of the one surface. ParlVu adds no second
endpoint, no separate Worker URL and no new domain. Design context is in
[04-architecture-and-slices.md](04-architecture-and-slices.md); rights facts are
in [02-rights-terms.md](02-rights-terms.md) and the
[licence register](../LICENCE-REGISTER.md).

## 1. The one surface and where the flag lives

| Piece | Worker | Host | ParlVu path |
| --- | --- | --- | --- |
| Home app | `civicsignal-home` | `civicsignal.chesterhillsolutions.ca` | Calendar live layer; the dedicated Live page |
| API | `civicsignal` | `api.civicsignal.chesterhillsolutions.ca` | `GET /api/parlvu/live` (the only path) |

`PARLVU_PREVIEW=on` is set in the four committed places that describe these two
Workers: `wrangler.jsonc` (API), `services/api-worker/cloudflare.config.ts`,
`services/home/wrangler.jsonc` and `services/home/cloudflare.config.ts`. No
other service carries the flag.

- `/api/parlvu/live` is exact-match, authenticated by the workspace API key and
  metered like every other preview route. It returns metadata and an official
  player link; it never returns media or playlist URLs (section 4).
- The Home **Calendar** live layer calls that route through the API service
  binding, so "live today" is inside the existing calendar surface.
- The dedicated **Live page** (`/workspaces/<id>/live`) remains behind the
  `workspace.parlvu` gate, which is dark for every plan. Turning it on for a
  workspace is an allowlist/override decision, separate from the flag.
- `/api/parlvu/live` is the only ParlVu route registered in `src/index.ts`.
  There is no separate Worker, workers.dev URL or domain for ParlVu.

## 2. Rollback

Three levers, all already wired; no new code is needed to stop ParlVu.

**Immediate UI stop (one deploy).**
Set `WORKSPACE_GATE_KILL=workspace.parlvu` on the Home Worker and deploy Home.
The Calendar live layer keeps its "unavailable" state, and the Live page returns
the feature-denied response. The API route keeps working for anything already
holding a key, so this is a presentation stop, not a rights stop.

**Full stop (one deploy of each Worker).**
Set `PARLVU_PREVIEW=off` in `services/api-worker/cloudflare.config.ts` and
`services/home/cloudflare.config.ts` (keep the root `wrangler.jsonc` and
`services/home/wrangler.jsonc` in step), then:

```sh
scripts/deploy-cf.sh --execute --only api-worker
scripts/deploy-cf.sh --execute --only home
```

Verify:

- `GET /api/parlvu/live` returns `501 UNSUPPORTED_COVERAGE` ("The ParlVu live
  preview is disabled.").
- The Calendar live layer renders "unavailable", never an empty sitting list.
- No ParlVu fetch runs. The route is the only place discovery is called.

Environment variables ship as a Worker version, so either lever is one deploy.
There is no data migration in the rollback: D1 rows and the private archive are
retained under the rules in section 5. Turning the flag back on resumes
discovery on the next request.

**Caption capture stop.** Caption capture has its own kill switch: set
`PARLVU_CAPTIONS=off` on `civicsignal-stage-parlvu-captions` and deploy that
Worker. New runs, ops triggers and in-flight Workflow passes all stop
(section 9.2). Nothing else in ParlVu has to change for it.

## 3. What we fetch, how much, and why

The fetch policy is deliberately narrower than a crawler. It is a
browser-equivalent read of two documented metadata resources, bounded to today.

| Request | URL | Bound |
| --- | --- | --- |
| Event list (JSON) | `https://parlvu.parl.gc.ca/Harmony/en/api/Data/GetListViewData?categoryId=-1&fromDate=<today>&endDate=<today>&searchTime=&searchForward=true&order=0` | One per discovery; cached 30 s |
| Player page (HTML) | `https://parlvu.parl.gc.ca/Harmony/en/PowerBrowser/PowerBrowserV2/<today>/-1/<event id>` | At most `PARLVU_MAX_EVENTS` = 12 per discovery, one request each, cached 30 s. The chamber sitting is selected first, then the rest in scheduled order, so committee meetings cannot crowd out the House. |

- **Nothing else is fetched.** No search endpoint, no sitemap, no index pages, no
  links followed out of the list or the player page, no "next day", no archive.
  The list is pinned to the one Toronto date.
- **No media is fetched, ever.** Playlist and stream URLs embedded in a player
  page are parsed as data and never requested. A redirect is refused if it leaves
  `*.parl.gc.ca`, so a CDN hop cannot turn a page read into a media read.
- **Caps.** 6 MB per page (`PARLVU_MAX_PAGE_BYTES`), 12 events
  (`PARLVU_MAX_EVENTS`), 30 s KV cache (`PARLVU_CACHE_MAX_AGE_MS` /
  `PARLVU_CACHE_TTL_SECONDS`). A response over the cap is cancelled, not read.
- **Identified.** Every request carries
  `User-Agent: CivicSignal/0.1 (ParlVu meeting metadata; +https://civicsignal.chesterhillsolutions.ca/parlvu)`
  (`PARLVU_USER_AGENT`), so the publisher can see who is reading and why.
- **User-triggered, not scheduled.** Discovery runs only when
  `/api/parlvu/live` is called (Calendar page load or the Live page). The 30 s
  cache keeps a burst of page views to the same two requests.
- **robots.txt.** `https://parlvu.parl.gc.ca/robots.txt` is
  `User-agent: * / Disallow: /` ([01] E11). A blanket disallow cannot be
  "satisfied" by any automated read, so we do not claim to satisfy it. What we do
  instead is minimise: one day, one list, at most twelve player pages, identified,
  cached, no crawl, no media. Whether the blanket rule reaches a
  user-initiated metadata read is the open rights question in section 4, not
  something the code decides. Nothing here bypasses a login, a paywall or an
  access control.

## 4. Rights position we are relying on

The product emits **short factual metadata and links**, not a copy of the
proceedings:

- the event identity (title, venue, channel, scheduled/actual times),
- the official ParlVu player URL as the playback link-out,
- the official Hansard citation once a debate is published.

It does **not** redistribute audio, video, playlists, transcripts, or substantial
verbatim content. `streams` in the public response is track metadata only
(language, kind, audio-only, live flag, tag) with the URL removed. The private
store keeps stream and playlist URLs only for its capture-redaction window
(section 5); the archive is private audit material, never served.

Every public response carries an `attribution` block with the ParlVu source, the
Hansard source and the bilingual bridge notice: "ParlVu is the only record until
Hansard publishes the official debate." That is the same "until Hansard
publishes" wording the Calendar source strip shows.

**Unresolved items this position does not pretend to settle:**

- Whether `Disallow: /` applies to this kind of automated metadata read
  (RIGHTS-1). No rights decision or Speaker authorisation is on file.
- The Speaker's permission permits accurate, unofficial, non-commercial
  reproduction; distribution is not affirmatively permitted and commercial
  purpose is excluded. Whether this surface is commercial is unresolved
  ([02] §(d)).
- Machine transcription and its retention are not addressed by the published
  terms; ASR runs only in the separate capture Worker and is governed by its
  own rights note ([08-capture.md](08-capture.md) section 7). This metadata
  surface runs none.
- The canonical live player URL form (O1/RIGHTS-2). The allowlist is unchanged;
  no guessed query key was added.

This deployment is the smallest honest step: metadata, links, attribution, a
kill switch, and the open questions recorded rather than resolved by assertion.

## 5. Hansard lag, retention and archived bytes

Hansard is published after the sitting, and this product only refreshes it
weekly, so the live record has to outlive the gap:

| Fact | Evidence | Bridge |
| --- | --- | --- |
| The publisher can still be missing an edition the day after a sitting: the November 24 House editions were unavailable when checked on November 25, while November 23 was available. | `docs/evidence/2026-11-25/pipeline-expansion.json` (`currentWeekHansard`) | Publisher lag is at least a day; the weekly cadence dominates. |
| The Hansard Workflow runs Mondays at 14:00 UTC for the last completed Toronto week. | `services/hansard/wrangler.jsonc`; [REFRESH.md](../REFRESH.md#cloudflare-hansard-refresh) | Up to 7 days from a sitting to its first capture. |
| A degraded or publisher-missing run keeps the last complete publication and retries on the next weekly occurrence. | [REFRESH.md](../REFRESH.md#cloudflare-hansard-refresh) | One more 7 days if the first run misses. |
| The workflow has to finish and someone has to read the newly published row. | operations | 7-day buffer. |

**Retention is 21 days** (`PARLVU_RETENTION_DAYS` in
`src/parlvu/store.server.ts`): 7 + 7 + 7. A row is deleted only when both
conditions hold:

```sql
event_date < <today in Toronto> - 21 days  AND  superseded_at IS NOT NULL
```

The comparison is strict, so a row exactly 21 days old is kept for one more day.
**An unsuperseded row is never pruned**, however old: until Hansard publishes it
is the only record of that sitting. The test in `test/parlvu-api.test.ts`
(`ParlVu retention`) covers the boundary, an older superseded row, an older
unsuperseded row, and shared archive objects.

The prune runs opportunistically at the end of each `/api/parlvu/live`
request. There is no cron in this slice, so nothing is pruned while nobody
calls the route (see the capture decision below).

**Media and playlist URLs.** `streams_json` keeps the validated track list,
media and playlist URLs included, because that is what capture saw. The public
view strips the URLs. D1 redacts them after 7 days without a fresh page signal
(`PARLVU_MEDIA_TTL_MS`), even while an unsuperseded row is retained; track
metadata stays. Archived publisher bytes can still contain those URLs until
their object is pruned. A targeted test seeds a stored playlist URL and asserts
the public response has no `url`, no `m3u8`, no `Playlist` and no media host.

**Publisher archive.** Each discovery archives the exact list JSON and player
HTML it read into R2, keyed by SHA-256 of the bytes
(`parlvu-live/v1/<sha256>`). `archive_manifest_json` on the row records the
objects, their source URL and event id, so a session can be replayed or audited
from publisher bytes rather than only parsed rows. Identical bytes are stored
once. When a row is pruned, objects no remaining row references are deleted.
The archive is private and follows the same rights gate.

## 6. Supersession contract and the four states

`/api/parlvu/live` returns each session with:

- `superseded: boolean` - Hansard has published the official record.
- `hansard: { chamber, sittingId, sittingDate, language, citationUrl } | null`
  - the edition identity and official citation.

A session is superseded when `hansard_speeches` has a row for
`corpus_id = 'hansard-federal'` on the same `sitting_date`. `sittingId` and
`language` come from the speech ID (`hansard:en:45-1-180:1` → `45-1-180`,
`en`), and `citationUrl` is the edition transcript URL with the fragment
removed. Only chamber sessions are looked up: discovery is the House player,
and committee evidence is not part of the debates corpus. The lookup uses
`HANSARD_DB` when bound and `CIVIC_DB` otherwise.

The workspace UI derives four states and always shows what is authoritative:

| State | Pill | Persistent source strip | Authority |
| --- | --- | --- | --- |
| `live` | Live | "Live - ParlVu feed" | ParlVu, fresh page signal |
| `ended-awaiting-hansard` | Awaiting Hansard | "Ended - awaiting Hansard - ParlVu is the only record so far (checked …)" | ParlVu |
| `hansard-published` | Published in Hansard | "Hansard published <date> - official record" plus the Hansard link | Hansard |
| `unknown` | Status unknown | "ParlVu feed - status unknown (checked …)" | none |

A stale page signal is never shown as live. When the House calendar shows a
sitting but the live list is empty, the UI says the House is sitting and no live
proceedings are listed yet; it never says there are no proceedings.

## 7. Capture decision

**Request-driven capture is not sufficient for the promise "the live record until
Hansard catches up".** Discovery runs only when someone calls
`/api/parlvu/live`; a sitting nobody watches produces no row, no archive and
nothing to supersede, so the record is simply lost while Hansard is a week or
more behind. The Calendar page also only calls the API when a workspace member
opens it.

**Recommendation (pending, no cron added): add sitting-hours background capture
for metadata at minimum** - a Worker cron or Workflow every few minutes during
sitting hours (weekday sitting window in America/Toronto, plus days the published
calendar marks as sitting), running the same discovery, archive, supersession
and retention path. Media/ASR capture stays rights-gated and is not part of that
recommendation.

The obvious existing tick is pipeline-control, which is out of scope for this
change (and is not this product's capture path), so capture remains
request-driven for now. This slice does **not** add a cron; it records the
decision and keeps the route ready for one.

## 8. Verification receipt

**2026-12-09, account `ad5ec479b9a421faa2ed06c3d1c2b23a`.**

Enablement:

- `PARLVU_PREVIEW=on` in `wrangler.jsonc`, `services/api-worker/cloudflare.config.ts`,
  `services/home/wrangler.jsonc` and `services/home/cloudflare.config.ts`.
- API Worker `civicsignal` deployed, version `371bcac0-b866-45b1-b638-36a73eb97754`.
- Home Worker `civicsignal-home` deployed, version `f3c1bf59-cc6a-472a-a98d-7a984405d33d`.
- Both were redeployed after rebasing onto main's DAT-05 public-surface change; this
  Home version carries the `DAT_05` binding as well, so the ParlVu deploy did not
  roll that surface back.
- D1 `civicsignal` (`8056b1a0-f858-4f89-a332-91f7f350eb7b`): migrations 0014, 0015
  and 0016 applied (additive; recorded in `d1_migrations`). The other pending
  migrations were deliberately not run: this database's corpus schema came from
  the restore path, not the root migration chain.

Public-host live request, today (2026-12-09), authenticated with a temporary
workspace key (revoked immediately after; a request with it now returns 401):

```http
GET https://api.civicsignal.chesterhillsolutions.ca/api/parlvu/live
HTTP/2 200
```

```json
{
  "fetchedAt": 1796830598902,
  "attribution": {
    "parlvu": { "label": "ParlVu (Parliament of Canada)", "url": "https://parlvu.parl.gc.ca/" },
    "hansard": {
      "label": "Debates (Hansard) - official record",
      "url": "https://www.ourcommons.ca/en/parliamentary-business/debates"
    },
    "notice": {
      "en": "Live meeting metadata from ParlVu. ParlVu is the only record until Hansard publishes the official debate.",
      "fr": "Métadonnées des séances en direct de ParlVu. ParlVu est le seul compte rendu jusqu'à la publication du hansard officiel."
    }
  },
  "sessions": []
}
```

The empty list is the honest answer: ParlVu's list for 2026-12-09 returned
`{"NextTime":null,"PreviousTime":null,"Weeks":[]}` (archived as the 65-byte object
`parlvu-live/v1/80d2aa7b…`), so the House is not sitting today. The Calendar
surface therefore shows its "scheduled to sit, no live proceedings listed yet"
or empty state, never a fabricated session.

Real sitting, same handler, live publisher (2026-12-08, **HoC Sitting No. 181**):
12 sessions were discovered - the chamber sitting, Question Period and ten
committee meetings - with the chamber kept inside the 12-event cap (the raw list
put the chamber 13th, after the committees; the selection now keeps it first).
Every session was `status: "adjourned"` and `superseded: false`, i.e.
`ended-awaiting-hansard`; Hansard's federal corpus currently ends at
2026-11-27, so nothing on December 8 is published yet. `hansard-published` is
covered by the seeded-edition unit test. The chamber row projected as:

```json
{
  "id": "46265:2026-12-08",
  "contentEntityId": "46265",
  "title": "HoC Sitting No. 181",
  "venue": "West Block - Chamber",
  "channelKind": "chamber",
  "playerUrl": "https://parlvu.parl.gc.ca/Harmony/en/PowerBrowser/PowerBrowserV2?fk=…",
  "status": "adjourned",
  "live": false,
  "stale": true,
  "superseded": false,
  "hansard": null,
  "streams": [{ "language": "en", "kind": "audio", "audioOnly": true, "isLive": false, "tag": "English Audio" }]
}
```

Leak check: a full-text scan of both responses for `m3u8`, `azureedge`,
`playlist`, `.mp4`, `.m4s`, `audioindex` and `DVR&` found nothing. The store still
held the playlist URLs (a targeted test asserts that), and the public projection
dropped them. Upstream volume for the December 8 capture: one list request and
twelve player-page requests, all carrying the identifying User-Agent.

**2026-12-09 — Calendar panel.** The public Calendar's live panel now reads
this route for any signed-in workspace. The feed credential is authenticated but
not workspace-scoped; it is the same workspace key, sent without a workspace
parameter. The panel keeps an explicit empty list as ready-empty, maps a
missing credential or any non-200 to unavailable, and never shows a stale signal
as live. Home version 37
(`d39d09da-26f3-4638-b04d-3d664fc25975`, tag `calendar-live-layer`) serves
the fix. Today's list was empty, so the panel showed the scheduled-sit empty
state; the archived 2026-12-08 body renders twelve ended-awaiting-hansard rows.
[Receipt](../evidence/2026-12-09/calendar-live-layer.md).

Rollback was documented above and left unexercised; the flag is still on.


## 9. Caption capture operations (S10)

Caption capture is a separate Worker, `civicsignal-stage-parlvu-captions`
(`services/parlvu-captions/`), with its own D1 database (`CAPTIONS_DB`) and its
own R2 area under `parlvu-captions/v1/`. It serves no transcript itself: it
writes what the workspace read surfaces in [06-captions.md](06-captions.md) and
[07-sitting-answer.md](07-sitting-answer.md) display. Sections 1-8 above remain
the metadata surface; this section is the operations record for capture. The
captions Worker is not one of the `scripts/deploy-cf.sh` targets, so it is
deployed on its own.

### 9.1 Enable/disable matrix

| Control | Committed posture | What it gates | Read at | How to turn it off |
| --- | --- | --- | --- | --- |
| `workspace.parlvu` | Dark for every plan (`plans: darkFeature`) | The workspace Live page and other gated ParlVu UI; not `/api/parlvu/*` | `services/home/app/gates.ts:83` (`evaluateFeature`) | `WORKSPACE_GATE_KILL=workspace.parlvu` (evaluated first), or remove the workspace from the allowlist/override |
| `PARLVU_PREVIEW` | `on` in the four committed staging configs (section 1) | `GET /api/parlvu/live` and `/api/parlvu/sitting/*`; 501 when off | `src/routes/parlvu.ts:36,128` | set `off` and deploy API then Home (section 2) |
| `PARLVU_CAPTIONS` | `on` in `services/parlvu-captions/wrangler.jsonc:15` (the comment records an owner direction for the 2026-12-09 sitting) | The one ASR path: cron, both POST ops endpoints, `startRun` and every `captureStep` pass | `services/parlvu-captions/worker.ts:45-46,124-131,176`; `capture.ts:204,729` | set `off` on the captions Worker and deploy it; in-flight runs stop at the next pass (9.2) |
| `CAPTIONS_TRIGGER` | Worker secret, not in the repo | The ops endpoints `/capture`, `/capture-day`, `/coverage`; 403 without the bearer | `services/parlvu-captions/worker.ts:117-125` | rotate or remove the secret |

`WORKSPACE_GATE_ALLOW` (positive allowlist) and `WORKSPACE_GATE_OVERRIDES`
(per-workspace booleans) are the rollout levers
(`services/home/app/gates.server.ts:27-48,68-76`); the kill switch is evaluated
before both (`gates.ts:83-86`).

### 9.2 Kill switch: what "within one alarm" means here

The delivered capture path has no Durable Object and no alarm. It is a cron
every five minutes (`services/parlvu-captions/wrangler.jsonc:39`) plus Workflow
steps (`services/parlvu-captions/worker.ts:64-101`). "Within one alarm" is
therefore read as:

- **New work: within one cron tick (at most 5 minutes).** `scheduled` returns
  before any fetch or Workflow creation when `PARLVU_CAPTIONS` is not `on`
  (`worker.ts:175-180`); `POST /capture` and `POST /capture-day` answer 503
  immediately (`worker.ts:124-131`); `startRun` throws before fetching the
  player page (`capture.ts:204`).
- **Running work: at the next `captureStep` pass.** `captureStep` re-checks the
  flag before the daily-cap check and before any playlist or ASR call, records
  `last_error` and returns `done` so the Workflow loop exits
  (`capture.ts:725-736`, covered by
  `test/parlvu-captions-capture.test.ts:459`). The live loop polls every 10 s
  (`worker.ts:33,87`), so a flipped flag stops the pump in roughly one poll plus
  the ASR call already in flight. Without that check a running Workflow would
  keep transcribing to the end of its step budget (4 minutes live,
  `worker.ts:32,74`) and its loop would continue to the 20:45 backstop
  (`worker.ts:60,96`).
- The run row is left `running` (or `pending`) with the `last_error`, so
  re-enabling resumes capture on the next cron tick: the trigger replaces a run
  with no progress after five minutes (`worker.ts:147-148`).

`GET /coverage` is not gated by the kill switch: it reads runs and the
publisher's event list and starts no capture.

UI rollback and capture rollback are separate. UI: section 2 (`WORKSPACE_GATE_KILL`,
then `PARLVU_PREVIEW=off`). Capture: `PARLVU_CAPTIONS=off` on the captions Worker.

### 9.3 Caps

| Cap | Env or constant | Default | Enforced at |
| --- | --- | --- | --- |
| Live runs started per tick | `CAPTIONS_MAX_LIVE` | 6 | `services/parlvu-captions/worker.ts:189-192` |
| ASR audio minutes per Toronto day | `CAPTIONS_DAILY_MINUTES` | 240 | `capture.ts:128-133,742-753` |
| Segments per backfill pass | `BACKFILL_BATCH` | 120 | `worker.ts:34,77` |
| Segments per live pass | - | 40 | `worker.ts:77` |
| Transcript text TTL | `PARLVU_TRANSCRIPT_TTL_HOURS` | 72 h | `services/parlvu-captions/retention.ts` (`ttlMs`) |
| Segment concurrency | - | 5 | `worker.ts:78` |
| Workflow slices per run | - | 90 | `worker.ts:64` |
| Step timeout / retries | - | 10 minutes / 2 | `worker.ts:68-71` |
| Live step budget / poll | `LIVE_STEP_MS` / `LIVE_POLL_MS` | 4 minutes / 10 s | `worker.ts:32-33,74,87` |
| Capture window | - | 08:30-20:30 Toronto, weekdays | `schedule.ts:39-46`; `wrangler.jsonc:39` |
| Hard close | - | 20:45 Toronto | `worker.ts:60,96` |
| Live-edge guard | `CAPTION_GUARD_MS` | 15 s | `capture.ts:29,475` |
| Adjourn grace | `ADJOURN_GRACE_MS` | 120 s | `capture.ts:515` |
| Consecutive failures before a run fails | `MAX_CONSECUTIVE_FAILURES` | 3 | `capture.ts:516,679` |
| ASR claim lease | - | 120 s | `capture.ts:340` |
| KV cache age / TTL | `PARLVU_CACHE_MAX_AGE_MS` / `PARLVU_CACHE_TTL_SECONDS` | 30 s / 30 s | `src/parlvu/discovery.server.ts:20-21` |
| Page size | `PARLVU_MAX_PAGE_BYTES` | 6 MB | `discovery.server.ts:18,154` |
| Events per discovery | `PARLVU_MAX_EVENTS` | 12 | `discovery.server.ts:19,239` |

`CAPTIONS_MAX_LIVE` bounds runs **started per tick**, not global concurrency:
overlapping ticks can have more than six runs. The daily cap, summed from
`caption_run.audio_ms` for the Toronto date of the step
(`capture.ts:743-745`), is the cost backstop. It bounds runs whose `event_date`
is today (the live path); a backfill of a past date is not counted against
today's sum. A run stopped by the cap becomes `failed` and needs an operator
reset (9.4).

### 9.4 Metrics, logs and alerts

There is no metrics binding and no alert sink for this Worker. `observability`
is enabled (`services/parlvu-captions/wrangler.jsonc:10`), so Worker logs are
the only telemetry.

- The `console.*` calls in `services/parlvu-captions` are the cron handler's
  lines in `worker.ts` and one retention summary line in `retention.ts`. The
  cron lines log the marker, a skip reason, the scheduled time, the Toronto
  date, the discovery source and per-event trigger states; the retention line
  logs counts (runs, segments, ASR objects, claims, VTT objects, errors) and a
  run id on error. All of them are ids and counts only. Workflow step results
  carry counts and the final return is coverage numbers.
- `caption_run.last_error` stores error messages (HTTP status, "Audio fetch
  failed: ...", the daily-cap message, provider error text); no code path
  writes transcript text there. Transcript text exists only in
  `caption_segment.text`, the R2 ASR JSON and the VTT - product stores, not
  logs.
- A grep for `console.` over both directories returns the cron lines plus the
  retention summary; none logs transcript text.
- No automated alert exists. The daily check is the failed runs with their
  error, and the day's audio minutes against the cap:

```sql
SELECT status, count(*) FROM caption_run GROUP BY status;
SELECT id, last_error, updated_at FROM caption_run WHERE status = 'failed' ORDER BY updated_at DESC;
SELECT SUM(audio_ms) / 60000 AS minutes FROM caption_run WHERE event_date = 'YYYY-MM-DD';
```

A `failed` run is refused by the trigger until an operator resets it
(`worker.ts:146`):
`UPDATE caption_run SET status = 'pending', consecutive_failures = 0, updated_at = 0 WHERE id = '<run id>'`.

### 9.5 Purge, retention and what survives

Two stores, two different rules; this is the measured state, not the design.

**Workspace metadata store (`CIVIC_DB`, `parlvu_live_session`).** Runs at the
end of every `/api/parlvu/live` request: supersede, prune, redact
(`src/routes/parlvu.ts:64-67`).

- Prune deletes only rows matching
  `event_date < cutoff AND superseded_at IS NOT NULL`
  (`src/parlvu/store.server.ts:342-345`), with the cutoff 21 days before today
  in Toronto (`store.server.ts:22`; `src/routes/parlvu.ts:65`). A row exactly at
  the boundary is kept, and an unsuperseded row is never deleted.
- Archive objects are deleted only when no remaining row references them
  (`store.server.ts:351-357`; `src/parlvu/archive.server.ts:75-78`).
- Media and playlist URLs are removed from `streams_json` after 7 days without
  a fresh page signal (`store.server.ts:29,365-388`); track metadata and the
  row stay.
- The test `ParlVu retention` (`test/parlvu-api.test.ts:423,443`) covers the
  boundary, an older superseded row, an older unsuperseded row, shared archive
  objects and redaction.
- It is opportunistic: nothing is pruned while nobody calls the route
  (section 5).

**Caption capture store (`CAPTIONS_DB`) and R2 `parlvu-captions/v1/*`.**
Transcript text expires 72 hours after a run's retention point
(`ended_at ?? updated_at`) via `services/parlvu-captions/retention.ts` (O3):

- `caption_segment` rows are deleted in bounded batches (500 per run per
  invocation), the run's VTT object is deleted and `caption_run.vtt_key` set to
  NULL, and an ASR JSON object is deleted only when no surviving segment
  references the same `audio_sha256` + model - the matching
  `caption_asr_claim` row goes first so a claim never points at deleted text.
- Kept: `caption_run` metadata and coverage, manifests, `caption_observed`
  latency rows, and every audio object (publisher bytes stay under the storage
  contract in [08-capture.md](08-capture.md) section 3).
- The TTL is `TRANSCRIPT_TTL_HOURS = 72`, overridable with
  `PARLVU_TRANSCRIPT_TTL_HOURS`; an invalid value falls back to 72. It runs at
  the top of every cron tick (before the sitting window and the kill switch)
  and at capture start, and never throws into the cron path.
- `test/parlvu-captions-retention.test.ts` covers old vs recent runs, shared
  ASR objects, idempotency, the batch bound, the TTL override and fallback,
  cross-database clip survival, and the read-side state (a pruned run reads as
  unavailable, never as pending or an empty transcript).

Audio objects still have no expiry; keeping the publisher bytes is the storage
contract, and whether they may be kept at all is the open rights question
([08-capture.md](08-capture.md) section 7). Any D1 or R2 lifecycle configured
outside the repo is **unverified**.

**What survives a purge.** Clips, excerpts and evidence are rows in the Home
auth database (`policy_file_clip`, `policy_file_clip_excerpt`,
`policy_file_evidence`). The metadata prune touches only
`parlvu_live_session` and unreferenced archive objects; the caption prune opens
only `CAPTIONS_DB` and the `parlvu-captions/v1/` R2 area. Neither can delete
them. `test/parlvu-captions-retention.test.ts` asserts a clip and its excerpt
survive a caption prune in a separate auth database.

### 9.6 Shared secrets

| Secret | Used by | Where it is set | Notes |
| --- | --- | --- | --- |
| `APP_AUTH_SECRET` | Home sessions (`src/web/auth.server.ts:231`) and evidence proofs (`src/web/policy-evidence.server.ts:48-49`; `services/home/app/workspace-source-records.server.ts:105`; `services/home/app/routes/policy-file.tsx:329`) | Home Worker secret | [04] section 3.5 also planned it as the Home-to-API realtime token secret; that WebSocket path was not delivered, and the API Worker's ParlVu routes do not read it. |
| `CAPTIONS_TRIGGER` | Bearer for the captions ops endpoints (`services/parlvu-captions/worker.ts:117-120`) | `civicsignal-stage-parlvu-captions` Worker secret | Unset means every ops request is 403 (`worker.ts:125`). |

Values never appear in the repo or in this document. Both are Worker secrets
set at deploy time (`cf workers secrets update`; this repo manages Cloudflare
with `cf`, not `wrangler`). `PARLVU_CAPTIONS` and `CAPTIONS_MAX_LIVE` are plain
vars in the committed captions config; `CAPTIONS_DAILY_MINUTES` is set nowhere
in the repo, so the 240-minute default applies until someone sets it.

### 9.7 Rights gates still open

[04] section 2.3 and [02-rights-terms.md](02-rights-terms.md) own this list; the
code cannot settle it. Rights/ops owns the decision (the S10 owner role), with
product and security review.

| Gate | State | Fallback already built |
| --- | --- | --- |
| robots `Disallow: /`, and whether it reaches a metadata read or a transcription (RIGHTS-1) | Open; no written authorisation on file | Link-only metadata surface; capture is staged and internal |
| Embed | Open; no embed surface exists | Official player link only |
| Transcription and its retention | Open; the terms do not mention it | Playback and manual marking work with ASR down ([04] section 6) |
| Redistribution / commercial purpose | Open; no affirmative distribution permission, commercial use excluded | Workspace-only, no share token or public clip page |
| Third-party briefs, privilege, transcript retention limits | Open | Workspace-only, unofficial labelling, no re-hosting |

Until they are decided, `workspace.parlvu` stays dark and the public metadata
surface stays link-out only. The capture rights note is in
[08-capture.md](08-capture.md) section 7.

### 9.8 Invariants and where they live

| Invariant | Evidence |
| --- | --- |
| A session is `live` only while its page signal is at most 60 s old | `src/parlvu/store.server.ts:14,226-227` |
| Metadata retention is 21 days and superseded-only; media URLs 7 days | `src/parlvu/store.server.ts:22,29,342-345,365-367` |
| Discovery cache is 30 s | `src/parlvu/discovery.server.ts:20-21` |
| The metadata surface stores and serves no media: public streams have no URL | `src/parlvu/store.server.ts:177,384` |
| Capture stores audio bytes in R2 - the exception, rights-gated, no expiry | `services/parlvu-captions/capture.ts:153,496,499` |
| Transcript text is pruned 72 h after a run's retention point; audio, manifests and run metadata are kept | `services/parlvu-captions/retention.ts`; `test/parlvu-captions-retention.test.ts` |
| One ASR path: one provider seam and one kill switch | `services/parlvu-captions/provider.ts:50`; `capture.ts:53`; `worker.ts:41-46` |
| Official URL allowlist (host, player path and key; canonical event page checked against event id and date) | `src/parlvu/official-url.ts:16,41-43,65-66` |
| The cron fires only on weekdays and is re-checked against the Toronto sitting band | `services/parlvu-captions/wrangler.jsonc:39`; `schedule.ts:39-46` |

### 9.9 Pilot enablement checklist

- [ ] A recorded rights decision for ingest/robots, transcription, retention and distribution (9.7). No pilot without it.
- [ ] `workspace.parlvu` granted to exactly one workspace through `WORKSPACE_GATE_ALLOW` or an override; `WORKSPACE_GATE_KILL` unset.
- [ ] `PARLVU_PREVIEW=on` only on the Workers that serve the pilot; `off` is the rollback.
- [ ] If ASR is part of the pilot: `PARLVU_CAPTIONS=on`, with `CAPTIONS_DAILY_MINUTES` and `CAPTIONS_MAX_LIVE` set deliberately (`CAPTIONS_DAILY_MINUTES` is not in the repo).
- [ ] `CAPTIONS_TRIGGER` set as a secret, or the ops endpoints left unusable (403).
- [ ] Caption-store retention decided: transcript text now expires after 72 h (9.5), but the rights decision on keeping audio is still open.
- [ ] A named person checks `caption_run` failures and the day's audio minutes daily (no alert sink exists).
- [ ] The read surface labels the transcript machine and unofficial and links the official player ([06-captions.md](06-captions.md) section 6).
- [ ] Rollback rehearsed: `PARLVU_CAPTIONS=off`, `PARLVU_PREVIEW=off`, `WORKSPACE_GATE_KILL=workspace.parlvu`.
- [ ] **No production deploy until the rights decision.**

S10 itself deploys nothing: no Worker version, no flag change, no migration.

### 9.10 Pipeline ledger heartbeat

Caption capture writes one outcome row per cron tick into the existing
pipeline-control ledger. It adds no alerting product, no table and no second
heartbeat.

- The job is `parlvu-captions.capture`
  (`services/pipeline-control/jobs/parlvu-captions.capture.json`). The
  occurrence spine (`pipeline_occurrences`) is admitted by the pipeline-control
  tick; the outcome is the `pipeline_runs` row joined on
  `(job, expected_at)`.
- `services/parlvu-captions/heartbeat.ts` records
  `expectedAt = floor(scheduledTime / 5 min)`. The cron minute field is
  `*/5`, so the tick's occurrence is exactly a 5-minute boundary even when
  the dispatch time carries seconds. The UPDATE is guarded: a scheduler-owned
  `starting`/`started` claim is never overwritten.
- Outcomes: **complete** (discovery answered and every event got a trigger;
  workflow, receipt, coverage and serving phases OK), **degraded** (some
  triggers failed; coverage partial), **failed** (capture exception or every
  trigger failed; verdict `failed`, reason code `capture-error`, next action
  "check owner service logs; backfill allowed"), **skipped** (outside the
  sitting window, no events, or capture disabled; the reason code says which).
- The Worker carries a `PIPELINE_LEDGER_DB` D1 binding for
  `civicsignal-stage-pipeline-control`. This is config only: no schema change,
  no new table. `pipeline_heartbeats` is the scheduler's single row and is
  never written by captions.
- **Admin screen:** Home app → Admin → Pipelines (`/admin/pipelines`), the
  `parlvu-captions` family row, **Run ledger** column. A failed or degraded
  outcome shows `Family degraded: Yes`, the phase badges, verdict, reason code
  and next action. Admin renders ledger families for pipelines in its
  inventory, so `parlvu-captions` must be registered there for the row to
  appear.
- **Dead cron:** a stopped cron writes nothing, so the newest occurrence stays
  pending with unknown phases. Admin shows "Pending", not "degraded", and the
  separate "Scheduler heartbeat" line is the dead-man signal for
  pipeline-control itself. Do not add a second heartbeat for this.

Manual check:

```sh
cf d1 query 5e5fc4d7-2e83-4059-b163-69698e2b5af4 --sql "
SELECT o.expected_at, r.status, r.verdict, r.reason_code,
       r.workflow_state, r.receipt_state, r.coverage, r.serving, r.updated_at
FROM pipeline_occurrences o
LEFT JOIN pipeline_runs r ON r.job = o.job AND r.expected_at = o.expected_at
WHERE o.job = 'parlvu-captions.capture'
ORDER BY o.expected_at DESC LIMIT 12"
```

A row with a NULL `status` is a pending occurrence with no outcome yet: a
stale newest occurrence that never gains an outcome means the cron is not
writing.