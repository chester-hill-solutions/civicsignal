# Single deploy entrypoint for the cf-converted projects

`scripts/deploy-cf.sh` is the ordered entrypoint for the three projects
already converted to `cf` (G-11). The other ~26 `wrangler.jsonc` configs are
unchanged and out of scope; no new wrangler commands were added anywhere.

## Standing policy (CoS, 2026-12-07)

- **wrangler→cf migration is incremental, never big-bang.** Migrate one
  service per change, only when that service is touched for other work, and
  only where `cf` has an equivalent for what the script does. There is no
  29-service migration project; the one-project framing in "Remaining
  wrangler→cf migration" below is superseded.
- **Migration state:** `services/pipeline-control/migrations/0005_cron_ownership.sql`
  and `0006_heartbeat_owner.sql` are committed to `origin/main` but not applied
  to stage D1 (no deploy was allowed). They must be applied at the
  next approved deploy; `starts_enabled` stays `0`.

The deploy entrypoint stays at its current cf-converted targets (the three
projects below) until each further service is migrated incrementally.

## Targets, in order

| # | Target | Directory | Worker | Why here |
|---|---|---|---|---|
| 1 | api-worker | `services/api-worker` | `civicsignal` | Home binds it (`CIVICSIGNAL_API`); deploy the dependency first |
| 2 | home | `services/home` | `civicsignal-home` | Consumer of the API worker |
| 3 | pipeline-control | `services/pipeline-control` | `civicsignal-stage-pipeline-control` | Independent shadow scheduler; last, and never via this script's migration path by default |

## Modes (default-safe)

```sh
scripts/deploy-cf.sh                 # print the plan only, exit 0
scripts/deploy-cf.sh --dry-run       # install + build + cf deploy --dry-run
scripts/deploy-cf.sh --execute       # install + build + cf deploy
scripts/deploy-cf.sh --execute --only home
scripts/deploy-cf.sh --execute --migrate   # also: cf d1 migrations apply (pipeline-control DB only, before its deploy)
scripts/deploy-cf.sh --execute --override-surface-verification '<reason>'
```

## Deploy from main, from a commit

The public host is deployed **only** through this script. Direct `cf deploy` or
`wrangler deploy` against `civicsignal-home` (or the API worker it proxies) is
forbidden; the two service `deploy` scripts call this entrypoint instead.

Before building anything, the script refuses unless HEAD contains `origin/main`
and the selected service directory (plus root `package.json` and `bun.lock`) is
clean. Both conditions come from the 2026-12-09 regressions: a stale checkout
deployed an older Home, and a temporary config was edited in place. The refusal
names the two commits and the recovery commands; it does not build or upload.

`--no-verify` is refused. Post-deploy surface verification for `home` and
`api-worker` can only be skipped with `--override-surface-verification '<reason>'`,
which requires a written reason and prints a loud warning.

Other behaviour:

- The account is named on every `cf` call (`CLOUDFLARE_ACCOUNT_ID`, defaulting
  to the account in the committed cf configs; override with `--account`).
- Each target runs `bun install --frozen-lockfile` in its own directory
  first, with the bun picked per target by lockfileVersion (repo pin
  1.3.5; `~/.bun/bin/bun` only for the lockfileVersion-2 lockfile in
  services/api-worker, which the pin cannot parse — verified 2026-12-06).
  Without per-service installs, `cf build` delegates to a mismatched
  vite and fails its BOS check (`.cloudflare/output/v0/config.json`
  missing); with them it emits `.cloudflare/output/v1` and passes.
  Root installs do not cover these nested projects.
- `--tag <tag>` is forwarded to `cf deploy --tag`.

## The starts_enabled guard

This script never writes `pipeline_flags`. Any argument mentioning
`starts_enabled` or `pipeline_flags` is refused with exit 2 before anything
runs. Pipeline-control D1 migrations are opt-in (`--migrate`) and the
committed migrations seed `starts_enabled='0'`; they contain no flip.

Verify read-only (the exact query run 2026-12-06, returning `"0"`):

```sh
CLOUDFLARE_ACCOUNT_ID=<account> cf d1 query 5e5fc4d7-2e83-4059-b163-69698e2b5af4 \
  --sql "SELECT name, value FROM pipeline_flags"
```

## Verification status (updated 2026-12-09)

- Plan mode, `--only`, `--migrate` printing, and the starts_enabled guard:
  exercised locally.
- `--dry-run --only pipeline-control`: **passes** (install + build + dry deploy).
- `--dry-run --only api-worker`: **passes** after the lockfileVersion bun
  selection above (bindings enumerated, `--dry-run: exiting now`).
- `--dry-run --only home` and `--execute --only home`: **pass** (verified
  2026-12-09 on main with the repo-pinned Bun 1.3.5). The earlier BOS skew is
  gone: Home's own install provides `cf` 1.0.0-rc.7 and
  `@cloudflare/vite-plugin` 2.0.0-rc.9, which emit and accept BOS v1 under
  `services/home/.cloudflare/output/v1`. The globally installed `cf` is
  beta.10 and expects a v0 root config, so run Home through this script (it
  installs first) instead of a bare global `cf build`. A production Home
  deployment on 2026-12-09 succeeded with version
  `59375522-5165-42e0-b5cc-d5c528b8211b`.
- `--execute --only pipeline-control` (2026-12-06, CoS-authorized shadow
  redeploy): **deployed, Version ID
  `58f0d1e9-2956-4821-9589-e8c7818a58e0`**, schedule `*/5 * * * *`
  preserved. Post-deploy read-backs: `starts_enabled` still `"0"`;
  heartbeat tick_count 47→48 (at 2026-12-06T05:20Z) on the new version;
  ledger 27 rows all `observed` (newest: EM-A's hosted
  `procurement.dnd-refresh` occurrence, admitted by the new tick with
  reason_code `observed-not-started-by-policy`); zero rows with literal
  `{scheduledTime}` placeholders. No `--migrate` (schema unchanged).

## Remaining wrangler→cf migration

Converting the remaining configs is the follow-on project noted in
RECONCILED-PLAN Sec. 9/10.18: migrate them as one project, then extend the
`steps` table in `scripts/deploy-cf.sh`. Until then, those services keep
their existing `build:*` package scripts and this entrypoint covers only
the three converted projects above.