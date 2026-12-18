# Parliament cutover: the third family owned by pipeline-control

Date: 2026-12-09. Family: parliament (job `parliament.refresh`). Owner:
`civicsignal-stage-parliament` (`ParliamentRefresh`), a container-backed
Workflow host. This is the third end-to-end slice after DAT-01 (publications)
and REG-05 (consultations).

## Why this family

The registry was reconciled against the real Cloudflare state on 2026-12-09:
`cf workflows list` for the Workflow names, `cf workflows instances list` for
instances, and the R2 receipt listings for each family's receipt prefix.

| Family | Latest native receipt | Shape | Verdict |
|---|---|---|---|
| parliament | `parliament-1796475600000` (2026-12-05T13:00Z), `status: complete` | 1 job, 1 trigger, 1 Workflow, maxConcurrency 1 | **chosen** |
| institution-coverage | `institution-coverage-1796522808530`, `status: replay` at a non-cron time | 1 job, 1 trigger | rejected: no clean native receipt for a scheduled occurrence |
| chamber-agenda | complete for house, degraded for senate | 2 jobs, 2 crons | rejected: larger blast radius, degraded sibling |
| hansard | complete | 2 jobs, 1 cron | rejected: two Workflows per trigger |
| committee-senate, library-summaries, written-questions | complete | 1 job each | same shape as parliament; parliament is the requested parliament/institution group |

Parliament is the only parliament/institution family whose last real
occurrence has a complete native receipt at exactly its cron occurrence, and
it is one Workflow with one weekly trigger, so a bad start can only affect one
weekly instance.

## Parity

- Registry `starts.crons = ["0 13 * * SAT"]` equals the owner's
  `services/parliament/wrangler.jsonc` trigger while it existed; `validate.ts`
  passed with 25 triggers (24 pipeline + the dat-05 bulk cron added the same day).
- The owner computes its instance as
  `parliament-${Math.floor(event.scheduledTime / 60000) * 60000}`
  (`services/parliament/worker.ts`). The registry renders
  `parliament-{scheduledTime}`, the same id for the same occurrence
  (`parliament-1796475600000` is the real triggered instance).
- Shadow decision, family gate absent: the admitted occurrence
  `parliament-1796784900000` (2026-12-09T02:55Z) settled `observed`,
  `start_result=none`, `reason_code=family-starts-disabled`. The scheduler
  starts nothing, which is the same decision as "the owner trigger is the only
  starter".

## Authority

Only the family row was flipped: `family_flags(parliament, starts_enabled=1,
kill_switch=0)`. `pipeline_flags` was not modified in this slice
(`starts_enabled=1` was already on from the earlier canaries, `kill_switch=0`
stayed). No global enablement.

## The real occurrence

The next Saturday occurrence was days away, so one due occurrence was admitted
at a minute-aligned time with the `manual` cron label and the reason
"operator verification occurrence" (same convention as the earlier slices).
Everything after admission is real.

- Occurrence `parliament-1796785200000` (2026-12-09T03:00Z). Started by the
  03:00Z tick through the `PARLIAMENT` binding: ledger `started / created`,
  reason `start-created`. Workflow instance created 03:00:31Z,
  `trigger_source: binding`, owner complete 03:06:06Z.
- Native receipt `weekly/parliament/runs/parliament-1796785200000.json`,
  `status: complete`, state `6059eac…`, report `6d6c64b8…`.
- Report: `complete: true`, session `45-1`, 7 verified collections, 1,193
  source objects; `houseSpeakerRulings` is `degraded` ("Some House ruling
  citations lack a publisher original"), a pre-existing owner-side gap inside
  an otherwise complete run.
- Ledger after the 03:10Z tick: `status=complete`, `workflow_state=complete`,
  `receipt_state=verified` (3rd receipt read; the first two happened while the
  owner was still running, which is why the fixed attempt cap was replaced by
  the owner window - see [the hardening receipt](evidence/2026-12-09/pipeline-control-hardening.json)).

## Trigger retirement

The `0 13 * * SAT` trigger is removed from
`services/parliament/wrangler.jsonc` and was retired in Cloudflare after the
occurrence verified:

```text
PUT /accounts/{account}/workers/scripts/civicsignal-stage-parliament/schedules
body: []            (the bare array wrangler sends)
before: [{"cron":"0 13 * * SAT"}]
after:  []
```

Why not `cf`: `cf` has no cron-only command. `cf workers triggers deploy`
requires a project build; `services/parliament` declares no dev-server
dependency and is a container Worker, so that path would mean a container
rebuild for a trigger-only change. The schedules endpoint changes only cron
triggers: the Worker code, the container and the Workflow registration are
untouched (`cf workflows list --search parliament` still returns
`civicsignal-stage-parliament`).

## Rollback

`family_flags.kill_switch = 1` for parliament (or the global kill switch), and
re-add the trigger to `services/parliament/wrangler.jsonc` and its schedules.
Already-created instances are left to the owner and stay traced in the ledger.

## Operator view

```sh
bun services/pipeline-control/scripts/status.ts --family parliament
```

## Evidence

[Parliament cutover receipt](evidence/2026-12-09/parliament-cutover.json).
Deployments: shadow with the binding `241d2ec5-8195-4c08-9ad3-723a2484e91c`,
final `b41d550e-c5ad-40c1-9c6d-0043477b385a`.
