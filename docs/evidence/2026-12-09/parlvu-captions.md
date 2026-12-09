# ParlVu captions - sitting 181 and live capture

Date: 2026-12-09. Capture worker `civicsignal-stage-parlvu-captions`
(version `029a8e6a-bf5d-4000-ab6b-05cb36c16d8a`, later revisions noted below).
D1 `civicsignal-stage-parlvu-captions` (`5c297eb4-6750-46b1-b67f-f0bec378ca74`).
R2 `civicsignal-corpus`, prefix `parlvu-captions/v1/`.

This receipt is about **speech-to-text (STT)**. Text-to-speech is out of scope.

## 1. Transport finding (verified, 2026-12-09)

| Question | Answer | Evidence |
| --- | --- | --- |
| HLS or DASH? | HLS. Audio-only stream is ADTS AAC, 48 kHz mono, ~64 kbps, 10 s segments. | Archive chunklist + `media_0.aac` (83,216 bytes, `audio/x-aac`, `MPEG ADTS, AAC, v4 LC`). |
| Token, signature or DRM? | None. No query signature, no cookie, no `Authorization`. The CDN answers `access-control-allow-origin: *`. | Segment response headers, 2026-12-09. |
| Master or media playlist? | The page gives a **master** (106 bytes) pointing at `chunklist.m3u8?audioindex=0`. The capture follows one level. | `GET` of the stream URL. |
| Pre-roll? | Yes, 30 s. Player 0 = `mediaStartTime`, so source time is shifted by the pre-roll. Verified against Hansard's opening words. | 46203: source 30 s = "Orders of the Day ... report stage of Bill C-40"; Hansard starts there. |
| Language tracks? | Three audio-only tracks: `fl` floor, `en` English interpretation, `fr` French interpretation. A French floor passage read from the `en` track comes back in English. | `settings.ceLanguages`; `en` track ASR of the 166 s French passage. |
| Publisher policy? | `robots.txt` is `User-agent: *` / `Disallow: /`; media segments return `x-robots-tag: noarchive, noindex, nofollow`. | `GET robots.txt`, segment headers. |

Conclusion: **the audio is plain HLS and technically obtainable without
bypassing anything** - no DRM, no token, no geo block, no authentication. What
remains is a rights/terms decision, not a technical one (section 9).

## 2. Sitting 181 (2026-12-08) - full-day coverage

ParlVu resolves 2026-12-08 to **13** events with usable audio (the chamber, a
separate Question Period event, and 11 committees). All 13 were captured,
floor track (`fl`), backfill mode.

| Event | Session | Audio min | Transcribed min | Coverage | Segments | Cost (USD) |
| --- | --- | ---: | ---: | ---: | ---: | ---: |
| 46265 | HoC Sitting No. 181 | 581.9 | 581.4 | 99.9% | 3,489 | $0.298 |
| 46332 | Question Period for HoC Sitting No. 181 | 71.4 | 70.9 | 99.3% | 426 | $0.036 |
| 46292 | CHPC Meeting No. 59 | 237.6 | 237.1 | 99.8% | 1,423 | $0.122 |
| 46306 | HUMA Meeting No. 61 | 163.1 | 162.6 | 99.7% | 976 | $0.083 |
| 46308 | CIMM Meeting No. 52 | 121.6 | 121.1 | 99.6% | 727 | $0.062 |
| 46318 | OGGO Meeting No. 64 | 120.0 | 119.5 | 99.6% | 718 | $0.061 |
| 46321 | FINA Meeting No. 65 | 119.9 | 119.4 | 99.6% | 717 | $0.061 |
| 46319 | INAN Meeting No. 52 | 116.8 | 116.3 | 99.6% | 698 | $0.060 |
| 46315 | AGRI Meeting No. 54 | 113.6 | 113.1 | 99.6% | 679 | $0.058 |
| 46317 | CIIT Meeting No. 59 | 111.7 | 111.2 | 99.6% | 667 | $0.057 |
| 46325 | ENVI Meeting No. 60 | 109.7 | 109.2 | 99.5% | 656 | $0.056 |
| 46324 | TRAN Meeting No. 35 | 106.3 | 105.8 | 99.5% | 635 | $0.054 |
| 46310 | SRSR Meeting No. 54 | 81.2 | 80.7 | 99.4% | 485 | $0.041 |
| **total** | **13 sessions** | **2,054.8** | **2,048.3** | **99.7%** | **12,296** | **$1.051** |

