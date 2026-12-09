# ParlVu captions - storage contract and public read surface

| | |
|---|---|
| Status | **Proposal for the capture team.** No capture-side doc existed in the repo at 2026-12-09, so this document defines the interface the consumer builds against. Capture should implement this shape or propose a change here; the consumer must not grow a second shape. |
| Scope | Read side + UI on the single public surface (`https://civicsignal.chesterhillsolutions.ca`, worker `civicsignal-home`). No media, no playlist URLs, no restreaming. |
| Code | `src/parlvu/captions.ts` (client-safe), `src/parlvu/captions.server.ts` (D1/R2 reads), `services/home/app/routes/parlvu-public*.tsx`, `services/home/app/parlvu-transcript.tsx` |
| Migration | `migrations/0017_parlvu_captions.sql` |
| R2 bucket | `civicsignal-parlvu-captions`, binding `PARLVU_CAPTIONS` on Home |

## 1. Why this exists

The live surface promises a running transcript while a sitting is live and a
readable transcript until Hansard publishes the official record. That promise
needs two teams to agree on one storage shape: capture writes, Home reads. This
document is the seam. It is deliberately narrow - tracks, segment times, text
and two R2 objects - so neither team can drift into a second representation.

Official-record rule (unchanged from [04](04-architecture-and-slices.md) L8):
a machine transcript is **never** the official record. Hansard or the
committee transcript is. The surface always labels a transcript as unofficial,
and once Hansard exists the panel switches to the official text.

Rights and flag posture are unchanged from [05-live-operations.md](05-live-operations.md): the
metadata-only live layer is enabled on the single surface (`PARLVU_PREVIEW=on`
for the Home and API Workers), and no media is fetched or re-served. This
caption read surface is gated by data availability alone: with no published
track it says so honestly, and it has no separate feature flag to drift.

## 2. D1: the caption index

Capture writes one row per session and language.

```sql
CREATE TABLE parlvu_caption_track (
  id             TEXT PRIMARY KEY,
  session_id     TEXT NOT NULL,        -- parlvu_live_session.id: "{content_entity_id}:{event_date}"
  language       TEXT NOT NULL,        -- 'en' | 'fr' | 'fl'  (fl = Floor / original speech)
  status         TEXT NOT NULL,        -- 'pending' | 'streaming' | 'complete' | 'failed'
  source         TEXT NOT NULL,        -- 'asr' | 'publisher'
  model          TEXT,
  model_version  TEXT,
  transcript_key TEXT,                 -- optional R2 override; default key below
  vtt_key        TEXT,                 -- optional R2 override; default key below
  started_at     INTEGER,              -- epoch ms
  completed_at   INTEGER,              -- epoch ms
  updated_at     INTEGER NOT NULL,     -- epoch ms; cache/ETag input
  UNIQUE (session_id, language)
);
```

The track row is the availability signal. `complete` is the only status whose
transcript is served; `pending`/`streaming` mean "not ready yet"; `failed`
means capture gave up and the UI says so rather than pretending silence was
proceedings.

Segments are the timed text:

```sql
CREATE TABLE parlvu_caption_segment (
  id         TEXT PRIMARY KEY,
  session_id TEXT NOT NULL,
  language   TEXT NOT NULL,
  seq        INTEGER NOT NULL,
  start_ms   INTEGER NOT NULL,         -- 0 = mediaStartTime on the official player timeline
  end_ms     INTEGER NOT NULL,
  text       TEXT NOT NULL,
  confidence REAL,
  created_at INTEGER NOT NULL,
  UNIQUE (session_id, language, seq)
);
```

Rules capture must hold, and the reader enforces defensively:

- Times are integer milliseconds on the **official player timeline**, the same
  clock the player shows. A segment starting at 90 000 ms is 1:30 into the
  media, not 1:30 after the capture job started.
