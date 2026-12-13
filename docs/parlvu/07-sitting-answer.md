# ParlVu sitting answer: capture-service read contract

| | |
|---|---|
| Status | Read contract against the caption capture service. The capture team owns the writer and the schema. |
| Capture schema | services/parlvu-captions/migrations/0001_captions.sql (capture branch, 2026-12-09; not on main yet) |
| Read implementation | src/parlvu/sitting.server.ts, src/parlvu/answer.ts, src/routes/parlvu.ts |
| Surface | GET /api/parlvu/sitting/<YYYY-MM-DD|today|yesterday> and the Home panel in services/home/app/routes/workspace-live.tsx |
| Date | 2026-12-09 |

This document records the exact read interface the sitting answer uses. It does
not add a table and it does not change the capture service's schema. The public
caption page's proposed `parlvu_caption_track`/`parlvu_caption_segment` shape in
[06-captions.md](06-captions.md) is a different seam; the sitting answer reads
the capture worker's actual `caption_run`/`caption_segment` rows instead. The capture
service writes `caption_run` and `caption_segment` in its own D1 database
(`CAPTIONS_DB`, `civicsignal-stage-parlvu-captions`); the API worker binds that
database read-only.

If the capture team changes a column this document names, change this document
and `src/parlvu/sitting.server.ts` together. Do not add a second transcript
table in the corpus database.

## 1. What the answer reads

### `caption_run`

One row per event + date + track. The answer reads:

| Column | Use |
|---|---|
| `id` | Run identity; `caption_segment.run_id`. |
| `content_entity_id`, `event_date`, `title` | Match the ParlVu event and identify the chamber sitting. |
| `track` | Floor / English / French. The answer prefers `fl`, then `en`, then `fr`. |
| `mode` | `live` anchors on `media_start_at`; `backfill` (including a 1x replay) anchors on the first published segment. |
| `status` | `failed` is surfaced as captions stopped; `complete` never overrides an adjourned sitting by itself. |
| `player_url` | The official player link, used when discovery has no row and the sitting is identified from capture metadata. |
| `media_start_at` | Player 0 in America/Toronto wall time. |
| `pre_roll_ms` | Recorded, not re-applied: `caption_segment.start_ms` is already player time. |
| `published_through_ms` | The live edge on the player clock. |
| `audio_ms` | Audio total for the run; the public transcript's `coverage.audioMs`, never the transcribed edge. |
| `speech_ms`, `segments` | Diagnostics only. |
| `first_published_at`, `updated_at`, `ended_at` | Provenance; `ended_at` is not treated as the House adjourning. |

### `caption_segment`

One row per published media sequence. The answer reads `sequence`, `start_ms`,
`end_ms`, `language`, `text`, `avg_logprob`, `no_speech_prob` and `published_at`.

- `text` is the capture row's ASR output served unedited. It may contain errors
  and is not a quotation. No summary, paraphrase or generated sentence is added.
- `sequence` is the passage identity (`run:track:sequence`), so a passage that
  appears in two snapshots has the same id, text and timestamps.
- `published_at` is the freshness signal. A segment that was written 120
  seconds ago is not live.
- `avg_logprob` and `no_speech_prob` become the confidence flag only; they never
  change the text.

### Tables deliberately not read

`caption_observed` and `caption_asr_claim` are capture internals. The answer
never reads the R2 VTT or manifest either; the passages are in D1, and a private
R2 object is not a citation surface.

### Discovery for the requested date

The answer refreshes discovery for the requested date, not only today, so
`yesterday` can resolve a sitting the publisher has already archived. If
discovery has no row but a caption run exists, the answer identifies the
sitting from the capture run's own metadata (event id, title, date and player
URL). Nothing is invented: the row exists in the capture service.

A running or failed capture run stays `live` in the state machine so fresh
segments read live and a stop reads `captions-stalled`; a complete run reads as
adjourned. `coverage.complete` is never true when the actual end of the
sitting is unknown, unless the capture run itself completed its playlist.

## 2. Live semantics

| Signal | Rule |
|---|---|
| Anchor, `mode = live` | Player 0 is `caption_run.media_start_at`; expected live edge is `now - media_start_at`. |
| Anchor, `mode = backfill` | The first segment's `start_ms` and `published_at`; this makes a 1x replay report its own lag, not the original sitting's. |
| `liveEdge` | `published_through_ms`, or the newest segment's `end_ms` when the run has not updated the column. |
| `behindSeconds` | `max(0, floor((expected - liveEdge) / 1000))`. |
| `live` | Newest `caption_segment.published_at` is at most 120 seconds old, the sitting is not adjourned, and the run is not `failed`. |
| `starting` | The publisher says live, the run exists, no segment yet, and the sitting began less than 180 seconds ago. |
| `captions-stalled` | No fresh segment for 120 seconds, or `caption_run.status = 'failed'`, while the sitting is not ended. The UI prints "captions stopped updating at HH:MM (last seen HH:MM)". |
| Never live | A stale publisher page signal, a stale capture, or an adjourned sitting is never shown live. |
| Unavailable | If `CAPTIONS_DB` is missing or unreadable, the state is `unknown` and no passages are shown; the notice says caption storage is unavailable. |
| `ended-awaiting-hansard` | The live session is adjourned or has an actual end, and Hansard has not superseded it. |
| `hansard-published` | The existing 0016 supersession marks the sitting and a Hansard edition exists. |

