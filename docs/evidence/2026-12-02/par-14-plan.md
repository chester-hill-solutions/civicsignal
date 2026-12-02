# PAR-14 — committee meeting notices: bounded hosted plan

**Decision.** Host the House and joint **meeting-notice** layer first. Extend the
existing `services/committee-replay` container with an acquire phase; keep the
linked-original lane (minutes, evidence, briefs, reports, responses, exhibits)
local until it has a resumable, incremental intake. This is a scope decision, not
a claim that the family is hosted. Measurements and receipts are in
[`par-14.json`](par-14.json).

## Scope now vs later

| Now (first occurrence) | Later | Not in this lane |
|---|---|---|
| 61 House/joint directory entries per language, 244 Work/Meetings indexes, 1,483 paired notices (2,966 editions across both languages). Retain index and notice bytes. | Minutes and evidence HTML (the 9,375 EN / 9,417 FR searchable records), then briefs/reports/responses and Senate notices. | The full 8.9 GB corpus re-download; public serving. D-08 remains the gate. |

The notice layer is the family's headline count and the parent every other record
hangs from. It is 246 index pages and 2,966 notice pages, estimated 1.5 GB raw
and 0.3–0.4 GB compressed; the collector skips the 1,346 study pages that exist
only to list briefs.

## Phases

Measured on a cold slice: House SECU, both languages, 60 meetings, 784 records.
The slice is 1/30 of the retained corpus by bytes (297 MB of 8.9 GB) and by
searchable records (307 / 9,375 EN).

| Phase | Existing operator | Slice | Full projection | Checkpoint today |
|---|---|---:|---:|---|
| Catalogue | `scripts/committee-catalogue.py` | 70 s / 52 indexes | 15–40 min | `catalogue.partial.json`, every 100 indexes; `--resume` |
| Originals | `scripts/committee-download.py --refresh` | 373 s / 657 URLs / 296 MB | 45–120 min | `downloads.sqlite` + `objects/`, every 32 URLs |
| Expansion | `scripts/committee-expand.py` | 69 s / 261 pages / 3 originals | 10–35 min | `publication_facts`; `publication-parts.json` at end |
| Corpus | `scripts/committee-corpus.py` | 29 s / 613 docs / 68,903 passages | 12–30 min | `cc_extracted` per record; `cc_snapshot` after graph |
| Verify | `committee-download.py --verify-only` | 2 s / 659 objects | 1–2 min | read-only |
| Materialize | `materialize-committee-corpus.py` | 5.6 s / 43.7 MB D1 | 3–6 min | one SQLite transaction |

**Slice total: 548 s.** Projected cold full run: **1.4–3.9 h**. The configured
`8 * 60 * 60` in `scripts/refresh-weekly.py` is a timeout, not a measured run;
the only dated full-corpus timing is the hosted replay at 589 s
(`docs/evidence/2026-11-26/committee-offline-replay.json`). The eight hours are
mostly **network re-acquisition**: `--refresh` sets `existing = set()` in
`scripts/lib/committee_files.py:299`, so every run re-fetches all 65,251 files.
Extraction is cached; the replay proves rebuild/materialize is about ten minutes
when the cache is warm.

## Checkpoint

Today each phase has a local cursor but there is no generation cursor. The
proposal is one **occurrence** directory in R2:

```
weekly/committee-intake/<occurrence>/
  state.json              phase, last committed URL, per-language counts, failure
  indexes/<sha256>        retained directory and index bytes
  objects/<sha256>        content-addressed originals
  catalogue.partial.json  parsed index checkpoint
  manifest.json           published only after verification
```

Resume skips URLs already committed for that occurrence and writes objects
idempotently by SHA-256; the prior `manifest.json` stays head until the new one
verifies. This closes four measured gaps: the `--refresh` re-fetch, the
memory-only expansion URL set, the unretained House index bytes, and the
hard-coded Senate cache root at `scripts/committee-catalogue.py:483`.

## Storage

- Slice: 297 MB raw → 89 MB on disk (content-addressed gzip), source SQLite
  43 MB, serving D1 44 MB.
- Full corpus: 8.9 GB logical, 7.65 GB compressed, 65,251 files, 2.2 GB source
  SQLite, 1.39 GB serving. Existing checks require 15 GiB free before restore.
- Notices-only: ~1.5 GB raw, ~0.35 GB compressed, 3,212 objects. Under the
  current 10 GiB input cap; no historical seed.
- A full **fresh** generation beside the retained archive needs roughly twice
  the full-corpus bytes. That is the reason not to start there.

## Cadence

Weekly, **`0 21 * * SUN`**; first candidate 2026-12-06 21:00 UTC, after the
week's minutes normally publish. The existing daily 06:15 calls overlay and the
Saturday 17:30 Senate directory stay independent; do not fold them into this
Workflow. Full index re-crawl monthly, incremental notices weekly once the
since-cutoff selector exists.

## Acceptance

1. One manifest through `archive_inventory` with a top-level `records` list;
   `--verify-archive` replays every notice from retained bytes and checks notice
   number, committee, language and pairing.
2. `coverage` states `noticesPerLanguage: {en: 1483, fr: 1483}`,
   `paired: 1483`, `linkedOriginals: "deferred"`; every source has sha256 and bytes.
3. A ten-object R2 readback matches the manifest; an interrupted run resumes at
   the last committed URL.
4. The 99 committee tests stay green; the notice archive replays through
   `services/committee-replay` with the same per-language counts.
5. A native occurrence receipt exists; until then the row is **Scheduled
   pending**, and serving stays D-08.

## Risks

- **Publisher access.** The French SECU meeting 12 minutes URL returns HTTP 404
  (measured again); notices must fail closed per edition, not fail the run.
- **Volume.** A full weekly re-crawl is 8.9 GB. Do not promote the old weekly
  operator to a cron unchanged.
- **HTML chrome.** House notice pages average ~500 KB, mostly page chrome; parse
  identity from the meeting route and notice text.
- **Senate path.** `senate_notice` ignores `--root`; fix the cache-root
  parameter before adding Senate notices.
- **Serving.** A notice-only preview is not the 9,375/9,417 searchable product.
- **Disk.** Refresh-with-retained-previous exceeds the current 15 GiB check;
  keep the historical lane on its pinned archive.

## What narrowing loses

The 9,375 English and 9,417 French searchable editions, 1,769,377 passages and
569.3 M characters stay at the 2026-11-25 cutoff. Minutes, evidence, briefs,
reports, responses, exhibits and their PDFs are not refreshed; corrections and
removals below the notice layer are not observed; Senate committees are out;
public serving is untouched. The notice layer still gives a complete, replayable
meeting calendar with committee, study and date identity for later layers to
join to.
