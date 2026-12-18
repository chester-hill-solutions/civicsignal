# Licence register

Every corpus this product touches, the reproduction regime its source actually
permits, and what that means for what leaves the building.

**This document and `src/corpora/policies.ts` are the same fact in two forms.** The
TypeScript is the enforcement point — `src/licensing.ts` strips an item to its policy
before it can be emitted, so a route cannot leak a corpus it has no right to
redistribute. If you change one, change the other. The test suite in
`test/licensing.test.ts` asserts the boundaries hold.

## The short version

| Corpus | Regime | Commercial? | What we may emit |
|---|---|---|---|
| Federal statutes and regulations | Open Government Licence – Canada | **Yes** | Full section text, with attribution |
| Ontario statutes and regulations | Crown copyright — reproduction permitted | **Yes** | Full section text, with attribution |
| Federal and provincial election results | Open Government Licence – Canada | **Yes** | Full data |
| House of Commons debates (Hansard) | Crown copyright | **No** | Short excerpt + speaker + date + link |
| Senate debates (Hansard) | Senate reproduction terms | **No** | Short excerpt + speaker + date + section link |
| ParlVu live proceedings (House AV) | House of Commons permission; robots `Disallow: /` | Metadata only (facts are not copyrightable) | Meeting metadata and the official player link, with ParlVu/Hansard attribution; no media, playlist, transcript or measured excerpt redistributed. Enabled on the single public surface; robots/rights questions open. |
| Provincial legislative debates | Crown copyright | **No** | Short excerpt + speaker + date + link |
| Canada Gazette | Crown copyright, mixed provenance | **No** | Metadata only |
| Bill status and identifiers | Crown copyright | Metadata only (facts are not copyrightable) | Identifiers, sponsor, stage, dates, link |
| News headlines and metadata | Per-publisher terms | Metadata only | Headline, outlet, timestamp, link |
| GDELT global press monitor | GDELT terms, attribution required | Metadata only | Headline, timestamp, link, tone |
| CanadaBuys tender notices and amendments (FIN-13) | Open Government Licence – Canada | **Yes** | Full record and amendments, with attribution and retrieval date |
| Notices of planned procurement and ACANs (FIN-14) | Open Government Licence – Canada | **Yes** | Full record, with attribution and retrieval date |
| CanadaBuys award notices and contract history (FIN-15) | Open Government Licence – Canada | **Yes** | Full record, with attribution and retrieval date; no cross-source totals |
| Proactive contract disclosures (FIN-16) | Open Government Licence – Canada | **No** in public M1 | Not emitted publicly until D-08 extends and PII is removed |
| NSERC CCI and ESDC funding opportunity metadata (D-08, 2026-12-18) | Canada.ca Terms and conditions — non-commercial reproduction only (no OGL claim) | **No** for hosted metadata; commercial use separately unapproved | Metadata only: source/item ID, language, title, status wording, availability, official HTTPS source URL, index URL, observed date, revision/history metadata, attribution, Terms link and coverage; no sections/programme terms, snippets, descriptions, awards or recipients |
| Government of Canada consultations catalogue metadata (PCO Open Dialogue; D-08, 2026-12-18) | Open Government Licence – Canada (ca-ogl-lgo) | **Yes** for catalogue metadata under OGL, subject to exclusions and third-party/PII/non-endorsement limits | Metadata only: composite ID/registration/owner org, institution labels, per-language titles/availability, dates, derived state, status code/labels, subject/partner codes and labels, official HTTPS profile URL or portal fallback with gap flag, observed timestamps, revision/metadata-only field names, hashes/coverage, attribution, OGL/dataset links; no descriptions, rationale, audience, outcome reports/links, participation notices, submissions or notice text |
| HYDAT historical hydrometric data (DAT-05) | Open Government Licence – Canada; ECCC data-server terms; Water Office byline | **Yes** for derived values | Station metadata and derived daily values, with attribution and a source link; never the raw database |

### Procurement — scoped D-08 sign-off

The product owner signed D-08 for three procurement sources on 2026-12-04:

- FIN-13, CanadaBuys tender notices and amendments.
- FIN-14, notices of planned procurement and ACANs.
- FIN-15, CanadaBuys award notices and contract history.

