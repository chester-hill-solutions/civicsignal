# ParlVu captions and speech-to-text

Status: **live capture, staged.** One implementation in
`services/parlvu-captions/` serves a backfill and a live tail. It writes where
the surface team reads; it serves no transcript itself. The read contract is
[06-captions.md](06-captions.md); this document is the writer's contract.

Scope: **speech-to-text (STT) only.** Text-to-speech is out of scope.

## 1. Transport finding (verified 2026-12-09)

| Fact | Evidence |
| --- | --- |
| Live and archive playback are plain HLS. The audio-only stream is an ADTS AAC (`media_N.aac`, 48 kHz mono, ~64 kbps, 10 s segments). | Player page `availableStreams`; `GET` of the archive chunklist and one segment, 2026-12-09. |
| No token, signature, cookie or DRM is needed. The stream URL is stable and the CDN answers `access-control-allow-origin: *`. | Segment response headers. |
| The stream URL from the page is a **master** playlist that points at `chunklist.m3u8?audioindex=0`; the capture follows one level. | 106-byte master body. |
| A 30 s **pre-roll** precedes the event clock (`PreRoll: 30.0`). Player 0 = `mediaStartTime`, so source time is shifted by the pre-roll. | Event 46203: `mediaStartTime 10:00:34`, ASR of source 30 s = Hansard's opening words. |
| Three audio tracks per event: `fl` (floor, original speech), `en` (English interpretation), `fr` (French interpretation). | `settings.ceLanguages`; a French floor passage read from the `en` track comes back in English. |
| Publisher policy blocks automated archiving: `robots.txt` is `Disallow: /`, and media segments carry `x-robots-tag: noarchive, noindex, nofollow`. | Fetched 2026-12-09. |

The protocol is not the blocker. The publisher's terms and robots signals are
the open gate (section 7).

## 2. Pipeline

```
player page -> parsePlayerPage (src/parlvu/parse.ts)
  -> audio-only stream for the track (fl|en|fr)
  -> master playlist -> chunklist.m3u8
  -> planCapture: sequence numbers + EXTINF -> source ms -> player ms
  -> fetch 10 s AAC bytes -> SHA-256 -> ASR claim (D1) -> Workers AI Whisper
  -> R2 audio + R2 transcript (content-addressed)
  -> D1 caption_segment (append-only)
  -> VTT + manifest in R2
```

No demux and no transcode: Workers AI accepts the raw AAC segment bytes.
`ffmpeg.wasm` was rejected: the 25–32 MB core cannot fit the 10 MB compressed
Worker limit, its threaded path needs `SharedArrayBuffer` which Workers does not
provide, and inside a container it is strictly worse than native ffmpeg. There
is no container in this path.

### ASR seam

`services/parlvu-captions/provider.ts` defines `AsrProvider` (`id`,
`transcribe(bytes) -> { text, language, utterances, speechSec, neurons }`).
Capture, storage and the surface depend on the interface only. Workers AI is
the implemented provider; adding Cohere is one function, not a capture change.

## 3. Storage contract

Dedicated D1 database `civicsignal-stage-parlvu-captions` (binding
`CAPTIONS_DB`). It is deliberately not the corpus database: caption volume,
retention and deletion are independent, and the corpus restore pins stay
untouched.

### `caption_run` — one row per event + track

| Column | Meaning |
| --- | --- |
| `id` | `{contentEntityId}:{eventDate}:{track}` |
| `content_entity_id`, `event_date`, `title`, `track` (`fl`/`en`/`fr`), `mode` (`backfill`/`live`) | identity |
| `player_url`, `playlist_url`, `media_start_at`, `pre_roll_ms` | source and the alignment anchor |
| `model` | ASR model id at capture time |
| `status` | `pending` / `running` / `complete` / `failed` |
| `last_sequence`, `last_source_end_ms` | resume point; never move backwards |
| `audio_ms`, `speech_ms` | submitted audio vs speech after the model's VAD |
| `segments`, `asr_calls`, `neurons` | coverage and cost accounting |
| `published_through_ms`, `first_published_at` | partiality and latency |
| `vtt_key`, `manifest_key` | R2 objects |
| `last_error`, `updated_at`, `ended_at` | failure surface |

### `caption_segment` — append-only cues

`run_id`, `sequence` (UNIQUE with run), `source_start_ms`, `source_end_ms`,
`start_ms`, `end_ms` (**player timeline**, `mediaStartTime`-relative),
`language` (`en`/`fr`/`und`), `text`, `audio_sha256`, `model`, `avg_logprob`,
`no_speech_prob`, `utterances_json`, `observed_at`, `published_at`.

