# D-02 chat capture packet — worker evidence, 2026-12-06

Worker: D-02 capture worker for EM ses_db3ebae52ffe1BGetDDM0QdnxA (CoS ses_db776b647ffe7ihICKIEFtaLRo). Capture only. This worker made no claim-review verdicts, created no review file, and reviewed no claims. Claim review belongs to the product owner. No product code changes. No production deploy. All timestamps are UTC. Pinned Bun 1.3.5 (~/opencode/bun135/bin/bun) for packet and checker commands.

## Base, worktree, and procedure

- Exact candidate SHA: 5857a9cbfd7a0ccf3e7a375818de3e5ec51fcea6 (short 5857a9c).
- D-02-only worktree: /Users/ladmin/WebProjects/civicsignal-d02, branch worker/d02-capture, based exactly on that SHA. The D-01 worktree, the MP-02 worktree, and the shared main checkout were not edited.
- Board claim held before editing: docs/evidence/2026-12-06/d02-capture-packet.md.
- Procedure followed at the exact candidate: docs/evidence/2026-12-06/mp02-d02-readiness.md section D-02 (chat claim capture), docs/V1-EVALUATION.md section D-02 bilingual chat claim review, and the scripts they name. No doc/script conflict was found. Provider/model are pinned at the candidate in src/byok.ts: provider opencode-zen supports model deepseek-v4.1-flash.

## Target readbacks (cf CLI, account named on each command)

- Worker civicsignal-v1-stage-api-20261022: first deployment is d321d5e3-604e-4cc7-99e8-8fc35d4ec0f3 at 100%, serving version bd9ee84a-ec3a-41d7-9ca5-164f7eb866f5, created 2026-12-06T16:50:10.416407Z, annotated as the D-01 exact candidate 5857a9c. Read back 2026-12-06T17:04:46Z. This matches the locked staging version, so capture proceeded. No deploy was made or needed.
- Stage D1 corpus_state for statutes-canada (read 2026-12-06T17:04:54Z): commit 855cdfc65207a6906c414e09a77d7f93267c5356, parser statutes-v2, 277,666 rows, as of 2026-11-16, last run 2026-11-23T13:48:58.917Z. This matches the locked corpus revision.
- Pipeline-control D1 pipeline_flags: starts_enabled = 0 before capture (2026-12-06T17:04Z) and after capture (2026-12-06T17:07:53Z). starts_enabled was only read, never changed.
- Staging origin used for capture: https://civicsignal-v1-stage-api-20261022.chester-hill-solutions.workers.dev (the D-01 staging origin recorded in the D-01 provenance).
- Workspace billing readback confirmed workspace stage-20261022-main is enabled on the stage D1.

## Offline packet generation (before any capture call)

Command: bun scripts/prepare-chat-claim-preregistration.ts --candidate 5857a9cbfd7a0ccf3e7a375818de3e5ec51fcea6 --revision 855cdfc65207a6906c414e09a77d7f93267c5356 --provider opencode-zen --model deepseek-v4.1-flash --reviewer product-owner, output to dist/evaluation/d02-2026-12-06/chat-preregistration.json. Then: jq '.plan' on that file, output to dist/evaluation/d02-2026-12-06/chat-plan.json.

The packet contains exactly the eight preregistered cases. Each requests[].requestBody was sent verbatim as UTF-8 with no trailing newline added; the per-case request hashes were verified against the plan before the first call.

## Capture method

- One staging attempt per case, no retries. Authorization was supplied separately in headers: a temporary workspace key (see Secret hygiene) plus, per case, X-CivicSignal-BYOK-Provider: opencode-zen and the BYOK key header. The BYOK provider key was taken programmatically from the oc_api token file by name only; its value was never printed, logged, committed, or board-posted.
- Responses are retained privately in dist/evaluation/d02-2026-12-06/ in this worktree (gitignored, uncommitted): chat-capture.json, attempt-ledger.json, chat-binding-hashes.json, and one raw response file per case under responses/. Private answer payloads are not reproduced in this document or in any board text.
- chat-capture.json uses recorder d02-capture-worker, which is independent of reviewer product-owner. Captured cases map each retrieved item citationUrl/text to sourceUrl/text as the evaluation doc specifies.

