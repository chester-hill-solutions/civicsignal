# CivicSignal public-surface UAT - Group 3 (builders)

- Target: https://civicsignal.chesterhillsolutions.ca
- Date: 2026-12-13
- Method: unauthenticated curl only; no key material sent; no auth attempted; ~30 requests total.
- Raw evidence (headers + bodies) saved under `/tmp/uat/raw/`.

**Summary:** blockers 0, major 1, minor 7, polish 5.

---

## Hackathon participant - MAJOR

### H1. There is no discoverable way to get a workspace key, so the documented first request dead-ends (major)

- **Tried:** `GET /`, `GET /auth.md`, `GET /.well-known/civicsignal.json`; extracted every link on the landing page.
- **Expected:** a signup / key-request link, or a keyless example that returns data, so a newcomer reaches a first useful request in minutes.
- **Actual:**
  - `GET /` -> 200. The quickstart says: "Configure `Authorization: Bearer <workspace API key>` in your agent's secret store." Its only links are `/llms.txt`, `/docs/agents.md`, `/auth.md` and the manifest - no sign-up, sign-in or key page.
  - `GET /auth.md` -> 200: "Workspace owners and admins can mint, rotate and revoke keys in their workspace when self-serve keys are enabled; operators can still provision keys." No URL to any workspace or request form is given.
  - The manifest's `auth` object has only header/capability strings; no console or signup URL.
  - Following the documented path, `GET /api/statutes` -> 401 `KEY_REQUIRED`.
  - Meanwhile `GET /api/hydat/station/01AA002` -> 200 with real data and **no key**, but HYDAT is not mentioned on `/`, `/docs`, `/llms.txt` or `/docs/agents.md`, and is absent from the manifest's `endpoints` (it appears only as `unavailableCoverage`). The one keyless data route is undiscoverable.
- **Severity:** major (the 5-minute goal fails for anyone without an existing key; discovery itself works).
- **Recommendation:** add a "Get a key / request access" call to action on `/` and `/auth.md`, and advertise the keyless HYDAT lookup (or a sandbox key) as the 30-second first request.

---

## AI agent developer - minor

### A1. `/llms.txt` is 33.7 KB and 90% repeated Gazette editions (minor)

- **Tried:** `GET /llms.txt` (200, `text/plain; charset=UTF-8`, 33,746 bytes, 226 lines).
- **Expected:** a scannable instruction file.
- **Actual:** 170 of the 188 edition lines are Canada Gazette entries, all carrying the same `topic=apprenticeship` example; the actual guidance is ~10 lines at the top and 2 at the bottom. The manifest repeats the same 166 Gazette editions.
- **Severity:** minor.
- **Recommendation:** cap editions per source (latest N, or summarize the date range) and keep one example per source; point at the manifest for the full edition list.

### A2. Two current repo docs still name the closed API host (polish)

- **Tried:** `git grep 'api.civicsignal.chesterhillsolutions.ca' origin/main`.
- **Expected:** current docs point at the one public surface.
- **Actual:** `docs/RECONCILED-PLAN.md:150` and `docs/V1-STAGING.md:152` still use the decommissioned host without a historical marker. The live docs are clean: every URL in `/llms.txt`, `/auth.md`, `/docs/agents.md` and the manifest points at `https://civicsignal.chesterhillsolutions.ca`.
- **Severity:** polish.
- **Recommendation:** mark those lines historical or rebase them to the public host.

**Pass:** `/auth.md`, `/docs/agents.md`, `/llms.txt` and the manifest agree on the host, the pre-alpha warning and the `KEY_REQUIRED`/`KEY_INVALID` error vocabulary.

---

## API integrator - minor

### I1. Two different version strings for one deployment (minor)

- **Tried:** `GET /.well-known/civicsignal.json` and `GET /api/openapi.json`.
- **Expected:** one authoritative API version.
- **Actual:** manifest `version` = `"0.1.0-pre-alpha"`; core OpenAPI `info.version` = `"0.1.0"`; GEDS OpenAPI `info.version` = `"0.1.0"`.
- **Severity:** minor.
- **Recommendation:** derive every document's version from the same product-version constant, or state in the OpenAPI description that the manifest is authoritative.

**Pass:** `GET /api/pipelines` -> 200 JSON, `cache-control: public, max-age=300`, shape `{schemaVersion:1, asOf:"2026-12-03", total:113, byPriority:{P1:54,P2:51,P3:8}, byStatus:{scheduled:68, scheduled_pending:4, local:37, blocked:4, ...}, pipelines:[{id,name,priority,status} x113], links:{documentation,liveCapabilities}}`.
`GET /api/openapi.json` -> 200, OpenAPI 3.1.0, `servers:[{url:"https://civicsignal.chesterhillsolutions.ca"}]`, `security:[{workspaceKey:[]}]`, bearer scheme, 8 core paths. `/api/bills/openapi.json` and `/api/debates/openapi.json` -> 200.

