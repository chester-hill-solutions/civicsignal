# Single deploy entrypoint for the cf-converted projects

`scripts/deploy-cf.sh` is the ordered entrypoint for the three projects
already converted to `cf` (G-11). The other ~26 `wrangler.jsonc` configs are
unchanged and out of scope; no new wrangler commands were added anywhere.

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
```

- The account is named on every `cf` call (`CLOUDFLARE_ACCOUNT_ID`, defaulting
  to the account in the committed cf configs; override with `--account`).
- Each target runs `bun install --frozen-lockfile` in its own directory
  first. Verified 2026-12-06: without per-service installs, `cf build`
  delegates to a mismatched vite and fails its BOS check
  (`.cloudflare/output/v0/config.json` missing); with them it emits
  `.cloudflare/output/v1` and passes. Root installs do not cover these
  nested projects.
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

## Verification status

- Plan mode, `--only`, `--migrate` printing, and the starts_enabled guard:
  exercised locally 2026-12-06.
- `--dry-run --only pipeline-control` through the script: **passes**
  (install + `cf build` BOS v1 + `cf deploy --dry-run`, no upload).
- `--dry-run` for `api-worker` and `home`: **not run** in this change —
  unverified; run them (still upload-free) before the first `--execute`.
- No `--execute` was run for this change; no hosted deploy happened.

## Remaining wrangler→cf migration

Converting the remaining configs is the follow-on project noted in
RECONCILED-PLAN Sec. 9/10.18: migrate them as one project, then extend the
`steps` table in `scripts/deploy-cf.sh`. Until then, those services keep
their existing `build:*` package scripts and this entrypoint covers only
the three converted projects above.