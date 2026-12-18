# DAT-05 - HYDAT bulk lane

**Status: measured; the offline bulk slice is proven. The hosted lane has since
landed — see [DAT-05 hosted HYDAT](DAT-05-HYDAT-HOSTED.md); this document is the
offline proof it was built from.**

Receipt: [2026-12-08 offline slice](evidence/2026-12-08/dat-05-hydat-bulk-slice.json).
Earlier evidence: [HYDAT bulk lane design](evidence/2026-12-02/dat-05-hydat.md) -
[design receipt](evidence/2026-12-02/dat-05-hydat.json) -
[November replay of the same release](evidence/2026-11-29/federal-hydrometric-data-replay.json).

HYDAT is a separate disk-backed bulk lane, not part of the hosted station catalogue and not a
Publications collection. The 2026-10-19 SQLite release was already retained locally; this slice
proves it offline without downloading anything.

## Measured inventory

| Item | Measured |
| --- | ---: |
| Station IDs, en / fr catalogue editions | 8,057 / 8,057 |
| HYDAT stations | 8,057 |
| HYDAT tables (no views) | 33 |
| ANNUAL_INSTANT_PEAKS rows | 183,736 |
| ANNUAL_STATISTICS rows | 202,651 |
| DLY_FLOWS rows | 1,784,491 |
| DLY_LEVELS rows | 845,942 |
| Rows in all 33 tables | 3,732,333 |
| Languages | en + fr station catalogue; HYDAT is one language-neutral SQLite artifact |
| Source bytes, referenced objects | 312,627,139 (298.1 MiB) |
| Source bytes, on disk (37 objects) | 333,054,044 (317.6 MiB) |
| - unreferenced (stale) objects | 10 files / 20,426,905 |
| HYDAT zip, compressed | 279,999,388 (267.0 MiB) |
| Hydat.sqlite3, uncompressed | 1,302,107,136 (1.21 GiB) |
| Index bytes (45 indexes) | 92,910,592 (88.6 MiB) |
| Table bytes | 1,209,195,520 |
| Database bytes (1,024-byte pages) | 1,302,107,136 |

The manifest is 5,756,347 bytes with 27 source receipts. The HYDAT zip has exactly one member,
`Hydat.sqlite3`, and is the only language edition of that release.

## Storage and refresh budget

| Budget | Bytes |
| --- | ---: |
| At rest: referenced sources + manifest | 318,383,486 (303.6 MiB) |
| Retained package: 20 chunks + manifest + bootstrap | 325,190,584 (310.1 MiB) |
| Peak build space, planned (member + package) | 1,627,297,720 (1.52 GiB) |
| Peak build space, measured | 1,379,749,888 (1.28 GiB) |
| Free disk before / after the run | 9,204,645,888 (8.57 GiB) / 9,785,565,184 (9.11 GiB) |
| Lowest free disk observed | 7,824,896,000 (7.29 GiB) |
| Stated workstream constraint | 13 GiB (13,958,643,712) |
| Headroom against 13 GiB after at-rest + peak | 11.42 GiB |
| Headroom against measured free space after the run | 9.11 GiB |

**Refresh model.** A weekly directory-listing probe
(`https://collaboration.cmc.ec.gc.ca/cmc/hydrometrics/www/`, 5,059 bytes in this archive) compares
the dated `Hydat_sqlite3_YYYYMMDD.zip` id with the retained one. Unchanged id: idempotent skip,
zero payload bytes. Changed id: download the new zip once (~280 MB), extract the single member
with the 2.5 GB bound and a `member + 256 MB` free-space check, integrity-gate it, re-capture the
package and replay. The release cadence looks monthly-ish from the dated release ids; only
2026-10-19 is retained here, so the cadence is inferred, not measured. Cost per accepted release
on this host: ~280 MB download (network time not measured offline) plus ~1.28 GiB measured peak
and about one minute of local work.

## The slice

```sh
# Offline slice: acquire -> retain -> replay -> receipt (network denied)
sandbox-exec -p '(version 1)(allow default)(deny network*)' \
  /opt/homebrew/bin/python3 scripts/dat-05-hydat-bulk-slice.py \
  --archive /Users/ladmin/WebProjects/civicsignal/data/corpus/federal-hydrometric-data/2026-11-29/latest.json \
  --package data/corpus/federal-hydrometric-data-bulk/package \
  --scratch /private/var/folders/f3/n5tk3w792px0vctvqjytc6t00000gn/T/opencode/dat-05-hydat-slice \
  --receipt docs/evidence/2026-12-08/dat-05-hydat-bulk-slice.json

# Independent cross-check with the existing collector (same sandbox)
sandbox-exec -p '(version 1)(allow default)(deny network*)' \
  /opt/homebrew/bin/python3 scripts/federal-hydrometric-data.py \
  --verify-archive /Users/ladmin/WebProjects/civicsignal/data/corpus/federal-hydrometric-data/2026-11-29/latest.json
```

The runner reuses `services/institution-coverage/container/snapshot.py` for content-addressed
capture/restore and `scripts/lib/parliament_intake.py` for atomic writes. It copies no chunking or
restore logic.

**Acceptance checks (all passed).**

- Extracted and restored `Hydat.sqlite3` are both 1,302,107,136 bytes with sha256
  `a2c84de258187fb91645beea56b954c4b7bd363786660c21bf48b78cb7ec315a`.
- Two replay passes over the restored copy, each on a fresh read-only immutable connection and
  hashed as canonical JSON, both give
  `429cbf1d481cf69b88c2718b67e01fabe3e42920524a77ae14bcaed07fc89410`.
- `PRAGMA quick_check` is `ok`; `VERSION` has one row (`1.0`, `2026-10-19 07:27:03.999`);
  33 tables; 8,057 stations.
- Series parity matches the recorded rows, first/last year and distinct stations for all four
  series (the parity table is in the receipt).
- The existing `--verify-archive` replay exits 0 with 27 sources verified, 8,057 stations per
  language, 8,057 shared station IDs, 15 shared-station field differences and hydatDate
  2026-10-19.

**Proves:** the retained archive holds the recorded HYDAT release; its single SQLite member can be
extracted within bounds, integrity-gated, retained as a content-addressed package, and restored
byte-for-byte from retained chunk bytes only; the replay measurements reproduce the recorded facts
and are deterministic across two passes.

**Does not prove:** any hosted lane, upload, serving or deployment; the live download path or its
timing; that 2026-10-19 is still the latest release (no network in this task); refresh cadence,
retention policy, licence terms for redistribution, or a station-level query API.

## Open decisions

1. **What history to expose** - full HYDAT (1850-2026), a recent window, or the station table plus
   daily series.
2. **Retention** - how many dated releases to keep, and zip-only vs zip + package, given the
   11-13 GiB budget.
3. **Refresh cadence and owner** - weekly probe with download on change, who runs it, and whether
   same-id revisions need re-checking.
4. **Lane placement** - a dedicated disk-backed service vs the institution-coverage bulk path.
