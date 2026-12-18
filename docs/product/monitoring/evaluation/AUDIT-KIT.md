# M12 local audit kit

This kit operationalizes [Monitoring Strategy §8](../../../MONITORING-STRATEGY.md#8-proving-the-product-works), its M13 weekly reporting and §13 completeness checklist, and the M12 protocol in [EVALUATION.md](../EVALUATION.md). It is a local shadow-audit procedure, not evidence that a source is qualified. The strategy records that no lane is qualified on current evidence and that no independent audit has been completed.

## Kit files

- `frozen-dataset.template.json` — exact top-level shape consumed by `src/eval/m12.ts`.
- `frozen-dataset.schema.json` — structural JSON Schema for scored cases and their predictions.
- `prediction-ledger.template.json` and `prediction-ledger.schema.json` — serving-side observations to reconcile and copy into the dataset's `predictions` array.
- `weekly-scorecard.template.csv` — blank rows for M12 gates and the M13 weekly routine/adoption measures.
- `case-entry.synthetic.example.json` — invented, synthetic-only shape example; never evidence.

## 1. Freeze scope and identities before the observer week

1. Select the exact file/rule, source × language × partition lanes, event families, time window, expected schedule/grace, severity policy and source-specific timeliness windows. Record the scope and observer/reviewer roles in a local audit note. Use anonymized file IDs; keep client names, contacts and private notes out of the repo.
2. Assign a stable `developmentId` from an official native ID or reviewer-verified relationship. Use **one scored case per development per dataset**. Keep translations, corrections, revisions, listings and receipt references in the evidence ledger, not as extra scored cases. If a development needs evaluation in more than one family/lane, use separate lane-specific datasets; do not pool repeated development rows into an overall score.
3. Give every case a unique `id`. Assign each development to exactly one `split`: `calibration` or `holdout`. Keep a global development-to-split registry across all lane-specific datasets; the same development must never land in calibration in one dataset and holdout in another. The current scorer rejects duplicate `developmentId`s and split leakage within a single input. Keep separate frozen files/versions for official and synthetic exercises where practical; if a file contains both, use `origin` and read only origin-separated output.
4. Build the **official listing ledger independently before opening the CivicSignal inbox**. Record official URL/native ID, listing/source evidence, language, family, first verifiable availability (or unknown), reviewer judgments and cycle ID. Include candidates that appear irrelevant and quiet periods; do not build ground truth from returned alerts.
5. Two reviewers independently label relevance (`relevant`, `irrelevant`, `unknown`), severity (`critical`, `urgent`, `digest`, `unknown`), and the applicable on-time decision using the pre-frozen deadline. Keep initial judgments, then document adjudication and rationale. Blind reviewers to predictions where feasible. Unknown truth remains explicit and is excluded from judged recall; unknown availability is never inferred from ingestion.
6. Calibration may guide rule/policy changes. Freeze holdout identities, labels and evidence before running the serving path; do not tune on holdout. If holdout results inform a change, retire that holdout for future acceptance claims. Preserve the dataset version, freeze date, code revision and a local SHA-256 digest with the report.

### Evidence floors before promotion

Count **distinct official development IDs**, not rows, and exclude synthetic cases from every official floor:

| Floor | Required |
|---|---:|
| Official developments across initial families | ≥200 |
| Adjudicated critical official developments | ≥40 |
| Official developments with English coverage | ≥40 |
| Official developments with French coverage | ≥40 |
| Adjudicated relevant official developments in each evaluated family × language cell | ≥30 |
| Real scheduled cycles per lane | ≥2, with independent listing and actual inbox/receipt reconciliation |

A bilingual development may count toward EN and FR coverage/cells. Replays, forced runs, synthetic cases or duplicate observations of one cycle do not satisfy the two-cycle floor. The scorer reports sample sufficiency per input; this is not a promotion gate in code. Verify eligibility and counts against a global development ledger. If separate lane-specific datasets overlap, de-duplicate their union for overall sample floors—never add their per-file counts. Unknown truth must not be used to satisfy adjudicated relevant/critical floors. Report calibration and holdout counts separately; the strategy does not require each split individually to satisfy the overall floors, so state clearly which split is sparse. Mark a lane/cell **insufficient**, never passed, if a floor or cycle is missing.

## 2. First observer week: compare listings to the real inbox/receipt trail

No outreach, billable calls, hosted checks, source-contact or delivery changes are part of this runbook. Use only already-authorized official listings and available local/disposable evidence. Do not start a hosted service or send user-facing messages.

### Before cycle 1

- Name an observer, a second bilingual reviewer and an adjudicator. Freeze files/rules, lanes, schedules, time windows, severity/timeliness definitions and cycle boundaries.
- Create the official-listing ledger first. For each scheduled source check, record when it was checked, the listing/index, all candidate developments (including near-match negatives), native IDs/URLs, language and availability evidence or `unknown`.
- Freeze case identities and split assignment. Store synthetic smoke cases separately and visibly label them `synthetic`.
- Identify available source-run/checkpoint, ingestion, matching, inbox snapshot and delivery-intent/provider-receipt evidence. Capture timezone/clock uncertainty. Do not interpret provider acceptance as inbox delivery or readership.

### For each real scheduled cycle (at least two)

1. Independently enumerate the official listing at the predeclared time before inspecting CivicSignal output. Add new, changed, corrected or cancelled developments to the official ledger. Keep an unknown availability time unknown.
2. Inspect CivicSignal's actual inbox/file and receipt trail for the same window. Match official items by native ID or verified link, not title alone. For each development record whether it was acquired/ingested, indexed, matched to the correct file, queued, accepted, visible in the inbox and acknowledged; preserve timestamps and opaque event/receipt IDs. For each alert, identify the official basis or mark it unmatched for adjudication.
3. Reconcile both directions: official listing → missing/late/wrong-file event; inbox/receipt → supported item, unsupported alert, duplicate, wrong file, bounce, suppression or unknown. Link translations/revisions to their development; do not count them as extra scored cases.
4. Review judgments independently, then adjudicate disagreements. Attribute each miss to source availability/collection, ingestion, indexing, matching, queue, provider acceptance, inbox visibility, judgment or unknown. Count a user-visible miss even when the cause is upstream.
5. Save a cycle reconciliation with listing candidates, relevant/irrelevant/unknown counts, timely correct-file arrivals, late/missing predictions, unmatched alerts, gaps, receipt completeness and exclusions. Mark the cycle incomplete if an expected listing or receipt trail could not be inspected. A replay or forced run is not another scheduled cycle.

If the source naturally schedules fewer than two cycles in the week, keep observing until two real cycles exist. Do not manufacture a cycle or call one week sufficient by calendar alone.

## 3. Enter and adjudicate case and prediction data

For every scored case, fill the exact harness fields shown in `frozen-dataset.schema.json`:

`id`, `developmentId`, `split`, `origin`, `family`, `language`, `severity`, `truth`, `officialAvailableAt`.

Use the `M12Case` enum values exactly. `officialAvailableAt` is an ISO timestamp with timezone or `null` only when genuinely unknown. The harness structurally validates labels and timestamp shape; it does not verify official provenance, source rights or the reviewers' evidence. `case-entry.synthetic.example.json` is illustrative invented data only.

Record one prediction row per case in `prediction-ledger.template.json`. The harness requires `caseId`, `reachedCorrectFile`, `onTime`, `channel`, `actionable`, `useful`, `ingestedAt`, `acceptedAt`. Preserve actual unknowns as `null`; use `channel: "none"` only when the observed serving path produced no channel, and `unknown` when the trail cannot establish a channel. A case with no row in `predictions` is a missing prediction and remains a recall miss. Do not fabricate `acceptedAt` from a UI sighting or infer availability from ingestion. Keep receipt IDs, source citations, adjudication notes and intermediate stages in the companion evidence ledger because the scorer input has no fields for them.

When ready, copy the reconciled prediction rows into `frozen-dataset.json` under `predictions`, with scored cases under `cases`. Keep each dataset's official and synthetic cases visibly separated by `origin`; the scorer produces separate `byOrigin` reports. Do not use a mixed pooled number as the result.

## 4. Run and interpret the local harness

From the repository root, after saving a frozen JSON file:

```sh
bun scripts/eval-m12.ts path/to/frozen-dataset.json
```

Save stdout beside the dataset's external audit record; include dataset version, freeze date/hash, evaluation window, code revision and cycle IDs. Do not commit client data, real case evidence or contact information. The example file may be run locally as a smoke test, but synthetic output is never a quality result.

Read `reports.calibration` and `reports.holdout` separately, then each origin's total and family/language/family-language/severity slices. Interpret the score fields as follows:

- Recall is timely correct-file hits / adjudicated relevant cases. A missing prediction, wrong file, null correct-file judgment or null/false `onTime` is a miss. `unknown` truth is counted but excluded from the recall denominator.
- Urgent precision is judged actionable urgent cases / urgent cases with a non-null actionable judgment. Digest usefulness is judged useful digest cases / digest cases with a non-null usefulness judgment. Report unjudged counts and alert volume; do not silently call unjudged alerts failures or successes.
- `criticalMisses` is a count; report it alongside the relevant-critical denominator from the case ledger. Any critical miss pauses lane promotion.
- Timing reports `known`, `missing` and p95 for official availability→acceptance and ingestion→acceptance. The p95 is over valid nonnegative timestamps only, uses the harness's sorted `ceil(.95 × n)` observation, and is null if no valid values exist. Always report missingness; a good p95 with many missing times is not reassuring.
- Report every fraction as numerator/denominator and percentage; zero denominators are **unmeasured**, not zero percent. Show unknown truth, missing predictions, missing alert judgments, missing availability times, sample sufficiency and cycle count/dates. Include per-family/per-language denominators and raw critical misses.

Compare against Monitoring Strategy §8: ≥99% eligible official revisions acquired by the declared source deadline; ≥95% relevant developments reach the correct file on time per language/family; zero critical misses; ≥90% urgent alerts actionable; ≥80% sampled digest items useful; fast-lane p95 ≤15 minutes availability→provider acceptance and ≤5 minutes ingestion→acceptance; ≥99% scheduled digests accepted within 10 minutes of local target (excluding opt-outs); zero duplicate sends in replay; zero wrong-audience disclosures and resolvable citations. These are proposed gates, not observed performance. Report bounced, failed, suppressed and unknown deliveries separately. A pass in one lane cannot be generalized to another.

## 5. Weekly report and M13/§13 completeness

Complete `weekly-scorecard.template.csv` once per week. Keep a row for each lane/family/language and the calibration/holdout/origin scope; do not pool strata to hide a miss. Preserve the actual numerator, denominator, missing/unknown count and target. Include M13 weekly measures: eligible working days, completed checks by tool, median minutes per matched task, relevant official events, timely matches, useful/total alerts, critical misses, routine resumed, and whether the lane's named manual check was retired. Separate sitting and recess periods.

For adoption, retain the enrolled denominator including withdrawals/unknowns. Count substitution only after four consecutive eligible weeks of voluntary use without the named duplicate routine. Compare paired baseline/follow-up minutes per team, then report median percentage reduction. Strategy proposal: ≥6 of 10 teams substitute for four weeks and median triage-time reduction ≥30%. Report verbal interest, procurement process, signed agreement and payment separately; strategy proposal is ≥4 of 10 accepting priced continuation or entering documented purchasing, while actual paid conversions get their own count.

At week's end, list the three costliest misses and three noisiest alerts, failures and causes, unresolved/unknown items, source gaps, reviewer disagreements, next owner/date and pause/resume decision. Apply the strategy's stop rules: pause affected lane for a critical miss, false all-clear, wrong audience, unsupported critical citation/deadline, unexplained duplicate or unreconciled cycle. Do not promote with missing sample floors, incomplete adjudication, timing evidence or fewer than two real scheduled cycles. Resume only after repair, independent review and fresh real cycles without recurrence.

For §13 completeness, confirm explicitly: identities are development-level and nonduplicated; evidence/provenance is independent; holdout stayed frozen; all published rates have denominators and missingness; synthetic is separate; scheduled observations and local/hosted status are clearly distinguished; and no output claims source qualification, adoption, pricing or effectiveness without dated evidence.

## 6. Gaps not enforced by the current harness

The current `src/eval/m12.ts` validates structural fields/enums/timestamps, rejects duplicate case IDs, duplicate `developmentId`s and split leakage, rejects unknown/duplicate predictions, and scores missing predictions as misses. It separates official/synthetic and calibration/holdout output and reports sample sufficiency. It does **not** make a complete audit or promotion decision:

1. It cannot verify official source URL/native ID, independent listing completeness, source rights, evidence provenance, two-reviewer judgments, adjudication, freeze integrity, or that holdout was not used for tuning. `origin` and `split` are supplied labels. It cannot enforce global split consistency across separate lane-specific input files.
2. It reports sample floors but does not block a promotion. Overall official/language/critical counts can include rows with unknown truth. The relevant family-language count uses relevant rows, but no scheduled-cycle count exists. Validate all floors from independently adjudicated records and cycles.
3. It does not report official availability→ingestion, matching/routing lag, inbox-visible/acknowledged status, acquisition eligibility/deadline, provider receipt identity, scheduled-digest acceptance against local target, delivery quality/citation/privacy, reviewer agreement, or M13 adoption/commercial outcomes. The strategy's §13 M12 completeness gate remains open until the duplicate-development scoring, availability-to-ingestion and scheduled-cycle/promotion items are complete; the first is now structurally guarded by current code, but still needs this one-case-per-development protocol and evidence practice.
4. It does not implement timing targets, coverage honesty, critical-miss pause/resume, or any of the strategy's recall/precision/delivery gates. The CLI reads one JSON file and prints a score; it does not schedule collection, compare listings, ingest receipt trails, archive reports or enforce holdout access.

Treat the output as a local offline scorecard with manually reconciled evidence, not as autonomous source qualification or release authorization.
