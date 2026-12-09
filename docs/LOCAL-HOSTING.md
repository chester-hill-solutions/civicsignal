# Local-to-hosted queue

**Goal:** move the 40 families marked Local in the [pipeline inventory](PIPELINE-INVENTORY.md) to a standing Cloudflare cadence with an independent replay. Public serving remains a separate D-08 decision. A family is **Scheduled pending** when its cadence and hosted acquisition are configured, and **Scheduled** only after a native receipt and independent readback.

**Classification:** 30 can extend an existing service (A), 8 need a new service, container, or bulk lane (B), and 2 are blocked at the primary source for the outstanding scope (C). Every family already has a verified local replay. The classification covers acquisition, not complete historical coverage or public serving. [Local-only investigation](evidence/2026-11-30/local-only-investigation.json) · [P1 scope checks](evidence/2026-12-01/local-p1-scope-checks.json)

## Batch 1 — Publications runner

Preflight complete. These five reuse the deployed `services/publications` container and Workflow. No D1 migration or historical seed was required. Each passed a manual occurrence and independent restore. The first Fiscal Monitor attempt was terminated; a fresh retry passed. Native calendar readbacks are scheduled before any inventory status changes. [Batch 1 evidence](evidence/2026-12-01/local-hosting-batch-1.json)

| Family | Collection | Cadence | State |
|---|---|---|---|
| FIN-05 | `fiscal-monitor` | Sunday 20:00 UTC | Preflight and independent replay passed; native readback pending |
| REG-17 | `health-canada-recalls` | Daily 14:30 UTC | Native receipt and independent replay passed 2026-12-02 (68,909 records, 3 sources); Scheduled |
| REG-20 | `cbsa-d-memoranda` | Sunday 20:00 UTC | Preflight and independent replay passed; native readback pending |
| GOV-21 | `open-government-action-plan` | Sunday 20:00 UTC | Preflight and independent replay passed; native readback pending |
| REG-22 | `insolvency-decisions` | Sunday 20:00 UTC | Preflight and independent replay passed; native readback pending |

## Batch 2 — Publications runner

Preflight complete on `8d2e6d10`. Each manifest lacks a top-level `records` array, so `record_count` verifies their collection-specific coverage shapes. The Sunday 20:00 batch has nine collections and the daily 14:30 batch has eight, both within the 11-container cap. Transfer Terms first hit the prior image during rollout; Federal Allotments required the Receiver General issuer already used by Public Accounts, then survived one transient archive reset. Both passed fresh retries and independent replay. Native readbacks are scheduled. [Batch 2 evidence](evidence/2026-12-01/local-hosting-batch-2.json)

| Family | Collection | Record count source |
|---|---|---|
| FIN-12 | `transfer-payment-program-terms` | Sum of plan, terms, and Estimates editions by language |
| FIN-18 | `crown-corporation-reports` | `coverage.reportEditionsPerLanguage` |
| FIN-19 | `cib-investment-disclosures` | `coverage.pairedProjectProfiles` |
| FIN-20 | `federal-allotments` | Sum of frozen, central, and portfolio rows in one language |
| REG-16 | `health-canada-notices-of-compliance` | `coverage.weeklyNotices`. Scheduled receipt and independent replay passed December 3. [Readback](evidence/2026-12-03/publication-health-canada-notices-of-compliance-1796308200000.json) |

## Batch 3 — Publications runner

Preflight complete on `ecb99eb0`. These five use a separate Sunday 21:00 UTC batch, leaving the verified 17:00–20:00 batches unchanged. The new batch has five collections, within the 11-container cap. The first deployment attempt pushed the image but Cloudflare rejected the container update as Unauthorized; the retry succeeded. Species at Risk also passed a fresh retry after one transient connection reset. Native readbacks are scheduled for December 6 at 21:00 UTC. [Batch 3 evidence](evidence/2026-12-02/local-hosting-batch-3.json)

| Family | Collection | Record count source |
|---|---|---|
| REG-18 | `species-at-risk-listings` | `len(scheduleEntries)` |
| GOV-25 | `federal-public-inquiries` | Sum of `register` rows by language |
| GOV-22 | `federal-workforce-statistics` | Sum of `coverage.recordsByLanguage` |
| REG-23 | `tfwp-employer-compliance` | `coverage.sourceRows`; standalone compliance scope only, no LMIA quarter selector |
| REG-24 | `osfi-financial-publications` | Directory `rowCount` plus monitored return `scopedRows` |

## Batch 4 — Publications runner

Five of six collections passed preflight and independent replay on `87275552`; native readbacks are scheduled for December 6 at 22:00 UTC. GOV-24 is deferred: both local and hosted LAC calendar lookups were rate-limited, so `federal-web-archive` was removed from the standing batch rather than weakening its evidence contract. On 2026-12-02 all 13 wayback requests still returned the 470-byte "Rate limit reached" body while the portal itself served normally; the collector now classifies each lookup as served or throttled and stays out of the batch until one complete cold start and its replay exist. Probes are capped at one per 24 hours: 2026-12-03 15:00 UTC, then 2026-12-06 22:00 UTC. The detailed by-election runner passes `--detailed` for both acquisition and independent replay. [Batch 4 evidence](evidence/2026-12-02/local-hosting-batch-4.json)

| Family | Collection | Record count source |
|---|---|---|
| GOV-19 | `elections-canada-results` | `len(districts)` |
| GOV-19 | `elections-canada-byelections` | Sum of `event.districts` |
| GOV-19 | `elections-canada-byelections-detailed` | `coverage.detailedCsvFiles`; the runner passes `--detailed` |
| REG-19 | `fcac-commissioner-decisions` | `len(publications)` |
| REG-19 | `pmprb-proceedings` | Sum of `coverage.languages.*.decisionIndexHeadings` |
| GOV-24 | `federal-web-archive` | `coverage.exactUrlLookups` |

