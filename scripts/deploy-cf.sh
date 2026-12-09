#!/usr/bin/env bash
# Ordered deploy entrypoint for the cf-converted projects (G-11).
#
# Targets, in dependency order:
#   1. api-worker        (services/api-worker, worker "civicsignal")
#   2. home              (services/home, worker "civicsignal-home";
#                         binds the API worker above, so it goes second)
#   3. pipeline-control  (services/pipeline-control, shadow scheduler LAST)
#
# Default behaviour is a printed plan only. Nothing is built or deployed
# unless --dry-run or --execute is given explicitly:
#   scripts/deploy-cf.sh                 print the plan, exit 0
#   scripts/deploy-cf.sh --dry-run       per-service bun install + cf build +
#                                        cf deploy --dry-run per target
#
# Install bun is picked per target by lockfileVersion: the repo pin (1.3.5)
# everywhere it can parse the lockfile, and the newer ~/.bun/bin/bun only
# where a lockfileVersion 2 lockfile (services/api-worker, verified
# 2026-12-06) is otherwise unparseable. Install is --frozen-lockfile either way.
#   scripts/deploy-cf.sh --execute       cf build + cf deploy per target
#   scripts/deploy-cf.sh --execute --only home
#   scripts/deploy-cf.sh --execute --migrate   also apply pipeline-control
#                                        D1 migrations before its deploy
#   scripts/deploy-cf.sh --execute --no-verify skip the post-deploy public
#                                        surface verification (offline only)
#
# After an --execute deploy of api-worker or home, the surface is verified over
# HTTPS by scripts/verify-public-surface.ts. A deploy that reports a new
# version while the hostname still serves older behaviour fails the run:
# "deployed" is not "working" (2026-12-09: a concurrent checkout deployed a
# pre-api-surface Home over the surface and the deploy still reported success).
#
# This script NEVER touches pipeline_flags.starts_enabled. The shadow
# scheduler must stay at starts_enabled=0 until a human flips it; verify
# read-only with the query in docs/deploy-entrypoint.md. Any argument
# mentioning starts_enabled or pipeline_flags is refused outright.
set -u

ACCOUNT_ID="${CLOUDFLARE_ACCOUNT_ID:-ad5ec479b9a421faa2ed06c3d1c2b23a}"
PIPELINE_CONTROL_DB="5e5fc4d7-2e83-4059-b163-69698e2b5af4"
MODE="plan"
ONLY=""
MIGRATE=0
TAG=""
VERIFY=1

usage() {
  sed -n '2,28p' "$0" | sed 's/^# \{0,1\}//'
}

for arg in "$@"; do
  case "$arg" in
    *starts_enabled*|*pipeline_flags*)
      echo "refusing: this entrypoint never changes pipeline_flags.starts_enabled" >&2
      exit 2
      ;;
  esac
done

while [ $# -gt 0 ]; do
  case "$1" in
    --dry-run) MODE="dry-run" ;;
    --execute) MODE="execute" ;;
    --migrate) MIGRATE=1 ;;
    --no-verify) VERIFY=0 ;;
    --only) shift; ONLY="${1:-}" ;;
    --account) shift; ACCOUNT_ID="${1:-}" ;;
    --tag) shift; TAG="${1:-}" ;;
    -h|--help) usage; exit 0 ;;
    *) echo "unknown argument: $1" >&2; usage >&2; exit 2 ;;
  esac
  shift
done

if [ -n "$ONLY" ]; then
  case "$ONLY" in
    api-worker|home|pipeline-control) ;;
    *) echo "unknown target: $ONLY (api-worker|home|pipeline-control)" >&2; exit 2 ;;
  esac
fi

repo_root="$(cd "$(dirname "$0")/.." && pwd)"
cd "$repo_root" || exit 1

steps=(
  "api-worker services/api-worker civicsignal"
  "home services/home civicsignal-home"
  "pipeline-control services/pipeline-control civicsignal-stage-pipeline-control"
)

