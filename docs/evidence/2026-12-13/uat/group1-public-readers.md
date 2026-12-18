# Group 1 - Public readers UAT

- Host: https://civicsignal.chesterhillsolutions.ca
- Date: 2026-12-13 (UTC)
- Method: read-only curl GETs against the live surface, plus `git show origin/main:<path>` for docs. No auth attempted, no writes, no brute force.
- Baseline serving checked: `/` 200 text/html; `/health` 200 `{"ok":true,"product":"CivicSignal"}`; `/llms.txt` 200 text/plain (33,746 B); `/.well-known/civicsignal.json` 200 application/json (82,620 B, version `0.1.0-pre-alpha`); `/docs` 200 text/html; `/api/pipelines` 200 application/json (`asOf 2026-12-03`, total 113).

---

## 4. Journalist on deadline - MAJOR

**Goal:** what happened in the House on Dec 9, with timestamps.

**Tried:**
- `GET /en/parlvu/46300:2026-12-09` (a valid session id; id shape from `src/parlvu/captions.ts`: `/^[0-9]+:[0-9]{4}-[0-9]{2}-[0-9]{2}$/`)
- `GET /en/parlvu/46300:2026-12-09/transcript.vtt`
- `GET /en/parlvu/46300:2026-12-09/transcript.json`
- `GET /api/parlvu/live` and `GET /en/parlvu/`

**Expected:** a timestamped transcript or, failing that, a working link to the official player, and some public way to discover a session id.

**Observed:**
- Page: 200 text/html. Text includes "Session 46300:2026-12-09", "No validated official player link is available for this session." and "Transcript not available yet". The same page tells the reader to "open the official ParlVu player for the record of what was said" while providing no player link for this session.
- `transcript.vtt`: 404 text/plain; charset=utf-8, body exactly `Transcript not available.`
- `transcript.json`: 404 application/json; charset=utf-8, body `{"schemaVersion":1,"sessionId":"46300:2026-12-09","status":"not-available","available":false,"languages":[],"segments":[]}`
- `/api/parlvu/live`: 401 application/json, `{"error":"A Bearer API key is required.","code":"KEY_REQUIRED",...}` - so there is no public index to find a session that does have captions.
- `/en/parlvu/` (no id): 404 text/html.

**Assessment:** no timestamps, no player link, and no public discovery path. The page is honest about the absence, but the persona's goal cannot be met through any public route, and the only public caption URL is a dead end for this session.

**Recommendation:** expose a public session index (or at least a ParlVu search link) and do not instruct readers to open a player that the page has just said is not linked.

---

## 5. Librarian - MAJOR

**Goal:** stable URLs and a trustworthy discovery manifest.

**Tried:** `/.well-known/civicsignal.json`, `/api/pipelines`, `/docs/pipelines.md`, `/llms.txt`, `/robots.txt`, `/sitemap.xml`, `/api/hydat/station/08MF005`.

**Expected:** the manifest describes what this deployment actually serves; stable paths resolve; the inventory agrees with its documentation.

**Observed:**
- Manifest: 200 application/json; `/api/pipelines`: 200 with `cache-control: public, max-age=300`; `/docs/pipelines.md`: 200 with the same cache policy and both report 113 families - they agree.
- `/robots.txt`: 200 text/plain. `/sitemap.xml`: 404 text/html.
- **Contradiction:** the manifest's `unavailableCoverage` says `{"corpusId":"hydat","title":"HYDAT historical hydrometric data","reason":"No queryable edition was verified on this deployment."}`, yet `GET /api/hydat/station/08MF005` returns 200 application/json with a station record and series coverage. A librarian or agent trusting the manifest would not try HYDAT at all.
- The manifest's `endpoints` list (12 entries) contains no HYDAT, ParlVu caption or procurement record route, even though all three serve public pages (see the Historian and Teacher sections). `/llms.txt` contains no occurrence of "hydat" or "parlvu". `/docs` does not mention any of the three surfaces.

**Assessment:** URLs are stable and the pipeline inventory is internally consistent, but the discovery documents disagree with the serving deployment, which is the librarian's core trust question.

**Recommendation:** reconcile the manifest with what serves (remove the HYDAT "unavailable" claim or fix serving), add the public HYDAT/ParlVu/record routes to `endpoints`, and add a sitemap.

---

## 1. Citizen - MINOR

**Goal:** read Canada Health Act section 8 in plain terms.

**Tried:** `GET /api/statutes?act=Canada%20Health%20Act&section=8&language=en`, `GET /docs`, `GET /auth.md`.