## Batch 5 — Publications runner

Preflight complete on `8baf283b`. These two collections use a separate Sunday 23:00 UTC batch. The first hosted attempts exposed Cloudflare's 128-interceptor limit, so the Worker now uses one catch-all archive egress handler that routes collection hostnames to the same R2 prefixes and passes other traffic to the internet. Procurement Ombud then needed the same documented Entrust issuer as the Receiver General; the collector now supplies it without disabling verification. Both collections passed fresh retries and independent replay. Native readbacks are scheduled for December 6 at 23:00 UTC. [Batch 5 evidence](evidence/2026-12-02/local-hosting-batch-5.json) GOV-18 keeps its four bounded Procurement Ombud indexes and receives a 900-second acquisition timeout for its 264-source scope. DAT-03 uses a deterministic seven-day closed OAI-PMH window derived from the scheduled UTC date.

| Family | Collection | Record count source |
|---|---|---|
| GOV-18 | `procurement-ombud-reports` | `len(publications)` |
| DAT-03 | `nrc-publication-metadata` | `len(records)` in the selected closed window |

## Batch 6 — Publications runner

Preflight complete on `2c16a00b`. These two collections join the existing Sunday 23:00 UTC batch, bringing it to four collections. PAR-19 starts from an empty bootstrap and the runner rejects any non-empty meeting-original selection, keeping the hosted scope index/policy-only. DAT-06 is scoped to the editions listed for the scheduled UTC year. Native readbacks are scheduled for December 6 at 23:00 UTC. [Batch 6 evidence](evidence/2026-12-02/local-hosting-batch-6.json)

| Family | Collection | Scope and record count |
|---|---|---|
| PAR-19 | `house-board-publications` | Index/policy-only scope; `len(meetings)`; no meeting-original URLs selected |
| DAT-06 | `field-crop-outlook` | Editions listed for the scheduled UTC year; `len(reports)` |

The remaining Publications-target candidates stay deferred: DAT-06's unresolved April–August gaps remain outside its listed-edition scope, and DAT-07 is a local-snapshot verifier rather than a standing acquisition collector. GOV-24 remains deferred after LAC rate limiting.

## Batch 7 — Publications runner

Preflight complete on `fe7f3b70`. DAT-02 joins the existing Sunday 23:00 UTC batch, bringing it to five collections. The runner derives the most recent Friday release day from the scheduled UTC date. The collector rejects an empty change inventory, so an unreleased holiday fails closed without advancing the archive. The manual preflight verified 8,262 catalogue products and 40 changed products. Native readback is scheduled for December 6 at 23:00 UTC. [Batch 7 evidence](evidence/2026-12-02/local-hosting-batch-7.json)

| Family | Collection | Scope and record count |
|---|---|---|
| DAT-02 | `statcan-wds-catalogue` | WDS catalogue plus the selected Friday change inventory; `len(records)` |

## Batch 8 — registry and the first P1 slices

Hosted preflight passed on 2026-12-02 on Worker `92a52ed6`; the cold-start and ledger image is `50611b7c`. Each collection
was seeded with a verified empty bootstrap, run once through the deployed
Workflow with the `api` trigger, and read back with the independent verifier.
Inventory statuses still do not change: the first native receipt is the Sunday
23:00 UTC occurrence.

| Family | Collection | Records | Sources | Hosted result |
|---|---|---:|---:|---|
| FIN-03 | `special-warrants` | 2 | 10 | Complete |
| LAW-08 | `canada-treaty-register` | 70 | 125 | Complete |
| REG-21 | `transportation-safety-sources` | 14 | 5 | Complete on retry |

The first REG-21 attempt degraded on a `publications.gc.ca` read timeout while
fetching the 3.3 MB rail report; the retry completed. All three needed
`python3 -B scripts/bootstrap-weekly-empty.py publication-<collection>
<dir>`, with the chunk, manifest and `bootstrap.json` uploaded and read back
before the first run.

The three join the Sunday 23:00 UTC batch, which now has eight collections
against the eleven-container cap. FIN-03 covers the current 2025–26 warrants;
earlier schedules and the historical series remain open. LAW-08 covers the
first 50 treaty IDs per language and the 20 historical index PDFs; the full
register still returns HTTP 500. REG-21 covers the aviation catalogue and the
R22-05 mirror/Gazette chain; primary TSB originals still return 403.
[Batch 8 local replay](evidence/2026-12-02/local-hosting-batch-8-local-replay.json) · [Hosted preflight](evidence/2026-12-02/local-hosting-batch-8-hosted-preflight.json)

### The collection registry

`services/publications/collections.json` is now the single source for each
collection's script, period, complete flag, verify arguments, acquisition
timeout and cron batches. `scripts/generate-publications-collections.ts` writes
`collections.generated.ts` (the Worker enum and cron map) and the Dockerfile
collector regions; `--check` runs in `bun run validate`. Adding a collection is
one registry entry plus its `record_count`/`validate_candidate` rule, then
`--write`. `statcan-daily` demonstrates the two-calendar case and the three
off-calendar collections stay explicit.

## Batch 9 — swarm wave on the standing batch

Five families wired and deployed 2026-12-02 (publications `cbfe9b8e`, then
`632bba36`; Gazette `4e6f133f`; Consultations `0e98976c`). Hosted preflight = one manual
occurrence + independent replay; nothing below is *Scheduled* until its native
readback.

