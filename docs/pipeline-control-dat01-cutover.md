# DAT-01 cutover: the first family owned by pipeline-control

Date: 2026-12-08. Family: DAT-01 (`publications.statcan-daily`). This is the
first end-to-end slice where pipeline-control owns a family's start instead of
only observing it. The owner workflow is unchanged: `PublicationRefresh` in
`civicsignal-stage-publications`.

## Authority

`pipeline_flags` keeps the global gates and `family_flags` adds one row per
family (migration `0008_start_authority.sql`):

| Gate | Where | Default |
|---|---|---|
| `starts_enabled` | `pipeline_flags` | `0` (shadow) |
| `kill_switch` | `pipeline_flags` | `0` (not killed) |
| `starts_enabled` | `family_flags` | no row = disabled |
| `kill_switch` | `family_flags` | `0` |

A start requires the master gate on, the global kill switch off, the family
flag on and the family kill switch off. Any refusal is recorded on the
occurrence (`reason_code` = the named gate) and the occurrence is settled
`observed`, never left `starting`.

## Start path

`startOccurrence()` in `services/pipeline-control/start.ts` creates the
Workflow instance with the occurrence identity as its id:

- `create({ id: instance_id, params: {...job.params, scheduledTime} })`.
- A create error that says the instance already exists is **not** success by
  itself: an exact `get(instance_id)` must confirm it. A failed GET is a
  failed start, retried with the attempt budget.
- Only the guarded ledger transition `starting -> started` counts as a
  recorded start.

The binding is cross-script: `PUBLICATIONS -> civicsignal-stage-publications`
(`PublicationRefresh`) in `wrangler.jsonc` and `cloudflare.config.ts`.

## Cutover contract

`services/publications/collections.json` is still the declared calendar.
`statcan-daily` is marked `controlPlane: true`:

- `scheduledCollections` (the declared calendar, read by Admin monitoring) is
  unchanged.
- `startedCollections` (what the publications worker starts) excludes it, so
  the runner no longer starts the family.
- pipeline-control's job is marked `controlPlane: true` and keeps the same
  crons, so the instance id and receipt key are identical from both sides.

`scripts/validate.ts` permits exactly one transitional duplicate: a
control-plane job whose crons are exactly the publications collection's
batches. A partial move (one side changed), a second moved trigger, or a marker
without its counterpart fails validation. An empty batch list means the
cutover is complete and is also accepted.

## Operator view

```sh
bun services/pipeline-control/scripts/status.ts --family DAT-01
```

Read-only (`cf d1 query`): expected time (UTC and America/Toronto), whether it
was started, Workflow state, receipt state, next action, instance and receipt
keys, and the authority line for every gate.

## Rollback

Flip `family_flags.kill_switch = 1` for the family (or
`pipeline_flags.kill_switch = 1` globally). The next tick starts nothing new;
already-created instances are left to the owner and are still traced in the
ledger. The publications batch declaration is untouched until the cutover is
accepted.

## Verification

- D1 migrations applied: `0005` through `0008`.
- Final deployed pipeline-control version:
  `f8874511-b8f1-4fee-b5f7-bf8abb8fb6ca` (the occurrence below was started
  by the preceding deploy `84de8f77-313d-48d4-bf6d-144f2c3cc76e`; the start
  path is identical and covered by the tests).
- Verification occurrence: the next scheduled DAT-01 occurrence was 21h away,
  so one due occurrence was admitted at the current minute with the `manual`
  cron label and reason "operator verification occurrence". Everything after
  admission is real: `1796763000000` (`2026-12-08T20:50:00Z`), instance
  `publication-statcan-daily-1796763000000`.
- Started by tick `1796763300000` (`2026-12-08T20:55:00Z`) through the
  PUBLICATIONS binding: ledger `started / created / queued`, reason
  `start-created`, params `{collection: "statcan-daily", scheduledTime:
  1796763000000}`.
- Owner instance finished `2026-12-08T20:55:48Z` with `success: true`; the
  receipt `weekly/publication-statcan-daily/runs/publication-statcan-daily-1796763000000.json`
  was read back from R2 with `status: "complete"` (manifest
  `9fbff812e6bc4eb3224111a08e4583b94de9a702526882a63133069ed0294e1e`,
  report `83050cde63c2a9766c60d726b6a59a42b5b878c12b3802dca10780cf61367125`).
- Ledger `receipt_state` is still `unknown`: the receipt reader processes 25
  oldest unknown rows per tick and 103 older rows are permanently absent, so
  this row is starved. The receipt itself is verified above; queue starvation
  is a pre-existing defect and the follow-up is to bound receipt retries.

```text
$ bun services/pipeline-control/scripts/status.ts --family DAT-01 --limit 1
family DAT-01 · 1 occurrence(s), newest first
authority: starts_enabled=1 kill_switch=0 · family[DAT-01] starts_enabled=1 kill_switch=0

publications.statcan-daily · expected 2026-12-08T20:50:00Z (2026-12-08 15:50 America/Toronto)
  started: yes (status=started, start_result=created)
  workflow state: queued
  receipt state: unknown
  next action: await owner receipt; confirm workflow completion
  instance: publication-statcan-daily-1796763000000
  receipt: weekly/publication-statcan-daily/runs/publication-statcan-daily-1796763000000.json
  reason code: start-created
```