The 0.3% gap is the publisher's 30 s pre-roll per event (13 x 30 s = 6.5 min),
which is deliberately not transcribed.

**Sessions with no usable audio: none.** All 13 events had a floor audio track.
(Note: the day resolves to 13 events - 11 committees - not the 12 sessions the
brief anticipated. No committee was dropped.)

## 3. WER against published Hansard (same passage)

| Sample | Minutes | Gold words | WER | S / D / I |
| --- | ---: | ---: | ---: | --- |
| EN, chamber speech at 110 min (HoC 181) | ~3.9 | 486 | **10.1%** | 15 / 14 / 20 |
| FR, chamber passage at 67 min (HoC 181) | ~1.4 | 201 | **10.5%** | 17 / 3 / 1 |
| FR, Question Period exchange at 25 min (HoC 181) | ~2.6 | 428 | **33.9%** | 51 / 73 / 21 |

Method: Hansard HTML for the same date/unpassage, Unicode-normalised,
numbers expanded to words, semiglobal token alignment (all reference words
consumed; extra hypothesis head/tail ignored). The QP French passage is
crosstalk-heavy and number-dense; the chamber French passage is the fair
read of the floor track. Both languages clear the same bar for clean speech
(~10%). A bilingual record is viable; QP needs a human pass before publishing.

For context, sitting 179's French read statement scored 13.5%, and its
colloquial Bloc speech scored 48.7% against edited Hansard - the gap is
Hansard's editing of spoken French, not the ASR.

## 4. Cost

Published Workers AI price, `@cf/openai/whisper-large-v3-turbo`:
**$0.000513 per audio minute** (Cloudflare model list, 2026-12-09; equal to
~46.6 neurons/min at $0.011 per 1,000 neurons, which is what the API reports).

- **$0.0308 per sitting-hour**
- **$1.051 for the whole of sitting 181** (34.25 h of audio across 13 events)
- 83,878 neurons observed

### Silence gate

- Speech after the model's VAD: **1,517.4 of 2,048.3 minutes = 74.1%**. 25.9%
  of seconds are non-speech.
- But **0 of 332 ten-second segments** sampled across 55 minutes is silent
  (minimum mean volume -38.5 dB): pauses sit inside segments that also contain
  speech. A per-segment gate would skip ~0 segments.
- `vad_filter: true` removes silence from the transcript but **does not reduce
  billing**: a silent segment still billed 7.76 neurons, the same as a speech
  segment.
- A decoder-based sub-segment gate would need an AAC decoder in the Worker
  (no WebCodecs), and the saving is ~$0.008 per sitting-hour. Not built.

## 5. Alignment and drift

- Cue time = source time - 30 s pre-roll; player 0 = `mediaStartTime`.
- Measured drift on 90 consecutive segments (15 min): summed EXTINF 899.846 s
  vs nominal 900 s = **-0.154 s** (0.017%). On a 9.7 h day that is ~6 s at the
  extreme; on the 3 h 27 min event 179, ~2 s.
- Cross-check: Hansard's `(1420)` marker in QP lands at player 20:00-20:17;
  the transcript's matching answer starts at 20:17. Within the marker's
  one-minute granularity.
- A cue links to the official player with `player_url#t=<seconds>`.

## 6. Replay proof of the live path (REPLAY, not a live House run)

`test/parlvu-captions-replay.test.ts` replays the first 3 minutes of **sitting
181 chamber** through the same `captureStep(live: true)` path at 1x, against
real ParlVu audio, with a synthetic clock and a playlist that only lists
segments once their audio has finished.

- 16 segments published in 180 s of source audio.
- First caption published at **12.8 s** after the first completed segment.
- No duplicate sequence; every publish numbered forward.

This is labelled REPLAY. It is not evidence of a live House run.

## 7. Scheduling

