# Member-only share preview (B1) + live Gazette Parts I–II (A) — preview evidence

Date: 2026-12-05. Preview only. No production deploy.

## Sequence (per PM decision)

1. B1 first: member-only shareable preview (commit 3567ed1).
2. A next: live Gazette Parts I–II regular in the workspace feed (commit 854ea9c).
3. UX findings applied on top (commits 1fc8c89, c677628).

## B1 — member-only shareable preview

- Migration `services/home/auth-migrations/0012_policy_file_share.sql` (applied to the
  shared Home D1 `civicsignal-app-auth` and to local dev state): hashed-token share
  rows plus a per-view access audit table. Plain tokens are never stored.
- Create/list/revoke in `src/web/policy-file-share.server.ts`: policy-write members
  create (7 or 30 days); the creator or a workspace owner/admin revokes; viewers
  and non-members cannot create. Opening always re-checks entitlement to read that
  exact file — the token alone grants nothing.
- Route `/workspaces/share/:token` (under the workspaces prefix so sign-in returns
  to the exact token URL): file title, grouped feed (Likely/Passing/Dismissed with
  `?reader=` row preservation and focus return), saved evidence, notes, saved
  Gazette references. Read-only: no forms, no lists, no cross-file search.
- Distinct states (no content leak): expired (with date + ask sender), revoked,
  invalid link, not entitled (Go to your workspaces / Sign in with another account),
  temporarily unavailable (Try again). Invalid is never a vague 503.
- Revoke asks for confirmation naming the expiry date; create/revoke/check results
  are announced with role=status. Views are audited (accessCount in the file UI).
- Signed, expiring links for non-members are B2 and were not built.

## A — live Gazette Parts I–II regular

- Feasibility first: restored the latest verified R2 snapshot
  (`weekly/gazette/latest-complete.json` → manifest 5757e9de…, one 6.7 MB chunk)
  with `services/institution-coverage/container/snapshot.py`. The archive
  `gazette-preview.sqlite` (2.4 MB, quick_check ok) holds:
  - Regular editions: 146 (Part I en/fr 49 each from 2026-01-03, Part II en/fr 24
    each from 2026-01-14) and 2,602 regular records (I: notice/proposal,
    II: instrument) through 2026-12-05 (I) / 2026-12-02 (II).
  - Extras: 20 editions/records. Supplements 0, corrections 0.
  - `source_feed_*` tables present: 166 editions, 2,622 events (journal preserved).
- Preview D1 `civicsignal-preview-gazette`
  (`d57148bd-567a-4872-807f-b3be79b3845d`, 2.6 MB after import) bound as
  `GAZETTE_DB` with `GAZETTE_PREVIEW=on` in `services/api-worker/cloudflare.config.ts`.
  Import path: `scripts/import-gazette-preview-d1.py` (schema from
  `preview/gazette/migrations` + `preview/source-feed/migrations`, batched
  INSERT OR IGNORE at ≤40 KB per statement — D1 rejects longer statements;
  resumable checkpoint by idempotent batches; `--rollback` deletes imported rows;
  the R2 archive remains the source of truth). Remote counts verified after import:
  2,602 records, 146 editions, 2,622 events.
- Feed adapter (`src/routes/workspace-feed.ts`): optional `gazetteSince` +
  `gazetteUntil` (both or neither, real calendar dates, span ≤92 days).
  Exact-term `instr(search_text)` matching over `gazette_records` (regular
  editions only), per-language term scopes, exclusions honoured, citation/id
  validation, metadata-only records (official URL, Part/edition subtype, kind,
  registration/deadline when the official record provides them, no excerpt).
  Home supplies a trailing 92-day checked range on every file-feed load.
- Coverage wording distinguishes: live checked (exact range, languages, per-Part
  edition counts + latest date, no-matches), saved-references-only (live not
  connected / no range), unavailable (no editions in range or query failure,
  saved references remain), and always states extras, supplements, and Part III
  are not checked. Gazette is never claimed complete.