- `end_ms > start_ms`; a zero-length segment is invalid.
- Segments are ordered by `start_ms` and do not overlap. If capture writes an
  overlap, the reader truncates the later cue's start to the previous cue's end
  (never invents a gap and never reorders text) before serving WebVTT. The
  server-side health check below catches it first.
- `text` is plain text. No HTML, no cue timing syntax, no `-->`.
- `fl` is the Floor track: original speech, the best alignment source for
  Hansard. `en`/`fr` are the interpretation tracks and drive the language
  toggle when both exist.

The track does not foreign-key to `parlvu_live_session`: a caption may outlive
a pruned live row and remains readable as its own record.

## 3. R2: transcript and VTT objects

Bucket `civicsignal-parlvu-captions` (binding `PARLVU_CAPTIONS`). Capture
writes both objects atomically with the track row reaching `complete`.

Default keys (a row may override with `transcript_key` / `vtt_key`):

```
parlvu/captions/v1/{sessionId}/{language}/transcript.json
parlvu/captions/v1/{sessionId}/{language}/transcript.vtt
```

`sessionId` is the colon form (`46229:2026-12-07`); the colon is a legal R2 key
character.

`transcript.json`:

```json
{
  "schemaVersion": 1,
  "sessionId": "46229:2026-12-07",
  "language": "en",
  "source": "asr",
  "status": "complete",
  "generatedAt": 1765293600000,
  "segments": [
    { "startMs": 0, "endMs": 4200, "text": "the ability to buy equity stakes" }
  ]
}
```

`transcript.vtt` is a WebVTT document with cue times in the same milliseconds.
The reader accepts a stored VTT only if it validates (signature, monotonic
start, `end > start`, no overlap); otherwise it regenerates a valid document
from the D1 segments. This is the guarantee behind the endpoint: a malformed
stored object cannot reach a player.

## 4. Read endpoints on the one public surface

All routes live on `civicsignal.chesterhillsolutions.ca` (the Home worker).
There is no second public host or page.

| Method | Path | Body |
|---|---|---|
| GET | `/{en\|fr}/parlvu/{sessionId}` | HTML transcript panel |
| GET | `/{en\|fr}/parlvu/{sessionId}/transcript.vtt?track={language}` | `text/vtt; charset=utf-8` |
| GET | `/{en\|fr}/parlvu/{sessionId}/transcript.json?track={language}` | `application/json; charset=utf-8` |

`track` selects the transcript language. The path language selects only the
UI copy; they are independent, matching the source rule in
[01](01-source-mechanics.md) §(d). Default track: requested `?track=`, else the
UI language if a track exists, else `en`, then `fr`, then `fl`.

Status mapping:

| State | VTT | JSON |
|---|---|---|
| `ready` | 200, VTT body | 200, transcript document + `vttUrl` + `languages` |
| `pending` / `streaming` | 404, `X-CivicSignal-Captions: pending` | 404, `{ available: false, status: "pending", segments: [] }` |
| `not-available` | 404, `X-CivicSignal-Captions: not-available` | 404, `{ available: false, status: "not-available", segments: [] }` |
| `failed` | 503, `X-CivicSignal-Captions: failed` | 503, `{ available: false, status: "failed" }` |
| `degraded` | 503, `X-CivicSignal-Captions: degraded` | 503, `{ available: false, status: "degraded", reason }` |

Caching: a ready response is `public, max-age=60, stale-while-revalidate=300`
with a deterministic `ETag` built from the track `updated_at` and
`generatedAt`; an unavailable response is `no-store` so a transcript appears
as soon as capture writes it. The endpoint never proxies media bytes and never
returns a stream or playlist URL.

## 5. UI states the data must support

The panel distinguishes all of these; none of them may be collapsed into
"no proceedings":

| State | Copy (EN) | Meaning |
|---|---|---|
| `not-available` | "Transcript not available yet." | No track has been written for this session. The official player is still the record for playback. |
| `pending` | "The transcript is being prepared." | A track exists; capture is still working. |
| `failed` | "The transcript could not be produced for this session." | Capture gave up. |
| `degraded` | "The transcript is temporarily unavailable." | Storage read failed; retry later. |
| `ready` | the transcript | Segments with timestamps, marked unofficial. |

