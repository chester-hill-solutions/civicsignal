# D-02 election FR recapture 2 — worker evidence, 2026-12-06

Worker: final FR recapture worker for EM ses_db3ebae52ffe1BGetDDM0QdnxA (CoS ses_db776b647ffe7ihICKIEFtaLRo). Exactly one additional recapture attempt was made for `chat-evidence-election-appointment-fr` only; no other case was recaptured. This worker made **no claim verdict**: no supported, unsupported, or refusal verdict was recorded for the FR case, and no review file was created. If capture had succeeded, the captured answer would have returned to CoS through EM for product-owner review. No product-code changes, no committed config changes, and no production deploy were made. All timestamps are UTC.

## Base, diagnostic ancestor, and packet

- Fetched `origin/main` at start: `9c19b14fd4068a1378f9949ec234d2769c1a6e2d` (short `9c19b14`), the merge commit of PR #87. `git merge-base --is-ancestor 8adc9f2d0023d94f72641c82245aa7f9c1fd6458 HEAD` succeeded, so the exact candidate for the packet and the deploy is that fetched base SHA and it contains diagnostic commit `8adc9f2` ("Add closed diagnostic codes for chat validation rejections").
- Recapture-only worktree: `/Users/ladmin/WebProjects/civicsignal-frrecap2`, branch `worker/d02-fr-recapture2`, based exactly on that SHA. The D-01, D-02, recapture, diagnostic, preview, MP-02, and shared-main checkouts were not edited. Board claims were held on this worktree board before editing this summary file and (temporarily) `services/api-worker/cloudflare.config.ts`.
- Offline packet command (pinned Bun 1.3.5), following `docs/evidence/2026-12-06/mp02-d02-readiness.md` and the prior recapture procedure in `docs/evidence/2026-12-06/d02-election-recapture.md`:
  `bun scripts/prepare-chat-claim-preregistration.ts --candidate 9c19b14fd4068a1378f9949ec234d2769c1a6e2d --revision 855cdfc65207a6906c414e09a77d7f93267c5356 --provider opencode-zen --model deepseek-v4.1-flash --reviewer product-owner`, then `jq '.plan'` to the plan file. The packet contains exactly the eight preregistered cases, and the target fields match the candidate, revision, provider, model, and reviewer `product-owner` shown above. Only the FR election case was attempted from this packet.
- Packet SHA-256 values: preregistration `4c247783ceb1c70fec92d7bcbd92352f4c73e8421c1b6b06929c236fc7dcc766`; plan `b8f2f98e2437ab328efd7c288e5c60ba3c4707eaecee3d83ca6f8612b703bd2d`.
- FR request-hash verification against the new plan (UTF-8 `requestBody`, no trailing newline) passed before the capture call: plan/computed `624698ceed23182f4959542369b78e2f94732d002790d06ae459c2ec291b5ebd`, match `true`. The same verification was repeated inside the capture script immediately before the single fetch, and the script would have aborted without any evidence call on a mismatch.

## Staging deploy of the exact candidate (required before capture)

The exact candidate was deployed to the staging API worker only, following the prior recapture staging procedure:

