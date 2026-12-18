# Group 5 UAT - sector users (CivicSignal public surface)

**Date:** 2026-12-13 · **Surface:** https://civicsignal.chesterhillsolutions.ca · **Mode:** read-only, unauthenticated.
**Volume:** 23 GET requests total, no auth attempts, no writes. Raw captures in `/tmp/uat/`.
**Inventory snapshot:** `/api/pipelines` returns 113 rows, `asOf 2026-12-03`, byStatus `{scheduled: 68, scheduled_pending: 4, local: 37, blocked: 4}`.

---

## 1. Committee clerk (FR) - major

**Goal:** The French floor transcript for the 2026-12-09 sitting.
**Tried:** `GET /fr/parlvu/46266:2026-12-09` (200), then `/fr/parlvu/46266:2026-12-09/transcript.vtt?track=fl`, `?track=fr`, `?track=en`.
**Expected:** Per `docs/parlvu/06-captions.md`, `track={fl|en|fr}` selects the requested audio track; `track=fr` returns the French track.
**Actual:** All three track URLs return HTTP 200 `text/vtt`, 199,101 bytes, and the **same MD5** `819c1e426f6983564a88a857b549b27f`. The VTT header says `NOTE ParlVu machine transcript - unofficial - session 46266:2026-12-09 - language fl`. The `track` parameter is silently ignored (or always falls back to floor) with no warning. The sitting itself is served: the page renders 1,098 cues covering 3:04:48.
**Severity:** major
**Recommendation:** Honour `track`, or return an explicit 404/409 listing the tracks actually available. Never serve floor bytes under another track label.

## 2. Press gallery member - major

**Goal:** Live House proceedings and captions.
**Tried:** `GET /api/parlvu/live`, `GET /en/parlvu/46266:2026-12-09`, caption track URLs.
**Expected:** A public live-session index with official player links, and captions that can be selected by language.
**Actual:** `/api/parlvu/live` returns **401** `{"error":"A Bearer API key is required.","code":"KEY_REQUIRED",...}` (English only). Captions work only when the session ID is already known; the only public ParlVu route in `services/home/app/routes.ts` is `:lang/parlvu/:sessionId`, with no public index. Track selection is broken as above.
**Severity:** major
**Recommendation:** Publish today's sessions and player links (metadata only) without a key, with links to each captions page.

## 3. Compliance officer - major

**Goal:** Data licensing and attribution terms.
**Tried:** `/docs`, `/docs?lang=fr`, `/`, `/llms.txt`, `/.well-known/civicsignal.json`, HYDAT responses.
**Expected:** A public licensing/attribution statement, referencing the LICENCE register.
**Actual:** `/docs` is 200 but contains **zero** matches for `licen`, `attribut`, `terms`, `OGL` or `copyright`; the French docs page is likewise 0. The homepage links only the manifest, `auth.md`, `docs/agents.md` and `llms.txt`. The repo has no `LICENSE` file - `docs/LICENCE-REGISTER.md` is the only register and it is not published. HYDAT JSON does carry full attribution: `"licence":"Open Government Licence – Canada 2.0"`, `"byline":"Data Source: Environment and Climate Change Canada"`.
**Severity:** major
**Recommendation:** Publish a licence/attribution page (EN and FR), link it from `/docs` and the homepage, and state the per-corpus regime from the LICENCE register.

## 4. Elections analyst - major

**Goal:** Find elections data in the pipeline inventory.
**Tried:** `GET /api/pipelines` (200, 113 rows).
**Expected:** An elections family with hosted acquisition or serving.
**Actual:** `GOV-19 | local | Election results, election calendars, nominations and political finance returns`. No hosted serving is claimed by that status, and the JSON has no per-row evidence or detail. There is also no documented query parameter to filter the inventory.
**Severity:** major
**Recommendation:** Prioritise hosted serving for GOV-19 and add a status-detail/evidence field or a filterable inventory endpoint.

## 5. Lobbyist - major

**Goal:** Find lobbying registry data in the inventory.
**Tried:** `GET /api/pipelines`.
**Expected:** Retrievable registry or Monthly Communication Report data.
**Actual:** `REG-09 | blocked | Lobbying registrations and Monthly Communication Reports`. A blocked row means no public data path; the JSON gives no reason, dependency or target date.
**Severity:** major
**Recommendation:** Publish the blocking dependency and a target date, and consider a metadata-only archive while blocked.