FIN-16, proactive contract disclosures, is **not signed**. It stays out of the public page. The
blocker is personal information: the source carries `buyer_name` and contact fields. Revisit only
after a row-level PII review and a new sign-off.

Conditions of the sign-off: attribution and a source URL on every page; the retrieval date; no
claim that the record is the official version; bilingual coverage where the publisher provides it;
the correction and removal rules in `SOURCE-CHANGE-FEEDS.md`; no totals across award notices,
contract history, and proactive disclosure.

The enforcement point for the procurement route is `src/procurement/licensing.ts`. It keeps the
FIN-13/14/15 public scope, blocks FIN-16 from public emission, and requires attribution and a
retrieval date on every public row. The test is in `test/licensing.test.ts`.

**Scoped public beta (2026-12-05):** the procurement record is live read-only at
`civicsignal.chesterhillsolutions.ca/en/record/{chainId}` (and `/fr/...`) from the retained
2026-11-29 edition under D-08 as above. FIN-16 proactive rows are stored privately and are
never emitted (live JSON carries `proactive: []`, `proactiveOmitted: true`,
`fin16Public: false`). This beta is not a validated release: V5.3 external validation and
the unrelated full-suite failures remain open. Receipt:
[`VERIFICATION.md`](product/procurement/VERIFICATION.md).

### Funding metadata — scoped D-08 sign-off (2026-12-18)

The product owner signed D-08 for **metadata-only pre-alpha/public, non-commercial-only** hosted use of:

- **NSERC College and Community Innovation (CCI)** funding opportunity metadata (NSERC, Canada.ca/GCDS).
- **ESDC** funding opportunity metadata (Employment and Social Development Canada, Canada.ca).

