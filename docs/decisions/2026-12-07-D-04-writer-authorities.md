# D-04 writer authorities and common maintenance interval

**Status:** decision packet, 2026-12-07. Names candidates from repo configuration; it does not bind production authority.

## Decision needed

Name one accountable writer authority per captured dataset and agree one common UTC maintenance interval, with stop, drain, reconcile and resume rules.
**Who decides:** the release engineer with each writer owner (D-04 register, `docs/PLAN.md` line 1571).

## Candidate writers per dataset (from repo D1 configs)

| Dataset (D1 database) | Repo configs that bind it | Candidate writer |
| --- | --- | --- |
| `civicsignal` (`CIVIC_DB`, `PROCUREMENT_DB`) | `wrangler.jsonc`; `services/pipeline/wrangler.jsonc`; `services/home/wrangler.jsonc` | Pipeline (corpus publication), home workspace (procurement watches and briefs), API operator; `scripts/lib/d1-load.ts` writes statute rows through the D1 REST API |
| `civicsignal-api-auth` (`AUTH_DB`) | `wrangler.jsonc` | API operator and identity administrator (keys, billing timestamps, workspace admin, auth migrations) |
| `civicsignal-app-auth` (`APP_AUTH_DB`) | `services/home/wrangler.jsonc` | Home workspace/auth service |
| `civicsignal-stage-committees-45-1` (`COMMITTEE_DB`) | `services/house/wrangler.jsonc`; `services/daily/wrangler.jsonc`; `services/daily-checks/wrangler.jsonc` | House collector; daily jobs |
| `civicsignal-stage-funding` (`FUNDING_DB`) | `services/funding/wrangler.jsonc`; `services/funding/esdc/wrangler.jsonc`; `services/daily-checks/wrangler.jsonc` | Funding collectors; daily checks |
| `civicsignal-stage-consultations` (`CONSULTATIONS_DB`) | `services/consultations/wrangler.jsonc`; `services/consultation-notices/wrangler.jsonc`; `services/institution-coverage/wrangler.jsonc`; `services/daily-checks/wrangler.jsonc` | Consultations collectors; institution coverage; daily checks |
| `civicsignal-stage-daily-checks-auth` (`AUTH_DB`) | `services/daily-checks/wrangler.jsonc` | Daily-checks operator |

Non-D1 writers that must also be gated: `services/snapshot` (R2 `civicsignal-corpus`), `services/statutes-export` (R2 `civicsignal-stage-weekly`), the pipeline (snapshot and Vectorize publication), and the other collectors that write `civicsignal-stage-weekly` (publications, gazette, hansard, parliament, committee-senate, written-questions). The root config also binds `AUTH_DB` and `COMMITTEE_DB`; the exact production binding must be reconfirmed privately because the October inventory predates the 2026-11-28 cutover (`docs/V1-RELEASE.md` MP-04 handoff).

## Owner roles to name

| Role | Scope to gate |
| --- | --- |
| API operator and identity administrator | Authenticated HTTP/MCP traffic that updates key timestamps; key mint and revocation; workspace administration; auth migrations |
| Billing owner | New usage reservations, consumption, billing administration; outstanding holds and ambiguous settlements; `API_KEY_USAGE` identity |
| Pipeline owner | Scheduled, manual and alarm-driven corpus writes; active cycles; coherent D1, snapshot and Vectorize state |
| Release engineer and store administrators | Migration and repair scripts; stop/drain acknowledgements; the common window; resume authority |

## Interval options

| Option | Cost | Evidence |
| --- | --- | --- |
| **A. Monthly fixed UTC window, 4 h cap** | Four owner acknowledgements per month; one freeze; drain time UNKNOWN until rehearsed | Consistent capture with bounded staleness |
| **B. Weekly fixed UTC window, 2 h cap** | Four times the coordination; smaller drift between captures | Fresher protected copy; more abort chances on active writers |
| **C. Event-driven, only before a release** | No standing cadence; every capture renegotiates | Minimum coordination; highest risk of schema/writer drift |
| **D. Quarterly** | Cheapest coordination | Stalest evidence; weak for MP-05 rollback proof |

## Risks

- **A:** the 4 h cap may be too short for the measured drain; monthly staleness.
- **B:** coordination fatigue; an owner missing a weekly window blocks capture.
- **C:** drift between writers and schema; no rehearsal.
- **D:** a stale protected copy weakens MP-05 rollback proof.

## Recommendation

**Option A, monthly, after one timed rehearsal.** Rationale: it bounds staleness while keeping four owners' stop/drain cost manageable; move to weekly only if the rehearsal shows drain under one hour and MP-05 needs fresher proof.

## Preconditions

- Production bindings, schemas and sequence highwaters reconfirmed privately; no secrets in this packet.
- Each owner names a primary operator and a backup, and a person who can reconcile an ambiguous result and authorize resume.
- A D-03 budget for the capture packet is approved.
- No open publication guard and no active migration at window start.

## Stop conditions

- Any active writer, binding or schema drift, open publication guard, unsealed read, or budget overrun: abort and preserve the private evidence.
- Never replay an uncertain export start automatically.
- Resume only after the named authority reconciles.

## Sources

- `wrangler.jsonc`; `services/*/wrangler.jsonc` (D1 bindings above)
- `docs/V1-RELEASE.md` MP-04 production capture handoff (owner table, interval)
- `docs/PLAN.md` line 1571 (D-04 register)
- `docs/RECONCILED-PLAN.md` sections 6.2, 10 and 11
- `scripts/lib/d1-load.ts` (statutes D1 writer)
