# D-08 source-rights decision brief: funding metadata and consultation catalogue metadata

**Status:** **SIGNED by the product owner on 2026-12-18** for both Option A metadata-only scopes (NSERC CCI + ESDC funding metadata, pre-alpha/public, non-commercial only; PCO/Government of Canada consultations catalogue metadata, pre-alpha/public under OGL – Canada). Not a legal opinion. Commercial use of NSERC/ESDC funding metadata remains separately unapproved. Implementation and hosted pre-alpha enablement record below.
**Prepared:** 2026-12-17 (local; publisher checks ran 2026-12-17 20:46Z–2026-12-18 03:08Z).
**Scope:** (1) funding opportunity metadata for NSERC College and Community Innovation (CCI) and ESDC funding calls; (2) Government of Canada consultation catalogue metadata from the Open Government Portal, excluding submissions, outcome reports, participation notices and description text from proposed hosted scope.
**Authority boundary:** This brief is a rights/policy research input for D-08. The product owner signs per-source decisions below; operators then update `docs/LICENCE-REGISTER.md`, policies/enforcement and hosted flags only after that sign-off. This is not a legal opinion.

## 1. Bottom line

| Source | Publisher / platform | Publisher licence/terms finding | Recommendation |
|---|---|---|---|
| **NSERC CCI funding metadata** | Natural Sciences and Engineering Research Council of Canada (NSERC), GCDS/Canada.ca site | **No OGL statement found on the funding listings.** Site footer links to Canada.ca **Terms and conditions** (non-commercial reproduction permitted with conditions; commercial reproduction requires prior written permission unless otherwise specified). | Approve **metadata-only, pre-alpha/public, non-commercial-only** hosted use under Canada.ca Terms with attribution, source link, retrieval date and no excerpt/terms text; keep commercial use as a separate permission item. If non-commercial-only is unacceptable, defer. |
| **ESDC funding metadata** | Employment and Social Development Canada (ESDC), Canada.ca | **No OGL statement found on the funding catalogue page.** Footer links to the same Canada.ca **Terms and conditions**; same non-commercial/commercial split. | Same recommendation as NSERC, with ESDC's metadata-only/bilingual gaps disclosed. Keep commercial use separate. |
| **Government of Canada consultations catalogue metadata** | Privy Council Office (PCO), Open Government Portal dataset "Government of Canada - Consultations" / Open Dialogue – Consultations | Portal dataset explicitly labels **Licence: Open Government Licence – Canada** (`license_id: ca-ogl-lgo`; licence URL points to OGL Canada v2.0). OGL allows use including commercial purposes, subject to attribution and exemptions (personal information, third-party rights, symbols, other IP). | Approve **metadata-only, pre-alpha/public** hosted use under OGL Canada, including OGL's commercial permission, subject to conditions; exclude descriptions, submissions, outcome reports, participation notices and linked-notice content. |

**Core distinction:** consultations **catalogue metadata** has an explicit OGL claim from the portal; the NSERC and ESDC **funding pages** do not. Do not label NSERC/ESDC metadata as OGL without further evidence or permission. Conversely, the consultations OGL does not automatically cover every department notice linked from a row, nor personal information or third-party content.

## 2. Evidence checked

All checks were read-only fetches of official publisher pages. `curl` returned HTTP/2 errors/timeouts for `www.canada.ca` from this host, so the Canada.ca pages were inspected in a browser; the funding/consultation pages below were fetched successfully.

