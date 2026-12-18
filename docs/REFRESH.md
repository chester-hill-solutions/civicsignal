# Intake refresh

Use the Cloudflare sections to operate private staging from any authorized host. The local commands reproduce reference runs during migration. The [master plan](PLAN.md#pipeline-verification-priorities) tracks each source through its hosted calendar test and cutover. D-08 governs hosted publication and cadence per corpus.

## Cloudflare consultations staging

The [staging Worker configuration](../services/consultations/wrangler.jsonc) identifies the private Worker and its dedicated D1, R2 and Workflow bindings. The combined daily coordinator starts the Workflow instance `consultations-<scheduledTime>`, where the suffix is the Unix time in milliseconds. Operators can inspect that instance in Cloudflare Workflows from any authorized host. A completed instance returns the revision, row count and R2 receipt key. Inspect the failed step and its error for an incomplete instance.

The [Workflow](../services/consultations/worker.ts) archives the public CSV and dictionary by SHA-256 before publication. A retry of the publication step reads those checkpointed objects. The D1 transaction publishes record changes and their history together. A private service binding then uses the same lookup function as the product API to verify a source row's English and French titles. Its dated receipt in `consultations/runs/` identifies the original bytes, catalogue revision, D1 publication rows read and written, and the verified record. Request these objects through authenticated Cloudflare access. Customer workspace authorization and billing belong to the product API.

Traces are enabled for this Worker. Read them with `cf observability telemetry query` and an explicit camelCase body: the API rejects the CLI's kebab-case flags, and an ad-hoc query needs a `parameters` object even when it is empty. The `traces` view returns one summary per trace (services, duration, span count, errors); the `events` view filtered by `$metadata.traceId` returns that trace's log and span events.

```sh
body=$(cat <<'JSON'
{"queryId":"consultations-traces","timeframe":{"from":1796274000000,"to":1796275800000},
 "view":"traces","limit":50,
 "parameters":{"filters":[{"key":"$metadata.service","operation":"includes","type":"string","value":"consultation"}]}}
JSON
)
cf observability telemetry query --body "$body"
```

Replace the two timestamps (Unix milliseconds) with the occurrence window. The same body shape works without filters for an account-wide view, with `"view":"events"` for log lines, and with `"view":"calculations"` plus a `calculations` array for aggregates.

For an operator-triggered staging check, select the project account in `cf` and run the command below. It creates one manual instance with the current time. For calendar evidence, correlate the combined coordinator occurrence with this child instance and its R2 receipt.

```sh
consultations_ms=$(node -p 'Date.now()')
cf workflows instances create civicsignal-stage-consultations \
  --body "{\"instance_id\":\"consultations-$consultations_ms\",\"params\":{\"scheduledTime\":$consultations_ms}}"
```

To compare Worker execution with an acquired catalogue, run the following from the repository root. The test reads the receipt and content-addressed originals under `data/corpus/consultations/sources/`. It checks the revision, repeats the same trigger, advances the calendar one day, and verifies the unchanged replay in isolated local storage.

```sh
CIVICSIGNAL_WORKERD_TESTS=1 \
CIVICSIGNAL_CONSULTATIONS_REFRESH_REFERENCE=dist/refresh/receipts/consultations.json \
bun run test test/consultations-refresh-workerd.test.ts
```

## Cloudflare NSERC funding staging

The combined daily coordinator starts the [private NSERC Workflow](../services/funding/wrangler.jsonc) with instance ID `nserc-<scheduledTime>` in Unix milliseconds. Its [private Python collector](../services/funding/collector/wrangler.jsonc) runs the same bilingual CCI catalogue parser as the local operator and preserves the official HTML pages and the dated inventory in the dedicated funding R2 bucket. Cloudflare performs the publisher fetches and all storage operations.

Use the instance status and `funding/nserc/runs/<instanceId>.json` in R2 to check the outcome. The receipt identifies the inventory by SHA-256, the number and size of the sources, and the serving revision. It also records publication row counts and private English and French lookups with hashes of the served terms. A later observation can capture changed HTML while leaving the edition history unchanged. Check the publication revision and edition events to establish whether program terms changed.

For a manual staging check, select the project account in `cf` and use the same numeric time in the instance ID and payload.

```sh
nserc_ms=$(node -p 'Date.now()')
cf workflows instances create civicsignal-stage-funding \
  --body "{\"instance_id\":\"nserc-$nserc_ms\",\"params\":{\"scheduledTime\":$nserc_ms}}"
```

The following checks exercise the scheduled publisher locally against an acquired inventory and its archived HTML.

```sh
CIVICSIGNAL_WORKERD_TESTS=1 \
CIVICSIGNAL_NSERC_REFRESH_REFERENCE=data/corpus/funding/nserc.json \
CIVICSIGNAL_NSERC_FUNDING_REFERENCE=data/corpus/funding/nserc.json \
bun run test test/funding-refresh-workerd.test.ts test/funding-hosted-publish.test.ts
```

## Cloudflare ESDC funding staging

The combined daily coordinator starts the [ESDC Workflow](../services/funding/esdc/wrangler.jsonc), which uses a [private collector](../services/funding/esdc-collector/wrangler.jsonc). The two Workers share the funding D1 and R2 resources with NSERC. The Workflow accepts only ESDC inventory, writes ESDC catalogue rows, and verifies an English and a French edition through the private lookup service.

The following command starts a manual observation in the staging account.

```sh
export CLOUDFLARE_ACCOUNT_ID=ad5ec479b9a421faa2ed06c3d1c2b23a
esdc_ms=$(node -p 'Date.now()')
cf workflows instances create civicsignal-stage-esdc \
  --body "{\"instance_id\":\"esdc-$esdc_ms\",\"params\":{\"scheduledTime\":$esdc_ms}}"
```

Check the instance status, then read `funding/esdc/runs/<instanceId>.json` in the staging funding bucket. The receipt links the dated capture with its catalogue revision, edition and gap counts, D1 publication rows read and written, and bilingual lookup hashes. For a scheduled run, match the calendar event's millisecond timestamp to the instance ID. A retry of an interrupted acquisition uses the same observation time to recover verified pages. A new calendar occurrence rechecks the publisher.

From an authorized checkout, use the timestamp of the occurrence you want to inspect in the following read-only commands.

```sh
cf workflows instances get "esdc-$esdc_ms" --workflow-name civicsignal-stage-esdc --simple true
bunx wrangler r2 object get "civicsignal-stage-funding/funding/esdc/runs/esdc-$esdc_ms.json" \
  --config services/funding/esdc/wrangler.jsonc --remote --pipe
```

If acquisition stops before publication, inspect the failing URL in the collector log and the saved page references under `funding/esdc/observations/<observedAt>/pages/`. Restart the same Workflow instance to continue that observation. The collector's `esdc-acquisition-complete` log records how many URLs it fetched and how many it recovered from checkpoints, including confirmed missing pages. The Workflow checks archived originals and terminal HTTP evidence before committing the catalogue to D1.

## Cloudflare House committee calls staging

The combined daily coordinator starts the private House Workflow for session 45-1. It captures the two official participation indexes, their linked study pages and eight Senate coverage probes. The Workflow retains each original and its request timestamp in R2. The publication transaction applies the dated call and study-link changes to the sealed committee database. The last full corpus cutoff still identifies the base corpus. The authenticated product check confirms the served English and French calls, linked studies and related counts. [Workflow configuration](../services/house/wrangler.jsonc) · [Collector configuration](../services/house-collector/wrangler.jsonc)

Each occurrence uses an instance ID of the form `house-calls-<scheduledTime>`, with the UTC event timestamp in Unix milliseconds. To inspect an occurrence and read its completion receipt, select the staging account and use its instance ID.

```sh
export CLOUDFLARE_ACCOUNT_ID=ad5ec479b9a421faa2ed06c3d1c2b23a
cf workflows instances get "$house_instance" --workflow-name civicsignal-stage-house --simple true
cf r2 objects get "committee/house-calls/runs/$house_instance.json" --bucket-name civicsignal-stage-funding
```

If House acquisition is interrupted after retaining pages, restart the same incomplete instance to reuse verified originals and request timestamps. For a confirmed publisher 403, read the refusal under `committee/house-calls/failures/<instanceId>.json` and the combined report. Use the dated receipt when investigating a completed occurrence. A new calendar occurrence makes fresh publisher requests. The Cloudflare Workflow status names the failed step. The completion receipt records the R2 inventory digest, committed call counts, both language checks, and product usage. If a Senate probe is unreadable, its checkpoint records that outcome. A missing House page fails acquisition.

The November 29 local restore verified both House directory editions and all 244 Work and Meetings HTML originals. There are 61 committee directory entries per language, including six joint routes, and 1,483 paired meeting notices. The fresh catalogue parsed 1,344 of 1,346 study routes. Both languages of PROC study 13086260 return HTTP 404, and the current Meetings indexes still cite them. To refresh the index, run `python3 -B scripts/committee-catalogue.py --chamber house --merge-existing --finalize --workers 4 --output <isolated-catalogue.json>`. Use the dated commands to regenerate publication parts for that exact catalogue before rebuilding the local SQLite candidate. The recorded rebuild used retained originals and an identical replay added zero events. The latest follow-up replayed the English SECU meeting 12 minutes and found 46 unchanged passages. The French language-switch link returns HTTP 404. Verify the fresh study pages, brief listings and linked originals before qualifying a native run. [House catalogue and corpus replay](evidence/2026-11-29/house-committee-source-controls.json) · [Publisher link follow-up](evidence/2026-11-29/house-committee-publisher-link-followup.json)

For the latest completed D1 observation, compare all hosted call rows with a replay through the local intake operator using the hosted originals and the prepublication snapshot. The command writes its replay database to a temporary directory.

```sh
python3 -B scripts/verify-house-staging.py "$house_instance"
```

## Combined Cloudflare daily refresh

The private combined Workflow starts consultations, NSERC, ESDC and House calls daily at **15:15 UTC** (10:15 Toronto standard time or 11:15 during daylight time). The coordinator owns the staging calendar. Each child keeps its own dated acquisition and publication receipt. When the children finish, the combined Workflow checks the authenticated API and writes a single immutable report. [Coordinator configuration](../services/daily/wrangler.jsonc)

```sh
export CLOUDFLARE_ACCOUNT_ID=ad5ec479b9a421faa2ed06c3d1c2b23a
cf workflows instances list --workflow-name civicsignal-stage-daily --per-page 10
cf workflows instances get "$daily_instance" --workflow-name civicsignal-stage-daily --simple true
cf r2 objects get "daily/runs/$daily_instance.json" --bucket-name civicsignal-stage-funding
```

Use the report's `status` as the outcome. A complete run refreshed and verified all four sources. A degraded run records a failed or timed-out intake alongside the successful intake and serving checks. A failed report indicates a verification error or an unproven House fallback. Cloudflare shows the coordinator as complete once it has retained any of these reports.

For a House 403, the source outcome includes the exact publisher URL, status and immutable failure receipt. The coordinator compares D1 fingerprints of the House call rows, links, publication head and cutoff before and after the failure. It also checks the prior completion receipt in R2. When those match, it verifies the English and French product responses against that saved House observation. The report marks this verification `last-good` and retains the current successful receipts for consultations and both funding catalogues.

The November 27 standing run verified the retained House publication after a 403. The November 28 standing run acquired and published a new House observation and passed all nine authenticated checks with a `current` verification basis. The weekly committee base cutoff remained November 25. [Standing receipts](evidence/2026-11-28/standing-pipeline-readback.json)

Use an operator-triggered occurrence only when the calendar and other manual occurrences are idle. Its child IDs use the same timestamp as the coordinator, so the report identifies the exact attempts.

```sh
daily_ms=$(node -p 'Date.now()')
cf workflows instances create civicsignal-stage-daily \
  --body "$(jq -cn --arg id "daily-refresh-$daily_ms" --argjson ms "$daily_ms" '{instance_id:$id,params:{scheduledTime:$ms}}')"
```

## Private daily product checks

The private Workflow calls the product Worker with a retrieval-only key for the staging workspace. It verifies consultation search and history, House calls and study links, and the English and French paths from the Finance Committee brief to NSERC and ESDC program terms. It also checks public discovery, unauthenticated rejection and the exact change in the workspace's usage count. Run one verification at a time to keep the usage comparison attributable to that run. [Worker configuration](../services/daily-checks/wrangler.jsonc)

Select the three completed source observations and the SHA-256 of the committee reference for the sealed session. The following example targets November 25 staging data. For a later run, update all four inputs to match the published catalogues.

```sh
export CLOUDFLARE_ACCOUNT_ID=ad5ec479b9a421faa2ed06c3d1c2b23a
daily_id="daily-$(node -p 'Date.now()')"
params='{"consultations":"consultations-1795644602710","nserc":"nserc-1795646402601","esdc":"esdc-1795648539258","committee":"8748ad16ba57dd3d5db5a4a7bcfee9b72c64f7092451b9391ce31ee003643607"}'
cf workflows instances create civicsignal-stage-daily-checks \
  --body "$(jq -cn --arg id "$daily_id" --argjson params "$params" '{instance_id:$id,params:$params}')"
cf workflows instances get "$daily_id" --workflow-name civicsignal-stage-daily-checks --simple true
bunx wrangler r2 object get "civicsignal-stage-funding/daily/serving/$daily_id.json" \
  --config services/daily-checks/wrangler.jsonc --remote --pipe
```

The Workflow writes the receipt after every case passes. It records each request path, status and correlation ID, the usage counter before and after each case, and the source references used for comparison. For an incomplete instance, the Workflow status identifies the failing step. [Verification code](../services/daily-checks/worker.ts)

## Daily Mac fallback

The installed 06:15 Toronto LaunchAgent runs House committee calls. The combined Cloudflare calendar owns scheduled consultations, NSERC and ESDC funding. Both funding publications passed native authenticated bilingual readback. The weekly notices workflow consumes the hosted consultations catalogue. [Funding cutover evidence](evidence/2026-11-26/funding-mac-cutover.json) · [Consultation notices cutover](evidence/2026-11-26/consultation-notices-cloudflare.json)

| Collection | Command | Measured (2026-11-24) |
| --- | --- | --- |
| House committee calls | `bun run refresh:committee-calls` | ~30 s, 30 study pages + 8 Senate pages |

After an interrupted local ESDC capture, run `python3 -B scripts/funding-esdc.py --output data/corpus/funding/esdc.json --resume` before the next regular capture. This resumes that observation, verifies archived pages, and reuses confirmed missing detail pages. A fresh invocation begins a new observation and checks the publisher again. The full-size recovery test withheld one page, then recovered it while preserving the 196 editions and 56 reported gaps. [Checkpoint evidence](evidence/2026-11-25/esdc-checkpoint.json)

To verify the ESDC publisher separately, run the following against a completed inventory. It publishes into isolated local D1, repeats the observation with a later timestamp, and compares every row in the four serving tables with the SQLite reference. [Recorded ESDC result](evidence/2026-11-25/esdc-d1-local.json)

```sh
CIVICSIGNAL_WORKERD_TESTS=1 \
CIVICSIGNAL_ESDC_FUNDING_REFERENCE=data/corpus/funding/esdc.json \
bun run test test/funding-acquired-publish-workerd.test.ts
```

For local diagnostics, `bun run refresh:daily` runs consultations, House calls and both funding catalogues in sequence. Each step writes its own outcome. A step failure allows the remaining steps to continue and sets a nonzero process exit status.

```sh
bun run refresh:daily
bun run refresh:daily --only consultations --report dist/refresh/one.json
```

Every invocation writes a dated report in `dist/refresh/`. The installed schedule and manual selective retries update `latest-partial.json`. Use `latest-full.json` for the most recent attempt covering all three intakes and `latest-successful-full.json` for the last successful full run. The existing `latest.json` follows the latest invocation of either scope. For older reports, check the step names and whether serving verification was recorded.

The daily runner checks manually selected consultations and funding against their local catalogue databases. It publishes House calls into the dedicated committee D1 database and checks the served editions against the intake. After all selected steps pass, it records their authenticated Worker checks in `workerVerification` before writing the report. The installed schedule runs one check and a full manual run uses four. Use the dated report to look up an edition in the same database served by the Worker.

To verify the current consultation observation through authenticated Worker requests, point the endpoint test at the matching database and intake receipt. It checks both languages against the archived publisher files and verifies the usage charged for the requests.

```sh
CIVICSIGNAL_CONSULTATIONS_SQLITE=data/corpus/consultations/catalogue.sqlite \
CIVICSIGNAL_CONSULTATIONS_RECEIPT=dist/refresh/receipts/consultations.json \
bun run test test/endpoints.test.ts -t 'consultations through the Worker against the acquired catalogue'
```

For the committee and funding checks, set `CIVICSIGNAL_COMMITTEES_D1` to the serving database file identified in the full report. Set `CIVICSIGNAL_COMMITTEES_SOURCE_SQLITE` to the acquisition database (normally `data/corpus/committees/committee.sqlite`) and `CIVICSIGNAL_COMMITTEE_CALLS_RECEIPT` to `dist/refresh/receipts/committee-calls.json`. Set `CIVICSIGNAL_FUNDING_SQLITE` to `data/corpus/funding/catalogue.sqlite`. Its sibling `esdc.json` and `nserc.json` identify the acquired observations, and the archived copies verify the packet bytes. Run the same endpoint file with the test filter `committee calls through the Worker|Polytechnics Canada funding recommendations`.

A quiet day shows zero additions, removals and changes in each summary. A step that reports changes you did not expect is the signal to open its receipt and the collection's contract before trusting the serving data.

A lock file (`dist/refresh/lock.json`) stops two runs overlapping. A lock whose process is gone, or that is more than two hours old, is replaced.

## Scheduling on macOS

```sh
scripts/schedule/install-daily.sh     # launchd agent, daily at 06:15 local
scripts/schedule/uninstall-daily.sh   # remove it; local data stays
launchctl kickstart -k gui/$(id -u)/com.civicsignal.refresh-daily   # run now
```

The agent runs `bun scripts/refresh-daily.ts` with the repository as its working directory and appends to `~/Library/Logs/civicsignal-refresh.log`. It is a per-user agent that runs while the user is logged in. To verify the regular 06:15 Toronto event, correlate the agent's run count and exit status with the full report path in its own log, the dated report's start and finish, and the serving checks for all three intakes. A manual kickstart or a sibling job has its own evidence.

Inspect only the job status fields when troubleshooting. Launchd's full diagnostic can include inherited credentials.

```sh
launchctl print "gui/$(id -u)/com.civicsignal.refresh-daily" |
  awk '/^[[:space:]]*(state|runs|last exit code) = / { print }'
```

On Linux, use the same command from cron:

```
15 6 * * * cd /path/to/civicsignal && /path/to/bun run refresh:daily >> "$HOME/.local/state/civicsignal-refresh.log" 2>&1
```

On November 24 a temporary calendar job with the installed command, standard process priority, working directory and PATH finished the full intake in 16m 49.643s. Four authenticated Worker checks passed against the refreshed stores. The 06:15 job uses those same settings. [Calendar verification](evidence/2026-11-24/daily-calendar-refresh.json)

Capture a baseline before the regular occurrence. After it finishes, supply that baseline and the Toronto date to correlate the installed agent’s extra run, appended log, dated full report and serving checks. The verifier exits unsuccessfully if the evidence is incomplete.

```sh
python3 -B scripts/schedule/verify-daily-calendar.py > dist/refresh/calendar-before.json
python3 -B scripts/schedule/verify-daily-calendar.py --baseline dist/refresh/calendar-before.json --date 2026-11-25
```

## Cloudflare weekly federal discovery staging

The private federal discovery Workflow reads the checked-in register, archives its exact bytes, and acquires the registered government catalogue endpoints. It fetches each distinct publisher URL once per observation and retains every series membership. This is the discovery stage for datasets and catalogue indexes. The report and original objects live in the private weekly R2 bucket. [Registered sources](evidence/2026-11-23/federal-public-service-sources.csv) · [Workflow configuration](../services/federal-register/wrangler.jsonc)

Cloudflare runs the Workflow every Saturday at 14:00 UTC, which is 09:00 Toronto in standard time and 10:00 in daylight time. The November 26 qualification used a temporary Thursday trigger. The Saturday cutover changed the calendar and verified the active deployment and bindings. [Native qualification and calendar readback](evidence/2026-11-26/federal-discovery-cloudflare.json)

```sh
export CLOUDFLARE_ACCOUNT_ID=ad5ec479b9a421faa2ed06c3d1c2b23a
cf workflows instances list --workflow-name civicsignal-stage-federal-register --per-page 10
cf r2 objects get weekly/federal-discovery/latest-complete.json --bucket-name civicsignal-stage-weekly
federal_instance=$(cf r2 objects get weekly/federal-discovery/latest-attempt.json --bucket-name civicsignal-stage-weekly | jq -er '.instanceId')
python3 -B scripts/verify-federal-register-staging.py "$federal_instance"
```

The verifier reads back every archive and request checkpoint and compares the inventory with the pre-port parser. Pass `--compare-baseline` with the latest complete local receipt and its matching download cache to identify publisher bytes and normalized endpoint inventories that changed since the Mac observation.

Each occurrence creates an immutable report at `weekly/federal-discovery/runs/federal-discovery-<scheduledTime>.json`. A partial report identifies the failed endpoints through its inventory and advances only the latest attempt. Consumers use the latest complete report and its verified inventory for downstream discovery. A retry of an interrupted observation reuses verified request checkpoints. A new occurrence fetches the publisher again.

The local federal bulk, publications, guidance and report-directory steps still read their local discovery database or archive. Keep the local weekly operator active while moving those consumers to the hosted register.

### Official institution titles

The same weekly Workflow imports the bilingual titles from the verified catalogue entry for that occurrence. It selects the single official CSV, verifies the ordered fields and records, and retains the exact CSV and parsed records by SHA-256 in private R2. The titles receipt pins the discovery receipt and packet hashes. An issue with an unrelated catalogue can leave the register partial while the verified titles entry supplies the import. An unavailable titles catalogue records a skipped import, and a refused or invalid CSV records a failed import. Both outcomes advance the titles attempt pointer and preserve the last complete set.

```sh
titles_instance=$(cf r2 objects get weekly/official-titles/latest-attempt.json --bucket-name civicsignal-stage-weekly | jq -er '.instanceId')
cf r2 objects get weekly/official-titles/latest-complete.json --bucket-name civicsignal-stage-weekly
python3 -B scripts/verify-official-titles-staging.py "$titles_instance"
```

The verifier rereads the archived catalogue and CSV, runs the pre-port bulk validator, and compares every field and row. The institution coverage report follows `weekly/official-titles/latest-complete.json` to the immutable receipt and replays its archived CSV and ordered records. The Cloudflare Workflow reads the private bucket through its R2 binding. The local fallback uses `cf`. Both record the receipt hash alongside the source citation. The Mac weekly schedule no longer downloads the titles CSV from the publisher. [Coverage cutover](evidence/2026-11-26/coverage-titles-cutover.json)

The November 26 native qualification completed all seven steps on their first attempt. It verified the original checksum and every field and row against the local reference. Cloudflare confirmed the standing Saturday calendar after the temporary Thursday trigger was removed. [Titles qualification](evidence/2026-11-26/official-titles-cloudflare.json)

### GC Service Inventory

The weekly Workflow selects the Service Inventory CSVs from the same occurrence’s verified catalogue entry. It acquires each file as a separate Workflow step, validates its published fields and records, and retains the original in private R2. The successful resource checkpoint pins the occurrence, resource URL, SHA-256, size, headers and record count. A retry verifies and reuses that checkpoint. Each new occurrence fetches the source again. The collector bounds each resource to 24 MiB and 60 seconds of publisher access.

```sh
service_instance=$(cf r2 objects get weekly/service-inventory/latest-attempt.json --bucket-name civicsignal-stage-weekly | jq -er '.instanceId')
cf r2 objects get weekly/service-inventory/latest-complete.json --bucket-name civicsignal-stage-weekly
python3 -B scripts/verify-service-inventory-staging.py "$service_instance"
```

The latest complete pointer advances after every selected CSV passes. A failed resource or unavailable catalogue appears in the latest attempt and preserves the last complete set. Follow the dated receipt’s resource references for the original CSVs. The independent verifier rehashes and replays each original against its occurrence checkpoint and the pre-port importer.

The native November 26 qualification published all four CSVs with 27,495 rows in 40.8 seconds. Independent readback replayed every archived CSV and verified the dated discovery receipt, per-resource checkpoints and both pointers. The operating schedule remains Saturday at 14:00 UTC. [Service Inventory qualification](evidence/2026-11-26/service-inventory-cloudflare.json)

The institution coverage report reads the latest complete Service Inventory receipt and verifies every resource checkpoint, archive hash, header and row count before publishing the report. Its source entries retain the hosted receipt and checkpoint hashes. The Cloudflare Workflow uses its R2 binding and the local fallback uses `cf`. The Mac weekly runner no longer fetches Service Inventory CSVs from the publisher. [Coverage cutover](evidence/2026-11-26/coverage-service-cutover.json)

### Green Jobs funding terms and service standards

The local FIN-12 collector reads the publicly published English and French Natural Resources departmental plan tables, Treasury Board supplementary estimates, ESDC horizontal terms, departmental service reports, and four registered Service Inventory CSVs. It retains the original publisher bytes and verifies the Green Jobs program and service identifiers against their bilingual names.

```sh
python3 -B scripts/transfer-payment-program-terms.py --output data/corpus/transfer-payment-program-terms/2026-11-29/latest.json
python3 -B scripts/transfer-payment-program-terms.py --verify-archive data/corpus/transfer-payment-program-terms/2026-11-29/latest.json
```

The November 29 independent restore checked all 13 originals. Both departmental reports cover 2016–17 through 2025–26, and the Service Inventory supplies five registration years and 13 bilingual standard records. Its 2022–23 edition specifies 37 business days for funding decisions. In 2025–26 the registry includes the payment record for 43 cases, and both departmental tables report zero proposal acknowledgements and funding decisions. The two corresponding registry rows remain absent. Replacing the French report with the English edition fails qualification and preserves the previous complete archive. [Replay and source checks](evidence/2026-11-29/transfer-payment-program-terms-replay.json)

The NRCan plan cites the 2024–25 terms. The separately published horizontal terms give a June 2026 effective month. Verify which edition governs each decision date and acquire the current central Treasury Board policy, directive and guideline before expanding this scope. Native cadence, broader program coverage and D-08 serving remain open.

### Institution coverage report

The private coverage Workflow pins the latest complete titles, Service Inventory and federal discovery receipts. It reads grouped consultation publishers from staging D1, which the combined daily Cloudflare refresh populates. The Linux container restores the input workspace from digest-verified R2 objects. It uses the hosted federal register for access-request and grant CSVs, the bibliography exports, and Treasury Board and IRCC index pages. The existing source operators acquire the remaining inputs from official publishers and the existing report script verifies and attributes them. Cloudflare operators retrieve the report through private R2 and inspect its run through Workflows. [Workflow configuration](../services/institution-coverage/wrangler.jsonc)

```sh
export CLOUDFLARE_ACCOUNT_ID=ad5ec479b9a421faa2ed06c3d1c2b23a
workflow=civicsignal-stage-institution-coverage
bucket=civicsignal-stage-weekly
cf workflows instances list --workflow-name "$workflow" --per-page 10
pointer=$(cf r2 objects get weekly/institution-coverage/latest-attempt.json --bucket-name "$bucket")
instance=$(printf '%s' "$pointer" | jq -er '.instanceId')
cf workflows instances get "$instance" --workflow-name "$workflow"
receipt_key=$(printf '%s' "$pointer" | jq -er '.receiptKey')
cf r2 objects get "$receipt_key" --bucket-name "$bucket" > coverage-receipt.json
jq '{status, inputFreshness, attempts: [.attempts[] | {source, ok, exitCodes, elapsedSeconds}]}' coverage-receipt.json
report_key=$(jq -er '.report.key' coverage-receipt.json)
cf r2 objects get "$report_key" --bucket-name "$bucket" > coverage.json
printf '%s  coverage.json\n' "$(jq -er '.report.sha256' coverage-receipt.json)" | shasum -a 256 -c -
```

Use `latest-complete.json` in the same prefix to select the last fully successful report. It first appears after a complete refresh. Each published refresh records the exit codes and duration for each source, identifies which upstream collections are current, and points to its report, consultation owner projection and workspace. A degraded refresh advances the attempt and workspace pointers and preserves the last complete report pointer. The complete pointer requires the current titles, Service Inventory and discovery occurrence, a same-day consultation publication, and successful source checks. A replay writes a dated receipt without advancing the fresh pointers. For an occurrence that stops before publication, read the error from its Workflow instance.

For the initial archive, `python3 -B scripts/bootstrap-institution-coverage.py` verifies and uploads a stable workspace to private R2 and writes the manifest reference to stdout. Only the initial occurrence needs the bootstrap reference at `weekly/institution-coverage/bootstrap.json`. Later runs use the workspace manifest from their predecessor. The pinned PDF extractor replays each policy PDF against its checked archive. Cloudflare's x86 extractor can wrap paragraphs differently, so the hosted replay verifies the exact words, order and citation on each page. On November 26 the Cloudflare replay matched the independent reference byte for byte across all 33 source groups. [Replay evidence](evidence/2026-11-26/institution-coverage-cloudflare.json)

The standing staging schedule is Saturday at 16:00 UTC, two hours after the federal register and 45 minutes after the combined daily refresh starts. The occurrence identity is the calendar minute: the scheduled handler floors Cloudflare's delivery timestamp, so the Workflow instance and its R2 receipt are `institution-coverage-<scheduledTime>` exactly as the pipeline-control registry renders them. The 2026-12-05 binding occurrence was delivered 38 seconds late as `institution-coverage-1796486438000` while the registry tracked `institution-coverage-1796486400000`; the floored handler is deployed and the next scheduled occurrence is December 12 at 16:00 UTC (`institution-coverage-1797091200000`). The 2026-12-05 native receipt is degraded overall, but the three registered proactive sources (travel, hospitality, contracts) each exited 0 and their reports match their pinned replays. The first regular run on November 28 completed with a `degraded` publication report. The register and consultation inputs were fresh, and nine of 16 source checks passed. A pinned Cloudflare replay restored the 159-chunk workspace, reproduced the report byte for byte and passed all three authenticated ECCC and GEDS checks. Independent R2 readback verified the replay and confirmed the attempt and state pointers still named the standing occurrence. The complete pointer is still absent. [Standing closeout](evidence/2026-11-28/standing-pipeline-closeout.json) · [Workspace replay](evidence/2026-11-28/pipeline-qualification-followup.json)

The CanadaBuys awards and contract history producer reads the public download index directly. The November 29 pinned staging replay verified 5,106 award notices and 2,905 contract history rows. Use `python3 -B scripts/federal-procurement.py verify --root <restored-procurement>` to verify a separate copy. The verifier resolves source files by digest within the copy. Check the December 5 full standing occurrence separately. [Official download index](https://canadabuys.canada.ca/en/procurement-and-contracting-data) · [Matched source hashes](evidence/2026-11-29/canadabuys-procurement-links-replay.json)

To compare current awards and contract history with the five fiscal tender exports and both current tender snapshots, run `python3 -B scripts/canadabuys-procurement-links.py --tender-since 2022-2023 --output <archive>/latest.json`. Independently replay a copied archive with `--verify-archive <restored-archive>/latest.json`. Match solicitation number and both issuer fields. Require the contract number for the award-to-history link. The manifest preserves placeholders, issuer conflicts, separate amendments and published version counts. The November 29 restore reproduced every source and preserved its verified head after an incomplete award export. Qualify D-08 and hosted retrieval separately. [Linked records and failure check](evidence/2026-11-29/canadabuys-procurement-links-replay.json)

Pass `--include-consolidated-history` to archive the separate June 2023 onward export with the same controls. The November 29 restore verified 24,632 rows. The source leaves solicitation and status blank for 1,761 rows. The comparison resolved 33 fiscal version count differences and found one more version for another group. Use the per-contract receipt to investigate the 88 groups that still differ. [Consolidated comparison](evidence/2026-11-29/canadabuys-procurement-links-replay.json)

To rerun the authenticated ECCC and GEDS checks inside Cloudflare, set `state` to the `.state` object from the dated refresh receipt you want to verify. The Workflow restores that exact archive and saves the check counts in `servingReplay` on its dated receipt.

```sh
state=$(jq -ce '.state' coverage-receipt.json)
scheduled_time=$(node -p 'Date.now()')
instance="institution-coverage-$scheduled_time"
body=$(jq -cn --arg id "$instance" --argjson time "$scheduled_time" --argjson state "$state" \
  '{instance_id:$id, params:{scheduledTime:$time, mode:"replay", state:$state, checkServing:true}}')
cf workflows instances create "$workflow" --body "$body"
cf workflows instances get "$instance" --workflow-name "$workflow"
```

Use `retrySource: "federal-regulatory-plans"` to reacquire regulatory plans from the archived issuer pages or `retrySource: "federal-procurement"` to verify the direct CanadaBuys downloads with the same pinned replay request. Use `retrySource: "departmental-report-editions"` for issuer landing pages. The dated replay receipt records the single producer attempt and its separate workspace and report. The scheduled attempt and workspace pointers stay on their existing occurrence.

The November 29 departmental issuer check applied the same bounded Canada.ca transport to the pinned directory inventory. An independent local replay verified 396 of 435 issuer rows and 3,202 year-labelled report links. The 176 recovered timeouts include 35 rows in each departmental family and language and 18 regulatory rows per language. Thirty-eight rows failed and one was skipped. The private start failure `institution-coverage-1795935422755` occurred before acquisition. The retry `institution-coverage-1795935835924` reached the reducer, which rejected a report assembled from different issuer and HTML inventory generations. Issuer-only retries now store their candidate under `departmental-report-editions/scoped-replays/<instanceId>` and bind its generation hash into the private report. The combined reducer uses the original matched issuer and HTML inputs. Scoped replay `institution-coverage-1795936643545` wrote its candidate under `scopedIssuerReplay`. The independent 159-chunk restore and offline replay in the deployed Linux image verified 396 issuer rows and 3,250 citations. Local Mac Python reported one French parsing difference. The built-in replay command skipped its step because the scoped root flag followed the receipt argument. The deployed runner correction keeps the receipt argument last. The full standing head stays on the degraded November 28 occurrence. The dated evidence includes four local bilingual court results originals and the recovered 2004–05 CRA plan PDF. [Issuer and document recovery](evidence/2026-11-29/departmental-issuer-transport-recovery.json)

```sh
python3 -B scripts/departmental-report-editions.py replay 2f63b5b5fb2bc49cfe113ff8f81ab912 \
  --root data/corpus/departmental-report-transport/2026-11-29/issuer-editions
```

The 2026–27 Publications Canada plan check verified three English and three French current originals for the Canadian Transportation Agency, CRTC and National Research Council. The checked TSB and Natural Resources Canada series lack links matching the current PDF edition. The alternate catalogue evidence covers those exact plans and leaves the issuer directories and results inventory open. [Publications Canada plan replay](evidence/2026-11-29/departmental-catalogue-2026-27-plan-replay.json)

The new issuer extractor accepts an exact family title or an issuer-prefixed family title under an exact consecutive fiscal-year heading. The document collector verifies the title, language, issuer and fiscal year against the archived original. The independent local replay added 48 verified editions and brought the issuer inventory to 3,250 report links. Older generations retain their original extraction rules. Verify the two HTML generations in the dated receipt. [Fiscal-heading replay](evidence/2026-11-29/departmental-fiscal-heading-replay.json)

```sh
python3 -B scripts/departmental-report-editions.py replay d2bc30aa42597c7cca0b1786b78d6660 \
  --root data/corpus/departmental-report-transport/2026-11-29/final-fiscal-editions
python3 -B scripts/departmental-report-documents.py html-replay 2cff430ddbeda4a79591f8a1e710680c \
  --root data/corpus/departmental-report-transport/2026-11-29/final-fiscal-documents
python3 -B scripts/departmental-report-documents.py html-replay 16b05470d80ab0e10a92bfcdc404aeb0 \
  --root data/corpus/departmental-report-transport/2026-11-29/final-fiscal-documents
```


The November 29 targeted regulatory-plan replays pinned the same November 28 standing workspace. The second run `institution-coverage-1795917955017` used the bounded curl fallback for read timeouts. It archived 37 of 70 plans and recorded 27 HTTP/2 stream errors and six timeouts on the same 33 outstanding URLs. The 159-chunk independent restore reproduced the 37 originals and 79 initiatives. Acquisition exited 2 and archive replay exited 0. The November 26 producer receipt remains the last fully acquired plan archive. The standing attempt still names the November 28 degraded report and the complete pointer is absent. [Transport and restore receipt](evidence/2026-11-29/regulatory-plans-hosted-timeout-replay.json)

```sh
python3 -B scripts/federal-regulatory-plans.py replay 20261129T020724482305Z-1255d0802d15 --root <restored-root>/data/corpus/federal-regulatory-plans
```


The November 29 guidance archive replay verified all 5,972 editions in the IRCC inventory. The collector uses Government of Canada Web Archive copies for two April 11, 2025 updates whose exact live URLs returned 404. The targeted retry recovered the 1,491 French editions that hit storage errors and reused 4,481 verified outcomes. Use `refresh --retry-failed --guidance <pinned-guidance>` to repeat failed editions in the same inventory. Use `replay --guidance <restored-guidance>` to verify a copied workspace against its pinned inventory and originals. Exact title lookup cites the official archival URL. [Guidance and policy recovery](evidence/2026-11-29/gov10-guidance-and-policy-recovery.json)

```sh
python3 -B scripts/ircc-guidance-documents.py \
  --root data/corpus/gov10-recovery/2026-11-29/ircc-reconciled \
  replay --report 28d00de8d1bb1e35b981789f4212323b0f1cebafc21778f4590331bca72853d7
python3 -B scripts/federal-policy-editions.py \
  --root data/corpus/gov10-recovery/2026-11-29/policy-final \
  replay --portable-layout --report 4148b9a0aed760709843f44f9f49ab95a16572661a4099d6d00c771aac37b775
```

The November 29 policy replay verified 537 dated targets. Fresh acquisition succeeded for 536 and the French copy of `BT22-148-2009-fra.pdf` reuses its verified retained PDF. The former French training directive title is a distinct, verified original supported by the catalogue's title note. Private staging has the verified archive and policy collection code. Verify the next native institution coverage occurrence on December 5 at 16:00 UTC. [Guidance and policy recovery](evidence/2026-11-29/gov10-guidance-and-policy-recovery.json)


The later November 29 repair used curl's default client identifier on `www.canada.ca`. The public fetch applies the HTTPS publisher allowlist, response size and timeout limits. Both local acquisition and the targeted staging replay verified all 70 linked plans (36 English and 34 French) and 95 named initiatives (45 English and 50 French), including all 33 previous failures. The staging producer exited 0 for acquisition and 0 for replay. Its independent restore verified all 159 R2 chunks. Unchanged local inputs preserved edition version counts. Two partial local attempts retained the last complete publication and all five prior versions of the affected edition. The API-triggered replay `institution-coverage-1795934230300` left the standing pointers on the degraded November 28 run. Check the native Workflow `institution-coverage-1796486400000` after December 5 at 16:00 UTC. [Forward-plan recovery and restore](evidence/2026-11-29/regulatory-plans-transport-recovery.json)

```sh
python3 -B scripts/federal-regulatory-plans.py replay 20261129T062802387613Z-36f4cfefc4da --root data/corpus/federal-regulatory-plans-transport/2026-11-29
```

For the private staging restore, read the dated `weekly/institution-coverage/runs/institution-coverage-1795934230300.json` receipt in `civicsignal-stage-weekly`. Verify its report and state references, each R2 chunk and the aggregate workspace hash. Independently restore the regulatory-plan subtree, then verify the producer generation from the restored receipt.

```sh
python3 -B scripts/federal-regulatory-plans.py replay 20261129T063830274351Z-e61de7a42777 \
  --root <restored-root>/data/corpus/federal-regulatory-plans
```

The separate stock-review check followed exact links from issuer landings, verified plan originals and one publisher language switch. It independently restored all 64 archived responses. After deduplicating equal bodies, the archive contains 32 English and 26 French stock-review page bodies, including earlier Treasury Board editions. The dated URL ledger and archive hashes support further issuer, edition and language reconciliation. Qualify the typed review schedules and source-use disposition before serving them. [Stock-review replay](evidence/2026-11-29/regulatory-stock-review-source-replay.json)

Departmental PDF attribution records the current acquisition status. For a current citation with a temporary fetch failure, the report can retain a previously verified edition after checking its archived PDF and extracted text against their recorded hashes. The report identifies the retained generations in `retainedEvidence`. A current removal, a changed citation or a newer unverified assessment closes that historical match. A replay of the second staging workspace recovered all 51 editions affected by the fetch timeouts. [Replay evidence](evidence/2026-11-26/institution-coverage-cloudflare.json)

The Mac weekly runner no longer schedules the coverage report. For a manual diagnostic from an acquired local workspace, run `python3 -B scripts/federal-institution-coverage.py --include-acquisitions --output dist/refresh-weekly/federal-institutions.json` from the repository root.

## Cloudflare Hansard refresh

The private Hansard Worker starts one Workflow instance per chamber from its Monday 14:00 UTC trigger. The instance ID uses the chamber and the scheduled UTC minute in Unix milliseconds. Both instances derive the last completed Toronto week from that minute. The session is pinned to 45-1. [Worker configuration](../services/hansard/wrangler.jsonc)

Each instance restores its own checksum-verified SQLite store and source archive from R2. It fetches the completed week from the official House XML or Senate HTML source, replays both editions, and reconciles the full session against the publisher calendar. The container verifies archived citations through the authenticated Worker routes against the restored SQLite store. It also checks bilingual search, exact lookup, and change-feed pagination. Each chamber keeps its own last complete publication when a run degrades.

The archive is private staging. The customer API configuration and corpus source-use decisions are tracked in [D-08](PLAN.md#decisions-still-required).

The November 26 native qualification started both workflows at 19:04 Toronto time. It fetched 10 House and six Senate editions for November 16–22, reconciled all 546 registered language editions through the cutoff, and preserved both change feeds. An independent restore checked each published R2 chunk, both SQLite databases and both receipt heads. The Mac weekly agent stayed idle during the native run. Its two Hansard steps were then retired. Local acquisition and replay commands remain available for diagnostics. [Qualification evidence](evidence/2026-11-26/hansard-cloudflare.json)

```sh
export CLOUDFLARE_ACCOUNT_ID=ad5ec479b9a421faa2ed06c3d1c2b23a
workflow=civicsignal-stage-hansard
bucket=civicsignal-stage-weekly
cf workflows instances list --workflow-name "$workflow" --per-page 10
chamber=house  # or senate
prefix=weekly/hansard/$chamber
pointer=$(cf r2 objects get "$prefix/latest-attempt.json" --bucket-name "$bucket")
jq '{status, instanceId, scheduledTime}' <<< "$pointer"
cf workflows instances get "$(jq -er '.instanceId' <<< "$pointer")" --workflow-name "$workflow"
cf r2 objects get "$(jq -er '.receiptKey' <<< "$pointer")" --bucket-name "$bucket" > hansard-receipt.json
jq '{status, reason, report, state}' hansard-receipt.json
```

Read `latest-complete.json` for the last verified chamber snapshot. A degraded receipt gives the failure and pinned prior state. A complete receipt points to the new workspace manifest and verification report by SHA-256. For a suspected publisher refusal, inspect the dated receipt before retrying. For initial seeding, `python3 -B scripts/bootstrap-hansard.py house` and its Senate equivalent upload immutable archive objects and return the manifest references. The first run reads those references from the chamber's `bootstrap.json`. Routine runs restore their predecessor's workspace.

## Cloudflare Canada Gazette refresh

The private staging Worker runs every Saturday at 15:00 UTC. It derives the Toronto cutoff from the scheduled event and restores the last verified SQLite store and publisher archive from R2. The Workflow runs the current issue refresh and annual reconciliation serially against the same store. [Worker configuration](../services/gazette/wrangler.jsonc)

The current refresh verifies the four latest regular Part I and II language editions. The annual phase reads the four publisher listings, replays archived editions against the store, and captures missing regular issues and separately numbered extras. The authenticated checks verify current searches and citations, annual regular edition lookups, and extra edition search and lookup. A failed phase records its result in the dated report and preserves the last complete publication. The archive and verification are private staging, with customer API publication tracked under [D-08](PLAN.md#decisions-still-required).

The November 26 native qualification verified all four current editions, all 70 regular issues and all nine separately numbered extras. The independent R2 restore verified the publisher objects, SQLite integrity and unchanged change-feed positions. Both Mac Gazette steps were retired afterward. The first standing Saturday occurrence is November 28. [Qualification evidence](evidence/2026-11-26/gazette-cloudflare.json)

The November 27 staging update adds a `partThree` phase to the same weekly report. It verifies the bilingual volume indexes, chapter citations and shared PDF before advancing `archive/part-three/latest.json`. A degraded Part III attempt records the reason and the last verified issue while successful Parts I and II can publish. The corrected staging run verified Volume 48, number 1 and six bilingual chapter citations. The second hosted run and the standing November 28 occurrence reported `unchanged`. Both independent restores matched the Part III manifest byte for byte and verified all five originals. Use `python3 -B scripts/gazette-part-three.py --verify-archive <restored-root>/archive/part-three/latest.json` for the restore check. [Part III hosted evidence](evidence/2026-11-27/gazette-part-three-cloudflare.json)

The private staging service binding reads the content-addressed report pinned by the latest complete Gazette occurrence. A subsequent November 28 run published the bilingual citation metadata and independent restore matched every record. The Workerd preview tests cover workspace authentication and usage for successful lookup. [Part III citation preview](GAZETTE-API.md#part-iii-citation-preview)

The `commencementReferences` phase writes a separate verified checkpoint under `archive/part-three/`. It reports the source manifest, number of distinct Part II instruments and reference counts. An unsupported layout or bilingual discrepancy preserves the previous reference checkpoint. Reproduce a reference check with `--commencement-references` on the Part III restore command. [Hosted reference evidence](evidence/2026-11-27/gazette-part-three-cloudflare.json)

```sh
export CLOUDFLARE_ACCOUNT_ID=ad5ec479b9a421faa2ed06c3d1c2b23a
bucket=civicsignal-stage-weekly
cf workflows instances list --workflow-name civicsignal-stage-gazette --per-page 10
pointer=$(cf r2 objects get weekly/gazette/latest-attempt.json --bucket-name "$bucket")
cf r2 objects get "$(jq -er '.receiptKey' <<< "$pointer")" --bucket-name "$bucket" > gazette-receipt.json
cf r2 objects get "$(jq -er '.report.key' gazette-receipt.json)" --bucket-name "$bucket" > gazette-report.json
printf '%s  gazette-report.json\n' "$(jq -er '.report.sha256' gazette-receipt.json)" | shasum -a 256 -c -
jq '{cutoff, current, annual}' gazette-report.json
```

Use `weekly/gazette/latest-complete.json` to select the last verified publication. For initial seeding, `python3 -B scripts/bootstrap-gazette.py` uploads the checked SQLite archive and returns the manifest reference for `weekly/gazette/bootstrap.json`. Later occurrences restore the last complete snapshot.

### STOP/GO preflight: Part II regular issues (English)

**Hosted: STOP.** This preflight covers only `gazette-part-ii × gazette.refresh × regular × en`, one issue and its publication day per packet. The [November combined qualification](evidence/2026-11-26/gazette-cloudflare.json) does not bind an exact lane packet, and the [compact April sample](../test/fixtures/gazette/qualification-part-ii-en.json) is synthetic and incomplete. Neither qualifies as exact hosted evidence.

For a future authorized review, require all three for each cycle:

1. **Independent official denominator.** Build the manifest separately from intake, using the publisher’s original English regular-issue table of contents and independently reconciling its volume, issue number and publication day against the official issue masthead and annual listing (use the official issue PDF where needed). Retain the witness URLs, retrieval provenance, original hashes and each ID’s printed identifier or official citation. Enumerate the full issue’s in-scope instruments, including SI as well as SOR where published; record corrections and explicit exclusions. The selected SOR-only lifecycle artifact, observed IDs and compacted parser HTML cannot establish the denominator.
2. **Exact retained observations.** From the occurrence’s retained SQLite snapshot, export read-only the exact `gazette_editions` row and all corresponding `gazette_instruments.id` values using Part II, English, volume, issue number and publication day. Confirm the edition’s stored count and reconcile both ID sets with no missing or unexpected records. Pin the export to the occurrence’s report, store snapshot and archive manifest, and verify the original object keys, SHA-256 digests and byte sizes. A latest pointer, aggregate count or live search result does not identify the retained issue.
3. **Native occurrence and exact binding.** Match the [owning Gazette cron/Workflow](../services/pipeline-control/jobs/gazette.refresh.json) and its expected time, native trigger, instance ID and actual completion time to the [completion ledger](#show-expected-versus-actual-runs) and immutable dated receipt. The [existing receipt envelope](../services/weekly-archive/refresh.ts) can pin the combined report/state without the exact lane binding. Preserve the recorded `inputState`, `state` and `report` references where present. Require an authoritative mapping from that occurrence to the exact language, partition and issue window, with immutable references (key, SHA-256 and bytes) for the independent manifest and observed export. If independent reconciliation finishes later, retain a separately dated, immutable attestation that pins the native receipt, independent official witness and manifest, and observed export. Never mutate or backdate the native receipt or invent timestamps, receipts or joins. A ledger recording time is not a native completion time.

The native producer seam is now present locally without starting a hosted run. [The Gazette container](../services/gazette/run.py) reads its retained SQLite snapshot read-only and pins one `native-issue-observation` for the current English Part II regular issue: the exact `gazette_editions` row, ordered `gazette_instruments.id` values reconciled to the stored and receipt counts, and a content-addressed observed-ID export in `weekly/gazette/reports/`. A missing or inconsistent issue records a degraded observation without changing the existing publication phases or advancing a pointer. The independent publisher manifest is still a separate input; a later binding artifact of kind `native-occurrence-binding` (built by [`buildGazetteNativeOccurrenceBinding`](../services/gazette/qualification.ts)) pins the existing weekly receipt envelope (`inputState`, `state`, `report`), exact scope and issue window, observed export, and independent manifest references. This local seam does not observe a hosted occurrence, author a scheduled receipt or qualify the lane.

**GO — detached local check only.** From the repository root, use `bun --no-env-file scripts/gazette-qualification-preflight.ts --manifest <file> --observed <file> --receipt <file>`. Supply already-retained regular JSON files inside this checkout, with no symlinks or external paths. The `--receipt` file may be the existing local replay receipt or a `native-occurrence-binding` artifact; the [local verifier](../src/admin/gazette-qualification-evidence.ts) and [binding projection](../services/gazette/qualification-binding.ts) check scope, window, digest references, edition counts, observed IDs and aliasing. Neither authenticates the publisher or a native run. Exit `0` means local reconciliation passed, `1` means evidence STOP, and `2` means a usage or input error. If no new issue was published, retain separate official evidence for the interval; if an issue was published with zero in-scope records, retain separate official evidence of that issue and its empty contents. The verifiers require at least one manifest event, so neither case gets local GO. The bound fixture at [`qualification-part-ii-en-bound.json`](../test/fixtures/gazette/qualification-part-ii-en-bound.json) is synthetic test data only, not a hosted receipt. Detached replay, synthetic fixtures and manual/API runs count as zero scheduled cycles. Every CLI evidence result reports hosted STOP.

**Future shadow decision.** Require two genuine future standing cycles as cadence evidence. Separately, apply the [source-lane audit criteria](product/monitoring/SOURCE-LANES.md#qualification-vocabulary), including at least 30 relevant audited events where volume permits; two cycles alone do not qualify the lane for promotion. STOP for missing signed approval, unresolved [D-08 rights](LICENCE-REGISTER.md#the-gazette), gaps, unavailable evidence, a degraded or partial result, or any receipt, digest, ID, issue window, language or partition mismatch. Preserve the last verified state.

**Separate authorization required.** A future Chief of Staff or user request would authorize enabling or observing only this exact qualification lane on the existing `civicsignal-stage-gazette` Saturday 15:00 UTC Workflow, for two real future cycles. It would cover retaining the exact-lane evidence sidecar in the private immutable weekly archive and any necessary native exact-lane producer or readback work or artifact access, within an approved scope and budget. This preflight grants no hosted permission, schedule mutation or broader coverage. Promotion and delivery require separate approval.

## Additional private weekly Cloudflare refreshes

These Workflows use the private `civicsignal-stage-weekly` bucket. Each occurrence pins its input workspace, verifies the acquired publication, and records an immutable receipt. Future runs restore the last complete verified state. A degraded attempt records the failure or publisher gaps and keeps the prior publication available.

| Job | Saturday UTC | Publication verification |
| --- | --- | --- |
| `statutes-export` | 12:00 | Clones the official Justice Canada laws repository into the Container and verifies the bilingual SQL, JSONL and title exports, revision and file hashes. This replaces the local export contract independently of the reviewed MP-02 snapshot promotion. |
| `parliament` | 13:00 | Refreshes 45-1 bills, recorded votes, Journals and roll calls. Verifies seven bilingual SQLite inventories and two authenticated Worker cases. It also advances an independently checkpointed bill-details queue, derives verified sessional-paper metadata and Senate response tablings, retains the fixed Library IRCC originals, and replays the House Speaker catalogue against retained citation originals. |
| `consultation-notices` | 17:00 | Pins the hosted consultations D1 revision and immutable R2 receipt. Verifies the published CSV, dictionary, notices and bilingual citations. It publishes only when no previously verified open edition loses coverage and every publisher failure matches the prior verified archive. The report retains those gaps and marks publisher coverage degraded. A new failure or exhausted archive budget preserves the previous verified publication and retains the candidate in the dated report. |
| `written-questions` | 17:00 | Checks both official 45-1 question listings and answer objects, materializes the isolated SQLite publication, and verifies authenticated lookup against the acquired observation. |

**Parliament starts are control-plane owned.** Since 2026-12-09 pipeline-control owns the weekly `parliament.refresh` start (canary 3); `services/parliament/wrangler.jsonc` no longer declares a cron trigger. The registry start stays Saturday 13:00 UTC. Read the control-plane ledger for the start row and `weekly/parliament/runs/<instance>.json` for the owner run. The cutover occurrence `parliament-1796785200000` (an operator verification at a minute-aligned time on 2026-12-09) completed: seven collections verified, 1,193 source objects and two serving tests. Its `houseSpeakerRulings` sub-collection is degraded with `verify: Some House ruling citations lack a publisher original` (62 cited editions, 54 originals verified, 31 rulings per language, 27 sittings). No cron-triggered control-plane start has a native receipt yet; the first real Saturday occurrence is the next proof. [Parliament cutover](evidence/2026-12-09/parliament-cutover.json)

For first installation, run `python3 -B scripts/bootstrap-<job>.py` to upload the verified baseline and retain the returned manifest reference. Set that reference as `weekly/<job>/bootstrap.json` in the staging bucket and read it back before the first occurrence. Each worker has its own `services/<job>/wrangler.jsonc` with a private deployment; parliament's standing start moved to pipeline-control, the other jobs keep their standing cron.

Check the Workflow status and read the dated `weekly/<job>/runs/<instance>.json` receipt from R2. Its report and manifest references give the exact size and SHA-256 for independent readback. Use `weekly/<job>/latest-complete.json` for the most recent verified publication and `weekly/<job>/latest-attempt.json` for the latest retained attempt.

The November 26 Parliament qualification completed in 4 minutes 27 seconds. Independent readback verified 13 R2 chunks, all 1,081 cited originals, and the seven bilingual SQLite inventories. Both authenticated Worker cases passed. The standing Cloudflare Saturday schedule now owns Parliament and the Mac weekly step has retired. [Qualification evidence](evidence/2026-11-26/parliament-cloudflare.json)

On November 28, two hosted Parliament occurrences verified disjoint bill-detail batches and the second published sessional-paper metadata. The `billDetails` report provides discovered, verified, pending, failed and retained counts. The `sessionalPapers` report records both verified Journal inputs, metadata totals and language gaps. Each phase retains its own last verified archive when a later acquisition or derivation fails. [Hosted publication-type evidence](evidence/2026-11-28/parliament-publications-cloudflare.json)

On December 2, PAR-10 added the fixed Library of Parliament IRCC series `8560-451-1411-01..04` to the same occurrence. The hosted preflight and independent readback verified 28 source receipts and 24 unique objects, including four bilingual PDFs, four House tablings and four related Senate citations. PAR-18 then added the bilingual House Speaker catalogue and its retained citation originals. The preflight verified 31 rulings per language and all 62 cited editions against 54 originals from 27 sittings. The controls-only seed restores just `archive/house-speaker-rulings/citation-controls`; a new citation without a retained original degrades only that phase. [PAR-10 evidence](evidence/2026-12-02/local-hosting-par-10.json) · [PAR-18 evidence](evidence/2026-12-02/local-hosting-par-18.json)

The November 26 statutes export qualification checked the current Justice Canada head, cloned it, and rebuilt all six files in 2 minutes 48 seconds. The file hashes matched the verified prior generation. Independent readback checked all 10 R2 chunks and all six file hashes. The Mac's `statutes-local` step has retired. [Qualification evidence](evidence/2026-11-26/statutes-export-cloudflare.json)

#### Advance the statutes serving pin

The served revision is `855cdfc6` (2026-11-16): 277,666 rows, parser `statutes-v2`, publication guard cleared. [Serving plane audit](evidence/2026-11-30/serving-plane-audit.json)

**What it took.** Four defects sat between the export and the corpus. The deployed pipeline was five weeks older than the source and read a manifest key that no longer exists. The GitHub credential returned 401. The fingerprint read paged with `OFFSET`, so a quarter-million-row corpus cost about 38 million row reads and D1 refused the cycle. And the head was re-read at every encoder boundary, which exhausts GitHub's allowance on its own. All four are fixed and deployed.

**Size the cap from the indexes, never from another environment.** The change set is the ids only in the new index, plus the ids whose fingerprint differs, minus the ids only in the old one. For `855cdfc6` that was 1,027 added, 1,583 changed and 1,218 removed: 2,610 documents. The staging figure of 1,450 was too small because the staging store already used `statutes-v2`; 1,112 of the changed rows moved only because the parser did.

The routine:

1. Read the head from the export receipt and record the revision and date.
2. Publish the snapshot if the bucket lacks it, then require the manifest hash. For `855cdfc6` it is `43fdb9961b0980769552df1993e106beba8f3a354ecf9bd3fbd11091ea25ba34`: 238 objects, 389,760,843 bytes. `bun scripts/validate-snapshot-workflow.ts --corpus <clean clone> --out <dir> --expect <hash>` reproduces it locally.
3. Compute the change set from the two indexes and set `PIPELINE_EMBEDDING_ATTEMPT_CAP` to that count with the pin.
4. Run one cycle. Repeat while it reports `remaining`; the budget and the guard both survive between runs.
5. Require `corpus_state` to read the new revision with 277,666 rows, and the guard to hold no target.
6. Read `asOf`, `revision` and `rowCount` from `/api/statutes`, and compare one known provision in both languages.

Rollback: set the pin back to the prior revision and run a cycle. The prior snapshot stays in the bucket, so the store can return to it. A spent budget rises only when a deployment approves a higher cap, and only once it is fully spent.

`bun scripts/build-snapshot.ts` is a local build, not the publication artifact. It writes 64 MB parts, so its manifest and part hashes differ from the published 2 MB layout. Use it to compare rows and offsets only.

The November 26 consultation notices qualification published 144 current language editions, including 98 with verified original notices. All nine acquisition failures matched known publisher gaps and the prior verified open editions remained available. The authenticated Worker check and independent R2 restore passed. The Mac's daily consultations and weekly notices steps have retired. [Qualification evidence](evidence/2026-11-26/consultation-notices-cloudflare.json)

The November 26 written-questions qualification completed in 24 minutes 37 seconds. Cloudflare rechecked all 3,476 listed editions and verified 16,109 referenced originals. The four existing coverage gaps remained visible. The authenticated Worker case passed. An independent R2 restore verified the serving database, migrations and matching source digest before the Mac weekly step retired. [Qualification evidence](evidence/2026-11-26/written-questions-cloudflare.json)

The November 28 standing notices and written-questions runs both published degraded receipts and preserved their previous verified complete pointers. The consultation notices candidate showed 62 new fetch failures and 58 regressed editions. Written questions reported six new language-edition gaps after three attachment pairs timed out. [Standing closeout](evidence/2026-11-28/standing-pipeline-closeout.json)

On November 29 UTC the retained complete pointers still matched those reports. Local checks with the shared CivicSignal crawler identifier recovered all 31 consultation references and three written-question attachments per language. [Local recovery evidence](evidence/2026-11-29/pipeline-first-pass-opening.json)

The shared identifier and one same-request retry for connection resets qualified staging publication `consultation-notices-1795914249896`. The November 28 catalogue published with zero novel failures and zero lost editions. The authenticated check passed. An independent two-chunk restore verified 49 of 72 editions per language. A concurrent successful acquisition left the complete pointer on the verified winner. For manual Workflow starts, use `--body` with an object in `params`. An encoded string fails schema validation before acquisition. [Corrected run and restore](evidence/2026-11-29/consultation-notices-corrected-retry.json) · [Recovery and concurrency evidence](evidence/2026-11-29/publication-first-pass.json)

To reproduce the 46 gaps at the private staging cutoff, restore the pinned archive and query `archive/data/corpus/consultations/notice-index.sqlite` for the recorded revision and exact consultation ID and language. The direct retry reproduced publisher HTTP 403, incomplete HTTP 202 and the CTA certificate verification failure. The gap receipt includes the dated checks for the canonical CTA and linked CRTC notice routes. [Exact gap ledger](evidence/2026-11-29/consultation-notices-slot-gaps.json)

The CFIA repair resolves two of those staging gaps in the local preview. It requires the exact ID, raw profile value and consultation dates. Both HTTPS originals confirm the expected heading and translation link. Use `refresh --only-id cfia-acia_C-000249` with the pinned catalogue and a detached notice index. Set `CIVICSIGNAL_CONSULTATION_NOTICE_ARCHIVE_ROOT` to the restored root for the authenticated test. The local archive passes at 50 of 72 originals per language. The native December 5 check remains due. [CFIA profile repair](evidence/2026-11-29/consultation-notices-cfia-profile-repair.json)

The split publisher transports resolved 194 Library sessional-paper refusals per language. Sharing the French sitting body recovered all 16 remaining reply timeouts. The November 29 manual recovery `written-questions-1795915953713` advanced private staging. Its 142-chunk restore verified 16,109 source objects and passed the authenticated serving check. Each language has 1,750 questions and searchable replies for 1,541 of 1,542 answered questions. Q-105 and Q-338 retain their known publisher gaps. The next native run is December 5 at 17:00 UTC. [Staging recovery and restore](evidence/2026-11-29/written-questions-shared-sitting-restore.json)

After restoring a complete written-questions workspace into an isolated directory, run `python3 -B services/written-questions/run.py --verify-archive <restored-root>/archive`. This rechecks source hashes, the recorded acquisition inventory, both SQLite stores, the serving database's source digest and the authenticated lookup against the restored publication.

## Cloudflare public publication archives

`civicsignal-stage-publications` owns the Sunday 17:00 UTC staging refresh and the weekday 17:45 UTC refresh for Statistics Canada's The Daily. CanadaBuys tenders, the CRTC feeds, federal announcements and CIHR run daily at 14:30 UTC. Additional publications run Sundays at 18:00 and 19:00 UTC as listed below. Its private Containers discover editions through official sources and fetch them without publisher accounts or keys. Each collection has its own Workflow instance and archive prefix in `civicsignal-stage-weekly`.

| Collection | Recurring acquisition and verification |
| --- | --- |
| `justice-annual-statutes` | Reconcile the latest year on both Justice Laws indexes. Archive the contents and full-text HTML of up to 48 chapters in each language. Check the chapter, available bill and assent facts, and exact-byte replay. |
| `charter-statements` | Reconcile the two Justice Canada catalogues for 45-1. Verify bill and edition identity for every linked English and French statement. Retain the publisher's potential-effects flags and visible tabling evidence. |
| `pbo-publications` | Read all pages of the current fiscal-year catalogue from the public endpoint used on the official PBO publications page. Archive the catalogue and bounded main PDFs, with explicit document gaps. |
| `oag-reports` | Read both current Auditor General catalogues and archive up to 40 latest-year report pages per language. Earlier report entries retain catalogue metadata. Linked component pages and PDFs are separate coverage. |
| `finance-fiscal-releases` | Reconcile the budget and fiscal-update catalogues. Verify the latest bilingual releases' linked landing and contents HTML and all declared current PDFs. Earlier releases retain catalogue metadata and official links. |
| `library-hillnotes` | Reconcile both RSS feeds with the complete bilingual publisher catalogues. Archive current feed article HTML and verify explicit reciprocal translation links. Earlier articles retain publisher metadata. |
| `orders-in-council` | Search the official bilingual date-made register through its anonymous public form. Reconcile all result pages and archive their bounded public attachments. An explicitly empty bilingual search is a valid outcome. |
| `treasury-estimates` | Reconcile the latest fiscal year listed on both Main Estimates indexes and its published Supplementary editions. Archive the official bilingual HTML and edition-linked organization summary CSVs. Spring overlap with the ending year's Supplementary editions is separate coverage. |
| `public-accounts` | Discover the latest bilingual Receiver General release. Archive the three volume indexes, available primary PDFs and Volume III supplementary indexes. Retain publisher-listed historical years as metadata. |
| `statcan-daily` | Reconcile the publisher's bilingual Atom feeds. Retain metadata for their rolling 100 days and archive up to 12 paired articles from the latest seven-day window on each occurrence. |
| `justice-public-statutes-table` | Verify the two Justice Laws indexes, complete HTML tables and official PDFs against the same statutory and Gazette revision. Preserve responsible-minister text and separate language inventories. |
| `canadabuys-tender-notices` | Verify the official CKAN package and both current new and open tender CSVs. Preserve solicitation, amendment, issuer, status and published closing fields. |
| `crtc-proceedings` | Verify both official daily Atom feeds and pair editions by publication number. Archive linked originals when available. The receipt distinguishes verified feed coverage from gaps in linked originals. |
| `gazette-consultation-comments` | Verify the closeout index and the public reader's manifest and paginated comments for up to six proposals per language. Deduplicate comments served by a shared bilingual endpoint and record attachment availability as unknown. |
| `finance-draft-legislation` | Verify both catalogues and archive the twelve most recent listed originals per language and their supported linked documents. Retain earlier links as publisher metadata. |
| `iaac-assessment-registry` | Verify the first 50 search results in each language and eight recent projects with paired detail pages. Retain published decision and participation references and explicit language and document gaps. |
| `federal-announcements` | Verify the English and French Canada.ca feeds for Finance Canada, ISED and Health Canada. Preserve up to 50 publisher entries per feed with their article types and try the newest linked original for each feed. |
| `consultation-submissions` | Verify the configured Treasury Board CKAN package and reacquire each declared public PDF and RTF by resource ID. Retain the outcome report's submission count separately. The complete pointer advances after all declared files pass format and archive checks. |
| `cihr-funding-opportunities` | Daily 14:30 UTC. Reconcile the bilingual advance notices and ResearchNet indexes. Link opportunities by the explicit publisher program ID and preserve preview estimates and live deadlines separately. |
| `cer-project-dockets` | Sunday 18:00 UTC. Archive both public project and participant funding indexes, both editions of the selected project and the REGDOCS recent decisions index when it is available. |
| `cra-tax-technical-publications` | Sunday 18:00 UTC. Archive both published folio, memoranda and technical information bulletin indexes. Verify selected linked originals and preserve explicit Justice Laws references. |
| `cnsc-commission-proceedings` | Sunday 18:00 UTC. Verify the current bilingual Commission document windows and sampled participant-funding notice and decision PDFs. Preserve the separate deadline and history gaps. |
| `competition-bureau-proceedings` | Sunday 18:00 UTC. Verify both closed consultation indexes and the weekly commenced and concluded merger review tables. Retain direct draft, outcome and participation references. |
| `transport-trade-proceedings` | Sunday 18:00 UTC. Verify CITT active trade-remedy and issued-decision indexes and sampled findings pages. Verify CTA's ongoing adjudication API when available. A refresh that loses previously verified CTA acquisition keeps the last full archive. |
| `first-ministers-publications` | Sunday 18:00 UTC. Verify the Prime Minister’s Office bilingual readout, statement and release listings. Archive linked First Ministers originals in the first six pages per language and type. Verify a window with no matching titles through the publisher’s listing pages. |
| `copyright-board-cases` | Sunday 19:00 UTC. Reconcile both official active-case indexes by case ID and archive linked case detail editions. Retain each page's publisher-stated titles and periods. |
| `gc-infobase-spending` | Sunday 19:00 UTC. Verify seven registered Treasury Board fiscal CSVs and replay each table's fiscal-year inventory. Keep authorities, expenditures, forecasts, lapses and transfers separate. |
| `federal-cabinet` | Sunday 19:00 UTC. Verify the Prime Minister's bilingual Cabinet rosters and committee mandates and membership. |
| `accessibility-standards-reviews` | Sunday 19:00 UTC. Archive the work program and both public-review indexes. An empty review window requires an explicit publisher statement. |
| `parliamentarian-directories` | Sunday 19:00 UTC. Verify the two House and two Senate current rosters. Preserve published identifiers and language-specific Senate slugs. |
| `sshrc-funding-opportunities` | Sunday 19:00 UTC. Verify both SSHRC opportunity indexes, official data module and bilingual Connection Grants originals. Replay the published competition deadlines. |
| `public-ethics-declarations` | Sunday 19:00 UTC. Archive the bilingual registry first pages and first English investigation-report page. Replay bounded office and report metadata without fetching individual declaration profiles. |
| `justice-point-in-time` | Sunday 19:00 UTC. Compare both previous-version indexes for the designated Act and regulation, then verify the two newest archived intervals per instrument and language. |
| `governor-in-council-appointments` | Sunday 19:00 UTC. Reconcile both organization indexes and verify the Canada Energy Regulator's paired profiles, appointment terms, vacancy statements and ministerial responsibility. The current occurrence requires schema version 2. |
| `federal-court-judgments` | Sunday 19:00 UTC. Archive the SCC and Federal Court of Appeal summary indexes, Federal Court bulletin indexes and directly linked English and French Federal Court decision originals from the bounded sample. |

The first expected standing occurrences for these P1 collections are November 29 at 14:30, 18:00 and 19:00 UTC. Manual acquisition and independent R2 restore have passed. Track the standing receipts separately. [P1 pipeline receipts](evidence/2026-11-28/p1-publication-pipelines.json)

On November 29 UTC the shared dispatcher enabled 40 collections across six cron expressions. House and Senate business status, the two NSERC collections and federal tax expenditures moved onto the calendar after independent private restore. Lobbying disclosures have unresolved publisher access. The scheduled `first-ministers-publications` collection covers the Prime Minister’s Office window. The separate Secretariat newsroom archive passed manual recovery and awaits a recurring run. [Dispatch map](../services/publications/worker.ts#L9) · [Dated verification](evidence/2026-11-29/publication-first-pass.json)

For the CRTC, the manually verified head and detached local run covered the same four publication pairs. The eight linked archive pages and the selected 2026-47 and 2026-47-1 routes returned HTTP 403. Reproduce the original checks from the dated receipt. Use the publisher's Atom timestamp for freshness. The local candidate guard holds the prior complete pointer on loss of an already archived original that remains in the rolling feed. [CRTC access and replay evidence](evidence/2026-11-29/crtc-publication-access-and-docket-control.json)

When a collection moves to the standing calendar, check its first dated native receipt and independently verify its restored archive.

| Collection | Manual acquisition and verification |
| --- | --- |
| `parliament-business-status` | Daily 14:30 UTC. Require both 45-1 Senate Progress of Legislation editions and replay their inventory from the archived HTML. |
| `nserc-review-committees` | Sunday 18:00 UTC. Reconcile the two published 2024 ARTI roster editions, preserve member and staff roles, and archive the bilingual current program guide and CCI reviewer expression-of-interest notice. Record the years and roles separately. |
| `nserc-arti-award-trace` | Sunday 19:00 UTC. Verify the bilingual Budget 2023 proposal and NSERC award announcement and reconcile 54 public award IDs with the scoped result exports. Record the explicit budget relationship and the inferred match between the award query and announcement. |
| `house-business-status` | Daily 14:30 UTC. Require the official session 45-1 bilingual PDF, matching cover dates and contents, and aligned bill headings. Preserve the complete pointer when a candidate is older or the same dated edition loses verified pages or bill headings. |
| `federal-tax-expenditures` | Sunday 20:00 UTC. Verify the official package and both language data and dictionary workbooks. Preserve the publisher's reporting year and verify the language totals independently. |
| `lobbying-disclosures` | Match both official CKAN records by resource ID. Verify the two publisher ZIPs and XLSX dictionaries. The registration ZIP failed in Cloudflare and all four files returned HTTP 403 from the local host on November 29. Both local reporting-period list checks returned HTTP 403. The November 29 follow-up also got HTTP 403 for the default English view. Use a supported publisher route and qualify the source archive before relying on a complete pointer. [Access control](evidence/2026-11-29/lobbying-publisher-access-control.json) [Default view check](evidence/2026-11-29/lobbying-registry-followup.json) |
| `intergovernmental-conferences` | Archive the official bilingual newsroom or its published conference sitemap, up to six conference pages per language and up to four linked originals per conference edition. Match reciprocal URLs and the official reference. The November 29 manual retry recovered from the previous HTTP 415. Verify the dated R2 workspace with `python3 -B scripts/verify-publication-occurrence.py intergovernmental-conferences 1795919480209 --trigger api`. [Local and R2 restores](evidence/2026-11-29/intergovernmental-conferences-local-newsroom-replay.json) |

Read `weekly/publication-<collection>/latest-attempt.json` for the latest dated outcome and `latest-complete.json` for the last verified workspace. The occurrence receipt links the content-addressed report and workspace. Failed acquisition or verification preserves the previous complete pointer. A decline in the same period's catalogue size or in its PBO PDF or OAG report-page coverage requires review before the reduced result can replace that pointer.

A publications collection with no `latest-complete.json` and no `bootstrap.json` now starts cold: the Workflow passes a null input state and the container writes a fresh workspace manifest after acquisition, so a new collection needs no seed step. The empty-bootstrap script remains for services that restore a prebuilt archive (Gazette, Hansard, committee replay). Workflow parameters are `collection` and `scheduledTime` in epoch milliseconds; the instance ID is `publication-<collection>-<scheduledTime>`.

After a Container rollout, confirm a newly registered collector can start before launching the full batch. The Worker can accept a collection while the previous image still handles Container starts. If a run reports HTTP 400 with `Unknown publication collection` during rollout, allow propagation and start a fresh occurrence. Verify its archive schema and read back its receipt before enabling its standing cadence.

Start a manual occurrence with a JSON `params` object in the request body. The CLI's `--params` option sends a string, which the Workflow rejects before acquisition.

```sh
collection=nserc-review-committees
scheduled=$(python3 -c 'import time; print(time.time_ns() // 1_000_000)')
instance="publication-$collection-$scheduled"
body=$(jq -cn --arg id "$instance" --arg collection "$collection" --argjson scheduled "$scheduled" \
  '{instance_id:$id,params:{collection:$collection,scheduledTime:$scheduled}}')
cf workflows instances create civicsignal-stage-publications --body "$body"
```

The Orders in Council search uses the occurrence's UTC date as its cutoff. It normally checks 14 days and can extend to 21 days after one missed week to preserve seven days of overlap. The verifier protects previously archived orders that still fall within the new window. For a longer gap, run dated catch-up occurrences with cutoff dates no more than 14 days apart before resuming the current schedule. The publisher generally posts public orders on the third working day after approval. [Privy Council Office publication terms](https://orders-in-council.canada.ca/index.php?lang=en)

After an independent R2 restore, run `python3 -B services/publications/run.py --collection <collection> --verify-archive <restored-root>/archive/latest.json`. Compare the manifest digest, record and source counts, and verifier receipt against the dated report. These are private source archives. Public citation retrieval and covered output fields follow [D-08](PLAN.md#decisions-still-required).

On November 28 all three manually started candidates completed on one Cloudflare deployment. Independent R2 restores reproduced the Senate verification for both editions, the 61 roster and authority records from six NSERC pages, and the 57 award-trace records from eleven sources, including 54 individual award IDs. The standing Sunday and weekday schedules retain their existing collections. [Private staging receipts](evidence/2026-11-28/policy-file-sources-cloudflare.json)

The November 28 native qualification restored the earlier manually published workspace for each of the first four collections. Independent R2 restores reproduced all four reports across five workspace chunks. The temporary qualification trigger was removed and the Sunday schedule was read back from the deployed Worker. [Archive qualification](evidence/2026-11-28/publication-archives-cloudflare.json)

The Receiver General's HTTPS server sent its leaf without the issuing intermediate. The Public Accounts client supplies the existing pinned Entrust intermediate for that exact publisher host and still checks the hostname and a chain to an operating-system trusted root. After the image-only rollout, staging verified the three volumes, three PDFs and three supplement indexes in each language. [Existing intermediate verification](evidence/2026-11-26/departmental-publisher-tls.json)

The expanded qualification ran natively on November 28 at 17:22 UTC. All nine collections restored their previous complete workspaces and produced new immutable receipts. Independent R2 restore verified 494 source objects. The temporary trigger was removed, and dashboard readback confirmed the standing schedule before the next two collectors were deployed. [Expanded qualification](evidence/2026-11-28/publication-archives-expanded-cloudflare.json)

Manually started Cloudflare occurrences for The Daily and the Table of Public Statutes subsequently verified 32 more source objects through independent R2 restores. The deployed schedule readback confirmed the Sunday and weekday triggers. Their first standing occurrences remain pending. [Additional acquisitions and calendar](evidence/2026-11-28/publication-archives-expanded-cloudflare.json)

On November 28 independent restores verified the CanadaBuys, CRTC, Gazette comments, Finance drafts and Impact Assessment Registry archives. Their first standing receipts are due November 29. The four earlier HTTP 400 errors occurred before source acquisition. For a similar failure, inspect the Workflow's container start step. It records the runtime response for an invalid request. Before qualifying a new image, read the image digest from the application after rollout. [Deployment and replay evidence](evidence/2026-11-28/policy-publication-intakes-cloudflare.json)

The follow-up restored and replayed 300 entries and six sampled originals from the announcement feeds, and all 68 originals from the Treasury Board package. Verify both first regular receipts on November 29. [Follow-up archive and calendar evidence](evidence/2026-11-28/additional-public-source-intakes-cloudflare.json)

### Show expected versus actual runs

Set `CLOUDFLARE_ACCOUNT_ID` to the staging `account_id` in
`services/publications/wrangler.jsonc`.
`python3 -B scripts/run-ledger.py --hours 48` compares the admitted occurrences
in the [dated run history](../scripts/run-ledger-history.json) with Cloudflare's
actual instances. A dated calendar, receipt or deployment record must identify
each expected occurrence. Current schedules are context for the operator. They
cannot establish when a collection was first deployed. The history also records
the deployed snapshot Workflow name.

A binding-triggered instance with the exact admitted ID satisfies an admission.
If the ID is absent from the list, the ledger reads that exact instance. An
explicit Cloudflare instance-not-found response marks it `MISSING`. An ambiguous
read or a different trigger marks it `UNKNOWN`. The report also identifies date
ranges outside the admitted IDs as unknown. Both the Workflow status and dated
receipt status appear, so a completed Workflow can still show a degraded receipt.

Use `--service civicsignal-stage-parliament` to restrict the report, `--json` to
save it, and `--issues` to focus the rows. `--strict` exits 1 for a missing,
uncertain, degraded or errored result, including a calendar with incomplete history.
The ledger reads `weekly/ledger/<instanceId>.json` first and falls back to the dated
Publications receipt for older runs.

### Verify a dated publication occurrence

Collector transport failures are retried twice with backoff before a run is
marked degraded, one request at a time per publisher host, and the failure
reason names the URL rather than only the traceback. A page that refuses the
request or needs JavaScript is a browser case, not a retry case; see the
[browser fallback candidates](LOCAL-HOSTING.md#browser-fallback-candidates).

Use the exact UTC epoch milliseconds of an occurrence on the [standing calendar](evidence/2026-11-29/standing-publication-queue.json). Set `CLOUDFLARE_ACCOUNT_ID` to the staging account and run `python3 -B scripts/verify-publication-occurrence.py <collection> <epoch-ms>` from an authorized host. The verifier matches the Workflow trigger and parameters, reads the dated receipt and both pointers, restores the workspace from R2, and compares replay with the report. Use `--trigger api` for a specifically identified manual occurrence. Compare binding-triggered qualification runs with the actual deployed calendar before using them as standing evidence.

For a local Annual Statutes backfill, use a separate output archive per year. The `--year` option checks both official landing pages before collecting the chosen year's full chapters. The standing collector still follows the latest common year. Replay uses the archived selection and compares both language inventories and the stored official chapter originals.

The November 29 restore verified all 683 Justice-indexed chapters per language for 2001–2025. The official indexes omit 63 chapters within their observed numbering spans. The Gazette original PDFs account for all 63 and five additional chapters beyond the observed spans. Parliament independently verifies the four internal 2015 omissions. The standalone replay preserves the dated evidence for a nonconsecutive index. The shared staging qualifier requires consecutive numbering for its enrolled latest-year scope. [Justice restore](evidence/2026-11-29/annual-statutes-2001-2021-replay.json) · [Gazette restore](evidence/2026-11-29/gazette-part-three-historical-replay.json) · [2015 supply act originals](evidence/2026-11-29/annual-statutes-2015-supply-act-replay.json)

```sh
python3 -B scripts/justice-annual-statutes.py --year 2025 --output <archive>/2025/latest.json
python3 -B services/publications/run.py --collection justice-annual-statutes --verify-archive <archive>/2025/latest.json
python3 -B scripts/justice-annual-statutes.py --verify-archive data/corpus/justice-annual-statutes/backfill/20261129/2015/latest.json
```

### Historical Gazette and annual statutes

Keep one dated Part III archive per nominal volume year. The collector compares the official language indexes, verifies the shared PDF masthead and records physical page coordinates. A separate `--issue` archive preserves a verified subset when a volume cannot be collected in full. The 1998–2025 independent restore verified all 78 PDFs and 861 chapter pages per language. The exact Gazette link for 2021 volume 44 issue 2 timed out. The collector recovered the four chapter pages using the Government of Canada Publications catalogue and its public archival notice. Both nominal 2026 index URLs returned 404 on November 29. [Volume-by-volume receipt](evidence/2026-11-29/gazette-part-three-historical-replay.json)

```sh
python3 -B scripts/gazette-part-three-history.py --year 2001 --output <archive>/2001/latest.json
python3 -B scripts/gazette-part-three-history.py --verify-archive data/corpus/gazette-part-three-history/20261129/2001/latest.json
python3 -B scripts/gazette-part-three-history.py --year 2021 --mirror-issue 2 --output <archive>/2021/latest.json
python3 -B scripts/gazette-part-three-history.py --verify-archive data/corpus/gazette-part-three-history/20261129/2021/latest.json
bun scripts/gazette-local.ts sync-year <new-sqlite> 2025 2025-12-31
```

### Gazette annual editions and extras

Run `bun scripts/gazette-local.ts sync-year <new-sqlite> <year> <year>-12-31` to reconcile both languages of the annual Parts I and II indexes. Use `sync-year-catchup` from the same archive root to verify previously stored editions against the original hashes and current listing identities. For annual rows with several instrument articles, the collector verifies the shared bilingual PDF and requires every declared registration from both indexes to agree with the PDF and the actual article pages before it commits either language.

The November 29 restore verified 235 regular issues and 36 extras per language through 2025. The annual archives contain 3,963 searchable English metadata records and 3,967 French. Authenticated local exact lookup sampled every regular edition, and search and lookup checked every extra record. A missing French article and a registration list inconsistent with the PDF both preserved the verified data and feed positions. Synthetic corrections and withdrawals produced the expected change events. Unchanged replay added none. [2023–25 annual replay](evidence/2026-11-29/gazette-annual-2023-2025-replay.json)

The original annual receipt records the 2023 invalid registration date and the separately archived 2025 Part II supplement. The follow-up replay verified three English rows from archived issue indexes and article witnesses. The July 22, 2023 Directive resolves to `#ne6` and the telecommunications notice keeps `#ne5`. SI/2023-76 retains its original English citation and December 6 registration date. The April 6, 2024 CRTC notice resolves to `#cs3`. The amended archives replay all 156 regular issue pairs for 2023 and 2024 and preserve the 2025 scope. [Annual index repairs](evidence/2026-11-29/gazette-annual-link-repairs-2023-2024-replay.json)

The 2022 annual archive independently verified 79 regular issues and seven extras per language. The restored originals verified three English notices and one French notice omitted by malformed or incomplete links. For the March 5 English filing notice, use the publisher's whole-page citation where the original has no section anchor. The 2022 catalogue contains 1,425 records per language. Unchanged replay produced zero events, and an unavailable article preserved the last verified head. [2022 annual replay](evidence/2026-11-29/gazette-annual-2022-repaired-replay.json)

The 2020 and 2021 archives independently verified 78 regular issues per year and 10 and 15 numbered extras respectively. In 2020 the annual labels and two sort keys required recovery, and the May 1 bilingual PDF uses the French ordinal day. In 2021 volume 155 issue 19 is explicitly empty in both languages. Keep both index originals and the zero-record edition receipts. The two archives replayed with zero publisher requests and zero new events. Both authenticated annual checks passed for each year. [2020 replay](evidence/2026-11-29/gazette-annual-2020-repaired-replay.json) · [2021 replay](evidence/2026-11-29/gazette-annual-2021-repaired-replay.json)

The 2019 archive verified all 78 regular and 19 numbered extra issue pairs from 204 retained sources. Run detached catch-up to reproduce the same counts and zero change events. The March 16 English index requires its original notice article to corroborate the corrected anchor. A missing witness preserves the existing feed. Both local authenticated annual checks passed. [2019 detached replay](evidence/2026-11-29/gazette-annual-2019-repaired-replay.json)

The 2018 archive verifies 78 regular issue pairs and seven numbered extra pairs from 175 retained sources. The early Part II layout uses a bare index heading and a printed masthead. Validate the official document description and issue date as well as the masthead. The replay verifies both old extra formats. A simulated French index failure preserved the verified head. Both authenticated annual checks passed. [2018 detached replay](evidence/2026-11-29/gazette-annual-2018-repaired-replay.json)

The 2017 archive verifies 78 regular issue pairs and 14 numbered extras from 232 retained source references. Keep the original French article witness for the June 14 date repair. The September 7 grouped extra must reconcile its annual listings, bilingual PDF and all 22 articles per language. The detached replay uses zero publisher requests. [2017 detached replay](evidence/2026-11-29/gazette-annual-2017-repaired-replay.json)

The 2016 archive verifies all 79 regular issue pairs and four numbered extra pairs from 170 retained sources. Keep the issued date and original description for the June 4 English and December 31 French mixed-language mastheads. The French annual index prints the September 10 date in transposed order. Both authenticated annual checks passed and a repeat replay wrote zero events. Ten matched Part I supplements are linked from individual indexes and require their own verification. [2016 detached replay](evidence/2026-11-29/gazette-annual-2016-repaired-replay.json)

The 2015 archive verifies 78 regular issue pairs and 19 numbered extra pairs from 207 retained sources. Keep the original indexes for the February date punctuation and the July 25 and December 19 French mastheads. The August 6 extra has a separate withdrawal notice at `#e22`. Keep the bilingual PDF for the November 6 French Extra 9 masthead repair. Authenticated local search and lookup and the bilingual change feed retain the anchored notice. Withholding the PDF preserves the last verified feed. The 36 captured Part I supplement originals from 2015 and 2016 still require independent replay and typed serving. [2015 detached replay](evidence/2026-11-29/gazette-annual-2015-repaired-replay.json)

For a repaired issue, keep the original index and its `linkRepairSource` article in the annual receipt. Use catch-up to revalidate both hashes before comparing the edition digest. The January 3, 2024 erratum explicitly applies to the French original. Its exact French lookup passes. Volumes before 2015, separate exempt instruments and wider hosted serving remain open under D-08.

For the French-only erratum, independently verify the January 2024 correction and November 2023 original lifecycle manifests. Bring the original edition into the Gazette database, then run `bun scripts/gazette-local.ts sync-corrections <sqlite-file> <correction-manifest> <original-manifest>`. Use authenticated `/api/gazette/corrections?registrationNumber=SOR%2F2023-240` for both original citations and the correction's language disposition. Only the published French correction produces a correction event. [Erratum replay and serving](evidence/2026-11-29/gazette-erratum-2024-01-03-independent-replay.json)

For a Part II supplement referenced from a regular issue, use `scripts/gazette-regulatory-lifecycle.py --issue YYYY-MM-DD --output <archive>/latest.json --verify-supplement-pdf` with the later regular issue date. Verify a detached archive and import it with `bun scripts/gazette-local.ts sync-supplements <sqlite-file> <archive>/latest.json`. Search using `editionType=supplement`. The December 17, 2025 issue imports as Supplement 1 of parent issue 26, with the December 31 regular issue 27 citation in each language. The local Worker verified coverage, search, lookup and cursor resumption. [Supplement replay](evidence/2026-11-29/gazette-supplement-2025-independent-replay.json)

The 2025 Part III commencement check matched 22 registrations to nine Part II issues and exact article URLs in both languages. The Part II store retains `SI` in English and `TR` in French. [Commencement citation replay](evidence/2026-11-29/gazette-part-two-2025-commencement-replay.json)

### Historical CIHR ResearchNet opportunities

Archive and replay to a distinct output path for the historical catalogue.

```sh
python3 -B scripts/cihr-funding-opportunities.py --historical --output <archive>/latest.json
python3 -B scripts/cihr-funding-opportunities.py --historical --verify-archive <restored-archive>/latest.json
```

Preserve `search=true` on the full and paginated requests. The bare publisher controls return zero rows from a fresh request. The November 29 archive verifies 1,836 shared IDs, including 1,828 marked archived and eight found in the current catalogue, across 74 reported pages per language. It checks pages 1, 2 and 74 against the complete result. Only four archive rows per language print dates in the listing. Collect further dates from the originals, qualify the older collection separately and apply D-08 before historical serving. A truncated French refresh preserved the prior manifest. [ResearchNet archive replay](evidence/2026-11-29/cihr-researchnet-historical-archive-replay.json)

### Statistics Canada table catalogue

The local Web Data Service collector captures the current table metadata inventory and one explicitly dated change list. The November 27 control verified 8,262 product IDs with paired titles, 747 products with correction metadata and 40 distinct changed product IDs. The publisher returned HTTP 409 for November 28 and the previous verified manifest was preserved. An empty release requires a successful publisher response. Complete statistical tables, release history, survey methods, hosted acquisition and authenticated serving remain separate checks. [Acquisition and replay](evidence/2026-11-29/publication-first-pass.json)

```sh
python3 -B scripts/statcan-wds-catalogue.py --release-day 2026-11-27 --output <archive>/latest.json
python3 -B scripts/statcan-wds-catalogue.py --verify-archive <archive>/latest.json
```

### Federal geospatial metadata

The Federal Geospatial Platform and GeoGratis receipt is derived inside the archived Open Data catalogue. Every `federal-open-data-catalogue` manifest carries a `geospatial` block with both collections' package and resource counts, formats, frequencies, publishers, licences, declared resource languages and title languages, plus the delta from the 2026-11-29 restore. The verifier re-derives that block from the manifest's own records and fails if the two disagree, so no separate snapshot download or live CKAN count replay is needed.

```sh
python3 -B scripts/geospatial-open-data-metadata.py --archive <archive>/latest.json
```

The November 29 restore reproduced 2,280 Federal Geospatial Platform packages and 9,799 GeoGratis packages, all with paired English and French titles. The two collections contain 16,627 and 27,210 resource entries, respectively. Resource language counts use the publisher's declared metadata. File downloads, map service content, edition history and authenticated serving have separate acceptance. [Official snapshot record](https://open.canada.ca/data/en/dataset/c4c5c7f1-bfa6-4ff6-b4a0-c164cb2060f7) · [November 29 restore](evidence/2026-11-29/geospatial-metadata-replay.json) · [Derived receipt](evidence/2026-12-02/dat-07.json)

### Federal tax expenditures

The `federal-tax-expenditures` collector archives the official 2026 CKAN package and four English and French XLSX data and dictionary resources. It keeps the publisher's cost figures separate from cash spending. The November 29 Cloudflare occurrence and independent R2 replay verified 373 English and 367 French rows for 2020–2027. Do not pair rows by position or by the raw tax column: both editions are alphabetized in their own language, and the tax codes are translated (PIT/CIT/GST/TRU against IRP/IRS/TPS/FID). A value-and-code signature pairs 241 of 373 English rows uniquely and leaves the rest unresolved, and the tables carry no measure code, so a complete crosswalk is not derivable. Citation serving does not depend on it: each row already cites its own-language XLSX and report page. The Sunday 20:00 UTC process checks for a revised official release. The first standing receipt, row-level translation pairs, historical reports and D-08 serving scope remain open. [Finance Canada report](https://www.canada.ca/en/department-finance/services/publications/federal-tax-expenditures/2026/part-2.html) · [Private staging verification](evidence/2026-11-29/publication-first-pass.json) · [Crosswalk findings](evidence/2026-11-29/fin17-row-crosswalk.json)

```sh
python3 -B scripts/federal-tax-expenditures.py --output <archive>/latest.json
python3 -B services/publications/run.py --collection federal-tax-expenditures --verify-archive <archive>/latest.json
```

### Crown corporation financial reports

The Treasury Board collector archives both 44-entry rosters and all 43 linked consolidated financial releases per language. The latest consolidated release is 2024–25 Q3. Four index labels call their linked Q3 release a second quarter. Use the original report’s heading and retain the index label. Keep printed cell values unchanged, including values with nonstandard thousands separators. The VIA Rail control independently verifies the 2025 annual report, 2026 second and third quarters, and 2026–2030 corporate plan in both languages. Verify other issuers and the tabling and budget relationships separately before qualifying the current feed. [Financial replay](evidence/2026-11-29/crown-corporation-financial-replay.json)

```sh
python3 -B scripts/crown-corporation-reports.py --output "<archive>/latest.json"
python3 -B scripts/crown-corporation-reports.py --verify-archive "<restored-archive>/latest.json"
```

### Elections Canada voting results

The local GOV-19 general-election collector verifies the April 28, 2025 polling date in both legislated-report indexes. It archives the 13 official summary tables, 343 district files in each poll format, and the nationwide polling-day registrations archive. Both language indexes link the same bilingual originals. Each district's candidate totals reconcile against the official summary. Nine direct downloads matched the archived district members byte for byte. [General election replay](evidence/2026-11-29/elections-canada-results-replay.json)

The by-election collector independently verified seven district results and 298 candidates per language for August 18, 2025, April 13, 2026, and August 31, 2026. It resolves three conflicting August 2026 heading anchors through the official district table. The detailed mode replays all 22 files linked from both August 2025 and April 2026 raw-data indexes. Candidate names and votes reconcile for all four districts. The April French index title and dataset agree with April 13, 2026, and its printed heading says September 16, 2024. Check the August 2026 event and legislated reports for the detailed release. Earlier results, calendars, nominations, finance returns, recurring acquisition and D-08 serving remain open. [By-election replay](evidence/2026-11-29/elections-canada-byelections-replay.json)

```sh
python3 -B scripts/elections-canada-results.py --output "<archive>/latest.json"
python3 -B scripts/elections-canada-results.py --verify-archive "<restored-archive>/latest.json"
python3 -B scripts/elections-canada-byelections.py --output "<by-election-archive>/latest.json"
python3 -B scripts/elections-canada-byelections.py --verify-archive "<restored-by-election-archive>/latest.json"
python3 -B scripts/elections-canada-byelections.py --detailed --output "<by-election-detail-archive>/latest.json"
python3 -B scripts/elections-canada-byelections.py --verify-archive "<restored-by-election-detail-archive>/latest.json"
```

Verification reads the collection from the archived manifest, so the detailed archive does not need `--detailed`; passing it still requires the detailed collection.

### Procurement Ombud reports

The two language catalogues independently replayed 18 annual reports from 2008–09 through 2025–26, 44 practice reviews, 28 complaint reports and 20 follow-up reports per language. All 36 linked annual PDFs were verified. The latest annual report was tabled September 22 and published online October 7, 2026. One French follow-up is tagged English in HTML. The English Health Canada follow-up links to a different department’s review. The title in both editions matches the correct official Health Canada and Public Health Agency report. Preserve the conflicting link in the receipt. The remaining Ombud categories, other oversight issuers, native cadence and D-08 serving require separate evidence. [Procurement Ombud replay](evidence/2026-11-29/procurement-ombud-reports-replay.json)

```sh
python3 -B scripts/procurement-ombud-reports.py --output "<archive>/latest.json"
python3 -B scripts/procurement-ombud-reports.py --verify-archive "<restored-archive>/latest.json"
```

### FCAC decisions and proceeding summaries

The current and 2003–2011 historical indexes list 141 decision originals and five proceeding summaries per language. The replay checks stable case identifiers, reciprocal original links and printed index dates. Decision 124 and summary 3 carry differing dates across languages. Two cited court records have publisher wrappers. Both language frames for both records returned HTTP 403. Continue court, OSFI, FINTRAC and PMPRB collection separately and qualify native cadence and D-08 serving before claiming hosted coverage. [FCAC decision replay](evidence/2026-11-29/fcac-commissioner-decisions-replay.json)

```sh
python3 -B scripts/fcac-commissioner-decisions.py --output "<archive>/latest.json"
python3 -B scripts/fcac-commissioner-decisions.py --verify-archive "<restored-archive>/latest.json"
```

### Species at Risk Act and registry decisions

The local replay matches all three schedules across both statutory XML editions. Schedule 1 has 670 listed records. Schedules 2 and 3 retain 13 and 55 records respectively. The Act pages print a November 12 consolidation date and the XML embeds September 30. Both report September 25 as the last amendment. Both public registry editions cite the November 4 Gazette order SI/2026-61, which decides against adding the selected population to Schedule 1. The broader registry inventory, other regulatory sources, native cadence and approved serving remain open. [Species at risk replay](evidence/2026-11-29/species-at-risk-listings-replay.json)

```sh
python3 -B scripts/species-at-risk-listings.py --output "<archive>/latest.json"
python3 -B scripts/species-at-risk-listings.py --verify-archive "<restored-archive>/latest.json"
```

### Hydrometric stations and HYDAT

The local replay verifies all nine national station API pages and two exact station lookups per language, plus the original October 19 HYDAT release. All 8,057 station IDs match. Preserve nine unspecified live statuses, 13 status differences and two name differences between the releases. The SQLite integrity check extracts the release into temporary storage and requires its uncompressed size plus 256 MB of free space. The four series counts in the receipt describe stored rows. Daily flows and levels use monthly rows containing daily values. The live station inventory supplies metadata. Collect provisional level and flow observations, the other environment and energy series, and qualified cadence and serving separately. [Hydrometric replay](evidence/2026-11-29/federal-hydrometric-data-replay.json)

```sh
python3 -B scripts/federal-hydrometric-data.py --output "<archive>/latest.json"
python3 -B scripts/federal-hydrometric-data.py --verify-archive "<restored-archive>/latest.json"
```

The default --output writes a compact bilingual **station projection**, not the
publisher's feature collection: station number, English and French name and status,
jurisdiction, the real-time flag and a point, for 8,057 stations. The collector still
reads the CKAN package receipt and nine national API pages per language, about 33 MB
and 11 s, but retains only those fields. It runs monthly on the first at 21:00 UTC
(DAT-05). The runner compares the projection with the prior retained run and records
station additions, removals, status changes and identity changes in the receipt's
verification.stationChanges; the first run after the schema change records an empty
baseline rather than a false diff. The publisher stamps every page with a per-request
timeStamp; the collector removes it before recording the source hash, so an unchanged
page keeps one content-addressed object instead of a fresh copy each run. The October 19
HYDAT release and the historical replay above need --include-hydat, which keeps the
full schema; retained schema-2 archives still replay through collect_catalogue_full.
Full HYDAT itself is owned by the hosted bulk lane below, not by this collector.
Both api.weather.gc.ca and api.meteo.gc.ca serve the catalogue and the French pages
switch host between pages, so both must stay routable.

### Hosted HYDAT bulk lane (DAT-05)

The dedicated bulk service `civicsignal-stage-dat-05` owns HYDAT; it is not the daily control plane. A weekly Monday 04:00 UTC probe compares the publisher directory with the retained release. An unchanged id finishes with an idempotent receipt and zero payload bytes; a changed release is streamed once into R2 as content-addressed chunks and gated before the active pointer advances. R2 keeps the latest two dated releases. Read `dat-05/runs/<instance>.json` from the `civicsignal-stage-dat-05` bucket for the occurrence.

The serving D1 database `civicsignal-stage-dat-05` holds the 8,057-station table and a per-station/series/year rowid index; the daily values stay in the retained HYDAT in R2. The private staging Worker answers two queries:

- `GET /stations/<id>` - station fields, release identity and per-series coverage.
- `GET /stations/<id>/daily?series=flow&year=<year>` - that year's daily values, projected from HYDAT's monthly rows.

These are staging routes; no public serving route is claimed. Occurrence `dat-05-1796799600000` on revision `20261019-a2c84de25818` answered `GET /stations/05JA004` and `GET /stations/05JA004/daily?series=flow&year=1994` (260 days). [Hosted occurrence](evidence/2026-12-08/dat-05-hydat-hosted.json)

### Open Government Action Plan reporting

The local replay checks the bilingual CSV against Treasury Board’s schema and catalogue size and checksum. It then checks the latest reporting period and status for every indicator across both seven-page trackers. The archive preserves all 113 update rows for 65 indicators under 19 milestones and four commitments. Of the latest statuses, 13 are complete, 19 have substantial progress, 13 have limited progress and 20 have not started. The November resource timestamp and the June reporting cutoff describe different events. Seventeen indicators still show December 2025 as their latest reported period. Both period-specific URLs for C01.1.1 display the same two-period history. Use the CSV reporting-period key when distinguishing updates. Other government-wide plans, cadence and approved serving remain open. [Open Government plan replay](evidence/2026-11-29/open-government-action-plan-replay.json)

```sh
python3 -B scripts/open-government-action-plan.py --output "<archive>/latest.json"
python3 -B scripts/open-government-action-plan.py --verify-archive "<restored-archive>/latest.json"
```

### Administrative tribunal decision sources

Verify the outer directory and its embedded decision inventory as separate requests. Both language wrappers returned HTTP 200, while both decision-inventory frames, both CIRB RSS frames and both Social Security Tribunal recent-additions routes presented HTTP 403 validation challenges. Both Government Publications series entries explain the privacy-related removal of individual CIRB decisions. Preserve this disposition and verify supported inventory access with the publishers. The dated receipt gives the exact routes and observed response hashes. [Tribunal checks](evidence/2026-11-29/administrative-tribunal-access-controls.json)

### NRC research publication metadata

The Open Government-listed NRC OAI-PMH service supplies Dublin Core metadata. The local archive independently replayed all 9,467 reported records from eleven date windows. Use metadata datestamps to select windows and the record’s separate publication-date fields for publication dates. There are 8,408 English and 594 French publication-language tags, with other languages and 450 unspecified. Both official citation interfaces exist for all 9,467 IDs. Citation interface language does not establish a translated publication. The repository supplies no deletion feed. Check last-good behavior by repeating the window and validating the declared total before replacing the archive. Older windows, full-text originals, other agencies and approved cadence and serving remain open. [NRC restore](evidence/2026-11-29/nrc-publication-2026-backfill-replay.json)

```sh
python3 -B scripts/nrc-publication-metadata.py --from-day 2026-10-01 --through-day 2026-10-31 --output "<archive>/latest.json"
python3 -B scripts/nrc-publication-metadata.py --verify-archive "<restored-archive>/latest.json"
```

### Principal field crop outlooks

The independent restore checks both AAFC current indexes and both Government Publications serial catalogues. It verifies 18 issue PDFs per language across 2025 and 2026. For the September, October and November 2026 HTML editions it checks all 69 tables, with citations tied to the published table anchors. Use Poppler’s `pdftotext` for dated PDF cover verification. The December 2025 PDFs are filed under the 2026 deposit year. Keep their cover dates and the latest 2026 outlook date of November 19. The separate LAC restore recovered the August French issue and linked the original PDF. April through July and the August English issue remain outside verified coverage. Reconcile older originals and the linked Statistics Canada tables separately, then qualify cadence and approved serving. [Archive recovery](evidence/2026-11-29/federal-web-archive-replay.json) · [Crop outlook replay](evidence/2026-11-29/field-crop-outlook-replay.json)

```sh
python3 -B scripts/field-crop-outlook.py --year 2026 --output "<archive>/2026/latest.json"
python3 -B scripts/field-crop-outlook.py --verify-archive "<restored-archive>/2026/latest.json"
```

### Federal public service workforce statistics

The Treasury Board collector archives the paired aggregate CSVs and methodology, then checks the historical CSV and XML and the current bilingual headline pages. The March 2026 headline is 345,282 employees, including 270,477 in the core administration and 74,805 in separate agencies. Preserve suppressed values and their publisher-specific encodings. Compare differently sorted demographic files by year and value distribution. Row-level organization links require separately verified publisher identifiers. Native cadence and D-08 serving remain open. [Workforce restore](evidence/2026-11-29/federal-workforce-statistics-replay.json)

```sh
python3 -B scripts/federal-workforce-statistics.py --output "<archive>/latest.json"
python3 -B scripts/federal-workforce-statistics.py --verify-archive "<restored-archive>/latest.json"
```

### Public health surveillance exports

The collector reproduces the publisher's download controls instead of driving a browser. The weekly page builds `#labDataDownload` and `#clinicalDataDownload` in `downloadableData()` (`sharedFunctions.js`) as `blob:` URLs over `RVD_WeeklyData.csv`, `Outbreaks.csv` and `PTSOS_Weekly_Flu_COVID.csv`; the collector ports that transform, pins it to the publisher's expressions, and reconciles the result with the national aggregates. The 2026-12-02 cold start reproduced all four 2026-11-29 browser captures byte for byte: 120 laboratory and 72 clinical rows per language through 2026-11-21, release 2026-11-27, in 16 bounded requests with no browser and no seed. A publisher edit to the transform fails the collection closed until the port is re-verified. Older releases and native serving remain open. [2026-12-02 evidence](evidence/2026-12-02/dat-04.json) · [2026-11-29 replay](evidence/2026-11-29/health-surveillance-exports-replay.json)

The CCDSS chronic series left its recorded route: `/ccdss/data-tool/?G=00&M=5&V=1` returns 301 to `/ccdss/` and `Download.aspx?i=1&s=5&b=t&l=eng` redirects to the site 404 page. The tool now runs `/src/js/ccdss/app/main.js` over `https://health-infobase.canada.ca/api/CCDSS_v2025/`, so the 1,008-row detailed series is outside the standing weekly scope and needs its own intake.

```sh
python3 -B scripts/health-surveillance-exports.py --output "<archive>/latest.json"
python3 -B scripts/health-surveillance-exports.py --verify-archive "<restored-archive>/latest.json"
# After a publisher transform change, recapture a reference and compare sha256:
node scripts/capture-health-surveillance-exports.mjs "<browser-exports-dir>"
```

### Canada Infrastructure Bank investment disclosures

The local operator uses Poppler’s `pdftotext` to replay the original 2025–26 financial-close tables and the Q2 2026–27 reports. The annual reports list 17 closes per language. Their exact values sum to $2,722,286,863 in new commitments. Prior-year revisions add $296,356,971. The public investment map replies use the two published site IDs and yield matching sets of 120 project IDs and categories. The quarterly report covers 116 committed projects through September 2026. Keep dated quarter totals, currently advertised profiles, annual commitments and cash flows in their respective scopes. A simulated dropped French profile failed the bilingual check and preserved the last verified local archive. Other periods, issuer coverage, unduplicated report-to-project links, native cadence and D-08 serving remain open. [CIB disclosure replay](evidence/2026-11-29/cib-investment-disclosures-replay.json)

```sh
python3 -B scripts/cib-investment-disclosures.py --output "<archive>/latest.json"
python3 -B scripts/cib-investment-disclosures.py --verify-archive "<restored-archive>/latest.json"
```

### Federal allotments and central votes

The local operator uses curl with TLS certificate verification to archive the official HTML and CSV for two Estimates annexes and the bilingual Treasury Board portfolio statement in the 2026 Public Accounts. The 2025–26 frozen annex verifies 76 vote rows and $7,379,161,699 as of February 5, 2026. The 2026–27 (B) central allocation annex verifies 125 rows across four votes, with a further three votes showing zero. It preserves the published authority and recipient-vote fields where provided. The portfolio statements verify 39 amount rows per language, preserving the published display for amounts shown as zero or rounded to zero. A changed French CSV total failed comparison and preserved the last verified archive. Other portfolios, earlier periods, cash releases, native cadence and D-08 serving remain open. [Allotment replay](evidence/2026-11-29/federal-allotments-replay.json)

```sh
python3 -B scripts/federal-allotments.py --output "<archive>/latest.json"
python3 -B scripts/federal-allotments.py --verify-archive "<restored-archive>/latest.json"
```

### Federal corporations and monthly transactions

The local collector follows the Open Government package’s eight registered CSV resource IDs. Both November 28 editions reconcile 646,205 active CBCA, 51,449 other active, 841,941 inactive or dissolved CBCA and 43,070 other inactive or dissolved corporation numbers. One inactive-file number has a blank status in both editions. The September monthly editions list 32 category links per language, of which 31 are distinct. The verified categories contain 4,353 dissolution certificates, 345 name changes and 10 certificate notices. Some effective dates fall outside the issue month. Preserve dated transactions and the time of the later snapshot when their statuses or names differ. The original source bundle occupies about 585 MB before any independent copy. Keep the archive local while the API, significant-control fields and other serving decisions are open. [Corporate replay](evidence/2026-11-29/federal-corporations-replay.json)

```sh
python3 -B scripts/federal-corporations.py --output "<archive>/latest.json"
python3 -B scripts/federal-corporations.py --verify-archive "<restored-archive>/latest.json"
```

Hosted on the Publications runner (GOV-23). The monthly edition is no longer
hardcoded: the collector reads the publisher's own index, takes the newest
listed edition, and requires the English and French indexes to agree. The run
fails closed below the verified 1,582,665 paired-number floor, so a partial
publisher refresh keeps the last complete manifest. The measured payload is
585 MB, acquired in 39 s and replayed in 9 s; the largest file grows about
58 KB a day against a 220 MB per-URL bound, roughly two years of headroom.
The weekly cron therefore re-downloads about 585 MB once a week. Keep the
serving decision under D-08.

### Patented Medicine Prices Review Board proceedings

The local collector uses curl and Poppler’s `pdftotext`. It verifies 32 decision and order headings per language. The current status page and the scoped 2025 report tables list zero proceedings. The Procysbi notice (official reference 1422) and final order replay in both languages. The regulator labels the September 1, 2022 merits decision English-only. The October 13 order’s three payment amounts reconcile to $22,028,977.26 in both 2022 annual reports. Other cases, court outcomes, native cadence and D-08 serving remain open. [PMPRB replay](evidence/2026-11-29/pmprb-proceedings-replay.json)

```sh
python3 -B scripts/pmprb-proceedings.py --output "<archive>/latest.json"
python3 -B scripts/pmprb-proceedings.py --verify-archive "<restored-archive>/latest.json"
```

### Insolvency licensing and professional conduct decisions

The local collector retains both Superintendent of Bankruptcy indexes and four originals for two decisions. The 282 rows per language include the published decision type and the visible date. Keep the publisher’s sort value as a separate field. For file 1162867, both originals and visible rows confirm September 23, 2026. The English sort value is October 23 and the French is August 27. The two indexes classify row 200 differently. The English date at row 71 lacks a digit. The French date at row 248 uses the English spelling of November, and both editions give November 9, 2001. The 2024 file 1014326 includes the publisher’s note on T-2987-24. Verify the separate court docket, other originals and regulators, standing cadence and D-08 serving. [Insolvency replay](evidence/2026-11-29/insolvency-decisions-replay.json)

```sh
python3 -B scripts/insolvency-decisions.py --output "<archive>/latest.json"
python3 -B scripts/insolvency-decisions.py --verify-archive "<restored-archive>/latest.json"
```

### Federal Open Data catalogue and endpoint inventory

The local collector archives the Treasury Board daily JSONL snapshot and four live CKAN responses. It compares every public package name, the total count, and the federal publisher, frequency and package-type facets. A live count or facet mismatch, or identity churn beyond 500 packages in either direction, preserves the prior inventory; smaller drift between the daily snapshot and the run is recorded as `totals.liveIdentityDrift`. The November 28 snapshot contains 48,364 public identities. The federal index retains 36,316 bilingual titles and 167,207 resource declarations. The recurrence fields identify 6,989 periodic or continual packages, 21,625 as needed, 189 irregular, 1,962 unknown and 5,551 with no planned update. The 417 API, 5,514 web-service and 4,053 active Datastore declarations describe published metadata. Qualify content, access, versions and licences per resource, then verify cadence and D-08 serving. [Catalogue replay](evidence/2026-11-29/federal-open-data-catalogue-replay.json)

```sh
python3 -B scripts/federal-open-data-catalogue.py --output "<archive>/latest.json"
python3 -B scripts/federal-open-data-catalogue.py --verify-archive "<restored-archive>/latest.json"
python3 -B scripts/federal-open-data-catalogue.py --lookup "<restored-archive>/latest.json" c4c5c7f1-bfa6-4ff6-b4a0-c164cb2060f7
```

### Sessional paper originals and archived Journals

The local originals operator uses curl and Poppler’s `pdftotext`. It follows the House Journals for sittings 170–172 to all nine committee reports, using the official viewers to verify eight PDF pairs and the C-39 report’s 28 HTML amendment paragraphs per language. Two Journal links return the publisher's 404 error redirect in both languages. Their canonical viewers and bodies are archived. The Senate Journal for November 17 identifies the Budget, Supplementary Estimates (B) and Public Accounts. The replay verifies the two full Budget PDFs, the complete publisher Estimates pages and all six Public Accounts volume PDFs. A bilingual 2006 Journal records an explicit report-withdrawal order without a sessional paper number. Keep that disposition separate from an access error or a citation with no linked document. The independent local House replay recovers sitting 172 and verifies 182 editions per language through November 25. The hosted metadata edition is newer. Other originals, native custody and approved serving remain open. [Originals replay](evidence/2026-11-29/sessional-paper-originals-replay.json) · [Journal recovery](evidence/2026-11-29/house-journal-172-recovered.json)

```sh
python3 -B scripts/sessional-paper-originals.py --output "<archive>/latest.json"
python3 -B scripts/sessional-paper-originals.py --verify-archive "<restored-archive>/latest.json"
python3 -B scripts/parliament-sessional-papers.py --session 45-1 \
  --house-journals "<house-archive>/house-journals.json" \
  --senate-journals "<senate-archive>/senate-journals.json" --output "<archive>/sessional-papers.json"
```

The Library of Parliament collector resolves the four House papers in the IRCC `8560-451-1411` series. It preserves the exact paper numbers, Library record and file IDs, and House citations. Both Library records returned identical bilingual PDFs for each paper. The independent restore verified 28 source receipts, with targeted checks for PDF completeness, both language sections, and edition-specific dates. Four related Senate tablings replay in both languages. Resolve their published document references before linking the originals to Senate paper IDs. An omitted French file reference fails publication and leaves the verified archive available. The December 2 hosted preflight retained the same fixed series with 24 unique objects; the container replay passed with its Poppler 25.03.0 build. [IRCC Library replay](evidence/2026-11-29/ircc-sessional-paper-library-replay.json) · [Hosted PAR-10 evidence](evidence/2026-12-02/local-hosting-par-10.json)

```sh
python3 -B scripts/library-sessional-papers.py --output data/corpus/library-sessional-papers/2026-11-29/latest.json
python3 -B scripts/library-sessional-papers.py --verify-archive data/corpus/library-sessional-papers/2026-11-29/latest.json
```

### Federal public inquiry indexes

The local operator replays both PCO register tables and the Public Order Emergency Commission and Hogue final-report indexes. The PCO source lists 372 rows and 378 distinct publication links per language. Explicit publisher report links support 359 pairs. The Hogue index records 39 hearing days, 55 procedural document links, seven mandate orders and seven final-volume links in each language. The emergency commission lists five final volumes per language. For Hogue hearing days 7 and 9, use the French day labels and the publisher's cross-language links as the identifiers. The English and French detail pages for day 21 both cite September 24, 2024. The report, hearing transcript and procedural PDFs are retained as citation metadata. Check unmatched rows and original documents against the bibliography and LAC before qualifying wider collection coverage, cadence or serving. [Inquiry index replay](evidence/2026-11-29/federal-public-inquiries-replay.json)

```sh
python3 -B scripts/federal-public-inquiries.py --output "<archive>/latest.json"
python3 -B scripts/federal-public-inquiries.py --verify-archive "<restored-archive>/latest.json"
```

### House Board of Internal Economy publications

The bilingual meeting indexes list 173 entries across the 41st through 45th Parliaments. Twelve entries are in the current Parliament through November 19, 2026. Verify listed links and attached originals separately. The local replay verifies seven English meeting originals and four policy PDFs in each language. On the observed cutoff the latest entry links an agenda and lacks linked minutes and transcripts. The four Board by-law entries per language supply metadata. The dated access checks identify timeouts on the remaining scoped DocumentViewer originals. Poppler’s `pdfinfo` verifies the policy originals. Use `--meeting-original` for a verified URL from one of the retained indexes. The refresh carries its verified original selection forward. [Board replay](evidence/2026-11-29/house-board-publications-replay.json)

```sh
python3 -B scripts/house-board-publications.py --output "<archive>/latest.json"
python3 -B scripts/house-board-publications.py --verify-archive "<restored-archive>/latest.json"
```

### Library and Archives Canada web captures

Follow the LAC exact-URL calendar and its linked capture index. Keep the original URL, selected capture timestamp and actual fetched edition separate. The restore verifies the NRC library and federal Budget captures with both language destinations and one August French crop outlook. The archived outlook links a live departmental PDF, whose cover date verifies the issue. Poppler’s `pdftotext` checks that cover. A follow-up calendar request returned a rate-limit notice inside HTTP 200. Treat the notice as a failed refresh and preserve the last verified capture. The corresponding English crop URL has an explicit no-capture result at the checked archive route. [Web archive replay](evidence/2026-11-29/federal-web-archive-replay.json)

```sh
python3 -B scripts/federal-web-archive.py --output "<archive>/latest.json"
python3 -B scripts/federal-web-archive.py --verify-archive "<restored-archive>/latest.json"
```

### OSFI registers and financial returns

The local collector retains the November 2 English and French financial institution and pension registers, the OSFI publisher catalogue, the latest reported M4 month for each of five institution classes, and the full official LR CSV for four classes. The independent replay matches the CKAN inventory, exact filtered row totals and archived source hashes. The directory has 345 institution and 1,012 pension rows in each language. Institution names and pension registrations can repeat. Keep the catalogue’s publication date separate from the reporting period. The last retail-association M4 and LR periods in these resources are in 2016. Foreign bank branches have an M4 resource and no LR resource in the captured catalogue. Historical M4, the remaining 61 return resources, automatic refresh and hosted serving remain open. [Local restore](evidence/2026-11-29/osfi-financial-publications-replay.json)

```sh
python3 -B scripts/osfi-financial-publications.py --output "<archive>/latest.json"
python3 -B scripts/osfi-financial-publications.py --verify-archive "<restored-archive>/latest.json"
```

### Proactive contract disclosures

The local bulk operator streams the official current and historical contract CSVs, nil returns, and small-contract aggregates. It stores the original catalogue and schema alongside the four files. Replay checks the source bytes, headers and row counts. Keep each disclosure scope distinct when using the bilingual fields. Hosted acquisition, cadence and D-08 remain open. [Official package](https://open.canada.ca/data/en/dataset/d8f85d91-7dec-4fd1-8055-483b77225d8b) · [Local replay](evidence/2026-11-29/pipeline-first-pass-opening.json)

```sh
python3 -B scripts/federal-bulk.py refresh proactive-contracts --root data/corpus/federal-proactive-contracts
python3 -B scripts/federal-bulk.py verify proactive-contracts --root data/corpus/federal-proactive-contracts
```

### Proactive travel and hospitality disclosures

The local operator archives each Treasury Board catalogue and schema with its current expense and nil-return CSVs. The November 29 independent restore verified 158,013 travel expenses and 2,729 travel nil returns, plus 68,768 hospitality expenses and 5,199 hospitality nil returns. Descriptions have English and French fields in the same expense rows. Preserve the publisher's date values, including the travel date in year 0206 and the December 2026 hospitality nil period. Qualify date corrections, previous editions, other disclosures, and reviewed hosted use separately. [Travel package](https://open.canada.ca/data/en/dataset/009f9a49-c2d9-4d29-a6d4-1a228da335ce) · [Hospitality package](https://open.canada.ca/data/en/dataset/b9f51ef4-4605-4ef2-8231-62a2edda1b54) · [November 29 restore](evidence/2026-11-29/proactive-expense-replay.json)

```sh
python3 -B scripts/federal-bulk.py refresh proactive-travel --root <archive>
python3 -B scripts/federal-bulk.py refresh proactive-hospitality --root <archive>
python3 -B scripts/federal-bulk.py verify proactive-travel --root <restored-archive>
python3 -B scripts/federal-bulk.py verify proactive-hospitality --root <restored-archive>
```

### Labour Market Impact Assessment employer workbooks

The November 29 independent local restore verified both ESDC catalogue responses and the four 2026 Q2 workbooks. Each language contains 7,344 positive rows and 2,242 negative rows. The report retains separate counts for the published approved and requested figures, along with the dated resource IDs and worksheet scope. Both catalogues end at Q2, and a Q3 check preserved the previous verified manifest. The French positive Q1 worksheet prints January–March 2025 while its catalogue entry names 2026. Resolve that edition before qualifying Q1. Historical originals, recurring acquisition and D-08 serving remain open. Verify the compliance register separately. [Positive catalogue](https://open.canada.ca/data/en/dataset/90fed587-1364-4f33-a9ee-208181dc0b97) · [Negative catalogue](https://open.canada.ca/data/en/dataset/f82f66f2-a22b-4511-bccf-e1d74db39ae5) · [Workbook replay](evidence/2026-11-29/lmia-employer-publications-replay.json)

```sh
python3 -B scripts/tfwp-lmia-publications.py --quarter 2026Q2 --output <archive>/2026Q2/latest.json
python3 -B scripts/tfwp-lmia-publications.py --verify-archive <restored-archive>/2026Q2/latest.json
```

### House Speaker rulings

The local collector verifies both 45-1 catalogue editions by publisher publication ID, speech intervention ID and decision date. The November 29 restore reproduced 31 entries per language from June 19, 2025 through November 17, 2026. A separate restore verified all 62 citations in 54 originals from 27 sittings. Keep the procedural authorities, precedents, Senate rulings and approved serving as separate checks. The Senate catalogue links six historical compilations in each language. The December 2 hosted preflight and independent readback passed with the same 62/54/27 citation coverage. The controls-only seed restores just the citation subtree, and a new citation without a retained original degrades only this phase. [Catalogue replay and citation controls](evidence/2026-11-29/house-speaker-rulings-replay.json) · [Hosted PAR-18 evidence](evidence/2026-12-02/local-hosting-par-18.json)

```sh
python3 -B scripts/house-speaker-rulings.py --output "<archive>/latest.json"
python3 -B scripts/house-speaker-rulings.py --verify-archive "<restored-archive>/latest.json"
python3 -B scripts/house-speaker-rulings.py --verify-archive "<restored-archive>/latest.json" \
  --citation-control "<restored-citations>/full-citation-coverage.json"
```

### Temporary worker employer compliance

Both official IRCC language pages reference the same compliance JSON. The collector archives all three originals and checks the fields used by each language view. The independent restore verified 1,564 findings. Parsed final-decision dates span June 30, 2016 to November 20, 2026. The published value `2/29/2019` has no normalized date. The publisher supplies no stable finding ID. Keep these register findings separate from LMIA assessments and qualify revisions, standing acquisition and D-08 serving. [Compliance replay](evidence/2026-11-29/temporary-worker-employer-compliance-replay.json)

```sh
python3 -B scripts/tfwp-employer-compliance.py --output "<archive>/latest.json"
python3 -B scripts/tfwp-employer-compliance.py --verify-archive "<restored-archive>/latest.json"
```

### CBSA D-memoranda

The consolidated English and French index pages link the full publisher JSON behind their paginated tables. The November 29 restore verified 398 shared IDs, 360 active and 38 cancelled in each language. Memo D1-2-1 is the document control. Preserve the differing date fields for D2-6-1, D20-1-5 and D23-1-1 and the 17 undated cancellations in each language. Unchanged replay yields zero changes. The controlled comparison reports publisher cancellation status and absence from the index separately. Full linked originals, past editions, a native schedule, and public serving have separate acceptance. [Official index](https://www.cbsa-asfc.gc.ca/publications/dm-md/d1-d23-eng.html) · [Verified catalogue replay](evidence/2026-11-29/cbsa-d-memoranda-replay.json)

```sh
python3 -B scripts/cbsa-d-memoranda.py --output <archive>/2026-11-29/latest.json
python3 -B scripts/cbsa-d-memoranda.py --verify-archive <restored-archive>/2026-11-29/latest.json
python3 -B scripts/cbsa-d-memoranda.py --compare-archive <restored-archive>/2026-11-29/latest.json --prior <older-archive>/latest.json
```

### Health Canada recalls and safety alerts

Acquire the official catalogue and both language exports. The November 29 local restore verified 34,446 English rows and 34,438 French rows, including archived alerts. A citation can point to the other language: at this cutoff 377 French rows cite an English alert page and 8 English rows cite a French one, and the publisher repeats the source-language title in both exports. Preserve the citation and its language verbatim. Do not build a paired URL by swapping the path segment, because 29,199 of 34,053 own-language pairs use different localized slugs. The French edition can still exist: five sampled Transport Canada recalls redirected from the English slug to the French one. The English export also carried eight publisher IDs absent from the French export, dated November 25 to 27 against a French cutoff of November 26, so recheck that asymmetry on the next acquisition instead of reading it as English-only publication. Preserve the publisher's archive flag and treat a missing edition as unobserved until there is evidence of withdrawal. Linked originals, standing qualification and serving remain separate checks. [Official catalogue](https://open.canada.ca/data/dataset/d38de914-c94c-429b-8ab1-8776c31643e3) · [Local restore](evidence/2026-11-29/health-and-fiscal-local-replay.json) · [Citation-language findings](evidence/2026-11-29/reg17-recall-citation-language.json)

```sh
python3 -B scripts/health-canada-recalls.py --output <archive>/latest.json
python3 -B services/publications/run.py --collection health-canada-recalls --verify-archive <archive>/latest.json
python3 -B scripts/health-canada-recalls.py --compare-archive <archive>/latest.json --prior <older-archive>/latest.json
```

### Health Canada Notices of Compliance

The weekly November 20 extract and nightly public API have separate cutoffs. Independent restore verified the seven weekly tables and both language APIs, including exact lookup for the lowest and newest stable notice IDs. The nightly inventory contains 38,429 notices and 78,794 product rows per language through November 26. It has 39 more notice IDs and 84 more product keys than the extract. Shared notice dates and status flags agree. Exact bilingual lookups confirm the nightly DIN for the one conflicting product. All nightly update-date fields carry a placeholder. Use dated snapshots to observe changes. The partial French response control preserved the preceding verified archive. Earlier listings, linked PDFs, veterinary backfill, related guidance and pesticide publications, native cadence and D-08 serving require separate evidence. [Notice of Compliance replay](evidence/2026-11-29/health-canada-notices-of-compliance-replay.json)

```sh
python3 -B scripts/health-canada-notices-of-compliance.py --output "<archive>/latest.json"
python3 -B scripts/health-canada-notices-of-compliance.py --verify-archive "<restored-archive>/latest.json"
```

### Transportation safety publications

The local collector archives the aviation CKAN package and both language editions of TSB rail report R19W0002 and Gazette registration SOR/2026-141. Government Publications provides the report PDFs from the public archive notice. Replay verifies the original report identifier and recommendation pages and the Gazette's explicit citation to R22-05. Both cited Board assessment pages and both September aviation originals returned HTTP 403. The catalogue's nine months per language represent advertised editions. Keep report, regulation, response and assessment evidence distinct and apply D-08 before qualifying hosted use. [Transportation safety replay](evidence/2026-11-29/transportation-safety-sources-replay.json)

```sh
python3 -B scripts/transportation-safety-sources.py --output "<archive>/latest.json"
python3 -B scripts/transportation-safety-sources.py --verify-archive "<restored-archive>/latest.json"
```

### Finance Canada Fiscal Monitor

The 2026 operator archives each bilingual HTML report from Finance Canada's publication catalogue and all data bundles listed for those issues by the Open Government Portal. The November 29 restore verified eight issues per language and seven bundles. April and May share one published issue. The September HTML includes numbered tables. The catalogue did not list its bundle at this observation. Linked PDFs, other years, departmental publications and the standing run have separate acceptance. [Finance Canada issue index](https://www.canada.ca/en/department-finance/services/publications/fiscal-monitor.html) · [Official data package](https://open.canada.ca/data/en/dataset/f5f4327b-2a09-484a-a518-64ca26405386) · [Local restore](evidence/2026-11-29/health-and-fiscal-local-replay.json)

```sh
python3 -B scripts/fiscal-monitor.py --output <archive>/latest.json
python3 -B services/publications/run.py --collection fiscal-monitor --verify-archive <archive>/latest.json
```

The November 29 outcome replay verified 12 recent explicit HTML reports per language from the pinned November 25 catalogue. The collector accepts the report title variants observed on these official pages. It recovered 20 earlier validation rejections and replayed the restored archive with zero requests. Use the pinned catalogue and exact selection in the receipt. Other titles, PDFs, earlier reports and standing and serving qualification remain open. [Outcome replay](evidence/2026-11-29/consultation-outcomes-recent-replay.json)

### Canada Gazette regulatory lifecycle

The Volume 160 replay covers all 23 regular issues and one separately numbered extra through November 18, 2026. It verified 234 SOR registrations, 61 SI registrations and 27 bilingual proposal links. Preserve both the June 8 extra and the June 17 regular republication of SI/2026-29 under one registration identity. For five proposal links the actual Part I editions resolve discrepant dates or missing wording in Part II. Keep the original text and use the verified Part I date. The PDFs establish October 21 for SOR/2026-204 and preserve the October 7 HTML date as a discrepancy. [Part II replay](evidence/2026-11-29/gazette-regulatory-lifecycle-2026-part-two-replay.json)

The local operator verifies each regular Part II issue against both annual indexes. Where the catalogue and issue HTML disagree, it verifies the issue date and registration roles from the publisher's shared PDF using `pdftotext`. The operator retains the printed commencement clauses and original index URLs. It matches proposals against the official Part I indexes and articles. Run each issue into a separate directory and use one statutory instrument archive per year. [Local replay](evidence/2026-11-29/gazette-regulatory-lifecycle-replay.json)

The 2023–2025 restore verified all 79 regular issues, nine numbered extras and one supplement. Seven regulations retain the original extra or supplement and the later regular-issue reference. The June 2023 erratum changes the registration date for SI/2023-15 from May 12 to May 17. Both dates remain cited. The January 2024 English notice identifies the SOR/2023-240 erratum as French-only. [2023–2025 baseline](evidence/2026-11-29/gazette-regulatory-lifecycle-2023-2025-replay.json)

The Volume 156 restore verifies all 26 regular issues and five extras, 300 SOR and 45 SI registrations per language, and 33 proposal links. Use `--reconcile-proposals` to check a one-sided cited date against both titles, or verify an original proposal linked in the publication wording of both final editions. The follow-up recovered 30 links in 2023–2025 and 13 in 2022. If the refresh loses a previously qualified link, the issue pointer retains its last verified archive. Use the ledger for 43 remaining explicit 2022–2025 references. Qualify standing acquisition and authenticated corrections, withdrawals and serving under D-08. [Volume 156 and proposal replay](evidence/2026-11-29/gazette-regulatory-lifecycle-volume156-and-proposal-replay.json)

```sh
python3 -B scripts/gazette-regulatory-lifecycle.py --issue 2026-11-18 --output <archive>/2026-11-18/latest.json
python3 -B scripts/gazette-regulatory-lifecycle.py --issue 2023-01-04 --reconcile-proposals --output <archive>/2023-01-04/latest.json
python3 -B scripts/gazette-regulatory-lifecycle.py --verify-archive <archive>/2026-11-18/latest.json
python3 -B scripts/gazette-regulatory-lifecycle.py --verify-year "<archive>/2026-verified-proposals" \
  --catalogue-issue "<archive>/2026-verified-proposals/2026-10-21/latest.json"
python3 -B scripts/gazette-regulatory-lifecycle.py --statutory-year 2026 --output "<archive>/2026-statutory-instruments/latest.json"
python3 -B scripts/gazette-regulatory-lifecycle.py --verify-archive "<archive>/2026-statutory-instruments/latest.json"
python3 -B scripts/gazette-regulatory-lifecycle.py --verify-year "<restored-archive>/2025" \
  --catalogue-issue "<restored-archive>/2025/2025-01-01/latest.json"
python3 -B scripts/gazette-regulatory-lifecycle.py --verify-archive "<restored-statutory-archive>/2025/latest.json"
```

### Appropriation Acts and Estimates votes

The November 29 local restore verifies 127 appropriation Acts and assent dates in 1998–2026. The registry joins the Justice reference tables to 66 Gazette Part III source PDFs and four bilingual Justice originals for 2026. The official chapters resolve three differences in the French reference table. The Treasury Board index supplies 92 title pairs and 71 scoped bill links. Preserve the pinned Gazette year manifests and referenced objects alongside the registry archive. `pdftotext` is required for the replay. [Acts and votes replay](evidence/2026-11-29/fin03-appropriation-and-estimates-replay.json)

Replay the Treasury Board HTML and CSV archive for the current year and any selected historical fiscal year. The vote replay checks section 2 and the schedules of four 2026 Acts. It keeps the interim and remaining statutory totals and the gross Main schedule amounts in separate fields. Supplementary Estimates (B) has 108 proposed votes per language at the scoped Justice cutoff. Recheck the annual catalogue before assigning an enacted chapter. Qualify historical schedules, standalone standing archival and serving under D-08.

```sh
python3 -B scripts/treasury-estimates.py --fiscal-year 2025-26 --output <archive>/estimates-2025/latest.json
python3 -B scripts/federal-appropriation-acts.py --verify-archive <restore>/registry/latest.json \
  --gazette-root <restore>/gazette --latest-justice-archive <restore>/justice-2026/latest.json
python3 -B scripts/federal-appropriation-votes.py \
  --justice-archive <archive>/justice-2026/latest.json \
  --estimates-archive <archive>/estimates-2026/latest.json \
  --estimates-archive <archive>/estimates-2025/latest.json \
  --output <archive>/votes/latest.json
python3 -B scripts/federal-appropriation-votes.py --verify-archive <restore>/votes/latest.json
```

### Governor General special warrants

The 2025–26 local archive reconciles the two Privy Council orders and four Gazette notices with the Treasury Board statement in both languages. Each warrant has 129 departmental rows per language. Both versions of Appropriation Act No. 1, section 2(a), explicitly cite the orders. The verifier also replays the original six-source observation. [2025–26 restore receipt](evidence/2026-11-29/fin03-warrant-authority-replay.json)

Run the historical mode into a separate archive. It restores all three report pairs listed in the Government Publications catalogues. The two 2011–12 warrants total $24,535,522,230 and verify 132 and 129 departmental rows per language. S.C. 2011, c. 18, section 2.1 confirms them. The seven 2000–01 and 2005–07 amounts reconcile to the bilingual notices and reports. Separate reads of S.C. 2001, c. 1, section 3 and S.C. 2006, c. 2, sections 2.1 and 2.2 confirm the exact references. Earlier departmental schedules and direct Privy Council order files remain open. [Historical restore receipt](evidence/2026-11-29/fin03-historical-warrants-replay.json)

```sh
python3 -B scripts/special-warrants.py --output <archive>/latest.json
python3 -B scripts/special-warrants.py --verify-archive <archive>/latest.json
python3 -B scripts/special-warrants.py --historical --output <historical-archive>/latest.json
python3 -B scripts/special-warrants.py --verify-archive <restored-historical-archive>/latest.json
```

### Bill C-5 amendment records

Use the local operator to reconcile the C-5 TRAN report and Minutes, bilingual House Notice Paper, House Journal and Senate Journal. The House parser attributes an applied vote to the preceding recorded division. The Senate parser follows a pending amendment when debate resumes. The November 29 live House Journal control redirected to a publisher error page, and other retries timed out. The verified local edition rearchives the November 28 official captures and reads all nine originals on replay. Broader bill discovery, fresh acquisition and serving remain separate checks. [Source trace](evidence/2026-11-28/c5-amendment-trace.md) · [Archive replay](evidence/2026-11-29/c5-amendment-archive-replay.json)

```sh
python3 -B scripts/c5-amendments.py --output <archive>/latest.json
python3 -B scripts/c5-amendments.py --verify-archive <archive>/latest.json
```

To rearchive previously acquired originals, use `--source-dir <publisher-captures>` with `--output`. The operator's `CAPTURE_NAMES` lists the expected file names. Each capture is checked against the official sitting, report or amendment relationships during replay.

### Historical LEGISinfo catalogues and bill decisions

Both LEGISinfo selectors list the same 20 sessions, from 35-1 through 45-1. The dated local archive verifies each session’s two HTML listings and two JSON exports. The counts reconcile to 7,161 records per language. Preserve publisher suffixes such as the separate 37-2 bills `C-10A` and `C-10B`. A simulated French export missing one 44-1 record preserved the complete catalogue. The local Worker verified all 20 coverage counts, bilingual exact lookup and revision-pinned pagination. Qualify version originals, stages, chamber messages, native acquisition and reviewed D-08 serving separately. [Catalogue and local serving replay](evidence/2026-11-29/legisinfo-20-session-catalogue-replay.json)

```sh
python3 -B scripts/parliament-bills.py --session 44-1 --gzip-sources --output <sessions>/44-1/latest.json
python3 -B scripts/parliament-bills.py --verify-archive <restored-session>/latest.json
bun scripts/materialize-parliament.ts <local-sqlite> <sessions>/*/latest.json
CIVICSIGNAL_BILL_HISTORY_SQLITE=<local-sqlite> bun run test test/endpoints.test.ts -t 'serves the bilingual LEGISinfo catalogue'
```

The 44-1 decision replay used the published bill code in each House XML export and the related-bill link on each Senate vote page. It links 461 House divisions and 111 Senate votes per language to the Journals and LEGISinfo. Forty-six bills have verified decisions in both chambers. For Senate vote `624639`, both related-bill URLs use the 42-1 C-48 ID `8936657`. The matched Journal motion names the 44-1 bill and exact title in both languages, confirming ID `12426046`. The replay preserves both IDs and citations. The initial receipt also identified 23 procedural subjects per language. The [procedural vote archive](#procedural-bill-motions-and-house-roll-calls) supplies the subsequent motion checks. [Decision and publisher-link replay](evidence/2026-11-29/parliament-44-1-bill-decision-links-replay.json)

```sh
python3 -B scripts/parliament-bill-decision-links.py \
  --bills <restored-bills>/latest.json --house-votes <restored-house-votes>/latest.json \
  --house-journals <house-journal-vote-joins>.json --senate-votes <restored-senate-votes>/latest.json \
  --senate-rolls <restored-indexed-senate-roll-calls>/latest.json \
  --senate-journals docs/evidence/2026-11-29/senate-44-1-journals-and-roll-calls-replay.json \
  --senate-journal-archive <restored-senate-journals>/latest.json --output <replayed-links>.json
```

The 44-1 details replay covers all 46 bills with recorded decisions in both chambers and five additional bills identified by the procedural subjects. The 526 publisher sources confirm 161 version pairs, 554 stage events and 47 inter-chamber activity records. All 11 events labelled as transmissions matched a bilingual Senate Journal order to send or a recorded receipt. For C-11, retain the Commons extract dated March 30 and the Senate Journal receipt dated April 18. The other 361 bill details in 44-1, earlier originals and reviewed hosted serving remain open. [Selected original details and message replay](evidence/2026-11-29/legisinfo-44-1-51-bill-details-replay.json)

```sh
python3 -B scripts/parliament-bill-details.py --session 44-1 --bill C-11 --gzip-sources --output <details>/c-11/latest.json
python3 -B scripts/parliament-bill-details.py --verify-archive <restored-details>/c-11/latest.json
```

### Procedural bill motions and House roll calls

The 44-1 replay verified 22 House and one Senate procedure-related bill motions per language. House detail pages supplied the classified motion text and exact Journal anchor. Each of the eight amendments to a government business order links to its parent order division. Senate Journal issue 177 confirms the C-62 amendment to government motion 152 and its defeated outcome. The 22 House detail pairs verified 7,088 member positions per language against both official rosters and published tallies. Replacing one French detail with the English edition preserved the last verified archive. The isolated local Worker checked authenticated coverage and exact member position lookup. The later [full House replay](#complete-house-roll-calls-for-session-44-1) reproduced these 22 rosters exactly. [Procedural motion and roster replay](evidence/2026-11-29/parliament-44-1-procedural-votes-replay.json)

```sh
python3 -B scripts/parliament-procedural-votes.py \
  --bills <restored-bills>/latest.json \
  --decision-receipt docs/evidence/2026-11-29/parliament-44-1-bill-decision-links-replay.json \
  --house-votes <restored-house-votes>/latest.json --house-matches <house-journal-vote-joins>.json \
  --senate-receipt docs/evidence/2026-11-29/senate-44-1-journals-and-roll-calls-replay.json \
  --senate-journals <restored-senate-journals>/latest.json --verify-archive <restored-procedural>/latest.json
```

Use `--captures <root>` and `--output <new-procedural>/latest.json` to rebuild from the official compressed House detail pages recorded in the acquisition report. Run the `serves the scoped bilingual 44-1 procedural roll calls` Worker test with `CIVICSIGNAL_PROCEDURAL_ROLL_CALLS_SQLITE` pointing to the SQLite preview named in the receipt.

### House historical Journals and recorded divisions

The detached 44-1 restore verified the House calendar and all 816 Journal editions, with 408 per language, including 17 lettered issues. Both official XML exports and both session-filtered HTML listings agree on 928 divisions per language. The comparison verified every vote number, exact Journal citation, yea count and nay count. Both XML exports give after-midnight timestamps on June 22 for votes 407 and 408, and the Journals identify June 21 as the date sitting 218 began. Preserve both dates. A simulated missing French edition preserved the last complete archive. [House acquisition, reconciliation and recovery receipt](evidence/2026-11-29/house-44-1-journals-and-divisions-replay.json)

```sh
python3 -B scripts/parliament-votes.py --session 44-1 --output <votes>/latest.json
python3 -B scripts/parliament-house-journals.py --session 44-1 --gzip-sources --output <journals>/latest.json
python3 -B scripts/parliament-votes.py --verify-archive <restored-votes>/latest.json
python3 -B scripts/parliament-house-journals.py --verify-archive <restored-journals>/latest.json \
  --compare-votes <restored-votes>/latest.json
bun scripts/materialize-parliament.ts <local-sqlite> <restored-journals>/latest.json <restored-votes>/latest.json
CIVICSIGNAL_HOUSE_HISTORY_SQLITE=<local-sqlite> bun run test test/endpoints.test.ts -t 'serves the archived 44-1 House divisions'
```

Repeating the local build retained both catalogue revisions. The local Worker verifies coverage, exact vote lookup, scoped Journal passages and revision-pinned pagination in both languages. Earlier sessions and reviewed historical hosting remain open.

### Complete House roll calls for session 44-1

The November 29 detached restore verified all 1,856 House detail pages against the pinned 928-division catalogue. Each language contains 296,291 named positions across 348 distinct members. Every pair reconciled official member IDs, positions and published tallies. Replacing the French division 1 page with the English edition preserved the complete publication. The confirmed local 44-1 SQLite preview serves all seven parliamentary collections with authenticated coverage, exact member lookup and revision-pinned pagination. Rebuilding the House roll-call index preserved its revision. Earlier sessions and the reviewed historical Cloudflare scope remain open. [Full acquisition, replay and Worker receipt](evidence/2026-11-29/house-44-1-full-roll-calls-replay.json)

```sh
python3 -B scripts/parliament-roll-calls.py --votes <votes>/latest.json \
  --captures <publisher-captures> --output <roll-calls>/latest.json
python3 -B scripts/parliament-roll-calls.py --votes <restored-votes>/latest.json \
  --verify-archive <restored-roll-calls>/latest.json
CIVICSIGNAL_PARLIAMENT_44_1_SQLITE=<local-sqlite> bun run test test/endpoints.test.ts \
  -t 'serves all seven archived parliamentary collections for session 44-1'
```

The capture root uses `en/<division>.html.gz` and `fr/<division>.html.gz`. Use the exact edition URLs in the acquisition report. The manifest binds the parent vote catalogue by SHA-256 and records all compressed source objects. The SQLite path and source closure are in the dated receipt.

### Historical session 43-2

The detached restore verified 131 House Journals, 185 House divisions, 56 Senate Journals and 36 Senate standing votes per language. All 442 bilingual detail pages reconcile to the official tallies, with 59,813 House member positions and 2,680 Senate positions per language. House division 102 occurred at 01:52 on April 29, 2021, during sitting 90, which the Journals date April 28. Preserve both dates. The June 29 control matches all three Senate votes in both languages. A wrong-language Senate detail preserved the last complete archive. [Session 43-2 replay](evidence/2026-11-29/parliament-43-2-journals-and-roll-calls-replay.json)

```sh
python3 -B scripts/parliament-house-journals.py --session 43-2 --gzip-sources --output <archive>/house-journals/latest.json
python3 -B scripts/parliament-senate-votes.py --verify-archive <restored-senate-votes>/latest.json
python3 -B scripts/reconcile-parliament-senate-journals.py --journals <restored-senate-journals>/latest.json \
  --votes <restored-senate-votes>/latest.json --cutoff 2021-06-29 --positive-control 2021-06-29 --emit-citations
CIVICSIGNAL_PARLIAMENT_43_2_SQLITE=<local-sqlite> bun run test test/endpoints.test.ts \
  -t 'serves all seven archived parliamentary collections for session 43-2'
```

The authenticated local preview checked coverage for all seven collections. The reproduced structural links cover 108 House and 24 Senate decisions per language, including eight bills with decisions in both chambers. House division 177 follows Government Business No. 9 on C-12 and retains its original motion and Journal citation. The eight selected bill-detail restores verified 29 publication pairs, 89 stage events and three C-7 transmissions. The Senate Journals record the House's March 11 message on March 15 and the adopted March 17 reply on vote `555864`. The receipt records archive paths and publisher citations for each check. The other 193 bill details in 43-2, earlier chamber sessions and reviewed historical hosting remain open. [Session 43-2 replay](evidence/2026-11-29/parliament-43-2-journals-and-roll-calls-replay.json)

### Historical session 43-1

Detached restores verified 249 source objects, including 60 House Journals, 26 House divisions, 29 Senate Journals and five Senate votes per language. The roster totals are 6,252 House positions and 297 Senate positions per language. Each division matched a unique Journal citation. The archived XML links four House divisions to two bills. The authenticated local Worker checked all seven collections, including the 86-bill catalogue. Replaying the materialization changed none of them. A French roll-call refresh given the English source preserved the last verified manifest. [Session 43-1 replay](evidence/2026-11-29/parliament-43-1-journals-and-roll-calls-replay.json)

Use the same operators as for 43-2 with `43-1` and the archive paths in the receipt. For the Senate tally check use `--cutoff 2020-07-27 --positive-control 2020-06-18`. Set `CIVICSIGNAL_PARLIAMENT_43_1_SQLITE` to the verified local database for the seven-collection Worker test. Verify native acquisition and authenticated hosted serving within the reviewed historical scope separately.

### Earlier parliamentary publication inventories

The 42-1 through 35-1 replay covers 16 official House calendars and 15 bilingual Senate Journal indexes. Nine House XML exports match their respective HTML listings and bilingual division identities. Both modern House listings return 404 from 37-3 through 35-1, with matching empty XML exports. The modern Senate vote indexes list 197 votes per language in 42-1 and have no published rows for the preceding 15 sessions. Both 35-1 Senate Journal calendars explicitly report unavailable documents. Retain these as source-specific gaps and check alternate official holdings before inferring historical coverage. [Earlier inventory replay](evidence/2026-11-29/parliament-earlier-publication-inventories.json)

The archived Senate issue dates include the 1990s. Both English 38-1 routes for issue 4 resolve to the October 7 edition, which matches the one French edition on October 7. The October 8 French route returns an empty document shell. Keep the October 7 citation and preserve the alternate captures in the receipt. Use the detached vote archives to advance original acquisition and derive votes from official Journals where the modern catalogue is empty.

The Library of Parliament archive lists two bilingual 35-1 Senate Journal volumes with 1,600 scans. Four official scan samples replayed. The 35-1 House sitting 69 originals confirm the 35-1 proceedings layout that needs its own parsing check. [35-1 Journal source checks](evidence/2026-11-29/parliament-legacy-journal-source-controls.json)

The 41-2 Senate restore verified 162 Journals and 87 named Journal roll calls per language, with 6,065 positions in each language. Seven HTML pages have stale document titles. The proceedings headings and original PDFs verify the correct issue and date. The French HTML omits one vote each from issues 148 and 153. The original bilingual PDF pages verify their full named positions and retain exact page citations. The dated receipt records the offline verifier and authenticated Worker commands. [41-2 Senate replay](evidence/2026-11-29/senate-41-2-journals-and-derived-roll-calls-replay.json)

### Historical session 42-1

The detached replay verified 1,379 House and 197 Senate named roll calls per language. The Senate names and tallies reconcile to all 308 indexed Journals. The House identified all 1,379 votes in the 460 Journals. Five aggregate tallies differ between official sources. Journal names and printed totals recovered eight House rosters. The latest authenticated local preview returns a citation to sitting 317 and 306 named positions for division 871. Its modern detail page reports a tie and has no named roster. Keep the two source observations in the ledger. [42-1 archive and Worker checks](evidence/2026-11-29/parliament-42-1-journals-and-roll-calls-replay.json)

```sh
python3 -B scripts/parliament-roll-calls.py --votes <restored-votes>/latest.json \
  --house-journals <restored-journals>/latest.json --verify-archive <restored-roll-calls>/latest.json
CIVICSIGNAL_PARLIAMENT_42_1_SQLITE=<local-sqlite> bun run test test/endpoints.test.ts \
  -t 'serves all seven archived parliamentary collections for session 42-1'
```

Keep the verified Journal archive with the roster archive for replay. The roster manifest binds the Journal manifest hash and lists the eight recovered divisions. Keep the printed member names, leaving profile IDs unset until they can be verified. A wrong-language detail refresh preserved the last verified manifest. Materializing all seven collections again produced no changes.

Detached source replays verified structural bill links for 559 House and 171 Senate divisions per language. Forty-one bills have recorded decisions in both chambers. The replay joins the original XML bill codes, Senate detail links and Journal citations. The House tally discrepancies remain recorded separately. [Decision link replay](evidence/2026-11-29/parliament-42-1-journals-and-roll-calls-replay.json)

### Historical session 41-2

The House restore verifies 240 Journals, 467 vote catalogue records and 467 named roll calls with 123,356 member positions per language. All 467 division links match the Journals. The House Journals print 175 and 274 yeas for divisions 2 and 325. The vote catalogue and named rosters give 171 and 273. The combined authenticated preview also includes the 162 Senate Journals and 87 Journal-derived roll calls per language. [41-2 House replay](evidence/2026-11-29/house-41-2-journals-and-roll-calls-replay.json) · [41-2 Senate replay](evidence/2026-11-29/senate-41-2-journals-and-derived-roll-calls-replay.json)

```sh
python3 -B scripts/parliament-house-journals.py --verify-archive <restored-journals>/latest.json \
  --compare-votes <restored-votes>/latest.json --report-tally-differences
CIVICSIGNAL_SENATE_41_2_SQLITE=<local-sqlite> bun run test test/endpoints.test.ts \
  -t 'serves the restored 41-2 House and Senate collections'
```

### Senate historical Journals and roll calls

The Senate 44-1 archive contains 250 Journals and 130 indexed standing votes in each language. All indexed tallies match one Journal block on the same date. The member pages replay 260 indexed editions. The Journals add the November 6, 2024 roll call `j236-1`, with 22 yeas, 37 nays and four abstentions. Both Journal editions verify the positions of all 63 named members. The supplemented archive contains 131 roll calls per language. The collector skips the live latest-issue link in the older calendar’s navigation and still validates each listed issue against its session. [44-1 Senate replay](evidence/2026-11-29/senate-44-1-journals-and-roll-calls-replay.json)

```sh
python3 -B scripts/parliament-senate-journals.py --session 44-1 --gzip-sources --output <archive>/journals/latest.json
python3 -B scripts/parliament-senate-journals.py --verify-archive <restored-journals>/latest.json
python3 -B scripts/parliament-senate-votes.py --session 44-1 --output <archive>/votes/latest.json
python3 -B scripts/parliament-roll-calls.py --votes <archive>/votes/latest.json --output <archive>/roll-calls/latest.json
python3 -B scripts/parliament-journal-roll-calls.py --journals <archive>/journals/latest.json \
  --votes <archive>/votes/latest.json --roll-calls <archive>/roll-calls/latest.json \
  --control-date 2024-12-17 --output <archive>/roll-calls/supplemented.json
```

### Senate written-question tablings

The existing sessional-paper operator can replay numbered written-question responses from a retained Senate Journals inventory. It keeps separate sessional-paper IDs when the Senate files multiple responses to one question. The November 29 replay reproduced 63 bilingual tablings for 53 questions after rechecking 105 Journal editions per language. The source entries in this window cite their sessional papers and contain no links to the answer originals. Check the original Order Paper notices, reply documents and attachments separately. [Tabling replay](evidence/2026-11-29/senate-written-question-tablings.json)

```sh
python3 -B scripts/parliament-sessional-papers.py --senate-responses \
  --senate-journals <archive>/senate-journals.json --session 45-1 \
  --output <archive>/senate-written-question-responses.json
```

### Canada Treaty Information register

Load the public result page and submit its Show More Treaties form in the same session. Compare distinct detail IDs and the reported count. The latest English and French forms both returned HTTP 500. The earlier French control reached 100 once. The local replay verifies the first 50 details per language and all 20 historical index PDFs from the two official catalogues. The 1991 Government Publications catalogue links a 50-page PDF. Its route can return an archive notice. The refresh rejects the notice and preserves the restored original. The bounded detail archive contains metadata and published reference fields. Qualify true register pagination, treaty texts, reservations and standing operation separately. Use `pdfinfo` to verify historical PDF structure. [Replay and route evidence](evidence/2026-11-29/canada-treaty-register-replay.json)

```sh
python3 -B scripts/canada-treaty-register.py --output "<archive>/latest.json"
python3 -B scripts/canada-treaty-register.py --verify-archive "<restored-archive>/latest.json"
```

## Policy-file source verification

- **Senate business status.** Run `python3 -B scripts/parliament-business-status.py --chamber senate --output <archive>/latest.json`. In an independent restored workspace run `python3 -B services/publications/run.py --collection parliament-business-status --verify-archive <restored-archive>/latest.json`. Private staging version 22 acquired and independently replayed 103 current bill IDs in each language, including S-1001. The collector also replays the earlier 102-ID archive. Preserve the version 2 reader for a container backout. Verify the native 14:30 UTC workflow and keep its receipt. [Current repair and historical restore](evidence/2026-11-29/senate-progress-history-replay.json)
- **Historical Senate status.** Run `python3 -B scripts/senate-progress-history.py --output <archive>/latest.json`, then `python3 -B scripts/senate-progress-history.py --verify-archive <restored-archive>/latest.json`. The November 29 restore verified 19 Senate editions and 1,756 bill rows per language, two publisher absence notices for 35-1, and 20 LEGISinfo inventories. Compare stage dates in UTC and retain the original LEGISinfo timestamp and the printed Senate cell. The bilingual enacted statutes and Journals resolve four current cases. Use the per-session comparisons to qualify remaining historical stage claims. [Historical replay and controls](evidence/2026-11-29/senate-progress-history-replay.json)
- **Consultation outcomes.** Run `python3 -B scripts/consultation-outcomes.py --catalogue <catalogue.sqlite> --observed-at <catalogue-observation> --consultation-id tbs-sct_C-011124 --store <archive>/outcomes.sqlite --objects <archive>/objects --archive-root <archive>`. Replay verified two saved HTML editions with zero requests and cited the 29 organizations named in each edition and the report's account of how it used the input. The earlier requests timed out. The shared crawler identifier recovered both official HTML originals on November 29 UTC. Replay made zero requests. The earlier catalogue PDF links returned an archive notice. [Bilingual recovery](evidence/2026-11-29/pipeline-first-pass-opening.json) The separate `consultation-submissions` Cloudflare archive verified the corresponding Treasury Board CKAN package and all 68 listed files. A fresh hosted route for the outcome report remains open. [English outcome](https://www.canada.ca/en/government/system/laws/developing-improving-federal-regulations/regulatory-evaluation-results/what-we-heard-report-consultation-on-the-annual-regulatory-modernization-bill.html) · [Hosted submission archive](evidence/2026-11-28/additional-public-source-intakes-cloudflare.json)
- **Funding decisions.** Run `python3 -B scripts/funding-decision-trace.py --funding-inventory data/corpus/funding/nserc.json --record-id nserc-applied-research-and-development-grants --grant-root data/corpus/federal-bulk`. Pass `--cci-results-report <saved-official-html>` to verify the historical report against its pinned hash. The English trace linked the retained program terms to NSERC's reported $24.1 million in 2020–21 program investment. The retained award data has no shared program identifier for this program. The replay reports individual awards only when it can establish a publisher-scoped program identifier and agency match. [NSERC historical results](https://nserc-crsng.canada.ca/en/book/export/html/2127)
- **ARTI roster and awards.** Run `python3 -B scripts/nserc-review-committees.py --output <archive>/latest.json` and `python3 -B scripts/nserc-arti-award-trace.py --output <archive>/latest.json` in separate workspaces. Replace `--output` with `--verify-archive` to replay each archive. Local verification used six official originals for the rosters and guidance and eleven for the award trace. The verified 2023 competition query contains 54 public award IDs totaling $9,391,591. The separate 2024 competition query listed 31 awards. [ARTI program guide](https://nserc-crsng.canada.ca/en/funding-opportunity/applied-research-tools-and-instruments-grants) · [NSERC awards catalogue](https://nserc-crsng.canada.ca/en/awards-database)
- **CCI reviewer rosters and policies.** Run `python3 -B scripts/nserc-cci-review-rosters.py --output <archive>/latest.json`, then use `--verify-archive <restored-archive>/latest.json` from a separate copy. The November 29 restore verifies reciprocal language links, declared competition years, six rosters, 108 person-role records per language and the current membership, conflict-of-interest and appeals policies. Preserve the separate Technology Access Centres stages and the blank Social Innovation Fund affiliation. [Roster and policy evidence](evidence/2026-11-29/nserc-cci-competition-coverage-replay.json)
- **Complete published ARTI award IDs.** Run `python3 -B scripts/nserc-arti-awards-inventory.py --output <archive>/latest.json` and independently replay with `--verify-archive <restored-archive>/latest.json`. The unbounded search advertises a ten-page limit. The fiscal filters reconcile all 410 IDs with both official CSVs. An extra page advertised for fiscal 2024–25 returns no results after the 25th verified row. Both detail pages for award 821172 supply competition year 2024 and fiscal year 2025–26. Keep the reported 31 search hits separate from the 32 detail-reconciled awards for the 2024 competition. Qualify the broader scope under D-08. [Award reconciliation and controls](evidence/2026-11-29/nserc-cci-competition-coverage-replay.json)
- **CIHR fiscal investment workbooks.** Run `python3 -B scripts/cihr-investment-workbooks.py --output <archive>/latest.json`. Use `--verify-archive <restored-archive>/latest.json --funding-reference 203680_1` on a separate copy to verify the archive and return the exact worksheet rows for that reference. The November 29 restore verified the catalogue, bilingual dictionary and 27 workbooks. The current Q2 workbook runs through September 30, 2026 and leaves all 7,136 fiscal-year payment cells blank. Preserve the publisher's separate investment and decision dates and keep the quarter and worksheet citation with each row. [Workbook and decision checks](evidence/2026-11-29/agency-award-source-replay.json)
- **SSHRC Connection Grants recipients.** Run `python3 -B scripts/sshrc-connection-awards.py --output <archive>/latest.json`, then `--verify-archive <restored-archive>/latest.json` on a separate copy. The November 29 restore verified all 34 linked editions in each language. The August 2017 French index points to a not-found page. The publisher's shared French 2017 edition supplies the exact August fragment and all 46 rows. The receipt pins the unequal November 2017 and November 2023 counts, the blank French title and four irregular funding strings. Verify D-08 scope, native acquisition and authenticated serving before adding either agency collection to hosted coverage. [Edition replay and failure controls](evidence/2026-11-29/agency-award-source-replay.json)

## Cloudflare Library of Parliament summary archive

`civicsignal-stage-library-summaries` refreshes 45-1 at 13:30 UTC on Saturdays. Its private Linux container fetches the reconciled LEGISinfo bills and the Library's published bilingual catalogue. It archives each listed PDF, verifies the printed bill and edition, and records both the catalogue and cover dates when the Library's detail page corroborates a difference. The archive and receipts stay private. [Scheduled qualification](evidence/2026-11-27/library-summaries-cloudflare.json)

Read `weekly/library-summaries/runs/<instanceId>.json` in `civicsignal-stage-weekly`. The receipt pins the report and workspace. `latest-attempt.json` records a degraded run, and `latest-complete.json` advances only after every listed edition verifies. For a degraded document run, the report links the archived workspace with the individual failure dispositions. To verify an independent R2 restore, run `python3 -B services/library-summaries/run.py --verify-archive <restored-root>/archive` and compare its inventory and source counts to the dated report.

## Cloudflare Senate committee directory

`civicsignal-stage-committee-senate` refreshes the 45-1 directory at 17:30 UTC on Saturdays. It archives both published language pages, requires their committee code sets to agree, and reconstructs the directory from the original bytes before publishing its receipt under `weekly/committee-senate/`. The scope is the directory. The full weekly corpus still runs on the Mac until both chambers' publication coverage can be reconciled and checked through the hosted API. [Scheduled qualification](evidence/2026-11-27/committee-senate-cloudflare.json)

For an independent restore run `python3 -B services/committee-senate/run.py --verify-directory <restored-root>/archive/directory` and compare the catalogue digest and source references to the R2 report. A new private prefix for either Workflow can use `python3 -B scripts/bootstrap-weekly-empty.py <service-name> <new-output-dir>` to produce the initial object paths and files. Upload the chunk and manifest before `bootstrap.json` and verify the remote bytes.

## Cloudflare chamber agenda archive

The private `civicsignal-stage-chamber-agenda` Workflow collects 45-1 agenda originals and verifies both languages. The House run compares the two latest aliases, archives the numbered Order and Notice Paper and its linked sections, and verifies projected business as a separate edition. The Senate run reconciles both indexes, archives the two latest issues and their PDFs, and compares numbered notices when the issues are consecutive. [Coverage and remaining intake work](PLAN.md#upcoming-chamber-business)

House and Senate each use their own `weekly/chamber-agenda-<chamber>/` prefix in `civicsignal-stage-weekly`. Prepare an empty archive with `python3 -B scripts/bootstrap-weekly-empty.py chamber-agenda-<chamber> <new-output-dir>`. Upload and read back the chunk and manifest before writing the bootstrap reference. A failed or older acquisition leaves that chamber's last complete archive in place. Read `latest-attempt.json` for its dated result, and `latest-complete.json` for the verified workspace.

The initial staging calendar checks before weekday sittings at 12:15 UTC Monday through Friday and in the Toronto evening at 01:00 UTC Monday through Saturday. The first qualification trigger delivered both chambers. Senate published, and House retained its earlier verified archive after a read timeout. The follow-up image added bounded retries for transient House errors. On November 28 both chambers published from a native occurrence and independent readback reproduced both normalized comparisons. The temporary trigger was removed. The first standing occurrence is November 30 at 01:00 UTC. Authenticated API citation checks remain pending. [Scheduled and structured readback](evidence/2026-11-27/chamber-agenda-cloudflare.json)

In the Workflow payload, `chamber` is `house` or `senate` and `scheduledTime` is the occurrence timestamp in epoch milliseconds. The instance name is `chamber-agenda-<chamber>-<scheduledTime>`. After restoring the receipt's workspace and verifying its R2 chunk hashes, run `python3 -B services/chamber-agenda/run.py --chamber <chamber> --verify-archive <restored-root>/archive` and compare counts, latest edition and inventory hash to the report.

```sh
chamber=house
scheduled_time=$(node -p 'Date.now()')
instance="chamber-agenda-$chamber-$scheduled_time"
body=$(jq -cn --arg id "$instance" --arg chamber "$chamber" --argjson time "$scheduled_time" \
  '{instance_id:$id, params:{chamber:$chamber, scheduledTime:$time}}')
cf workflows instances create civicsignal-stage-chamber-agenda --body "$body"
cf workflows instances get "$instance" --workflow-name civicsignal-stage-chamber-agenda
```

## Offline committee replay on Cloudflare

The private `civicsignal-stage-committee-replay` Workflow rebuilds the 45-1 SQLite preview from the pinned originals in R2. Run `python3 -B scripts/bootstrap-committee-replay.py` once to upload the sealed catalogue, original objects and acquisition database. Install the returned reference at `weekly/committee-replay/bootstrap.json`. The preview build replays the original publication dates, preserves the retained source archive, and verifies the resulting authenticated API routes before archiving the separate serving manifest.

Start the replay with `wrangler workflows trigger civicsignal-stage-committee-replay '{"scheduledTime":<epoch-ms>}' --id committee-replay-<epoch-ms> --config services/committee-replay/wrangler.jsonc`, substituting one new millisecond timestamp in both places. Read the dated R2 occurrence receipt and its report. The report's `servingState` pins the separate verified preview archive. The standing full committee schedule will need fresh official House and Senate inputs and a shadow D1 generation that also verifies the newer daily House calls overlay.

### Notices-only lane

The same Workflow also accepts `{"scheduledTime":<epoch-ms>,"mode":"notices"}`, optionally with `"noticesMaxCommittees":<n>` for a bounded slice. Notices mode does not restore or replay the pinned linked-original corpus. The container acquires House and joint meeting notices, retains each source in R2 under `weekly/committee-notices/committee-notices-<epoch-ms>/`, and replays the candidate manifest from those retained bytes before publishing `latest.json`. A failed replay leaves the prior head in place. `state.json` records the resume cursor, per-edition failures and attempt counts; `sources/objects/<sha256>` and `sources/inventories/committee-notices/<sha256>.json` are content-addressed, so a resumed occurrence skips URLs it already committed.

The report's `notices.failures` entries always carry the URL, outcome, HTTP status, timestamp and `lastGood`. Outcomes are `verified`, `partial`, `refused` (403: the publisher refused us, never "no data"), `challenged` (202 or AWS WAF: not-ready, the body is never parsed as content), `timeout` (transient, retried) and `not-modified`. The container needs internet egress for `www.ourcommons.ca` and `www.parl.ca`; the replay lane keeps its archive gateway mapping.

For a preview at the same verified weekly cutoff, the existing `materialize-committee-corpus.py --calls-only` operator reapplies the retained daily overlay and preserves its original observation timestamps. The replay verified all 30 editions, 60 links, and 40 publisher originals. Applying it twice produced zero additional writes. A different weekly cutoff requires validation of the carried-forward bilingual study links and a separate receipt linking the original daily observation to the new D1 generation. [Overlay replay evidence](evidence/2026-11-26/committee-offline-replay.json)

The private shadow operator verifies the same publisher receipt and requires the target preview to have a later weekly cutoff. It checks both language editions of every retained committee and study, then writes a separate SQLite output. The recorded test used the real earlier receipt and a controlled later cutoff. It preserved the original daily observation and restored all 60 links. [Shadow replay evidence](evidence/2026-11-26/committee-offline-replay.json)

```sh
python3 -B services/committee-replay/run.py carry-forward \
  --retained "$FROZEN_ACQUISITION" --receipt "$RETAINED_RECEIPT" \
  --originals "$ORIGINALS_ROOT" --base "$LATER_SHADOW_PREVIEW" --output "$NEW_SHADOW_SQLITE"
```

## Federal briefing package originals

The November 29 detached replay verified all 27 catalogue pages, which declared 1,298 packages and 5,257 resources. The scoped original restores verified 129 portal resources in each declared language. All 245 listings across the four ESDC and CRA committee indexes verified, with 123 English and 122 French. A separate restore verified 16 transition PDFs from exact portal package and resource IDs. The receipt records the official evidence for corrected links and 40 HTML originals with explicit redaction markers. Both CRA 2024 transition landing URLs and four child routes returned HTTP 404. A simulated HTTP 503 preserved the last verified archive. [Catalogue, issuer and PDF replay](evidence/2026-11-29/gov12-briefing-package-originals-replay.json)

```sh
python3 -B scripts/federal-disclosures.py --root <portal-archive>
python3 -B scripts/federal-briefing-packages.py --disclosure-root <portal-archive> --output <issuer-archive>/latest.json
python3 -B scripts/federal-briefing-packages.py --disclosure-root <restored-portal> --verify-archive <restored-issuer>/latest.json
```

For a detached replay of the PDF selection, repeat `--package <exact-portal-package-id>` for the eight IDs in the receipt. Use the [institution coverage procedure](#institution-coverage-report) for the December 5 standing metadata receipt `institution-coverage-1796486400000`. The original-body checks are local. Additional publishers, nested attachments, Question Period packages, native originals acquisition and D-08 serving need their own evidence.

## Weekly local refresh

The weekly per-user LaunchAgent runs only the full committee corpus on Saturdays at 09:00 local time. The daily agent runs only House committee calls at 06:15. Both acquire the same kernel lock while publishing committees. A conflicting weekly or daily committee step exits with an error and can be retried independently.

Cloudflare’s Saturday coverage Workflow owns ATI summaries, grant awards, briefing notes, CanadaBuys procurement, and the algorithmic assessment and briefing-package catalogues. The operators remain available for manual archive diagnostics. Both native workflows passed the five acquisitions. Independent R2 readback verified all 36 cited publisher originals. [Weekly cutover evidence](evidence/2026-11-26/weekly-federal-mac-cutover.json)

The hosted register and coverage Workflow also own federal catalogue discovery, government bibliography and checklist publication, Treasury Board and IRCC guidance, dated policy editions, and departmental HTML. The reported publisher gaps are still visible in the archived receipts. [Federal parity and cutover evidence](evidence/2026-11-26/weekly-federal-parity-cutover.json)

GEDS, ECCC and departmental PDF acquisition now run only in the hosted coverage Workflow. Independent R2 readback verified both catalogues and the PDF workflow's 116 publisher originals, 116 extraction files and 32 archive notices. The PDF acquisition reported 105 verified and 12 review citations, matching the Mac. The scheduled run passed the GEDS lookup. The hosted replay of the exact scheduled archive passed both ECCC checks after the coverage test was corrected to follow the API cursor. [Source cutover evidence](evidence/2026-11-26/coverage-source-cutover.json)

Departmental report directories, issuer editions and regulatory plans also run only in the hosted coverage Workflow. A scheduled run matched all 396 Mac issuer fetches. The native receipt records 18 regulatory transport resets. A source-specific Cloudflare retry of its exact issuer archive verified all 70 plans and 95 named initiatives, and each plan original passed an independent R2 hash and size check. [Issuer and regulatory cutover](evidence/2026-11-26/departmental-publisher-tls.json)

```sh
python3 -B scripts/schedule/weekly.py install
python3 -B scripts/refresh-weekly.py --help
python3 -B scripts/refresh-weekly.py --status
python3 -B scripts/refresh-weekly.py --only committees
python3 -B scripts/schedule/weekly.py remove
```

Installation registers the job. It runs while the user is logged in. Removal unloads it and retains its databases and dated receipts. The installed command is `python3 -B scripts/refresh-weekly.py`. Read the dated report under `dist/refresh-weekly/` to see the command, exit status, disk headroom and serving checks for each source. A failed or skipped source makes the full run fail. A partial archive can still have successful verification of its available contents. The per-source command results retain both outcomes. `latest-full.json` records the last full attempt and `latest-successful-full.json` records the last complete success. A selective retry updates `latest-partial.json`. For an interrupted committee catalogue, `python3 -B scripts/refresh-weekly.py --only committees --resume-committee-catalogue` continues its saved acquisition and then runs the remaining publication and Worker checks. Scheduled runs begin a fresh catalogue.

The committee operator refreshes Senate meeting notices before extracting their publication links. The downloader checks the digest and timestamp of each parsed notice and fetches the other linked originals. The operator then builds the corpus, verifies its archived files, publishes to local D1, and tests bilingual retrieval.

For a manual written-questions diagnostic, `python3 -B scripts/lib/wq_catalog.py --resume-partial-checkpoint` resumes a saved acquisition. The operator checks the new bilingual listings against the checkpoint, records which successful details it reused, and fetches the rest. Verify the answer archive and authenticated lookup after rebuilding the isolated preview.

The manual written-questions compactor checks whether the archive volume supports transparent macOS compression. On a supported volume it compacts checksum-named HTML under the archive writer lock. Every replacement must return the original bytes at the same path and occupy fewer disk blocks. To inspect a small batch on a supported host, run `python3 -B scripts/compact-written-question-objects.py --limit 12`.

The large rebuilds need room for the existing generation and its replacement. A disk refusal records the measured available and required space in the report. Resume with `--only` after making space. Federal bulk acquisitions keep the last fully published set while building its successor. Cloudflare staging credentials are used separately by the statutes publication runner.

To reconcile an individual session or inventory outside the weekly run, use the same local stores:

```sh
bun scripts/hansard-session-reconcile.ts house 45-1 dist/hansard/session-45-1.sqlite dist/hansard/weekly/house
bun scripts/hansard-session-reconcile.ts senate 45-1 dist/hansard/session-45-1.sqlite dist/hansard/weekly/senate
bun scripts/gazette-local.ts sync-year-catchup data/corpus/gazette-preview.sqlite 2026 2026-11-25
python3 -B scripts/departmental-report-editions.py current
python3 -B scripts/federal-publication-checklists.py replay
```

Use `--status` to see each configured source’s most recent result and dated receipt. Where the operator emits structured coverage counts, the status includes the acquired and unresolved records from that attempt. A passing ECCC serving check, for example, can still show fewer extracted documents than the publisher lists. The full-attempt entry gives the pass count, failed step names and any sources added since that run. A successful retry updates that source's standing while preserving the earlier full report.

## Failure handling

- Use the dated result to identify the last completed stage. Acquisition can checkpoint new source bytes before a serving generation is ready. The notice intake can retain successful editions and still return an error for other publisher URLs. Check its acquisition receipt and the Worker result separately.
- Re-run the same command after fixing the cause. Identical input adds no records and no change events.
- A publisher defect that the intake cannot resolve is reported, not hidden: committee calls expose `pendingChange` and `contentConflict`, and consultations expose `stale` and `removed` counts.
- Keep the receipts. They are the dated evidence that a quiet day was quiet, rather than a failed fetch.

## Pipeline control (shadow scheduler)

`services/pipeline-control` is the pipeline-control registry and shadow scheduler. It runs on one cron (`*/5 * * * *`) and starts nothing: each tick admits due occurrences into the D1 run ledger, claims them, and stops. A persisted `starts_enabled` flag in `pipeline_flags` gates real starts later; it stays `0`.

**Registry.** One job file per family+collection under `services/pipeline-control/jobs/`. A job keeps identity and schedule metadata only: family, collection, target service/binding/workflow/class, cron or coordinator, params, `maxConcurrency`, expected window and grace, instance and receipt key patterns, owner and retention. Parsing, retries, receipt schemas and secrets stay in the owning service. Publications jobs are generated from `services/publications/collections.json`.

```sh
bun services/pipeline-control/scripts/generate.ts          # rewrite generated job files and jobs/index.generated.ts
bun services/pipeline-control/scripts/generate.ts --check  # fail on drift (CI)
bun services/pipeline-control/scripts/validate.ts          # every wrangler cron has a job, and every job's cron exists
```

The validator fails when a registry entry drifts from a wrangler cron, when a cron in any wrangler config has no job file, or when a job file is malformed. The tick itself isolates a malformed file: it is logged and the rest of the registry still runs.

**Ledger.** `pipeline_runs` has one row per job occurrence, keyed by `(job, expected_at)`. Status is a lifecycle (`expected` → `starting` → `started` → `complete`/`degraded`/`failed`, or `skipped`), guarded by an optimistic transition so two ticks cannot both claim an occurrence. Alongside it the row keeps separate fields for `started` (yes/no/unknown), `workflow_state`, `receipt_state`, `coverage` and `serving` - there is no single badge. **Absence of a row means unknown, not missing**: `workflow_state = 'missing'` is only written after an exact instance GET returns not-found. An unreachable GET is never a classification: it records `unreachable-unknown` with a retry, and with no credentials the row stays `unknown` instead of claiming an unreachable answer. Terminal `observed` rows are still compared with the real instance, so an instance that exists is recorded rather than frozen as "not started".

**Admin read.** Admin joins the ledger into the pipeline catalogue read-only through its own D1 binding. Per family it shows the latest attempt of each collection, the last verified receipt, the newest serving evidence and the workflow/receipt/coverage/serving phases separately, naming every degraded phase. A family with no row is unknown, and a missing or unreadable binding is unavailable - neither is presented as healthy. Admin never writes the ledger; pipeline-control remains its only writer.

**Catch-up and backfill.** Each tick recomputes occurrences from the registry over the last 26 hours, never from the previous tick, so a missed tick is caught up on the next one. Occurrences older than the job's grace window are admitted with `backfill = 1`: they keep their original `scheduledTime` as identity, are single-flighted per family, and never count as an on-time receipt. A bounded catch-up run cannot flip a pending schedule to "Scheduled".

**Liveness.** Each tick updates `pipeline_heartbeats` (`id = 'tick'`, `at`, `tick_count`). The external dead-man's check is a monitor on `SELECT max(at) FROM pipeline_heartbeats`: alert when the newest heartbeat is older than 15 minutes (three missed ticks). That alerting is not built in this slice.

**Reading a tick.**
```sh
npx wrangler d1 execute civicsignal-stage-pipeline-control --remote \
  --command "SELECT job, expected_at, status, started, workflow_state, backfill FROM pipeline_runs ORDER BY expected_at DESC LIMIT 20"
```

## Degraded publisher sources

- **Health Canada notices of compliance.** An empty nightly API inventory is retained as an honest gap, not a crash: `coverage.complete` is false and `coverage.reason`/`emptyApiInventories` name the empty kinds and languages. A populated inventory is never replaced by an incomplete one (`retain_complete`): the incomplete packet is kept at its snapshot key and the complete publication stays at the output.
- **CIHR funding opportunities.** ResearchNet serves its leaf certificate without the issuer, so the chain must be completed by the pinned intermediate in `scripts/lib/publisher-ca/` (sha256 recorded). It is fetched over HTTPS only and verified against the live leaf before use as an extra trust anchor; verification is never disabled and the publisher's misconfiguration should be reported upstream.
