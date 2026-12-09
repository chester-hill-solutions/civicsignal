# DAT-05 - hosted HYDAT bulk lane

**Status: deployed; the 2026-10-19 release is retained, ingested and served by real occurrences.**

The hosted lane is a dedicated Worker (`civicsignal-stage-dat-05`) with its own D1 serving
database and R2 archive. It is not the institution-coverage container and not a Publications
collection: HYDAT is a 280 MB zip holding one 1.21 GiB SQLite database, which needs its own
storage, its own retention and its own query shape.

Receipt: [2026-12-08 hosted occurrence](evidence/2026-12-08/dat-05-hydat-hosted.json).
Earlier work: [HYDAT design](evidence/2026-12-02/dat-05-hydat.md) - the offline bulk slice on
`swarm/dat-05-hydat-slice` proved the archive, extraction, integrity gate and replay locally.

## Accepted defaults

| Question | Decision |
| --- | --- |
| History | Retain the full HYDAT release; serve the station table plus the daily series with year scoping |
| Retention | The latest two dated releases, each as zip + member package; older ones are pruned |
| Refresh | A weekly directory probe; download only when the dated release id changes; owned by this bulk lane, not the daily control plane |
| Lane placement | A dedicated DAT-05 bulk service with its own serving database |

## What is deployed

| Resource | Name |
| --- | --- |
| Worker | `civicsignal-stage-dat-05` (Workflow `Dat05Refresh`, cron `0 4 * * MON`) |
| D1 | `civicsignal-stage-dat-05` |
| R2 | `civicsignal-stage-dat-05` |

## Shapes

**Probe.** Every Monday the Workflow reads the publisher directory
(`https://collaboration.cmc.ec.gc.ca/cmc/hydrometrics/www/`) and compares the newest
`Hydat_sqlite3_YYYYMMDD.zip` with the retained release pointer. An unchanged id finishes with an
idempotent receipt and zero payload bytes.

**Retain.** A changed release is streamed once: the zip and its single `Hydat.sqlite3` member are
captured as 16 MiB content-addressed chunks (each chunk named by its SHA-256 and written
conditionally, so a repeat writes nothing). The member is then read back through the same chunks
and gated: SQLite header and page count, schema, `VERSION` internal date matching the public
release id, and exactly 8,057 stations. Only then is the release manifest recorded and the
pointer advanced. Pruning keeps the two newest dated releases and deletes older prefixes.

**Serve.** Ingestion walks the retained member once per series and records, per station, series and
year, the rowid range holding it. The station table (8,057 rows) and those ranges live in D1; the
daily values stay in the retained HYDAT. A query is therefore a D1 index read plus a handful of
HYDAT pages:

- `GET /stations/<id>` - station fields, release identity and per-series coverage.
- `GET /stations/<id>/daily?series=flow&year=2025` - that year's daily values, projected from
  HYDAT's monthly rows (one row per month holds up to 31 day columns).

The reader is a bounded SQLite b-tree reader over R2 (services/dat-05/sqlite.ts): it never loads
the database, only the pages a scan or query touches, cached in 1 MiB blocks.

## Why the values stay in HYDAT

HYDAT holds 76.7 million non-null daily values (53.2M flow, 23.6M level). Copying them into D1
would be hundreds of megabytes and millions of writes for no serving gain: the daily tables are
clustered by station and year, so a year is a short rowid range read from the retained pages.
The D1 index is the small thing; the release is the source.

## Budget

| Item | Measured |
| --- | ---: |
| Publisher zip | 279,999,388 (267.0 MiB) |
| Extracted member | 1,302,107,136 (1.21 GiB) |
| Retained per release (zip chunks + member chunks + manifests) | 1,582,106,524 (1.47 GiB) |
| Retained at the two-release retention | ~3,164,213,048 (2.95 GiB) |
| R2 objects now (one release plus manifests, pointer and run receipts) | 101 objects, 1,582,148,791 bytes |
| D1 rows (8,057 stations + 172,129 flow years + 81,509 level years) | 261,695 rows, 29,466,624 bytes |
| One complete occurrence (probe, retain skip, both indexes, activate, verify) | 4 min 19 s |

## What is proven

- A real occurrence probed the publisher directory, downloaded the dated release, retained it as
  content-addressed chunks and gated it; it then failed on nine HYDAT stations with a null status
  (fixed by serving the absence). The next occurrence ingested and activated the same retained
  release.
- A station lookup and a year-scoped daily query answered from the retained release.
- Probe idempotency, retention pruning and both serving queries are covered by tests
  (test/dat-05-retain.test.ts, test/dat-05-serving.test.ts) over a real SQLite fixture.

## What is not proven

- Serving traffic at scale, caching and a public route (the Worker is private, `workers_dev` off).
- The live refresh path for a *new* release id (the 2026-10-19 release is the only one the publisher
  currently lists; a second release has not been observed through the lane).
- Licence terms for redistributing HYDAT-derived values.
- Replaying the Worker's chunk format with the Python runner: the chunks are content-addressed
  member bytes, and the offline runner's package is a gzipped tar. The release manifest records
  both hashes so the member can be re-derived and compared.
