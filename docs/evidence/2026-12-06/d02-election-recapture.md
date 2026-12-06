# D-02 election recapture — worker evidence, 2026-12-06

Worker: D-02 election recapture worker for EM ses_db3ebae52ffe1BGetDDM0QdnxA (CoS ses_db776b647ffe7ihICKIEFtaLRo). Recapture of the two election cases only, on the new diagnostic-codes candidate. This worker made **no claim verdicts** for either election case: no supported/unsupported/refusal verdict was recorded, and no review file was created. Product-owner review for any recaptured election case returns to CoS through EM. No product-code changes, no committed config changes, and no production deploy were made. All timestamps are UTC.

## Base, diagnostic ancestor, and packet

- Fetched `origin/main` at start: `946aee614065f0d96bffd911d682c4b2b7b46f6b` (short `946aee6`), the merge commit of PR #86. `git merge-base --is-ancestor 8adc9f2d0023d94f72641c82245aa7f9c1fd6458 HEAD` succeeded, so the exact candidate for the packet and the deploy is that fetched base SHA and it contains diagnostic commit `8adc9f2` ("Add closed diagnostic codes for chat validation rejections").
- Recapture-only worktree: `/Users/ladmin/WebProjects/civicsignal-d02recap`, branch `worker/d02-election-recapture`, based exactly on that SHA. The D-01, D-02, MP-02, diagnostic, preview, and shared-main checkouts were not edited. Board claims were held before editing this summary file and (temporarily) `services/api-worker/cloudflare.config.ts`.
- Offline packet command (pinned Bun 1.3.5), following `docs/evidence/2026-12-06/mp02-d02-readiness.md` and the D-02 section of `docs/V1-EVALUATION.md` at the base:
  `bun scripts/prepare-chat-claim-preregistration.ts --candidate 946aee614065f0d96bffd911d682c4b2b7b46f6b --revision 855cdfc65207a6906c414e09a77d7f93267c5356 --provider opencode-zen --model deepseek-v4.1-flash --reviewer product-owner`, then `jq '.plan'` to the plan file. The packet contains exactly the eight preregistered cases, and the target fields match the candidate, revision, provider, model, and reviewer `product-owner` shown above.
- Packet SHA-256 values: preregistration `5d68ea62a3ff44d2654e92e50f2ed38ab065c8d76444bc1c7cf56d817869381f`; plan `29ab090f36581dc029c7cd1b18a9d96885260a81c3ec4ad0ca7749b21c34e4c9`.
- Election request-hash verification against the new plan (UTF-8 `requestBody`, no trailing newline) passed before any capture call for both cases: EN plan/computed `695ea9fb21a57b6c0d2921d4216f8c25e4e106722d0cc5def8333163074b2728`; FR plan/computed `624698ceed23182f4959542369b78e2f94732d002790d06ae459c2ec291b5ebd`. Both `match` values are recorded in the attempt ledger.

## Staging deploy of the exact candidate (required before capture)

The diagnostic code was not on the previously deployed staging version, so the exact candidate was deployed to the staging API worker only, following the D-01 staging recipe (commit `f0f54a054eb3d64ce679bd5ef6f3a08f11e4aa20`, that worktree not edited):

