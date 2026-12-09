# ParlVu live operations

Slice 1 of the ParlVu live layer: flag posture, Hansard supersession, retention
and the capture decision. Design context is in
[04-architecture-and-slices.md](04-architecture-and-slices.md); rights facts are
in [02-rights-terms.md](02-rights-terms.md) and the
[licence register](../LICENCE-REGISTER.md).

## 1. Flag state, rights blocker and rollback

**`PARLVU_PREVIEW` stays `off` everywhere.** It is off in the root
`wrangler.jsonc`, `services/home/wrangler.jsonc`,
`services/home/cloudflare.config.ts` and
`services/api-worker/cloudflare.config.ts`. The `workspace.parlvu` gate is
also dark (every plan starts denied).

The rights evidence does not support enabling ingest:

- `https://parlvu.parl.gc.ca/robots.txt` is `User-agent: * / Disallow: /`
  ([01] evidence E11). Whether that applies to a negotiated workspace integration
  is an open rights/access question ([04] §2.3, RIGHTS-1).
- The Speaker's permission allows accurate, unofficial, non-commercial
  reproduction. It does not affirmatively permit distribution, and commercial
  purpose is excluded. Whether a workspace or a downstream product is commercial
  is unresolved ([02] §(d), [04] §2.3).
- Machine transcription and its retention are not addressed by the published
  terms ([02] §(c)).
- The canonical live player URL form is unconfirmed (O1/RIGHTS-2). The allowlist
  in `src/parlvu/official-url.ts` is unchanged until that is decided; no guessed
  query key was added.

**What would clear it:** a written decision or authorization from the Office of
the Speaker covering this ingest and use (or a rights decision that the robots
policy does not apply), a D-08 sign-off for any customer-facing exposure, a
commercial-purpose classification, and a transcription/retention decision. Then
update this document, the licence register and `docs/parlvu/04` before changing
a flag.

**Enabling one approved staging pilot (only after the gates clear):** apply the
ParlVu D1 migrations (0014-0016) to the target database first - the route reads
the 0016 columns - then set `PARLVU_PREVIEW=on` in the API and Home staging
configuration, allowlist a single workspace with
`WORKSPACE_GATE_ALLOW='{"workspace.parlvu":["<workspace-id>"]}'`, deploy both
Workers, and confirm `/api/parlvu/live` answers 200 for that workspace only.

**Rollback:** set `PARLVU_PREVIEW=off` and redeploy the API and Home Workers.
For an immediate UI stop without a deploy, set
`WORKSPACE_GATE_KILL=workspace.parlvu`. Verify `/api/parlvu/live` returns 501
and `/workspaces/<id>/live` returns 404. No data migration is needed; the
retention path only runs inside the route.

## 2. Hansard lag, retention and archived bytes

Hansard is published after the sitting, and this product only refreshes it
weekly, so the live record has to outlive the gap:

