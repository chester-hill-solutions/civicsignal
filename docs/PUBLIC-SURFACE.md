# CivicSignal public surface

**Decision (owner): exactly one public-facing surface.**
Everything else — Workers, containers, routes, preview URLs — is private and
reachable only through that surface.

**Status: enforced 2026-12-09.** The audit that found the strays is
[`docs/evidence/2026-12-09/public-surface-audit.json`](evidence/2026-12-09/public-surface-audit.json);
the closure record — every version, config, request count and post-change probe —
is [`docs/evidence/2026-12-09/public-surface-closure.json`](evidence/2026-12-09/public-surface-closure.json).

## The one surface

**`https://civicsignal.chesterhillsolutions.ca` → `civicsignal-home`.**

It is the product surface (landing, sign-in, workspace, documentation) and now
also the API's public edge. Home reaches the API Worker over the
`CIVICSIGNAL_API` service binding and republishes its product routes on this
hostname, so the API needs no hostname of its own.

| Path on the surface | Served by | Notes |
|---|---|---|
| `/` | Home | Agent quickstart; every link points at this origin |
| `/llms.txt` | API via binding | Same bytes as the old API-host response, origin rebased |
| `/.well-known/civicsignal.json` | API via binding | Capabilities manifest; `baseUrl` is the Home origin |
| `/auth.md`, `/docs/agents.md` | API via binding | Agent guides |
| `/docs/pipelines.md`, `/api/pipelines` | API via binding | Pipeline inventory and its documentation |
| `/docs` | Home | Product developer documentation page |
| `/api/*` (except `/api/auth/*`), `/mcp`, `/health` | API via binding | Same auth and billing as before; 401 without a key |
| `/api/hydat/station/<id>`, `/api/hydat/series/<id>` | DAT-05 via binding | Public HYDAT lookups, attribution and bounds |
| `/api/auth/*` | Home | Session, invite, reset |
| `/workspaces`, `/sign-in`, `/admin`, `/en/record/*`, … | Home | Product application |

The proxy lives in `services/home/api-surface.ts`. It forwards the incoming
request with its Home-origin URL intact (so the manifest and guides are
generated for this host), converts `HEAD` to `GET` and drops the body, strips
the Home session cookie, and leaves `/api/auth/*` and DAT-05 to their own
handlers.

## Closed on 2026-12-09

Closed in this order, each verified over HTTPS before the next. Methods and
per-host probes are in the closure record.

| # | Exposure | Method | Now |
|---|---|---|---|
| 1 | `api.civicsignal.chesterhillsolutions.ca` custom domain → `civicsignal` | Removed from both config sources, redeployed the API, deleted the domain binding | DNS NXDOMAIN; forced to the edge, Cloudflare 530 with no data |
| 2 | `civicsignal.chester-hill-solutions.workers.dev` + preview URLs | `workers_dev:false`, `preview_urls:false`, redeployed | `1042` |
| 3 | Six `civicsignal-api-guides` routes on the API hostname | Deleted the zone routes; routes removed from config | Gone; only `chs-site` routes remain on the zone |
| 4 | `civicsignal-encoder.chester-hill-solutions.workers.dev` | Account subdomain flags off; config declares both false | `1042`; `ENCODER_SERVICE` binding unchanged |
| 5 | `civicsignal-pipeline.chester-hill-solutions.workers.dev` | Account subdomain flags off; config declares both false | `1042`; cron unchanged |
| 6 | Five `civicsignal-v1-stage-*-20261022` Workers | Deleted after recording version, annotations, config and 7-day traffic | `1042` |
| 7 | `civicsignal-v1-stage-nov16-snapshot` | Deleted after recording | `1042` |
| 8 | `preview-home-member-gazette`, `preview-policy-feed-semantic` | Deleted after recording; `PREVIEW_HOME_HOST` removed from `services/home/security-headers.ts` | `1042` |

Deletion was limited to Workers with no config on `main` and no container
ingress (all ran `network.mode = private`, no IPv4/IPv6, no route). Traffic was
checked first: all eight showed bursty preview/audit activity over the previous
seven days, no recurring traffic. Nothing was deleted that still serves.

Left deployed but inert: `civicsignal-api-guides` (no route, no workers.dev, no
preview). Kept because it still runs; deleting it is a separate decision.

## The invariant

`test/public-surface.test.ts` fails the build if a committed config would
re-open a surface:

- every CivicSignal `wrangler.jsonc`/`wrangler.json` must declare
  `workers_dev:false` and `preview_urls:false`;
- no config may carry a route or custom domain except Home's
  `civicsignal.chesterhillsolutions.ca`;
- no `cloudflare.config.ts` may set `workersDev:true`, previews, custom domains
  or routes;
- no committed source under `src/`, `services/`, `scripts/`, `ops/` or `tools/`
  may name the API host, the encoder workers.dev host or either preview host.

A second surface needs a config change **and** a failing test, not just a
deploy.