- Temp config derived from `services/api-worker/cloudflare.config.ts` at the base, uncommitted, then restored after deploy (restored SHA-256 `2eded3577e0685c8bff210913b470247e0a02edd82f247f77ff95b8775b244da`, matching the pre-deploy original; `git status` clean for that path). Worker `civicsignal-v1-stage-api-20261022`; stage D1 `e0fa8e43-82f9-4864-b237-6e82d77a860c` bound as both `CIVIC_DB` and `AUTH_DB`; stage KV `46eabd7a195049d3b66d4d0fd3637f11` as `CIVIC_CACHE`; stage R2 `civicsignal-v1-stage-corpus-20261022` as `CORPORA`; stage Vectorize `civicsignal-v1-stage-statutes-20261022` as `VECTORIZE`; `ApiKeyUsageDO` durable-object binding/export; `AI` binding; `CORPUS_TEXT_MODE=r2`; `HYBRID_SEARCH=on`; no `ENCODER_SERVICE` binding (Workers AI fallback active). The production worker `civicsignal` was not a deploy target.
- Secrets by name only: `JEV_KEY` and `SEARCH_ZEN_KEY`, both set from the single oc_api token read programmatically only from `~/WebProjects/oc_api` into a 0600 temp secrets file outside the repo, passed with `cf deploy --secrets-file`. The account was named explicitly on every `cf` command. The temp secrets file was deleted after deploy and confirmed absent by name. No secret value appears in this document, any commit, any artifact, any log output retained here, or any board text.
- Deployed version `8cf170d2-f7e0-494b-b385-af2448ed01b3` (version 14, tag `d02recap-946aee6`); deployment `49fd505a-3d38-426b-8ad6-d05c78db3caf` at 100%, created `2026-12-06T17:32:48.036654Z`, first in the deployment list on readback. The exact candidate is the base SHA above.
- Readback after deploy: version bindings show `HYBRID_SEARCH=on`, `AI` present, no `ENCODER_SERVICE`; `CIVIC_DB` and `AUTH_DB` both the stage D1; `CIVIC_CACHE`, `CORPORA`, and `VECTORIZE` the stage resources above; `CORPUS_TEXT_MODE=r2`. Secrets list names `JEV_KEY`, `SEARCH_ZEN_KEY`, and the pre-existing `ENCODER_TOKEN`.
- Corpus readback on the stage D1 before capture matched the locked corpus: revision `855cdfc65207a6906c414e09a77d7f93267c5356`, parser `statutes-v2`, 277,666 rows, as of 2026-11-16, last run `2026-11-23T13:48:58.917Z`. Workspace billing readback confirmed workspace `stage-20261022-main` is enabled on the stage D1. `starts_enabled` in pipeline-control D1 read `"0"` before capture and again after capture; it was only read, never changed, and no pipeline-control deploy was made.

## Capture method and caps

- Only `chat-evidence-election-appointment-en` and `chat-evidence-election-appointment-fr` were captured from the new plan. Each `requests[].requestBody` was sent verbatim (UTF-8) to `POST /api/chat` on the staging origin `https://civicsignal-v1-stage-api-20261022.chester-hill-solutions.workers.dev`, at most one staging attempt and at most one BYOK generation per case, with no retries and no probes. Authorization was supplied separately: a temporary workspace key (below) as a Bearer credential, plus per-case `X-CivicSignal-BYOK-Provider: opencode-zen` and the BYOK key header taken programmatically from the oc_api token; neither value was printed, logged, committed, or board-posted.
- Responses are retained privately in gitignored `dist/evaluation/d02-recapture-2026-12-06/` in this worktree: `chat-preregistration.json`, `chat-plan.json`, `chat-capture.json`, `chat-binding-hashes.json`, `attempt-ledger.json`, and one raw response file per election case under `responses/`. Captured retrieved entries map the response `cited[].citationUrl/text` to capture `sourceUrl/text`. Private answer payloads are not reproduced in this document or in any board text.
- Window: first recapture evidence call `2026-12-06T17:34:17.682Z`; last case ended `2026-12-06T17:34:32.298Z`. The governing expiry is the earlier of first-packet expiry `2026-12-07T17:06:31.339Z` and 24 hours after the first recapture call (`2026-12-07T17:34:17.682Z`), i.e. `2026-12-07T17:06:31.339Z`. No provider HTTP 402 occurred, so the 402 stop did not trigger.
- Counting rule applied: every evidence outbound call is recorded with countBefore/countAfter. A staging attempt counts one. A BYOK generation counts one when the worker response is a generated answer or carries a generation failure record (the prior D-02 inference rule); a generation skipped for no retrieved material would count zero. The BYOK generation for a case occurs inside that case's staging attempt window, so its entry carries the staging attempt's start/end bounds.

### Ledger — every recapture evidence call (before/after)

