# Preview Reviewed migration fix — evidence (2026-12-06)

Verdict: STOPPED AT THE APPLY GATE. Diagnosis confirmed, migration not
applied. The Reviewed write still fails in the rendered preview, and
the failure is fully explained by migration state: migration 0013 is
absent on the database the preview Home actually binds, and that
database is the shared production Home auth database. Applying 0013
there would be a production database change, which this slice forbids
under any circumstance, so no migration was applied and no deploy was
made. EM must decide whether to authorize the additive migration on
the shared database or to give the preview its own auth database.

## Preview APP_AUTH_DB identification (basis)

- Prior evidence `docs/evidence/2026-12-06/preview-home-binding-only-fix.md`
  (previewhomefix worktree) records for the binding-only redeploy
  (version `e5bde084`): "D1 (`APP_AUTH_DB`, `PROCUREMENT_DB`), R2 …
  bindings unchanged from committed config / prior version."
- Committed Home config on current `origin/main`
  (`de2920d0eab87a27a9132d2ed1ff47626850dca3`):
  `services/home/cloudflare.config.ts` and
  `services/home/wrangler.jsonc` both bind `APP_AUTH_DB` to database
  `civicsignal-app-auth`, id
  `64bb6d62-550c-476d-a9d8-001ff806b8e0`, with
  `migrations_dir: auth-migrations`. That config names the production
  worker `civicsignal-home`.
- Prior evidence `docs/evidence/2026-12-06/preview-redeploy-live-verification.md`
  states the consequence directly: "The preview Home shares the
  `civicsignal-app-auth` D1 with production," and records that
  migrations 0006–0012 were applied to that shared database in that
  earlier slice.
- Live readback in this slice (metadata only, account named explicitly
  via `CLOUDFLARE_ACCOUNT_ID`): `cf workers versions get e5bde084…`
  on `preview-home-member-gazette` shows binding `APP_AUTH_DB` =
  `64bb6d62-550c-476d-a9d8-001ff806b8e0`, and `cf d1 list --name
  civicsignal-app-auth` returns that single database id.

Identification conclusion: this is not an ambiguous identity. The
preview Home's `APP_AUTH_DB` resolves to the same
`civicsignal-app-auth` database as production Home. There is no
separate preview auth database in the preview worker's binding.

## Local migration file (exact name matching)

- Auth migrations live in `services/home/auth-migrations/` (the
  `APP_AUTH_DB` `migrations_dir`): files 0001–0013, ending with
  `0013_policy_file_review_state.sql`.
- `0013_policy_file_review_state.sql` creates table
  `policy_file_review_state` (one row per workspace/user/file,
  `reviewed_at` date-only) for the per-user Reviewed baseline.
- The root `migrations/` directory is the procurement database
  (`PROCUREMENT_DB`, `civicsignal`); it ends at
  `0012_procurement_workspace.sql` and has no 0013. Name matching in
  this slice is against the auth-migrations directory only.
- Migration tracking mechanism (repo cf config): `cf d1 migrations
  list/apply` with `--dir services/home/auth-migrations`, tracking
  table `d1_migrations` (the cf/wrangler bookkeeping table).

## Pre-change state (read-only, names and counts only)

Queries run with the account named explicitly, SELECTs of names only;
no row contents, user ids, or PII were selected at any point.

- `cf d1 migrations list 64bb6d62-… --dir services/home/auth-migrations`
  (unapplied files; applies nothing): exactly one pending file —
  `0013_policy_file_review_state.sql`.
- `SELECT name FROM d1_migrations ORDER BY name`: applied names are
  `0001_browser_auth.sql` through `0012_policy_file_share.sql`
  (12 names). No name matching `0013` is present.
- `SELECT name FROM sqlite_master WHERE type='table'
  AND name='policy_file_review_state'`: no rows — the table does not
  exist.
- Row count for `policy_file_review_state`: not applicable (table
  absent; no count was run against a missing table).
- Query metadata on the read-only SELECTs reported `changed_db:
  false` and `rows_written: 0`.

## Apply decision

No migration was applied. The would-be command,
`cf d1 migrations apply 64bb6d62-… --dir services/home/auth-migrations`,
was not executed, because the target database is the shared
production Home `APP_AUTH_DB`. Per this slice's stop conditions,
applying stops when the preview identity resolves to production, and
no production database changes are permitted under any circumstance.
Nothing else was pending in the auth-migrations directory, so there
was no preview-only subset to apply instead.

## Post-change state (after the rendered attempt below)

Re-read by the same name-only commands after the rendered click:

- `cf d1 migrations list` still shows exactly one pending file:
  `0013_policy_file_review_state.sql`.
- `sqlite_master` name lookup for `policy_file_review_state` still
  returns no rows; the table still does not exist, so no review-state
  row exists in the (absent) table and the row count remains not
  applicable.
- The database state is therefore byte-for-byte the pre-change state
  as far as migrations and this table are concerned: no apply, no
  successful write.

