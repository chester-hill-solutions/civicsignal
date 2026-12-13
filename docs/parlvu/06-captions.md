# ParlVu captions - public read surface (capture store)

| | |
|---|---|
| Status | Read-only consumer of the capture service's own store. The capture team owns the writer and schema. |
| Store | `CAPTIONS_DB` = `civicsignal-stage-parlvu-captions` (D1), tables `caption_run` / `caption_segment` |
| Writer | `services/parlvu-captions` (capture branch, 2026-12-09): `migrations/0001_captions.sql`, `0002_utterances.sql`, `0003_live_end.sql`; writer contract in [08-capture.md](08-capture.md) |
| Read implementation | `src/parlvu/captions.server.ts`, `services/home/app/routes/parlvu-public.server.ts` |
| Surface | `/{en\|fr}/parlvu/{contentEntityId}:{eventDate}`, its `transcript.vtt` and `transcript.json` |
| Retired | `migrations/0017_parlvu_captions.sql`'s tables and the `civicsignal-parlvu-captions` R2 bucket |

This document replaces the earlier v1 contract, which read a
`parlvu_caption_track` / `parlvu_caption_segment` pair in the corpus database
that no writer ever produced. The capture service's store is the single source
of truth. There is no second transcript table and no second read shape.

A machine transcript is **never** the official record. Hansard (or the
committee transcript) is. The surface labels every transcript as unofficial and
switches to the official source once Hansard publishes the sitting.

## 1. What the surface reads

### `caption_run`

One row per event + date + track. The read selects only these columns:

| Column | Use |
|---|---|
| `id` | Run identity; `caption_segment.run_id`. |
| `content_entity_id`, `event_date`, `title` | Session identity. `caption` can resolve a session the live index does not list. |
| `track` | `fl` (Floor), `en`, `fr`. Selection: requested `?track=`, then UI language, then `fl` > `en` > `fr`. |
| `mode` | `backfill` / `live`; recorded, not re-applied. |
| `status` | `pending` / `running` / `complete` / `failed`. Drives the availability state and coverage. |
| `player_url` | The official ParlVu player page. Validated against the canonical event path for this event id + date; never the playlist. |
| `media_start_at`, `pre_roll_ms` | Player 0 in America/Toronto wall time; pre-roll is already excluded from segment times. |
| `published_through_ms` | Live edge on the player clock. |
| `audio_ms`, `speech_ms`, `segments` | Coverage and diagnostics. `audio_ms` is the audio actually transcribed. |
| `first_published_at`, `updated_at`, `ended_at` | Provenance. `ended_at` is capture stopping, not the House adjourning. |

`playlist_url`, `vtt_key`, `manifest_key`, `last_error` and the ASR/accounting
columns are deliberately **not selected**. They are capture internals and must
never reach a public response.

### `caption_segment`

Ordered by `sequence`, the surface reads `start_ms`, `end_ms`, `language` and
`text`.

- `start_ms`/`end_ms` are **player milliseconds** (`mediaStartTime`-relative),
  the same clock the official player shows and the same clock the WebVTT cues
  use.
- `text` is served verbatim. No summary, paraphrase or generated sentence is
  added.
- `sequence` is the passage identity; append-only capture means a restart
  cannot produce a duplicate cue.
- Empty-text rows are dropped from the transcript and VTT; a cue is never
  padded with invented silence.

The capture service's `caption_observed`, `caption_asr_claim` and R2 objects
(ASR audio, raw ASR payloads, VTT, manifest) are not read by this surface.

## 2. Store decision: D1 is authoritative, VTT is generated

**Decision: `caption_segment` in `CAPTIONS_DB` is the authoritative transcript.
The public WebVTT is regenerated from those rows on every read.**

Why:

- The capture service already writes `vtt_key` and a manifest to its private
  R2 area (`civicsignal-corpus`, keys `parlvu-captions/v1/vtt/<eventId>/<track>.vtt`).
  That object is a capture artifact, not a public contract. Reading it would add
  a second serving dependency and a second shape to validate.