| Family | Collection | Cron | Hosted preflight | Native readback |
|---|---|---|---|---|
| DAT-05 | `federal-hydrometric-data` | 1st 21:00 (monthly) | **passed isolated preflight**. One cold-start API occurrence verified 8,057 stations per language and 25 sources through a private R2 restore and offline replay. Historical HYDAT stayed outside the catalogue. The lane now retains a compact station projection and records status and identity changes in the receipt. [Private station-catalogue proof](evidence/2026-12-03/dat-05-private-catalogue-staging.json) | Dec 6 21:00 receipt passed; first monthly occurrence due Jan 1 |
| GOV-23 | `federal-corporations` | Sun 21:00 | **passed** — 1,583,736 paired, 19 sources, 12 chunks. 585 MB download once a week. [evidence](evidence/2026-12-02/preflight-federal-corporations-hosted.json) | Dec 6 21:00 UTC |
| DAT-08 | `federal-open-data-catalogue` | Sun 21:00 | **passed** — 36,331 records, 5 sources; manifest 94 MiB, 17 chunks, 272 MB workspace. [evidence](evidence/2026-12-02/preflight-federal-open-data-catalogue-hosted.json) | Dec 6 21:00 UTC |
| PAR-04 | `parliament-bills` | Sun 21:00 | **passed** — 467 records (207+207+53), 14 sources. Pinned to 45-1/C-5; the session is explicit in `args`. [evidence](evidence/2026-12-02/preflight-parliament-bills-hosted.json) | Dec 6 21:00 UTC |
| DAT-04 | `health-surveillance-exports` | Sun 22:00 | **passed** — 384 records, 16 sources; byte-identical to the browser capture. [evidence](evidence/2026-12-02/preflight-health-surveillance-exports-hosted.json) | Dec 6 22:00 UTC |
| DAT-07 | derived | rides DAT-08 | **passed** inside DAT-08 — `coverage.geospatial` FGP 2,284 + GeoGratis 9,799 (+4/0 since 2026-11-29); independently re-derived | with DAT-08 |
| REG-08 | Gazette `lifecycle` phase | Sat 15:00 | **Phase verified** on a bounded window in a manual occurrence. The merged bootstrap was uploaded and independently restored from R2 on December 3. It preserves the preview archive and adds 26 verified volume 156 issues through December 21, 2022. [R2 readback](evidence/2026-12-02/reg-08-seed-build.json) | Dec 5 15:00 UTC |
| REG-05 | Consultations outcomes | daily 15:15 UTC via the daily workflow | **Degraded manual receipt.** The API-triggered occurrence completed after the CSV memory repair and verified 50 editions. | **Degraded December 3.** The scheduled run retained 50 editions across 27 reports, including 23 bilingual. Seven checks remained unresolved. [Readback](evidence/2026-12-03/scheduled-reg-05-reg-16-cihr.json) |

Operational notes from this wave:
- **Cold start was broken at the container boundary.** The Workflow sends
  `inputState: null`; `runtime.py` required `state["sha256"]`. Fixed in
  `d64f9d6`. The first hosted occurrence of any new collection would otherwise
  fail. Worth one synthetic cold-start test in CI.
- The Worker reports a **workflow "complete"** while the receipt says
  **degraded**. Read the receipt, not the workflow status.
- The container logs hide which URL stalled; a 540 s acquisition kill reports
  only `-B exited -15`.
- Registry `args` may now carry values after flags (needed for
  `--session 45-1 --compose C-5`), not only bare flags.
- The image gate now follows `lib` imports transitively.

## Browser fallback candidates

A TLS read timeout is not a browser problem. The hosted collectors failed
`*.gc.ca` reads on 2026-12-02 while the same pages returned 200 in under 2.5 s
from another host, and a non-gc.ca collection completed on the same image. A
browser session would use the same Cloudflare egress and add cost, so transport
failures keep the retry policy instead: two retries with backoff, one request
per host, and the URL in the receipt reason.

DAT-04 left this list on 2026-12-02: the two download controls carry no `href`,
and the publisher builds both CSVs in the browser from three public files, so
the collector reproduces the transform and matched the archived browser capture
byte for byte. The browser lane is for pages that refuse the request or need
JavaScript, and it uses **crab-headless**, the CHS Linux Chromium container with the CrabScape
agent surface, rather than Cloudflare Browser Rendering. Scope:

| Family | Symptom | What the browser does | Acceptance |
| --- | --- | --- | --- |
| PAR-11 | The XML inventory presents an interactive challenge | Navigate, pass the challenge as a user would, read the inventory | The reported inventory matches the published detail pages |
| LAW-10 | CIRB and SST frames return a validation challenge | Load each frame and read the decision index | A decision sample resolves to a published citation |
| REG-09 | The acquisition host returns HTTP 403 | Fetch the packages and dictionaries as a browser | Both language views replay from archived bytes |

Shape: a private `services/browser` Worker running the pinned
`ghcr.io/chester-hill-solutions/crab-headless` digest, exposing one internal
`POST /fetch {url, want: text|html|download}`. A collector calls it only after a
403, a challenge page or a transport failure that survived the retry policy, and
records `browser: crab-headless@<digest>` with the archived bytes. It is never
the default path, never used for bulk PDFs, and stays under D-08.

## DAT-04 — PHAC weekly surveillance exports (browser lane not needed)

