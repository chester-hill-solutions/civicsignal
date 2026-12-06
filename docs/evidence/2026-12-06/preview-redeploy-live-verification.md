# Preview redeploys and live verification — 2026-12-06

Both merged slices (Gazette extras/supplements checking, PR 57; brief AI
skeleton, PR 58) redeployed to the preview workers and verified live
end to end in the browser. Production workers were not deployed to:
production API civicsignal stayed at version 31 (57a27e6a) and production
Home civicsignal-home stayed at version 14 (ba7b61ab) throughout,
checked after every deploy.

## Deployments

- API preview preview-policy-feed-semantic: version 5 (b7d3230a),
  built from merged main (d05c6a3). An earlier same-day deploy from the
  brief branch (version 4, b545a65c) lacked the Gazette changes because
  that branch predates PR 57; superseded by version 5.
- Home preview preview-home-member-gazette: version 11 (e3ea6757).
  Version 7 (49829cb8) exposed a deploy pitfall: the base Home config
  sets workersDev to false, which removed the workers.dev route
  (edge error 1042). Version 8 (492a75ff) restored the route with
  workersDev true in the temporary preview config; versions 9–11
  followed from merged main. Version 10 (985beffb) is the lookup-ID
  secret change described below; version 11 carries the French prompt
  fix committed with this evidence.

Deploy method for both: temporary cf config overrides (worker name,
workersDev true for Home, preview APP_ORIGIN, service binding to the
preview API, WORKSPACE_GATE_ALLOW for workspace.brief_ai on
ws_demo_policy and cosmetics-regulation-pilot), deployed with cf deploy,
then the tracked config files restored (working tree clean after each).
Two findings:

- cf deploy preserved the omitted APP_GOOGLE_CLIENT_SECRET binding
  (present on the new versions; sign-in POST still returns 303 to Google
  with the real client ID). Other secrets were supplied from the local
  dev vars file via a temporary secrets file, deleted after deploy.
- The in-repo cf configs name the production workers, and no recorded
  preview override recipe exists in-repo. Recording preview configs in
  the repo is a suggested follow-up so this stays reproducible.

## Shared auth DB migrations (required for any live workspace UI)

The preview Home shares the civicsignal-app-auth D1 with production.
Migrations 0006–0012 (Gazette watch/references, saved briefs, setup,
flags, dismissal, structural link, share) had never been applied there,
so workspace, file and brief pages failed on the preview (missing
policy_file_gazette_watch, policy_file_saved_brief and
policy_file_feed_flag tables). Verified pending via cf d1 migrations
list, inspected for destructive statements (none: additive CREATE TABLE
and indexes only), and applied with cf d1 migrations apply. The same
latent schema gap on the shared database is now closed.

## Lookup wiring gap found and partially fixed

Home only calls the API when WORKSPACE_STATUTE_LOOKUP_ID equals the URL
workspace ID. The preview workspace ID is cosmetics-regulation-pilot
(its only workspace row), while the preview secret held ws_demo_policy
(the local demo ID), so the deployed preview never called the preview
API for that workspace. Updated the preview secret to
cosmetics-regulation-pilot (version 10); the API key itself remains the
demo key scoped to ws_demo_policy in the API auth DB. Consequence: feed
and brief generation work live (feed path is not workspace-scoped), but
the statute provision lookup UI still reports unavailable for this
workspace because the API rejects the mismatched workspace scope.
Issuing a preview key for cosmetics-regulation-pilot in the API auth DB
is the remaining wiring fix; not done here.

## Live verification (browser, signed-in preview session)

- Gazette (API and UI): feed note for 2026-11-16 to 2026-11-20 shows the
  new segments (no extra editions in range; supplements not covered on
  this deployment, none persisted; Part III not term-checked here). For
  June 2026 the note reports Extras checked: 2 edition(s), latest
  2026-06-08, and the Part II extra proclamation (SI/2026-29) appears as
  a live Gazette record. In the file UI the trailing-92-day note reads:
  Extras checked: 2 edition(s), latest 2026-11-30, with regular Part I
  13 and Part II 7 editions in range.
- Brief skeleton (EN): Draft skeleton with Canada Health Act s. 8
  selected returned the AI mode note and eight sections (Introduction
  to Live Verification, Regulatory Framework, Cosmetics Classification,
  Verification Process, Benefits of Live Verification, Challenges and
  Limitations, Conclusion, Recommendations) with [1] citations.
  Clear skeleton returned the editor to the bare assembly (0 sections).
- Brief skeleton (FR): first attempt fell back to deterministic grouping
  (mode note: grouped) because the French prompt described the JSON
  shape in prose. Fixed by giving the French prompt the same literal
  JSON example as English (commit with this evidence), redeployed
  (Home version 11), and the French draft then returned AI mode with
  French headings (Contexte législatif, Rôle de la législation,
  Références).

## Demo artifacts left in the shared preview/production database

Deliberate, removable, and confined to the cosmetics-regulation-pilot
workspace: file Live verification - cosmetics (d18c263a) created via
the setup UI with EN term cosmetic and FR term cosmétique, plus one
seeded evidence row (Canada Health Act, s. 8 fixture citation) inserted
directly because the provision lookup UI is unavailable for this
workspace (see wiring gap above). No brief was saved during
verification.

## Accountability

- Searched: cf config bindings for both preview workers, gate env
  parsing, workspace resolution code, auth DB schema and pending
  migrations, existing preview deploy evidence docs.
- Used: established cf deploy paths with temporary overrides, additive
  migrations only, existing secrets preserved by the deploy tooling.
- Not enough: no recorded in-repo preview deploy recipe exists (hence
  temporary overrides, restored after); the API lookup key remains
  scoped to the local demo workspace (provision lookup UI gap above);
  Part II supplements remain unpersisted in the preview snapshot, so
  their checked path is unit-tested only.
