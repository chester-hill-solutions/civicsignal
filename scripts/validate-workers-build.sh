#!/usr/bin/env bash
set -euo pipefail

export CI=true WRANGLER_SEND_METRICS=false CIVICSIGNAL_WORKERD_TESTS=1

bun install --frozen-lockfile
bun run validate
python3 -I -B test/protected-state-d1-owned.test.py
python3 -B -m unittest discover -s test -p 'test_*.py'
python3 -B test/parliament-votes.test.py
python3 -B -m unittest scripts.lib.test_wq_catalog
bun run build
