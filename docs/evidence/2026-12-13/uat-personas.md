# UAT - 50 personas - 2026-12-13

Five read-only agents each played ten personas against the public surface
(`https://civicsignal.chesterhillsolutions.ca`), plus the signed-in sitting
answer once the ParlVu gate allowed the pilot workspace. No credentials were
brute forced and nothing was written to production. Raw reports are in `uat/`.

## Totals

| Group | Personas | Blockers | Major | Minor | Polish |
| --- | --- | --- | --- | --- | --- |
| 1 public readers | 10 | 0 | 2 | 6 | 2 |
| 2 professionals | 10 | 0 | 2 | 11 | 2 |
| 3 builders | 10 | 0 | 1 | 7 | 5 |
| 4 accessibility | 10 | 0 | 6 | 10 | 2 |
| 5 sector users | 10 | 0 | 5 | 5 | 0 |
| **total** | **50** | **0** | **16** | **39** | **11** |

## Cross-cutting findings (deduplicated)

### Major

**M1. The coverage line contradicts its own numbers.**
The sitting answer shows "Transcript coverage: 323 of 323 minutes of audio
transcribed (to 03:04:48)" with `complete: true`, while the transcript ends at
03:04:48. The JSON shows `transcribedMs: 19,424,860` beside `transcribedToMs:
11,088,210` and `audioMs: 11,146,000` - the fields are effectively swapped, so
`percent: 1` and `complete: true` are derived from the wrong value.
Seen by: parliamentary staffer (2), committee researcher (4).
Fix: assemble coverage from `published_through_ms` and the event end, and
recompute `complete` from those with a test pinning the three numbers equal.

**M2. The manifest declares HYDAT unavailable while HYDAT serves data.**
`unavailableCoverage` lists `hydat` ("No queryable edition was verified") while
`/api/hydat/station/05JA004` returns 200 with real series. DAT-05 is also still
`Local` in the inventory despite public serving.
Seen by: librarian (1), water utility operator (2), open-data researcher (3),
environment NGO (5).
Fix: include the served HYDAT edition in the manifest inventory (one source of
truth: the serving config), and update the DAT-05 row deliberately.

**M3. There is no discoverable path to a workspace key.**
The homepage links the manifest, `/llms.txt`, `/docs/agents.md` and `/auth.md`,
but nothing explains how to obtain a key, and every data route is 401. A
five-minute first request dead-ends.
Seen by: citizen (1), student (1), hackathon participant (3).
Fix: a short "get access" section on `/auth.md` with the real process, linked
from `/`.

**M4. French-first users hit English walls.**
`/fr` and `/fr/docs` are 404 (French docs exist at `/docs?lang=fr`), `/?lang=fr`
stays English, the ParlVu "FR" switch is inert, API errors are English-only,
and French ParlVu pages keep English session titles without `lang` marking.
Seen by: translator (1, 5), French-first user (4, two majors), bilingual clerk (4).
Fix: one locale rule - either `/fr` routes or `?lang=fr` everywhere - applied to
the home page and the ParlVu shell, with the FR switch wired to it.

**M5. The language tracks are not selectable.**
`transcript.vtt?track=en`, `track=fr` and `track=fl` return byte-identical
floor audio, labelled `language fl`, with nothing on the page saying so.
Seen by: bilingual committee clerk (4), committee clerk FR (5).
Fix: serve the track that was asked for (they exist in capture), or state on
the page and in the VTT NOTE which track is being served.

**M6. The live record is authenticated only, and the caption pages are unlinked.**
`/api/parlvu/live` is 401 with no public index, and no public page links to
`/{en|fr}/parlvu/<sessionId>`.
Seen by: journalist (1, major), press gallery (5, major), parliamentary staffer (2).
Fix: link the sitting's caption page from the calendar and from `/llms.txt`.

**M7. The transcript page is 1.36 MB and ships the transcript twice.**
1,098 list links (910 KB) plus the full VTT again in the hydration payload
(442 KB), while the VTT alone is 199 KB.
Seen by: slow-network user (4).
Fix: send only the first N cues server-side and load the rest from the 199 KB
VTT on demand.

**M8. The transcript is 1,098 tab stops.**
Every line is a link to the player, with no skip link or roving focus.
Seen by: keyboard-only user (4).
Fix: roving tabindex over the list plus a "skip transcript" link.

**M9. Rights posture is inconsistent with the published content.**
Full ParlVu transcripts are public (VTT 199 KB, JSON 210 KB) while
`docs/LICENCE-REGISTER.md` records metadata-only use and open rights questions.
Seen by: rights-holder/publisher (4).
Fix: reconcile the register with what is actually published, or narrow what is
published - one of the two, in writing.

### Minor themes

- **HYDAT polish**: float32 noise in values (`0.0010000000474974513`), no legend
  for status "D" / symbol "B", a lowercase station id reported as "invalid
  station", a year outside coverage returning an empty 200, the station record
  link pointing at the real-time page for a historical station, and error bodies
  outside the API envelope. Also `/api/hydat` itself is 404.
- **Landing page**: titled "Agent quickstart", leading with Bearer-key setup -
  no what-is-it paragraph, no pre-alpha notice, no link to `/docs`.
- **Docs and legal**: the "not an official version" caveat exists only in the
  manifest JSON, `/docs` has no licence or terms mention, and "current federal
  corpus" is not qualified by its coverage date (2026-11-16).
- **Manifest completeness**: Statistics Canada and climate sources are absent
  from the manifest even though their pipelines exist.
- **robots.txt**: only content-signal comments - no User-agent/Allow/Disallow,
  no Sitemap, no Content-Signal values.
- **404 pages**: no `<title>` and no stated reason.
- **Inventory prose drift**: `PIPELINE-INVENTORY.md` prose says 69 scheduled /
  36 local while its own table and `/api/pipelines` say 68 / 37.
- **HTTP hygiene**: cache-control missing on `/`, `/llms.txt`, the manifest,
  `/health` and the OpenAPI docs; `HEAD /` is 404 while `GET /` is 200; 405
  responses have empty bodies; trailing slashes 404 instead of redirecting.
- **Versions**: the manifest says `0.1.0-pre-alpha` while OpenAPI says `0.1.0`.
- **`/llms.txt`**: 33.7 KB, with 170 of 188 edition lines repeated Gazette entries.
- **Accessibility minors**: 11-13 px labels, control borders at 1.3-1.5:1,
  a few touch targets under 44 px, an unnamed focusable scroll region, and no
  log/live semantics on the transcript list.

## Product-coverage observations (not defects)

- Elections (`GOV-19`) is local; lobbying registrations (`REG-09`) are blocked
  with no published reason or date.
- Consultations are contract-only in public (401 and manifest-disabled).

## What passed

Municipal clerk (`/api/pipelines` and `/docs/pipelines.md` consistent),
data journalist, security researcher (401 bodies clear, no key material
leaked, closed host NXDOMAIN), and the privacy advocate (no media URLs or
internal hosts found).