`services/parlvu-captions` owns a cron (`*/5 12-23 * * 1-5`, `*/5 0-1 * * 2-6`)
and re-checks **08:30-20:30 America/Toronto** before doing any network work.
Discovery reads the ParlVu list API and falls back to the home page (the list
answered `{"Weeks":[]}` on 2026-12-09 while the home page carried the day's
events). Order: chamber, Question Period, committees, capped at 6 concurrent
live workflows.

This is **not** in `services/pipeline-control`, by the team's scope constraint;
the control plane models corpus refreshes, and the owner-side cron has the same
properties (sitting days only, bounded window, idempotent, resumable).

## 8. Failures observed and fixed

| Time (ET) | Failure | Fix |
| --- | --- | --- |
| 10:06 | ParlVu player page answered **500** from the Worker | Send an explicit `User-Agent`/`Accept`; verified `200` through a probe Worker. |
| 10:10 | `HLS playlist has no segments` | The stream URL is a master playlist; follow one variant level to `chunklist.m3u8`. |
| 10:40 | `Too many API requests by single Worker invocation` (1,000 subrequest cap) | Backfill batch cut to 120 segments per step, no inner loop. |
| 11:58 | Workflow instance ids with `:` rejected (`instance.invalid_id`) | Instance ids use dashes only; a pre-stream retry is bucketed to 15 minutes. |

No fabricated segments and no gap filling: a failed segment stops the batch and
the run records `last_error`; the next attempt resumes at the same sequence.

## 9. Rights note

A machine transcript is a derivative of the publisher's stream. The Speaker's
Permission permits accurate, unofficial, non-commercial reproduction and
reserves parliamentary privilege; it does not address transcription, retention
or distribution. `robots.txt` (`Disallow: /`) and `x-robots-tag: noarchive`
signal that automated archiving is not authorised.

Assumption relied on for this staged, internal capture: public proceedings,
workspace use only, attribution to the House of Commons with a link to the
official player, marked unofficial, deletion with the retention window.
**Unresolved:** written authorisation for automated ingest and transcription,
the commercial-purpose classification, transcript retention, and whether storing
audio is permitted at all. The surface must not ship until those are decided.

## 10. Provider check: Cohere Transcribe 2 (STT)

Verified 2026-12-09 against Cohere's documentation:

- Models `cohere-transcribe-2.0` and `cohere-transcribe-2.0-nano` exist
  (released 2026-12-07, Apache 2.0, 14 languages including English and French,
  word timestamps). Source: docs.cohere.com changelog and
  `/v2/audio/transcriptions` reference.
- The endpoint is **multipart file upload**, extensions `flac, mp3, mpeg, mpga,
  ogg, wav`, max 25 MB. Raw HLS AAC is not accepted; a transcoder would be
  required. There is no streaming or per-segment endpoint.
- Price: Cohere's own API is **free, rate-limited trial** with no published
  production rate. OpenRouter lists $0.000025/s (~$0.09/h) for 2.0 and
  $0.00000833/s (~$0.03/h) for Nano. The quoted $0.000008/s is the **Nano**
  route, not 2.0.
- Cost for a 5 h sitting: ~$0.144 (Nano) vs Workers AI ~$0.154 - within a few
  percent. Price is not the deciding factor.
- No Cohere key exists in this environment, so a same-audio benchmark was not
  possible and none is claimed.

Decision: **keep Workers AI**, behind `AsrProvider`. It accepts the raw AAC
segment without a container, is already a platform dependency, and fits the
live edge; Cohere would add a transcode step and a vendor before it could be
measured.

## 11. Reproduce

```sh
# backfill one event
curl -X POST -H "Authorization: Bearer $CAPTIONS_TRIGGER" \
  -H 'content-type: application/json' \
  -d '{"eventId":"46265","eventDate":"2026-12-08","track":"fl","mode":"backfill"}' \
  https://civicsignal-stage-parlvu-captions.chester-hill-solutions.workers.dev/capture

# replay proof (real audio, 1x, needs a Cloudflare OAuth token)
PARLVU_REPLAY=1 bun run test test/parlvu-captions-replay.test.ts
```