| Fact | Evidence | Bridge |
| --- | --- | --- |
| The publisher can still be missing an edition the day after a sitting: the November 24 House editions were unavailable when checked on November 25, while November 23 was available. | `docs/evidence/2026-11-25/pipeline-expansion.json` (`currentWeekHansard`) | Publisher lag is at least a day; the weekly cadence dominates. |
| The Hansard Workflow runs Mondays at 14:00 UTC for the last completed Toronto week. | `services/hansard/wrangler.jsonc`; [REFRESH.md](../REFRESH.md#cloudflare-hansard-refresh) | Up to 7 days from a sitting to its first capture. |
| A degraded or publisher-missing run keeps the last complete publication and retries on the next weekly occurrence. | [REFRESH.md](../REFRESH.md#cloudflare-hansard-refresh) | One more 7 days if the first run misses. |
| The workflow has to finish and someone has to read the newly published row. | operations | 7-day buffer. |

**Retention is 21 days** (`PARLVU_RETENTION_DAYS` in
`src/parlvu/store.server.ts`): 7 + 7 + 7. A row is deleted only when both
conditions hold:

```sql
event_date < <today in Toronto> - 21 days  AND  superseded_at IS NOT NULL
```

The comparison is strict, so a row exactly 21 days old is kept for one more day.
**An unsuperseded row is never pruned**, however old: until Hansard publishes it
is the only record of that sitting. The test in `test/parlvu-api.test.ts`
(`ParlVu retention`) covers the boundary, an older superseded row, an older
unsuperseded row, and shared archive objects.

The prune runs opportunistically at the end of each `/api/parlvu/live`
request. There is no cron in this slice, so nothing is pruned while nobody
calls the route (see the capture decision below).

**Media and playlist URLs.** `streams_json` keeps the validated track list,
media and playlist URLs included, because that is what capture saw. The public
view strips the URLs. D1 redacts them after 7 days without a fresh page signal
(`PARLVU_MEDIA_TTL_MS`), even while an unsuperseded row is retained; track
metadata stays. Archived publisher bytes can still contain those URLs until
their object is pruned.

**Publisher archive.** Each discovery archives the exact list JSON and player
HTML it read into R2, keyed by SHA-256 of the bytes
(`parlvu-live/v1/<sha256>`). `archive_manifest_json` on the row records the
objects, their source URL and event id, so a session can be replayed or audited
from publisher bytes rather than only parsed rows. Identical bytes are stored
once. When a row is pruned, objects no remaining row references are deleted.
The archive is private and follows the same rights gate.

## 3. Supersession contract

`/api/parlvu/live` returns each session with:

- `superseded: boolean` - Hansard has published the official record.
- `hansard: { chamber, sittingId, sittingDate, language, citationUrl } | null`
  - the edition identity and official citation.

A session is superseded when `hansard_speeches` has a row for
`corpus_id = 'hansard-federal'` on the same `sitting_date`. `sittingId` and
`language` come from the speech ID (`hansard:en:45-1-180:1` → `45-1-180`,
`en`), and `citationUrl` is the edition transcript URL with the fragment
removed. Only chamber sessions are looked up: discovery is the House player,
and committee evidence is not part of the debates corpus. The lookup uses
`HANSARD_DB` when bound and `CIVIC_DB` otherwise.

The workspace UI derives four states and always shows what is authoritative:

| State | Pill | Persistent source strip | Authority |
| --- | --- | --- | --- |
| `live` | Live | "Live - ParlVu feed" | ParlVu, fresh page signal |
| `ended-awaiting-hansard` | Awaiting Hansard | "Ended - awaiting Hansard - ParlVu is the only record so far (checked …)" | ParlVu |
| `hansard-published` | Published in Hansard | "Hansard published <date> - official record" plus the Hansard link | Hansard |
| `unknown` | Status unknown | "ParlVu feed - status unknown (checked …)" | none |

A stale page signal is never shown as live. When the House calendar shows a
sitting but the live list is empty, the UI says the House is sitting and no live
proceedings are listed yet; it never says there are no proceedings.

## 4. Capture decision

**Request-driven capture is not sufficient for the promise "the live home until
Hansard catches up".** Discovery runs only when someone calls
`/api/parlvu/live`; a sitting nobody watches produces no row, no archive and
nothing to supersede, so the record is simply lost while Hansard is a week or
more behind. The calendar page also only calls the API when a workspace member
opens it.

**Recommendation: add sitting-hours background capture for metadata at
minimum** - a Worker cron or Workflow every few minutes during sitting hours
(weekday sitting window in America/Toronto, plus days the published calendar
marks as sitting), running the same discovery, archive, supersession and
retention path. Media/ASR capture stays rights-gated and is not part of that
recommendation. This slice does **not** add the cron; it records the decision
and keeps the route ready for it.

## 5. Open decisions

- O1/RIGHTS-2: canonical ParlVu player URL. Left open; the allowlist is unchanged.
- Robots/access decision, commercial-purpose classification, distribution and
  transcription terms (section 1).