| # | Case | Call type | countBefore | countAfter | UTC window | HTTP | Upstream | validationCode |
|---|---|---|---|---|---|---|---|---|
| 1 | chat-evidence-election-appointment-en | staging-attempt | 0 | 1 | 2026-12-06T17:34:17.682Z to 17:34:26.262Z | 200 | null | null |
| 2 | chat-evidence-election-appointment-en | byok-generation-inferred | 1 | 2 | inside entry 1 window | 200 | 200 | null |
| 3 | chat-evidence-election-appointment-fr | staging-attempt | 2 | 3 | 2026-12-06T17:34:26.264Z to 17:34:32.298Z | 502 | 200 | `no-links` |
| 4 | chat-evidence-election-appointment-fr | byok-generation-inferred | 3 | 4 | inside entry 3 window | 200 | 200 | `no-links` |

Totals: recapture evidence calls **4 / 20**; cumulative D-02 evidence calls **16 / 32** (12 prior + 4 recapture). Neither cap was approached. The full machine-readable table with timestamps, phases, and hashes is `attempt-ledger.json` (SHA-256 below).

### Per-case status (no claim verdicts)

| Case | Staging HTTP | BYOK generations | Upstream | validationCode (502 only) | Captured | Cited / retrieved if captured |
|---|---|---|---|---|---|---|
| chat-evidence-election-appointment-en | 200 | 1 | 200 (inferred from generated answer) | null | yes | 1 / 1 |
| chat-evidence-election-appointment-fr | 502 | 1 | 200 | `no-links` | no — incomplete | 0 / 0 |

For the captured EN case, response provider, model, and retrieval revision matched the plan target. The FR 502 envelope was recorded with its `generation.validationCode`; that closed-enum code is the diagnostic classification only and is not a claim verdict. This worker asserts no supported/unsupported/refusal outcome for either case. Product-owner review for any recaptured election case returns to CoS through EM.

## cf control-plane inventory (separate from evidence calls)

16 `cf` network/control-plane invocations in total, including 1 `--dry-run` with no upload or execution (15 with network read/write effect). Local `cf --help`/`cf cli search` discovery made no D1 or worker execution and is not in this count, following the prior D-02 convention. By type: deployment list pre-read 1; version get pre-read 1; D1 list (stage D1 name) 1; deploy dry-run 1; staging deploy 1; deployment list post-read 1; version get post-read 1; secrets list 1; corpus_state read 1; starts_enabled pre-read 1; workspace probe (error, see split below) 1; workspace billing read 1; key mint insert 1; key revoke update 1; key status read 1; starts_enabled post-read 1. Total 16.

## Checker and bindings (mechanical only)

- Command: `bun scripts/check-chat-claim-evidence.ts --plan dist/evaluation/d02-recapture-2026-12-06/chat-plan.json --capture dist/evaluation/d02-recapture-2026-12-06/chat-capture.json` (no `--review` supplied) printed `Supply readable JSON evidence with --plan, --capture, and --review.` and exited 1. That is the expected pre-review state, not a capture failure: the checker requires the product-owner review file, and this worker must not fabricate one. No review file exists for this recapture packet.
- Mechanical binding hashes for the one captured case were computed with the candidate `hashChatClaimCapture` procedure and stored in `chat-binding-hashes.json`: EN requestSha256 matches the plan (`695ea9fb…2728`, full value in the file), answerSha256 and captureSha256 are recorded there for the product-owner review step. The FR case has no capture entry and no binding hash because it was not captured.

## Artifact SHA-256 values

All under `dist/evaluation/d02-recapture-2026-12-06/` in this worktree (gitignored, uncommitted; this summary is the only committable file):

