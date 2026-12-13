# UAT - group 2: professionals

**Surface:** https://civicsignal.chesterhillsolutions.ca
**Date:** 2026-12-13 (America/Toronto)
**Mode:** read-only, unauthenticated. 26 GET requests total, no auth attempted, no writes.
**Raw evidence:** bodies and headers under `/tmp/uat/group2/` (`*.meta` = status/content-type/bytes, `*.headers`, `*.body`).
**Severities:** blocker = goal impossible; major = goal reached only by ignoring a misleading product statement; minor = noticeable friction or wrong detail; polish = cosmetic.

Personas are ordered worst finding first.

---

## 1. Parliamentary staffer - MAJOR

Wants the Dec 9 sitting with coverage and the official-player link.

### 1.1 MAJOR - coverage line contradicts its own numbers

- **Tried:** `GET /en/parlvu/46266:2026-12-09`, `GET /en/parlvu/46266:2026-12-09/transcript.json`, `GET /en/parlvu/46266:2026-12-09/transcript.vtt?track=fl`.
- **Expected:** a coverage statement that agrees with the captured/transcribed duration.
- **Actual:** all three return 200 (`text/html`, `application/json; charset=utf-8`, `text/vtt; charset=utf-8`). The page renders:

  > Transcript covers the captured audio through **3:04:48** · **324 minutes transcribed**

  The JSON says `"coverage":{"transcribedMs":19424860,"publishedThroughMs":11088210,"audioMs":19424860,"partial":false,"complete":true,"runStatus":"complete"}`. 11,088,210 ms is 3:04:48; 19,424,860 ms is 5:24:08. The last VTT cue is `03:04:38.200 --> 03:04:48.210` "Thank you." The page chooses "covers the captured audio" purely from `complete`, and `src/parlvu/captions.ts` sets `complete = args.runStatus === 'complete'` without comparing `publishedThroughMs` to `audioMs`.
- **Why it matters:** a staffer cannot tell whether the last 2h20m of captured audio was silence or untranscribed. The two numbers in one sentence disagree.
- **Recommendation:** derive `complete` from `publishedThroughMs >= audioMs` (or reword to "transcript ends at 3:04:48; 324 min of audio captured") and flag any unreconciled remainder.

### 1.2 MINOR - a House sitting is labelled "Proceedings"

