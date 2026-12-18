# CivicSignal master state

**Status:** pre-alpha, until a release is stated. **Last reconciled:** 2026-12-04.

Known defects stay on this page whether or not a release is planned. The v1 gate table further down groups them; it is not a container that parks them. Nothing here is closed by being unscheduled.

## Purpose and authority

This document is the single current-state view of CivicSignal. It reconciles the
2026-11-29 code assessment with the existing plans, the release ledger, and the
evaluation procedure.

Use these documents for their stated roles:

| Document | Role |
| --- | --- |
| [PLAN.md](PLAN.md) | Execution plan, scope, release gates, decisions, and future phases |
| [V1-RELEASE.md](V1-RELEASE.md) | Dated evidence ledger and release receipts |
| [V1-EVALUATION.md](V1-EVALUATION.md) | Measurement procedure and D-01/D-02 acceptance criteria |
| [V1-OPERATIONS.md](V1-OPERATIONS.md) | Operations, key lifecycle, and rollback procedures |
| [AGENT-DISCOVERY.md](AGENT-DISCOVERY.md) | Deployment discovery and public client guide |
| [PIPELINE-INVENTORY.md](PIPELINE-INVENTORY.md) | 113-family publication census, acquisition status, and the second-pass gap queue; `src/routes/pipeline-inventory.json` is generated from it |
| This document | Current state, assessment reconciliation, and the unified work order |

This document does not create deployment, source, generation, acquisition, or
production approval. It records dispositions. `PLAN.md` remains the execution
authority. `V1-RELEASE.md` remains the evidence authority.

Where this document adds work, the plan was updated. Where it corrects a reading
of the evidence, the correction is recorded here and in the release ledger.

## Current position

The [current blocker register](BLOCKERS.md) tracks outstanding acquisition, engineering and release work.

CivicSignal has four distinct states. Do not treat one as another.

| State | What it is | Corpus | Retrieval | Status |
| --- | --- | --- | --- | --- |
| Live public API | Pre-alpha smoke for agents | `855cdfc6`, 2026-11-16, parser `statutes-v2`, 277,666 rows | Vector search, BYOK chat, MCP; policy not publicly reported | Available; pre-alpha, not a release |
| v1 serving candidate | Isolated staging | `855cdfc6`, 2026-11-16, parser `statutes-v2` | Hybrid scope/evidence candidate, `vectorize:hybrid-scope-evidence-v2` | Retained candidate; D-01 failed on record and is not sequenced first |
| Phase 4 previews | Local and private staging | Source-specific | Source-specific HTTP APIs | **Disabled in the live manifest** |
| Workspace preview | Local and preview API | Committee stage corpus; four weeks of 45-1 Hansard excerpts with a search-only full-text index; saved evidence and Gazette references | Deterministic relevance-ranked file feed, flags, excerpt reader | Preview; not production, not a release |

