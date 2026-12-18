# CivicSignal operations

CivicSignal is in pre-alpha. API and MCP contracts can change between deployments. The master plan tracks pipeline work and v1 milestones. The release evidence ledger records completed checks and dated outcomes. [Master plan](PLAN.md) · [Release evidence ledger](V1-RELEASE.md)

## Platform and identity

Use Cloudflare for the API, corpus pipeline, storage, vector search, and encoder.
Keep the current Vectorize index, encoder artifact, usage namespace, and account identity.
The Worker uses CHS `auth-d1` for workspace-key verification and `api-billing/durable-object` for the usage ledger.
CHS `auth` supplies the capability check. CHS `corpus` supplies citation parsing and result emission.
The Bun/Postgres API plane was retired on 2026-12-08; the Cloudflare Worker (`src/index.ts`) is canonical.

| Resource | Identity |
| --- | --- |
| Account | `ad5ec479b9a421faa2ed06c3d1c2b23a` |
| D1 store | `civicsignal`, `8056b1a0-f858-4f89-a332-91f7f350eb7b` |
| Vectorize | `civicsignal-statutes-gemma`, 768 dimensions |
| Corpus R2 bucket | `civicsignal-corpus` |
| API Worker | `civicsignal` |
| Pipeline Worker | `civicsignal-pipeline` |
| Workspace usage | Existing `API_KEY_USAGE`; object name `customer:<workspace id>` |

The CHS workspace ID equals the former customer ID.
A new key shares the workspace allowance. A key rotation must preserve that workspace.

The hosted API binds `AUTH_DB` to `civicsignal-api-auth` for CHS keys and workspace
billing. Keep that binding and the usage namespace fixed through corpus switches
and rollback. If the auth store is unavailable, retrieval returns HTTP 503. [Corpus rollback procedure](CORPUS-ROLLBACK.md)

## Workspace citation pilot

Hosted workspace retrieval credentials are provisioned through the authenticated
M19 admin portal at `/admin/settings` (Workspace retrieval credentials). The
portal lists each workspace's credential status, metadata and audit history,
and lets authorized staff issue, replace or revoke the server-side key. Keys are
generated server-side, stored encrypted in CHS Vault (`vault_secret` in
`civicsignal-app-auth` via migration `0027`), and never returned to the
browser or written to logs. The Home Worker requires the write-only
`VAULT_MASTER_KEY` secret and the `API_AUTH_DB` binding to
`civicsignal-api-auth`. A replacement keeps the previous active key working
until the new key is stored and cut over; failure compensation preserves the
working credential. Revocation deletes the encrypted secret and revokes the
API key. Issuing a credential also ensures the API auth workspace/billing row
exists without overwriting existing billing settings.

The exact policy-file lookup API checks the key's issuing workspace before
admitting retrieval and includes the intended workspace ID in the request.
Local tests and preview builds may still use the legacy
`WORKSPACE_STATUTE_LOOKUP_ID`/`WORKSPACE_STATUTE_LOOKUP_KEY` and
`WORKSPACE_API_CREDENTIALS` seams; they are not hosted provisioning or
rotation controls. The legacy map is keyed by exact workspace ID, each entry
must contain the same `id` and a distinct key with only
`civicsignal.retrieve`, and malformed maps fail closed. Runtime resolution
uses Vault first and falls back to the legacy map only when no Vault secret is
configured. Do not reuse keys across workspaces or put prompts, credentials or
raw keys in logs, tickets, or operator output. With no credential configured,
the policy file still supports shared notes and manually linked citations.

The lookup uses the workspace's existing allowance. A successful exact lookup
uses one unit even when it returns no matches. If usage is uncertain, keep the
operation ID and usage month for reconciliation before choosing to submit again.

Source records in the workspace rail uses this same lookup configuration and
writer permission. Verify that loading the page, changing the interface
language, copying a citation and saving a result make no retrieval calls.
Select a policy file before submitting a lookup to receive a proof scoped to
that file and the signed-in writer. The API checks the workspace before
metering. In a workspace with lookup disabled, readers and writers can still
open Saved sources from the page.

Apply the Home D1 migrations through `0004_policy_file_evidence.sql` before
deploying a Home build with Saved evidence. It reuses the Home auth secret to
derive a distinct signing key for lookup receipts. A receipt is valid for 30
minutes and can save only one source edition to the policy file where the same
writer looked it up. Saving evidence and citing it from a note use no retrieval
units. Rotating the Home auth secret invalidates outstanding receipts. Stored
evidence remains available to members with access to the file.