**Exact source terms and evidence (checked 2026-12-17/18, read-only):**
- [Canada.ca Terms and conditions](https://www.canada.ca/en/transparency/terms.html) — linked from the ESDC and NSERC page footers; accessed in browser 2026-12-17 local / 2026-12-18 UTC window; page date modified 2025-09-05. Non-commercial reproduction is permitted without charge or further permission with due diligence on accuracy, complete title and author where available, and an indication that the reproduction is a copy of the version at the original URL. Commercial reproduction requires prior written permission from the copyright administrator unless otherwise specified. Some content may be third-party copyright.
- [ESDC English funding index](https://www.canada.ca/en/employment-social-development/services/funding/programs.html) and [French index](https://www.canada.ca/fr/emploi-developpement-social/services/financement/programmes.html) — browser HTTP 200, accessed 2026-12-17 local. No OGL statement found; footers link to the Terms/privacy pages.
- [NSERC English CCI index](https://nserc-crsng.canada.ca/en/funding/funding-opportunity?field_program_type_unique%5B891%5D=891) — HTTP 200 via curl 2026-12-18T01:21:48Z; [French index](https://nserc-crsng.canada.ca/fr/financement/possibilite-de-financement?field_program_type_unique%5B891%5D=891) — HTTP 200 via curl 2026-12-18T03:04:55Z; [example detail page](https://nserc-crsng.canada.ca/en/funding-opportunity/applied-research-and-development-grants) — browser HTTP 200, accessed 2026-12-17 local. No OGL statement found; GCDS footer links to the Canada.ca Terms.
- Evidence and open limits are recorded in
  [D08-SOURCE-RIGHTS-BRIEF.md](product/monitoring/D08-SOURCE-RIGHTS-BRIEF.md). No publisher written confirmation was obtained and no outreach was made. This is not a legal opinion on copyright in titles, status labels or factual metadata.

**Approved scope:** catalogue metadata only — source identifier (`nserc`/`esdc`), item ID with publisher prefix, language, title, normalized status and publisher status wording, availability flag, official HTTPS source/index URLs, observed/retrieval timestamp, revision and metadata-only revision events, attribution, Canada.ca Terms label/link, non-commercial notice, non-endorsement/not-official notice, and coverage/gap counts. **Excluded:** `sections` and all programme terms, snippets/excerpts, descriptions/summaries, application packages/forms/attachments, awards/recipients/appropriations, third-party linked content, logos, and unobserved historical calls.

**Conditions and limitations:** Show the Canada.ca Terms link and publisher attribution (NSERC or ESDC, Government of Canada), an official HTTPS source link on every item/page, and the observed/retrieval date; do not claim the record is the official version or endorsed by the Government of Canada. **Do not label NSERC/ESDC metadata as Open Government Licence – Canada.** Commercial use is **not approved**; commercial reproduction requires prior written permission and remains a separate D-08 review. Private hash-addressed acquisition archives stay private; public history retains metadata only and must not republish last full terms text. Cadence/freshness caveats and bilingual gaps remain as disclosed in the brief (stored Nov 23–24 observations; live counts must be re-observed rather than assumed).

**Enforcement:** policies in `src/corpora/policies.ts` (`funding-canada`), fail-closed metadata-only gate in `src/corpora/metadata-scope.ts`, metadata-only response schemas/routes in `src/routes/funding.ts` and `src/routes/funding-openapi.ts`, workspace feed attribution in `src/routes/funding-feed.ts`, and boundary tests in `test/licensing.test.ts`, `test/funding-api.test.ts` and `test/funding-workerd.test.ts`. Hosted pre-alpha flags were enabled only after the gate/tests passed (see API worker pre-alpha enablement below).

### Government of Canada consultations catalogue metadata — scoped D-08 sign-off (2026-12-18)

The product owner signed D-08 for **metadata-only pre-alpha/public** hosted use of the Open Dialogue – Consultations catalogue metadata published by the Privy Council Office on the Open Government Portal.

**Exact source terms and evidence (checked 2026-12-18, read-only):**
- [Open Government Licence – Canada](https://open.canada.ca/en/open-government-licence-canada) — HTTP 200, fetched 2026-12-17T20:46:47Z; page date modified 2022-12-02. Grants a worldwide, royalty-free, perpetual, non-exclusive licence including for commercial purposes, requires source acknowledgement/OGL link and the prescribed statement "Contains information licensed under the Open Government Licence – Canada." where no specific statement applies, and excludes personal information, third-party rights not authorized to license, names/crests/logos/official symbols and other IP; non-endorsement, as-is/no warranty, Ontario law.
- [Consultation dataset page (English)](https://open.canada.ca/data/en/dataset/7c03f039-3753-4093-af60-74b0f7b2385d) — HTTP 200, fetched 2026-12-18T03:05:02Z; displays Licence: Open Government Licence - Canada; publisher PCO / Consultations and Public Engagement; frequency Continual; record modified 2026-12-17; released 2018-11-26; temporal coverage from 2016-04-01.
- [Dataset page (French)](https://ouvert.canada.ca/data/fr/dataset/7c03f039-3753-4093-af60-74b0f7b2385d) — HTTP 200, fetched 2026-12-18T03:05:02Z; displays `Licence : Licence du gouvernement ouvert - Canada`.
- [CKAN metadata API](https://open.canada.ca/data/api/3/action/package_show?id=7c03f039-3753-4093-af60-74b0f7b2385d) — HTTP 200, fetched 2026-12-18T03:07Z; `license_id: ca-ogl-lgo`, `license_title: Open Government Licence - Canada`, `license_url`, organization `pco-bcp`, `metadata_modified: 2026-12-17T21:51:12Z`.
- [Published schema](https://open.canada.ca/data/recombinant-published-schema/consultations.json) — HTTP 200, 42,192 bytes, fetched 2026-12-18T03:07Z. [Full CSV](https://open.canada.ca/static/consultations_open.csv) and [current CSV](https://open.canada.ca/static/current_consultations_open.csv) — HTTP 200 HEAD 2026-12-18T03:07:25Z.
- Evidence and open limits are recorded in [D08-SOURCE-RIGHTS-BRIEF.md](product/monitoring/D08-SOURCE-RIGHTS-BRIEF.md). OGL on the portal catalogue is **not** evidence that every linked department notice/report is OGL or free of third-party/PII issues; this is not a legal opinion or privacy review of excluded prose.

**Approved scope (metadata fields only):** composite consultation ID `owner_registration` (`ownerOrg` lowercased + publisher registration case preserved), `registrationNumber`, `ownerOrg`, bilingual institution labels; titles per language edition and language-edition availability; start/end dates, derived state (`planned`/`open`/`closed`/`unknown`) at `asOf`, `stateAtObservation`, publisher `statusCode` and bilingual status labels (including inferred `C` flag) and `statusAgreesWithDates` when present; publisher subject and partner-department codes with bilingual labels when defined; official HTTPS profile URL where `kind=official`, otherwise the Open Government Portal dataset URL with a visible gap flag (no guessed/unwrapped URLs); `firstObservedAt`, `lastObservedAt`, `revision`, `removedAt`, metadata-only revision events (`changedFields` limited to metadata field names), catalogue observation time/revision, CSV/schema hashes and coverage/gap counts; attribution, OGL – Canada licence name/URL, dataset link, observed/retrieved date and non-endorsement/not-official notice. The optional per-item `reportAvailableOnline` boolean is **not emitted** pending a separate owner opt-in; only the aggregate availability count in coverage is retained.

**Excluded from every public/hosted path:** descriptions and excerpts/snippets; `rationale`; `target_participants_and_audience` and other prose; outcome reports/links ("What we heard", PDFs/outcome content); participation notices and their sections/quotes/notices; submissions, comments, responses and personal information; linked department notice body text; guessed translations or borrowing one language's title for the other.

**Conditions and limitations:** carry OGL – Canada attribution including the prescribed statement, OGL link, portal dataset link, official source link or gap-flagged portal fallback, observed date, and non-endorsement notice on every item/page; show missing-language/link/profile gaps rather than inventing values; keep `statusAgreesWithDates` disagreements visible rather than silently reconciling; removed rows remain retrievable by ID with metadata history and are excluded from current search. OGL's commercial permission may be relied on for catalogue metadata only, subject to PII/third-party/symbol exclusions. Private archived CSV/schema originals stay private. Notice/outcome lanes remain separate and are not approved hosted content by this decision.

**Enforcement:** policies in `src/corpora/policies.ts` (`consultations-canada`), fail-closed metadata-only gate in `src/corpora/metadata-scope.ts`, metadata-only response schemas/routes in `src/corpora/consultations.ts`, `src/routes/consultations.ts` and `src/routes/consultations-openapi.ts`, feed attribution and metadata in `src/routes/consultations-feed.ts` and `src/web/policy-file-feed.ts`, proof/evidence schema and validation in `src/web/policy-evidence.server.ts`, evidence persistence and migration `services/home/auth-migrations/0029_policy_file_consultation_evidence.sql`, and tests in `test/licensing.test.ts`, `test/consultations-api.test.ts`, `test/consultations-contract.test.ts`, `test/policy-consultation-evidence.test.ts`, `test/policy-consultation-evidence.workerd.test.ts`, `test/workspace-feed-consultations.test.ts` and `test/workspace-feed-consultations.workerd.test.ts`. The public route never reads `CONSULTATION_NOTICES_DB` and tests prove notices do not leak even when bound.

**Workspace feed and saved evidence (delivered in source tree, 2026-12-18):** within the same signed D-08 metadata-only scope, consultation catalogue rows in the file feed and cross-file Feed can now be saved to a file and added to a brief through the shared server-issued-proof path (`createEvidenceProofs` / `issueEvidenceProof` / `saveSourceEvidence` / `addEvidenceToBrief`). Shared attribution wording and OGL/dataset links live in `src/corpora/consultations.ts` so the feed notice, proof attribution and saved evidence cannot drift. The feed row emits only strict metadata-only consultation fields; proofs and saved `metadata_json` contain only the approved catalogue metadata plus attribution, OGL – Canada licence name/URL, portal dataset URL, observation timestamps and revision metadata, with strict schema checks and a database INSERT trigger rejecting excerpts, anchors, chamber/speaker values, wrong kind/revision basis, extra metadata keys or mismatched identity. Saved evidence, observations, brief snapshots and reader surfaces never include descriptions, rationale, target audience, outcome reports or report links, participation notices, submissions, notice text, excerpts or body text. Funding evidence expansion, publications, written questions, ordinary Gazette watch rows and other S4 source types remain read-only/deferred. Hosted use requires an operator to apply additive migration `services/home/auth-migrations/0029_policy_file_consultation_evidence.sql` and redeploy the API worker and Home; the migration was not applied and nothing was deployed by this change. This is not a hosted deployment claim.

### Hosted pre-alpha enablement — 2026-12-18 (API worker `civicsignal`)

- **Config:** `services/api-worker/cloudflare.config.ts` binds `FUNDING_DB` → `civicsignal-stage-funding` (`0d4ddb86-5b28-44b5-b34d-7aa249ada551`) with `FUNDING_PREVIEW=on`, and `CONSULTATIONS_DB` → `civicsignal-stage-consultations` (`ef80296e-8122-43e9-a8bc-c5e60941bd08`) with `CONSULTATIONS_PREVIEW=on`. Existing custom domain, `workersDev:false`, `previewUrls:false`, bills config and secret bindings preserved. No Home deploy; no DB migrations/changes.
- **Read-only staging verification:** both staging D1 schemas present (funding tables incl. `funding_catalogues`/`funding_editions`/`funding_versions`/`funding_sections`; consultations `consultations_catalogues`, `consultation_items`, `consultations_revisions` and the `consultations_records` view).
- **Protected pre-deploy backup (outside repo):** `/Users/ladmin/.local/share/civicsignal-d08-backups/2026-12-18-api-preaflip` (mode 700 dir / 600 files): current worker versions/deployments JSON; pre-deploy latest was version `3600f2a2-5eb1-45f2-9fe2-51952be74d2e` (#45), deployment `dcc31999-49b1-4103-b08c-bc34f8094161`.
- **Deploy:** `scripts/deploy-cf.sh --execute --only api-worker --tag d08-metadata-prealpha --account ad5ec479b9a421faa2ed06c3d1c2b23a`; new API worker version `9ed3783c-c3b4-4e52-89ca-d00667f3d8b5` (#46), deployment `b19dfa51-6e2d-479f-8a77-8bde41a9bbb9` (custom domain `api.civicsignal.chesterhillsolutions.ca`, 100%). Bindings diff vs #45: only `FUNDING_DB`, `FUNDING_PREVIEW`, `CONSULTATIONS_DB`, `CONSULTATIONS_PREVIEW` added; no bindings removed; secret bindings `ENCODER_TOKEN`, `ENCODER_URL`, `JEV_KEY` preserved; other preview flags preserved.
- **Public/authenticated checks:** `/health` 200; manifest/`llms.txt` 200 with `nserc`, `esdc` and `consultations` `available`; unauthenticated feed/record/related and data endpoints 401; authenticated search/lookup/versions/coverage responses carry metadata-only `rights` and contain no excluded keys. Hosted coverage: NSERC 10 editions (5 EN + 5 FR, 0 gaps); ESDC 192 editions (96 EN: 86 searchable + 10 metadata-only; 96 FR: 84 searchable + 12 metadata-only; 48 gaps); consultations 5,225 current records (79 open, 7 planned, 5,139 closed; 5,037 C / 131 O / 57 P; 0 removed, 0 stale; 0 missing FR titles; 4,904 official / 3 wrapped / 210 missing / 108 unparsable English profile links; 780 report-available rows; 5,252 revisions). Response files saved under the protected backup folder `post-deploy-evidence/`.
- **Remaining:** recurring refresh scheduling/cadence; commercial permission for NSERC/ESDC; separate review for description/outcome/notice/submission features or per-item report flag; signed-in Home Feed visual check still for CoS (browser connected but no signed-in workspace session used; Home not deployed).

## The two that decide the product

### Statutes — clean, and the reason the product is sellable

The **Reproduction of Federal Law Order** (SI/97-5, P.C. 1996-1995, 19 December 1996)
is an Order in Council under s.12 of the Copyright Act that grants blanket permission
to reproduce primary legal information:

> Anyone may, without charge or request for permission, reproduce enactments and
> consolidations of enactments of the Government of Canada, and decisions and reasons
> for decisions of federally-constituted courts and administrative tribunals, provided
> due diligence is exercised in ensuring the accuracy of the materials reproduced and
> the reproduction is not represented as an official version.

There is no fee and no permission requirement, and the Order is not limited to
non-commercial use. Two conditions attach: exercise due diligence on accuracy, and do
not represent the reproduction as an official version. Both are enforced by the
`attribution` string on the corpus policy.

Ontario's position is equivalent: the Government of Ontario permits any person to
reproduce the text and images of statutes, regulations and judicial decisions without
seeking permission and without charge, provided the copy is accurate, is not
represented as an official version, acknowledges Crown copyright, and carries the
notice that it is an *"unofficial version of Government of Ontario legal materials."*
Yukon and Nunavut grant comparable permission. Other provinces set their own policies
and must be checked individually before their material is added.

**Known ambiguity, recorded honestly:** the Order permits *reproduction*. Whether it
extends to the separate copyright right to *communicate to the public* — and whether it
extends to Canadian law accessed from outside Canada — is not settled. The Order also
does not cover provinces or municipalities. We therefore attribute, we link to the
official source for every item, and we do not present any output as the official text.

### Debates — the boundary that shapes the design

Use the House Speaker's permission for federal Hansard. It permits accurate
non-commercial reproduction presented as unofficial. The general permission
excludes commercial use. The Office of the Speaker accepts written applications
for authorization. The House publishes XML as open data, subject to the source's
reuse terms. [House terms](https://www.ourcommons.ca/en/important-notices) ·
[House open data](https://www.ourcommons.ca/en/open-data)

The Senate publishes separate terms permitting accurate, unofficial reproduction and
excluding use for financial gain. The local Senate adapter applies its own `cite-only`
policy and links to the official transcript section. Commercial use remains a D-08
decision. [Senate terms](https://sencanada.ca/en/intellectual-property/)

Ontario is explicit: the Speaker's permission covers using excerpts "without charge"
for uses that are "reasonable, fair and non-commercial, and must credit the Assembly."
**Non-commercial only.**

CivicSignal's debates policy is `cite-only`. It retains the speaker, sitting date,
and official citation. Where excerpt use is permitted, the adapter can return
up to 400 characters of attributed text. The cap is CivicSignal's product limit.
Commercial plans for indexing and excerpt delivery need a documented basis for
the intended use. Confirm that basis before publishing a commercial Hansard feature.

The local importer stores short excerpts. The shared corpus policy excludes full
speech bodies from cite-only responses.

### ParlVu live proceedings — enabled on metadata terms, rights questions open

ParlVu is the House of Commons live player. The live layer is enabled on the
single public surface (`civicsignal.chesterhillsolutions.ca` plus its API) on a
metadata-only basis: event identity, times, venue, channel, the official player
link-out, and the Hansard citation once published. No audio, video, playlist,
transcript or measured excerpt is emitted, proxied or re-hosted.

That is the smallest honest step, not a rights clearance. The published terms
permit accurate, unofficial, non-commercial reproduction, but `robots.txt` is
`Disallow: /`, distribution is not affirmatively permitted, commercial purpose
is excluded, and transcription/retention are unaddressed. The canonical player
URL is unconfirmed. The fetch policy is deliberately bounded (one day, one list,
at most twelve player pages, identified, 30 s cache, no crawl, no media) and the
rollback is a single flag. A Speaker authorisation or documented rights decision,
a D-08 sign-off for customer exposure, and the commercial/transcription decisions
remain open and are listed in
[parlvu/05-live-operations.md](parlvu/05-live-operations.md).

## News

RSS and page-watch feeds are governed by each publisher's terms, and they vary. The
news corpus is `metadata-only`: headline, outlet, timestamp, link, and whatever
classification we derived. Article text is never fetched, stored, or returned.

The wire already has a source policy (`feeds/sources.yaml` in the news pipeline), and
it is the right place to record which feeds permit what. A feed that forbids
aggregation is removed from the feed list, not filtered at emission time.

GDELT is a special case: it never provides article text at all — only headlines and
metadata — so there is nothing to republish. Its terms require attribution, which the
`gdelt` corpus policy carries.

## The Gazette

Canada Gazette notices are Crown copyright, but a Gazette notice can include material
submitted by private parties (public notices, applications), for which Crown copyright
is not assured. The Gazette is therefore `metadata-only` until the provenance of each
notice type is settled, and the ingest job must record which part of the Gazette a
notice came from.

The Gazette preview stores edition metadata, record titles, official links and
explicitly sourced dates. The API applies the `canada-gazette` metadata-only
policy. Hosted source use and refresh frequency remain open under D-08.

## Hydrometric archive (HYDAT)

HYDAT is the Water Survey of Canada's historical hydrometric database: a dated
SQLite release published by Environment and Climate Change Canada at
[collaboration.cmc.ec.gc.ca/cmc/hydrometrics/www](https://collaboration.cmc.ec.gc.ca/cmc/hydrometrics/www/).
DAT-05 retains it and serves station metadata plus year-scoped daily values. Terms
read on 2026-12-09:

- The [Open Government Portal record for Historical Hydrometric Data](https://open.canada.ca/data/en/dataset/1ee9e14d-0814-5201-a3be-705809d8ee0e)
  lists the HYDAT SQL directory as a resource under the **Open Government Licence –
  Canada** (version 2.0). The OGL permits copying, modifying, publishing, adapting,
  distributing and commercial use, provided the source is acknowledged and a link to
  the licence is given where possible.
- ECCC's [Data Services End-use Licence](https://eccc-msc.github.io/open-data/licence/readme_en)
  (v2.1.1, August 2026) governs its data servers and has the same shape: commercial
  use allowed, with attribution such as "Data Source: Environment and Climate Change
  Canada".
- The Water Office [hydrometric disclaimer](https://wateroffice.ec.gc.ca/disclaimer_info_e.html)
  is the strictest reading of the raw product: information "may be distributed or
  copied", but "no agency or individual can bundle the raw information and resell the
  raw information"; value-added products may be charged for, and "an appropriate
  byline acknowledging Environment Canada is required".

**Reading.** Redistribution and commercial use of derived values are permitted. The
Water Office's no-resale condition applies to the raw database, not to a value-added
product; the daily projection is a derivative work and the OGL expressly permits
adaptation while requiring attribution. CivicSignal therefore:

- attributes every serving response with "Data Source: Environment and Climate Change
  Canada", links the OGL, and points at the official station record;
- serves derived values (station fields and daily values projected from HYDAT's
  monthly rows), never the retained zip or SQLite member;
- does not present the values as the official record and carries ECCC's AS IS
  disclaimer.

The `hydat` policy in `src/corpora/policies.ts` records this as
`redistribution: 'open'` with the attribution above and a condition that raw
archive bytes are never emitted. The public door is the Home surface
(`GET /api/hydat/station/<id>` and `GET /api/hydat/series/<id>?series=flow&year=<year>`),
which reaches DAT-05 over a service binding and serves one station or one
year-scoped daily series per request with the attribution in every response.
DAT-05 itself has no route, custom domain or workers.dev address. A bulk
download, the raw HYDAT database, or a commercial raw-data feed needs ECCC's
written permission and a D-08 product sign-off.

## What is deliberately excluded

- **Press journalism** (CBC and others). Excluded by policy in the corpus audit, and
  excluded here. The product is built on official public records, not on other
  people's reporting.
- **The Dictionary of Canadian Biography** — the terms of that work are non-commercial.
- **The Lahman baseball dataset** — research and non-commercial use only.
- **Ontario poll division boundaries** — the Elections Ontario poll-division shapefile
  product is under a *Limited Use* licence that forbids using it to derive another
  data product for distribution or commercial sale. Election *riding* boundaries are
  Open Use and fine. This is why the Ontario products in this repo carry riding-level
  geography, not poll-level.
- **Individual-level political data** — voter files, donor enrichment, scraped contact
  lists. These are not a corpus of this product under any circumstances.

## Rules for adding a corpus

1. Read the source's terms. Do not paraphrase them from a blog post.
2. Record the finding in this document, with a URL and the date it was read.
3. Declare the policy in `src/corpora/policies.ts` with the regime the terms actually
   permit — `open`, `cite-only` or `metadata-only`.
4. Add a test in `test/licensing.test.ts` that fails if the item can emit more than
   its regime allows.
5. If the terms are ambiguous, choose the more restrictive regime until they are not.