- **Tried:** the same page.
- **Expected:** the channel label for a House of Commons sitting to be "House of Commons" (the UI dictionary's `chamber` label).
- **Actual:** page heading is "HoC Sitting No. 182" but the metadata row renders `Channel Proceedings` (the `other` label). No location is shown.
- **Recommendation:** classify HoC sittings as `chamber` in the live row, or fall back to the caption title when the live row says `other`.

### 1.3 MINOR - the public caption page is not linked from anywhere public

- **Tried:** searched the four public discovery documents: `/`, `/docs`, `/llms.txt`, `/.well-known/civicsignal.json`.
- **Expected:** at least one link or stated path to the public transcript surface (the README documents `/{en|fr}/parlvu/{sessionId}`).
- **Actual:** zero occurrences of "ParlVu"/"parlvu" in all four responses; `/docs` mentions Hansard but not the caption pages. The route exists (`services/home/app/routes.ts`) and works when the URL is known. `/api/parlvu/live` and `/api/parlvu/sitting/2026-12-09` both return 401 `KEY_REQUIRED` without a key.
- **Recommendation:** link the caption surface from the public calendar or /docs, or add a public session index.

**Positive:** the official-player link is present and correct: `Open the official ParlVu player -> https://parlvu.parl.gc.ca/Harmony/en/PowerBrowser/PowerBrowserV2/20261209/-1/46266`. The page labels the transcript unofficial and names Hansard as the official record.

---

## 2. Water utility operator - MAJOR

Wants a station lookup and attribution to cite.

### 2.1 MAJOR - the capability manifest says HYDAT is unavailable while it serves data

- **Tried:** `GET /.well-known/civicsignal.json` and `GET /api/hydat/station/05JA004`.
- **Expected:** the manifest, which is the product's discovery surface, to describe HYDAT as a source (or at least not deny it).
- **Actual:** manifest 200 `application/json; charset=UTF-8`, containing

  `{"corpusId": "hydat", "title": "HYDAT historical hydrometric data", "reason": "No queryable edition was verified on this deployment."}`

  under `unavailableCoverage`; `/api/hydat` is absent from `endpoints`. Meanwhile `GET /api/hydat/station/05JA004` returns **200** `application/json; charset=utf-8`:

  `{"schemaVersion":1,"data":{"release":{"id":"20261019","date":"2026-10-19"},"station":{"id":"05JA004","name":"PINTO CREEK NEAR WOODROW","jurisdiction":"SK","status":"D","latitude":49.66471862792969,"longitude":-106.7249984741211,"drainageArea":1870,"realTime":false},"series":{"flow":{"firstYear":1975,"lastYear":1994,"years":20,"days":5108}}},...}`

  Neither `/docs` nor `/llms.txt` mentions HYDAT either. The README does, but the live site's own discovery documents do not.
- **Why it matters:** an operator who trusts the manifest will conclude no hydrometric data is queryable and never try the working endpoint.
- **Recommendation:** add HYDAT to `sources` (with an edition/example request) and its routes to `endpoints`, and remove it from `unavailableCoverage`; mention it in /docs and llms.txt.

### 2.2 MINOR - station record link points at the real-time page for a historical station

- **Tried:** read `attribution` in the station response.
- **Expected:** the station record link to match the station state.
- **Actual:** `"stationRecordUrl":"https://wateroffice.ec.gc.ca/report/real_time_e.html?stn=05JA004"` while the same record says `"realTime":false` and the flow series ends in 1994.
- **Recommendation:** use the Water Office historical station URL (or include both), and keep the real-time link only when `realTime` is true.

### 2.3 MINOR - raw HYDAT codes are returned without a legend

- **Tried:** station and 1994 series responses.
- **Expected:** the status and quality codes to be intelligible to a non-HYDAT user.
- **Actual:** station `"status":"D"`; series days carry `"symbol":"B"` (e.g. 1994-03-01). No label or legend is returned and /docs does not cover HYDAT.
- **Recommendation:** map the codes to labels (or link a HYDAT code legend).

**Positive:** attribution is present on both responses: byline "Data Source: Environment and Climate Change Canada", publisher "Water Office, Environment and Climate Change Canada", OGL-Canada 2.0 with URL, and the notice "Derived from HYDAT; not the official record." That is citable.

---

## 3. Hydrologist - MINOR

Wants station 05JA004 and a year of daily flow.

### 3.1 MINOR - daily values expose float32 noise

- **Tried:** `GET /api/hydat/series/05JA004?series=flow&year=1994` (200, `application/json; charset=utf-8`, 15,471 bytes).
- **Expected:** HYDAT's published precision, e.g. 0.001.
- **Actual:** `{"date":"1994-03-02","value":0.0010000000474974513,"symbol":"B"}` (and 0.003000000026077032, 0.00800000037997961, ...). 260 days, 1994-03-01 to 1994-11-15, no nulls, no duplicates, no dates outside 1994.
- **Recommendation:** round to HYDAT's significant figures (or state that values are raw float32).

### 3.2 POLISH - lowercase station ID is called "invalid station"

- **Tried:** `GET /api/hydat/station/05ja004`.
- **Expected:** normalization to uppercase, or an error that says the ID must be uppercase.
- **Actual:** 400 `{"error":"invalid station"}` - the ID itself is valid.
- **Recommendation:** uppercase the path segment before validation.

### 3.3 POLISH - a year outside coverage returns 200 with an empty series

- **Tried:** `GET /api/hydat/series/05JA004?series=flow&year=1995` (station coverage ends 1994).
- **Expected:** an explicit no-data/coverage answer.
- **Actual:** 200 with `"days":[]` and no message. Defensible (the array is empty), but a client cannot distinguish "no data this year" from "year is outside the station's record" without reading the station response.
- **Recommendation:** add a coverage note or bounded-year hint.

**Verified correct (bounds):** invalid station `05JA00` -> 400 `{"error":"invalid station"}`; unknown but well-formed `99ZZ999` -> 404 `{"error":"unknown station"}`; year 1700 -> 400 `{"error":"year must be exactly one integer between 1800 and 2100"}`; series `temp` -> 400 `{"error":"series must be exactly one of flow or level"}`; the 1994 response is capped to one year (260 <= 366 days).

---

## 4. Civil servant - MINOR

Checks the pipeline inventory and its statuses.

### 4.1 MINOR - inventory prose disagrees with its own table and the API

- **Tried:** `GET /api/pipelines` and `GET /docs/pipelines.md` (both 200; `application/json; charset=UTF-8`, 14,431 bytes; `text/markdown; charset=UTF-8`, 12,947 bytes).
- **Expected:** the summary counts to match the table.
- **Actual:** `docs/PIPELINE-INVENTORY.md` line 40 says "**69 scheduled** ... **36 local** and **4 blocked**", but its 113 table rows are 68 scheduled / 4 scheduled pending / 37 local / 4 blocked. The live API agrees with the table: `{"asOf":"2026-12-03","total":113,...,"byStatus":{"scheduled":68,"scheduled_pending":4,"local":37,"blocked":4,...}}`.
- **Recommendation:** regenerate the summary sentence from the table when building the inventory.

Context (not a defect): the snapshot is dated 2026-12-03, so it is 10 days old today; the API and docs both say so.

---

## 5. Lawyer - MINOR

Needs to know whether a result is an official version.

### 5.1 MINOR - the official-version caveat is only in the manifest JSON

- **Tried:** `GET /api/statutes?act=Canada%20Health%20Act&section=8&language=en` and `GET /docs`.
- **Expected:** the non-official status stated where the citation workflow is documented.
- **Actual:** the statutes request returns 401 (clear: `{"error":"A Bearer API key is required.","code":"KEY_REQUIRED",...}`, `www-authenticate: Bearer realm="CivicSignal"`; /auth.md explains KEY_REQUIRED). The answer is in the manifest coverage for `statutes-canada`: `"conditions":["This is not an official version of the law.","Exercise due diligence ..."]`. /docs (200) instead says "Use the returned source URL to verify the citation and provision status" and never says the corpus is not official.
- **Recommendation:** state "not an official version" on /docs next to the statutes section and link the Justice Laws source.

---

## 6. Policy analyst - MINOR

Wants consultation data (open.canada.ca source) and notices.

### 6.1 MINOR - consultations are contract-only in public

- **Tried:** `GET /api/consultations?query=artificial%20intelligence&language=en`, `GET /api/consultations/openapi.json`, the manifest, and `/docs`.
- **Expected:** at least a public notice list, or a statement on the site that the data is not public.
- **Actual:** the data request is 401 `KEY_REQUIRED`; the OpenAPI is public (200, `application/json; charset=UTF-8`, 180,514 bytes); the manifest lists `{"id":"consultations",...,"status":"disabled","editions":[]}`. /docs describes the routes but there is no public consultation page. The pipeline inventory does list REG-01..REG-05 (scheduled / scheduled_pending).
- **Recommendation:** either publish a read-only notices page or say plainly in /docs and the manifest that consultation data is not publicly queryable yet.

---

## 7. Economist - MINOR

Wants StatCan related data or pipelines.

### 7.1 MINOR - StatCan appears only in the pipeline inventory, not the manifest

- **Tried:** `/api/pipelines`, `/.well-known/civicsignal.json`.
- **Expected:** a StatCan source entry (available or unavailable) in the manifest.
- **Actual:** /api/pipelines lists `DAT-01 Statistics Canada's The Daily and advance release calendar (P2, scheduled)` and `DAT-02 Statistics Canada tables, census products, surveys and statistical methods (P2, local)`. The manifest has zero occurrences of "StatCan"/"Statistics Canada" and no StatCan entry in `unavailableCoverage` or `coverage`. No StatCan data endpoint is public.
- **Recommendation:** add Statistics Canada to the manifest's unavailable coverage with the pipeline IDs, so the economist sees the acquisition work and its limits.

---

## 8. Climate researcher - MINOR

Wants environment data.

### 8.1 MINOR - no climate or weather source is declared anywhere public

- **Tried:** the manifest, /docs, /api/pipelines.
- **Expected:** an environment/climate source or an explicit unavailable entry.
- **Actual:** the manifest's only ECCC entry is `{"id":"departmental-publications","name":"ECCC audits and evaluations","status":"disabled"}`; no climate/weather corpus appears in `coverage` or `unavailableCoverage`. /api/pipelines lists `DAT-05 Environment, climate, water, resource and energy indicators (P2, local)`. HYDAT water data is served but the manifest denies it (finding 2.1).
- **Recommendation:** declare the ECCC climate families in the manifest's unavailable coverage and point to DAT-05; fix 2.1 so the water data is discoverable.

---

## 9. Legal researcher - MINOR

Needs an exact provision and its citation.

### 9.1 MINOR - "current federal corpus" is not qualified by its coverage date on /docs

- **Tried:** `GET /api/statutes?act=Canada%20Health%20Act&section=8&language=en`, `/docs`, manifest.
- **Expected:** the documentation to state how current the corpus is.
- **Actual:** the request is 401 `KEY_REQUIRED` (clear and expected). /docs says "Exact citations use the current federal corpus", while the manifest's statutes edition says `"coverageThrough":"2026-11-16"` (27 days before today) and `"observedAt":"2026-12-01T00:47:45.069Z"`.
- **Recommendation:** show `coverageThrough` on /docs and warn that later amendments may be absent.

**Positive:** the 401 is well formed - KEY_REQUIRED, correlationId, `WWW-Authenticate: Bearer realm="CivicSignal"`, and /auth.md (200) explains it.

---

## 10. Municipal clerk - PASS

Wants to know what Canadian federal data is available.

- **Tried:** `GET /api/pipelines` and `GET /docs/pipelines.md`.
- **Expected:** the federal publication inventory.
- **Actual:** both 200. `/api/pipelines` returns 113 families with priorities and statuses; `/docs/pipelines.md` returns the same inventory as markdown and states that statuses describe acquisition/verification, directing readers to the manifest for query coverage.
- **Recommendation:** none. This is the clearest persona path on the surface.