- Temp config derived from `services/api-worker/cloudflare.config.ts` at the base, uncommitted, then restored after deploy (restored SHA-256 `2eded3577e0685c8bff210913b470247e0a02edd82f247f77ff95b8775b244da`, matching the pre-deploy original; `git status` clean for that path). Worker `civicsignal-v1-stage-api-20261022`; stage D1 `e0fa8e43-82f9-4864-b237-6e82d77a860c` bound as both `CIVIC_DB` and `AUTH_DB`; stage KV `46eabd7a195049d3b66d4d0fd3637f11` as `CIVIC_CACHE`; stage R2 `civicsignal-v1-stage-corpus-20261022` as `CORPORA`; stage Vectorize `civicsignal-v1-stage-statutes-20261022` as `VECTORIZE`; `ApiKeyUsageDO` durable-object binding/export; `AI` binding; `CORPUS_TEXT_MODE=r2`; `HYBRID_SEARCH=on`; no `ENCODER_SERVICE` binding (Workers AI fallback active). The production worker `civicsignal` was not a deploy target.
- Secrets by name only: `JEV_KEY` and `SEARCH_ZEN_KEY`, both set from the single oc_api token read programmatically only from `~/WebProjects/oc_api` into a 0600 temp secrets file outside the repo, passed with `cf deploy --secrets-file`. The account was named explicitly on every `cf` command. The temp secrets file was deleted after deploy and confirmed absent by name. No secret value appears in this document, any commit, any artifact, any log output retained here, or any board text.
- Deployed version `642a2c30-4694-47b9-95f1-d697bdb7fa3c` (version 15, tag `d02fr2-9c19b14`); deployment `292c05af-1e20-43eb-bd37-802286d48e3e` at 100%, created `2026-12-06T17:45:44.616156Z`, first in the deployment list on readback. The exact candidate is the base SHA above.
- Readback after deploy: version bindings show `HYBRID_SEARCH=on`, `AI` present, no `ENCODER_SERVICE`; `CIVIC_DB` and `AUTH_DB` both the stage D1; `CIVIC_CACHE`, `CORPORA`, and `VECTORIZE` the stage resources above; `CORPUS_TEXT_MODE=r2`. Secrets list names `JEV_KEY`, `SEARCH_ZEN_KEY`, and the pre-existing `ENCODER_TOKEN`.
- Corpus readback on the stage D1 before capture matched the locked corpus: revision `855cdfc65207a6906c414e09a77d7f93267c5356`, parser `statutes-v2`, 277,666 rows, as of 2026-11-16, last run `2026-11-23T13:48:58.917Z`. Workspace billing readback confirmed workspace `stage-20261022-main` is enabled on the stage D1. `starts_enabled` in pipeline-control D1 read `"0"` before capture and again after capture; it was only read, never changed, and no pipeline-control deploy was made. The retrieval record in the 502 envelope likewise matched the locked revision and parser `statutes-v2`.

## Capture method and caps

- Only `chat-evidence-election-appointment-fr` was attempted from the new plan. Its `requests[].requestBody` was sent verbatim (UTF-8) to `POST /api/chat` on the staging origin `https://civicsignal-v1-stage-api-20261022.chester-hill-solutions.workers.dev`, at most one staging attempt and at most one BYOK generation for this case, with no retries, no probes, and no smokes. Authorization was supplied separately: a temporary workspace key (below) as a Bearer credential, plus the `X-CivicSignal-BYOK-Provider: opencode-zen` header and the BYOK key header taken programmatically from the oc_api token; neither value was printed, logged, committed, or board-posted.
- The raw response is retained privately in gitignored `dist/evaluation/d02-fr-recapture2-2026-12-06/` in this worktree: `chat-preregistration.json`, `chat-plan.json`, `chat-capture.json`, `chat-binding-hashes.json`, `attempt-ledger.json`, and `responses/chat-evidence-election-appointment-fr.json`. No private answer payload exists for this case because the worker returned no answer. No answer text is reproduced in this document or in any board text.
- Window: the single evidence call started `2026-12-06T17:47:21.927Z` and ended `2026-12-06T17:47:31.684Z`. The governing expiry is the earlier of first-packet expiry `2026-12-07T17:06:31.339Z` and 24 hours after the first call in this attempt (`2026-12-07T17:47:21.927Z`), i.e. `2026-12-07T17:06:31.339Z`; the call started well before expiry. No provider HTTP 402 occurred, so the 402 stop did not trigger.
- Counting rule applied: every evidence outbound call is recorded with countBefore/countAfter on the cumulative D-02 count starting at 16. A staging attempt counts one. A BYOK generation counts one when the worker response is a generated answer or carries a generation failure record (the prior D-02 inference rule); a generation record was present in the 502 envelope here, so one BYOK generation is counted inside the staging attempt window. No second attempt was made under any outcome.

