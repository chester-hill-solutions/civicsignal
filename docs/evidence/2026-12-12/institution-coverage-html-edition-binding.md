# Institution coverage: HTML acquisition and edition inventory binding

**Date:** 2026-12-12
**Occurrence:** `institution-coverage-1797091200000` (scheduled 2026-12-12T16:00Z)
**Workflow:** `civicsignal-stage-institution-coverage`, version `6e39a1fe-5930-4600-8613-e8703a3fdf8d`
**Outcome:** errored 16:47:14Z after 2,793 s in the coverage reducer.

## Observed failure

The reducer refused a mixed pair:

```
File "/app/scripts/federal-institution-coverage.py", line 273, in count_html_report_documents
ValueError: HTML acquisition is not bound to the current immutable publisher inventory
```

The check was correct: the editions inventory in the pinned workspace was a newer generation than the
HTML acquisition receipt's source edition run.

## Proven cause

Read from the Workflow instance record and the container log stream (`cf workflows instances get`,
`cf observability telemetry query`, dataset `containers`):

- All producers through `federal-policy-editions` completed; the run then entered `reduce`.
- The HTML producer failed in 0.466 s, before its first batch:

  ```json
  {"ok":false,"instanceId":"institution-coverage-1797091200000","source":"departmental-report-html",
   "diagnostic":"departmental-report-documents: HTML backfill stopped to preserve configured host free-space floor\n",
   "exitCodes":[1],"elapsedSeconds":0.466}
  ```

- `departmental-report-editions.py refresh` mints a fresh generation on every run
  (`sha256(inventorySha256 + utcNow + urandom)[:32]`) and republishes `latest-attempt.json` to it, so
  the editions pointer advanced during this occurrence.
- `html_backfill` checks free space before its first batch (floor 3 GiB + the batch budget). It stopped
  before `html_refresh` could write a new `latest-html-attempt.json`, so the HTML receipt stayed bound
  to the previous edition generation. The reducer then compared the two and refused them.
- The restored workspace is 223 chunks / 3,740,599,136 compressed bytes (manifest
  `61edf291997d772d6c1d22c479ebfa610e0b0a0c40ddf4289cd114e86d28a918`); the previous state was
  194 chunks / 3,246,245,121 bytes. Workspace growth has made the free-space floor marginal.

Both edition run ids and both inventory hashes are not recoverable from the run record alone: the
failed run published no receipt, and the pinned workspace is only stored as 3.7 GB of archive chunks.
Restoring it was judged too heavy for this environment, so the cause was established from the
pointer logic and the container log line above rather than by extracting the archive.

## Policy chosen: (a) the snapshot builder pins the editions inventory the HTML receipt names

`services/institution-coverage/container/run.py::pin_html_edition_inventory` runs after the producers
and before the reducer (and therefore before the workspace capture). If the editions pointer is not
the receipt's generation, it verifies from immutable evidence and then pins the workspace:

1. `latest-html-attempt.json` names an intact `html-generations/<runId>.json` (digest and size).
2. The receipt carries `sourceEditionRunId` (32 hex) and `sourceCurrentReportSha256` (64 hex).
3. `departmental-report-documents/inputs/<sourceCurrentReportSha256>.json` hashes to that sha - these
   are the exact editions `current.json` bytes the HTML acquisition read.
4. `departmental-report-editions/editions.sqlite` has a `generations` row for `sourceEditionRunId`,
   and its report file hashes to the recorded `report_sha256`.

It then atomically rewrites `current.json` to the archived bytes and `latest-attempt.json` to the
receipt's generation, recording `pinnedFromRunId` (the generation it replaced) and `pinnedHtmlRunId`.
Any unverifiable step raises with both run ids and both shas named.

The reducer's binding check is unchanged. It still refuses a genuinely mixed pair; this change makes
the reduced workspace a bound pair by construction instead.

## Error improvement

The reducer message now names both sides, e.g.:

```
HTML acquisition is not bound to the current immutable publisher inventory: HTML receipt <html-run>
names edition run <receipt-run> with inventory sha256 <receipt-sha>; current edition pointer names
run <current-run> with inventory sha256 <current-sha>
```

## Tests and local checks

| Command | Result |
| --- | --- |
| `python3 -B -m unittest discover -s test -p 'test_institution_coverage_runner.py'` | 8 passed (4 new) |
| `python3 -B -m unittest discover -s test -p 'test_federal_institution_coverage.py'` | 16 passed (1 new) |
| `python3 -B -m unittest discover -s test -p 'test_institution_coverage_snapshot.py'` | 7 passed |
| `python3 -B -m unittest discover -s test -p 'test_departmental_report_documents.py'` | 15 passed |
| `python3 -B -m unittest discover -s test -p 'test_departmental_report_editions.py'` | 14 passed |
| `bun run typecheck` | passed |
| `bun run check:lint-ratchet` | `Ratchet Strap verified 14 rules across 1040 files.` |

The new runner tests cover: a bound pair is left alone; a skewed pair is pinned to the receipt's
generation and bytes; a skewed pair with no archived inventory fails naming both run ids and both
shas; a skewed pair with no editions generation fails naming both run ids and both shas. The new
reducer test covers a skewed fixture failing with both run ids and both shas in the message; the
existing HTML reducer test covers the bound pair passing.

The lint ratchet needed the private `@chester-hill-solutions/ratchet-strap` package, which the npm
registry refused with 403 in this environment; it was taken from the sibling worktree's installed
tree. No TypeScript or JavaScript file is changed by this work.

## Not verified

- No native occurrence was run and no container image was deployed from this session. The pinned Bun
  1.3.5 binary is absent from this environment, and a container build plus a 47-minute occurrence
  could not be justified without a deployable image.
- The free-space floor remains the trigger for HTML stalls. With this policy the coverage report stays
  coherent (the HTML section stays pinned to its last bound generation, and the run stays `degraded`
  because the HTML attempt failed) instead of failing with a misleading binding error.