- Generating from D1 guarantees the JSON and the cues cannot disagree: both come
  from the same ordered rows. It also lets the public surface serve a running
  run's partial transcript immediately.
- The generator orders by `start_ms`, truncates an overlap at the previous cue's
  end, drops zero-length/empty cues and escapes `-->` / markup. A player
  therefore never receives a non-monotonic or overlapping document.

The R2 bucket `civicsignal-parlvu-captions` created for the retired v1 read path
is no longer bound to Home. It is empty and left in place; the capture-owned
R2 area is untouched and remains the capture team's business. Home's old
`PARLVU_CAPTIONS` R2 binding is removed.

## 3. Coverage is never rounded up

`caption_run.audio_ms` is the audio that exists for the event;
`published_through_ms` is how far the transcript has actually published. The
public view carries:

```json
{
  "coverage": {
    "transcribedMs": 34881994,
    "publishedThroughMs": 34881994,
    "audioMs": 34881994,
    "partial": false,
    "complete": true,
    "runStatus": "complete"
  }
}
```

- `transcribedMs` is the published-through edge (`published_through_ms`, never
  before the last cue shown). It is never the capture run's `audio_ms`.
- `audioMs` is `caption_run.audio_ms`: the audio that exists for the event.
- `complete` is true only when the capture run is `complete` and the published
  edge reaches at least 99.5% of `audioMs`. A running run is always `partial`,
  even if its newest cue is close to the live edge; a completed run whose
  transcript ends early is `partial` too.
- The panel always prints "Partial transcript - transcribed through HH:MM:SS ·
  N minutes transcribed · capture running" while partial, and the complete
  sentence only when the run completed.
- A `running` run with zero segments is `pending`; a `failed` run with zero
  segments is `failed`; a completed run with zero usable rows is `degraded`
  (storage/data problem), never "no proceedings".
- `not-available` is returned only when the capture store has **no run** for
  that event + date.

## 4. Session resolution

The live index (`parlvu_live_session`) still supplies venue, channel and
Hansard supersession when it has a row. The capture run supplies the player
page, media start, run status and coverage. If the live index has no row, the
page is built from `caption_run` alone, so a sitting with a completed transcript
renders even when it is not in today's list or discovery never captured it.

The official player link is validated two ways: the existing publications
allowlist first, then the canonical event path the capture service read
(`/Harmony/{en|fr}/PowerBrowser/PowerBrowserV2/{YYYYMMDD}/-1/{eventId}`) with
the event id and date checked against the run. A caption row cannot smuggle an
arbitrary ParlVu URL onto the surface.

## 5. Endpoints on the one public surface

All routes live on `civicsignal.chesterhillsolutions.ca` (the Home worker).
There is no second public host or page.

| Method | Path | Body |
|---|---|---|
| GET | `/{en\|fr}/parlvu/{sessionId}` | HTML transcript panel |
| GET | `/{en\|fr}/parlvu/{sessionId}/transcript.vtt?track={fl\|en\|fr}` | `text/vtt; charset=utf-8` |
| GET | `/{en\|fr}/parlvu/{sessionId}/transcript.json?track={fl\|en\|fr}` | `application/json; charset=utf-8` |

`track` selects the transcript language; the path language selects only the UI
copy. Default track: requested, then UI language, then Floor > English > French.

| State | VTT | JSON |
|---|---|---|
| `ready` | 200, VTT body | 200, transcript + `coverage` + `vttUrl` + `languages` |
| `pending` | 404, `X-CivicSignal-Captions: pending` | 404, `{ available: false, status: "pending" }` |
| `not-available` | 404, `X-CivicSignal-Captions: not-available` | 404, `{ available: false, status: "not-available" }` |
| `failed` | 503, `X-CivicSignal-Captions: failed` | 503 |
| `degraded` | 503, `X-CivicSignal-Captions: degraded` | 503, `{ reason: "storage" \| "empty" }` |

