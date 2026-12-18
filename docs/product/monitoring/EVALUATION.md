# M12 independent monitoring evaluation protocol

**Status:** operating protocol for a local harness and a future shadow/pilot audit. It is not evidence that any source is currently qualified or that any performance target has been met. Follow the scope and release gates in [Monitoring Strategy §§8 and 11](../../MONITORING-STRATEGY.md).

## 1. Purpose and unit of evaluation

Measure whether CivicSignal identifies independently observed official developments, sends each relevant development to the right file in time, and makes alerts useful—without hiding coverage gaps or mixing test fixtures with evidence.

The unit is a **development**, identified by a stable `developmentId` grounded in an official native identifier or a reviewer-verified link. Use one scored `case` per development in a dataset, with one family and a language label (`en`, `fr`, or `both`). Keep its source observations and language/version manifestations in the evidence ledger, not as extra scored rows. Link corrections, cancellations, translations and revisions to the same development where they are the same underlying event; keep materially distinct actions as distinct developments. Do not merge on title similarity alone. Count sample minimums by distinct official `developmentId`, not row count. Never put manifestations of one development in both splits. If one development is relevant to multiple families, score those in separate lane-specific datasets; do not pool duplicate rows into an overall score.

For every case, record the official source URL and native ID, family, language (`en`, `fr`, `both`, or `unknown`), adjudicated severity (`critical`, `urgent`, `digest`, or `unknown`), relevance to the frozen file/rule, and official availability time or an explicit unknown. Preserve source evidence and the reason for the label in the evaluation record; do not put confidential client content in shared logs.

## 2. Evidence, origins and splits

- **Official evidence** is an independently found item published by an authorized official source. Record its independent listing/page and the time it was first verifiably available. Do not call a fixture, replay, inferred date, or CivicSignal search result official ground truth.
- **Synthetic evidence** is deliberately constructed for smoke tests, rare edge cases or fault injection. Mark `origin: "synthetic"`, label the reason, and report it in its own tables. It can test behavior but never count toward official sample minimums, official recall, scheduled-cycle evidence, or claims about real-world performance.
- **Calibration** is the development set for refining rules, severity policy, timing targets and instrumentation. Review its outcomes during tuning. Record each dataset version and changes made.
- **Holdout** is a development-level, frozen set not used to tune or select a release. Assign each development to exactly one split before scoring; freeze the holdout labels and evidence before running the serving path. Restrict access to holdout labels where practical. If a holdout result informs a change, retire that holdout for future acceptance claims and collect a new one.

Report official and synthetic results separately within each split. The scorecard's split-leakage validation enforces that a `developmentId` cannot cross calibration and holdout. Do not promote from calibration results or synthetic fixtures.

## 3. Sampling and promotion evidence

Use a predefined file list, source families and observation window. Include quiet days and near-match irrelevant items; do not sample only what appeared in CivicSignal. Seek spelling/alias variants, date-only notices, delayed translations, corrections, cancellations and late arrivals. Include all independently discovered critical items in the window.

Before a result can support promotion, the **official** dataset must contain at least:

| Minimum | Count rule |
|---|---|
| 200 developments | Distinct official development IDs, across the initial families; report the count and split distribution. |
| 40 critical developments | Distinct official development IDs adjudicated critical. |
| 40 per language | Distinct official developments with `en` coverage and 40 with `fr` coverage; a verified bilingual (`both`) development may contribute to both language coverage counts. |
| 30 relevant per language per family | At least 30 adjudicated-relevant official developments in every evaluated family × language cell; `both` may contribute to each language cell. |
| Two real scheduled cycles | At least two normal, production-like scheduled cycles for the lane under evaluation, with independent official-listing comparison and actual inbox/receipt evidence. Replays, forced runs, synthetic data and duplicate observations of one cycle do not count. |

These are minimum evidence floors, not confidence guarantees. Keep the development identities disjoint across calibration and holdout. Report counts for each split; do not imply that each split individually meets the overall floors unless it does. If a family/language cell or source cadence is sparse, extend observation and label the cell **insufficient**, not passed. The strategy additionally proposes the performance gates in §8; this protocol does not waive them.

