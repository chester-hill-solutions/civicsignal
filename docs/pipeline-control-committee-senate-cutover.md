# Committee-senate cutover: the fourth family owned by pipeline-control

Date: 2026-12-09. Family: committee-senate (job `committee-senate.discovery`).
Owner: `civicsignal-stage-committee-senate` (`SenateCommitteeDiscovery`), a
container-backed Workflow host. This follows DAT-01, REG-05 and parliament.

## Preparatory state

On `origin/main` `4fc37e4` the job was already registered for shadow:
`controlPlane: true`, cron `30 17 * * SAT`, instance
`committee-senate-{scheduledTime}`, receipt
`weekly/committee-senate/runs/{instanceId}.json`, and the `DISCOVERY`
Workflow binding in `worker.ts`, `wrangler.jsonc` and
`cloudflare.config.ts`. Parity was proven against the real Saturday instance
`committee-senate-1796491800000` (complete, 25 seconds) and its complete
native receipt. The owner trigger was still deployed, no family flag existed,
and the global gates were `starts_enabled=1`, `kill_switch=0`.

## Authority

Only the family row was written:
`family_flags(committee-senate, starts_enabled=1, kill_switch=0)`. The global
gates and the other family rows were not touched.

## The real occurrence

The next Saturday was days away, so one due occurrence was **admitted** at a
minute-aligned time with the `manual` cron label and the reason "operator
verification occurrence (admitted)". Everything after admission is real.

- `committee-senate-1796788200000` (2026-12-09T03:50Z), started by the
  03:50Z tick through the `DISCOVERY` binding: ledger `started / created`,
  reason `start-created`. Instance created 03:50:39Z,
  `trigger_source: binding`, owner complete 03:51:15Z.
- Native receipt `weekly/committee-senate/runs/committee-senate-1796788200000.json`:
  `status: complete`, instance `committee-senate-1796788200000`, state
  `ade901e0…`, report `e8061c74…`.
- Report: `complete: true`, `phase: complete`, scope
  `bilingual-senate-committee-directory`, session `45-1`, 29 committees in
  each language with HTTP 200. No degraded sub-collection.
- Ledger: the first read happened while the owner was running
  (`receipt_attempts=1`, `receipt_state=unknown`); the second read verified it:
  `status=complete`, `workflow_state=complete`, `receipt_state=verified`.

## Receipt deadline

The row carries `receipt_deadline = 1796799000000` (2026-12-09T06:50Z, the
occurrence plus the 180-minute expected window from
`0010_receipt_deadline`). The first absent read did not terminalize the row
because its deadline was in the future. This owner finished in about 35
seconds, so the old attempt cap would also have sufficed; the deadline is what
guarantees a slower owner is not marked absent while running.

## Trigger retirement

Retired only after the receipt was complete and the ledger verified. The
`30 17 * * SAT` trigger is removed from `services/committee-senate/wrangler.jsonc`
and was cleared in Cloudflare with:

```text
PUT /accounts/{account}/workers/scripts/civicsignal-stage-committee-senate/schedules
body: []
before: [{"cron":"30 17 * * SAT"}]
after:  []
```

`cf` has no cron-only command and `cf workers triggers deploy` requires a
project build for this container Worker, so the schedules endpoint (which
changes only cron triggers) was used. The Workflow registration is untouched
(`cf workflows list --search committee-senate` still returns
`civicsignal-stage-committee-senate`). `validate.ts` is green with 23
pipeline triggers.

## Rollback

`family_flags.kill_switch = 1` for committee-senate (or the global kill
switch), and re-add the trigger to `services/committee-senate/wrangler.jsonc`
and its schedules.

## Operator view

```sh
bun services/pipeline-control/scripts/status.ts --family committee-senate
```

## Evidence

[Committee-senate cutover receipt](evidence/2026-12-09/committee-senate-cutover.json).