A reader that wants "what happened" orders by `start_ms`, joins `caption_run`
for title/track/status, and computes partiality from
`published_through_ms`. Latency per segment is `published_at - observed_at`.

### R2 keys (bucket `civicsignal-corpus`)

| Key | Body |
| --- | --- |
| `parlvu-captions/v1/audio/<sha256>.aac` | exact segment bytes |
| `parlvu-captions/v1/asr/<model-slug>/<sha256>.json` | full ASR result for those bytes |
| `parlvu-captions/v1/vtt/<eventId>/<track>.vtt` | WebVTT, rewritten atomically each batch |
| `parlvu-captions/v1/manifest/<eventId>/<track>.json` | coverage, model, partiality |

The ASR claim table (`caption_asr_claim`) makes a transcript a global
content-addressed resource: the same bytes are transcribed once per model, even
across events or a re-run. A `claimed` row is a 120 s lease; a stale lease is
taken over, so a crash cannot lose audio.

### Retention of transcript text

Machine transcript text is kept for **72 hours** after a run's retention point
and then pruned by `services/parlvu-captions/retention.ts`. The window is the
constant `TRANSCRIPT_TTL_HOURS = 72`, overridable with
`PARLVU_TRANSCRIPT_TTL_HOURS`; the value is read once per invocation, never
inside a query.

| Kept | Pruned after 72 h |
| --- | --- |
| `caption_run` rows (metadata, coverage, cost) | `caption_segment` rows, in bounded batches |
| `parlvu-captions/v1/audio/<sha256>.aac` (publisher bytes) | `parlvu-captions/v1/asr/<model>/<sha256>.json` once no surviving segment references that audio hash + model |
| `parlvu-captions/v1/manifest/<eventId>/<track>.json` | `parlvu-captions/v1/vtt/<eventId>/<track>.vtt`; the run's `vtt_key` is set to NULL |
| `caption_observed` latency rows | the `caption_asr_claim` row for a pruned ASR object |

The retention point is `ended_at ?? updated_at`: 72 h after the sitting ended,
or 72 h after its last update for a run that never recorded an end. The prune is
idempotent and bounded (one batch per run per invocation), runs at the top of
every cron tick and at capture start, and never throws into the cron path. Clip
excerpts, clip metadata and citations live in the Home auth database, so the
prune cannot reach them.

### WebVTT

```
WEBVTT

NOTE ParlVu Floor - machine transcription, en - unofficial, not the record
NOTE Event: HoC Sitting No. 181

00:00:00.000 --> 00:00:04.120
Madam Speaker, ...
```

Cue times are player milliseconds: `source - pre_roll`. Cues are clamped to
their segment and never overlap. The NOTE line is part of the contract: the
file must never read as the official record.

## 4. Alignment and drift

- `planCapture` places segments from `EXTINF` durations and the stored anchor;
  it never replans a published sequence.
- Measured on 90 consecutive segments (15 min) of sitting 179: summed
  per-segment durations 899.846 s against a nominal 900 s, **−0.154 s** drift
  (0.017%). Extrapolated to a 3.5 h sitting: ~2 s.
- The 30 s pre-roll is excluded, not published: source 0–30 s is not an event.
- A cue links to the official player at
  `player_url#t=<start_ms/1000>`; the measured drift is well inside one cue.

## 5. Live edge

- Polls the playlist every 10 s; only newly listed sequences are planned.
- A segment is transcribed only when `source_end <= live_edge - 15 s`, so a
  segment still being written at the live edge is never taken half-formed.
- Forward only: `last_sequence` advances; a restart resumes at the next
  sequence with no gap and no duplicate.
- End of sitting: the page is consulted before the playlist once the empty tail
  reaches 5 segments or a minute passes without new segments. The run ends when
  the page says Adjourned **and** the last real caption is at least 120 s old;
  a recess keeps the page live, so it cannot end a run. The 20:45 Toronto bound
  is the backstop. Measured on sitting 182: longest empty run during the sitting
  4 segments, after adjournment 821; six segments is 50% above the in-sitting
  maximum.
- Empty ASR output is not stored: no caption row, no `published_through`
  movement, no cue. The ASR JSON stays in R2; the sequence advances.
- Partiality is first class: `published_through_ms` and `updated_at` are on the
  run, and the manifest exposes `status`. A reader must show "transcribed up to
  HH:MM:SS, N seconds behind live", never an empty or complete-looking
  transcript.

