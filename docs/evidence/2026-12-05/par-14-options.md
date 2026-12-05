# PAR-14 notices-only lane - options note

Status: **design decision only, no code**. Prepared 2026-12-05 from
`docs/evidence/2026-12-02/par-14-plan.md`, `services/committee-replay/{run.py,worker.ts,wrangler.jsonc}`,
`scripts/committee-notices.py` and `scripts/lib/parliament_intake.py`. The PM/UX review of
2026-12-05 is folded in (retention-before-verification, stable failure taxonomy, last-good surfacing).

## What exists today

- `run.py:acquire_notices()` (default off) runs `scripts/committee-notices.py` into the **container
  workspace** and verifies the archive. The bytes are ephemeral: the final snapshot only captures
  `result/archive` (the serving D1), so the notices archive is lost when the container sleeps.
- `worker.ts` payload schema accepts only `{scheduledTime}`; the report schema requires the pinned
  replay fields (`originalsVerified`, `publicationParts`, `materialization`, `servingTestsPassed`,
  `servingState`). A notices-only report cannot validate today.
- `wrangler.jsonc`: `CommitteeReplayRuntime.enableInternet = false`; only
  `archive.committee-replay.internal` is reachable. Notices need `www.ourcommons.ca` and `www.parl.ca`.
- The pinned replay restores the 8.9 GB archive and enforces a 15 GiB free-space check before restore.
- `scripts/lib/parliament_intake.py` already implements the retention primitive we want:
  content-addressed `sources/objects/<sha256>`, a per-source `{url, sha256, bytes}` receipt list,
  retained `sources/inventories/<collection>/<manifestSha256>.json`, and `replay_inventory()` which
  re-runs the collector **from retained bytes only** and requires exact manifest equality.

## Options

### A. Notices phase inside the pinned replay (single workflow, single report)

Add `notices?: {maxCommittees?}` to the payload; every run restores the pinned archive, replays it,
and then acquires notices into the same occurrence. One report, one deploy surface.

- Pro: smallest new surface; exactly the PM's stated preference; reuses the existing report.
- Con: notices still pay the 8.9 GB restore, the 15 GiB check and the full replay; a notices failure
  can fail the replay; there is no notices-only path, which this queue explicitly requires.

### B. Separate notices workflow and report

A new `CommitteeNotices` Workflow (or a separate service) with its own container class, report schema
and occurrence key.

- Pro: true notices-only run; isolated failure domain; simple schema; independent cadence.
- Con: a second workflow, container and deploy surface; two reports to reconcile; duplicates the
  weekly-archive plumbing; contradicts the PM recommendation.

### C. One workflow, discriminated mode, one report document (recommended)

Keep the `CommitteeReplay` Workflow and the `committee-replay-<scheduledTime>` occurrence. Payload
becomes `{scheduledTime, mode: "replay" | "notices" (default "replay"), noticesMaxCommittees?}`.
`mode=notices` skips restore and replay entirely and produces a notices-only report; `mode=replay`
keeps today's behaviour and may add the same notices section when requested.

- Pro: one workflow and one deploy; a real notices-only path with no 8.9 GB restore; the report is a
  single document with a `notices` section; the PM's "inside the existing pinned replay" holds.
- Con: a discriminated report schema is more code than B's standalone schema; one container class
  serves both modes, so enabling internet opens egress for the replay mode too.

**Recommendation: C.** It satisfies both constraints at once (PM: one workflow/one report; queue:
notices-only without the pinned restore). A is the fallback only if the team rejects the mode union,
but A does not meet the notices-only requirement.

## Retention shape

```
weekly/committee-notices/<occurrence>/          # occurrence = committee-notices-<scheduledTime>
  state.json                                   # phase, cursor, per-language counts, failures, attempt/backoff
  sources/objects/<sha256>                     # content-addressed publisher bytes
  sources/inventories/committee-notices/<manifestSha256>.json   # every reconciled manifest
  latest.json                                  # head; replaced only after replay passes
```

Rules (all from the PM review):

1. **Retention precedes verification.** Acquisition writes each body to `sources/objects/<sha256>`
   and records `{url, sha256, bytes}` in `state.json` before it is considered committed.
2. **Replay from R2-retained bytes.** The independent replay reads only R2: it checks each receipt's
   sha256 and byte count, then re-runs the collector and requires exact manifest equality
   (`replay_inventory` semantics).