| # | Official URL | What was inspected | Result / access evidence |
|---|---|---|---|
| 1 | https://open.canada.ca/en/open-government-licence-canada | OGL – Canada text (v2.0) | HTTP 200, fetched **2026-12-17T20:46:47Z**; page date modified 2022-12-02. Grants a "worldwide, royalty-free, perpetual, non-exclusive licence to use the Information, including for commercial purposes"; requires source acknowledgement and, where no specific statement is given, "Contains information licensed under the Open Government Licence – Canada." Exemptions: personal information, third-party rights not authorized to license, names/crests/logos/official symbols, other IP. Non-endorsement, as-is/no warranty, Ontario law. |
| 2 | https://www.canada.ca/en/transparency/terms.html | Canada.ca Terms and conditions; linked from both ESDC and NSERC page footers | Browser, HTTP 200, accessed **2026-12-17 local** (2026-12-18 UTC window); page date modified 2025-09-05. Non-commercial reproduction of materials in whole or part permitted "without charge or further permission" with: due diligence on accuracy; complete title and author (where available); indication that reproduction is a copy of the version available at the original URL. Commercial reproduction requires prior written permission from the copyright administrator "unless otherwise specified." Warns that some site content may be third-party copyright indicated on the page. |
| 3 | https://www.canada.ca/en/employment-social-development/services/funding/programs.html | ESDC English funding programme catalogue | Browser, HTTP 200, accessed **2026-12-17 local**. Page showed "96 results out of 96", date modified 2026-09-14. Footer "Terms and conditions" linked to the Canada.ca terms URL (#2); no OGL statement found in page text. |
| 4 | https://www.canada.ca/fr/emploi-developpement-social/services/financement/programmes.html | ESDC French funding programme catalogue | Browser, HTTP 200, accessed **2026-12-17 local**. French footer "Avis" links to https://www.canada.ca/fr/transparence/avis.html and "Confidentialité" to the French privacy page; no OGL text found. |
| 5 | https://nserc-crsng.canada.ca/en/funding/funding-opportunity?field_program_type_unique%5B891%5D=891 | NSERC English CCI-filtered funding opportunity index | HTTP 200 via curl **2026-12-18T01:21:48Z**; 5 results displayed on 2026-12-17. GCDS footer includes "Terms and conditions" linking to https://www.canada.ca/en/transparency/terms.html and "Privacy". No OGL statement in page HTML/text. |
| 6 | https://nserc-crsng.canada.ca/fr/financement/possibilite-de-financement?field_program_type_unique%5B891%5D=891 | NSERC French CCI-filtered funding opportunity index | HTTP 200 via curl **2026-12-18T03:04:55Z**; 5 results displayed on 2026-12-17. Same NSERC site/GCDS template; no OGL statement in fetched HTML/text. |
| 7 | https://nserc-crsng.canada.ca/en/funding-opportunity/applied-research-and-development-grants | Example NSERC funding opportunity detail page | Browser, HTTP 200, accessed **2026-12-17 local**; program terms live on the page; no OGL statement found in page text. Confirms detail content is separate from catalogue metadata. |
| 8 | https://open.canada.ca/data/en/dataset/7c03f039-3753-4093-af60-74b0f7b2385d | Consultation dataset page, English | HTTP 200, fetched **2026-12-18T03:05:02Z**. Displays **Licence: Open Government Licence - Canada**; Publisher: Privy Council Office / Consultations and Public Engagement; Maintenance and Update Frequency: **Continual**; Record Modified: **2026-12-17**; Record Released 2018-11-26; temporal coverage 2016-04-01 to undefined; notes warn pre-2018 rows may lack description/subject. |
| 9 | https://ouvert.canada.ca/data/fr/dataset/7c03f039-3753-4093-af60-74b0f7b2385d | Consultation dataset page, French (redirected from open.canada.ca/data/fr/...) | HTTP 200, fetched **2026-12-18T03:05:02Z**. Displays **Licence : Licence du gouvernement ouvert - Canada**; publisher Bureau du Conseil privé; Continuelle; same record modified date. |
| 10 | https://open.canada.ca/data/api/3/action/package_show?id=7c03f039-3753-4093-af60-74b0f7b2385d | Portal CKAN metadata JSON for the dataset | HTTP 200, fetched **2026-12-18T03:07Z**; `license_id: ca-ogl-lgo`, `license_title: Open Government Licence - Canada`, `license_url: https://open.canada.ca/en/open-government-licence-canada`, `frequency: continual`, organization `pco-bcp`, `metadata_modified: 2026-12-17T21:51:12Z`. |
| 11 | https://open.canada.ca/data/recombinant-published-schema/consultations.json | Published schema (docs URL redirects to recombinant path) | HTTP 200, 42,192 bytes, fetched **2026-12-18T03:07Z**. Schema title "Open Dialogue - Consultations"; fields include `title_en`/`title_fr`, `description_en`/`description_fr`, `rationale`, `target_participants_and_audience`, `start_date`, `end_date`, `status`, `profile_page_en`/`profile_page_fr`, `report_available_online`, `report_link_en`/`report_link_fr`. |
| 12 | https://open.canada.ca/static/consultations_open.csv (and static/current_consultations_open.csv) | Consultation CSV acquisition URLs | Both HTTP 200 on HEAD **2026-12-18T03:07:25Z**; `consultations_open.csv` Last-Modified 2026-12-17T21:42:59Z (~6.8 MB); `current_consultations_open.csv` Last-Modified 2026-12-17T21:43:09Z (~1.28 MB). Dataset page currently labels the latter "Last two years CSV" and lists the full CSV under the dataset resource download URL. |