## 4. Independent judgments

Freeze the file definition, monitored languages, relevance criteria, source-specific timeliness window, and severity/action policy before comparing CivicSignal outputs. Two reviewers independently label each development from official evidence, blinded to the prediction where feasible. Preserve both initial judgments. A third reviewer or documented consensus adjudicates disagreements; record the final label, rationale and unresolved uncertainty.

- **Relevance:** does this development meet the frozen file's scope and rule? Label `relevant`, `irrelevant` or `unknown`. A missing or ambiguous official source is not an irrelevant negative. `unknown` stays visible and is excluded from judged recall denominators.
- **Severity:** apply the prewritten policy for `critical`, `urgent`, `digest` or `unknown`. A critical label requires an independently documented consequence/urgency rationale. Do not lower severity because the system missed it.
- **Timeliness:** set the source/family deadline before evaluation, based on the lane's declared cadence and user need. Compare official availability to the predeclared deadline and record the adjudicated `onTime` judgment for a relevant prediction. When official availability is genuinely unknown, do not infer it from ingestion; timeliness from availability is unknown. A later receipt can still establish that the item eventually arrived, not that it arrived on time.
- **Alert judgment:** independently judge urgent alerts `actionable` and digest items `useful`, using the frozen policy and the actual content/routing. Keep unjudged values null; do not turn missing reviewer judgments into negatives.

Review every critical miss, every false all-clear, disputed/unknown label and wrong-file result. Double-review a sample of noncritical judgments and all urgent-alert judgments; report reviewer agreement and adjudication rate alongside the scorecard.

## 5. Evidence timeline and comparison

For each official development, retain these distinct timestamps when available:

1. **Official availability:** first verifiable publication on the official source (`officialAvailableAt`); keep precision/timezone and evidence. A date-only or uncertain time is not midnight.
2. **Independent discovery:** when the observer first recorded it from the official listing.
3. **Ingestion:** when CivicSignal accepted the source record into its pipeline (`ingestedAt`).
4. **Matching/routing:** when it became eligible for the correct file (capture in the observer ledger if the product does not expose it).
5. **Acceptance:** when the delivery provider accepted the message (`acceptedAt`), with provider receipt/intent ID and destination class. Acceptance is not inbox delivery, acknowledgement or action.
6. **Inbox and receipt trail:** actual event visible in the correct file/inbox, delivery attempts, provider outcome, bounce/suppression, and user acknowledgement when available. Preserve timestamps and correlate by opaque case/development and delivery IDs.

Compare and report **official availability → ingestion**, **official availability → provider acceptance**, and **ingestion → provider acceptance** separately. Also report whether the correct file/inbox received the development and whether a receipt exists. Do not substitute a fast ingestion-to-acceptance lag for an unknown or slow official-availability lag. Never infer an unavailable official timestamp from the CivicSignal pipeline.

The current scorecard emits p95 for availability→acceptance and ingestion→acceptance, but not availability→ingestion, matching/routing lag, inbox-delivery confirmation or acknowledgement lag. Until instrumented, calculate the first interval from independently retained timestamps and mark the others unmeasured; do not imply the scorecard covers them.

## 6. Scoring and reporting

Run the local scorecard on a frozen JSON dataset with `bun scripts/eval-m12.ts <frozen-dataset.json>`. Preserve the input version, output, run time, code revision and evaluation window together. Report each metric as **numerator / denominator, fraction or percentage**, by split and origin, then by family, language, family × language and severity where the denominator exists.

- **Recall:** relevant cases that reached the correct file **and** were on time / all adjudicated-relevant cases. Missing predictions, wrong files, null `reachedCorrectFile`, null `onTime`, and late predictions are misses. `unknown` truth is excluded and counted separately.
- **Urgent precision:** urgent alerts judged actionable / urgent alerts with a non-null actionable judgment. Report unjudged urgent alerts separately; do not silently count them as non-actionable or remove them from alert volume.
- **Digest usefulness:** digest items judged useful / digest items with a non-null usefulness judgment. Report unjudged digest items separately.
- **Critical misses:** relevant critical developments that did not satisfy both correct-file and on-time / total relevant critical developments. List every miss with its failure stage and disposition.
- **Lag:** for each interval, show valid observations (`known`), expected-but-missing/invalid observations (`missing`), and p95 in minutes. The evaluator uses a nearest-rank-style sorted observation (`ceil(0.95 × n)`) and returns null when no valid values exist. State that p95 is conditional on valid timestamps and nonnegative ordering; it can look healthy when missing cases are numerous. Include the missing fraction and raw observations/counts. Small samples and sparse tails make p95 unstable; it is not a guarantee or a substitute for source-specific deadlines.

