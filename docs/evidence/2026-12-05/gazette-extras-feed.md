# Gazette extras and supplements in the policy-file feed — 2026-12-05

Workspace feed live Gazette checking now covers extra editions and, when
persisted, Part II supplements, inside the same bounded date range and
exact-term rules as regular Parts I–II. Preview only in the sense that no
production deploy was made from this slice; the preview API worker was also
not redeployed (see Deployment below).

## Scope decisions

- Extras: checked live. The preview D1 already contains the extra tables via
  the existing snapshot importer; records are metadata-only in the feed,
  validated with the existing corpus verifier (id/citation belongs to the
  extra issue), exclusion-filtered on title, and deduped by record key like
  regular records.
- Supplements (Part II only): checked only when records are persisted on the
  deployment. Coverage is deployment-driven: with zero persisted supplement
  records the note says supplements are not covered on this deployment
  (none persisted); with records persisted but none in range it says so;
  otherwise it reports the editions checked. Records are validated with the
  existing supplement schema + verifier before display; invalid payloads are
  skipped, never shown.
- Part III: still not term-checked in the feed. Part III is a
  statute-citation lookup by year and chapter in the latest verified issue
  (separate opt-in service), not a watch-term search, so the coverage note
  now says exactly that instead of lumping it with unchecked editions.

## Preview data actuals (queried 2026-12-05, civicsignal-preview-gazette)

- Regular: 2,602 records, 146 editions, 2026-01-03 to 2026-12-05.
- Extras: 20 records / 20 editions — Part I 9 en + 9 fr
  (2026-01-19 to 2026-11-30), Part II 1 en + 1 fr (2026-06-08).
- Supplements: 0 records. Corrections: 0 records.

Part I extra records in the current snapshot are mostly generic cover
records (search text is the cover title), so policy-term matches against
them will be rare; the coverage note counts editions checked rather than
implying substantive matches. The Part II extra is substantive:
SI/2026-29 (FR: TR/2026-29), a proclamation instrument.

Grounded replication of the new feed predicates against the preview D1:
for en, 2026-06-01 to 2026-06-30 there is 1 Part I and 1 Part II extra
edition; term "governor general" matches both the Part I x5 notice and the
Part II x1 SI/2026-29 instrument.

## Implementation

- src/routes/workspace-feed.ts: searchGazetteExtras and
  searchGazetteSupplements alongside the existing regular search;
  collectGazette aggregates records, hidden-by-exclusion counts, per-part
  edition counts/latest dates, supplement presence, and per-source failure
  flags; gazetteCoverage composes per-source segments (regular / extras /
  supplements) plus the precise Part III note.
- src/web/policy-file-feed.ts: fallback coverage wording updated to match
  (API reports a checked Gazette range; Part III not term-checked here).
- test/workspace-feed-gazette.test.ts: fixture schema gains the supplements
  migration; a verified supplement record is seeded; the window test now
  expects the extra and supplement records and the checked-editions notes;
  the empty-range test asserts the no-editions-in-range segments.

## Verification

- Targeted vitest pass: workspace-feed-gazette (incl. new extra/supplement
  assertions), gazette-extra, gazette-api, policy-file-feed,
  workspace-gazette, workspace-policy-files.
- Full suite: 2,847 passed; 2 failures are pre-existing on this base and
  reproduce identically without this change (test/endpoints.test.ts
  capabilities expectation; test/protected-state-d1-fixture.test.ts
  credential refusal in this environment).
- typecheck:worker passes; eslint clean on touched files
  (gazetteCoverage complexity refactored into segment helpers).
  typecheck:app has pre-existing errors in workspace-members.tsx (13) and
  policy-file.tsx (2), unchanged by this slice.

## Deployment

Not deployed from this session. The api-worker cf config names the
production worker, and no recorded safe override for the preview worker
name was found in-repo, so the preview was not redeployed or risked.
Local verification is complete; deployed-preview UI verification follows
the established preview deploy path. Production was not touched.

## Accountability

- Searched: existing Gazette extra/supplement API routes, corpus schemas
  and verifiers, preview D1 migrations and the snapshot importer, and the
  feed Gazette tests before writing feed queries.
- Used: gazetteExtraRecordBelongsToIssue and the supplement
  schema/verifier reused as-is; importer already loads extra/supplement
  tables (no new ingestion); regular-record bounded-range, exclusion,
  dedupe and metadata-only patterns mirrored.
- Not enough: the feed previously queried gazette_records only, so extras
  in the same database were invisible; supplements cannot honestly be
  reported as checked while the deployment persists none; Part III has no
  term-search surface to check against.