Deploys are verified, not assumed. `scripts/deploy-cf.sh` runs
`scripts/verify-public-surface.ts` after any `api-worker` or `home` deploy and
fails the run when the hostname does not serve the new code. The check is nine
unauthenticated GETs — `/llms.txt` must be 200 with **no** `Location`,
`/auth.md`, `/docs/agents.md` and `/api/pipelines` must be 200 (not the 404 an
older Home returns), `/api/parlvu/live` must be 401 `KEY_REQUIRED`, and
`/workspaces` must redirect to sign-in. Run it standalone with
`bun scripts/verify-public-surface.ts`.

On 2026-12-09 a concurrent checkout deployed a pre-`api-surface` Home over the
closure four times while this work was landing; the surface served the old
behaviour and a "deployed" report was wrong. The check exists because of that:
the deployment record and the hostname can disagree, and another checkout can
replace yours minutes later.

## Why this shape

- Home already held the only intentional custom domain and the product UI.
- The API was already reachable from Home through the service binding, so the
  public hostname added exposure without adding capability.
- Deleting Home's `/llms.txt` redirect and serving discovery here keeps a
  single origin for agents: `llms.txt`, the manifest, the guides and the API
  all answer on one hostname.
- The encoder has no public address at all. Operator scripts take a private
  endpoint (`ENCODER_URL`) or fail with an instruction, instead of defaulting
  to a workers.dev host (`scripts/lib/public-endpoints.ts`).

## ParlVu

`PARLVU_PREVIEW` stays `on` in all four config sites. ParlVu is served through
the same binding at `https://civicsignal.chesterhillsolutions.ca/api/parlvu/live`
(the same `KEY_REQUIRED` 401 as the old API host), and the workspace calendar
consumes it server-side through `CIVICSIGNAL_API`. The closed API host serves no
ParlVu session, attribution or media. The flag was not changed by the surface
work.

## Notes / open items

- `*.chesterhillsolutions.ca` is a proxied CNAME to a domain-parking origin
  (`94950.bodis.com`). An unclaimed CivicSignal hostname therefore answers
  Cloudflare **1016** or **522** rather than 404 — a Cloudflare error page with
  no Civicsignal data. The wildcard is account-wide and was not changed.
- `/api/pipelines` now serves the API Worker's inventory (asOf 2026-12-03). The
  removed `api-guides` route had been serving an older snapshot (asOf
  2026-11-29); that stale copy is gone, not missed.
- Historical documents that describe the API hostname as live
  (`docs/V1-STAGING.md`, `docs/RECONCILED-PLAN.md`) are kept as records. The
  operative runbooks (`docs/AGENT-DISCOVERY.md`, `docs/V1-OPERATIONS.md`,
  `docs/V1-EVALUATION.md`, `docs/HARNESS.md`) use the Home origin.
- The only acceptable second surface, if an external API is ever required, is
  Cloudflare Access in front of a hostname — still temporary, never steady
  state.

## The 2026-12-09 audit snapshot (before closure)

Audited 2026-12-09 against Cloudflare account *Chester Hill Solutions*
(`ad5ec479b9a421faa2ed06c3d1c2b23a`). Read-only: no deploys, no config changes,
one GET per hostname, no credentials, no mutation endpoint exercised.

| Service | Kind | workers.dev | Custom domain | Route | Answered unauthenticated? | Verdict |
|---|---|---|---|---|---|---|
| `civicsignal-home` | Worker (SSR) | off | `civicsignal.chesterhillsolutions.ca` | custom domain | Yes — landing; `/workspaces` → 302 sign-in | **public — the surface** |
| `civicsignal` | Worker (API) | **on** (+ previews) | `api.civicsignal.chesterhillsolutions.ca` | — | Partly — landing, manifest, `/api/pipelines` | stray-public |
| `civicsignal-api-guides` | Worker | off | — | 6 routes on the API host | Yes — docs, manifest, `/api/pipelines` | stray-public |
| `civicsignal-encoder` | Worker + private container | **on** | — | — | No data — `/embed` 401; host reachable | stray-public |
| `civicsignal-pipeline` | Worker (cron) | **on** | — | — | No data — 404 advertised `/run` | stray-public |
| `civicsignal-v1-stage-*-20261022` (5) | Worker (+1 container) | **on** | — | — | One served `/api/pipelines`; others 404/401 | stray-public |
| `civicsignal-v1-stage-nov16-snapshot` | Worker | off | — | — | No | private |
| `preview-home-member-gazette` | Worker | **on** | — | — | Yes — 200 quickstart | stray-public |
| `preview-policy-feed-semantic` | Worker | **on** | — | — | Yes — 200 + `/api/pipelines` | stray-public |

Totals then: 125 scripts on the account, 39 Civicsignal scripts + 2 preview
scripts, 14 Civicsignal containers, 12 Civicsignal hostnames answering, 1 that
should. After closure: 117 scripts, 33 Civicsignal scripts, **0 Workers with a
public subdomain flag**, **1 Civicsignal custom domain**, **0 Civicsignal zone
routes**, 1 hostname answering.

Not Civicsignal and untouched: `cf-opencode`, `chs-site`, `aaronfreeman-prod`,
and the legacy `api` SwaggerUI worker.