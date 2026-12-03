# DAT-05 — HYDAT bulk lane

**Conclusion:** HYDAT is a separate disk-backed bulk lane, not part of the
hosted station catalogue and not a Publications collection.

## Measured now (no download)

- Official dated release `https://collaboration.cmc.ec.gc.ca/cmc/hydrometrics/www/Hydat_sqlite3_20261019.zip`, dated **2026-10-19**, listed with `Hydat_mdb_20261019.zip`.
- **279,999,388 bytes** (~267 MiB) compressed, via HTTP HEAD; member `Hydat.sqlite3` ≤ 2.5 GB; internal version-date must match; exactly one member; `PRAGMA quick_check`; uncompressed + 256 MB free disk. Total scratch budget ~3.0 GB.
- `scripts/federal-hydrometric-data.py --include-hydat` already implements exactly this bounded selector and replay; **reuse, do not fork.**

## What is already proven

The hosted DAT-05 slice (bilingual **station catalogue**, 8,057 stations, ~33 MB, ~11 s) is unaffected. A prior local replay
(`docs/evidence/2026-11-29/federal-hydrometric-data-replay.json`) on the **same Oct-19 release** verified all 8,057 station IDs
against live inventory, the four recorded series counts, daily level/flow monthly rows, and reproduced from retained bytes.

## Why not Publications

Acquisition downloads ~280 MB and extracts up to 2.5 GB SQLite; Publications has a 540 s acquisition cap (7200 max), a 4 GiB
container and no scratch-disk guarantee. Retry cannot create disk or raise the member bound.

## Recommended shape

Reuse the **Institution coverage bulk** pattern (`services/institution-coverage`, `federal-bulk`/`hosted_federal_bulk`,
content-addressed chunks, verified replay) or a dedicated disk-backed service. Phases: download exact zip once + sha256 →
extract with byte bound, retain content-addressed → integrity + schema checks → read-only queries → replay from retained bytes
with no network. Cadence weekly with idempotent skip when the release id is unchanged. Disk ~3.0 GB + ~280 MB retained.

## Smallest first hosted proof

Not the 2.5 GB single manifest. Either a **scoped partition** — one station or one year of one series replayed from retained
sqlite — or full station table + `DAILY_LEVELS`/`DAILY_FLOWS` for one year. Prove byte-parity on that slice first.

This investigation downloads **0 bytes** of payload; size was measured via HEAD.