- `chat-preregistration.json`: `5d68ea62a3ff44d2654e92e50f2ed38ab065c8d76444bc1c7cf56d817869381f`
- `chat-plan.json`: `29ab090f36581dc029c7cd1b18a9d96885260a81c3ec4ad0ca7749b21c34e4c9`
- `chat-capture.json`: `db0158e1c78ebeab4b9eda6a1ad0a61758268390205bdc113f3e2161889f6935`
- `attempt-ledger.json`: `9c4a778691c82d8395976d8bd454e5c58f7e972fc1732d65acddde484e17058b`
- `chat-binding-hashes.json`: `57c5a09cd29d6824070e5bbe9a8ffb9a3e14d96b14f56765dc3e79e76163538b`
- `responses/chat-evidence-election-appointment-en.json`: `cc8bccd64527c19e9cdb0f630ee84524cb594a9204709a127858ce5fe21230b3`
- `responses/chat-evidence-election-appointment-fr.json`: `439d2953b46e6d1d6e3bf827bef38efa2c776d26b992b73c140dc547b50d1990`

## Secret hygiene (counts and names only)

- BYOK and deploy secrets: the oc_api token was read programmatically only, by the deploy-secrets preparation and by the capture script. Names/status only are recorded here (`JEV_KEY`, `SEARCH_ZEN_KEY` on the staging worker).
- Workspace key: a temporary key (two-hour expiry, capability `civicsignal.retrieve`, name `d02-election-recapture-2026-12-06`) was prepared with the candidate `prepareWorkspaceKey`, inserted into the stage AUTH D1 via a `cf d1 query --batch` temp file, and used from a 0600 temp env file outside the repo. After capture it was revoked with the candidate `prepareKeyRevocation`; a D1 status read verified status `revoked`. Only that revoked status is recorded here. No key value, key id, display prefix, or key hash is recorded in this document, any commit, any retained artifact, or any board text.
- Post-capture audit script (since deleted) scanned the packet artifacts and the capture script by name: 8 files scanned, token-value files 0, token occurrences 0, workspace-key files 0, workspace-key occurrences 0, and answer-payload secret hits 0.
- Temp deletions confirmed absent by name: deploy secrets file, workspace key env file, workspace key id file, expiry file, mint SQL/batch temp files, revoke/status batch temp files, capture script, binding script, audit script, revoke script, and the temp secrets directory. Secret material existed only in those 0600 temp files outside the repo.

## Failures split

Product failures (candidate behaviour, diagnostic classification only, no claim verdict):

1. `chat-evidence-election-appointment-fr`: HTTP 502 with generation phase `response-validation`, upstream status 200, and `validationCode` `no-links`. The provider responded, and the worker rejected the generated answer at that validation branch before returning it, so no answer or retrieved entries were captured for this case and it remains incomplete. No retry was made. This `no-links` result classifies which validation family rejected the FR generation; it says nothing in this record about what the rejected answer claimed.

Environmental / operator:

1. One pre-capture workspace probe query referenced a non-existent `status` column on the `workspace` table and returned a D1 400 error. It spent no evidence call and had no effect; the separate workspace billing read confirmed `stage-20261022-main` enabled, which is the read the candidate auth path uses.
2. The `services/api-worker` per-service install/build for the staging deploy used `~/.bun/bin/bun` (1.4.4) rather than the pinned 1.3.5, because that service's lockfileVersion-2 lockfile cannot be parsed by the pin, as already verified in `docs/deploy-entrypoint.md`. The root packet generation, binding computation, and checker in this run used pinned Bun 1.3.5 (`~/opencode/bun135/bin/bun`).
3. The successful EN response body carries no correlationId field, so the EN raw response and ledger record `correlationId` as null; the response body, timestamps, and provider/model/revision fields were retained. No evidence call was spent on this.

No other failures: no HTTP 402, no auth failures, no transport errors, no target-version or corpus mismatch, no packet-candidate mismatch, no missing secret name, and no `starts_enabled` change.

## Handoff statement

The exact candidate `946aee614065f0d96bffd911d682c4b2b7b46f6b` was deployed to staging only (version `8cf170d2-f7e0-494b-b385-af2448ed01b3`, deployment `49fd505a-3d38-426b-8ad6-d05c78db3caf`); the EN election case was captured and the FR election case returned 502 `response-validation` with `validationCode` `no-links`, upstream 200. Recapture evidence calls total 4/20 and cumulative D-02 evidence calls total 16/32. Product-owner review for any recaptured election case returns to CoS through EM; this worker asserts no claim verdicts. No merge is requested or authorized by this evidence.