## 6. French translator - minor

**Goal:** French pages and French error messages.
**Tried:** `/fr`, `/fr/docs`, `/docs?lang=fr`, `/fr/parlvu/does-not-exist`, `/en/parlvu/does-not-exist`, French transcript page and VTT.
**Expected:** French routes resolve, and French pages/messages are in French.
**Actual:** `/fr` and `/fr/docs` return 404, but both are correctly localized (`<html lang="fr">`, `Page introuvable`, `Retour`); the supported route is `/docs?lang=fr` (200, `Documentation de l’API · CivicSignal`). Remaining English on French surfaces: the session heading `HoC Sitting No. 182`, the VTT `NOTE` lines, and the 401 API error.
**Severity:** minor
**Recommendation:** Localize session titles, VTT notes and API errors, and either redirect `/fr/docs` to `/docs?lang=fr` or document the query-parameter route.

## 7. Environment NGO researcher - minor

**Goal:** ECCC data/announcements; test `/api/hydat` and the federal-announcements pipeline row.
**Tried:** `GET /api/hydat`, `/api/hydat/station/05JA004`, `/api/hydat/series/05JA004?series=flow&year=1990`, `/api/pipelines`.
**Expected:** A usable HYDAT entry point and an accurate pipeline row.
**Actual:** `/api/hydat` is **404** `{"error":"not found"}`; the documented subroutes work: station 200 (release `20261019`, `PINTO CREEK NEAR WOODROW`, full OGL attribution) and series 200 (13,202 bytes, attribution present). The inventory row is `DAT-05 | local | Environment, climate, water, resource and energy indicators` even though HYDAT publicly serves; `GOV-20 | scheduled | Federal announcement feeds, backgrounders, statements and readouts` is correctly present.
**Severity:** minor
**Recommendation:** Add an index/help response at `/api/hydat`, and align the DAT-05 status with its live public serving.

## 8. Bot crawler - minor

**Goal:** Read `/robots.txt` and test what is allowed.
**Tried:** `GET /robots.txt`, response headers on `/en/...` and `/fr/...` HTML.
**Expected:** Explicit allow/disallow rules.
**Actual:** 200 `text/plain`, 1,248 bytes. It contains **no** `User-agent`, `Allow`, `Disallow`, `Crawl-delay` or `Sitemap` directives - only commented explanations of `search`, `ai-input` and `ai-train` content signals, with no signal values set. HTML responses instead send `x-robots-tag: noindex, nofollow`. English and French do **not** differ: one global robots.txt, same header on both locales.
**Severity:** minor
**Recommendation:** Decide and express one policy: set real content-signal values and a Sitemap, or remove the comments; make `X-Robots-Tag` agree with it.

## 9. Curator/archivist - minor

**Goal:** Stable identifiers and archived originals.
**Tried:** `/api/pipelines`, manifest, HYDAT responses, docs.
**Expected:** Durable IDs and some public way to check an original was archived.
**Actual:** IDs are stable and dated (`PAR-01`..., inventory `asOf 2026-12-03`; manifest `version 0.1.0-pre-alpha`, `baseUrl` correct). But the public surface exposes only metadata and source links: no content-addressed original ID or archive receipt appears in HYDAT (`Derived from HYDAT; not the official record`) or the pipeline JSON. Original archives are private by design.
**Severity:** minor
**Recommendation:** Where the licence permits, expose the content-addressed original identifier or receipt metadata, and document retention.

## 10. Designer - minor

**Goal:** Review visual states: empty, error, long transcript, small screen.
**Tried:** `/docs`, localized 404 pages, the Dec 9 transcript HTML and its CSS.
**Expected:** Complete, responsive states.
**Actual:** Small screen is supported (`viewport` meta; media queries at 27rem/40rem/48/64/80rem) and an empty state exists in CSS (`.parlvu-transcript-empty`). But the live "no captions" case returns the generic 404, whose pages are localized yet have **no `<title>` element** and no explanation of what is missing. The long transcript is 1,364,026 bytes of server-rendered HTML for 1,098 cues with no pagination (scroll container capped at `min(60vh,34rem)`).
**Severity:** minor
**Recommendation:** Add page titles and a specific "no captions for this sitting" state, and paginate or lazily load long transcripts.

---

**Counts:** blockers: 0, major: 5, minor: 5, polish: 0
