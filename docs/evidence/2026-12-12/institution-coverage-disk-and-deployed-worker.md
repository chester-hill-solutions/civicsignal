# Institution coverage: deployed Worker parity and container disk analysis

**Date:** 2026-12-12
**Follow-up to:** `docs/evidence/2026-12-12/institution-coverage-html-edition-binding.md`

## 1. Deployed Worker versus origin/main

I downloaded the serving Worker version and compared it with `origin/main`.

- Worker: `civicsignal-stage-institution-coverage`
- Serving version: `24d65191-117c-4a0b-84cb-c1f83a5acec6` (deployment created 2026-12-09T13:42:31Z,
  annotation `workers/tag: ic-import-gate`)
- Retrieval: `cf workers versions get 24d65191-... --worker-id civicsignal-stage-institution-coverage --include modules`
  (the `worker.js` module is base64 in `content_base64`; 869,449 bytes decoded)
- Main checkout: `origin/main` at `5e0ede1` (before this session's commits)

Findings:

- The bundle contains the scheduled-time floor at its `scheduled` handler:
  `const scheduledTime = Math.floor(event.scheduledTime / 6e4) * 6e4;`
  `origin/main`'s `services/institution-coverage/worker.ts` has the same behaviour:
  `Math.floor(event.scheduledTime / 60_000) * 60_000`.
- That change is commit **`8bb2046` "fix(institution-coverage): floor cron delivery to the calendar occurrence"**,
  and `git merge-base --is-ancestor 8bb2046 origin/main` succeeds: it is already on main.
  My earlier statement that it was deployed but not on main was wrong - it came from the local `main`
  branch in another worktree (`civicsignal-publications-fix`), which is a different line and does not
  contain `8bb2046`. `origin/main` does.
- Comparing every string literal in main's `worker.ts` with the deployed institution-coverage section
  found only bundler differences (`segment =>` rewritten as `(segment) =>`, import paths). The one
  deployed literal that was not in `worker.ts`,
  `"Federal discovery publication pointer changed concurrently."`, is on main at
  `services/federal-register/inventory.ts:168` (an imported module).
- Identifier comparison found only bundler deconflictions (`prefix2`, `occurrence2`, `digest2`,
  `object2`, `progress2`) and object-literal shorthand.
- The deployed bindings (`ARCHIVE`, `CONSULTATIONS_DB`, `COVERAGE`, `RUNTIME`), compatibility date
  (2026-11-26) and flags (`nodejs_compat`) match `services/institution-coverage/wrangler.jsonc`.
- The `ic-import-gate` tag matches the import-closure check that is also on main
  (`services/institution-coverage/Dockerfile:66`, commits `e43030e`/`e5e841a`).

**Conclusion:** no deployed-only behaviour was found, so nothing needed to be recovered into git.
The deployed Worker's institution-coverage code is behaviourally the same as `origin/main`.

## 2. Container disk and the 3 GiB HTML floor

### Where the numbers come from

- `services/institution-coverage/container/run.py` runs the HTML producer as
  `departmental-report-documents.py html-backfill --batch-size 40` (no `--minimum-free-bytes`).
- `scripts/departmental-report-documents.py` defines `MAX_HTML_BYTES = 2 MiB`,
  `MAX_HTML_TARGETS_PER_BATCH = 40`, and `html_backfill(..., minimum_free_bytes = 3 * 1024**3)`.
  Before every batch:
  `free < minimum_free_bytes + batch_size * MAX_HTML_BYTES` stops the backfill.
  With the runner's batch size that floor is **3 GiB + 40 x 2 MiB = 3,305,111,552 bytes (3.078 GiB)**.
- The container is `instance_type: standard-2`. The Cloudflare API schema documents it as
  **1 vCPU, 6 GiB memory, 12 GB disk**; the live app configuration confirms `disk.size_mb: 12000`.
  The only disk knob in `wrangler.jsonc` is the instance type (`standard-3` = 2 vCPU, 8 GiB, 16 GB;
  `standard-4` = 4 vCPU, 12 GiB, 20 GB). There is no `disk` setting in the wrangler config schema.

### What is on the disk (measured from the pinned workspace)

I streamed the 223 chunks of the state manifest the failed occurrence restored
(`61edf291...`, 3,740,599,136 compressed bytes) through gzip and tar without extracting them, and
tallied the tar listing. The workspace is **7.19 GiB uncompressed**:

| Kind | GiB |
| --- | ---: |
| content-addressed `objects/` | 3.334 |
| SQLite databases (and WAL) | 1.512 |
| other (runs, archives, inventories, reports) | 1.146 |
| `generations/` | 1.040 |
| html objects + text | 0.090 |
| archived HTML source inventories (`inputs/`) | 0.057 |
| pointers, html generations, text objects | 0.011 |

Largest roots: `ircc-guidance-documents` 1.444, `dist/geds` 1.277, `federal-bulk` 1.176,
`federal-publications` 0.907, `federal-publication-checklists` 0.704, `briefing-notes` 0.386,
`departmental-report-documents` 0.297, `eccc` 0.247, `departmental-report-editions` 0.234,
`federal-publication-catalogue` 0.209.

Superseded `generations/` directories are **1.040 GiB (14.5%)**, and 0.907 GiB of that is
`federal-publications`, which keeps one full archive copy (~35 MiB monographs.zip) per weekly run:
13 generation directories, 79 files. The previous state manifest was 194 chunks / 3,246,245,121
bytes, so one week added 29 chunks / ~494 MB compressed.

The trigger is proven from the container log of this occurrence:

```json
{"ok":false,"instanceId":"institution-coverage-1797091200000","source":"departmental-report-html",
 "diagnostic":"departmental-report-documents: HTML backfill stopped to preserve configured host free-space floor\n",
 "exitCodes":[1],"elapsedSeconds":0.466}
```

### Decision

- **(a) Prune superseded generations: measured, not sufficient.** Even deleting every superseded
  generation would recover at most ~1.0 GiB (14.5%), and the workspace grows ~0.5 GiB compressed per
  week. It does not durably clear a 3.078 GiB floor. Worth doing later for `federal-publications`
  (0.91 GiB, provably superseded: every consumer - `scripts/federal-publications.py`,
  `scripts/federal-institution-coverage.py`, `scripts/federal-publication-catalogue.py` - reads only
  the `current` symlink), but it is not the fix for the floor.
- **(b) Lower the floor: rejected.** GEDS runs after HTML and its importer requires at least 2 GiB
  free for a new snapshot (`scripts/geds-import.ts`, `--min-new-snapshot-bytes 2 GiB`). Lowering the
  HTML floor would trade an HTML stall for a GEDS failure.
- **(c) Raise the container disk: chosen.** `services/institution-coverage/wrangler.jsonc` now uses
  `"instance_type": "standard-3"` (16 GB disk, +4 GB). This is the smallest instance-type step; it
  needs no data deletion and leaves the floor intact. Validated with a wrangler dry-run
  (`bun run build:institution-coverage`), which accepted the config and exited at `--dry-run` without
  building the container image.

The floor will be reached again as the workspace grows; a workspace retention policy (starting with
`federal-publications` generations) is the follow-up that bounds it, not a substitute for this bump.

## Not verified

- No container image was built or deployed and no occurrence was run. The instance-type change takes
  effect on the next deployment of this service.