**Expected:** either the provision or a clear statement of how to get access. The docs explicitly present this exact example ("Look up section 8 of the Canada Health Act in English"), so the request is anticipated.

**Observed:**
- `/api/statutes?...`: 401 application/json, `{"error":"A Bearer API key is required.","code":"KEY_REQUIRED","correlationId":"req_...","timestamp":...,"retrieval":[]}`.
- `/auth.md` (200 text/markdown) explains header and capability ("Use a workspace API key with `civicsignal.retrieve`") but not how a member of the public obtains a key. The 401 body itself links to nothing.
- No public plain-language or provision page exists; the workspace UI is behind sign-in.

**Assessment:** the 401 is accurate and expected, but it is a dead end for a citizen: it names the missing credential without a next step.

**Recommendation:** add a link to `/auth.md` (and the sign-in/invite path) to the 401 body or to the docs example.

---

## 7. Translator - MINOR

**Goal:** EN/FR parity of pages and error messages.

**Tried:** `/fr/parlvu/46300:2026-12-09?lang=en`, `/en/parlvu/46300:2026-12-09?lang=fr`, `/docs?lang=fr`, `/fr/record/pchain:w8486-270882a`, `/fr/nope`, `/api/statutes` with `Accept-Language: fr-CA,fr;q=0.9`.

**Expected:** the language toggle changes language; French pages are French; error messages have a language policy.

**Observed:**
- **Inert toggle:** `/fr/parlvu/...?lang=en` still returns `<html lang="fr">` and `<title>Délibérations ParlVu · CivicSignal`; `/en/parlvu/...?lang=fr` still returns `<html lang="en">` and `<title>ParlVu proceedings · CivicSignal`. The EN/FR links are query-param links, but the page language comes from the path.
- Good parity elsewhere: `/docs?lang=fr` 200 fully French ("Documentation de l'API ... Rechercher une route ... Erreurs et utilisation"); `/fr/record/...` 200 French ("Fiche publique ... Ministère de la Défense nationale"); `/fr/nope` 404 with French "Page introuvable".
- API errors: the same 401 body is returned in English regardless of `Accept-Language` (`"A Bearer API key is required."`, `"code":"KEY_REQUIRED"`). The JSON has no language field and there is no French variant.

**Assessment:** the HTML surface is largely bilingual and localized 404s are good, but one visible control is broken and API errors are English-only.

**Recommendation:** make the ParlVu toggle navigate between `/en/...` and `/fr/...`; document (or add) French API error text.

---

## 6. Historian - MINOR

**Goal:** older parliamentary material or archives.

**Tried:** `/.well-known/civicsignal.json` sources, `/api/pipelines`, `/api/changes`, `/docs/agents.md`, `/api/hydat/station/08MF005`.

**Expected:** some public path to older or archival material, or a clear statement that it is gated.

**Observed:**
- Manifest sources: `parliament` status `disabled`; `hansard-federal` and `hansard-senate` status `empty`; `house-changes`/`senate-changes` `unavailable`.
- `/api/changes`: 401 `KEY_REQUIRED` (expected).
- `/docs/agents.md` (200): "Private staging archives have their own access controls." `/docs` does not mention archives or how to request access.
- What does serve historical depth: HYDAT station 08MF005 reports flow 1912-2025 (114 years, 41,269 days) and level 1912-2025, with data for 2025 returned on request.

**Assessment:** archival access is gated by design and disclosed only in one markdown guide; a historian cannot tell from the product pages what exists or how to get it.

**Recommendation:** document archive holdings and access on `/docs`, and mention the historical HYDAT range as a public example.

---

## 3. Teacher - MINOR

**Goal:** a citable source link for a lesson.

**Tried:** `/en/record/pchain:w8486-270882a`, `/docs`, `/docs/pipelines.md`, `/api/pipelines`, `/api/statutes`.

**Expected:** a stable public URL that shows a citation and its provenance.

**Observed:**
- `/en/record/pchain:w8486-270882a`: 200 text/html (38,683 B), `cache-control: public, max-age=60`, with "Public record", "Stale Data through Nov 29, 2026", "Copy citation", "Source ↗" and a dated change list. This is citable.
- `/docs/pipelines.md` and `/api/pipelines` provide a dated (2026-12-03) inventory with stable IDs.
- Statutes: `/api/statutes` is 401 `KEY_REQUIRED`, so a teacher cannot get a provision citation or its source URL without a key; the docs say the returned source URL is what verifies the citation.

**Assessment:** a citable link exists for procurement records and pipeline inventory, but not for the statute material a civics lesson would most likely cite.

**Recommendation:** provide a public, stable per-provision page (or a documented citation example) for statute content.