## Rendered verification (preview Home, storage-state session)

Method: headless Chromium (Playwright) with the prior preview
storage-state seeded session pattern (credentials never printed),
viewport 1440×900. Page:
https://preview-home-member-gazette.chester-hill-solutions.workers.dev/workspaces/530792e8-a505-4025-a9bb-3ef740cab838/files/cab03f01-02f6-4245-9fba-59c75174f9ec
(HTTP 200, title "Policy file · CivicSignal").

The Reviewed control is the single file-level submit button in the
week-change strip (intent `review-file`); there is one such button
on the page. Exactly one click was made on it. The click was safe to
attempt against the shared database because the pre-click diagnosis
above proves the target table is absent: the server action is an
INSERT into `policy_file_review_state`, which fails against the
missing table and is caught as "unavailable", so no row could be
written. The post-click readback above confirms the table is still
absent.

| Stage | Observed |
|---|---|
| Before click | Summary: "1 likely, 19 passing, 0 dismissed". "Mentioned in passing · 19". Week-change text: "No new records in the last 7 days (Nov 30, 2026–Dec 6, 2026)." One enabled "Reviewed" button. No alerts. |
| After one Reviewed click | Alert text (exact): "Couldn’t move the baseline. Try again." Summary unchanged ("1 likely, 19 passing, 0 dismissed"); week-change text unchanged; baseline unchanged. |
| After reload | Summary and week-change text identical to before; alert cleared; still "No new records in the last 7 days (Nov 30, 2026–Dec 6, 2026)" — i.e. no baseline persisted. |

Result: FAIL — Reviewed still cannot move the baseline. The rendered
failure is exactly the reported symptom, and it is fully explained by
the absent migration/table.

Screenshots (this worktree, gitignored `tmp/reviewed-write-fix/`,
sha256 verified on disk):

- `tmp/reviewed-write-fix/01-before.png` `e2a53243797c59c6f29b814a1aaa478c5b7847b94d0d6964aaf10a619ec07198`
- `tmp/reviewed-write-fix/01b-before-reviewed.png` `f4957d52685feda92fdef6aa58748a8d514ef57bc05c4f21e9585898dc771e2d`
- `tmp/reviewed-write-fix/02-after-click.png` `92003448a27183b8c729b32c1b2a1667eecc1aa65e79fb1411e03872adb74867`
- `tmp/reviewed-write-fix/03-after-reload.png` `f4957d52685feda92fdef6aa58748a8d514ef57bc05c4f21e9585898dc771e2d`

## Failures split

- Explained by migration state: the Reviewed write failure. 0013 is
  the only pending auth migration, its table is absent, and the
  resulting INSERT failure is caught server-side and rendered as
  "Couldn’t move the baseline. Try again." with the baseline
  unchanged before, after, and after reload.
- Not explained by migration state / unrelated failures: none
  encountered. The page loaded (HTTP 200) and the feed rendered
  (1 likely, 19 passing, 0 dismissed).
- Verification outcome: FAIL, solely because the migration was
  withheld at the shared-production gate above. Fixing Reviewed on
  the preview requires an EM decision: either explicitly authorize
  applying the additive 0013 migration to the shared
  `civicsignal-app-auth` database (knowing production Home binds
  the same database; an earlier authorized slice applied 0006–0012
  there on the same basis), or rebind the preview Home worker to a
  separate preview auth database, migrate that database, and
  redeploy the preview binding. Neither was attempted here.

## Confirmations

- No production database changes: no `migrations apply`, no DML,
  no deploy. Database access in this slice was name-only SELECTs and
  metadata reads (`d1 list`, worker version get, migrations list),
  each reporting no writes; the single rendered Reviewed click
  failed against the missing table and the post-click readback
  confirms the migration/table state is unchanged.
- No product code edits: this evidence doc is the only committed
  file; the validation script and screenshots live under gitignored
  `tmp/reviewed-write-fix/` in the worktree.
- No deploys of any worker were made.

## Accountability

- Searched: previewhomefix worktree evidence
  (`preview-home-binding-only-fix.md`,
  `preview-redeploy-live-verification.md`), committed Home configs
  (`cloudflare.config.ts`, `wrangler.jsonc`) on fetched
  `origin/main` (`de2920d`), `services/home/auth-migrations/`
  (0013 file), root `migrations/` (procurement, no 0013), the
  week-change/Reviewed server code, and prior storage-state
  validation scripts. `cf cli search` (anonymous) for the d1
  query/migrations commands before use.
- Used: existing cf configuration and bookkeeping table, the
  documented preview binding recipe, and the prior seeded
  storage-state rendered-validation pattern. Reused nothing by
  copying code; no code was written outside the gitignored tmp
  validation script.
- Not enough: the existing preview/production shared auth database
  cannot satisfy "apply to preview only" — that is the blocker
  reported above, not a tooling gap. The only pending migration is
  0013, so no narrower apply was available.
