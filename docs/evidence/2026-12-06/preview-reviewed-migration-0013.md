# Preview Reviewed migration 0013 — evidence (2026-12-06)

Verdict: APPLIED AND VERIFIED. Additive migration 0013 was applied to
the shared civicsignal-app-auth database under explicit user
authorization for this slice, and the Reviewed action now succeeds in
the rendered preview: one click moved the baseline, the week-change
text changed, the change persisted after reload, exactly one
review-state row was written, and the production Home root stayed
HTTP 200 before and after. No other migration was applied, no other
production database change was made, no hand DML was run, no product
code was edited, and nothing was deployed.

## Authorization and boundary

- User authorization for this slice: additive migration 0013 applies
  on shared civicsignal-app-auth (64bb6d62-…). It creates
  policy_file_review_state only. Old production code ignores the new
  table. A separate preview database was NOT authorized and was NOT
  used.
- Base: clean worktree worker/migration-0013 based on fetched
  origin/main 8e5f12cb9c089a693571eb97f8e1a2e4eb8eda99
  (Merge pull request #93 from
  chester-hill-solutions/worker/stale-threshold-unify), recorded
  before applying.
- EM for this slice: ses_db3ebae52ffe1BGetDDM0QdnxA.

## SQL scope confirmation (read locally before applying)

File services/home/auth-migrations/0013_policy_file_review_state.sql
on the base SHA contains exactly one statement:

    CREATE TABLE IF NOT EXISTS policy_file_review_state (
      workspace_id TEXT NOT NULL,
      user_id      TEXT NOT NULL,
      file_id      TEXT NOT NULL,
      reviewed_at  TEXT NOT NULL,
      PRIMARY KEY (workspace_id, user_id, file_id),
      FOREIGN KEY (workspace_id, file_id) REFERENCES policy_file(workspace_id, id) ON DELETE CASCADE
    );

Statement types: one CREATE TABLE (IF NOT EXISTS) on the new table
only. No index statement, no ALTER, no DROP, no INSERT/UPDATE/DELETE,
and no population of any table. The REFERENCES clause is the new
table's own foreign-key definition; it does not alter policy_file.
Scope confirmed creates-the-new-table-only, so applying proceeded.

## Account identification

Every cf command in this slice named the account explicitly by
setting CLOUDFLARE_ACCOUNT_ID from the account id committed in
services/home/cloudflare.config.ts (mirrored in wrangler.jsonc).
Report form only: account named from committed home config. No secret
values were printed. The committed config binds APP_AUTH_DB to
civicsignal-app-auth (64bb6d62-…) with migrations_dir auth-migrations,
and names the production origin
https://civicsignal.chesterhillsolutions.ca (APP_ORIGIN / custom
domain route).

## Pre-state (read-only, names and counts only)

Queries were SELECTs of names only, plus the migrations list. Query
metadata on the read-only SELECTs reported changed_db: false and
rows_written: 0.

- cf d1 migrations list 64bb6d62-… --dir services/home/auth-migrations
  showed exactly one pending file:
  0013_policy_file_review_state.sql.
- SELECT name FROM d1_migrations ORDER BY name: applied names
  0001_browser_auth.sql through 0012_policy_file_share.sql
  (12 names), ending at 0012. No 0013 name present.
- SELECT name, type FROM sqlite_master WHERE
  name = 'policy_file_review_state': no rows — the table was absent,
  so no row count was applicable before applying.
