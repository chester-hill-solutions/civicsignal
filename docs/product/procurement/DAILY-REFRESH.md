# Procurement daily refresh — runbook and recorded exception (W2-1)

**Decision (user, 2026-12-06):** daily cadence, early-morning Toronto, dated
freshness receipt. This refresh is the **precondition for V5.3 session one**:
no validation session is scheduled against a snapshot older than 36h.
Never claim AURION's ~2h freshness; only the receipt's measured age counts.

## Lane today: operator recorded exception

Attended execution on the operator machine until the hosted lane ships.
Exit criteria for the exception (all required to retire it):

1. CanadaBuys acquisition consolidated from hosted R2 bytes (publications
   pipeline already retains tender notices hosted; the links-modern
   consolidation is still a local/operator artefact today).
2. Fixture extraction + materialisation ported to a Cloudflare Workflow
   (or container) with a real cron trigger at 06:00 America/Toronto
   (10:00/11:00 UTC DST-aware), writing the same receipt shape.
3. Registry job `procurement.dnd-refresh` switched from `manual` to `cron`
   with parity validation green.

Remaining build after this slice: est. 2–3 days (consolidation-from-R2 +
Workflow port + trigger). Until then the operator lane is the system of
record, and receipts say so (`lane: operator-recorded-exception`).

## Daily procedure (06:00 America/Toronto)

Prerequisite: the day's archive capture exists at
`data/corpus/canadabuys-procurement-links/<YYYY-MM-DD>/` (links-modern
consolidated.json + official/annual-tender.csv). The capture itself is
unchanged local practice; this runbook does not invent a new acquirer.
Hosted tender-notice acquisition already runs in the publications
pipeline; consolidation from those bytes is exit-criterion work above.

    bun scripts/refresh-procurement-daily.ts            # local gate only
    bun scripts/refresh-procurement-daily.ts --remote   # after local gate passes

The wrapper: (1) resolves the archive date (newest dated directory, or
`--archive-date`), (2) builds the DND chain input
(`build-procurement-dnd-fixture.py --archive-date`), (3) materialises
twice with count assertions (`materialize-procurement.ts --twice`;
`--remote` only on explicit flag, after the local gate),
(4) writes `docs/evidence/<ET-date>/procurement-freshness.json`.

Exit codes: `0` fresh (snapshot ≤36h), `3` stale (receipt still written;
V5.3 gate blocked and says so), `2` step failure (receipt written with
`state: failed` and step detail).

Schedule it (choose one; both fire 06:00 Toronto daily):

- cron: `0 6 * * * TZ=America/Toronto cd /path/to/civicsignal && bun scripts/refresh-procurement-daily.ts >> tmp/procurement/refresh.log 2>&1`
- LaunchAgent: `StartCalendarInterval` Hour=6 Minute=0, ProgramArguments
  bun + script path with WorkingDirectory = repo root.

Commit the day's receipt with the operator's daily evidence commit.
A missing receipt for a date is itself the alarm: absence of a row means
unknown, never fresh-and-fine (pipeline-control invariant).

## Receipt contract

`docs/evidence/<ET-date>/procurement-freshness.json`:
`generatedAtEt`, `lane`, `mode` (local|remote), `state`
(fresh|stale|failed), `snapshot {archiveDate, observedAt, archiveSha256}`,
`ageHours`, `staleAfterHours: 36`, `gate` (the V5.3 precondition verdict
in plain words), `expected`, `counts`, `idempotent`,
`lastGoodGeneration`, `steps[]`.

**V5.3 gate:** session one may be scheduled only when the latest receipt
has `state: fresh` (snapshot ≤36h at scheduling time). A stale receipt
blocks scheduling; it never blocks reading existing pages, which already
render their own stale state honestly.