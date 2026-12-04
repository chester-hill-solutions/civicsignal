# December 5–6 private native readbacks

Cloudflare readback on December 3 at 20:44 UTC verified live schedules, Workflow bindings and deployment versions. All six occurrences are pending. Cloudflare already reserved the native PAR-14 instance. The other five exact planned IDs and all six dated R2 receipts were absent. [Readiness evidence](../../docs/evidence/2026-12-03/december-5-6-native-readback-readiness.json)

| UTC | Scope | Expected Workflow instance |
| --- | --- | --- |
| Dec 5 13:00 | PAR-09 Senate responses, PAR-10 Library originals, PAR-18 Speaker rulings | `parliament-1796475600000` |
| Dec 5 14:30 | FIN-07 CIHR bilingual opportunities | `publication-cihr-funding-opportunities-1796481000000` |
| Dec 5 15:00 | REG-08 Gazette lifecycle | `gazette-1796482800000` |
| Dec 5 16:00 | GOV-14 travel and hospitality, FIN-16 contracts | `institution-coverage-1796486400000` planned |
| Dec 6 21:00 | DAT-05 bilingual station catalogue | `publication-federal-hydrometric-data-1796590800000` |
| Dec 6 21:00 | PAR-14 ACVA and AGRI notices | `0 21 * * SUN-1796590800000` |

Use the repo root, an authenticated `cf` default profile, Python 3, and `jq`. Keep output private. After each due time, inspect the exact provider instance before restoring its dated R2 receipt. Pending or running instances stay pending. A terminal Workflow error can have no dated receipt. Save its provider result and record the receipt lookup separately. A successful CLI exit or complete Workflow still needs the receipt, source phases and replay.

```bash
export CLOUDFLARE_ACCOUNT_ID=$(jq -er .account_id services/publications/wrangler.jsonc)
umask 077
readbacks=$(mktemp -d)
```

## December 5

For Parliament, capture the provider metadata and run the archived source verifier once after the shared instance is complete. Inspect PAR-09, PAR-10 and PAR-18 individually at the 13:00, 14:45 and 15:00 UTC checkpoints as evidence becomes available. The complete base receipt can carry a degraded phase or a replayable older edition. Use the dated phase status, counts and source references for each claim.

```bash
cf workflows instances get parliament-1796475600000 \
  --workflow-name civicsignal-stage-parliament --profile default > "$readbacks/parliament-provider.json"
python3 -B scripts/verify-parliament-occurrence.py 1796475600000 > "$readbacks/parliament-verification.json"
jq '{status, senateResponses, librarySessionalPapers, houseSpeakerRulings}' "$readbacks/parliament-verification.json"
```

For CIHR, capture the attempt and last-complete heads immediately after the dated readback. A scheduled degraded TLS receipt can coexist with a verified older archive. When needed, replay the older archive using its dated ID and trigger. Preserve the dated report and its exact failure outcome.

```bash
cf workflows instances get publication-cihr-funding-opportunities-1796481000000 \
  --workflow-name civicsignal-stage-publications --profile default > "$readbacks/cihr-provider.json"
python3 -B scripts/verify-publication-occurrence.py cihr-funding-opportunities 1796481000000 \
  > "$readbacks/cihr-verification.json"
cf r2 objects get weekly/publication-cihr-funding-opportunities/latest-complete.json \
  --bucket-name civicsignal-stage-weekly --profile default > "$readbacks/cihr-last-complete.json"
```

For Gazette, the verifier records separate provider, receipt and lifecycle states. It checks the pinned report and restores the exact workspace, verifies the lifecycle checkpoint and replays the issues. A degraded acquisition can have no workspace. Keep its reason and check the prior complete state.

```bash
python3 -B ops/december-5-6-readbacks/verify-shared-occurrence.py gazette "$readbacks/gazette"
```

For Institution Coverage, check the planned ID first. If absent after the due time, list the bounded admission window and inspect the exact provider candidate. Require a unique binding-triggered refresh with `params.scheduledTime` matching its actual instance suffix. On November 28 Cloudflare delivered the binding 38 seconds after the planned epoch. That run’s Workflow completed, while the dated receipt was degraded. Keep the planned and observed times distinct.

```bash
cf workflows instances get institution-coverage-1796486400000 \
  --workflow-name civicsignal-stage-institution-coverage --profile default
cf workflows instances list --workflow-name civicsignal-stage-institution-coverage \
  --start 2026-12-05T16:00:00 --end 2026-12-05T16:20:00 \
  --per-page 20 --profile default > "$readbacks/coverage-candidates.json"
```

Set `coverage_epoch` to the integer `params.scheduledTime` from the verified candidate. Run the verifier using that observed suffix. Omit `--observed-epoch` when provider delivery used the planned epoch. Allow time for the full coverage producer run before the 21:00–22:00 UTC readbacks. Size scratch storage for the manifest’s uncompressed workspace and leave time for the restore. The verifier compares the reducer on a detached restore with the archived report, verifies the three disclosure sources separately, and keeps freshness and failed producers visible. A source can replay older bytes even when its dated producer failed. The full refresh stays degraded if inputs were stale or a producer failed. Avoid the hosted replay command for a read-only assignment.

```bash
python3 -B ops/december-5-6-readbacks/verify-shared-occurrence.py institution-coverage \
  "$readbacks/institution-coverage" --observed-epoch "$coverage_epoch"
```

## December 6

The DAT-05 scheduled readback uses the standing Publications deployment. The PR #24 diagnostic overlay ran only in December 3 private staging. Confirm the provider version at readback and retain any timeout and last-good details. A complete catalogue should replay the current matching English and French station IDs and source inventory. The separate staged baseline was 8,057 station IDs per language and 25 sources. Historical HYDAT is outside the scheduled slice.

```bash
cf workflows instances get publication-federal-hydrometric-data-1796590800000 \
  --workflow-name civicsignal-stage-publications --profile default > "$readbacks/dat-05-provider.json"
python3 -B scripts/verify-publication-occurrence.py federal-hydrometric-data 1796590800000 \
  > "$readbacks/dat-05-verification.json"
```

PAR-14 has a provider cron reservation, and the expected trigger is `cron`. The dedicated verifier checks the exact instance, provider delivery timestamp, dated R2 receipt and every retained source object before replay. Run it from a separate local directory to preserve the fixed-name bootstrap evidence. Keep the standing sources confined to session 45-1 ACVA and AGRI notices in English and French. The verified bootstrap had 52 ACVA editions and 53 AGRI editions per language. A degraded Sunday receipt can leave that earlier archive available.

```bash
par14="$readbacks/par14"
mkdir "$par14"
cp ops/par-14-imac-notices/{verify-occurrence.py,deployment.json,wrangler.json} "$par14/"
cp -R ops/par-14-imac-notices/scripts "$par14/"
cf workflows instances get '0 21 * * SUN-1796590800000' \
  --workflow-name civicsignal-stage-par14-imac-notices --profile default > "$par14/provider.json"
python3 -B "$par14/verify-occurrence.py" 1796590800000
```

Copy the [outcome template](outcome-template.json) alongside the readbacks. Use the observed provider identity and version, dated receipt status and hashes, phase-level evidence, replay coverage, and pointer disposition. Link each completed result locally in [PLAN](../../docs/PLAN.md). Missing or incomplete evidence stays pending or degraded according to the observed provider and receipt states.