pick_install_bun() {
  lock_version=""
  if [ -f "$1/bun.lock" ]; then
    lock_version=$(sed -n 's/.*"lockfileVersion":[[:space:]]*\([0-9][0-9]*\).*/\1/p' "$1/bun.lock" | head -1)
  fi
  if [ "$lock_version" = "2" ] && [ -x "$HOME/.bun/bin/bun" ]; then
    echo "$HOME/.bun/bin/bun"
    return 0
  fi
  if [ -x "$HOME/opencode/bun135/bin/bun" ]; then
    echo "$HOME/opencode/bun135/bin/bun"
    return 0
  fi
  command -v bun
}

# The deploy is not done until the hostname serves what was deployed.
verify_surface() {
  name="$1"
  [ "$MODE" = "execute" ] || return 0
  [ "$VERIFY" = "1" ] || { echo "   verify: skipped (--no-verify)"; return 0; }
  case "$name" in
    api-worker|home) ;;
    *) return 0 ;;
  esac
  echo "   verify: public surface after $name"
  (cd "$repo_root" && bun scripts/verify-public-surface.ts) || {
    echo "deploy-cf: $name deployed but the public surface does not serve it" >&2
    return 1
  }
}

run_target() {
  name="$1"; dir="$2"; worker="$3"
  echo "== $name ($worker) in $dir =="
  if [ "$MODE" = "plan" ]; then
    echo "   (cd $dir && <install-bun by lockfileVersion> install --frozen-lockfile && bun run build)"
    if [ "$name" = "pipeline-control" ] && [ "$MIGRATE" = "1" ]; then
      echo "   cf d1 migrations apply $PIPELINE_CONTROL_DB --dir services/pipeline-control/migrations"
    fi
    echo "   (cd $dir && CLOUDFLARE_ACCOUNT_ID=$ACCOUNT_ID cf deploy --dry-run$([ -n "$TAG" ] && echo " --tag $TAG"))"
    return 0
  fi
  if [ "$name" = "pipeline-control" ] && [ "$MIGRATE" = "1" ]; then
    CLOUDFLARE_ACCOUNT_ID="$ACCOUNT_ID" cf d1 migrations apply "$PIPELINE_CONTROL_DB" \
      --dir services/pipeline-control/migrations || return 1
  fi
  install_bun="$(pick_install_bun "$dir")"
  echo "   install bun: $install_bun ($("$install_bun" --version 2>/dev/null))"
  (cd "$dir" && "$install_bun" install --frozen-lockfile) || return 1
  (cd "$dir" && PATH="$(dirname "$install_bun"):$PATH" bun run build) || return 1
  if [ "$MODE" = "dry-run" ]; then
    (cd "$dir" && CLOUDFLARE_ACCOUNT_ID="$ACCOUNT_ID" cf deploy --dry-run ${TAG:+--tag "$TAG"}) || return 1
  else
    (cd "$dir" && CLOUDFLARE_ACCOUNT_ID="$ACCOUNT_ID" cf deploy ${TAG:+--tag "$TAG"}) || return 1
    verify_surface "$name" || return 1
  fi
}

echo "deploy-cf: mode=$MODE account=$ACCOUNT_ID only=${ONLY:-all} migrate=$MIGRATE"
command -v cf >/dev/null 2>&1 || { echo "cf CLI not on PATH" >&2; exit 1; }
bun_version="$(bun --version 2>/dev/null || echo none)"
if [ "$bun_version" != "1.3.5" ]; then
  echo "warning: bun is $bun_version, repo pin is 1.3.5 (~/opencode/bun135/bin/bun)" >&2
fi

failures=0
for step in "${steps[@]}"; do
  # shellcheck disable=SC2086
  set -- $step
  if [ -n "$ONLY" ] && [ "$1" != "$ONLY" ]; then continue; fi
  run_target "$1" "$2" "$3" || failures=$((failures + 1))
done

if [ "$MODE" = "plan" ]; then
  echo "plan only: re-run with --dry-run to build without uploading, or --execute to deploy."
  exit 0
fi
if [ "$failures" -gt 0 ]; then
  echo "deploy-cf: $failures target(s) failed" >&2
  exit 1
fi
echo "deploy-cf: done (starts_enabled untouched; verify read-only per docs/deploy-entrypoint.md)"