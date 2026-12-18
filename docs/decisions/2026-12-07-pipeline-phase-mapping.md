# Pipeline phase mapping proposal (G-11 Wave 3b)

**Status:** proposal for CoS approval, 2026-12-07. Nothing here is implemented or decided: every cell below says **Proposed** or **No mapping yet**, and a mapping becomes policy only after the CoS approves it.

**Rule:** a ledger phase (receipt, coverage, serving) is populated only from a documented owner field. Anything else stays `unknown`. Absence of evidence is unknown, never healthy.

| Owner | Receipt (key pattern, bucket) | Phase candidate | Why | Proposed mapping |
| --- | --- | --- | --- | --- |
| publications (`services/weekly-archive/refresh.ts`, configured in `services/publications/worker.ts`) | `weekly/publication-<collection>/runs/<instanceId>.json` in `civicsignal-stage-weekly` (base `weekly/publication-<collection>`) | receipt, serving | The receipt carries `status` `complete\|degraded`, `state` (workspace manifest ref), a `report` ref and `inputState`; `<base>/latest-complete.json` is the serving head and `<base>/latest-attempt.json` the attempt pointer | **Proposed** receipt: `complete` → verified, `degraded` → degraded. serving: current when this occurrence is the `latest-complete.json` `instanceId`, stale otherwise. coverage: **No mapping yet** - `report.verification` is an owner-defined record and needs its own documented field. |
| daily-checks (`services/daily-checks/worker.ts`, `acceptance.ts`) | `daily/serving/<instanceId>.json` in `civicsignal-stage-funding`; `consultations/runs/<instance>.json` in `civicsignal-stage-consultations` and `funding/<source>/runs/<instance>.json` in `civicsignal-stage-funding` | serving, coverage | The serving receipt records the hosted product checks (consultations, committees, access, recommendations); acceptance reads owner run receipts and validates the product coverage responses against them | **Proposed** serving: verified when the serving receipt exists - it is written only after all four checks pass, so no degraded receipt is written (a failed check aborts the workflow; absence is unknown). coverage: **Proposed** from the product coverage counts/revisions once their ledger mapping is documented. receipt: **No mapping yet** - the only receipt this owner writes is the serving receipt. |
| institution-coverage (`services/institution-coverage/worker.ts`) | `weekly/institution-coverage/runs/<instanceId>.json` in `civicsignal-stage-weekly` | coverage, serving | The receipt carries per-source `attempts`, `sources`/`registeredSeries`/`namesWithRecords`/`provisionalNames`, and optional `servingReplay` `{eccc:2,geds:1}` | **Proposed** coverage: complete when every source attempt is ok and inputs are fresh (the owner's own `complete` condition), partial otherwise. serving: verified when `servingReplay` is present and matches the documented expected map; what the counts mean is not documented in the file yet. receipt: `complete` → verified, `degraded` → degraded, `replay` → unknown (no pointer advances). |
| snapshot qualification (`services/pipeline-control/qualification.ts`) | `qualification/<instanceId>.json` (operator journal) | none | Arm/disarm/version receipts are operational deploy evidence, not data phases | **No mapping yet** - stays unknown. |
| federal-register inventory pointer (`services/federal-register/inventory.ts`) | `<base>/latest-complete.json`, `<base>/latest-attempt.json` | serving (helper) | `advancePointer` defines a compare-and-swap head pointer that owners reuse | Not an owner: the row-1 head-pointer rule applies wherever an owner uses it. |
| procurement-refresh inventory reader (`services/procurement-refresh/r2-inventory.ts`) | reads `weekly/publication-canadabuys-tender-notices/runs/` | none | Consumes publication receipts to build the tender inventory; produces no phase evidence | **No mapping**. |

## Deploy note

The RECEIPTS R2 binding (`civicsignal-stage-weekly`) in `services/pipeline-control/cloudflare.config.ts` takes effect only at the next approved deploy, together with migrations 0005/0006/0007, which remain unapplied; `starts_enabled` stays 0; coverage and serving remain unknown in the ledger until a mapping is approved.

## Open questions

- Which owner receipts does the CoS want as the authoritative coverage and serving evidence?
- Is one RECEIPTS binding enough, or will per-bucket bindings be needed later?
