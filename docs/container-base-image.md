# Container base image: inventory, base Dockerfile, migration plan

Status 2026-12-06 (G-11): base Dockerfile delivered and locally build-verified;
**no service consumes it yet and no container was rebuilt or redeployed** —
migration is staged below so each service can move with a dry-run build and a
one-file rollback.

## Inventory (15 Dockerfiles)

Pins are already converged everywhere they repeat:

| Layer | Pin | Count |
|---|---|---|
| Python | `python:3.12-slim@sha256:a0f57064…` | 13 of 15 files (×2 stages in 8) |
| Bun | `oven/bun:1.3.5` | 8 files |
| Node | `node:24.22.3-bookworm-slim` | 8 files |
| Bun (Alpine) | `oven/bun:1.3-alpine` | `api`, `pipeline` only |

The 8 files with the two-stage `dependencies` pattern (frozen install +
`services/hansard/retain-runtime-packages.py`, then a final Python stage
copying bun/node binaries and `/app`) are: `committee-replay`,
`consultation-notices`, `gazette`, `hansard`, `institution-coverage`,
`parliament`, `written-questions`, `statutes-export` (statutes-export uses
`--production` and **no** retention pass — a different pruning contract).

Apt sets in the final stage vary: `ca-certificates curl poppler-utils`
(parliament, publications), `poppler-utils` only (gazette, written-questions,
committee-replay), `ca-certificates curl` (committee-senate, encoder),
`ca-certificates poppler-utils` (library-summaries), `ca-certificates` only
(chamber-agenda), none (consultation-notices, hansard).

## Base image (`docker/container-base/Dockerfile`)

Build from the repository root — the same context every service uses:

```sh
docker build -f docker/container-base/Dockerfile -t civicsignal-base:python3.12 .
```

Final stage = pinned Python + Bun 1.3.5 binary + Node 24.22.3 binary +
`ca-certificates curl poppler-utils` + the retained frozen-lockfile
`/app` from the dependencies stage, `TZ=America/Toronto`. Parity is pinned
by `test/container-base.test.ts`: the base carries exactly the pins and apt
union above, and cohort services must keep matching them until they flip.

Local verification (2026-12-06, Docker 24.0.6): `docker build` succeeded
(image `sha256:ac78fee62297d09c72dd2542c645cede6c1089adbcec901f6dffa9537182714a`)
and the acceptance checks inside the built image returned Python 3.12.15,
Bun 1.3.5, Node v24.22.3, `/usr/bin/pdftotext`, `/usr/bin/curl`, and a
retained `/app/node_modules` (38 top-level entries). The image was built
locally only — not pushed anywhere.

## Migration cohorts

### Cohort A — flip first (already bun+node+retained deps)
`gazette`, `hansard`, `parliament`, `committee-replay`, `written-questions`,
`consultation-notices`. Their Dockerfiles become
`FROM civicsignal-base:python3.12` + their existing COPY/CMD lines.
Risk: **low**. The base apt union only *adds* packages for gazette,
written-questions, committee-replay (curl, ca-certificates) and
consultation-notices (all three) — additive, no removal. Image grows by the
union delta; acceptable against one shared layer cache.

### Excluded from the base, with reasons
- `institution-coverage` — builds Poppler 26.01.0 from source and compiles a
  C `publisher-https` helper; the distro `poppler-utils` in the base would
  shadow/confuse its pinned `pdftotext`. Stays bespoke.
- `statutes-export` — production-only install without retention; flipping
  changes its pruning contract and runtime closure. Needs its own decision.
- `encoder` — fetches a LiteRT model at build time; single-purpose image.
- `api`, `pipeline` — Alpine reference adapters (Railway), not Cloudflare
  container authority.
- `publications`, `library-summaries`, `chamber-agenda`, `committee-senate`
  — single-stage Python-only images (no bun/node copies). A base would add
  bun+node binaries they do not use; they want a Python-only variant if they
  migrate at all. Follow-up, not part of Cohort A.

## Sequence when the flip is called

1. Publish the base to a registry Cloudflare Workers builds can pull
   (pin by digest; record the digest here). This registry/auth choice is a
   CoS/platform decision — it was deliberately not made overnight.
2. Flip one Cohort A service: replace its two opening stages with
   `FROM <base>@sha256:…`, keep every COPY/CMD line unchanged.
3. Prove parity before deploy: `bun run build:<service>` (wrangler
   `--dry-run`) plus a local `docker build` of the service Dockerfile and
   the container's `--help` checks it already runs; then deploy that one
   service and watch its next cron receipt.
4. Rollback is a one-file revert to the previous Dockerfile; the base is
   additive and its removal cannot affect already-running instances.
5. After all Cohort A services run on the base for one full cron cycle,
   delete the duplicated opening stages from their Dockerfiles (the flip
   already does) and decide the Python-only variant for Cohort B.

Explicit non-goals tonight: no mass rebuild, no registry push, no service
Dockerfile changed.