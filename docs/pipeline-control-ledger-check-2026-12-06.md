# Pipeline-control run ledger vs registry expectations — check report

Date: 2026-12-06 (EM-B, G-11 task 4). Method: read-only `cf d1 query`
SELECTs against the deployed ledger
(`civicsignal-stage-pipeline-control`, database
`5e5fc4d7-2e83-4059-b163-69698e2b5af4`). Every query returned
`rows_written: 0, changed_db: false`. No writes were made to the deployed
ledger, and `starts_enabled` was only read.

## Deployed state at query time (2026-12-06 ~04:35 UTC)

- `pipeline_flags`: `starts_enabled = "0"` — shadow mode intact.
- `pipeline_heartbeats`: one row, `tick_count = 43`,
  last tick `2026-12-06T04:35:00Z` (5-minute cron ⇒ first tick ≈ 01:05 UTC).
- `pipeline_runs`: **26 rows total, every one `observed`, one per job**,
  `expected_at` from `2026-12-05T01:00:00Z` to `2026-12-05T17:30:00Z`.
  No `starting`/`started`/`failed`/`expected` rows: the shadow settle path
  is working and no occurrence is stuck.

Jobs represented (26): chamber-agenda.agenda, committee-senate.discovery,
consultation-notices.notices, daily.consultations, daily.esdc, daily.house,
daily.nserc, daily.refresh, daily.serving-check,
federal-register.discovery, gazette.refresh,
institution-coverage.coverage, library-summaries.refresh,
parliament.refresh, pipeline.ingestion, snapshot.corpus,
statutes-export.export, written-questions.refresh, and 8 publications
collections on the daily `30 14 * * *` batch (canadabuys-tender-notices,
cihr-funding-opportunities, crtc-proceedings, federal-announcements,
health-canada-notices-of-compliance, health-canada-recalls,
house-business-status, parliament-business-status).

## Completeness vs registry expectations

Admission is lag-bounded (`tick()` admits `[now-26h, now]`), so absence of a
row means *unknown*, never *missing* — that is the ledger's stated semantic.
Against that window, the deployed rows are exactly consistent:

- Every Saturday job due 2026-12-05 (gazette 15:00, parliament 13:00,
  chamber-agenda 01:00 MON-SAT, committee-senate 17:30, …) has its row.
- Every daily job due 2026-12-05 (daily.* at 15:15, pipeline 11:23,
  snapshot 13:10, the 8 daily-batch publications at 14:30) has its row.
- Jobs correctly **without** rows: hansard (Mon 14:00 — first due
  occurrence after deployment is 2026-12-07), the Sunday-batch publications
  (first due after the query time), statcan-daily's MON-FRI 17:45 batch
  (last occurrence 2026-12-04T17:45Z predates the 26h admission window of
  the first tick), and the manual jobs (no cron ⇒ `jobCrons` empty ⇒ never
  admitted).

No due-but-missing row was found. `receipt_state`/`workflow_state` remain
`unknown` on observed rows by design: shadow mode starts nothing, so there
are no workflow instances or R2 receipts to reconcile yet. Whether R2
receipts exist for pre-shadow occurrences is **unverified** here (out of
scope; the ledger does not claim it).

Note: the deployed registry predates the repo registry (e.g. the deployed
serving-check row carries the pre-reconcile receipt template). Rows reflect
the index deployed with the shadow; the repo index has since moved. That is
drift between deploys, not ledger corruption.

## Demonstrable errors found and fixed in this change

1. **hansard.refresh job** — template `hansard-{scheduledTime}` /
   `house/hansard/runs/{instanceId}.json` can never match the worker
   (`hansard-{house|senate}-{scheduledTime}`,
   `weekly/hansard/{chamber}/runs/{instanceId}.json`). Fixed by splitting
   into `hansard.house` / `hansard.senate` with exact templates.
2. **chamber-agenda.agenda job** — same class of error, proven in deployed
   data: the ledger row carries instance
   `chamber-agenda-1796432400000` and receipt
   `house/agenda/runs/chamber-agenda-1796432400000.json`, neither of which
   the worker ever creates (`chamber-agenda-{chamber}-{scheduledTime}`,
   `weekly/chamber-agenda-{chamber}/runs/…`). Fixed by splitting into
   `chamber-agenda.house` / `.senate`.
3. **daily.serving-check receipt rendering** — its template
   `daily/runs/daily-refresh-{scheduledTime}.json` was never substituted
   because `tick()` called `renderReceipt(job, instanceId)` without the
   occurrence time; the next admitted row would have carried the literal
   placeholder. Fixed in `tick.ts` (pass `at`) with a regression test.
   (No placeholder rows exist in the deployed ledger today.)

All other non-publications job templates were spot-verified against their
worker instance/prefix code and match (committee-senate, consultation-notices,
daily coordinator children, federal-register, gazette, institution-coverage,
library-summaries, parliament, statutes-export, written-questions).
Publications jobs are generated from `collections.json` and covered by the
registry test.

## Unverified — explicitly not claimed

- **snapshot.corpus**: the worker's instance id is
  `{parserVersion}-{commit}`, a revision identity the job schema's
  `{scheduledTime}` template cannot express. The ledger row exists
  (`observed`), but its `instance_id` will never GET-match a real instance.
  Needs a schema decision, not a template tweak; left unchanged.
- **pipeline.ingestion**: instance/receipt templates not verified against
  the pipeline worker's internals in this pass.
- **procurement.dnd-refresh**: manual operator lane; its templates describe
  the operator receipt convention, not a Workflow instance. Unverified
  against live receipts.
- Occurrences before the deployment window: by design unadmitted
  (unknown), so pre-decoder completeness cannot be asserted from the ledger.
- Deployed index version vs repo index: the shadow needs a redeploy to pick
  up fixes 1–3 above; until then the deployed tick still renders the old
  templates. Redeploy is a CoS call (see docs/deploy-entrypoint.md).