- Production Home baseline: one unauthenticated GET to the production
  home origin root (https://civicsignal.chesterhillsolutions.ca/)
  returned HTTP 200. Status only was recorded.
- All preconditions passed, so the apply step ran.

## Apply outcome

Command form (no secrets; account named as above):

    cf d1 migrations apply 64bb6d62-… --dir services/home/auth-migrations

This was run exactly once. Because 0013 was verified as the sole
pending file, it applied only 0013. Output: "About to apply 1
migration(s)" (non-interactive fallback yes), then the result array
reported name 0013_policy_file_review_state.sql with status ✅.
Exit code 0. No migration error occurred, so no retry was needed and
the stop-on-first-error path was not taken.

## Post-apply state (names, column list, counts only)

Read-only verification immediately after apply, before the rendered
click:

- cf d1 migrations list now shows no pending files ([]).
- sqlite_master shows one table: policy_file_review_state, with the
  CREATE TABLE shown in the SQL scope section above.
- PRAGMA table_info(policy_file_review_state) column list:
  - cid 0 workspace_id TEXT NOT NULL, pk 1
  - cid 1 user_id TEXT NOT NULL, pk 2
  - cid 2 file_id TEXT NOT NULL, pk 3
  - cid 3 reviewed_at TEXT NOT NULL, pk 0
- SELECT COUNT(*) FROM policy_file_review_state: 0 before the
  rendered verification click, as expected.

## Rendered Reviewed verification (preview)

Method: headless Chromium (Playwright) with the prior preview
storage-state seeded session pattern from prior preview evidence
(credentials never printed; storage-state file contents were never
read into this record), viewport 1440x900. Page:
https://preview-home-member-gazette.chester-hill-solutions.workers.dev/workspaces/530792e8-a505-4025-a9bb-3ef740cab838/files/cab03f01-02f6-4245-9fba-59c75174f9ec
(HTTP 200, title "Policy file · CivicSignal"). Exactly one click was
made, on the deterministic first (and only) Reviewed submit button in
the week-change strip (.feed-week-change button[type="submit"]):
button count 1, and the page contained exactly one button whose text
is "Reviewed", inside the week-change strip, enabled.

| Stage | Observed |
|---|---|
| Before click | Summary: "1 likely, 19 passing, 0 dismissed". "Mentioned in passing · 19". Week-change text: "No new records in the last 7 days (Nov 30, 2026–Dec 6, 2026)." Strip also carried "Reviewed moves the baseline to now. It does not delete this week." Alerts: none. One enabled Reviewed button. |
| After one Reviewed click | No alert (alerts empty; the prior failure alert "Couldn't move the baseline. Try again." did not appear). Week-change text changed to "No new records since Dec 6, 2026." Summary unchanged ("1 likely, 19 passing, 0 dismissed"); passing marker unchanged. |
| After reload | Week-change text still "No new records since Dec 6, 2026." — the moved baseline persisted across reload. Summary and passing marker unchanged; alerts none. |

Result: PASS. The baseline moved to Dec 6, 2026 on the single click
and persisted after reload.

Post-click database readback (count only):

- SELECT COUNT(*) FROM policy_file_review_state: 1 after the click.
  This is the one review-state row the single successful click was
  authorized to write for the seeded preview user/file in the new
  table (no concurrent writers observed; count matches expectation).

Production degradation check after the click:

- One unauthenticated GET to the production home root
  (https://civicsignal.chesterhillsolutions.ca/) returned HTTP 200,
  identical to the pre-apply baseline. No degradation observed; no
  rollback was attempted (none was authorized in this slice).

Screenshots (this worktree, gitignored tmp/reviewed-migration-fix/,
sha256 verified on disk):

- tmp/reviewed-migration-fix/01-before.png e2a53243797c59c6f29b814a1aaa478c5b7847b94d0d6964aaf10a619ec07198
- tmp/reviewed-migration-fix/01b-before-reviewed.png f4957d52685feda92fdef6aa58748a8d514ef57bc05c4f21e9585898dc771e2d
- tmp/reviewed-migration-fix/02-after-click.png 368b55ace0888aa318c585820d96c546abb7f9ad08af6da4f2e7f476a83a18f7
- tmp/reviewed-migration-fix/03-after-reload.png 368b55ace0888aa318c585820d96c546abb7f9ad08af6da4f2e7f476a83a18f7

The after-click and after-reload screenshots are byte-identical,
which is consistent with the reloaded page rendering the same moved
baseline in the same framing. Screenshot reporting here is counts
and UI markers only; no secret values appear.

## UI flag (sent after rendered PASS)

After the rendered verification passed, the UI session
ses_db6c681dcffebEEw4ACSqoi5xJ was board-flagged on the MAIN board
root explicitly:

    board --root /Users/ladmin/WebProjects/civicsignal/.board flag --to ses_db6c681dcffebEEw4ACSqoi5xJ --about docs/evidence/2026-12-06/preview-reviewed-migration-0013.md "…"

Flag content stated: migration 0013 applied, preview version
e5bde084-ebda-40de-9e4a-fca7d59d0498, the preview file URL, and the
before/after verification counts (summary unchanged at
"1 likely, 19 passing, 0 dismissed"; week-change from
"No new records in the last 7 days (Nov 30, 2026–Dec 6, 2026)." to
"No new records since Dec 6, 2026." persisted after reload; table
rows 0 to 1; production root 200 before and after). It asked UI to
re-shoot the Reviewed frame set only and stated that admin frames
stay deferred and must not be attempted. Command output confirmed:
flagged, unread 1 on the receiving session. UI flag sent: yes.

## Failures split

- Explained by migration state: the pre-existing Reviewed failure
  diagnosed in the prior slice (missing policy_file_review_state
  table on the shared database) is resolved by this apply. In this
  slice the single rendered click succeeded with no alert, moved the
  baseline to Dec 6, 2026, persisted after reload, and wrote exactly
  one row (count 0 before, 1 after).
- Migration errors: none. The single apply returned exit 0 with
  0013_policy_file_review_state.sql reported ✅.
- Not explained by migration state / unrelated failures: none
  encountered. Production root was HTTP 200 before applying and
  HTTP 200 after the click.
- Verification outcome: PASS on apply, PASS on rendered Reviewed,
  PASS on reload persistence, PASS on production non-degradation.

## Confirmations

- Only 0013 applied: the pre-apply migrations list showed 0013 as the
  sole pending file, the single apply reported 1 migration applied,
  and the post-apply list shows no pending files. No other migration
  was applied.
- No production database change beyond 0013: database access in this
  slice was the one authorized migrations apply, read-only
  name/column/count SELECTs and PRAGMA, and the single rendered
  Reviewed click writing its one review-state row in the new table.
  No hand DML, no edits to existing tables, no other database touched.
- No code edits: this evidence doc is the only committed file on
  worker/migration-0013. The validation script and screenshots live
  under gitignored tmp/reviewed-migration-fix/ in the worktree.
- No deploys of any worker were made.

## Accountability

- Searched: fetched origin/main (8e5f12c) in a clean worktree;
  services/home/auth-migrations/0013_policy_file_review_state.sql;
  committed Home configs (cloudflare.config.ts, wrangler.jsonc) for
  the named account, origin, and APP_AUTH_DB binding; the prior
  diagnosis evidence
  docs/evidence/2026-12-06/preview-reviewed-migration-fix.md in the
  reviewedwrite worktree (including its storage-state validation
  pattern); cf cli search (anonymous) for the d1 query and migrations
  commands before use.
- Used: the existing cf/D1 migration bookkeeping (d1_migrations),
  the committed Home config values, and the prior seeded
  storage-state rendered-validation pattern adapted only for output
  location and additional UI markers. Cut/deleted: nothing.
- Not enough: nothing was insufficient — the existing migration path
  and the prior storage-state pattern satisfied every precondition,
  so no new tooling, database, or code was needed.