---

## 8. Skeptic fact-checker - MINOR

**Goal:** claims have sources; machine transcripts are labelled.

**Tried:** ParlVu caption page and VTT/JSON, HYDAT station and series, manifest coverage/attribution, 404 and out-of-range HYDAT responses.

**Expected:** provenance and machine-generated labels wherever content is machine-made; consistent error semantics.

**Observed (passes):**
- Machine transcript labelling is explicit: page text "Machine transcript - unofficial ParlVu audio transcribed automatically. This is not the official record; Hansard is." and the VTT note line is generated with a NOTE prefixed to machine transcripts.
- HYDAT responses carry attribution: byline "Data Source: Environment and Climate Change Canada", licence "Open Government Licence – Canada 2.0", licenceUrl, sourceUrl and notice "Derived from HYDAT; not the official record."
- Manifest coverage for statutes includes the "This is not an official version of the law." condition.

**Observed (defects):**
- `GET /api/hydat/station/99XX999`: 404 application/json with body exactly `{"error":"unknown station"}` - no `code`, `correlationId`, `timestamp` or attribution, unlike every other JSON error observed (e.g. `/api/nope` returns `{"error":"No route for /api/nope","code":"NOT_FOUND","correlationId":"...","timestamp":...}`).
- `GET /api/hydat/series/08MF005?series=flow&year=1800`: 200 application/json with `"year":1800,"days":[]`, even though the station record says flow starts in 1912. An empty 200 can be read as "no flow that year" rather than "year outside coverage".

**Assessment:** labelling and attribution are strong; HYDAT's edge-case responses are the weak point.

**Recommendation:** use the standard error envelope for HYDAT 404s and reject or flag years outside the station's coverage instead of returning an empty 200.

---

## 9. Tourist - MINOR

**Goal:** understand what this is in 30 seconds on `/`.

**Tried:** `GET /` and read the full rendered text.

**Expected:** a short what/why, and a route to more.

**Observed:** 200 text/html; title "CivicSignal | Agent quickstart"; hero text "CivicSignal Canadian policy research" and "Canadian policy research, with sources." Then it goes straight into "Connect an agent", "Read live capabilities", "Configure Authorization: Bearer <workspace API key>". The only outbound links are `/llms.txt`, the manifest, `/auth.md` and `/docs/agents.md`; the human `/docs` page is not linked, the pre-alpha status is not stated, and there is no FR toggle.

**Assessment:** a visitor learns the topic ("Canadian policy research") but not what CivicSignal is, what it covers, or that it is pre-alpha; the page reads as an agent quickstart.

**Recommendation:** add a two-sentence product intro with pre-alpha status and a link to `/docs` above the agent instructions.

---

## 10. Second-language learner - POLISH

**Goal:** use the French version of key pages.

**Tried:** `/?lang=fr`, `/docs?lang=fr`, `/sign-in?lang=fr`, `/fr/parlvu/46300:2026-12-09`, `/fr/record/pchain:w8486-270882a`, `/fr/nope`.

**Expected:** the language switch works wherever it is offered.

**Observed:** `/docs?lang=fr` 200 French, `/sign-in?lang=fr` 200 French ("Connexion ... Continuer avec Google"), `/fr/parlvu/...` 200 French, `/fr/record/...` 200 French, `/fr/nope` 404 French. But `/?lang=fr` returns 200 with `<html lang="en">` and the English title "CivicSignal | Agent quickstart" - the home page has no FR link and ignores `lang`.

**Assessment:** French is genuinely available on most key pages; the home page is the outlier.

**Recommendation:** localize `/` or remove the expectation by not accepting `lang` there.

---

## 2. Student - POLISH

**Goal:** search statutes for "privacy" in French.

**Tried:** `GET /api/statutes?topic=privacy&language=fr`; read manifest and `/llms.txt` French examples.

**Expected:** the French search works, or the refusal is clear and points somewhere.

**Observed:** 401 application/json, `{"error":"A Bearer API key is required.","code":"KEY_REQUIRED",...}`. The French path is otherwise well supported: manifest `statutes-canada` has a `fr` edition (coverage through 2026-11-16) with example `/api/statutes?act=Loi+sur+l'extraction+du+quartz+dans+le+Yukon&section=15.1&language=fr`, and `/docs?lang=fr` is fully translated.

**Assessment:** the surface is consistent and bilingual in documentation; the only friction is the same credential dead end as the Citizen persona.

**Recommendation:** link the 401 to `/auth.md` so a student knows the next step.

---

## Counts

blockers: 0, major: 2, minor: 6, polish: 2