The Followed provisions page requires Home migration `0005_policy_file_watch.sql`.
The Vault-backed workspace credential and runtime feature gates govern hosted
access; local/preview bootstrap environment settings remain test seams only.
Check workspace-scoped `/api/changes` in local/preview tests. Each explicit
check reads one provision and up to 20
recorded events under the existing allowance. Share the last completed check
with policy file readers. Partial responses, transport errors and uncertain
settlements leave the most recent complete check available for comparison.

Apply Home migration `0006_policy_file_gazette.sql` before deploying a Home
build with Gazette watch terms. Manual Gazette checks are opt-in through the
M19 authenticated admin portal runtime feature gate
`workspace.gazette_watch`; no plan enables the capability by default and the
legacy `WORKSPACE_GAZETTE_WATCH` environment flag is not a runtime switch.
A change takes effect on the next request; the current workspace role,
feature entitlement and Vault-backed workspace retrieval credential are
rechecked before any request. A writer's explicit check reads one language
and one page of at most 20 matches. A successful page uses one unit, including
an empty page. Confirm the next cursor only after the page is stored. A term
change starts a fresh baseline for that language. Saved Gazette references
remain available for the brief.

Apply Home migration `0007_policy_file_saved_briefs.sql` before deploying a
build with Saved briefs. A writer must select at least one saved source. The
server assembles the version from current same-file inputs and retains the exact
copy text, original source links and dates, and authorship. Current file readers
can reopen saved versions. Saving or reopening a version uses zero retrieval
units.

The workspace navigation uses those same Home D1 migrations. Apply migrations
through `0007_policy_file_saved_briefs.sql` before deploying the workspace
Watchlist, Saved sources, and Briefings. These screens read saved workspace
records and remain available with retrieval disabled. Check a Viewer can use all
three screens, a separate workspace sees only its own records, and a Writer
can create a policy file from the files directory.

Overview shows up to three recent saved checks, briefings and policy files.
Recent watch activity uses the latest readable saved result per followed
provision or Gazette term and shows when it was checked. Verify that quiet,
archive baseline and unavailable evidence remain distinct. The full file list
lives at `/workspaces/:workspaceId/files` and posts to the same page. The
existing POST at `/workspaces/:workspaceId` remains available. Overview reads existing records and uses no
retrieval units.

## Guided policy file setup

Apply Home migrations through `0008_policy_file_setup.sql` before deploying a
build with guided setup. From Policy files, a Writer can open, save, and review
their private draft. Review checks up to 24 of the most recently saved workspace
records. The file created on confirmation shares the question and watch settings
with readers. A stale form asks the writer to open the current draft. Repeating
the same confirmation returns the original file.

Verify the flow as a Writer and a Viewer. Check that titles and phrases in
another workspace never appear in review. Preview and confirmation make no
retrieval calls. In a workspace with Gazette checks configured, only a language
with a term and no exclusions initializes a manual Gazette watch. The watch's
first check still needs a separate explicit request and the existing rollout
requirements above.

## Workspace Calendar

The Home Worker bundles a verified House of Commons schedule for 2026 and
2027. It displays the date that the English and French copies were checked.
Weeks use Ottawa civil dates. They describe the House's published schedule,
which can change. The Senate link opens the publisher's calendar.

