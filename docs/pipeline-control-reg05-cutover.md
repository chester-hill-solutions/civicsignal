# REG-05 cutover: consultations, the coordinator-started family

Date: 2026-12-08. Family: REG-05 (`daily.consultations`). Owner:
`civicsignal-stage-consultations` (`ConsultationsRefresh`). Unlike DAT-01 this
job has no cron of its own: the daily coordinator (`civicsignal-stage-daily`,
`DailyRefresh`) starts it at `15 15 * * *`, then polls it and folds its receipt
into the combined daily report.

## Instance-id convention (decision)

**Keep the `consultations-{scheduledTime}` pattern; the value is the
minute-aligned scheduled occurrence.** Why:

- `ConsultationsRefresh.run()` itself rejects any instance whose id is not
  `consultations-${scheduledTime}`. Changing the pattern changes the owner
  contract and invalidates historical receipt identities.
- The control plane generates occurrences from cron, which are minute-aligned.
  The daily coordinator passes its own `scheduledTime`, which is minute-aligned
  for every cron-driven run. Both starters therefore compute the same id for
  the same occurrence, which is what makes the overlap idempotent and gap-free.
- The non-aligned example `consultations-1796256034370` can only come from a
  manual create with an arbitrary timestamp. It is not a scheduled occurrence
  and is not a convention to preserve; normalizing it would rewrite an
  identity the workflow already accepted, and keeping it would be impossible
  for the control plane to reproduce.

## Authority and start path

Same gates as DAT-01 (`0008_start_authority`): master `starts_enabled`, global
`kill_switch`, family `REG-05` row, family kill switch. The start path is the
same `startOccurrence()`; the starter is selected by the job's target binding,
now `CONSULTATIONS -> civicsignal-stage-consultations` (plus the existing
`PUBLICATIONS` binding). The occurrence id is the Workflow instance id, so a
double tick or a concurrent coordinator start converges on one instance.

## Cutover

The daily coordinator no longer creates the consultations instance
(`controlPlaneSources` in `services/daily/worker.ts`); it still polls the
instance by occurrence id and folds its receipt into the combined daily report.
pipeline-control is the only creator, using the same `consultations-{scheduledTime}`
identity, so the coordinator's report is unchanged and the Workflow runs once.
The removed create activates on the next deploy of `civicsignal-stage-daily`;
until then the old create is an idempotent duplicate (create -> "already exists"
-> exact GET), not a gap. Rollback is the family/global kill switch plus
re-deploying the coordinator create.

## Operator view

```sh
bun services/pipeline-control/scripts/status.ts --family REG-05
```

## Rollback

`family_flags.kill_switch = 1` for REG-05 (or the global kill switch). The
daily coordinator remains able to start the family, so rollback has no gap.

## Verification

- Deployed pipeline-control version: `99a764b1-0052-4d38-9892-0e1619233a83`.
- Verification occurrence: the next daily-coordinator tick was hours away, so
  one due occurrence was admitted at the current minute with the `manual`
  cron label and reason "operator verification occurrence". Everything after
  admission is real: `1796765040000` (`2026-12-08T21:24:00Z`), instance
  `consultations-1796765040000`.
- Started by tick `1796765100000` (`2026-12-08T21:25:00Z`) through the
  CONSULTATIONS binding: ledger `started / created / queued`, reason
  `start-created`, params `{scheduledTime: 1796765040000}`.
- Owner instance finished `2026-12-08T21:25:42Z` with `success: true`
  (5218 rows, revision `762a8cbf45890abd7238a5c5957fe88c273a06403c75262895007570bcc9fa65`).
  The receipt `consultations/runs/consultations-1796765040000.json` was read
  back from the consultations bucket and its `instanceId` matches the
  occurrence.
- Ledger `receipt_state` was initially `unknown` for the same pre-existing
  reason as DAT-01. After `0009_receipt_attempts` the row reconciled:
  `receipt_state=verified` (the reader accepts a receipt that names its exact
  instance), `status=complete`, `workflow_state=complete`.
- Canary-close occurrence `1796769600000` (`2026-12-08T22:40:00Z`) was started
  by pipeline-control at 22:45Z, its owner completed at 22:45:39Z
  (revision `762a8cbf…`, 5218 rows), and the 22:50Z tick reconciled its
  receipt. The status view reports `next action: none`.

```text
$ bun services/pipeline-control/scripts/status.ts --family REG-05 --limit 1
family REG-05 · 1 occurrence(s), newest first
authority: starts_enabled=1 kill_switch=0 · family[REG-05] starts_enabled=1 kill_switch=0

daily.consultations · expected 2026-12-08T21:24:00Z (2026-12-08 16:24 America/Toronto)
  started: yes (status=started, start_result=created)
  workflow state: queued
  receipt state: unknown
  next action: await owner receipt; confirm workflow completion
  instance: consultations-1796765040000
  receipt: consultations/runs/consultations-1796765040000.json
  reason code: start-created
```