3. **Publish the manifest last.** The candidate manifest is written under `inventories/`; the head
   `latest.json` is replaced only after replay passes. On failure the prior head stays and the report
   names it as `lastGood`.
4. **Resume skips committed URLs.** The cursor is keyed by URL + sha256; a retried occurrence verifies
   the object and skips it.
5. **Per-edition failures are first class.** They go to `state.json` and the report's coverage
   section; a failed edition never fails the whole run. Deterministic outcomes go in the manifest;
   timestamps and attempt counts stay in `state.json`/report so replay equality remains stable.

## Report schema (notices section)

```json
{
  "scope": "notices",
  "phase": "complete",
  "complete": true,
  "notices": {
    "occurrence": "committee-notices-<scheduledTime>",
    "manifest": { "key": "weekly/committee-notices/.../latest.json", "sha256": "...", "bytes": 0 },
    "previousManifest": { "key": "...", "sha256": "..." },
    "coverage": {
      "session": "45-1", "noticesPerLanguage": { "en": 1483, "fr": 1483 },
      "paired": 1483, "linkedOriginals": "deferred", "complete": true
    },
    "outcomes": { "verified": 0, "partial": 0, "refused": 0, "challenged": 0, "timeout": 0, "notModified": 0 },
    "failures": [{
      "url": "https://www.ourcommons.ca/...", "outcome": "refused", "httpStatus": 403,
      "checkedAt": "2026-12-05T...Z", "attempts": 1, "backoffSeconds": 0,
      "lastGood": true, "lastGoodCheckedAt": "2026-11-30T...Z"
    }],
    "replayed": true, "sourcesVerified": 0, "bytesVerified": 0
  }
}
```

`mode=replay` keeps the existing report fields and adds the same `notices` section when notices ran.
The worker schema should be a discriminated union on `mode` (or an optional `notices` section plus
conditional required replay fields).

## Failure taxonomy (stable)

| outcome | trigger | retry | user-facing meaning |
|---|---|---|---|
| `verified` | 200 + parsed identity | n/a | edition captured |
| `partial` | fetched but unpaired/incomplete identity | next occurrence | one language/edition missing |
| `refused` | HTTP 403 (House) | no retry storm; next occurrence | **publisher refused us**, never "no data" |
| `challenged` | HTTP 202 (AWS WAF, NRCan) | capped backoff, next occurrence | challenged/not-ready; **never parse the body as content** |
| `timeout` | transport timeout (IRCC) | retry with attempt count/backoff | transient |
| `not-modified` | 304 with validators | none | reuse retained bytes |

Every entry always exposes URL, outcome/status, timestamp, and `lastGood` (whether the previous
verified edition is still being served). House 403 is surfaced as a refusal, not emptiness.

## Deploy steps

1. `run.py`: add the `mode` branch to `refresh()`; notices mode runs before any restore and skips
   the 15 GiB check and `replay()`; full mode optionally runs notices and adds the report section.
2. Add the R2 notices archive module (adapter over `parliament_intake` semantics through the
   `Archive` gateway): object write, receipt, resume cursor, candidate manifest, replay, head swap.
3. `scripts/committee-notices.py`: capture per-URL failures instead of aborting the collection;
   keep the manifest deterministic and the byte/URL allow-list unchanged.
4. `worker.ts`: payload `mode` (default `replay`), report union, keep the replay schema for
   `mode=replay`.
5. `wrangler.jsonc`: set `enableInternet = true` on `CommitteeReplayRuntime` (keep the
   `archive.committee-replay.internal` mapping). Least-privilege alternative: a Worker egress proxy
   for the two publisher hosts; decide with security.
6. Tests: the 99 committee tests stay green; add retention tests (tampered object -> head unchanged),
   resume, taxonomy (403/202/timeout/304), and a bounded-slice replay.
7. Deploy: `bunx wrangler deploy --config services/committee-replay/wrangler.jsonc`. The container
   image build needs Docker, which is **unavailable on this machine right now** - queued.
8. First run: a bounded notices occurrence (`noticesMaxCommittees`) with a readback of ten objects,
   then the full occurrence; do not add a cron until the bounded run is accepted.

## Decisions needed

- Confirm **C** (mode union) over A (PM's literal single-phase) - C is the only option that is both
  one workflow and notices-only.
- Confirm the R2 prefix `weekly/committee-notices/` in the existing `civicsignal-stage-weekly` bucket.
- Confirm the first run is a bounded slice or the full 246 indexes / 2,966 editions.
- Docker availability for the container rebuild (also blocks the institution-coverage rebuild).