---

## Data scientist - minor

### D1. No export or bulk format is advertised (minor)

- **Tried:** read the manifest `endpoints`, `/docs`, and the pipeline docs for an export/download format.
- **Expected:** a CSV/JSONL/Parquet export, or an explicit statement that only paged JSON is offered.
- **Actual:** the manifest lists 12 endpoint paths, all JSON retrieval; `/docs` has no export/download wording (the only "export" hits in its HTML are JavaScript `hasDefaultExport` module metadata).
- **Severity:** minor.
- **Recommendation:** document an export endpoint or state plainly that paged JSON is the only output format.

### D2. A year outside a station's coverage returns an empty 200 with no explanation (polish)

- **Tried:** `GET /api/hydat/series/01AA002?series=flow&year=1800`.
- **Expected:** either a coverage error or an explicit "no data for this year" marker.
- **Actual:** 200 `{"schemaVersion":1,"data":{"release":{"id":"20261019",...},"station":"01AA002","series":"flow","year":1800,"days":[]},...}`. The station lookup reports flow coverage `firstYear:1967, lastYear:1977, days:3522`, and the series response carries no coverage bounds.
- **Severity:** polish.
- **Recommendation:** include `firstYear`/`lastYear` (or a note) in the series response when the requested year is outside coverage.

**Pass:** the station response is structured and well-attributed: release id/date, station fields, per-series coverage, and ECCC byline, OGL-Canada 2.0 licence URL, source URL and the notice "Derived from HYDAT; not the official record."

---

## Open-data researcher - minor

### O1. The manifest says HYDAT is unavailable while HYDAT serves data (minor)

- **Tried:** read `unavailableCoverage` in the manifest, then `GET /api/hydat/station/01AA002`.
- **Expected:** the source inventory agrees with what the surface serves.
- **Actual:** manifest `unavailableCoverage` contains `{corpusId:"hydat", title:"HYDAT historical hydrometric data", reason:"No queryable edition was verified on this deployment."}`, and there is no `/api/hydat` entry in `endpoints`. The live lookup returns 200 with station, series coverage and attribution.
- **Severity:** minor (trust in the inventory; the data itself works).
- **Recommendation:** add the served HYDAT lookup to `sources`/`endpoints`, or scope the coverage wording to "corpus retrieval" so it cannot be read as "HYDAT is dead".

**Pass:** the rest of the inventory is useful: 18 sources with status and editions (statutes 2, committees 2, committee-calls 2, canada-gazette 166, gazette-changes 4; 5 disabled, 2 empty, 2 unavailable), statutes coverage 277,666 rows at revision `855cdfc65207a6906c414e09a77d7f93267c5356`, asOf 2026-11-16, plus 9 unavailable corpora each with a reason.

---

## Ops engineer - minor

### P1. Cache policy is inconsistent across public routes (minor)

- **Tried:** `GET` every public route and read `cache-control`.
- **Expected:** an explicit policy per class of content.
- **Actual:**
  - `public, max-age=300`: `/api/pipelines`, `/docs/pipelines.md`
  - `public, max-age=3600, stale-while-revalidate=86400`: `/api/hydat/station/*`
  - `no-store`: HYDAT errors, the branded 404
  - **missing entirely:** `/`, `/llms.txt`, `/.well-known/civicsignal.json`, `/auth.md`, `/docs/agents.md`, `/health`, `/api/openapi.json`, `/api/geds/openapi.json`
  - `/health` in particular should not be cacheable.
- **Severity:** minor.
- **Recommendation:** set an explicit policy per class (manifest short TTL, OpenAPI `max-age=300`, `/health` `no-store`) and assert it in a test.

**Pass:** `/health` -> 200 `{"ok":true,"product":"CivicSignal"}`; `x-content-type-options: nosniff` and HSTS on every response observed; CSP, referrer policy and frame options present; 401 carries `WWW-Authenticate: Bearer realm="CivicSignal"`.

---

## Product manager - minor

### M1. The landing page does not disclose pre-alpha (minor)

- **Tried:** `GET /` and grep for "pre-alpha"; compare with the manifest, `/llms.txt`, `/docs/agents.md`.
- **Expected:** the public landing page states the same product maturity as the machine docs.
- **Actual:** no occurrence of "pre-alpha" in the landing HTML; manifest `version` is `0.1.0-pre-alpha`, `/llms.txt` says "CivicSignal is in pre-alpha", `/docs/agents.md` says "CivicSignal is in pre-alpha".
- **Severity:** minor.
- **Recommendation:** add a visible pre-alpha notice/badge to `/`.