The exports were never behind a UI requirement. The two download controls on
`explore.html` / `explorer.html` carry no `href`; `downloadableData()` in
`sharedFunctions.js` builds both CSVs from the public `RVD_WeeklyData.csv`,
`Outbreaks.csv` and `PTSOS_Weekly_Flu_COVID.csv` and assigns them as `blob:`
URLs. The collector reproduces that transform, pins it to the publisher's
expressions (an edit fails the run closed), and reconciles the result with the
national aggregates. The 2026-12-02 cold start matched all four 2026-11-29
browser captures byte for byte: 120 laboratory and 72 clinical rows per
language, release 2026-11-27 through 2026-11-21, in 16 bounded requests with no
browser.

The chronic CCDSS series is outside the standing scope. `/ccdss/data-tool/`
now returns 301 to `/ccdss/`, `Download.aspx` redirects to the 404 page, and the
current tool is a JavaScript app over `https://health-infobase.canada.ca/api/CCDSS_v2025/`.
The 1,008-row detailed series needs its own intake before the inventory row can
claim it. [2026-12-02 evidence](evidence/2026-12-02/dat-04.json)

## PAR-09 — Parliament derived slice

Preflight complete on `02839345`. The existing Saturday 13:00 UTC Parliament occurrence now derives a Senate written-question response-tabling index from its retained bilingual Journals. The manual occurrence and independent restore/replay passed with 68 paired tablings across 58 question numbers and 1,103 verified source objects. This is tabling metadata only: original notices, replies, and attachments remain out of scope. No D1 migration, new cron, or Dockerfile change was needed. Native readback is scheduled for December 5 at 13:00 UTC. [PAR-09 evidence](evidence/2026-12-02/local-hosting-par-09.json)

## PAR-10 — Parliament Library originals slice

Preflight complete on `8576aadf`. The existing Saturday 13:00 UTC Parliament occurrence now acquires and independently replays the fixed Library of Parliament IRCC series `8560-451-1411-01..04`: four bilingual PDFs, four bilingual House tablings, and four related Senate citations. The hosted manifest retains 28 source receipts and 24 unique objects. The phase is custody/cadence for this exact-number series, not general sessional-paper discovery. The container image includes curl and Poppler; the 28-receipt replay passed with both the image's Poppler 25.03.0 and the local 26.01.0. Native readback is scheduled for December 5 at 14:45 UTC. No D1 migration or new cron was needed. [PAR-10 evidence](evidence/2026-12-02/local-hosting-par-10.json)

## PAR-18 — Parliament House Speaker rulings slice

Preflight complete on `8d14f695`. The existing Saturday 13:00 UTC Parliament occurrence now acquires the bilingual 45-1 House Speaker catalogue and independently replays all 62 cited editions against 54 retained publisher originals from 27 sittings. A controls-only seed restores just `archive/house-speaker-rulings/citation-controls`; it never replaces the full archive. New citations without a retained original fail closed as degraded with the last verified publication, while the base Parliament report remains complete. Native readback is scheduled for December 5 at 15:00 UTC. No D1 migration or new cron was needed. [PAR-18 evidence](evidence/2026-12-02/local-hosting-par-18.json)

## PAR-14 — Committee meeting notices slice

A December 3 private Crab diagnostic made one ordinary navigation to the English All Committee Meetings directory. It used the same verified Cloudflare HTTPS egress and exact path as the earlier raw HTTP collector. The main document returned HTTP 403 without a redirect, and Chromium rendered the House system error page. Fresh acquisition remains blocked pending a supported hosted route. The publisher contact draft stays internal. The temporary Worker, Workflow, container application and image tag were removed. A private Worker through the iMac later completed the bounded ACVA/AGRI acquisition and its standing Sunday recurrence. [Browser comparison](evidence/2026-12-03/par-14-crab-browser-comparison.json) [Recurring native readback](evidence/2026-12-03/par-14-recurring-native-readback.json)

The House and joint 45-1 index yielded 1,483 paired meeting notices. The locally
verified collector slice covers ACVA and AGRI, with 105 paired notices and 210
editions. The isolated local preflight candidate accepts a strict two-committee
Workflow request and independently restores content-addressed notice bytes from
`weekly/committee-replay-notices`. The staging overlay restricts verified HTTPS
egress to the relevant `www.ourcommons.ca` and `www.parl.ca` routes, with no
public ingress or cron. Both Worker typechecks, nine TypeScript tests, 14 Python
tests and the pinned Linux image build passed. [Local notices receipt](evidence/2026-12-02/par-14-notices.json)

On December 3, the API-triggered Workflow `committee-replay-1796315971915`
finished with a degraded receipt. The hosted request to the initial English
committee listing returned HTTP 403 before collection reached ACVA or AGRI.
Independent R2 readback verified the dated receipt and its 600-byte immutable
report. The run collected zero notice editions and produced no manifest for
restoration. An earlier API submission encoded `params` as a string and failed
before executing any Workflow steps. The corrected submission used a JSON
object. The legacy Workflow, cron settings and last-good manifest matched the
baseline. The temporary Worker, Workflow and container were removed. A second
R2 readback verified the same receipt and report bytes after cleanup. [Hosted preflight evidence](evidence/2026-12-03/par-14-staging-preflight.json)