A 304 must not hide a live-to-stale transition. The ETag includes a one-minute
time bucket for today, so an idle answer is revalidated at most once a minute
even when no row changes.

## 3. Coverage is never rounded up

`coverage` reports `transcribedMs`, `audioMs`, `transcribedSeconds`,
`transcribedMinutes`, `audioSeconds`, `audioMinutes`, `percent`, `partial` and
`complete`.

- `transcribedMs` is the live edge (`published_through_ms`, or the newest
  segment's end). It is how far the transcript actually reaches, never
  `caption_run.audio_ms`.
- `audioMs` is the sitting audio so far: the wall-clock live position while
  live, the actual end when ended, less the sitting start on the player clock.
- `percent` is `transcribedMs / audioMs`, clamped to 0..1.
- `complete` is true only when the sitting has ended, the audio end is known,
  and at least 99.5% of the audio is covered. A live answer is never complete.
- `partial` is `!complete`.
- The UI prints "transcribed to HH:MM:SS, N seconds behind live" while live and
  "X of Y minutes of audio" with an explicit "partial transcript" label.

## 4. Ranking and the no-claim rule

Highlights are unedited `caption_segment` rows. Every passage carries its
session, `start_ms`/`end_ms`, both clocks and a player seek link.

The deterministic order is:

1. Chamber sessions only (the non-chamber fallback uses exact event ids, never
   a guessed committee). The main `HoC Sitting No. N` event is the answer's
   sitting; the separate `Question Period for HoC Sitting No. N` event only
   supplies the window.
2. Question Period bonus: the publisher lists Question Period as its own
   event, so that event's actual start and end (mapped onto the sitting's
   player clock) is the window. Only when it is absent does the 15-75 minute
   heuristic stand in. A passage in the window scores +6.
3. Substance: length bands, a question mark, and a substantive-vocabulary hit.
4. Procedural chatter: short procedural-only phrases score -6 and usually fall
   out; segments under 20 characters never enter.
5. Dedupe: normalized text equality, containment for texts of 60+ characters,
   or 92% token Jaccard overlap; the higher-ranked copy wins.
6. Ties break on earlier `start_ms`, then `sequence`. The list is capped at 8.

Because the id is run:track:sequence, a passage that appears in two snapshots
carries the same id, text and timestamps. The capture service's append-only rule
is what makes this true; the answer does not rewrite a row.

If there are no passages, `highlights` is empty and the answer says so. It never
fills the gap with a sentence that is not backed by a row.

## 5. Machine-transcript labelling (measured WER)

The sitting-181 backfill measured **10.1% WER on English** and **10.5% on French**
on clean chamber audio. A 10% error rate means the text is not verbatim speech,
so the answer and the panel must not present it as an exact quote.

- Every ParlVu highlight carries `transcript: 'asr'`. The panel labels it
  **"Machine transcript - may contain errors"** and renders it as body text,
  not a blockquote. A low-confidence passage is labelled
  **"Low-confidence machine transcript - may contain errors"**; an unreported
  confidence says so. Low confidence is marked, not hidden.
- Confidence adjusts order, not eligibility: high +1, medium 0, low -2,
  unknown -1. Length contributes at most +2, so a long low-confidence passage
  does not outrank a comparable high-confidence one, and neither is removed
  merely for its confidence.
- A Hansard highlight carries `transcript: 'official'`, the citation, the
  **"Official record"** source and **"Official Hansard text - official record"**
  label, and quote styling. The machine label is absent. There is no ambiguity
  about which text is authoritative.

## 6. Hansard handoff

The answer reuses 0016's supersession: `markParlvuSupersessions` runs before the
read. A published edition switches `state` to `hansard-published`,
`record.authority` to `hansard`, and `record.citationUrl` to the edition URL.
Highlights then come from `hansard_speeches` for that sitting date, with the
speaker and the official citation. Before that, the record is `parlvu-only` and
the response carries the "ParlVu is the only record so far" notice.

## 7. Transport

```
GET /api/parlvu/sitting/2026-12-09
GET /api/parlvu/sitting/today
GET /api/parlvu/sitting/yesterday
  ?track=fl|en|fr      optional track
  ?wait=0..25          optional bounded long-poll, today only
If-None-Match: <etag>
```

- **ETag** is a weak SHA-256 over the date, session state, caption-run progress,
  segment count, last published time, live edge, text length and (today) the
  minute bucket. It excludes `checkedAt` and `behindSeconds`; those are derived.
- **304** when `If-None-Match` matches, with the ETag and checked-at header.
- **Long-poll** (`wait=25`): re-reads the cheap version key once a second and
  returns 200 as soon as it changes, or 304 at the bound. It never runs ASR and
  never rebuilds the answer until something changed.
- **Cache-Control** is `private, no-cache, max-age=0, must-revalidate`; the
  response is per-workspace and must revalidate.
- Home proxies the endpoint through the workspace service binding
  (`/workspaces/:id/live/answer`) so the browser never holds the API key.

## 8. Out of scope

- No media storage, proxying, clipping or re-hosting.
- No speaker diarization; `speaker` is null for ParlVu passages.
- No translation of transcript text. The other official track is the
  alternative.
- No generated summary in v1. If one is added later, every sentence must cite
  a returned passage timestamp.
