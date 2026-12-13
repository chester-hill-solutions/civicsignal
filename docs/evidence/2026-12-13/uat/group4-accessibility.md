# Group 4 UAT - accessibility, internationalization, privacy

Surface: https://civicsignal.chesterhillsolutions.ca (live, 2026-12-13)
Method: 13 GET requests total (/, /docs, /en/parlvu/46266:2026-12-09, /robots.txt, /.well-known/civicsignal.json, /fr, /fr/docs, /docs?lang=fr, /fr/parlvu/46266:2026-12-09, /en/parlvu/46266:2026-12-09?lang=fr, transcript.vtt?track=en, transcript.vtt?track=fr, transcript.json), plus reading origin/main sources and CSS with `git show origin/main:<path>`.
Limits: no real screen reader, browser zoom or touch device was available. Markup/CSS judgments are stated as such. Captured files are under /tmp/uat/live/. The API returns 401 on protected routes as expected and is not part of these personas.

## 1. French-first user (persona 6) - 2 major, 2 minor

### F6-1 [major] There is no French home page
- Tried: `GET /fr`; also searched the / HTML for any French link.
- Expected: A French home, or at least a language switch from /.
- Actual: 404 with a French error page; / offers no French link at all.
- Evidence: `/fr` -> `404 text/html 4098`, body `<html lang="fr">` `<h1>Page introuvable`. In home.html: no `lang="fr"`, no `/fr` link, no "Français" text.
- Recommendation: Add /fr (or /fr/) serving the landing page in French, and a FR switch on /.

### F6-2 [major] The ParlVu "FR" switch does not switch language
- Tried: From /en/parlvu/46266:2026-12-09, followed the header link `?lang=fr` and compared the two documents.
- Expected: French UI and `<html lang="fr">`.
- Actual: Byte-for-byte the same visible page; only the server timestamp `nowMs` differs, and `<html lang="en">` stays.
- Evidence: Header link is `<a class="locale" lang="fr" aria-label="Français" href="/en/parlvu/46266:2026-12-09?lang=fr">`. Comparing /en/... with /en/...?lang=fr: 6 differing characters, all inside `"nowMs",1797186044682` vs `"nowMs",1797186167265`; visible HTML (scripts removed) is equal. languageFromPath in services/home/app/language-path.ts gives the /en segment precedence over ?lang. The /fr page mirrors the bug: `href="/fr/parlvu/46266:2026-12-09?lang=en"`.
- Recommendation: Build the locale link with localeHref() (segment swap) instead of appending ?lang.

### F6-3 [minor] /fr/docs is 404 even though French docs exist
- Tried: `GET /fr/docs` and `GET /docs?lang=fr`.
- Expected: /fr/docs reaches the French documentation.
- Actual: /fr/docs -> `404 text/html 4108`; /docs?lang=fr -> `200 text/html 57249` with `<html lang="fr">`, `<h1>Documentation de l’API`, `<title>Documentation de l’API · CivicSignal</title>`.
- Recommendation: Route or redirect /fr/docs to /docs?lang=fr (and /en/docs to /docs).

### F6-4 [minor] French ParlVu page keeps an English session title with no lang marking
- Tried: `GET /fr/parlvu/46266:2026-12-09`.
- Expected: Localized or at least language-marked title.
- Actual: `<h1>HoC Sitting No. 182` inside `<html lang="fr">`, with no `lang="en"` on the title.
- Recommendation: Translate the title when possible, or wrap the source title in `lang="en"`.

## 2. Keyboard-only user (persona 2) - 1 major, 1 minor

### K2-1 [major] The transcript creates 1,098 tab stops
- Tried: Counted the interactive elements in DOM order in /en/parlvu/46266:2026-12-09.
- Expected: A few controls and a browsable transcript; a way past it.
- Actual: Every one of the 1,098 transcript lines has its own player link. A keyboard user must press Tab 1,098 times to get from the transcript to the footer/next content. There is no skip link past the transcript.
- Evidence: `grep -o 'class="parlvu-segment-time"' parlvu.html | wc -l` -> 1098; each is `<a class="parlvu-segment-time" href="https://parlvu.parl.gc.ca/...#t=...">`.
- Recommendation: Roving tabindex (only the active line in the tab order), or link only the active line, plus a "skip transcript" link.

### K2-2 [minor] Unnamed focusable scroll region
- Tried: Tab order / accessible name inspection.
- Expected: A named region (e.g. role="region" aria-label="Transcript") when a div is focusable.
- Actual: `<div class="parlvu-transcript-scroll" tabindex="0">` has no role and no accessible name, so focus lands on an anonymous element.
- Recommendation: Add `role="region"` and an aria-label, or make the list itself the scroll target.

No focus traps and no non-button clickables were found on /, /docs or the ParlVu pages (no positive tabindex, no role="button" divs; the only tabindex values are -1 on main and 0 on pre/table/scroll regions).

## 3. Rights-holder / publisher (persona 10) - 1 major, 1 minor, 1 polish