Always show total cases, relevant cases, unknown truth, missing predictions, missing alert judgments, missing availability times, sample sufficiency and the actual eligible-source denominator. A zero denominator is **unmeasured**, not 0% or 100%. Keep official and synthetic rows separate in every table. Do not pool languages or families to conceal a weak cell. Report false positives/near matches and reviewer disagreement, plus the number of cycles and their dates. Explain exclusions before interpreting results.

## 7. First observer week runbook

This is a shadow audit: do not contact sources or users, change delivery, or trigger billable calls as part of this procedure. Use already authorized official listings and the local/disposable harness only. If the lane does not naturally run twice during the week, extend observation; do not manufacture a scheduled cycle.

### Before the first cycle

1. Name the observer, second bilingual reviewer and adjudicator. Freeze the exact files/rules, source families, languages, severity policy, timing windows, expected schedule and cycle boundaries.
2. Create the official-listing ledger **before opening CivicSignal's inbox**. For each source, enumerate the relevant official listing/index and the time checked; record every candidate (including likely irrelevant near matches), stable source ID/URL, language and availability evidence or `unknown`.
3. Freeze the calibration/holdout assignment by development ID and dataset version. Keep synthetic smoke cases in a separate clearly marked fixture set.
4. Capture the scheduled run/cycle ID, source checkpoint/coverage-through, ingestion events, matching/routing records, inbox snapshot and delivery-intent/provider-receipt trail. Confirm clocks and timezones are comparable; note clock uncertainty.

### Every scheduled cycle (repeat for at least two real cycles)

1. At the predeclared observation time, independently inspect each official listing and add new/changed/corrected/cancelled developments to the ledger. Record the earliest verifiable availability evidence, or leave it unknown. Do not use inbox contents to decide what belongs in the ledger.
2. Capture the actual CivicSignal inbox/file state and delivery trail for the same window. Match on native ID/verified development link, not title alone. For every official development, record whether it was ingested, indexed, matched to the right file, queued, accepted, visible in the inbox, and acknowledged; attach opaque event/receipt IDs and timestamps. For every CivicSignal alert, find its official basis or label it an unmatched alert for adjudication.
3. Reconcile both directions: official listing → missing or delayed inbox event; inbox alert → official basis, wrong file, duplicate, or unsupported item. Account for revisions and translations without double-counting one development. Preserve corrections and prior states.
4. Have reviewers label relevance, severity, on-time status and alert quality independently, then adjudicate differences. Attribute each miss to source availability/collection, ingestion, indexing, matching, queue, provider acceptance, inbox visibility, judgment, or unknown. Do not call an upstream outage a matching miss, but do count the user-visible miss.
5. Save a cycle-level reconciliation: official candidates, judged relevant, irrelevant, unknown, timely correct-file arrivals, late arrivals, missing predictions, unmatched alerts, missing timestamps, source gaps, receipts and exclusions. Mark the cycle incomplete if any expected listing or receipt evidence could not be inspected.

### End of week

1. De-duplicate and link developments across cycles; verify no development leaks across splits. Reconcile the official-development ledger against the case set and the case set against predictions/receipts.
2. Run the evaluator, inspect all missing predictions and critical misses, and publish fractions with denominators, missingness and per-stratum sample floors. Keep synthetic output in a separate section marked **smoke only—not official evidence**.
3. Record what was not observable (e.g. unavailable publication times or absent receipt instrumentation), unresolved adjudications, next observation date and whether another real scheduled cycle is required. Do not claim a lane passed on one week if its cadence yielded fewer than two cycles or its sample cell is insufficient.