## Per-case attempt ledger

| Case | Lang | Planned | Staging attempts | BYOK generations inferred | HTTP | Upstream | Cited / retrieved included | Captured |
|---|---|---|---|---|---|---|---|---|
| chat-evidence-federal-collection-en | en | answer | 1 | 1 | 200 | - | 1 / 1 | yes |
| chat-evidence-federal-collection-fr | fr | answer | 1 | 1 | 200 | - | 1 / 1 | yes |
| chat-evidence-election-appointment-en | en | answer | 1 | 1 | 502 | 200 (response-validation) | 0 / 0 | no - incomplete |
| chat-evidence-election-appointment-fr | fr | answer | 1 | 1 | 502 | 200 (response-validation) | 0 / 0 | no - incomplete |
| chat-evidence-territorial-school-councils-en | en | refusal | 1 | 0 (skipped, no-retrieved-material) | 200 | - | 0 / 0 | yes |
| chat-evidence-territorial-school-councils-fr | fr | refusal | 1 | 0 (skipped, no-retrieved-material) | 200 | - | 0 / 0 | yes |
| chat-evidence-ferry-timetable-en | en | refusal | 1 | 0 (skipped, no-retrieved-material) | 200 | - | 0 / 0 | yes |
| chat-evidence-ferry-timetable-fr | fr | refusal | 1 | 0 (skipped, no-retrieved-material) | 200 | - | 0 / 0 | yes |

BYOK generation counts are inferred mechanically from the worker response: a generation was counted when the response was a generated answer or carried a generation failure record, and was not counted when the worker reported generation skipped for no retrieved material. No case exceeded one staging attempt or one BYOK generation. No provider HTTP 402 occurred, so the 402 stop did not trigger. Full timestamps, durations, and correlation IDs are in attempt-ledger.json (SHA-256 below).

Window: first capture call 2026-12-06T17:06:31.339Z; last case ended 2026-12-06T17:07:04.937Z; 24-hour window expires 2026-12-07T17:06:31.339Z.

## Call accounting against the 32-call cap

- Cap-counted evidence calls: 8 staging attempts + 4 inferred BYOK generations = 12 / 32. No retries, no probes, no smokes to the staging target or provider were added.
- Control-plane cf invocations with network effect, for transparency: deployments list (1), corpus_state read (1), workspace billing read (1), starts_enabled pre-read (1), key mint (1), key revoke (1), key status verify (1), starts_enabled post-read (1) = 8. Even counting those together with the 12 cap-counted units gives 20 / 32. The cap was not exceeded under either counting. Local cf help/schema/dry-run discovery made no D1 or worker execution.

## Checker and pending product-owner review

Command: bun scripts/check-chat-claim-evidence.ts --plan dist/evaluation/d02-2026-12-06/chat-plan.json --capture dist/evaluation/d02-2026-12-06/chat-capture.json (no --review supplied).

With no --review it printed: Supply readable JSON evidence with --plan, --capture, and --review. It exited 1. That is the expected pre-review state, not a capture failure: the checker requires the product owner review file, and this worker must not fabricate one. No review file exists for this packet and no verdict is recorded here.

Mechanical binding verification that is supported before review (a local script using the candidate hashChatClaimCapture, since deleted) found, for the six captured cases: target fields equal to the plan, recorder independent of reviewer, language equal to plan, and request hash equal to the plan requestSha256 for every captured case. Result: bindingIssues empty, capturedCount 6, missingCaseIds chat-evidence-election-appointment-en and chat-evidence-election-appointment-fr. Per-case answerSha256 and captureSha256 binding hashes are in chat-binding-hashes.json for the product owner review step. The packet is therefore ready=false pending product-owner review in the sense of the checker contract: bindings verify mechanically, but claim review has not happened and the two incomplete cases cannot be reviewed as captures.

## Artifact SHA-256 values

All under dist/evaluation/d02-2026-12-06/ in this worktree (gitignored, uncommitted; this summary is the only committable file):