## 3. Funding opportunity metadata — NSERC CCI and ESDC

### Verified licence/terms facts

1. **No OGL claim was found on either funding catalogue or the NSERC detail page.** Both sites are Government of Canada GCDS sites whose footer links to the Canada.ca Terms and conditions (#2). Treating them as OGL merely because they are Government of Canada sites would overstate the evidence.
2. Under those Terms, reproduction for **non-commercial** purposes is permitted without further permission if CivicSignal exercises due diligence on accuracy, gives the complete title and author/publisher where available, and indicates the reproduction is a copy of the version at the original URL. **Commercial redistribution requires prior written permission** from the copyright administrator unless a page specifies otherwise. Some content may be another party's copyright.
3. The NSERC "Terms and conditions of applying/award" pages are program participation/award terms, not a website reproduction licence; they do not supply permission to republish programme page content.
4. Proposed metadata scope is deliberately limited to catalogue facts and links (no programme terms, eligibility/amount/deadline text, or search snippets), reducing copyright exposure. This brief does **not** assert that short titles/status facts are uncopyrightable; the restrictive metadata-only scope and attribution conditions are the control.

### Exact proposed permitted hosted scope (pre-alpha / public)

**Allowed per language edition, metadata only:**

- source identifier (`nserc` or `esdc`), item ID with publisher prefix, language;
- title;
- normalized status and publisher status wording (`statusText`, if it is merely the status label);
- availability flag (`published` / `metadata-only`) and coverage/gap indicators;
- official publisher item URL and source index URL (HTTPS only);
- observed/retrieved timestamp, catalogue observation/cutoff, revision identifier and metadata-only revision events (added/changed/removed) with prior metadata values;
- attribution, licence label and licence URL (Canada.ca Terms and conditions), and a clear "not the official version / no endorsement" statement;
- coverage diagnostics (counts, gaps and failed source URLs) needed to show incomplete or metadata-only editions.

**Required on every item/page:** publisher attribution (NSERC or ESDC, Government of Canada), licence/terms notice with the Canada.ca Terms link, official source link, retrieval/observed date, and no claim that the record is the official version or endorsed by the Government of Canada. Do **not** display "Open Government Licence – Canada" for these funding sources.

**Explicitly excluded from hosted/public emission:**

- `sections` and every `sections[].text` (eligibility, partners, amount, deadline, status or other programme terms), section headings if treated as part of the terms excerpt;
- search/lookup snippets (`match.snippet` and any 260/400-character excerpt), descriptions and summaries;
- full programme text, application packages, attachments, forms, award/recipient/appropriation data and unobserved historical calls;
- third-party linked content and official symbols/logos.

**Implementation note (implemented 2026-12-18 after sign-off):** the public funding API is now metadata-only by default: `src/routes/funding.ts` emits no `sections`, `match`, `snippet` or section-text search; `src/corpora/metadata-scope.ts` fails closed on excluded fields or missing rights/observation date; response schemas carry attribution, the Canada.ca Terms label/link, observed date and non-commercial/not-official notices. Private full-term content is read only by the internal funding workflow verification helper, never by a public route. Tests in `test/licensing.test.ts`, `test/funding-api.test.ts`, `test/funding-workerd.test.ts` and `test/endpoints.test.ts` prove excluded fields cannot leak. `FUNDING_PREVIEW=on` is enabled in the hosted API worker against the stage funding D1 after these checks.

### History and retention

- **Public/hosted:** metadata-only edition history (title/status/URL/availability/revision/observed time, added/changed/removed events) may be retained and exposed with a revision and observation date. A removed call retains only its last observed metadata and removal observation in public history; do not republish last full terms text.
- **Private:** existing hash-addressed acquisition archives and source receipts stay private for provenance, replay and correction checks; they are not part of the public scope. Apply correction/withdrawal handling from the source-change rules: missing from an observation is a retrieval/coverage gap unless the publisher listing disappeared; label and timestamp observations rather than inventing removals.
- No TTL is prescribed by the publisher terms. The product owner should confirm retention in the register entry; recommended default is ongoing metadata history with private archives kept per the repository archive/rollback policy.

### Cadence and freshness caveats

- `daily.nserc` and `daily.esdc` inherit the combined daily schedule at **15:15 UTC** (grace 90 minutes; proposed Verified by 16:45 UTC), but the source/API docs state hosted publication and refresh scheduling remain release work under D-08. Registry declarations are not proof of a hosted occurrence, publisher update cadence, or success.
- Publisher release/update cadence is not published as a guarantee; funding calls change on event/deadline cycles. Daily polling is not real-time and must not be described as a publisher SLA. Freshness must be tracked per source × language, with `observedAt`, Late/Gap/Not monitored states, and no all-clear on degraded/missing language observations.
- Current page spot-check: NSERC index showed 5 results (EN and FR) on 2026-12-17; ESDC English index showed "96 results out of 96", whereas the November 24 intake recorded 98 listings per language. Reconcile the denominator on a fresh observation before claiming current counts.

### Bilingual coverage and gaps (stored Nov 23–24 observations)

- **NSERC CCI:** 5 EN / 5 FR listings; 5 EN and 5 FR with programme terms; 5 verified bilingual pairs. Scope is only the NSERC CCI filter; other NSERC programmes/archives are outside this source.
- **ESDC:** 98 EN / 98 FR listings. 86 EN and 84 FR had programme terms; **26 metadata-only editions** (12 EN / 14 FR). 18 editions shared a detail page with another call in the same language; the other 8 had six 404-linked pages, one external preview-host link, and one French listing pointing to English content. **30 catalogue editions had no unique cross-language match**; multiple calls can share a destination. All 196 listings were stored/queryable, with gaps exposed in coverage.
- Hosted serving must preserve per-language edition identity and gaps; never borrow the other language's title/terms or imply 98 bilingual pairs. Current official page counts should be re-observed rather than assumed equal to stored counts.

### Excluded content and separate-review items

- **Separate review needed before hosting:** any programme terms/sections or description excerpts (including future excerpt/snippet features); NSERC/ESDC written permission or a specific OGL designation for **commercial** use or paid redistribution; third-party content linked from detail pages; any award/recipient/personal information data; if legal advice is wanted on copyright in titles/status facts.
- **Out of scope entirely:** submissions, applications, awards/appropriations, historical calls that disappeared before first observation, logos/official symbols.

### Decision options and recommendation

- **Option A — Approve metadata-only non-commercial pre-alpha/public hosted use (recommended).** Record D-08 for NSERC and/or ESDC metadata only under Canada.ca Terms and conditions, with attribution, Terms link, official source link, observed date, no excerpts/sections, and an explicit "commercial redistribution not approved" note. Keep preview flags off until register/policy/tests/gate are updated.
- **Option B — Defer / seek permission.** Keep funding metadata private/local until written permission (or confirmed OGL designation) supports commercial or broader use; or keep only internal qualification/replay.
- **Option C — Reject.** Do not host funding metadata for that source.
- **Recommendation:** Option A for each source, because the proposed field set is minimal catalogue metadata and the Terms permit non-commercial reproduction with attribution/accuracy/URL conditions. If the product owner cannot accept the non-commercial restriction for public pre-alpha or any near-term paid use, choose Option B for that source.

## 4. Government of Canada consultation catalogue metadata (Open Dialogue – Consultations)

### Verified licence/terms facts

1. The dataset page in **both English and French** labels the dataset **Open Government Licence – Canada**; the CKAN metadata gives `license_id: ca-ogl-lgo` and the OGL URL. The licence is OGL Canada **v2.0** (#1), which allows commercial use, requires source acknowledgement/OGL link, and does not licence personal information, third-party rights, official symbols/names/logos, or other IP, and does not imply endorsement.
2. The portal metadata identifies PCO as publisher/organization, frequency "Continual", released 2018-11-26, temporal coverage from 2016-04-01, modified 2026-12-17; notes warn pre-2018 rows may lack description/subject.
3. The dataset is a **catalogue of departmental/agency consultation listings**. The profile and "What we heard" report links in rows point to **department/agency notices**, which are separate publisher pages with their own terms and may include third-party content. OGL on the portal catalogue is not evidence that every linked notice/report is OGL or free of third-party/PII issues. Proposed scope only links out to official notices; it does not copy them.
4. Source CSV/schema fields include descriptions, rationale, target participants/audience, report links and report-availability flags. The proposed hosted scope excludes all description/rationale/audience prose and all report/outcome content.

### Exact proposed permitted hosted scope (pre-alpha / public)

**Allowed metadata fields only:**

- composite consultation ID `owner_registration` (`ownerOrg` lowercased + publisher's registration case preserved), `registrationNumber`, `ownerOrg`, institution labels EN/FR;
- titles per language edition (`editions.en.title`, `editions.fr.title`) and language-edition availability (including missing-language indicators);
- start and end dates, derived state (`planned` / `open` / `closed` / `unknown`) for the requested/present `asOf`, `stateAtObservation`, publisher `statusCode` and bilingual status labels (including the inferred flag for `C`), and `statusAgreesWithDates` when present;
- publisher subject and partner-department codes with bilingual labels when defined;
- **official source link:** the department's official HTTPS profile URL (`editions.*.profile.url` where `kind=official`), or, where that is missing/unparsable/wrapped/not verifiable, the Open Government Portal dataset/citation URL plus a visible gap flag; do not emit guessed URLs from prose or wrapper targets without verification;
- optional catalogue boolean `reportAvailableOnline` only if the owner wants to retain that metadata fact; **no report URL, report file, report title/summary or outcome content**;
- `firstObservedAt`, `lastObservedAt`, `revision`, `removedAt`, metadata-only revision events (added/changed/removed, observedAt, revision, field names limited to metadata), catalogue observation time/revision, CSV/schema hashes and coverage/gap counts;
- attribution, OGL – Canada licence name and URL, dataset/portal URL, department attribution, observed/retrieved date, and a non-endorsement/not-official notice.

**Required on every item/page:** OGL – Canada attribution (including the prescribed statement "Contains information licensed under the Open Government Licence – Canada." where no specific statement applies, or the publisher's specified statement), link to OGL, official source link, retrieval/observed date, and no claim of official status or Government of Canada endorsement.

**Explicitly excluded from hosted/public emission:**

- **Description text and excerpts:** `description_en`/`description_fr`, `description`, search excerpt/description snippet (currently up to 400 characters), `match.snippet` where it contains description text;
- `rationale`, `target_participants_and_audience`, and any other prose fields;
- **outcome reports:** `report_link_en`/`report_link_fr`, `reportUrl`, "What we heard" reports and other outcome content/PDFs; no report/outcome excerpt;
- **participation notices:** `participationNotices` and its fetched notice sections/quotes (currently up to 4,000 characters), notice eligibility/deadline/submission instructions, attachments and links to notices as content; the catalogue row may carry only the official profile link;
- **submissions, comments, responses, personal information**, consultation submissions/outcome pages, and any linked department notice body text;
- guessed translations or borrowing one language's description/title for the other when missing.

**Implementation note (implemented 2026-12-18 after sign-off):** the public consultations API is now metadata-only by default: `src/corpora/consultations.ts` and `src/routes/consultations.ts` omit `description`, snippets, `reportUrl`, `reportAvailableOnline` and `participationNotices`; search matches metadata only; official source links use verified HTTPS profile URLs or the portal dataset fallback with a visible gap flag; `changedFields` is filtered to metadata field names; `src/corpora/metadata-scope.ts` fails closed on excluded fields or missing rights/observation date; responses carry OGL attribution, OGL/dataset links and observed date. The public route never reads `CONSULTATION_NOTICES_DB`. Tests in `test/licensing.test.ts`, `test/consultations-api.test.ts`, `test/consultations-contract.test.ts` and `test/endpoints.test.ts` prove descriptions, reports, notices and submissions cannot leak, even with a notice store bound. `CONSULTATIONS_PREVIEW=on` is enabled in the hosted API worker against the stage consultations D1 after these checks.

### History and retention

- **Public/hosted:** metadata-only revision history is in scope: first/last observed timestamps, revision count, added/changed/removed events and metadata field changes; removed rows remain retrievable by ID with last metadata and removed event (and are excluded from current search per existing behavior); reappearance records added. `asOf` state is derived from dates and must not fabricate publisher revisions. Do **not** expose historical or current descriptions, report links/content or participation notices in history.
- **Private:** the archived CSV/schema originals (SHA-256 addressed) and receipts stay private for provenance/replay/correction checks; not part of public scope.
- OGL v2.0 grants a perpetual licence; no TTL is mandatory. Recommended default is ongoing metadata history plus private archives per repository archive/rollback policy. Apply correction/removal rules: a row dropped from a full catalogue is recorded as removed, not equated with a formal withdrawal; if any personal information is later found, do not serve it and follow correction/removal handling.

### Cadence and freshness caveats

- `daily.consultations` runs under the combined daily coordinator at **15:15 UTC** (grace 90 minutes; proposed Verified by 16:45 UTC). The separate weekly `consultation-notices.notices` job (Saturday 17:00 UTC) and outcome acquisitions are **separate lanes** and are not approved hosted content by this brief. The dataset page states frequency "Continual"; the CSV `Last-Modified` header was 2026-12-17T21:42:59Z during today's check, but publisher update cadence is not an SLA.
- Daily polling can miss intra-day consultation openings/extensions and a catalogue can lag first-party notices; deadline/alert wording must say "source-stated" and show observation time. Parent daily coordinator "complete" is not per-language verified evidence; a degraded parent or failed catalogue mean no all-clear. Observe both language editions and show gaps.
- Stored baseline: observed **2026-11-24T17:00Z**, revision `7888621d…`, **5,208 rows / 62 institutions**; 5,127 dates-closed, 10 planned, 71 open; publisher codes 122 O / 58 P / 5,028 C, with **111 rows** where status code and dates disagree. Those disagreements must remain visible (`statusAgreesWithDates: false`), not silently reconciled.
- Acquisition URL caveat: docs use `https://open.canada.ca/static/consultations_open.csv`, which returned 200 with ~6.8 MB; the dataset page now also lists `https://open.canada.ca/static/current_consultations_open.csv` as "Last two years CSV" (~1.28 MB). Operators should verify which resource matches the intended full-catalogue scope before scheduling.

### Bilingual coverage and gaps (stored Nov 24 observation)

- 5,208 rows; `missingDescriptionFr`: 8; `missingTitleFr`: 0. Description missing in one language stays null; it is not translated or borrowed. (Descriptions are excluded from hosted scope anyway; title/date/link metadata gaps remain visible.)
- English profile-link cells: 4,890 official, 3 third-party-wrapper, 209 missing, 106 unparsable (French had 124 unparsable per the API doc). Unparsable/missing links must be shown as gaps and must not be converted into guessed URLs; official source-link requirement can fall back to the portal dataset citation for those rows with an explicit gap.
- 772 rows reported report availability online (metadata only; reports excluded). Stale/removed counts are exposed by coverage; a later full-catalogue drop records a removed event rather than a formal withdrawal.
- Identity is composite `(owner_org, registration_number)`; the same registration number can recur across departments and case variants are distinct. Preserve per-language titles/links; do not infer missing French/English content.

### Excluded content and separate-review items

- **Separate review required before any wider use:** any description/summary/excerpt field; rationale or target-audience fields; outcome/"What we heard" report text or links; participation notices and submissions; copying department notice pages (their own terms, third-party content and privacy); comments; personal information screening; commercial/derived AI uses beyond metadata (OGL allows commercial use, but third-party/PII exemptions still apply); any archival/retention change.
- **Out of scope:** submissions/comments/consultation responses, participation instructions, outcome reports, notice bodies, third-party wrapper content, official symbols/logos and any personal information.

### Decision options and recommendation

- **Option A — Approve metadata-only pre-alpha/public hosted use under OGL – Canada (recommended).** Sign D-08 for the consultation catalogue metadata fields above, with attribution/OGL link, official link, observed date, no description/excerpts, no outcome reports, no participation notices, no submissions. OGL's commercial permission may be relied on for metadata; exclusions remain because of scope/privacy/third-party risk. Keep `CONSULTATIONS_PREVIEW` off until register, policy/enforcement, tests and source-change controls are in place.
- **Option B — Defer.** Keep the catalogue private/local pending any further review (for example if the owner wants description text, outcome/notice features, or an explicit privacy review first).
- **Option C — Reject.** Do not host consultation catalogue content.

## 5. Remaining evidence gaps (honest limits)

- No publisher written confirmation or licence clarification was obtained from NSERC or ESDC; no outreach was made (outreach is out of scope). The conclusion that Canada.ca Terms apply to these funding pages rests on the page footers and absence of any contrary OGL/licence notice; only the English NSERC index footer, ESDC EN/FR footers and one NSERC detail page were inspected. Some NSERC/ESDC content may have page-specific notices not checked across all detail pages.
- No commercial permission has been requested or granted for NSERC/ESDC; no legal opinion on copyright in titles, status labels or factual metadata. No robots/automated-access or rate-limit analysis was done.
- No new full acquisition/count was run in this task. The November 23–24 counts/gaps come from repository docs and the 2026-11-24 receipt; today's spot checks show live pages have changed (e.g., ESDC displayed 96 rather than stored 98; consultation dataset/CSV modified 2026-12-17). Hosted occurrences/receipts and current publisher cadence were not verified against Cloudflare or hosted state.
- The consultation OGL claim is verified on the portal dataset and CKAN/HTML metadata, but **not** on each linked department profile notice or outcome report. The full current CSV was not re-downloaded/parsed; only headers/partial first bytes and schema were inspected, so today's row count, language completeness and link classifications are not re-measured.
- Some source prose fields (description, rationale, audience) were not privacy-reviewed because they are excluded from scope; if the owner later wants any of them, reopen D-08 with a separate rights/privacy review. This brief does not address other funding programmes, NSERC/ESDC award datasets, consultation notices/outcomes, or submission repositories.

## 6. Product-owner D-08 decision block (SIGNED 2026-12-18)

**Product owner / authorized signatory:** Product owner approval recorded via session directive (2026-12-18)  **Date:** 2026-12-18

Sign each source separately. Checking a box is the D-08 decision; operator updates follow per the next section.

### 1A. NSERC CCI funding metadata
- [x] **Approve D-08 — Option A:** metadata-only hosted pre-alpha/public use under Canada.ca Terms and conditions, **non-commercial only**, with attribution, Terms link, official source link, observed date, no excerpts/sections; no OGL label; commercial use requires separate permission.
- [ ] **Defer — Option B:** keep private/local until written permission/OGL confirmation or legal review; do not flip preview flag.
- [ ] **Reject — Option C:** do not host NSERC funding metadata.
**Signature/date:** Signed (recorded) 2026-12-18

### 1B. ESDC funding metadata
- [x] **Approve D-08 — Option A:** metadata-only hosted pre-alpha/public use under Canada.ca Terms and conditions, **non-commercial only**, with attribution, Terms link, official source link, observed date, no excerpts/sections; no OGL label; commercial use requires separate permission.
- [ ] **Defer — Option B:** keep private/local until written permission/OGL confirmation or legal review; do not flip preview flag.
- [ ] **Reject — Option C:** do not host ESDC funding metadata.
**Signature/date:** Signed (recorded) 2026-12-18

### 2. Government of Canada consultations catalogue metadata
- [x] **Approve D-08 — Option A:** metadata-only hosted pre-alpha/public use under **Open Government Licence – Canada**, with OGL attribution/licence link, official source link, observed date, no description/excerpts, no outcome reports, no participation notices, no submissions; commercial use permitted under OGL for metadata only, exclusions and third-party/PII limits apply.
- [ ] **Defer — Option B:** keep private/local pending further review; do not flip preview flag.
- [ ] **Reject — Option C:** do not host consultation catalogue metadata.
**Signature/date:** Signed (recorded) 2026-12-18

### Decision record (2026-12-18)

- **Approved:** both metadata-only Option A scopes above, dated 2026-12-18, with the exact allowed fields, exclusions, attribution/licence/source-link/observed-date conditions and limitations recorded in `docs/LICENCE-REGISTER.md`.
- **Funding condition:** non-commercial only under Canada.ca Terms and conditions; **not OGL**; commercial reproduction requires prior written permission and remains separately unapproved. No sections, programme terms, snippets/excerpts, descriptions, awards or recipients may be emitted.
- **Consultations condition:** metadata-only under Open Government Licence – Canada (`ca-ogl-lgo`); no descriptions, rationale, audience, outcome reports/links, participation notices, submissions or linked department notice text. OGL commercial permission applies to catalogue metadata only, subject to PII/third-party/symbol exclusions. Per-item `reportAvailableOnline` remains omitted pending separate opt-in.
- **Implementation:** policies in `src/corpora/policies.ts`; fail-closed gate in `src/corpora/metadata-scope.ts`; metadata-only API schemas/routes/OpenAPI in `src/corpora/funding.ts`, `src/corpora/consultations.ts`, `src/routes/funding.ts`, `src/routes/funding-openapi.ts`, `src/routes/consultations.ts`, `src/routes/consultations-openapi.ts`; feed attributions updated in `src/routes/funding-feed.ts` and `src/routes/consultations-feed.ts`; boundary tests in `test/licensing.test.ts` and the funding/consultations API, workerd and endpoint suites.
- **Hosted pre-alpha:** `services/api-worker/cloudflare.config.ts` binds stage D1 `civicsignal-stage-funding` and `civicsignal-stage-consultations` with `FUNDING_PREVIEW=on` and `CONSULTATIONS_PREVIEW=on`; read-only schema verification, backups and post-deploy checks are recorded in the session board note. No DB migrations or changes were made.
- **Remaining separate review:** commercial permission for NSERC/ESDC; any description/section/outcome/notice/submission feature or per-item report flag; refresh scheduling/cadence decisions; legal/privacy review of excluded prose; workspace signed-in Feed visual check if browser unavailable.

## 7. Operator next steps after sign-off (not performed here)

1. **Register the signed scope:** add/update dated D-08 rows and conditions in `docs/LICENCE-REGISTER.md` for each approved source; record licence as **Canada.ca Terms and conditions (non-commercial only)** for NSERC/ESDC (not OGL) and **Open Government Licence – Canada** for the consultation catalogue; include access date, evidence URL, commercial limitation and excluded fields.
2. **Encode the policy/emission gate:** add/align metadata-only corpus policy entries with licence, attribution, licence URL, source-link and retrieval-date requirements; do not use `open`/full-text policy for these metadata scopes. Strip funding `sections`/snippets and consultation `description`/snippets/`reportUrl`/`participationNotices`/report content from every public/hosted path, with deny-tests that fail if excluded fields can be emitted.
3. **Update contracts/docs:** update funding/consultation API docs and OpenAPI descriptions to state the approved metadata-only fields, attribution, licence, official link, observed date and exclusions.
4. **Keep flags off until gates pass:** do not set `FUNDING_PREVIEW=on` or `CONSULTATIONS_PREVIEW=on` in hosted serving until register, policy enforcement, tests, correction/removal and freshness/coverage handling are in place and the product owner confirms the hosted scope. For funding, keep non-commercial label visible and do not enable commercial redistribution.
5. **Separate review queue:** any commercial permission for NSERC/ESDC; any description/section/outcome/notice/submission feature; department notice terms/privacy; and any change to retention or derived commercial use.