Ready responses are `public, max-age=60, stale-while-revalidate=300` with a
deterministic ETag over the run update time, published edge and cue count.
Unavailable responses are `no-store`. The endpoints never proxy media and never
return a stream, playlist or R2 key.

## 6. UI and accessibility

The panel shows the transcript with:

- Follow mode while live; a manual wheel/touch/arrow/page key pauses it, and
  only "Resume following" restores it. Auto-scroll never moves focus.
- Each segment is a keyboard-reachable link to the official player at
  `player_url#t=<start_ms/1000>`. No embed, no restream, no proxied media.
- A language toggle only when both `en` and `fr` runs exist.
- Coverage text (partial/complete, transcribed minutes, capture status) before
  the transcript, so a short transcript cannot look complete.
- The four supersession states and the Hansard source strip when the live index
  has superseded the sitting.
- Honest states for `not-available`, `pending`, `failed` and `degraded`; none
  of them says "no proceedings".

## 7. Retired v1 tables and migration 0018

Nothing wrote or read `parlvu_caption_track` / `parlvu_caption_segment` after
this switch. `migrations/0018_retire_parlvu_caption_read_tables.sql` records the
retirement. The tables are **left in place** rather than dropped:

- They are empty, so leaving them costs nothing.
- Dropping is irreversible and would break a rollback to the previous Home
  version that still read them.
- The corpus database's protected-copy schema pins do not need churn for an
  unused table.

A later cleanup can drop them once the previous Home version is out of the
rollback window. 0017 is not edited, so its applied migration hash and the
protected-schema assets stay valid.

## 8. Tests and deployment

```
bun test test/parlvu-captions.test.ts test/public-surface.test.ts
```

Tests cover: capture-run reads without playlist leakage, a session resolved from
`caption_run` with no live-index row, complete and partial coverage, generated
VTT validity and cue count, 200/404/503 endpoint states, language selection and
toggle, the canonical player-page validator, follow pause/resume, and the
retired 0017 tables.

Deployment is Home only, from `main`. The literal live check on the deployed
surface is recorded in the delivery receipt attached to the merge.

## 9. Open decisions

- O1/RIGHTS-2 (unchanged): the canonical player URL. The caption path accepts the
  exact event-page form the capture service read, with id/date checks; no query
  key is invented.
- Whether the official player honours `#t=`. If it does not, the link still
  opens the official player and the timestamp is displayed.
- Transcription/retention rights. The capture team's rights note governs; this
  surface stays `noindex` and unofficial.

## 10. Deployment record (2026-12-09)

- Home (`civicsignal-home`) deployed from `main`; Worker version
  `3497172d-a0ac-40a7-ba0f-92ab894f9a34`, code commit `2197037`.
- Live proof on `46265:2026-12-08`: page 200 with real coverage,
  `transcript.vtt?track=fl` 200 `text/vtt`, 3,242 cues, first cue
  `00:00:00.000`, last cue end `09:38:30.000`, monotonic and non-overlapping.
  The JSON reports `transcript 34,881,994 ms transcribed, complete`.
- A session with no capture run (`46229:2026-12-07`) still returns 404
  `not-available`.
- Receipt: `docs/evidence/2026-12-09/parlvu-captions-capture-store.json`.

## The sitting answer reads a different capture interface

The public transcript page above is built against the proposed
`parlvu_caption_track` / `parlvu_caption_segment` shape. The sitting answer
(`GET /api/parlvu/sitting/<date|today|yesterday>`, Home panel
`/workspaces/:id/live`) reads the capture worker's **actual** rows instead:
`caption_run` and `caption_segment` in the capture service's own
`CAPTIONS_DB` (`civicsignal-stage-parlvu-captions`). That interface is
documented in [07-sitting-answer.md](07-sitting-answer.md).

They are not the same seam. The capture worker writes `caption_run` /
`caption_segment`; the public transcript page's proposed track/segment tables
are not written by that worker today. The sitting answer is therefore the
surface that can render a session with a real caption run even when the
public-caption proposal's tables are empty.