### R10-1 [major] Full ParlVu transcripts are public while the project's licence register records metadata-only use
- Tried: Read the public ParlVu page, VTT and JSON; compared with docs/LICENCE-REGISTER.md at origin/main.
- Expected: The published surface stays within the recorded terms, or states the permission basis.
- Actual: The site publicly serves complete machine transcripts of ParlVu audio (HTML, VTT and JSON). The register's ParlVu row says "Metadata only (facts are not copyrightable) ... no media, playlist, transcript or measured excerpt redistributed ... robots/rights questions open", and app-worker.ts keeps noindex "until the transcription/retention rights questions ... close".
- Evidence: transcript.vtt -> 200, 199,101 bytes; transcript.json -> 200, 210,314 bytes; the transcript page -> 1,364,254 bytes. Register row: `| ParlVu live proceedings (House AV) | House of Commons permission; robots `Disallow: /` | Metadata only ... no media, playlist, transcript or measured excerpt redistributed ... robots/rights questions open. |`. The public footer does credit: "Session metadata from ParlVu. The transcript is generated from ParlVu audio." and "Machine transcripts are unofficial. Hansard is the official record."
- Recommendation: Confirm and record the legal basis for public transcript redistribution before keeping the VTT/JSON/page public, or scope the public surface to metadata + official player link. Attribution is present but is not permission.

### R10-2 [minor] robots.txt declares no rules and no Content-Signal values
- Tried: `GET /robots.txt`.
- Expected: Actual `User-agent`/`Allow`/`Disallow` rules and/or `Content-Signal: search=..., ai-input=..., ai-train=...` values.
- Actual: 1,248 bytes of comments explaining content signals, with no operative directive at all (and the file itself carries `x-robots-tag: noindex, nofollow`).
- Evidence: grep for `^(User-agent|Allow|Disallow|Sitemap|Content-Signal)` -> no matches.
- Recommendation: Add the intended Content-Signal line (and normal crawler rules); drop noindex from robots.txt itself.

### R10-3 [polish] Transcript attribution has no source URL; home has no terms/licence link
- Tried: Read the VTT NOTE header and the public home page.
- Expected: A downstream reader can follow the transcript back to the source.
- Actual: VTT NOTE says "ParlVu machine transcript - unofficial - session 46266:2026-12-09 - language fl" and "Hansard is the official record of proceedings." but gives no URL; / has no footer, terms or licence link.
- Recommendation: Add the official player URL to the VTT NOTE and a terms/licence line to the landing page.

## 4. Committee researcher (persona 8) - 1 major, 1 polish

### CR8-1 [major] Coverage says "complete" while the transcript ends 2h19 before the transcribed audio
- Tried: Read the coverage line and the transcript JSON.
- Expected: "Complete" means the published transcript covers the captured audio.
- Actual: The page says it covers the audio through 3:04:48 but also says 324 minutes transcribed; JSON says complete=true, partial=false, publishedThroughMs=11,088,210 but transcribedMs=audioMs=19,424,860.
- Evidence: `<p class="parlvu-coverage">Transcript covers the captured audio through <time dateTime="PT11088S">3:04:48</time> · 324 minutes transcribed</p>`; transcript.json: `.coverage.publishedThroughMs = 11088210`, `.coverage.transcribedMs = 19424860`, `.coverage.audioMs = 19424860`, `.coverage.complete = true`, `.coverage.partial = false`. The VTT's last cue ends 03:04:48.210. A researcher trusting "complete" can miss ~2h19 of proceedings.
- Recommendation: Make complete/partial reflect published coverage (partial=true here), or fix transcribedMs; make the copy self-consistent.

