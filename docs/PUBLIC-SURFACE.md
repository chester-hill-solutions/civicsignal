# CivicSignal public surface

**Decision (owner): exactly one public-facing surface.** Everything else — Workers,
containers, routes, preview URLs — is private and reachable only through that
surface. Evidence: [`docs/evidence/2026-12-09/public-surface-audit.json`](evidence/2026-12-09/public-surface-audit.json).

Audited 2026-12-09 against Cloudflare account *Chester Hill Solutions*
(`ad5ec479b9a421faa2ed06c3d1c2b23a`). Read-only: no deploys, no config changes,
one GET per hostname, no credentials, no mutation endpoint exercised.

## The one surface

**`https://civicsignal.chesterhillsolutions.ca` → `civicsignal-home`.**

It is the product surface (landing, sign-in, workspace) and the only intentional
custom domain. Home already calls the API through the `CIVICSIGNAL_API` service
binding, so the API does not need a public hostname of its own.

## What is public today

| Service | Kind | workers.dev | Custom domain | Route | Answers unauthenticated? | Verdict |
|---|---|---|---|---|---|---|
| `civicsignal-home` | Worker (SSR) | off | `civicsignal.chesterhillsolutions.ca` | custom domain | Yes — landing; `/workspaces` → 302 sign-in | **public — the surface** |
| `civicsignal` | Worker (API) | **on** (+ previews) | `api.civicsignal.chesterhillsolutions.ca` | — | Partly — landing, `/.well-known/civicsignal.json` (200), `/api/pipelines` (200 JSON); `/api/statutes`, `/mcp` 401 | **stray-public** |
| `civicsignal-api-guides` | Worker | off | — | 6 routes on the API host | Yes — `llms.txt`, `docs/*`, manifest, `/api/pipelines` | **stray-public** |
| `civicsignal-encoder` | Worker + private container | **on** | — | — | No data — `/embed` 401; host reachable | **stray-public** |
| `civicsignal-pipeline` | Worker (cron) | **on** | — | — | No data — 404 body advertises `POST /run`/`/vectors` (secret-gated) | **stray-public** |
| `civicsignal-v1-stage-api-20261022` | Worker | **on** | — | — | Yes — `/api/pipelines` 200 JSON | **stray-public** |
| `civicsignal-v1-stage-encoder-20261022` | Worker + private container | **on** | — | — | No — 404 | **stray-public** |
| `civicsignal-v1-stage-pipeline-20261022` | Worker | **on** | — | — | No — 404 hint | **stray-public** |
| `civicsignal-v1-stage-restore-20261022` | Worker | **on** | — | — | No — 401 | **stray-public** |
| `civicsignal-v1-stage-snapshot-20261022` | Worker | **on** | — | — | No — 404 | **stray-public** |
| `preview-home-member-gazette` | Worker | **on** | — | — | Yes — 200 quickstart | **stray-public** |
| `preview-policy-feed-semantic` | Worker | **on** | — | — | Yes — 200 + `/api/pipelines` data | **stray-public** |

**Private today:** 27 `civicsignal-stage-*` workers plus
`civicsignal-v1-stage-nov16-snapshot`, `civicsignal-snapshot`, and all 14
CivicSignal container applications. Containers run with
`network.mode = private`, no IPv4/IPv6 and no route or custom domain — there is
no container ingress to close. Sampled workers.dev probes return the Cloudflare
404.

Totals: 125 scripts on the account, 39 CivicSignal scripts + 2 CivicSignal
preview scripts, 14 CivicSignal containers. 12 CivicSignal hostnames answer
today; 1 should.

Not CivicSignal and untouched: `cf-opencode`, `chs-site`, `aaronfreeman-prod`,
and the legacy `api` SwaggerUI worker.

## Close these, in this order

Home must be able to serve discovery before the API hostname goes away: home's
`/llms.txt` currently **302s to the API host**, and `worker.ts`,
`app/api-docs-content.ts` and `app/admin-data.server.ts` hardcode
`https://api.civicsignal.chesterhillsolutions.ca`.

1. **Serve discovery from Home** — move `llms.txt`, `/docs/*`, the manifest and
   `/api/pipelines` behind the Home origin (service binding), then update the
   hardcoded origins.
2. **API custom domain** — remove the `routes` entry from `wrangler.jsonc`,
   redeploy, then delete the custom domain
   (`DELETE /accounts/{account_id}/workers/domains/{domain_id}`).
3. **API workers.dev** — `workers_dev:false` + `preview_urls:false` in
   `wrangler.jsonc`; redeploy.
4. **api-guides routes** — delete the six zone routes
   (`DELETE /zones/{zone_id}/workers/routes/{route_id}`). Removing them makes
   steps 2–3 actually private.
5. **Encoder** — `workers_dev:false` + `preview_urls:false` in
   `services/encoder/wrangler.jsonc`; keep the `ENCODER_SERVICE` binding.
6. **Pipeline** — `workers_dev:false` + `preview_urls:false` in
   `services/pipeline/wrangler.jsonc`.
7. **October leftovers** — delete the five `civicsignal-v1-stage-*-20261022`
   workers and `civicsignal-v1-stage-nov16-snapshot` (or, at minimum, set
   subdomain `enabled:false, previews_enabled:false`).
8. **Preview workers** — delete `preview-home-member-gazette` and
   `preview-policy-feed-semantic`; they have no config in `main`. Then remove
   `PREVIEW_HOME_HOST` from `services/home/security-headers.ts`.

Alternative if an external API must stay reachable: put Cloudflare Access in
front of the API hostname. That is still a second surface; it is acceptable only
as a temporary bridge, not as the steady state.

## Configs that would re-open a surface on the next deploy

| File | Declares | Effect |
|---|---|---|
| `wrangler.jsonc` | `workers_dev:true`, no `preview_urls`, custom domain `api.civicsignal…` | Re-opens workers.dev **and** the API hostname |
| `services/encoder/wrangler.jsonc` | no `workers_dev`, no `preview_urls` | Both default to true → encoder public on every deploy |
| `services/pipeline/wrangler.jsonc` | `workers_dev:true`, no `preview_urls` | Pipeline public on every deploy |
| `services/api-guides/wrangler.jsonc` | 6 routes on `api.civicsignal…` | Keeps public docs/data attached to the API hostname |
| `services/snapshot/wrangler.jsonc`, `services/restore/wrangler.jsonc` | no `preview_urls` | Preview URLs default on |
| `services/home/security-headers.ts` | allowlists `preview-home-member-gazette…` | Treats a stray preview host as supported |
| `scripts/diagnose-*.ts`, `scripts/eval-*.ts`, `scripts/production-floor.ts` | hardcode API and encoder workers.dev URLs | Break when the hosts close |

Everything else already declares `workers_dev:false` and
`preview_urls:false`; `services/home/wrangler.jsonc` is correct: private
workers.dev, public custom domain only.