**Pass:** one public surface holds: every live URL points at `civicsignal.chesterhillsolutions.ca`, and `api.civicsignal.chesterhillsolutions.ca` is NXDOMAIN ("curl: (6) Could not resolve host"), matching `docs/PUBLIC-SURFACE.md`. Machine-transcript labelling could not be observed on the public surface (Hansard sources are `empty`), so it is not rated either way.

---

## QA engineer - minor

### Q1. `HEAD /` returns 404 while `GET /` returns 200 (minor)

- **Tried:** `curl -I https://civicsignal.chesterhillsolutions.ca/` and the same with `-X GET`.
- **Expected:** HEAD mirrors GET without a body (and `docs/PUBLIC-SURFACE.md` says the proxy converts HEAD to GET and drops the body).
- **Actual:** `GET /` -> `HTTP/2 200` (8,448-byte HTML); `HEAD /` -> `HTTP/2 404` with a 716-byte error page. `HEAD /api/pipelines` -> 200 and `HEAD /api/statutes` -> 401 are correct, so the bug is on the Home-served root.
- **Severity:** minor.
- **Recommendation:** treat HEAD as GET on Home routes at minimum for `/`, so uptime probes and agents do not read the product as down.

### Q2. 405 responses have an empty body (polish)

- **Tried:** `POST /api/pipelines`.
- **Expected:** the documented error envelope `{error, code, correlationId, timestamp}`.
- **Actual:** `HTTP/2 405`, `allow: GET, HEAD, OPTIONS`, `content-length: 0`, no content-type, 0-byte body.
- **Severity:** polish.
- **Recommendation:** return the JSON error envelope with `METHOD_NOT_ALLOWED`.

### Q3. Trailing slashes 404 instead of redirecting (polish)

- **Tried:** `GET /api/pipelines/`, `GET /api/openapi.json/`.
- **Expected:** either the same resource or a 308 to the canonical path.
- **Actual:** `HTTP/2 404` JSON `{"error":"No route for /api/pipelines/","code":"NOT_FOUND","correlationId":"req_...","timestamp":...}` (same shape for the OpenAPI path), while the unslashed routes are 200.
- **Severity:** polish.
- **Recommendation:** 308 to the canonical path or accept both.

### Q4. HYDAT errors do not follow the API error contract (polish)

- **Tried:** `GET /api/hydat/station/not-a-station`, `GET /api/hydat/station/99ZZ999`, `GET /api/hydat/series/01AA002?year=abc`.
- **Expected:** the documented `{error, code, correlationId, timestamp}` envelope.
- **Actual:** `400 {"error":"invalid station"}`, `404 {"error":"unknown station"}`, `400 {"error":"year must be exactly one integer between 1800 and 2100"}` - terse, no code or correlation id.
- **Severity:** polish.
- **Recommendation:** reuse the shared error envelope (or document the HYDAT error shape).

**Pass:** a 7,000-character query string on `/api/pipelines` -> 200 (unknown params ignored, no 414); unknown path -> branded 404 HTML with `noindex`; `OPTIONS /api/statutes` -> 204 with CORS allow-origin/methods/headers.

---

## Data journalist - pass

- **Tried:** `GET /docs/pipelines.md` and `GET /api/pipelines`.
- **Expected:** a story-ready inventory.
- **Actual:** the doc (200, 12,947 bytes) defines every status (`scheduled` = recurring intake with native run evidence, `blocked` = established route failed, etc.) and lists 113 families; the API returns the same 113 with P1 54 / P2 51 / P3 8 and `scheduled` 68 / `scheduled_pending` 4 / `local` 37 / `blocked` 4, dated asOf 2026-12-03. Blocked families (e.g. PAR-11 petitions, PAR-12 committees, LAW-10 tribunal decisions) are visible story leads.
- **Finding:** none. The snapshot is 10 days old at test time, but the doc states its date, so it is honest rather than stale-looking.

---

## Security researcher - pass

- **Tried:** `GET /api/statutes` and `GET /mcp` without credentials; grepped every captured body for key material, internal hostnames and `workers.dev`; resolved the closed host.
- **Expected:** clear 401s, no secret or internal-URL leakage, and no answer from the closed API host.
- **Actual:**
  - 401 body (166 bytes): `{"error":"A Bearer API key is required.","code":"KEY_REQUIRED","correlationId":"req_mxm66jgzbpnbq5ahbr","timestamp":1797186065939,"retrieval":[]}` with `www-authenticate: Bearer realm="CivicSignal"`. No key material, stack trace or internal URL.
  - No occurrence of `api.civicsignal` or `workers.dev` in any live body; the only external URLs are the documented source/attribution links (wateroffice.ec.gc.ca, open.canada.ca, api.geds-sage.gc.ca in the GEDS OpenAPI description).
  - `api.civicsignal.chesterhillsolutions.ca` does not resolve (`curl: (6) Could not resolve host`), so the closed host is silent.
- **Finding:** none.