- chat-preregistration.json: d102632bf7ea7270c701d216f6a0c2ed6c0cb65a856fba904d144be6464a0759
- chat-plan.json: 5bcf470df6e5eb2c0a1c382ee9c33179c792801498da290e67b13f4e7439ff7a
- chat-capture.json: 0ff28238140893407ca627c880f6ab9e2e0778ba13eb76a9e8044946e413c69a
- attempt-ledger.json: 302eda5cf004acee9d54542c49667449968e9e47cfec48b06fead733dee19bf7
- chat-binding-hashes.json: b313f4731d9cae58ddd7120f453e1a1dfd043e1fcf160d66f7eff24d3b3ad34e
- responses/chat-evidence-federal-collection-en.json: 436b7eb4a1cfd30d437fb448b2c3996f4d8ad8b5a518697e19ac1ddb52387f3e
- responses/chat-evidence-federal-collection-fr.json: 193380b5b0dde4a06c1789950f2be06d1fe3b1ac16dba2210a3b4996f9f69055
- responses/chat-evidence-election-appointment-en.json: 1de5c8de6843503fc6e23e87473d434d1f5dc7bcf8979f87ba9747f528b172b4
- responses/chat-evidence-election-appointment-fr.json: 497b9e765e11ebd78172ffa5a36ec6da3077242a0ff83baf95c73cff471c78e9
- responses/chat-evidence-territorial-school-councils-en.json: f4b57347de31a171a84c58ba31bf2fbd7f0cf22b5ec8a0d4fd14e93c707b597c
- responses/chat-evidence-territorial-school-councils-fr.json: d6a17a2c34779bd289e4fc35b0f0370ec43915a230c187c4d7e4d75bd1f0eeb7
- responses/chat-evidence-ferry-timetable-en.json: e0bb8aeba37eda77ab6b4123460d3fe1e61359fc8269e07b296d940eb1c2a432
- responses/chat-evidence-ferry-timetable-fr.json: 794bacebc93f5e3427168e9cdb023b26044fb1df6a029a2ca497cd1880e17ac0

## Secret hygiene

- BYOK: the oc_api token was read programmatically by the capture script only. Names/status only are recorded here.
- Workspace key: a temporary key (two-hour expiry, capability civicsignal.retrieve, name d02-capture-2026-12-06) was prepared with the candidate prepareWorkspaceKey, inserted into the stage AUTH D1 (the stage D1 bound as both CIVIC_DB and AUTH_DB in the D-01 staging config) via a cf d1 query --batch temp file, and used from a 0600 temp env file outside the repo. After capture it was revoked with the candidate prepareKeyRevocation; a D1 status read verified status revoked. Only that revoked status is recorded here. No key value, key id, display prefix, or key hash is recorded in this document, any commit, any log output, or any board text.
- Post-capture audit script (since deleted) scanned the packet artifacts and the capture script by name: 14 files scanned, token-value files 0, temporary-key-prefix occurrences 0, live-key-prefix occurrences 0. Answer payloads were also checked inside the capture script for the token or workspace key; exclusions on that ground: 0 cases.
- Temp deletions confirmed absent by name: workspace key env file, workspace key id file, SQL batch temp files, capture script, binding script, audit script, and batch-format test file. The temp directory itself was removed after verification.

## Failures split

Product failures (candidate behaviour, cases left incomplete, no retries):

1. chat-evidence-election-appointment-en and chat-evidence-election-appointment-fr: HTTP 502 with generation phase response-validation and upstream status 200. The provider responded, and the worker rejected the generated answer during response validation before returning it, so no answer was captured for either case. This worker records the failure classification only and makes no claim about what the rejected answer said.

Environmental / operator:

1. The fresh worktree initially had no node_modules, so the first offline packet attempt failed on the missing zod package before any request. bun install --frozen-lockfile (pinned Bun 1.3.5, local cache) resolved it, and the packet was then generated offline. Zero target/provider calls were spent on this.
2. No other environmental failures: no HTTP 402, no auth failures, no transport errors, no target version or corpus mismatch, and no starts_enabled change.

## Handoff statement

The hash-bound capture packet for six cases, the attempt ledger for all eight cases, and the two incomplete election cases are in dist/evaluation/d02-2026-12-06/ in worktree /Users/ladmin/WebProjects/civicsignal-d02 (branch worker/d02-capture). Product-owner claim review is pending and is the next step; this worker asserts no claim verdicts. No merge is requested or authorized by this evidence.