### Ledger — every evidence call in this attempt (before/after)

| # | Case | Call type | countBefore | countAfter | UTC window | HTTP | Upstream | validationCode |
|---|---|---|---|---|---|---|---|---|
| 1 | chat-evidence-election-appointment-fr | staging-attempt | 16 | 17 | 2026-12-06T17:47:21.927Z to 17:47:31.684Z | 502 | 200 | `no-links` |
| 2 | chat-evidence-election-appointment-fr | byok-generation-inferred | 17 | 18 | inside entry 1 window | 200 | 200 | `no-links` |

Totals: this attempt evidence calls **2 / 2**; cumulative D-02 evidence calls **18 / 32** (16 prior + 2 in this attempt). Neither cap was exceeded, and no call was started at or after expiry. The full machine-readable table with timestamps, hashes, phases, and destination fields is `attempt-ledger.json` (SHA-256 below).

### Per-case status and dispatch success definition (no claim verdict)

| Case | Staging HTTP | BYOK generations | Upstream | validationCode (502 only) | Captured | Cited / retrieved if captured | Destination count | Exact-match |
|---|---|---|---|---|---|---|---|---|
| chat-evidence-election-appointment-fr | 502 | 1 | 200 | `no-links` | no — incomplete | 0 / 0 | 0 | false |

Success by the dispatch definition requires all of staging HTTP 200, a captured answer present, exactly one validator-counted citation destination in the answer, and that destination exactly matching a retrieved cited URL. This attempt is **success false**: the staging HTTP status was 502, no answer was captured, the destination count is 0 on the worker validation branch that reported `no-links` (there is no returned answer text to count offline), and the exact-match boolean is `false`. Only the count and the boolean are reported here. The 502 envelope was recorded with its `generation.validationCode` `no-links`, reported exactly and not softened or reclassified; that closed-enum code is the diagnostic classification only and is not a claim verdict. This worker asserts no supported, unsupported, or refusal outcome for the FR case.

## cf control-plane inventory (separate from evidence calls)

15 `cf` network/control-plane invocations in total, including 1 `--dry-run` with no upload or execution (14 others). Local `cf --help`/`cf cli search`/`cf schema` discovery and the local `cf build` made no D1 or worker execution and are not in this count, following the prior recapture convention. By type: deployment list pre-read 1; version get pre-read 1; D1 list (stage D1 name) 1; corpus_state read 1; workspace billing read 1; starts_enabled pre-read 1; deploy dry-run 1; staging deploy 1; deployment list post-read 1; version get post-read 1; secrets list 1; key mint insert 1; key revoke update 1; key status read 1; starts_enabled post-read 1. Total 15.

## Checker and bindings (mechanical only)

- Command: `bun scripts/check-chat-claim-evidence.ts --plan dist/evaluation/d02-fr-recapture2-2026-12-06/chat-plan.json --capture dist/evaluation/d02-fr-recapture2-2026-12-06/chat-capture.json` (no `--review` supplied, pinned Bun 1.3.5) printed `Supply readable JSON evidence with --plan, --capture, and --review.` and exited 1. That is the expected pre-review state, not a capture failure: the checker requires the product-owner review file, and this worker must not fabricate one. No review file exists for this attempt packet, and none was created.
- Mechanical binding hashes: `chat-binding-hashes.json` was produced with an empty case list because no case was captured in this attempt, so the FR case has no binding hash. Its content is the same empty-case JSON object shape as `chat-capture.json`, which is why the two files share the same SHA-256 in the list below.

## Artifact SHA-256 values

All under `dist/evaluation/d02-fr-recapture2-2026-12-06/` in this worktree (gitignored, uncommitted; this summary is the only committable file):