## 8. Pause, stop and resume rules

- **Pause the affected lane's promotion/delivery immediately** for any critical miss, false all-clear, wrong-audience disclosure, unsupported critical citation/deadline, unexplained duplicate, or inability to reconcile an expected cycle. Keep already-qualified unaffected lanes scoped and explicit; do not generalize their status.
- Pause a lane when a scheduled run is missed beyond its declared interval without a visible degraded state, the official denominator cannot be established, or a source's rights/identity/coverage status is uncertain. Show the coverage gap; never send a blanket “nothing changed” message.
- Do not promote while any minimum sample, relevant family-language cell, adjudication, timing evidence or two-real-cycle requirement is insufficient. A null metric is not a pass.
- Investigate, document cause and affected interval, repair, replay/reconcile, and repeat the relevant failure tests. Resume only after an independent reviewer verifies the repair and the affected lane completes fresh real scheduled cycles without recurrence. Retire a contaminated holdout before using it again for a promotion claim.

## 9. Clearly synthetic local smoke example

The following is a tiny **synthetic-only** JSON example for checking the CLI shape. Names, timestamps, labels and outcomes are invented test data; it is not an official listing, a real prediction, or evidence for any threshold. Save it locally as `m12-smoke.synthetic.json` (outside committed evaluation evidence) and run `bun scripts/eval-m12.ts m12-smoke.synthetic.json`. The zero/insufficient sample gates are expected.

```json
{
  "version": "synthetic-smoke-only-v1",
  "cases": [
    {
      "id": "synthetic-case-1",
      "developmentId": "synthetic-development-1",
      "split": "calibration",
      "origin": "synthetic",
      "family": "synthetic-example",
      "language": "en",
      "severity": "digest",
      "truth": "relevant",
      "officialAvailableAt": null
    }
  ],
  "predictions": [
    {
      "caseId": "synthetic-case-1",
      "reachedCorrectFile": true,
      "onTime": true,
      "channel": "digest",
      "actionable": null,
      "useful": true,
      "ingestedAt": "2026-12-16T12:00:00Z",
      "acceptedAt": "2026-12-16T12:01:00Z"
    }
  ]
}
```

## 10. Current harness gaps to close before treating output as a complete evaluation

`src/eval/m12.ts`, `scripts/eval-m12.ts` and `test/eval-m12.test.ts` implement a useful local scorer and structural validation, not the full observer protocol. In particular:

1. The input has no official source URL/native ID/evidence reference, observation-cycle ID, independent discovery time, adjudicator identity/rationale, initial reviewer labels, source-specific deadline, matching/routing timestamp, inbox-visible/acknowledged state, provider receipt ID, or exclusion reason. These must be kept in the observer ledger; several require product instrumentation before automated verification.
2. The scorer calculates availability→acceptance and ingestion→acceptance only. It does not score availability→ingestion, matching lag, inbox delivery, acknowledgement, source coverage/official denominator, or the two-real-scheduled-cycle gate.
3. Sample sufficiency is reported, not enforced as a promotion gate. Its overall official-development/language/critical counts include official rows even when truth is unknown; per-split counts are reported but the required floors are not imposed on each split. The relevant family-language count requires `truth === "relevant"` but counts case rows, not distinct development IDs. Slice metrics also count rows. The scorer does not enforce one case per development within a dataset, so duplicate manifestations can inflate sample counts and weight a development more than once. Keep one scored row per development as specified here, and apply the protocol's adjudicated-evidence rules outside the current scorer; do not treat a green `sufficient` flag as proof of all gates.
4. The harness does not verify that a dataset is truly frozen, that holdout was not used for tuning, or that official/synthetic provenance is true. `split` and `origin` are validated labels supplied by the dataset author.
5. It does not enforce reviewer independence/adjudication, reviewer agreement, timing targets, official-listing completeness, source rights, stopping/resume decisions, or the performance thresholds in Monitoring Strategy §8. The CLI only reads one JSON file and prints the score; there is no schedule, collection, receipt ingestion, or report archive.

Until these gaps are addressed, use the evaluator as a transparent offline scorecard with manually maintained evidence, not as an autonomous qualification or release gate.
