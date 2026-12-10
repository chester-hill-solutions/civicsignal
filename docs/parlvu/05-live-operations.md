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

Two levers, both already wired; no new code is needed to stop ParlVu.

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
  terms; no ASR is part of this deployment.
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