When Hansard has published the sitting (`session.hansard !== null`), the panel
shows the official record link and the existing source strip
("Hansard published <date> - official record") instead of the machine
transcript. The ParlVu transcript stays available below, clearly secondary.

Panel behaviour:

- **Follow**: while live, the active segment tracks the session clock and
  scrolls into view. A manual wheel, touch, arrow or page key pauses following;
  a visible "Resume following" control restores it. Auto-scroll never moves
  focus.
- **Jump**: every segment is a keyboard-reachable link to the official ParlVu
  player with `#t=<seconds>` (a media-fragment hint; the player owns seeking).
  No embed, no restream, no proxied media. The UI says the player owns playback.
- **Language**: a toggle appears only when both `en` and `fr` tracks exist;
  it changes `?track=` without changing the UI language.
- **Accessibility**: segments are an ordered list; the active one is
  `aria-current="true"`; contrast meets the product palette's AA pairs; the
  transcript region is labelled and has a visible focus style.

## 6. Health and validation

```
bun test test/parlvu-captions.test.ts
```

Covers: VTT signature, monotonic cues, no overlap, overlap truncation, JSON
round-trip, missing track vs missing table, stored-VTT fallback, language
selection/toggle, follow pause/resume. The migration is applied by
`test/helpers/d1.ts` with every other migration.

Before a capture deploy, run the same checks against its real output: the VTT
must validate, cue count must equal segment count, and every `endMs` must be
greater than its `startMs`.

## 7. Open decisions

- O1/RIGHTS-2 (unchanged): the canonical official player URL. Segment links use
  the validated player URL plus a fragment; the allowlist is untouched.
- Whether the official player honours `#t=`. If it does not, the link still
  opens the official player and the timestamp is displayed; we do not invent a
  query key or add an embed.
- Transcription/retention terms are not addressed by the published ParlVu terms
  ([02](02-rights-terms.md) §(c)); this surface ships with that caveat and
  `noindex` until rights review closes it.

## 8. Deployment record (2026-12-09)

- Home (`civicsignal-home`) deployed on the single public surface; Worker
  version `5e146cd8-9e4e-4ee0-a1fd-054f6379418b` from code commit `e0fab6c` on
  `feat/parlvu-captions-consumer`, rebased onto the metadata-only live layer
  and the single-surface closure, then merged to `main` on 2026-12-09. `PARLVU_PREVIEW` is `on` for that layer, as it already was
  in the deployed task branch.
- D1 migration `0017_parlvu_captions.sql` applied to `civicsignal`
  (`8056b1a0-f858-4f89-a332-91f7f350eb7b`); R2 bucket
  `civicsignal-parlvu-captions` created and bound as `PARLVU_CAPTIONS`.
- No capture output exists yet, so the live surface reports the honest empty
  state. Probed 2026-12-09 16:11 UTC:

| Request | Result |
|---|---|
| `GET /en/parlvu/46229:2026-12-07` | 200 HTML, `Cache-Control: public, max-age=30`, `X-Robots-Tag: noindex`, "Transcript not available yet" and "not in the live index" |
| `GET /en/parlvu/46229:2026-12-07/transcript.vtt?track=en` | 404 `text/plain`, `X-CivicSignal-Captions: not-available`, `Cache-Control: no-store` |
| `GET /en/parlvu/46229:2026-12-07/transcript.json?track=en` | 404 JSON `{"available":false,"status":"not-available","segments":[]}` |

The page and both endpoints stay on `civicsignal.chesterhillsolutions.ca`;
there is no second public host or endpoint. When capture writes a complete
track, the same requests become 200 with `text/vtt` and the timed transcript,
and the page renders the panel instead of the empty state.