The workspace preview is separate from the live public API and the v1 serving
candidate. It runs a preview API with a stage committee database and a four-week
Hansard excerpt store. It is not production coverage, not a release, and not
full-text serving; the full-text index is search-only and responses stay
excerpt-only. The file feed is deterministic and separated into Likely related and Mentioned in passing, with a date-range sitting-week view and file/term dismissals; a semantic Search related action is planned but not enabled. Structural links appear only when the file records one. The preview is tracked in
[PR #47](https://github.com/chester-hill-solutions/civicsignal/pull/47).

The live public API is a working smoke. The November 28 cutover verified workspace
authentication, bilingual exact citations, one semantic search, the change feed,
and MCP against the October 15 snapshot. On 2026-12-01 six manual cycles advanced
the live corpus to `855cdfc6` (2026-11-16, parser `statutes-v2`, 277,666 rows).
The live manifest reports that revision and the publication time
`2026-12-01T00:47:45.069Z`. The cutover and the publication are hosted smoke
evidence, not a candidate-specific D-01 or D-02 result. The staging candidate is a
separate build with the hybrid policy. It is not the final release source.
[Public cutover receipt](evidence/2026-11-28/public-api-hard-cut.json) ·
[Publication receipt](evidence/2026-11-30/serving-plane-audit.json)

Only `statutes-canada` is queryable on the live deployment. The live manifest
reports the other 17 sources as `disabled`. This is the approved v1 scope. News,
GDELT, debates, bills, provincial law, riding/municipal/regional filters, tone,
and geography remain outside v1. [PLAN current scope](PLAN.md#current-release-scope)

**Pipeline coverage is the main line of work.** The
[federal publication inventory](PIPELINE-INVENTORY.md) tracks 113 publication
families: 68 scheduled with standing run evidence, 4 scheduled pending a first
complete native receipt, 37 local, and 4 blocked. No family is missing or still in
discovery. Admin configures freshness checks for 77 of the 113: 72 families with
runner collections, four combined daily sources, and LAW-01 production serving.
The remaining 36 have no runner in Admin: 28 Not monitored and 8 Local only. The
registry reports configured checks separately from usable verdicts, keeps partial
scope outside the verdict, and aggregates every collection in a multi-collection
family. On 2026-12-01, 40 of the 43 originally pending families passed native
readback and independent replay. LAW-07, REG-11 and REG-26 remain pending. On
2026-12-02 the first daily standing receipt passed for `health-canada-recalls`
(REG-17), which moves from Local to Scheduled. `health-canada-notices-of-compliance`
(REG-16) degraded on December 2 and passed its first complete native readback on
December 3. The Notice of Compliance scope moves to Scheduled.
[December 2 readback](evidence/2026-12-02/native-readback.json) The Publications
runner now derives its Worker enum, cron batches and container collector copies
from `services/publications/collections.json`, and validate fails on drift.
FIN-03, LAW-08 and REG-21 are wired on that registry with local replay passed.
The December 3 REG-05 scheduled run retained 50 verified outcome editions and
reported degraded coverage. CIHR funding opportunities repeated a publisher
certificate-chain failure. Its December 1 archive replayed independently. The
same native sweep verified eight Publications families and independently replayed
their dated receipts. The December 4 sweep repeated the eight verified families;
an earlier statcan-daily attempt degraded and recovered in a later occurrence,
while CIHR stayed degraded. REG-08's merged Gazette bootstrap passed independent
R2 restore and still needs a native lifecycle receipt. PAR-14 now has a standing
private iMac-backed weekly notice acquisition, and DAT-05 passed an isolated
private station-catalogue preflight; both still need their December 6 native
receipts. Direct Cloudflare access for PAR-14 remains unresolved.
[Current work order](PLAN.md#next-pass-from-main) ·
[December 3 readback](V1-RELEASE.md#december-3-scheduled-reg-05-reg-16-and-cihr-readback)
The control-plane work now has a run-ledger script and a seven-day baseline.
Deployment-aware expected occurrences and consistent receipt coverage remain open.
[Control plane](PLAN.md#consolidate-the-control-plane-not-the-data-plane) Pipeline work is judged on its own terms: records retained, languages
paired, identities reconciled, citations verified, and freshness observed. The
retained v1 gates measure the first release slice, which is statutes only. They are
not the measure of the pipeline programme. [How to read the inventory](PIPELINE-INVENTORY.md#how-to-read-the-inventory)

## Known defects and open risks

These are true now, independent of any release decision. Each one has a status and
the check that would settle it; none is closed by being unscheduled.

| Defect or risk | Status | What is actually wrong | Next check |
| --- | --- | --- | --- |
| Basic CI type-check | **Closed 2026-12-03** | PR #21 repaired the REG-05 tracing helper and the push-triggered Basic CI run passed on `main`. | [Merged PR](https://github.com/chester-hill-solutions/civicsignal/pull/21) · [Main Linux run](https://github.com/chester-hill-solutions/civicsignal/actions/runs/47143659206) |
| English retrieval shortfall | **Open** | The hybrid candidate finds 20 of 24 English provisions. The bar is 22. French reaches 23. | Rerun the holdout on a reviewed budget |
| Unverified chat claims | **Open** | Chat accepted a false claim with a valid retrieved URL. Eight cases are registered and none is independently reviewed. | Capture and review the eight cases |
| Corpus freshness | **Closed 2026-12-01** | `corpus_state` and the live manifest report `855cdfc6` (2026-11-16), parser `statutes-v2`, 277,666 rows, publication guard cleared. The change set was 1,027 added, 1,583 changed and 1,218 removed, against a 2,610-document budget. | Nothing for the manual publication. The cron-started cycle is tracked separately below. |
| No scheduled first publication | **Open** | The corpus is current, but every completed cycle was run by hand. The previous deployment recorded no run in about 38 scheduled days. The new deployment's first cron occurrence at 23:11 UTC on 2026-11-30 also produced no run. | One cycle started by the cron and read back |
| Provider failures | **Open** | Three stored requests returned HTTP 502. A local vector-floor fallback now covers them; the hosted path is unproven. | Rerun with provider observations |
| Production acquisition and rollback | **Open** | No authenticated production capture, protected copy, or authorization-preserving rollback proof exists. | Name the writers, agree the interval |
| Benchmark and latency | **Not measured** | The holdout p95 is inside 8 s, but the concurrency benchmark never ran. | Benchmark at concurrency 1 and 4 |
| 17 disabled sources | **Deliberate scope** | Not a defect. Only statutes are served; the manifest reports the rest as disabled. | Reopen only by an explicit scope decision |

## Gate status

The same facts in release-gate terms, kept because the evidence is filed that way. A gate label is not a status tracker: read the row, not the word. Nothing in this table is being sequenced first, and nothing in it is closed.

| Gate or decision | Status | Blocking evidence |
| --- | --- | --- |
| MP-01 Exact candidate | Open | Bind each operator and target to the exact qualified source |
| MP-02 Scheduled first publication | Open | Fresh UTC event, first complete publication, artifact comparison, empty calendar readback |
| MP-03 Serving acceptance | Open | D-01 rerun and benchmark; D-02 review; route checks; three HTTP 502s |
| MP-04 Production acquisition | Open | Writer authorities, common interval, authenticated capture, current schema and sequence facts |
| MP-05 Protected copy and rollback | Open | Hosted production-derived copy, switch, and authorization-preserving rollback |
| MP-06 Final release | Open | Reconcile all ten requirements on the final source |
| D-01 Retrieval quality | **Fail** | English 20/24, French 23/24. The bar is 22/24 in each language. Three requests returned HTTP 502. The benchmark did not run. |
| D-02 Chat claim review | Open | Eight registered cases; the independent review is missing. The current `ready` result is `false`. |

The repaired hybrid candidate found 20 of 24 English provisions and 23 of 24
French provisions. The overall result was 43 of 48. The overall number is not a
pass. D-01 requires 22 of 24 in **each** language. The candidate stopped before
the benchmark. [Repaired hybrid receipt](V1-RELEASE.md#november-23-repaired-hybrid-d-01)

## Reconciliation of the 2026-11-29 assessment

The assessment found real defects. It also repeated several known gates and
misread one metric. The table resolves each item.

| Assessment finding | Existing position | Disposition |
| --- | --- | --- |
| The live corpus is from 2026-10-15; upstream is 2026-11-16; parser is `unversioned` | `PLAN.md` records the October 15 corpus and the six ingestion memory failures. MP-02 and MP-04 own recovery. `AGENT-DISCOVERY.md` explains `unversioned`. The November 28 cutover is a smoke. | **Closed for corpus freshness on 2026-12-01.** The live manifest now reports `855cdfc6`, parser `statutes-v2`, 277,666 rows. The live API is still pre-alpha and has no D-01 or D-02 result. |
| Hybrid retrieval reached 89.6% overall | The ledger records 20/24 English and 23/24 French. D-01 requires 22/24 in each language. Three HTTP 502s stopped the run before the benchmark. | **Corrected interpretation.** The candidate fails D-01. Do not cite 43/48 as a pass. Use `metrics.byLanguage`. |
| Three HTTP 502s | The three stored failures were interpretation and evidence provider errors. A local vector-floor fallback now keeps one hybrid-policy trace and refuses when no above-floor candidate exists. | **Mitigated locally.** The hosted D-01 rerun remains open. |
| `section 49(2)` resolves to nothing | The current citation checks use numeric sections. No test covers a subsection label against a parent-section row. | **New work.** Reopen citation acceptance. See N-01. |
| `section 210 of the Labour Code` resolves to an unrelated Order | The parser test uses four titles. The production-scale title list has 5,198 titles in the local export. The partial fallback accepts any word longer than four characters. | **New work.** Replace the fallback and test with the production title list. See N-02. |
| No self-serve key issuance or paid price | `PLAN.md` Phase 2 allows manual pilot provisioning. D-06 owns the pilot audience and experiment. D-07 owns the usage contract. Paid pricing is a separate deferred commercial decision. | **Deliberate deferral, partly lifted.** Self-serve key management is implemented behind `WORKSPACE_API_KEYS` (off by default); see `docs/KEY-ISSUANCE-DESIGN.md`. Paid pricing remains deferred, and this is still a Phase 2 adoption dependency. |
| Market competitiveness is weak against CanLII, LexisNexis, and vLex | `PLAN.md` Phase 2 tests demand. D-06 selects the audience, task, name, window, and stop criteria. The plan makes no current market claim. | **Assessment only.** It does not change v1 scope. Phase 2 decides whether to continue, change, or stop. |
| Chat claim support is unmeasured | D-02, issue 4, and the November 28 probe already record this. Chat accepted a false claim with a valid retrieved URL. | **Known and open.** No plan change. Any unsupported or unreviewed claim blocks chat acceptance. |
| Seventeen sources are disabled | The approved v1 scope excludes them. Phase 4 owns the previews. The live manifest reports their real state. | **Deliberate v1 scope.** Not a defect. Distinguish preview from release. |
| Six tests failed | The repository pins Bun 1.3.5. The assessed run used Bun 1.4.4. The pinned November 28 run passed 2,775 tests with 23 skips. Five failures are the Bun pin; one is a load-sensitive EPIPE that passes alone. | **Environment-only.** No product regression. Run the pinned runtime or add a version guard. |
| The live retrieval policy and reranker are not public | Target provenance requires them. The public manifest exposes the encoder only. Authenticated responses carry a `retrieval` observation. | **New transparency item.** Publish the policy and reranker in discovery or the agent guide. See N-04. |
| Retrieval takes about 4.3 s p50 and 6.1 s p95 completed; 6.6 s p95 across all attempts | D-01 requires 8 s completed-client p95 at concurrency 1 and 4. The holdout is within the bar. The benchmark did not run. | **Within the approved holdout bar.** The benchmark is still required. Latency is not the current failure. |
| The corpus has placeholders and repealed rows | `CORPUS.md` records 23,186 placeholders and 38,108 repealed rows. Exact lookup can return a placeholder or a repealed provision. Status is exposed. | **Known data quality.** Add placeholder and repealed cases to citation acceptance. See N-06. |
| The news licence URL does not resolve | The plan says the Policorner wire keeps its own brand. News is not active. D-08 owns source legal review. | **Dormant risk.** Resolve before activation. Not a v1 blocker. |
| The Worker response has no HSTS or CSP | The Worker sets nosniff, frame denial, and referrer policy. It does not set HSTS or CSP. Cloudflare may add them at the zone. | **Minor hardening item.** Check the edge before browser use. Not a v1 blocker. |

## New work from the assessment

### N-01 Normalize subsection citation labels

A caller can cite a subsection, such as `section 49(2) of the Privacy Act`. The
parser returns `49(2)`. The store keeps the parent section as `49`. The exact
lookup queries `section = '49(2)'` and returns nothing.

This affects three surfaces:

- `GET /api/brief` when the question contains the citation.
- `POST /api/chat` when retrieval parses the question.
- MCP `cite_provision` when the caller supplies a subsection label.

Acceptance:

- `49(2)` resolves to the row for section `49`.
- The response keeps the requested subsection label and the parent provision text.
- The same behavior works in English and French.
- A truly missing subsection returns a typed empty result.
- Tests run through the HTTP brief, chat retrieval, and MCP cite paths.

Owner: API engineer. Requirement: MP-03.

### N-02 Replace the partial Act-title fallback

When no exact title matches, the parser accepts the first Act that contains any
word longer than four characters. The title list is alphabetical. Common words
such as `labour`, `employment`, `section`, `right`, and `canada` match unrelated
instruments.

With the 5,198-title export, `section 210 of the Labour Code` resolves to a long
Order Transferring instrument, not the Canada Labour Code. The exact lookup then
returns nothing, or a wrong provision if the matched instrument has that section.

Acceptance:

- A shorthand such as `Labour Code` resolves only through a curated alias or a
  distinctive multiword match.
- A single common word never selects an instrument.
- A question about a provincial or unknown Act returns a typed refusal, not a
  random federal instrument.
- Tests use the production title list, not a four-title fixture.

Owner: API engineer. Requirement: MP-03.

### N-03 Reopen citation acceptance

The November 28 exact-citation probe used numeric sections. It did not cover
subsections, shorthand titles, placeholders, repealed provisions, or the
production title list. The checked box for citation parity is too narrow.

Acceptance:

- Add cases for numeric, decimal, subsection, shorthand, bilingual, repealed,
  placeholder, and missing citations.
- Run the cases through `/api/brief`, `/api/statutes`, chat retrieval, and MCP
  `cite_provision`.
- Record the result in the release ledger before MP-03 can close.

Owner: API engineer and evaluation owner. Requirement: MP-03.

### N-04 Publish the serving policy

The public manifest reports the encoder. It does not report the retrieval policy,
the reranker, or whether Jev or hybrid is active. The measured paths differ
materially: vector plus Jev reached 32/48 top-five, and hybrid reached 43/48
single-answer. The default v5 policy has no committed holdout. A caller cannot
tell which policy serves a request without an authenticated response.

Acceptance:

- `/.well-known/civicsignal.json` or the agent guide reports the active
  `retrievalPolicy`, the reranker state, and whether Jev or hybrid is enabled.
- The report contains no secret and no provider credential.
- The value matches the `retrieval` observation on a live request.

Owner: API engineer and product owner. Decision: D-07.

### N-05 Pin the test runtime

The repository pins Bun 1.3.5 in the README and in the protected-state builder.
The assessed run used Bun 1.4.4. Five protected-state tests refused preparation
because the builder requires 1.3.5. One restore test failed under load and passed
alone.

Acceptance:

- `bun run validate` fails fast on an unsupported Bun version, or the pin is
  updated with a full pass on the pinned runtime.
- The release ledger records the exact runtime for each run.

Owner: release engineer.

### N-06 Add citation data-quality cases

The corpus contains placeholders and repealed provisions. Exact lookup can return
them. The status is exposed, but the citation acceptance cases do not check it.

Acceptance:

- A placeholder citation returns the row with `status: placeholder`.
- A repealed citation returns the row with `status: repealed` and
  `inForce: false`.
- A missing citation returns an empty result.
- The MCP summary marks a repealed result as not in force.

Owner: evaluation owner.

### Implementation status

| Work | Status | Evidence |
| --- | --- | --- |
| N-01 Subsection normalization | **Done locally** | D1 and PostgreSQL exact lookup; `/api/statutes`, `/api/brief`, chat, and MCP regressions |
| N-02 Title resolution | **Done locally** | Exact titles, curated aliases, provincial qualifiers, multiple Act/section refusal, and the 5,198-title production fixture |
| N-03 Citation acceptance | **Done locally** | Numeric, decimal, subsection, nested subsection, shorthand, bilingual, repealed, placeholder, and missing cases |
| N-04 Serving-policy disclosure | **Done locally** | Manifest `retrieval` object and `llms.txt`; the discovery guide documents them; exact-only, rerank, hybrid, unavailable, and half-configured hybrid tests |
| N-05 Test runtime guard | **Done locally** | `packageManager: bun@1.3.5`; `validate` fails fast; opt-in warning; runtime tests |
| N-06 Citation data-quality cases | **Done locally** | Placeholder, repealed, and missing cases on D1, PostgreSQL, MCP, and brief status |
| MP-03 provider failover | **Done locally** | Interpretation/evidence provider errors fall back to one hybrid-policy vector-floor trace; invalid quotes and infrastructure failures still error |

The local work does not close D-01. The hosted holdout, benchmark, and
provider-failure rerun remain open; the three stored 502s now fall back locally.
N-04 reports the configured policy; it does not measure live retrieval quality.
Residual citation limits: bare ranges such as “5 to 7” and mixed explicit/bare questions can resolve one label instead of refusing. Callers should provide one explicit citation. The exact-title path does not reject a province name next to an otherwise exact federal title.

## Corrected quality position

| Measure | Result | Reading |
| --- | ---: | --- |
| Hybrid English accuracy | 20/24 | **Fail.** The bar is 22/24. |
| Hybrid French accuracy | 23/24 | Pass. |
| Hybrid unsupported acceptance | 0/8 English, 0/8 French | Pass. |
| Hybrid accepted without gold | 1 English, 0 French | At the limit, not over it. |
| Hybrid request errors | 3/64 | **Fail completeness.** Two English, one French. |
| Hybrid holdout p95 | 6.14 s completed; 6.57 s across all attempts | Within the 8 s bar; benchmark missing. |
| Vector fallback English accuracy | 17/24 | **Fail.** |
| Vector fallback French accuracy | 15/24 | **Fail.** |
| Vector fallback false rejection | 4/24 English, 6/24 French | **Fail.** |
| Chat claim review | Missing | **Blocked.** The evidence check is not ready. |

The hybrid candidate is promising. It refused every unsupported question and
found most French provisions. It does not meet the approved English bar. It also
did not complete the benchmark. Do not describe it as release-ready.

The live deployment has no D-01 measurement on either the October 15 or the
November 16 revision. Its quality is not the quality of the November staging
candidate.

## Unified work order

Kept for traceability. The MP-01 through MP-06 order is not the active queue and none of its items is closed; the active work is the publication pipeline inventory. The same defects are listed plainly under [Known defects and open risks](#known-defects-and-open-risks). The assessment added citation work inside MP-01 and MP-03, one transparency item, and test hardening. N-01 through N-06 are done locally; their rows remain for traceability. All hosted gates remain recorded and undriven.

| Priority | Work | Owner | Acceptance | Document |
| --- | --- | --- | --- | --- |
| P0 | N-01 and N-02 citation normalization and title resolution | API engineer | Subsection and shorthand citations resolve or refuse correctly; production-title tests pass | This document; `PLAN.md` MP-03 |
| P0 | N-03 citation acceptance | API and evaluation owners | Cases pass through HTTP, chat, and MCP; ledger records the result | `V1-RELEASE.md` |
| P0 | MP-03 provider failures and D-01 rerun | Evaluation operator and API owner | English at least 22/24; French at least 22/24; all requests complete; benchmark at both concurrency levels | `V1-EVALUATION.md` D-01 |
| P0 | D-02 chat claim review | Product owner and evaluation operator | Eight cases captured and every factual claim independently reviewed | `V1-EVALUATION.md` D-02 |
| P0 | MP-02, MP-04, MP-05, MP-06 | Pipeline, release, and migration engineers | Scheduled first publication; consistent production capture; protected copy; final release packet | `PLAN.md` Phase 1 |
| P1 | N-04 serving policy disclosure | API engineer and product owner | Manifest or guide reports policy, reranker, and Jev/hybrid state | `AGENT-DISCOVERY.md` |
| P1 | Phase 2 demand test and onboarding | Product owner | D-06 selects audience, task, name, window, and stop criteria; manual provisioning is acceptable for the pilot | `PLAN.md` Phase 2 |
| P1 | Chat runtime claim decision | Product owner and API owner | Issue 4 resolved; any control stays inside the successful-usage boundary | `PLAN.md` decisions |
| P2 | N-05 test runtime guard | Release engineer | Validate fails on an unsupported Bun version or the pin is updated | `README.md`; `V1-OPERATIONS.md` |
| P2 | N-06 citation data-quality cases | Evaluation owner | Placeholder, repealed, and missing cases pass | `V1-RELEASE.md` |
| P2 | D-08 source legal review | Product owner and source owners | Each Phase 4 source has current terms, cadence, and permitted use | `LICENCE-REGISTER.md`; `PLAN.md` |
| P2 | Edge security headers | Platform owner | Confirm HSTS and CSP at the zone or add them to the Worker before browser use | `src/security-headers.ts` |
| P2 | Wrangler-to-`cf` migration | Platform owner | No new wrangler commands; existing calls move in the same change. `cf deploy` needs a project manifest, so migrate the 29 services as one project rather than one at a time | House rules; `README.md`; `PLAN.md#consolidate-the-control-plane-not-the-data-plane` |
| P2 | Pipeline control plane and run ledger | Platform and pipeline owners | One query reports every expected occurrence and its outcome; degraded families visible without per-service enumeration; each service keeps its own image, limits and logs | `PLAN.md#consolidate-the-control-plane-not-the-data-plane` |

## What did not change

These points were challenged by the assessment and remain as planned:

- **The live API is pre-alpha.** It now serves the November 16 snapshot after the
  manual publication on 2026-12-01. The serving candidate is the separate November
  16 staging build with the hybrid policy. The two states are separate.
- **Only statutes are in v1.** The other sources are Phase 4 previews. Their
  disabled state is honest, not a broken feature.
- **Manual pilot provisioning is allowed.** No self-serve key flow is required
  before D-06. Self-serve is a distribution decision, not a release gate.
- **No paid price is published.** Paid pricing is a separate deferred commercial
  decision. D-06 and D-07 cover the pilot and the usage contract. The free
  allowance is usage-limited.
- **Chat generation is BYOK.** The caller supplies the provider key. The product
  does not store it.
- **The corpus is current-law only.** Point-in-time and historical versions are
  outside v1. The change feed reports observed source changes, not legal
  commencement dates.
- **The test failures are environmental.** The pinned Bun 1.3.5 run is the
  authoritative validation record.

## Open decisions and unknowns

| Item | State | Next check |
| --- | --- | --- |
| D-01 retrieval quality | Fail | Rerun after the citation fixes and the 502 investigation |
| D-02 chat claims | Open | Capture eight cases; independent review |
| D-03 operation budgets | Open | Approve finite windows for each hosted action |
| D-04 writer authorities | Open | Name the production writers and the maintenance interval |
| D-05 final release | Open | Review the complete evidence and rollback packet |
| D-06 audience and demand test | Open | Select audience, task, name, window, and stop criteria |
| D-07 usage and reconciliation contract | Open | Confirm the unit, retry behavior, and reconciliation |
| D-08 Phase 4 source use | Open | Confirm terms, cadence, and bilingual coverage per source |
| Live retrieval policy | Unknown | Read the authenticated `retrieval` observation or expose it in discovery |
| Production pipeline health | Partly mapped | Acquisition is inventoried across 113 families with last-good pointers. The statutes serving advance completed on 2026-12-01. The live manifest reports `855cdfc6`, parser `statutes-v2`, 277,666 rows. The cron-started cycle is still unproven. | Read back one cycle started by the cron |
| Pipeline bilingual document gaps | Open | Six ECCC works still lack a verified alternate-language edition, against 29 single-edition works and 23 works with verified alternates. Four DFO works were recovered on 2026-12-01 through deterministic publisher language routes, adding eight alternate documents and 3,425 passages. The six remaining works are NRCan-hosted HTTP 202 access gaps. [ECCC alternate replay](evidence/2026-11-25/eccc-alternate-replay.json) · [Gap classification](evidence/2026-11-29/eccc-partner-document-gap-classification.json) · [Route replay](evidence/2026-12-01/eccc-alternate-language-routes.json) |
| Live November 16 quality | Unmeasured | Run a bounded evaluation on the live revision if approved |
| Chat claim accuracy | Unmeasured | D-02 |
| Demand and willingness to pay | Unmeasured | Phase 2 |
| Competitor pricing | Unmeasured | Phase 2 competitor review |

## Document updates made on 2026-11-29

- Created this master state document.
- Linked it from [README.md](../README.md), [PLAN.md](PLAN.md), and
  [AGENT-DISCOVERY.md](AGENT-DISCOVERY.md).
- Added the two citation defects, the citation-acceptance item, the
  policy-disclosure item, the test-runtime guard, and the citation
  data-quality cases to the MP-01 and MP-03 work orders in
  [PLAN.md](PLAN.md#phase-1-close-the-v1-release).
- Appended the assessment reconciliation to
  [V1-RELEASE.md](V1-RELEASE.md#november-29-assessment-reconciliation).
- Added the `43/48` reading note to
  [V1-EVALUATION.md](V1-EVALUATION.md#d-01-serving-decision).
- Added the live-versus-release distinction to
  [AGENT-DISCOVERY.md](AGENT-DISCOVERY.md#release-status).
- Implemented N-01 through N-03 locally, added the 5,198-title production
  fixture, and recorded the repair in
  [V1-RELEASE.md](V1-RELEASE.md#november-29-citation-repair).
- Implemented N-04 locally: the manifest `retrieval` object and `llms.txt` now
  report the configured mode, policy, and reranker; the discovery guide documents
  them. Recorded the receipt in
  [V1-RELEASE.md](V1-RELEASE.md#november-29-retrieval-policy-disclosure).
- Implemented N-05 and N-06 locally: the Bun 1.3.5 validation gate and the
  placeholder/repealed/missing citation status cases. Recorded the receipt in
  [V1-RELEASE.md](V1-RELEASE.md#november-29-runtime-guard-and-citation-status-cases).
- Added the MP-03 hybrid provider fallback locally and recorded it in
  [V1-RELEASE.md](V1-RELEASE.md#november-29-hybrid-provider-fallback).
- Recorded the November 29 pipeline pass in
  [V1-RELEASE.md](V1-RELEASE.md#november-29-pipeline-pass): the REG-02 access
  recheck and the PAR-19 transport retry.
- Added the pipeline coverage position and the inventory role to this document,
  and restated production pipeline health as partly mapped.
- Reconciled four release-ledger source rows with the commits that landed the
  work (`912acc0`, `ce8e79d`) instead of leaving them as uncommitted trees.
- Audited all 54 second-pass queue rows against their receipts and recorded the
  result in
  [V1-RELEASE.md](V1-RELEASE.md#november-29-pipeline-queue-audit): 39 verified,
  8 corrected and 7 narrowed to what was actually examined.
- Added `bun run check:pipeline-inventory` to `validate` and to CI so the public
  inventory cannot drift from its source document.
- Recovered the thirteen Gazette issues and extras the audit flagged as missing;
  2015–2021 now verifies all 547 issues and 88 extras. Recorded in
  [V1-RELEASE.md](V1-RELEASE.md#november-29-pipeline-queue-audit).
- Relabelled five queue rows that presented an edition or observation-date
  difference as a disagreement; no count changed. Recorded in
  [V1-RELEASE.md](V1-RELEASE.md#edition-differences-relabelled).

## Document updates made on 2026-12-01

- Reconciled the live state after the November publication: the live manifest
  reports `855cdfc6`, 2026-11-16, parser `statutes-v2`, 277,666 rows.
- Repaired the corpus-freshness row, which held both the closed state and the
  superseded October text, and updated the current-position, assessment,
  quality, and open-decision rows that still described the live corpus as
  October 15.
- Updated [AGENT-DISCOVERY.md](AGENT-DISCOVERY.md), [PLAN.md](PLAN.md), and
  [V1-OPERATIONS.md](V1-OPERATIONS.md) to the same live revision.
- Recorded that the manifest `retrieval` object is implemented locally but is
  not in the live manifest yet.
- Appended the publication receipt to
  [V1-RELEASE.md](V1-RELEASE.md#december-1-statutes-publication).
- Verified the first native receipt and independent replay for 40 of the 43
  pending pipeline families. LAW-07, REG-11 and REG-26 remain scheduled pending.
  Updated the inventory counts to 66 scheduled, 3 scheduled pending, 40 local,
  and 4 blocked. [Native readback](evidence/2026-12-01/native-publication-readback.json)
- Checked the three P1 local extension paths. REG-05, REG-08 and PAR-04 each
  need new acquisition, schema and runtime work; none is a configuration-only
  extension. [Scope checks](evidence/2026-12-01/local-p1-scope-checks.json)
- Recovered four DFO works through deterministic publisher language routes.
  Eight alternate documents and 3,425 passages were added. The six remaining
  works are NRCan-hosted HTTP 202 access gaps. [Route replay](evidence/2026-12-01/eccc-alternate-language-routes.json)
- Completed manual preflight and independent replay for the five Batch 1 local
  Publications collections. Fiscal Monitor's first attempt was terminated; a
  fresh retry passed. Native calendar readbacks are scheduled for December 2
  and 6. Inventory statuses remain Local until those receipts pass.
  [Batch 1 evidence](evidence/2026-12-01/local-hosting-batch-1.json)
- Completed Batch 2 on `8d2e6d10`: all five manual preflights and independent
  replays passed. The Receiver General TLS issuer is now supplied from the
  existing Entrust bundle. Native readbacks are scheduled for REG-16 on
  December 2 and the four Sunday collections on December 6.
  [Batch 2 evidence](evidence/2026-12-01/local-hosting-batch-2.json)
- Completed Batch 3 on `ecb99eb0`: five more Publications collections passed
  manual preflight and independent replay on a separate Sunday 21:00 UTC batch.
  Species at Risk passed after one transient reset. Native readbacks are
  scheduled for December 6. [Batch 3 evidence](evidence/2026-12-02/local-hosting-batch-3.json)
- Completed Batch 4 for GOV-19 and REG-19 on `87275552`: five collections
  passed manual preflight and independent replay. GOV-24 was deferred after LAC
  rate limiting and removed from the standing batch. Native readbacks are
  scheduled for December 6. [Batch 4 evidence](evidence/2026-12-02/local-hosting-batch-4.json)
- Completed Batch 5 on `8baf283b`: GOV-18 and DAT-03 passed manual preflight
  and independent replay. The archive gateway now uses one catch-all egress
  handler instead of exceeding Cloudflare's interceptor limit, and Procurement
  Ombud uses the documented Entrust issuer. Native readbacks are scheduled for
  December 6. [Batch 5 evidence](evidence/2026-12-02/local-hosting-batch-5.json)
- Completed Batch 6 on `2c16a00b`: PAR-19 index/policy metadata and DAT-06
  listed editions passed manual preflight and independent replay. Native
  readbacks are scheduled for December 6.
  [Batch 6 evidence](evidence/2026-12-02/local-hosting-batch-6.json)
- Added PAR-09 to the existing Parliament occurrence on `02839345`: 68 paired
  Senate response tablings across 58 question numbers passed manual preflight
  and independent restore/replay. Native readback is scheduled for December 5.
  [PAR-09 evidence](evidence/2026-12-02/local-hosting-par-09.json)
- Added DAT-02 on `fe7f3b70`: the WDS catalogue and dated change inventory
  passed manual preflight and independent replay. The Friday selector rejects
  empty release inventories, so an unreleased day cannot advance the archive.
  Native readback is scheduled for December 6.
  [Batch 7 evidence](evidence/2026-12-02/local-hosting-batch-7.json)
- Added GOV-14 travel and hospitality resources to Institution Coverage on
  `04eaa699`. Both producer attempts and targeted replays passed; the full
  manual refresh was degraded by stale inputs and unrelated pre-existing
  failures. Native readback is scheduled for December 5.
  [GOV-14 evidence](evidence/2026-12-02/local-hosting-gov-14.json)
- Added FIN-16 proactive contracts on `4f44e6ee`. The targeted replay passed
  with all four registered resources and a 26.7-second producer attempt. The
  first replay hit the prior image during rollout; a fresh occurrence passed
  after image activation. Native readback is scheduled for December 5.
  [FIN-16 evidence](evidence/2026-12-02/local-hosting-fin-16.json)
- Added PAR-10 Library originals to the Parliament occurrence on `8576aadf`.
  The fixed four-paper IRCC series passed manual preflight and independent
  readback with 28 receipts and 24 unique objects. Native readback is scheduled
  for December 5. [PAR-10 evidence](evidence/2026-12-02/local-hosting-par-10.json)
- Added PAR-18 House Speaker rulings on `8d14f695`. The bilingual catalogue
  passed manual preflight and independent readback with 62 cited editions,
  54 retained originals, and 27 sittings. Native readback is scheduled for
  December 5. [PAR-18 evidence](evidence/2026-12-02/local-hosting-par-18.json)
- Left the cron-started cycle, D-01, D-02, and the other hosted gates open.