To update the schedule, save the [official English](https://www.ourcommons.ca/en/sitting-calendar/2026)
and [French](https://www.noscommunes.ca/fr/calendrier-des-seances/2026) editions
for each included year as `en-YYYY.html` and `fr-YYYY.html` in a temporary
directory. Set `calendar_checked_at` to the UTC time of the last successful
fetch and `calendar_source_dir` to the temporary directory. Include the full
set of years you want the application to cover.

```sh
python3 scripts/build-house-sitting-calendar.py "$calendar_source_dir" 2026 2027 \
  --verified-at "$calendar_checked_at" > "$calendar_source_dir/house-sitting-calendar.json"
```

The script compares the publisher's visual grid, accessible list and sitting
count in each language, then compares dates across languages. Review changes
to the dates before replacing `src/web/house-sitting-calendar.json`. A failed
comparison leaves the bundled snapshot available. Verify a week with sittings,
a tabling day and a year boundary before releasing the new Home build.

## Brief authoring

Authored briefs are the writable brief surface on a policy file: a block
document with inline citations, saved as append-only versions under one brief
head. The model, the data contract and the locked decisions are in the
[brief authoring design](design/2026-12-07-brief-authoring-surface.md). This
section covers deployment, rollout, rollback, AI cost, retention and the
invariants that must be kept current.

The Home routes are
`/workspaces/:workspaceId/files/:fileId/brief` (assembly entry, with Start an
authored brief), `.../briefs` (list: authored briefs and saved snapshots),
`.../briefs/:briefId` (saved snapshot reader) and `.../briefs/:briefId/edit`
(the editor). Two Home migrations back them, both in `APP_AUTH_DB`
(`civicsignal-app-auth`, `64bb6d62-550c-476d-a9d8-001ff806b8e0`):

| Migration | Tables |
| --- | --- |
| `0016_policy_file_brief_authoring.sql` | `policy_file_brief` head; append-only `policy_file_brief_version` |
| `0018_policy_file_brief_proposals.sql` | `policy_file_brief_proposal`; `policy_file_brief_proposal_decision` |

Apply both before deploying a Home build that reads them. They are additive
and change no existing table. There is no R2 storage for briefs in v1: the
document is a JSON column bounded at 256 KiB per version, and the existing
assembled snapshots stay in `policy_file_saved_brief` with their own route.

To roll out, use the existing gates in `services/home/app/gates.ts`:
`workspace.brief` guards the brief routes and `workspace.brief_ai` guards
proposal generation and accept/reject. `workspace.brief` is on the free plan;
`workspace.brief_ai` is a paid feature. Enable a workspace with
`WORKSPACE_GATE_ALLOW` (positive allowlist), `WORKSPACE_GATE_OVERRIDES` (one
workspace) or `WORKSPACE_GATE_PLAN` (a plan), and disable with
`WORKSPACE_GATE_KILL=workspace.brief` or `workspace.brief_ai` (or `all`).
This wave makes no production deploy and adds no scheduled trigger: pipeline
starts remain 0.

To roll back, turn the gate off first (`WORKSPACE_GATE_KILL`), then revert the
Home deploy to the previous version. Stored rows are immutable and the
document schema is forward-only: a reader older than the newest stored
`schemaVersion` raises `UnsupportedBriefDocumentVersion` instead of guessing,
so it cannot read briefs written by a newer writer. If a newer version has
already been written, roll forward by restoring the reader release that knows
it (design 8.2 A step 8). Deploy the migration-capable reader one release
before any writer stores a new version. Leave the D1 tables in place during an
incident: they are additive, and finals are kept forever.

AI cost is monitored at the gate. Every AI brief action is a proposal behind
`workspace.brief_ai`, and the per-workspace monthly budget is enforced there:
a spent budget answers `quota_exhausted` (HTTP 429) and the editor shows the
budget copy without blocking writing or saving. The amount is gate
configuration, never a constant in code (D8). Requests replay by operation id:
the repository returns the stored proposal or decision and does not call the
model again, so a retry after a timeout is safe while a new operation id is a
new call. Where to see usage: the workspace's gate configuration (plan,
feature overrides and `quotaExhausted` in `WORKSPACE_GATE_OVERRIDES`), its
billing profile in `API_AUTH_DB` (`civicsignal-api-auth`), and the proposal
record, which stores the prompt version, model and params of every call.
Read-only checks on `APP_AUTH_DB`:

```sh
cf d1 query 64bb6d62-550c-476d-a9d8-001ff806b8e0 \
  --sql "SELECT workspace_id, model_id, generation_mode, count(*) AS proposals
         FROM policy_file_brief_proposal
         GROUP BY workspace_id, model_id, generation_mode ORDER BY proposals DESC"
cf d1 query 64bb6d62-550c-476d-a9d8-001ff806b8e0 \
  --sql "SELECT decision, count(*) AS decisions
         FROM policy_file_brief_proposal_decision GROUP BY decision"
```

Finals are kept forever. Drafts are pruned after 90 days by `pruneDrafts(now)`:
the period is the constant `briefDraftRetentionDays` in
`src/web/policy-briefs.server.ts`, bound as a parameter and never written into
a query. Deleting a draft head cascades to its versions and proposals; a final
head is never pruned. No cron is added in this wave - run it from the operator
or maintenance task that owns workspace data pruning.

Prompt and model identity are versioned. `BRIEF_PROMPT_VERSION` and
`briefModelConfig` (model id, temperature, seed, max tokens and a config
`version`) live in `src/web/brief-prompts.ts`. Every proposal stores both, so
an old proposal is never rewritten or re-run with a newer prompt. To change a
prompt or the model, follow design 8.2 B or C: edit, bump the version, update
the exact-prompt or exact-call test, then ship.

Each invariant has one owner module, and route tests do not re-test it:

| Invariant | Owner | How to update |
| --- | --- | --- |
| Citation keys, numbering, resolution, display | `src/web/brief-citation.ts` | Design 8.2 D; a key-shape change is a document schema change first |
| Document schema and version, migrations, text, fingerprint | `src/web/brief-document.ts` | Design 8.2 A |
| Permissions | `src/web/brief-access.server.ts` | Wraps `workspace.read` and `workspace.policy.write`; no route re-derives a role |
| Proposal validation | `src/web/brief-proposals.ts` | Allowlist parsing, invented-key drop, rewrite preservation, accept-all gate |
| Prompt and model config | `src/web/brief-prompts.ts` | Design 8.2 B and C |

The end-to-end scenario is `test/brief-end-to-end.test.ts`: Workerd D1 with a
stub runner, draft -> AI proposal -> accept -> resolve -> final.

## Local and Cloudflare build checks

Use Bun 1.3.5, Node 24 or later, and a Python version that supports the source operators. Run the same validation command locally or as the build command in Cloudflare Workers Builds.

```sh
bash scripts/validate-workers-build.sh
```

The command runs lint, type checks, Workerd tests, Python operator tests, and Wrangler dry-run builds. Read hosted build logs in Cloudflare. The scheduled publishing and serving checks have their own Workflow receipts. [Cloudflare Workers Builds configuration](https://developers.cloudflare.com/workers/ci-cd/builds/configuration/) · [Private serving checks](REFRESH.md#private-daily-product-checks)

The GitHub Actions Basic CI job checks the locked install, TypeScript, and API discovery and MCP smoke tests with local fixtures on pull requests and pushes to `main`. [Basic CI workflow](../.github/workflows/basic-ci.yml)
The package manifest pins CHS source commit `592aa6cbe4d1f84d6fa57db14e022d1c9681a1f4`.
It includes the API billing 0.1.2 source patch over base commit `853ffc5a606e5526cb64cf453238180223a39d12`.
The manifest also pins the reconstructed Git tree and each built file.
The five built packages use local Bun workspaces.
The runtime package files must pass `bun run check:vendor`.

To refresh the packages, set `CHS_REPO` to a local CHS repository.
The refresh command builds a pinned archive in a temporary directory.
It does not modify the source worktree.

```sh
bun scripts/vendor-corpus.ts
bun install
bun run validate
```

Use `bun scripts/vendor-corpus.ts --verify-source` to check source recovery without a package replacement.
The command can reconstruct the pinned tree from the base commit and checked source patch.
It refuses a different tree or altered patch.

The full local checks include a SQLite Durable Object test in workerd.
It checks concurrent allowance enforcement, persisted usage counters, and accepted and refused receipt replay.
It also checks immutable R2 creation in workerd.

The [protected-state copier](PROTECTED-STATE-COPY.md) prepares and checks local
SQLite copies of auth, billing, publication and completed history. It preserves
explicit IDs and sequence high-water marks. It does not acquire a consistent
production backup, apply to remote D1, or verify the target's text references,
compact markers or text objects. Those remain separate cutover checks.

The separate [D1 binding helper](PROTECTED-D1-BINDING.md) now verifies those
actual metadata/reference/marker inputs and performs a fresh full R2 audit before
copying protected rows. A staging-only HTTP adapter now requires the existing
restore bearer, fixed resource/plan identity, a completed compact session and
server-pinned protected manifest/admission hashes. Its status response omits
private row values and cursor keys. Text steps require the expected session
version before R2 reads and preserve the atomic guard after those reads.
All 119 focused tests pass, including 49 protected-D1 checks. This is local
implementation evidence. The default configuration leaves the routes disabled;
The client is now locally verified with 171 focused checks. It seals inputs
before credentials and journals bounded windows. Default initial mode stops at
`checking-text`; explicit `--full-phases` uses a distinct plan/journal and covers
text, load, verify, final compact scan and finish. Independent review passes
39 added full-flow cases. The single-window process operator is also locally
verified with 21 Python checks and four actual bundled Bun/workerd fixtures.
It seals the runtime, supplies a fixed environment and owns inspection/execution
with bounded logs and cleanup. See its [commands and limits](PROTECTED-D1-BINDING.md#single-window-process-operator).
Consistent production acquisition, hosted application and a separately reviewed
production target remain pending. See the
[transport validation](evidence/2026-10-23/protected-state-http-root-validation.json).

Before a corpus backup, use the deployed coordinator's
[suspend/drain protocol](../services/snapshot/OPERATIONS.md#suspend-the-corpus-writer-before-backup)
and verify the same original namespace and suspension revision afterward.
Removing Cron schedules alone leaves Durable Object recovery alarms active.
Use exact schedules PUT/GET for temporary calendar changes: the locked Wrangler
`triggers deploy` also updates subdomain settings. See the
[CLI inspection](evidence/2026-10-22/wrangler-trigger-mutation-code-review.json).

## Read-only production preflight

Check the selected account before any remote command.
Use the Cloudflare `cf` CLI for remote checks. Keep credentials in the `cf` profile or process environment.

```sh
export CLOUDFLARE_ACCOUNT_ID=ad5ec479b9a421faa2ed06c3d1c2b23a
cf auth whoami | jq '{authenticated, tokenValid}'
cf d1 list
cf d1 query 8056b1a0-f858-4f89-a332-91f7f350eb7b \
  --sql 'SELECT corpus_id,commit_sha,as_of,row_count,last_run_at FROM corpus_state'
```

Check the live capabilities document.
Compare its corpus revision and configured tools with the version being deployed.
A successful `/health` response only shows process health.

On 2026-10-23 UTC, the query returned 277,857 rows at commit `0507465393c224c0491fc8c17c88340217acc656`.
The source date was 2026-10-15. The last cycle timestamp was `2026-10-22T16:37:09.355Z`.
The store size was 1,165,287,424 bytes. These values are a point-in-time observation.
An initial query returned account error 7403. Account discovery and a later query succeeded.
At `2026-10-23T00:52:52.966Z`, the authoritative source head still matched that commit.
The source commit date was `2026-10-15T18:08:27Z`.
The latest observed API version was `4c06fcd8-db2e-47b9-92ad-fc214522e73e`.
Read the deployed versions again before release. Do not assume these values remain current.

## Backups before remote changes

Record the deployed API version and pipeline version.
Record the D1 Time Travel bookmark through Wrangler.
Export D1 to a protected directory outside the repository.
Retain the current snapshot manifests, index fingerprints, and vector manifest.
Check the snapshot's row counts, offsets, fingerprints, and vector index digest.

Back up `AUTH_DB` separately from the corpus store. Store the export in a protected directory with mode 0600 on the file. Preserve the existing usage namespace and its objects.

## Authorization migration

The hosted API uses workspace authorization and billing in `AUTH_DB`. The November 28 cutover receipt records the authorization migration and its live checks. Review corpus migrations against the target schema and apply each required migration explicitly. [Public API cutover receipt](evidence/2026-11-28/public-api-hard-cut.json)

`0004_drop_search_text.sql` failed on the live table because its rewrite exceeded D1 memory.
It remains a historical migration for empty stores. The text migration must supersede its live operation.
Do not retry the standalone column drop.

The corpus publication and recovery paths depend on these migrations.

- `0006_corpus_mutations.sql`: recovery journal.
- `0007_provision_text_refs.sql`: immutable text references.
- `0008_corpus_parser.sql`: parser identity in state and cycle logs.
- `0009_corpus_publication_guard.sql` adds publication progress and generation to each corpus store.

None removes provision text or changes vectors.
Remote application remains a release action after review.

Suspend and drain the old corpus writer before the publication-guard rollout.
Check for a coherent source revision, an empty pending outbox, and matching visible vectors.
For existing serving and rollback stores, inspect `corpus_publication_guard` and the migration history during the approved drain. Apply `0009` if the table is absent. If the table already exists, verify its schema against `0009` before guarded use and reconcile how it was installed before running any migration that would create it again.
Start a fresh staging compact restore with an empty D1 database. The restore initializer creates the guard table with its other support tables. Verify the table before starting protected copy.
For a staging restore initialized by an earlier version, inspect the existing schema under the approved drain and apply `0009` if the guard is absent before starting or resuming protected copy. Repeating restore initialization does not upgrade its support schema.
Switch the guarded reader and writer during the same reviewed maintenance window. Keep `AUTH_DB` and the usage namespace fixed.
Use the pipeline for updates to the guarded corpus and the configured Vectorize index.
The old D1 bootstrap tools refuse writes when this migration exists.
The old index loader refuses the index configured in either Worker.
Repair dry runs use read-only D1 statements, including with `--prune`.
During a publication the reader returns unavailable until the writer observes the matching Vectorize mutation.
Vectorize queues writes asynchronously. The publication guard waits for the exact recorded mutation at the index watermark. [Vectorize write behavior](https://developers.cloudflare.com/vectorize/reference/client-api/) · [Index mutation watermark](https://developers.cloudflare.com/vectorize/get-started/intro/)
If the writer cannot finish, keep the guard and its checkpoint. Resume only the pinned revision through the reviewed recovery path.
Before any rollback, stop writers and check the selected corpus and vector state. An open publication guard is a stop condition.

After migration, check an existing key before the API switch.
Check its workspace ID, capability, plan, and current usage count.
Check a revoked key. It must remain revoked after a repeated migration.
A conflicting key hash must stop the migration. It must not move the key between workspaces.

## Key lifecycle

Issue keys only for an existing workspace with an enabled billing profile.
Prepare a new key with this command:

```sh
bun scripts/mint-key.ts --workspace existing_customer_id --name "Server access" --output /protected/path/new-key.sql
```

The command prints the raw key once. It writes only the hash to the prepared SQL.
The key becomes valid after an operator applies the reviewed SQL.
Check the new key through an authenticated search.

For rotation, issue the replacement in the same workspace.
Check the replacement before you revoke the old key.
Prepare the revocation with this command:

```sh
bun scripts/mint-key.ts --workspace existing_customer_id --revoke wak_existing_id --output /protected/path/revoke-key.sql
```

Apply the reviewed revocation SQL. Check that the old key returns 401.
Check that the replacement still uses the same workspace allowance.

## Self-serve key management

When the deployment sets `WORKSPACE_API_KEYS=on`, a workspace owner or admin manages keys in the app at Workspace → Keys. The flag is off by default, and is not set in `services/home/wrangler.jsonc`. Turning it off makes the page answer 404; existing keys keep working.

- The permission is the same as member management (`manage-members`): owner and admin only. Members and viewers cannot list or change keys.
- Limits: 10 active keys per workspace; 5 mint or rotate attempts per user per hour and 10 per workspace per day; 30 revocations per user per hour.
- Revocation is immediate: the next API request with that key returns 401.
- Rotation creates a replacement with the same name and expires the old key after the chosen overlap (default 24 hours, maximum 72; 0 revokes it at once). The old key keeps working until the overlap ends.
- Temporary keys expire after 1 hour to 30 days and are rejected at their deadline.
- Mint, rotate and revoke are recorded in `workspace_key_audit` in `AUTH_DB` for 180 days, with the actor and source IP. Operator-script actions bypass the app and are not in that audit.
- The operator script above remains supported for provisioning and revocation. It cannot set a rotation overlap.

## Snapshot and pipeline release

The snapshot Workflow pins a source commit and parser version.
It stages the source once, parses bounded groups, sorts index partitions, and publishes the manifest last.
The current namespace is `snapshots/statutes-v2/`. Preserve published snapshot objects.
A parser change must use a new snapshot identity. Never overwrite an immutable snapshot.

The pipeline accepts only one writer through its Durable Object coordinator.
Manual and scheduled requests share that coordinator. A pending checkpoint survives a restart.
The recovery outbox must drain before a new diff starts.
A completed state requires agreement on both source commit and parser version.

Source discovery uses GitHub's commit-list endpoint with
`per_page=1`, rather than downloading changed-file patches. It makes one attempt,
with a 15-second deadline and 1 MiB streamed response bound. Redirects, malformed
revision/date metadata and oversized bodies fail closed. Safe errors retain the
HTTP status, fixed failure code and validated numeric quota fields within the
coordinator's 500-character saved-error limit. They exclude response bodies,
addresses, credentials and underlying transport errors. This local change is not
a claim that an existing hosted Worker uses the new helper.

Treat HTTP 403 alone as a refusal with an unproved cause. A 403/429 with
`remaining:0` identifies an exhausted primary request allowance. Respect any
reported `retryAfterSeconds` and UTC `reset` before an operator continuation.
The helper performs no retry. In bounded staging, review the same source pin,
coordinator revision and remaining cumulative document/call counters before any
explicit resume. Never reset the ledger or substitute a different source to
recover from a refusal. See [GitHub's rate-limit guidance](https://docs.github.com/en/rest/using-the-rest-api/rate-limits-for-the-rest-api).

Check a full non-empty snapshot and restore before the production switch.
Check every index offset and row fingerprint against the pinned source.
Check the largest parser group in the Workers runtime.
A Bun process measurement does not prove the Workers memory limit.
A local dry-run build does not prove Workflow execution.

Deploy the Workflow and coordinator after their local checks pass.
Observe one non-empty revision through source discovery, snapshot publication, and completed ingestion.
Record the source date, discovery time, publication time, and completed cycle time.
Do not describe a metadata timestamp alone as an end-to-end freshness result.

## Text migration and rollback

Keep D1 text during initial R2 preparation and byte-parity checks.
Use immutable content-addressed text objects and fingerprint-bound references.
Check every reference and text object before strict R2 mode.
The serving mode defaults to D1. Rollback can select D1 while its text remains intact.

The preferred physical reduction path creates a fresh store after approval.
It leaves the original store unchanged. It keeps the existing Vectorize index and usage namespace.
Do not run `clear-text.sql` against the original store on this path.
The optional in-place path has separate clear/restore plans. It does not reduce physical D1 storage.

Prepare a checked local snapshot with these commands:

```sh
bun scripts/prepare-text-cutover.ts --snapshot dist/workflow-validation-v2-bounded --output dist/text-cutover --revision 0507465393c224c0491fc8c17c88340217acc656:statutes-v2 --objects pack
bun scripts/prepare-text-cutover.ts --verify dist/text-cutover
bun scripts/verify-text-restore.ts --bundle dist/text-cutover --output dist/text-restore
```

Use a new output path for each preparation or restore check.
The tool checks every text object, row fingerprint, backup, and executable plan.
The fresh schema has no lexical column. Each metadata row keeps a blank required text field.
The checked bound-write pages contain at most 16 rows and 34 statements.
Their journal permits identical retries. It refuses a populated source store or a different snapshot identity.

After approval, upload each content-addressed object with conditional creation.
Check each remote object's bytes and SHA-256.
Apply the fresh schema and checked pages to the new D1 store.
Copy protected workspace/key tables, publication state, run/change history, and completed mutation identities from one consistent backup.
The pending mutation journal must be empty before that backup and binding switch.
Check every copied identity, allowance, revision, row count, and history count.
Check all metadata/text pairs through strict R2 mode on the fresh store.
Set API `CORPUS_TEXT_MODE=r2` and pipeline `CORPUS_RETAIN_D1_TEXT=false` for the fresh binding.
Check exact citations, semantic results, change feed, and HTTP/MCP usage before the switch.
Fresh-store rollback restores only `CIVIC_DB` and its matching text mode after
the original corpus passes the parser/vector compatibility checks. Keep the
authoritative `AUTH_DB` binding and existing usage namespace fixed; switching
authorization back to a stale copy could reactivate revoked keys or allowances.
Never reset usage objects or replace the Vectorize index.

The local full snapshot uses parser `statutes-v2`.
The production store has served the November 16 snapshot `855cdfc6` since the
manual publication on 2026-12-01.
The parser change from the legacy unversioned parser alters 1,112 fingerprints and
preserves every provision ID.
Complete the approved normal reconciliation before a production snapshot copy claims matching parser/vector identity.
A local source snapshot is not a protected backup of production auth or history.
The live upload, complete D1 restore, protected-table copy, and binding switch remain release gates.

## Search quality and release decision

Run the held-out suite and bounded benchmark through the actual serving route.
Use the commands and provenance schema in `V1-EVALUATION.md`.
Keep calibration cases separate from held-out cases.
Use separate Vectorize and Postgres floor evidence.
Record encoder, reranker, fallback, and cache observations with the result.
Do not infer production throughput from test timing.

Run the local release checks before each pre-alpha deployment. Collect the v1 checklist evidence separately.
Retain the previous Worker version, store backup, snapshot, and key backup for rollback.
Verify public discovery from an external network before announcing the release and after changing its public route. An agent starting with the API URL alone must receive HTTP 200 for the landing page, discovery manifest, and agent instructions without credentials, cookies, or an MCP session. Run this against the public hostname:

```sh
base=https://civicsignal.chesterhillsolutions.ca
for path in / /.well-known/civicsignal.json /llms.txt; do
  status=$(curl --disable --silent --show-error --max-time 15 \
    --output /dev/null --write-out '%{http_code}' "$base$path") || exit 1
  printf '%s %s\n' "$status" "$path"
  [ "$status" = 200 ] || exit 1
done
```

Check that the landing page links to both discovery documents, the manifest identifies the public origin and MCP endpoint, and the instructions point back to the manifest. In staging, verify that discovery still returns HTTP 200 and marks an unreadable collection `unavailable`. Retain the public check results and timestamp with the release evidence. [Agent discovery contract](AGENT-DISCOVERY.md)

After deployment, repeat key, quota, citation, search, change-feed, chat, and MCP checks.
If checks fail, use a reviewed rollback build with the same `AUTH_DB` binding, workspace-key authorization, and usage namespace.
Restore corpus data or select the intact previous corpus store through the
reviewed recovery procedure, retaining current authorization and billing in
`AUTH_DB` and the same usage objects.
Never reset usage counters or delete operation receipts as part of rollback.


## Uncertain usage acknowledgements

Validation failures, retrieval failures, exhausted quota decisions, and MCP
protocol bookkeeping do not consume units. A storage acknowledgement failure is
different. If the counter commits but its reply is lost, the bounded retry can
recover the operation receipt and return success with one unit. If connectivity
remains unavailable, the service returns `503/USAGE_UNAVAILABLE`; `uncertain:true`
means the unit may already be committed. Keep the returned `operationId`, `month`,
correlation ID and authenticated workspace identity. This error does not prove
that the counter stayed unchanged.

After connectivity recovers, read the receipt for the same workspace, operation ID, and original UTC month.
For the Durable Object, use an authenticated operator binding and its read-only `GET` receipt protocol.
Supply `X-Usage-Operation` with the original operation ID and `month` with the original UTC month.
An accepted receipt confirms the committed unit. An absent receipt does not authorize another increment.
Do not blindly call `consumeMonthly` to inspect a missing receipt.
Keep the returned correlation ID with the receipt evidence.
V1 exposes no public reconciliation endpoint.

The DO namespace and `month:<YYYY-MM>` keys stay unchanged.
DO operation receipts use `operation:month:<YYYY-MM>:<operationId>`.
Keep receipts during migrations and rollback.
Before a build rollback that removes reservation support, stop new chat admission and let active calls settle.
Wait for the 60-second holds to expire and reconcile ambiguous settlements before admission resumes.
Any later retention policy must preserve the reconciliation window.

Stripe delivery remains best effort. A recovered copy must reuse the operation ID
and month so its event identifier is stable. There is no durable Stripe outbox or
product result journal. A permanent partition cannot make the response and counter
commit atomic, and reconciling usage does not recover a lost product result.
A new HTTP request starts a new operation and can consume another unit; do not
describe an uncertain response as an ordinary unbilled retrieval failure.

## OpenCode Zen BYOK

The new `opencode-zen` provider uses the caller's BYOK key with the fixed
[OpenCode Messages endpoint](https://opencode.ai/v2/docs/console/api/inference).
The initial supported model is `claude-haiku-4-5`, from the current
[paid model table](https://opencode.ai/v2/docs/console/models/). Use the existing
`X-CivicSignal-BYOK-Provider` and `X-CivicSignal-BYOK-Key` headers on `/api/chat`;
CivicSignal workspace authentication remains required. Unsupported Zen models
and mismatched body/header providers fail before retrieval.

Zen reuses Anthropic message serialization and parsing. All four BYOK providers
share a 30-second deadline and a 256 KiB response limit. Redirects, retries, and
fallback are disabled.
The deadline includes serialization, response streaming, JSON/schema validation
and cleanup. Synchronous JavaScript cannot be preempted; elapsed-time checks reject
its result after an overrun. Provider endpoints, authentication, model defaults and
the global 4,096 output-token request limit are unchanged.

Missing, blank, malformed or key-echoing generation answers fail before usage is
consumed. The API retains HTTP 502 and `UPSTREAM_UNAVAILABLE`, with optional safe
metadata such as `generation: { provider: "opencode-zen", phase: "upstream-http",
upstreamStatus: 401 }`. The status is present only after an actual response was
observed. A generation response with invalid JSON or schema can therefore have
upstream status 200. Only typed generation failures get this metadata; a retrieval
failure does not imply that a model was called. Raw provider bodies, causes, keys,
prompts and answers are excluded from failure metadata.

The release ledger records the later staging deployment of these provider repairs.
The two approved hosted checks each supplied `maxTokens:128` and consumed original
staging-relay reservations 153 and 154; both failed acceptance. Later diagnostics
and the cold/warm check advanced the original ledger to **159/160** on October 24.
Another generation request needs separate approval; the remaining slot supplies no authority.
Use the [master plan](PLAN.md#mp-03-close-serving-acceptance) for the current work queue.

The [local validation](evidence/2026-10-23/opencode-zen-root-validation.json)
records the original 88 passing focused tests, two compiler projects, independent
review and the earlier staged bundle. It is historical evidence for that source.
Positive hosted generation remains pending. A direct
provider call cannot replace the authenticated staging `/api/chat` acceptance.
