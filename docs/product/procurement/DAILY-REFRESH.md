# Procurement daily refresh — runbook and recorded exception (W2-1)

**Decision (user, 2026-12-06):** daily cadence, early-morning Toronto, dated
freshness receipt. This refresh is the **precondition for V5.3 session one**:
no validation session is scheduled against a snapshot older than 36h.
Never claim AURION's ~2h freshness; only the receipt's measured age counts.

## Lanes: hosted worker (primary) + operator fallback

Hosted: `civicsignal-stage-procurement-refresh` (services/procurement-refresh),
cron `0 11 * * *` UTC = 06:00 EST / 07:00 EDT daily. It streams publisher
CSV sources (CanadaBuys tender fiscal years + new/open, current-fiscal
awards, DND and PSPC proactive contracts), SHA-256-receipts every source over
the exact bytes parsed, rebuilds chains with the shared builder, rewrites the
procurement store, and writes the freshness receipt to R2
`procurement/freshness/<ET-date>.json` in civicsignal-stage-weekly
(`lane: hosted-worker`). Registry job `procurement.dnd-refresh` is a real
cron job on this worker (parity-checked).

Tender new/open notices are consumed R2-primary from publications
retained bytes (latest run receipt -> manifest -> gz-tar chunk ->
archive/latest.json inventory records, chunk SHA verified; reader in
services/procurement-refresh/r2-inventory.ts). Fiscal-year tenders,
current-fiscal awards, and proactive contracts are fetched directly
from the publisher (no retained equivalents exist); per-source
SHA-256 receipts record origin (r2-publications vs direct) either
way, and direct fetch remains the automatic fallback if the R2
inventory is unreadable. Retiring the operator lane remains
follow-up once hosted receipts are routine.

Operator lane (scripts/refresh-procurement-daily.ts) remains the fallback
and wrote the demo stale receipt that proved the gate; hosted receipts
supersede it (`lane: hosted-worker`). A missing receipt for a date is
itself the alarm in both lanes.

First hosted receipt: see the gate artifact note appended after the first
cron/manual run (R2 key + SHA recorded in the delivery report).

## Organizations covered

The hosted refresh builds chains for two organizations: `org:dnd` and
`org:pspc` (`ACCEPTED_ORG_IDS` in
services/procurement-refresh/consolidate.ts). The CROSSWALK is the source of
truth for their published names; an organization being resolvable does not
enrol it. DND keeps its legacy substring match, so its selection is unchanged.

| Org | Published names resolved | Sources | Cadence |
| --- | --- | --- | --- |
| `org:dnd` | Department of National Defence (DND) / Ministère de la Défense nationale (MDN) | CanadaBuys tender and award notices; proactive contracts (`owner_org=dnd-mdn`) | daily notices; quarterly proactive |
| `org:pspc` | Department of Public Works and Government Services (PSPC) / Ministère des Travaux publics et des Services gouvernementaux (SPAC) | CanadaBuys tender and award notices; proactive contracts (`owner_org=pwgsc-tpsgc`) | daily notices; quarterly proactive |

Publisher sources (all Open Government Licence – Canada):

| Source | URL | Authority | Cadence |
| --- | --- | --- | --- |
| CanadaBuys tender notices | https://open.canada.ca/data/en/dataset/6abd20d4-7a1c-4b38-baa2-9525d0bb2fd2 | PSPC publishes CanadaBuys | daily |
| CanadaBuys award notices | https://open.canada.ca/data/en/dataset/a1acb126-9ce8-40a9-b889-5da2b1dd20cb | PSPC publishes CanadaBuys | daily |
| CanadaBuys contract history | https://open.canada.ca/data/en/dataset/4fe645a1-ffcd-40c1-9385-2c771be956a4 | PSPC is the sole issuer | monthly |
| Proactive contracts | `PROACTIVE_URL` (open.canada.ca dataset d8f85d91-7dec-4fd1-8055-483b77225d8b) | Treasury Board of Canada Secretariat publishes the consolidated disclosure | quarterly |

The worker consumes the CSVs behind these datasets from the CanadaBuys
`/opendata/pub` export endpoints and the proactive `contracts.csv` URL. The
proactive `owner_org` codes were read from the live CSV on 2026-12-09:
`dnd-mdn` = "National Defence | Défense nationale" (371,741 rows) and
`pwgsc-tpsgc` = "Public Services and Procurement Canada | Services publics et
Approvisionnement Canada" (75,171 rows). PSPC publishes under that single
code; `ssc-spc` (Shared Services Canada, `org:ssc`) and other portfolio
entities are not accepted.

### Coverage and known gaps

- Chains are rebuilt from CanadaBuys notices for both organizations; a chain
  exists only when a solicitation or reference is published (or an award pulls
  a matching tender in). Proactive rows attach only by procurement identifier.
- Contract history is not ingested (`outside-inventory`), so contract-history
  joins remain absent for every organization. The history dataset is
  PSPC-issued and holds no DND contracts in the retained replay; this slice
  does not change that.
- The operator lane (`scripts/refresh-procurement-daily.ts` and the Python
  fixture builders) remains DND-only; PSPC coverage is hosted-worker only.
- FIN-16 proactive rows stay private on public surfaces regardless of org.
- If a source fails, the run never claims fresh coverage: a proactive failure
  keeps the last materialized rows and their original receipt
  (`sourceHealth.proactive.state = last-good` in the freshness receipt); a
  failure in the other sources keeps the previous materialization intact.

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

The hosted receipt additionally records `sourceHealth`: per-source state,
rows and observation time. `sourceHealth.proactive.state` is `fetched`,
`last-good` (the source failed; the previous rows and their original receipt
are retained) or `unavailable` (the source failed and there was nothing to
retain). A `last-good` entry never claims a new observation time.

**V5.3 gate:** session one may be scheduled only when the latest receipt
has `state: fresh` (snapshot ≤36h at scheduling time). A stale receipt
blocks scheduling; it never blocks reading existing pages, which already
render their own stale state honestly.