For the next bounded retry, the House’s All Committee Meetings filters supplied
the 45-1 session and the same ACVA `30554` and AGRI `30553` records in both
languages. Ordinary HTTPS requests returned HTTP 200 for both directory pages,
all eight Work and Meetings indexes and four sampled notice documents. The
four Meetings indexes rediscovered the exact archived URL set of 52 ACVA and
53 AGRI bilingual pairs. Both editions of ACVA 52 expose document ID `14405435`.
Both editions of the historical AGRI 42 expose `14177601`. The sampled live HTML
hashes differ from the retained captures, so retain the earlier bytes under
their existing hashes and verify fresh bytes independently. A publisher revision
chain remains unverified. [House committee site guide](https://www.ourcommons.ca/procedure/procedure-and-practice-4/ch20-9-e.html) · [Exact source checks](evidence/2026-12-03/par-14-publisher-source-qualification.json)

The official compiled full-text notices are useful for the current schedule.
Both editions fetched on December 3 carried ACVA 52 with the same content anchor
and publication time. Historical AGRI 42 was absent from both. Those views
explicitly exclude joint committees. The House Open Data catalogue documents a
committee evidence XML export. Use the individual historical notice links for
this bounded replay. [English compiled notices](https://www.ourcommons.ca/DocumentViewer/en/committees-meetings-notices) · [French compiled notices](https://www.ourcommons.ca/DocumentViewer/fr/avis-reunions-comites) · [House Open Data](https://www.ourcommons.ca/en/open-data) · [Publisher use terms](https://www.ourcommons.ca/en/important-notices)

The authorized retry used verified HTTPS GETs on `www.ourcommons.ca` with the
exact routes below, a private notices-only Workflow, and the existing R2 path
`weekly/committee-replay-notices` for receipts and content-addressed notice
objects. The legacy Workflow, archive pointers, cron and shared ledger were
outside its write scope. The locally pinned retry candidate passed both Worker
typechecks, 12 TypeScript tests, 41 Python tests and the Linux image build.

| Publisher surface | Exact path or bounded pattern |
| --- | --- |
| English directory | `/Committees/en/Meetings` |
| French directory | `/committees/fr/Meetings` |
| Work and Meetings indexes | `/Committees/{en,fr}/{ACVA,AGRI}/{Work,Meetings}?parl=45&session=1` |
| English individual notice | `/DocumentViewer/en/45-1/{ACVA,AGRI}/meeting-{number}/notice` |
| French individual notice | `/DocumentViewer/fr/45-1/{ACVA,AGRI}/reunion-{number}/avis-convocation` |

The retry checked the directory first, with one request at a time per host and
caps of 8 MiB per URL, 1 GiB total and 600 seconds. The one API instance
`committee-replay-1796317957307` completed at 17:13:09 UTC on December 3. Its
initial English All Committee Meetings request returned HTTP 403. The collector
stopped before requesting the French directory or either committee’s notices.
The run retained zero notices. The dated receipt and 604-byte immutable report
passed independent R2 readback. Their bytes matched again after the temporary
Worker, Workflow and container were removed. The receipt has no archive
manifest to restore. Complete hosted qualification still needs a supported
publisher route from the runtime and a matching independent bilingual replay.
The three legacy archive pointers and the earlier degraded notice receipt and
report matched their before-run hashes. The separate Parliament deployment and
Saturday schedule also matched the baseline.
[Initial hosted result](evidence/2026-12-03/par-14-staging-preflight.json) · [Retry evidence](evidence/2026-12-03/par-14-qualified-staging-retry.json)

The linked-original work is a later slice. A cold House SECU run took 548 seconds
for 784 records, 307 English and 306 French searchable records, 68,903 passages
and 659 verified objects. The full 8.9 GB linked-original lane needs a resumable
R2 checkpoint and retained House index bytes. Native readback, serving and D-08
remain open. [Measured full-scope evidence](evidence/2026-12-02/par-14.json)

## GOV-14 — Institution Coverage bulk slice

Preflight complete on `04eaa699`. The existing Saturday 16:00 UTC Institution Coverage occurrence now acquires the official proactive-travel and proactive-hospitality CSV resources through the shared `federal-bulk.py` producer path, and the reducer counts their expense and nil-return resources with per-resource provenance. Both new producer attempts and both targeted replays passed; the full manual refresh was degraded by stale daily inputs and unrelated pre-existing producer failures. Native readbacks are scheduled after the December 5 16:00 UTC occurrence, staggered at 21:00 and 21:30 UTC for the two sources. No D1 migration, new cron, or Dockerfile change was needed. [GOV-14 evidence](evidence/2026-12-02/local-hosting-gov-14.json)

## FIN-16 — Institution Coverage bulk slice

Preflight complete on `4f44e6ee`. Proactive contracts joins the same Institution Coverage producer/reducer path, with a 7,200-second acquisition timeout for its 1.34M-row current scope. The targeted replay against the pinned GOV-14 workspace passed with all four registered resources (current, legacy, nil-return, and small-contract aggregates) and a 26.7-second producer attempt. The first replay hit the prior image during the rollout; the exact request passed the deployed validator locally and a fresh occurrence passed after image activation. Native readback is scheduled for December 5 at 22:00 UTC. [FIN-16 evidence](evidence/2026-12-02/local-hosting-fin-16.json)

## December 5–6 native readbacks

These are expected runs. Record a result only after inspecting the exact binding-triggered occurrence and its dated receipt. Times are UTC. Parliament's later readback slots and Institution Coverage's 21:00–22:00 checks refer to the same native occurrences shown below. [Calendar and collection registry](../services/publications/collections.json)

| Expected start | Workflow | Instance or instance suffix | Readback scope |
| --- | --- | --- | --- |
| Dec 5 13:00 | `civicsignal-stage-parliament` | `parliament-1796475600000` | PAR-09, PAR-10 and PAR-18 phases |
| Dec 5 14:30 and Dec 6 14:30 | `civicsignal-stage-publications` | `publication-cihr-funding-opportunities-1796481000000`, `publication-cihr-funding-opportunities-1796567400000` | FIN-07 follow-up, including the last-good pointer if degraded |
| Dec 5 15:00 | `civicsignal-stage-gazette` | `gazette-1796482800000` | REG-08 lifecycle checkpoint and archived issues |
| Dec 5 16:00 | `civicsignal-stage-institution-coverage` | Planned `institution-coverage-1796486400000`, with the delivered epoch from provider history if needed | GOV-14 travel and hospitality, FIN-16 contracts |
| Dec 6 17:00, 18:00 and 19:00 | `civicsignal-stage-publications` | `1796576400000`, `1796580000000`, `1796583600000` | LAW-07, REG-11 and REG-26 respectively |
| Dec 6 20:00, 21:00, 22:00 and 23:00 | `civicsignal-stage-publications` | `1796587200000`, `1796590800000`, `1796594400000`, `1796598000000` | Weekly Publications batches, with one `publication-<collection>-<suffix>` instance per registered collection |
| Dec 6 21:00 | `civicsignal-stage-publications` | `publication-federal-hydrometric-data-1796590800000` | DAT-05 station catalogue |
| Dec 6 21:00 | `civicsignal-stage-par14-imac-notices` | `0 21 * * SUN-1796590800000` | PAR-14 ACVA and AGRI bilingual notices |

Run these read-only checks from the repository root with authenticated `cf`, Python 3 and `jq`. Each successful Publications or Parliament verifier matches the trigger and date, reads the receipt and pinned report, restores the archive, and checks its independent replay. A complete Workflow with a degraded receipt remains degraded. Inspect the Parliament verifier's individual phase results because an unchanged last-good phase can coexist with a complete base receipt.

The deployed Parliament Worker version `8d14f695` currently has `0 13 * * SAT`
and one `PARLIAMENT` binding. On December 3 the corrected local verifier restored
the latest API occurrence `parliament-1796191661212` from 23 R2 chunks and
verified 1,137 source objects. Its Senate response phase verified 68 tablings
across 58 question numbers. The Library phase verified four originals and 28
source receipts. The Speaker phase verified 62 cited editions from 54
originals. The verifier reports the dated PAR-09 and PAR-10 statuses alongside
the independently verified publication. The December 5 checkpoints are 13:00
UTC for PAR-09, 14:45 for PAR-10 and 15:00 for PAR-18. Read all three phases
from the same receipt once the native instance finishes. [Current deployment and replay evidence](evidence/2026-12-03/parliament-native-readback-readiness.json)

```bash
export CLOUDFLARE_ACCOUNT_ID=$(jq -er .account_id services/publications/wrangler.jsonc)
readbacks=$(mktemp -d)
python3 -B scripts/verify-parliament-occurrence.py 1796475600000 > "$readbacks/parliament.json"
for epoch in 1796481000000 1796567400000; do
  python3 -B scripts/verify-publication-occurrence.py cihr-funding-opportunities "$epoch" \
    > "$readbacks/cihr-$epoch.json" || printf 'Check FIN-07 receipt for %s\n' "$epoch" >&2
done
while read -r collection epoch; do
  python3 -B scripts/verify-publication-occurrence.py "$collection" "$epoch" \
    > "$readbacks/publication-$collection-$epoch.json" || printf 'Check %s receipt for %s\n' "$collection" "$epoch" >&2
done <<'PENDING'
orders-in-council 1796576400000
iaac-assessment-registry 1796580000000
copyright-board-cases 1796583600000
PENDING
while read -r hour epoch; do
  jq -er --arg cron "0 $hour * * SUN" \
    '.collections | to_entries[] | select(.value.batches | index($cron)) | .key' \
    services/publications/collections.json |
  while read -r collection; do
    python3 -B scripts/verify-publication-occurrence.py "$collection" "$epoch" \
      > "$readbacks/publication-$collection-$epoch.json" || printf 'Check %s receipt for %s\n' "$collection" "$epoch" >&2
  done
done <<'BATCHES'
20 1796587200000
21 1796590800000
22 1796594400000
23 1796598000000
BATCHES
```

Use the [private December 5–6 checklist](../ops/december-5-6-readbacks/README.md) for the exact Gazette, Institution Coverage and PAR-14 provider checks and read-only restores. The verifier records Gazette provider, receipt and lifecycle outcomes independently. Institution Coverage can use Cloudflare's delivered epoch and reports its exact instance alongside report replay, producer success and input freshness. The previous native control was delivered 38 seconds after the planned time. Cloudflare had already reserved the Sunday PAR-14 cron instance when readiness was checked on December 3. Its dated receipt and the five other scheduled receipts were still pending. [Provider readiness](evidence/2026-12-03/december-5-6-native-readback-readiness.json)

## Queue by hosting path

### A — existing service

| Family | Target | First useful hosted scope |
|---|---|---|
| PAR-09 | Parliament | Senate response tablings from retained Journals; not original notices or full replies |
| PAR-10 | Parliament | Bounded originals for the existing 4,151-paper metadata phase |
| PAR-18 | Parliament | Bilingual House Speaker rulings index against retained originals |
| PAR-19 | Publications | House Board indexes and policy PDFs; meeting timeouts stay gaps |
| FIN-05 | Publications | Current bilingual Fiscal Monitor reports and listed bundles |
| FIN-12 | Publications | NRCan Green Jobs terms, plans, and service standards |
| FIN-16 | Institution coverage | `proactive-contracts` streaming producer and replay |
| FIN-18 | Publications | Treasury Board roster, consolidated reports, and VIA Rail series |
| FIN-19 | Publications | CIB financial-close data and public project map |
| FIN-20 | Publications | Treasury Board allotment annexes and Public Accounts statement |
| REG-05 | Consultations | TypeScript outcomes slice, standing selector, D1 migration, 24-object bootstrap |
| REG-16 | Publications | Health Canada weekly extract and nightly notice/product inventories |
| REG-17 | Publications | Official EN/FR recall bulk exports |
| REG-18 | Publications | Species at Risk schedules and registry-to-Gazette decision link |
| REG-19 | Publications | Separate FCAC decisions and PMPRB proceedings collections |
| REG-20 | Publications | CBSA D-memoranda indexes and bilingual control |
| REG-22 | Publications | OSB indexes and two file-number originals |
| REG-23 | Publications | Separate TFWP employer-compliance and LMIA workbook scopes |
| REG-24 | Publications | OSFI institution/pension registers and verified M4/LR slice |
| GOV-14 | Institution coverage | `proactive-travel` and `proactive-hospitality` scopes |
| GOV-18 | Publications | Procurement Ombud annual, practice, complaint, and follow-up reports |
| GOV-19 | Publications | General-election and by-election results with release selector |
| GOV-21 | Publications | Sixth Open Government Action Plan tracker and reporting CSV |
| GOV-22 | Publications | Treasury Board 15 workforce CSV series and headline controls |
| GOV-24 | Publications | Bounded exact-URL LAC lookups and capture dates |
| GOV-25 | Publications | PCO inquiry index and verified POEC/Hogue inventories |
| DAT-02 | Publications | WDS table metadata with release-day selector and prior-head retention |
| DAT-03 | Publications | Bounded NRC OAI-PMH datestamp windows |
| DAT-06 | Publications | Year-scoped AAFC bilingual outlooks and matched tables |
| DAT-07 | Publications | FGP/GeoGratis metadata from a pinned CKAN snapshot |

### B — new service, container, or bulk lane

| Family | Needed path |
|---|---|
| PAR-04 | House collector plus PDF-capable runtime, cross-bill discovery, separate failure domain |
| PAR-14 | Qualify the bounded notices phase through the hosted Workflow and retain a resumable R2 checkpoint before extending linked-original intake. |
| FIN-03 | Appropriation Workflow reusing Publications inputs; `special-warrants.py` alone is an A slice |
| REG-08 | Qualify the Gazette lifecycle phase on its standing occurrence using the merged volume 156 bootstrap. Wider historical coverage and the read model remain open. |
| GOV-23 | Bulk runner, preferably Institution coverage; ~585 MB originals and 1.58M paired IDs |
| DAT-05 | Monthly compact station projection as A; full HYDAT needs a separate bulk lane and disk budget |
| DAT-08 | Shared partitioned/versioned open-data catalogue lane, preferably Institution coverage |

### C — primary-source access limit for the outstanding scope

| Family | Narrower path |
|---|---|
| LAW-08 | Host first 50 treaty IDs per language and 20 historical index PDFs in Publications; full register returns HTTP 500 |
| REG-21 | Preserve catalogue metadata and verified mirror/Gazette chain in Publications; primary originals return 403 |

## Acceptance for each family

1. Add the collection or scope to the target service with a bounded source and replay contract.
2. Configure the cadence. Publications collections start cold; services that restore a prebuilt archive seed it per their runbook.
3. Run local replay and service-level verification before deployment.
4. Deploy the service, confirm the new container image is active, then trigger one manual occurrence as preflight. A Worker upload can finish before the container rollout; triggering during that window can hit the prior image.
5. Verify the first native calendar occurrence with `scripts/verify-publication-occurrence.py` or the service equivalent.
6. Update the inventory status, the public JSON, and the release ledger. Leave public serving under D-08.

## Progress

- 2026-12-01: Classified all 40. Batch 1 started for FIN-05, REG-17, REG-20, GOV-21, and REG-22. All five passed manual preflight and independent replay. The first Fiscal Monitor attempt was terminated and its fresh retry passed. The LAW-07 comparison also exposed sliding pagination and a 120-attachment cap; both are fixed and the current 72-record window now verifies all 144 attachments. The first Publications image deployed as `bcf21ae9`; a follow-up image carries the Next-link pagination fix. Native readbacks are scheduled for December 2 (REG-17) and December 6 (the four Sunday collections and LAW-07). [Batch 1 evidence](evidence/2026-12-01/local-hosting-batch-1.json) Batch 2 deployed as `8d2e6d10` with FIN-12, FIN-18, FIN-19, FIN-20, and REG-16; all five passed preflight and independent replay. Native readbacks are scheduled for December 2 (REG-16) and December 6 (the four Sunday collections). [Batch 2 evidence](evidence/2026-12-01/local-hosting-batch-2.json) Batch 3 deployed as `ecb99eb0` for REG-18, GOV-25, GOV-22, REG-23, and REG-24 on a new Sunday 21:00 UTC Publications batch; all five passed preflight and independent replay. Native readbacks are scheduled for December 6. [Batch 3 evidence](evidence/2026-12-02/local-hosting-batch-3.json) Batch 4 deployed as `87275552`; GOV-19 and REG-19 passed preflight and independent replay, while GOV-24 is deferred after LAC rate limiting and removed from the standing batch. [Batch 4 evidence](evidence/2026-12-02/local-hosting-batch-4.json) Batch 5 deployed as `8baf283b` for GOV-18 and DAT-03 on a new Sunday 23:00 UTC Publications batch; both passed preflight and independent replay after the archive-egress and TLS repairs. Native readbacks are scheduled for December 6. [Batch 5 evidence](evidence/2026-12-02/local-hosting-batch-5.json) Batch 6 deployed as `2c16a00b` for PAR-19 and DAT-06 in the Sunday 23:00 UTC Publications batch; both passed preflight and independent replay. Native readbacks are scheduled for December 6. [Batch 6 evidence](evidence/2026-12-02/local-hosting-batch-6.json) PAR-09 deployed as `02839345` into the Saturday 13:00 UTC Parliament occurrence; manual preflight and independent restore/replay passed, and its native readback is scheduled for December 5. [PAR-09 evidence](evidence/2026-12-02/local-hosting-par-09.json) Batch 7 deployed as `fe7f3b70` for DAT-02 with a deterministic Friday release-day selector; preflight and independent replay passed. Native readback is scheduled for December 6. [Batch 7 evidence](evidence/2026-12-02/local-hosting-batch-7.json) GOV-14 deployed as `04eaa699` into the existing Saturday 16:00 UTC Institution Coverage occurrence; both new producers and their targeted replays passed. Native readback is scheduled for December 5. [GOV-14 evidence](evidence/2026-12-02/local-hosting-gov-14.json) FIN-16 deployed as `4f44e6ee` on the same bulk path; its targeted replay passed with all four registered resources, and native readback is scheduled for December 5 at 22:00 UTC. [FIN-16 evidence](evidence/2026-12-02/local-hosting-fin-16.json) PAR-10 deployed as `8576aadf`; the fixed four-paper Library originals slice passed manual preflight and independent readback with 28 receipts and 24 unique objects. Native readback is scheduled for December 5 at 14:45 UTC. [PAR-10 evidence](evidence/2026-12-02/local-hosting-par-10.json) PAR-18 deployed as `8d14f695`; the bilingual House Speaker catalogue and all 62 citation editions against 54 retained originals passed manual preflight and independent readback. Native readback is scheduled for December 5 at 15:00 UTC. [PAR-18 evidence](evidence/2026-12-02/local-hosting-par-18.json)

- 2026-12-02: the two daily readbacks were captured and replayed. REG-17 passed its first complete standing receipt: 68,909 records, three sources, 34,453 paired publisher IDs, no English-only IDs, and the eight-to-three language asymmetry now resolved to three French-only IDs. REG-16 degraded on a publisher connection reset during acquisition and kept its 2026-12-01 complete state; the next daily occurrence is Dec 3 14:30 UTC. The two shell automations that were scheduled for 15:00 UTC wrote zero-byte files, so both commands were rerun interactively; a later automation-shell run of the same command completed in about 15 seconds, which points at a slow first restore being cut off. The 34 per-family shell readbacks were replaced by agent-driven sweeps at 02:00 and 15:30 UTC that retry and reject empty receipts. [December 2 readback](evidence/2026-12-02/native-readback.json)
- 2026-12-02 (batch 8): `services/publications/collections.json` became the single source for 71 collections, generating the Worker enum, cron batches and Dockerfile collector regions. FIN-03 special warrants, LAW-08 treaty register and REG-21 transportation safety passed local acquisition and independent replay (2/70/14 records). Hosted preflight and native readbacks remain open.
- 2026-12-02 (ledger and cold start): `50611b7c` added cold start for new collections and a per-run ledger object. `elections-canada-results` completed on the same image (343 records, ledger row written); three gc.ca collections degraded on transport read timeouts, with the ledger recording each. Bounded collectors now retry twice with backoff, serialize per host, and name the failing URL.


## Local Home development against the API

The public host is the Home Worker. Home forwards `/api/*` to the API Worker
through the `CIVICSIGNAL_API` service binding, so there is no separate public
API hostname. Local Home needs a reachable API; the `CIVICSIGNAL_API_URL`
setting is the escape hatch that makes Home use `fetch` instead of the binding.

Start from the committed template:

```sh
cp services/home/dev.vars.example services/home/.dev.vars
```

The copy is gitignored. Put a real workspace key in it and never commit the
file. `CIVICSIGNAL_API_URL` accepts `https://` or `http://localhost:8787`
(likewise `127.0.0.1`).

### Option A — a local API worker

```sh
cf dev                      # repo root; the API Worker on http://127.0.0.1:8787
cd services/home && cf dev  # Home on http://localhost:5175
```

Set `CIVICSIGNAL_API_URL=http://127.0.0.1:8787`. The local API uses local D1
simulations, so its auth store starts empty: the key must exist in the local
`AUTH_DB` with `civicsignal.retrieve` and a billing row in
`civic_workspace_billing`, or the API answers 401/403. The route also needs
`PARLVU_PREVIEW=on` (it is on in the committed `wrangler.jsonc`).

### Option B — a remote-backed local API worker

```sh
cf dev --remote             # repo root; current code against deployed bindings
```

This is Worker-only (no Docker) and uses the deployed D1, KV, R2 and auth store,
so an existing workspace key works. Point Home at
`CIVICSIGNAL_API_URL=http://127.0.0.1:8787`. This is the quickest way to see
the calendar live panel with today's real ParlVu feed.

### Option C — the public surface

`CIVICSIGNAL_API_URL=https://civicsignal.chesterhillsolutions.ca` also works
when the deployed surface is current: Home serves `/api/parlvu/live` by
forwarding it to the API. It adds a public round trip, so prefer A or B while
developing.

Do not use retired preview hosts. In particular
`https://preview-policy-feed-civicsignal.chester-hill-solutions.workers.dev`
answers 404; with that URL the calendar live panel correctly reports
"Live information is unavailable right now" for every workspace.

The ParlVu live feed is authenticated but not workspace-scoped. One configured
feed key can serve any signed-in workspace, and the API meters each read to the
key's issuing workspace. Keep that workspace's allowance in mind when testing.