- Cosmetics acceptance (preview API, 2026-11-16..2026-11-20, term cosmetic):
  checked Part I 0 / Part II 2 editions in range, no exact-term matches reported
  honestly (the archive contains no `cosm*` record in 2026 regular editions);
  boundary Part I editions 2026-11-14 and 2026-11-21 are outside the range and
  excluded. A positive control (`bridge`, same window) returns 4 metadata-only
  Part II records whose reader shows registration SI/2026-67 and deadline
  Not shown in this Gazette record rather than inventing one.
- Saved references and live rows merge by official URL in the Home feed
  (one saved row, enriched with the live term match); saved references remain
  when the live check is unavailable. Live rows save once by deterministic
  reference identity (no duplicates). Watch-term rows are never Likely related.
- Reader: metadata-only banner (EN/FR), Part/edition, publication date, checked
  date, checked coverage per Part, change kind for saved references, language,
  match reason, official-source (external) link, and copy-citation. FR dialog
  chrome is translated. Coverage summary has one clean accessible name.

## Preview deployments

- API preview worker `preview-policy-feed-semantic`
  (https://preview-policy-feed-semantic.chester-hill-solutions.workers.dev),
  version 865dd06f-de61-4a43-99b0-170a0701ca13, bindings include
  `GAZETTE_DB` -> `civicsignal-preview-gazette` and `GAZETTE_PREVIEW=on`.
  Verified: `/health` 200; workspace feed cosmetics window and bridge control
  above; `/api/gazette` regular search returns the 2026-11-18 Part II edition.
  Production `civicsignal` was not deployed (an undeployed version upload from
  tooling exploration exists but serves no traffic).
- Home: a dedicated cf project was created (`services/home/cloudflare.config.ts`
  + `package.json`, mirroring `wrangler.jsonc`). `cf build` currently refuses
  this repo layout with cf's framework auto-detection error (multiple frameworks
  Hydrogen/React Router) even though `vite build` succeeds, so no deployed Home
  preview worker was published. Rendered verification used the established local
  Home (127.0.0.1:5176, .dev.vars) against the preview API with the seeded local
  cosmetics file, plus headless-Chromium screenshots at exact 1440/320 widths.
  Prerequisite for a deployed Home preview: resolve cf framework detection for
  this RR7 + Cloudflare-plugin layout (or an approved alternative), and add the
  preview origin to the Google OAuth client if sign-in is exercised there.
  Server-side preview key handling is already the pattern (key only in Home
  env/secrets, never in the browser; service binding in prod).

## Rendered verification (screenshots in docs/design/screenshots/2026-12-05-share-gazette/)

- 01-shared-preview-en-1440.png — expiry + read-only banner above the fold, grouped feed.
- 02-shared-preview-fr-1440.png — FR preview.
- 03-shared-preview-en-320.png — 320px, no horizontal overflow (scrollWidth == innerWidth).
- 04-file-feed-en-1440.png — file feed with clean coverage summary accessible name.
- 05-watch-term-reader-fr-320.png — FR reader: banner, Terme de veille, Langue Anglais,
  match reason, checked coverage, registration/deadline Not shown strings.
- Browser-verified in-session: share create, preview open, watch-term and live
  Gazette readers, invalid-token panel, revoke confirm (names expiry) → revoked
  panel, FR dialog chrome. Not-entitled rendering was not exercised with a second
  account in the available browser session; it is covered by D1 tests
  (`test/policy-file-share.test.ts`) returning the distinct not-entitled state.

## Deferred / gaps

- Deployed Home preview URL (see cf framework-detection prerequisite above).
- API coverage note text is English in both UI languages (existing pattern for
  committee/Hansard notes); the coverage summary line itself is localized.
- Live Gazette range in the file UI is the trailing 92-day checked window;
  arbitrary historical ranges are available on the API (`gazetteSince/Until`).
- Part III stays behind its existing opt-in service binding; extras/supplements
  remain outside the live feed check by design.