### CR8-2 [polish] Player timestamps truncate to the second
- Tried: Matched VTT cue times to `#t=` links.
- Expected: A link lands on its cue.
- Actual: Mapping is coherent (1,098 cues = 1,098 links; #t=0 matches cue 1 at 00:00:00.000; #t=9997 matches the cue at 02:46:37.920), but floor(startMs/1000) can seek up to ~1 s early.
- Recommendation: Keep floor (safe) and state it, or round the player offset only if ParlVu tolerates it. The #t behaviour of the official player could not be verified from outside.

## 5. Slow-network user (persona 5) - 1 major

### SN5-1 [major] The transcript page is 1.36 MB and ships the transcript twice
- Tried: Measured response sizes; inspected what the 1.36 MB contains.
- Expected: A text transcript page close to the size of its VTT.
- Actual: /en page 1,364,254 bytes and /fr page 1,368,855 bytes, vs 199,101 bytes for the VTT alone. 910,064 bytes are the rendered <ol>; a 442,522-byte hydration script also carries the full escaped VTT (the loader data includes `vtt`).
- Evidence: wc -c; regex on the HTML: ol size 910,064, script sizes [509, 458, 1904, 442522, 53]; the script contains `\"vtt\",\"WEBVTT\\n\\nNOTE ParlVu machine transcript...`. All 1,098 cues are server-rendered, so no JS is needed to read the transcript (good), and the VTT/JSON endpoints are small alternatives.
- Recommendation: Stop serializing `read.vtt` into the page loader data (the component does not use it), and deploy the 500-line window already on origin/main.

## 6. Screen-reader user (persona 1) - 2 minor

### SR1-1 [minor] The served transcript list has no log/live semantics
- Tried: Inspected the ARIA of the transcript list in live HTML (no real screen reader was run).
- Expected: A named, live-aware log for auto-updating lines.
- Actual: `<ol class="parlvu-transcript-list" aria-label="Transcript">` has no role and no aria-live. origin/main's parlvu-transcript.tsx already renders `role="log" aria-live={announcementLive(announce)}` and an announce toggle, so the deployed build lags main.
- Recommendation: Deploy current main.

### SR1-2 [minor] 404 pages have no title
- Tried: Parsed the 404 HTML for /fr and /fr/docs.
- Expected: `<title>` for orientation (screen-reader tab/window title).
- Actual: No `<title>` element at all; only `<h1>Page introuvable`.
- Recommendation: Add a title to the error boundary.

Passing observations: no images on /, /docs or the ParlVu pages, so no alt-text gaps; headings never skip a level (home h1 -> h2 -> h2; docs h1 -> six h2; ParlVu h1 -> h2); landmarks are header/main (home and docs also nav); skip links target existing ids (#content, #main-content).

## 7. Bilingual committee clerk (persona 7) - 1 minor

### BC7-1 [minor] track=en and track=fr return the same floor track, with no page-level indication
- Tried: `GET transcript.vtt?track=en` and `?track=fr`; read transcript.json.
- Expected: Either language-specific tracks, or an explicit "only the floor track exists" response.
- Actual: Both return identical bytes, labelled `language fl`. There is no EN/FR toggle on the page (consistent with one track), but the page never says the transcript is the mixed floor track.
- Evidence: sha256 of both VTTs = `85911a1256f80d17e48a847a8fe97b2a84bc264dcbaba38a3b34ce514c085045`; NOTE "language fl"; transcript.json `.language = fl`, `.languages = ["fl"]`, `.vttUrl = /en/parlvu/46266%3A2026-12-09/transcript.vtt?track=fl`.
- Recommendation: Show "Floor (mixed languages)" on the page and reject or label unknown track values rather than silently falling back.

## 8. Low-vision user (persona 3) - 2 minor

### LV3-1 [minor] Small type is the norm
- Tried: Read the CSS variables and stylesheets.
- Expected: Body text at least ~16 px where it is long-form.
- Actual: `--font-size-base: 0.875rem` (14 px), `--font-size-sm: 0.8125rem`, `--font-size-xs: 0.75rem`; docs error table 0.775rem (12.4 px), code samples 0.78rem, ParlVu caveat 12 px and notes 13 px.
- Recommendation: Raise long-form body and transcript text to 16 px (labels can stay smaller).

### LV3-2 [minor] Control boundaries are below 3:1
- Tried: Computed WCAG contrast from the OKLCH tokens in styles/ui-theme.css.
- Expected: >= 3:1 for input/control boundaries (WCAG 1.4.11).
- Actual: input vs card 1.35:1, input vs background 1.29:1, border vs background 1.47:1. Focus ring vs background passes at 6.24:1.
- Recommendation: Darken --input/--border, or rely on a filled background with >= 3:1 against its surroundings.

Passing: text contrast is strong (foreground 18.0:1, muted-foreground 6.26:1, primary 12.65:1; all status colors 7.4-8.3:1; home link 5.08:1). Zooming is not blocked: `<meta name="viewport" content="width=device-width, initial-scale=1">` has no user-scalable=no or maximum-scale.

## 9. Mobile user (persona 4) - 1 minor

### M4-1 [minor] A few touch targets are under 44 px
- Tried: Read viewport meta, media queries and control sizes in CSS.
- Expected: >= 44x44 px targets on touch.
- Actual: `.locale` (language switch) is `min-block-size: 2.5rem` (40 px); docs result links are `min-block-size: 2.35rem` (37.6 px). Most controls are 44 px (min-h-11 / 2.75rem), including ParlVu segment links and follow buttons.
- Evidence: viewport meta is correct; responsive hints exist (@media in home inline CSS, api-docs.css at width < 48rem, parlvu.css at max-width 40rem).
- Recommendation: Bring the locale link and docs result links to 44 px minimum.

## 10. Privacy advocate (persona 9) - no findings

- Tried: Read the ParlVu page, VTT headers/body, transcript JSON and capabilities manifest; scanned all downloaded files for media/playlist URLs, internal hostnames and keys; read response headers.
- Expected: No media/playlist URLs, internal hosts or secrets on public pages.
- Actual: None found. The only external hosts in the ParlVu page are the official `https://parlvu.parl.gc.ca/...` player links (1,098 of them) and the `http://www.w3.org/2000/svg` namespace; the VTT NOTE carries only the session id and language; transcript.json's `vttUrl` is relative (`/en/parlvu/46266%3A2026-12-09/transcript.vtt?track=fl`); the capabilities manifest lists only public URLs; headers expose only Cloudflare NEL/report-to and standard security headers. No m3u8/mp4/mp3/azureedge strings in any downloaded file.
- Recommendation: None.

## Severity tally
blockers: 0, major: 6, minor: 10, polish: 2