## 6. Scheduling (owner-side)

`services/parlvu-captions` has its own cron. Weekday UTC expressions cover the
sitting band; the worker re-checks **08:30–20:30 America/Toronto** and does no
network work outside it. Discovery reads the ParlVu list API and falls back to
the home page (on 2026-12-09 the list answered `{"Weeks":[]}` while the home
page carried the day's sittings). Order: chamber, Question Period, committees,
capped by `CAPTIONS_MAX_LIVE` (6). Instance ids are stable per event + day; a
pre-stream failure retries in a 5-minute bucket, so the next tick after the
stream appears starts capture without spawning an instance every tick.

This is deliberately **not** registered in `services/pipeline-control`: that
control plane models corpus refresh pipelines, and this team was told not to
change it. The equivalent here is the service's own gated cron, with the same
properties (sitting days only, bounded window, idempotent, resumable).

The worker also has a bearer-gated ops endpoint (`POST /capture`,
`POST /capture-day`, `GET /coverage`) using `CAPTIONS_TRIGGER`. It is plumbing
for a backfill or an incident, not a product surface: it returns run metadata,
never transcript text. The surface team owns the read API.

## 7. Rights note

A machine transcript is a **derivative of the publisher's stream**. The
Speaker's Permission allows accurate, unofficial, non-commercial reproduction
and reserves parliamentary privilege; it does not address transcription,
retention or distribution, and `robots.txt`/`x-robots-tag: noarchive` signal
that the publisher does not authorise automated archiving
(`docs/parlvu/02-rights-terms.md`).

Assumption relied on for this staged capture: public proceedings, internal
workspace use, attribution to the House of Commons with a link to the official
player, marked unofficial, no redistribution beyond the workspace, and deleted
with the retention window. **Unresolved:** written authorization for automated
ingest and transcription, the commercial-purpose classification, whether the
72-hour transcript window (section 3) is the right one, and whether stored audio
may be kept at all. The surface must not
ship until those are decided. This is not a legal conclusion.

## 8. Provider comparison (STT)

| | Workers AI `@cf/openai/whisper-large-v3-turbo` | Cohere `cohere-transcribe-2.0` |
| --- | --- | --- |
| Price | $0.000513/audio minute (model list, 2026-12-09) | Cohere API: free, rate-limited trial; **no published production rate**. OpenRouter: $0.000025/s ($0.09/h) for 2.0; $0.00000833/s (~$0.03/h) for Nano. The quoted $0.000008/s is the Nano route. |
| Format | raw AAC segment bytes accepted | multipart flac/mp3/mpeg/mpga/ogg/wav only; ≤25 MB |
| Live fit | per-segment call, p50 ~3 s | batch file upload; no streaming/segment endpoint; needs transcode |
| Dependency | platform already in use | new vendor, key, US-hosted API |
| Cost for a 5 h sitting | ~$0.15 | ~$0.144 (Nano) — within a few percent |

Verified: the model exists (released 2026-12-07), is Apache-2.0, covers English
and French, and returns word timestamps. It is **not** cheaper in a way that
matters, and it loses on the live edge because raw HLS AAC would need a
transcoder before upload. No Cohere key exists in this environment, so no
same-audio benchmark was possible; the capture path does not depend on it.
Decision: keep Workers AI, behind `AsrProvider`.

## 9. Silence gate

Measured over 55 min of sitting 179 audio: at a −35 dB / 0.5 s threshold,
~7.5% of audio is silence, but **0 of 332 ten-second segments** is silent
(minimum mean volume −38.5 dB). A per-segment energy gate therefore saves at
most ~1% of segments. `vad_filter: true` removes silence from the transcript
but **does not change billing**: a silent segment still billed 7.76 neurons
(the same as a speech segment). A real pre-ASR gate would need an AAC decoder
in the Worker (no WebCodecs) and would save ~$0.006 per sitting-hour. Not
built; recorded rather than guessed.

## 10. Consumer quickstart

```sql
SELECT s.start_ms, s.end_ms, s.language, s.text
FROM caption_segment s
WHERE s.run_id = '46265:2026-12-08:fl'
ORDER BY s.sequence;

SELECT published_through_ms, updated_at, status FROM caption_run
WHERE id = '46265:2026-12-08:fl';
```

VTT: `GET` the `vtt_key` named on the run. Partiality: compare
`published_through_ms` with now and with `media_start_at + pre_roll_ms`.