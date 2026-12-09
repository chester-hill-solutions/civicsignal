# DAT-05 - hosted HYDAT bulk lane

**Status: deployed; the 2026-10-19 release is retained, ingested and served by real occurrences. An unchanged release id is confirmed against the source, and the zip chunks are pruned after the member is verified.**

The hosted lane is a dedicated Worker (`civicsignal-stage-dat-05`) with its own D1 serving
database and R2 archive. It is not the institution-coverage container and not a Publications
collection: HYDAT is a 280 MB zip holding one 1.21 GiB SQLite database, which needs its own
storage, its own retention and its own query shape.

Receipts: [2026-12-08 hosted occurrence](evidence/2026-12-08/dat-05-hydat-hosted.json),
[2026-12-09 hardening occurrence](evidence/2026-12-09/dat-05-hardening.json).
Earlier work: [HYDAT design](evidence/2026-12-02/dat-05-hydat.md) - the offline bulk slice on
`swarm/dat-05-hydat-slice` proved the archive, extraction, integrity gate and replay locally.

## Accepted defaults

| Question | Decision |
| --- | --- |
| History | Retain the full HYDAT release; serve the station table plus the daily series with year scoping |
| Retention | The latest two dated releases, each as a verified member package; zip chunks are pruned after the member is verified |
| Refresh | A weekly directory probe; an unchanged dated id is confirmed against the source (HEAD validators plus the zip central directory over a byte range), and a download happens only when the id or the bytes differ |
| Silent revision | A changed artifact under the same dated id is captured again under that id and activated as a new revision; the previous revision stays active until then |
| Zip retention | Prune after activation; the member and the zip's recorded identity are kept |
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
`Hydat_sqlite3_YYYYMMDD.zip` with the retained release pointer. When the id is new, the
release is changed by definition. When the id is unchanged, the probe HEADs the release URL
and compares content-length, ETag and Last-Modified with the identity recorded at retain
time, then reads the zip's central directory over an HTTP byte range (at most 64 KiB) and
compares the member's declared size and CRC-32. Any difference counts as changed. Without
at least one strong check (a validator or the CRC) a release is unconfirmed, never assumed
unchanged.

**Retain.** A changed release is streamed once: the zip and its single `Hydat.sqlite3` member are
captured as 16 MiB content-addressed chunks (each chunk named by its SHA-256 and written
conditionally, so a repeat writes nothing). The member is then read back through the same chunks
and gated: SQLite header and page count, schema, `VERSION` internal date matching the public
release id, and exactly 8,057 stations. Only then is the release manifest recorded and the
pointer advanced. When the id is unchanged but the source identity is not, the same prefix is
captured again: new chunks sit beside the old ones, `release.json` is replaced with a
compare-and-swap only after the member passes the gate, and the old member chunks stay
readable. Nothing is deleted before a verified replacement; the old D1 revision stays active
until the new one is activated. Pruning keeps the two newest dated releases and never deletes
the release the pointer names.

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

## Zip retention

The publisher zip is 279,999,388 bytes of the 1,582,106,524 retained per release (17.7%);
the member package is 1,302,107,136. Ingestion and serving read the member only, so after a
release is activated its zip chunks are pruned - and only after the member has been replayed
out of R2 and checked against its recorded SHA-256. The manifest keeps the zip's size,
SHA-256, chunk count and source identity, so a re-download can be checked against it. The
first hardening occurrence removed 17 zip objects (279,999,388 bytes) and kept 78 member
chunks.

**Guarantee given up:** byte-for-byte restore of the publisher's original zip from our
storage. What remains is exact restore of the verified SQLite member (what is served), plus
the recorded identity of the zip and a public, dated source to fetch it again. At the
two-release retention this saves 559,998,776 bytes (534 MiB): 3.16 GB becomes 2.60 GB.

## Licence

HYDAT-derived serving terms are recorded in [LICENCE-REGISTER.md](LICENCE-REGISTER.md):
Open Government Licence - Canada for the published dataset (commercial use permitted with
attribution), ECCC's data-server end-use licence, and the Water Office's byline plus
no-raw-resale condition. Serving responses carry "Data Source: Environment and Climate Change
Canada"; the raw database is never emitted. A public route remains a product decision.

## Budget

| Item | Measured |
| --- | ---: |
| Publisher zip | 279,999,388 (267.0 MiB) |
| Extracted member | 1,302,107,136 (1.21 GiB) |
| Retained per release after pruning (member chunks + manifests) | 1,302,107,136 + manifests (~1.21 GiB) |
| Retained at the two-release retention | ~2,604,214,272 (2.43 GiB) |
| R2 objects now (one pruned release, manifests, pointer and run receipts) | 84 objects |
| D1 rows (8,057 stations + 172,129 flow years + 81,509 level years) | 261,695 rows, 29,466,624 bytes |
| One complete occurrence (probe, retain skip, both indexes, activate, verify, prune) | 3 min 00 s |

## What is proven

- An unchanged release id is confirmed against the live publisher: content-length, ETag,
  Last-Modified and the member's central-directory size/CRC all matched on 2026-12-09, and no
  payload bytes moved.
- A silent revision (same id, same length and validators, different member bytes) is detected,
  captured again and activated as a new revision; the previous revision stays active through a
  failed re-ingest. Covered by tests over a real SQLite fixture.
- The zip chunks are pruned only after the member replays to its recorded hash; the member
  restore path and the refusal to prune an unrestorable member are tested.
- A real occurrence probed the publisher directory, downloaded the dated release, retained it as
  content-addressed chunks and gated it; it then failed on nine HYDAT stations with a null status
  (fixed by serving the absence). The next occurrence ingested and activated the same retained
  release.
- A station lookup and a year-scoped daily query answered from the retained release, before and
  after the zip prune.

## What is not proven

- Serving traffic at scale, caching and a public route (the Worker is private, `workers_dev` off).
- The live refresh path for a *new* release id (the 2026-10-19 release is the only one the publisher
  currently lists; a second release has not been observed through the lane).
- A silent revision observed in the wild: no such revision was published, so the replacement path
  is covered by tests with a deliberately inconsistent publisher, not by a real occurrence.
- Replaying the Worker's chunk format with the Python runner: the chunks are content-addressed
  member bytes, and the offline runner's package is a gzipped tar. The release manifest records
  both hashes so the member can be re-derived and compared.

## Remaining decisions

- Whether to expose a public serving route, and under which product host (Chief of Staff).
- Whether D1 revision retention should diverge from R2 release retention (both are two today).