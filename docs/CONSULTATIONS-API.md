# Federal consultations API

The consultations preview serves the Government of Canada's published catalogue of departmental consultations in both languages as **metadata only**. The public pre-alpha scope was signed under D-08 on 2026-12-18 under the **Open Government Licence – Canada** (`ca-ogl-lgo`). Set `CONSULTATIONS_PREVIEW=on` and bind the catalogue as `CONSULTATIONS_DB`. Deployments that share the main database use `CIVIC_DB` as the default. The API emits no description prose, excerpts/snippets, rationale, target audience, outcome reports or report links, participation notices, submissions, or linked department notice text; missing required metadata or rights fails closed (HTTP 503).

The catalogue is [Open Dialogue – Consultations](https://open.canada.ca/data/en/dataset/7c03f039-3753-4093-af60-74b0f7b2385d) from the Open Government Portal. The intake reads the published CSV and the publisher's schema JSON:

- `https://open.canada.ca/static/consultations_open.csv`
- `https://open.canada.ca/data/recombinant-published-schema/consultations.json`

Every response carries a `rights` block with the OGL – Canada attribution (including the prescribed statement "Contains information licensed under the Open Government Licence – Canada."), licence name and URL, portal dataset URL, conditions and `metadataOnly: true`. The November 24, 2026 historical observation holds 5,208 rows from 62 institutions, in English and French. The hosted staging D1 retained the 2026-12-17 observation (read-only check: 5,225 records; the coverage endpoint returns the authoritative counts and gaps).

## Identity

A registration number is **not** unique: `C-0000001` alone appears on 13 unrelated consultations from different departments. The identity is the pair `(owner_org, registration_number)`, written `owner_registration`, for example `esdc-edsc_C-1235757`. The department code is lowercased; the registration keeps the publisher's case because one department published `c-ISC0016` and `c-isc0016` as separate consultations.

## Records

Each public metadata record carries only the D-08 approved catalogue fields:

| Field | Meaning |
| --- | --- |
| `id`, `registrationNumber`, `ownerOrg`, `institution` | Composite identity and bilingual publisher institution labels |
| `statusCode`, `status` | The publisher's code (`O`, `P`, `C`), bilingual label from the schema dictionary and `inferred` flag for `C` (the schema lists only longer closed variants) |
| `editions.en` / `editions.fr` | Per-language title, official HTTPS source link, source-link classification and visible gap flag. Descriptions and report links are **not** part of the public edition |
| `dates.start` / `dates.end` | The published consultation window, as dates |
| `subjects`, `partnerDepartments` | Publisher codes with the schema's bilingual labels when defined |
| `stateAtObservation`, `statusAgreesWithDates` | Derived from the dates at the time of the stored observation |
| `firstObservedAt`, `lastObservedAt`, `revision` | When CivicSignal first and last saw the record, and how many publisher changes it has made |
| `removedAt` | When a later full catalogue stopped listing the consultation; null while it is current |

The optional per-item catalogue boolean `reportAvailableOnline` is **not emitted** in the current approved scope (only the aggregate availability count appears in coverage). A description may be missing in one language: descriptions are excluded from hosted emission anyway and the missing-French-description count remains visible as a coverage gap without text. Titles are never borrowed across languages.

## Routes

| Route | Purpose |
| --- | --- |
| `/api/consultations?query=&language=` | Search selected-language catalogue metadata (titles, identity, institution, status wording/code and subject/partner labels); never descriptions |
| `/api/consultations/{id}` | Inspect one consultation metadata record and its metadata-only observed revisions |
| `/api/consultations/coverage` | Inspect counts, editions, link gaps, report availability counts, revision totals and stale/removed counts |
| `/api/consultations/openapi.json` | Discover the contract |

Search accepts only current records; a removed consultation drops out of search but remains retrievable by ID with its metadata history. Search accepts `query` (1–256 characters), `language` (`en` or `fr`), `state` (`open`, `planned`, `closed` or `unknown`), `institution` (department code), `subject` (publisher subject code), `asOf`, `offset` and `limit` (1–100, default 20). Title matches rank before other metadata matches; the rest are ordered by start date and ID. Each hit gives the selected edition's metadata: ID, registration, owner org, institution labels, language, title, official source link/gap, dates, computed state, status code/label and available edition languages. There is no description field, no `match.snippet` and no excerpt.

Lookup accepts `asOf` and returns the metadata record with its revision history, newest first, including a `removed` event when the publisher dropped it. `changedFields` is filtered to metadata field names (title, profile link metadata, dates, status, institution, subjects, partner departments, identity); description/report/prose field names are never emitted. The public route does not read `CONSULTATION_NOTICES_DB`; participation notices and notice sections/quotes are never emitted even if a local notice store is bound. An unknown ID returns HTTP 200 with `item: null` so a client can distinguish a missing record from a failed request.

Coverage accepts `institution` and `asOf` and returns the observation, rights, both source hashes, counts by state and status code, metadata completeness counts (missing FR title, missing FR description count only), English profile link kinds, the number of publisher rows marked as reporting available online (reports themselves are excluded), the revision row count, how many records a later catalogue dropped (`removed`), and how many current records are older than the current observation (`stale`).

## State on a date

`asOf` defaults to the request time. The state is computed from the dates, not from the status code:

| State | Rule |
| --- | --- |
| `planned` | `asOf` is before the start date, from 00:00 UTC |
| `open` | `asOf` is inside the window, end date included through 23:59:59.999 UTC |
| `closed` | `asOf` is after the end date |
| `unknown` | A date is missing |

The publisher's code and the dates disagree on 111 of the 5,208 historical rows, mostly `O` rows whose end date has passed. Both facts are returned; `statusAgreesWithDates` is false rather than one value silently replacing the other. At the November 24 historical observation the dates give **71 open, 10 planned, 5,127 closed**, while the codes give 122 `O`, 58 `P` and 5,028 `C`.

## Links

Profile links are classified from the publisher's cells (the raw cell prose is never emitted):

| `kind` | Meaning |
| --- | --- |
| `official` | An http(s) link to the department's notice. Public metadata emits `officialUrl` only when the URL is official **HTTPS**; an official HTTP URL falls back to the portal dataset URL with `sourceLinkGap: true` |
| `third-party-wrapper` | An Outlook Safe Links wrapper. The wrapper and its unwrapped target are **not** emitted; public metadata uses the portal dataset URL with `sourceLinkGap: true` |
| `missing` | An empty value or `N/A`; portal dataset fallback with `sourceLinkGap: true` |
| `unparsable` | Published text that is not a URL, such as a description in the link cell; text is not emitted and portal dataset fallback carries `sourceLinkGap: true` |

The portal fallback is the Open Government Portal dataset citation `https://open.canada.ca/data/en/dataset/7c03f039-3753-4093-af60-74b0f7b2385d`, visibly flagged as a gap; no guessed URLs are constructed from prose or wrapper targets. A value without a scheme is retried as `https://…` when it looks like a host and path during intake classification. The November 24 historical observation has 4,890 official, 3 wrapped, 209 missing and 106 unparsable English profile cells. OGL on the portal catalogue does not itself establish OGL/third-party/PII clearance for linked department notices, which are linked out to only and never copied.

## Example

```http
GET /api/consultations?language=en&query=artificial%20intelligence&asOf=2026-11-24T17:00:00Z HTTP/1.1
Authorization: Bearer <workspace-key>
```

```json
{
  "source": "canada",
  "observedAt": "2026-11-24T18:00:00.000Z",
  "asOf": "2026-11-24T17:00:00.000Z",
  "rights": {
    "attribution": "Contains information licensed under the Open Government Licence – Canada. Source: Government of Canada Open Dialogue – Consultations catalogue, Open Government Portal, published by the Privy Council Office. Metadata only; this is not the official version and is not endorsed by the Government of Canada.",
    "licence": "Open Government Licence - Canada",
    "licenceUrl": "https://open.canada.ca/en/open-government-licence-canada",
    "datasetUrl": "https://open.canada.ca/data/en/dataset/7c03f039-3753-4093-af60-74b0f7b2385d",
    "conditions": ["…"],
    "metadataOnly": true
  },
  "items": [{
    "id": "esdc-edsc_C-1235757",
    "registrationNumber": "C-1235757",
    "ownerOrg": "esdc-edsc",
    "institution": {
      "en": "Employment and Social Development Canada",
      "fr": "Emploi et Développement social Canada"
    },
    "language": "en",
    "title": "Early Engagement on Phase 2 Digital Technologies Accessibility Regulations",
    "officialUrl": "https://www.canada.ca/en/employment-social-development/programs/accessible-canada/consultation-accessibility-regulations-information-communication-technologies-phase-two.html",
    "sourceLinkKind": "official",
    "sourceLinkGap": false,
    "dates": { "start": "2026-10-27", "end": "2027-01-29" },
    "state": "open",
    "statusCode": "O",
    "status": { "en": "Open – Accepting Input", "fr": "Ouverte – Avis acceptés", "code": "O", "inferred": false },
    "editions": ["en", "fr"]
  }],
  "nextOffset": null
}
```

The same record is `closed` for `asOf=2027-03-01T00:00:00Z`. Citing it means citing the department's published notice through `officialUrl` (or the gap-flagged portal dataset link), together with the dates and the status code. Programme descriptions, outcome reports and participation notices are deliberately outside this metadata response.

## Refresh and revisions

```sh
bun scripts/materialize-consultations.ts \
  --csv https://open.canada.ca/static/consultations_open.csv \
  --schema https://open.canada.ca/data/recombinant-published-schema/consultations.json \
  --db data/corpus/consultations/catalogue.sqlite \
  --observed-at 2026-11-24T17:00:00Z \
  --receipt dist/consultations/receipt.json
```

Run it on a cadence and keep the receipt. The November 24 refresh took about 5 seconds including the 6.8 MB download and the schema; measure the interval before scheduling it under D-08. `bun run refresh:consultations` runs the same command against the published URLs.

The materializer archives both originals under `sources/<sha256>` (private provenance/replay copies, not public scope), validates the composite key and the dictionary labels, writes the catalogue and records in one transaction, and refuses an observation older than the stored one. A record's `revision` and a revision row appear only when the **publisher's** facts change: titles, descriptions, dates, links, report availability, subjects or partner departments. The state and its agreement with the status code are derived from the observation time, so a later observation that closes a record updates the row without inventing a publisher change. Public revision rows show only metadata `changedFields`; excluded field names are filtered out.

Replaying the same CSV produces zero added, changed, removed or stale rows and the same catalogue revision. In the recorded run, extending one consultation's end date and adding its report produced a single `changed` event with `dates.end`, `report.url` and `report.available` paths (the public API filters excluded report paths); observing the same extended catalogue 20 days later produced no event. A row that disappears from a later full catalogue records a `removed` revision, keeps its last listing metadata, and is excluded from search; if it reappears it records an `added` revision and is current again.

Each run also writes a change digest to the receipt:

```json
"changes": {
  "added": 0,
  "removed": 1,
  "categories": { "end-extended": 0, "end-shortened": 0, "start-moved": 0,
    "status-changed": 0, "report-changed": 0, "edition-changed": 0, "other": 0 },
  "sample": [{ "id": "ic_C-0058", "event": "removed", "categories": [], "changedFields": [] }]
}
```

A record may appear in several categories; `sample` holds at most 50 entries ordered by ID. An unchanged run returns all zeros and an empty sample, which is the operational signal that the publisher has not moved.

The November 24 receipt and acceptance measurements are in
[consultations-catalogue.json](evidence/2026-11-24/consultations-catalogue.json).

## Workspace feed adapter

`GET /api/workspace/feed` includes the `consultation` source when
`CONSULTATIONS_PREVIEW=on` and `CONSULTATIONS_DB ?? CIVIC_DB` is bound. With the flag
off it reports `not-covered`; missing storage reports `unavailable`; an absent
catalogue, an empty catalogue and a request without a watch term are reported
without a completeness claim. The adapter reads only columns common to the local
preview table and the staging `consultations_records` view.

Only current records (`removed_at IS NULL`) are searched and emitted, using
language-scoped exact normalized terms and exclusions over metadata only. Each
record is metadata-only and edition-specific: source-stated title, issuer/owner
org and status label, source-stated start/end dates (day precision) only when
present, language, attribution (including the OGL – Canada statement, licence and
dataset links and non-endorsement notice) and the publisher's HTTPS official
profile link. Descriptions, submissions, outcome/what-we-heard reports, report
links, participation notices and inferred deadlines are not emitted. Wrapped,
unparsable, missing or non-HTTPS profile links are skipped and counted as
coverage gaps. Long identifiers are SHA-256-hashed into a bounded `consultation:`
record key.

The coverage note reports the catalogue `observedAt`, revision, current record
counts by date-derived state and publisher status code, removed/stale counts,
revision count, missing FR titles/descriptions and English profile-link gap
classes. This is retained-catalogue metadata coverage only, not a claim of
complete consultation notices, outcomes or bilingual parity.

### Hosted pre-alpha enablement (2026-12-18)

D-08 was signed on 2026-12-18 for the metadata-only catalogue scope above. The
register and policies were updated, the fail-closed metadata gate and deny-tests
were added, and the API worker binds the staging D1
`civicsignal-stage-consultations` (`ef80296e-8122-43e9-a8bc-c5e60941bd08`) with
`CONSULTATIONS_PREVIEW=on` through `services/api-worker/cloudflare.config.ts`.
No DB migrations were applied. API worker version
`9ed3783c-c3b4-4e52-89ca-d00667f3d8b5` (deployment
`b19dfa51-6e2d-479f-8a77-8bde41a9bbb9`) was deployed solely for the API worker;
Home was not deployed. The public route does not read any notice store;
descriptions, reports, notices and submissions cannot be emitted.

Hosted staging coverage verified authenticated on 2026-12-18 (retained
2026-12-17T15:15:00.000Z observation): 5,225 current records (79 open, 7 planned,
5,139 closed; status codes 5,037 C / 131 O / 57 P; 0 removed, 0 stale; 0 missing
FR titles; 4,904 official / 3 third-party-wrapper / 210 missing / 108 unparsable
English profile links; 780 rows with publisher report availability; 5,252
revisions). These are retained-catalogue counts and gaps, not a live publisher
count or completeness claim. Recurring refresh scheduling and cadence remain
separate operational work; any description/outcome/notice/submission feature or
per-item report flag requires separate D-08 review. A signed-in Home Feed visual
check remains for CoS because no signed-in workspace browser session was used.

## Known limits

- The intake serves the catalogue metadata and links to each department notice. The notice holds the participation instructions and its own terms; notice bodies, outcome reports and submissions are out of the approved hosted scope. The [master plan](PLAN.md#current-corpus-pipelines-and-apis) tracks separate lanes.
- Profile cells published as prose are not emitted and receive the gap-flagged portal fallback: 106 English and 124 French cells were `unparsable` at the historical observation; official HTTP profile links also fall back to the portal link with a visible gap flag.
- The label for `C` is inferred. The publisher's schema defines `O`, `P` and the longer closed variants (`CA`, `CN`, `CR`, `NF`), but not the `C` the CSV uses.
- A row dropped from the catalogue is recorded as removed, but a formal withdrawal is not distinguished from a change in the catalogue's own scope.
- OGL – Canada covers the portal catalogue metadata; it does not establish that every linked department notice or report is OGL or free of third-party/personal information. Those remain excluded and require separate review.
