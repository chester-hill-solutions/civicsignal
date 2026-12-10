# DAT-05 — compact station projection

**Decision:** stop carrying the publisher's full hydrometric feature collection.
The hosted lane now keeps a compact station projection and records what changed
between runs in the receipt.

## What changed

| Before | After |
| --- | --- |
| Weekly, Sundays 21:00 UTC | Monthly, first at 21:00 UTC |
| 8,057 records with every `properties` field plus `geometry` | 8,057 records with number, bilingual name and status, jurisdiction, real-time flag, point |
| Every page re-stored each run | Per-request `timeStamp` removed before hashing, so an unchanged page keeps one object |
| No change history | Receipt `verification.stationChanges` lists additions, removals, status and identity changes |

## Measured

- A live 1,000-record page is **2.08 MB**; nine pages per language is about
  **33 MB of raw publisher bytes** per run. The page carries a top-level
  `timeStamp` that changes on every request, so before this change every page
  object was byte-unique and every weekly run re-stored all of it.
- One full record projects from about **690 bytes to 261 bytes** raw. The
  inventory snapshot falls from about **0.58 MB to 0.32 MB** compressed, and the
  duplicate inventory written beside it falls by the same amount.
- Steady state after the first run is therefore the compact inventory plus any
  page the publisher actually changed — not 33 MB a week.

The projection, not the cadence, is what makes unchanged data cost nothing. The
monthly cadence is right because the catalogue changed 15 ways in a year.

## Contract

- `SCHEMA_CATALOGUE` is 3. `collect()` emits the projection and
  `catalogue_coverage()` names the retained fields.
- `SCHEMA_CATALOGUE_FULL` stays 2 and replays through `collect_catalogue_full`,
  so retained full archives remain verifiable.
- `hydrometric_changes()` in `services/publications/run.py` compares the current
  projection with the previous retained run and caps the receipt list at 500
  entries with a `truncated` flag.
- The HYDAT bulk path is unchanged and still requires `--include-hydat`.

## Not changed

Serving. The station projection is still archived, not queryable. Live flow and
level observations, the other environment and energy series, and the historical
HYDAT bulk lane remain open.