- `chat-preregistration.json`: `4c247783ceb1c70fec92d7bcbd92352f4c73e8421c1b6b06929c236fc7dcc766`
- `chat-plan.json`: `b8f2f98e2437ab328efd7c288e5c60ba3c4707eaecee3d83ca6f8612b703bd2d`
- `chat-capture.json`: `46a6de81693039338d4b9e567a601e451046904a0ad44af74956faa545c6ccb6`
- `chat-binding-hashes.json`: `46a6de81693039338d4b9e567a601e451046904a0ad44af74956faa545c6ccb6`
- `attempt-ledger.json`: `093263a211a32733d146a74003b1518ede982bcf1c89448c0fbf2d57285984ba`
- `responses/chat-evidence-election-appointment-fr.json`: `29c01184214c044ce0009ed32087e76bdeb74643bb97b0aea53c83365be18ac2`

## Secret hygiene (counts and names only)

- BYOK and deploy secrets: the oc_api token was read programmatically only, by the deploy-secrets preparation and by the capture script. Names/status only are recorded here (`JEV_KEY`, `SEARCH_ZEN_KEY` on the staging worker).
- Workspace key: a temporary key (two-hour expiry, capability `civicsignal.retrieve`, name `d02-fr-recapture2-2026-12-06`) was prepared with the candidate `prepareWorkspaceKey`, inserted into the stage AUTH D1 via a `cf d1 query --batch` temp file, and used from a 0600 temp env file outside the repo. After the attempt it was revoked with the candidate `prepareKeyRevocation`; a D1 status read verified status `revoked`. Only that revoked status is recorded here. No key value, key id, display prefix, or key hash is recorded in this document, any commit, any retained artifact, or any board text.
- Post-capture audit over the retained artifacts (counts only): 6 files scanned, temporary/eval-key prefix occurrences 0, live-key prefix occurrences 0, private-key header occurrences 0, authorization assignment occurrences 0, secret-name assignment occurrences 0, and oc_api token occurrences 0.
- Temp deletions confirmed absent by name: deploy secrets file, workspace key env file, workspace key id file, workspace key expiry file, mint preparation script, mint SQL file, mint batch file, revoke preparation script, revoke batch file, status batch file, capture script, post-capture script, and the temp secrets directory. Secret material existed only in those 0600 temp files outside the repo.

## Failures split

Product failures (candidate behaviour, diagnostic classification only, no claim verdict):

1. `chat-evidence-election-appointment-fr`: HTTP 502 with generation phase `response-validation`, upstream status 200, and `validationCode` `no-links`. The provider responded, and the worker rejected the generated answer at that validation branch before returning it, so no answer or retrieved entries were captured for this case and it remains incomplete for this attempt. No retry was made. Under the dispatch definition this closes the FR case as a product failure for this single attempt, with success false: destination count 0 and exact-match false. The `no-links` result classifies which validation family rejected the FR generation; it says nothing in this record about what the rejected answer claimed.

Environmental / operator:

1. The `services/api-worker` per-service install/build for the staging deploy used `~/.bun/bin/bun` (1.4.4) rather than the pinned 1.3.5, because that service's lockfileVersion-2 lockfile cannot be parsed by the pin, as already verified in `docs/deploy-entrypoint.md`. The root packet generation, binding-file preparation, and checker in this run used pinned Bun 1.3.5 (`~/opencode/bun135/bin/bun`).

No other failures: no HTTP 402, no auth failures, no transport errors, no target-version or corpus mismatch, no packet-candidate mismatch, no FR request-hash mismatch, no missing secret name, and no `starts_enabled` change.

## Handoff statement

The exact candidate `9c19b14fd4068a1378f9949ec234d2769c1a6e2d` was deployed to staging only (version `642a2c30-4694-47b9-95f1-d697bdb7fa3c`, deployment `292c05af-1e20-43eb-bd37-802286d48e3e`); the single FR attempt returned 502 `response-validation` with `validationCode` `no-links`, upstream 200, captured false, destination count 0, exact-match false, and success false under the dispatch definition. This attempt spent 2 evidence calls and cumulative D-02 evidence calls total 18/32. Product-owner review for any recaptured election case returns to CoS through EM; this worker asserts no claim verdicts. No merge is requested or authorized by this evidence.
