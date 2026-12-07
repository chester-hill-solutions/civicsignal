# Preview home binding-only fix — evidence (2026-12-06)

Verdict: PASS (rendered validation). One newly authorized binding-only
temp-config redeploy was performed: the preview home worker now carries
API traffic on the CIVICSIGNAL_API service binding with NO
CIVICSIGNAL_API_URL variable. The rendered file page shows feed rows,
semantic results, and link candidates, all greater than zero. No
further redeploy was attempted.

## Deployments

- Before: preview home `preview-home-member-gazette`
  - version `e5aa994f-8adb-41ca-aaf8-02822da5363d` (worker version 19, tag `wave3-homebindingfix`)
  - deployment `6cb5db4c-c7fd-42a0-8f80-f04e767e338f`, 100%
  - cf readback showed `CIVICSIGNAL_API_URL` set (plain_text) to the
    preview API origin, which routes `workspaceApiRequest` through
    global fetch and bypasses the service binding (1042 class on
    same-account workers.dev).
- Source commit: `a6caef294442ae4e78e69a23f2d459f88f10d228` (base of
  worktree branch `fix/preview-home-binding`, HEAD `81674de`
  evidence-only). Committed `services/home/cloudflare.config.ts` sha256
  verified before deploy:
  `40fb4e491c3d60fc73d0854d9f7163e0482a4e56786d5f49d644ec9e74cb9b4c`.
- After: preview home `preview-home-member-gazette`
  - version `e5bde084-ebda-40de-9e4a-fca7d59d0498` (worker version 20, tag `wave3-bindingonlyfix`)
  - deployment `ac9617a4-e79a-499d-ad34-90a8d29dda27`, 100%
  - URL https://preview-home-member-gazette.chester-hill-solutions.workers.dev

## Temp config override (uncommitted, restored)

Derived from the committed config at a6caef2 with only:

- worker name `preview-home-member-gazette`, `workersDev` true
- `APP_ORIGIN` = preview home URL, `APP_PASSWORD_AUTH` = `on`
- `CIVICSIGNAL_API` service binding retargeted to `preview-policy-feed-semantic`
- `CIVICSIGNAL_API_URL` NOT set anywhere in the temp config (verified
  by grep before deploy: absent)

Lookup-scoped secrets supplied via a temporary secrets file (0600,
outside git; names only): `APP_AUTH_SECRET`, `APP_GOOGLE_CLIENT_ID`,
`APP_GOOGLE_CLIENT_SECRET`, `WORKSPACE_STATUTE_LOOKUP_ID` (seeded
workspace `530792e8-a505-4025-a9bb-3ef740cab838`),
`WORKSPACE_STATUTE_LOOKUP_KEY`. Values were provisioned
programmatically from the existing operator source
`services/home/.dev.vars` in the main checkout; no secret value was
printed, committed, or written to evidence/board/logs.

Deploy used `cf deploy` from this worktree's `services/home` with the
Chester Hill Solutions account named explicitly
(`CLOUDFLARE_ACCOUNT_ID` = the account in the committed config).
Production worker `civicsignal` was not a target. No pipeline-control
changes; `starts_enabled` untouched. Admin frames not attempted.
(An initial relative-path config edit briefly touched the main
checkout's config; it was restored immediately with `git checkout`
before any deploy, and the deploy ran solely from this worktree.)

## Readback of new version e5bde084

- `CIVICSIGNAL_API_URL`: ABSENT (no plain_text and no secret_text
  entry in either `bindings` or `env`) - OK
- `CIVICSIGNAL_API` service = `preview-policy-feed-semantic` - OK
- Secret names present as secret_text: `APP_AUTH_SECRET`,
  `APP_GOOGLE_CLIENT_ID`, `APP_GOOGLE_CLIENT_SECRET`,
  `WORKSPACE_STATUTE_LOOKUP_ID`, `WORKSPACE_STATUTE_LOOKUP_KEY` - OK
- D1 (`APP_AUTH_DB`, `PROCUREMENT_DB`), R2
  (`STAGING_PUBLICATIONS`, `STAGING_DAILY_REPORTS`,
  `STAGING_CONSULTATION_REPORTS`), and AI bindings unchanged from
  committed config / prior version - OK

## Restoration / deletion

- Committed config restored after deploy: sha256 =   `40fb4e491c3d60fc73d0854d9f7163e0482a4e56786d5f49d644ec9e74cb9b4c`,
  identical to the pre-deploy committed hash; `git status` clean for
  the config path (full worktree clean apart from this evidence doc).
- Temp secrets file and its generator script (0600, outside git)
  deleted after deploy; absence confirmed by name
  (`ls` -> `No such file or directory` for both paths).

## Rendered validation (real Chromium, storage-state session)

Method: headless Chromium (Playwright) with the prior preview
storage-state seeded session (`ui-preview-storage-state.json`;
workspace `530792e8-a505-4025-a9bb-3ef740cab838`, file
`cab03f01-02f6-4245-9fba-59c75174f9ec`). Page:
https://preview-home-member-gazette.chester-hill-solutions.workers.dev/workspaces/530792e8-a505-4025-a9bb-3ef740cab838/files/cab03f01-02f6-4245-9fba-59c75174f9ec
(HTTP 200, title "Policy file \u00b7 CivicSignal").

| Check | Observed | Result |
|---|---|---|
| File page feed rows | 20 rows. Rendered summary: "0 likely, 20 passing, 0 dismissed"; "20 records mention these terms"; "20 mentions \u00b7 0 directly related"; "Mentioned in passing \u00b7 20". DOM corroboration: 20 distinct feed record titles, each with Priority/Review/Follow-up/Irrelevant flag buttons (40 Priority buttons across the passing and all-matches lists). | PASS (need > 0) |
| Semantic search (`Search related` button) | 10 result rows rendered in the semantic preview (10 "Save as note" actions; list-item count +10 vs initial page). No typed unavailable state. | PASS (need > 0) |
| Link candidate search (`Link a record`, query `cosmetic`) | 4 candidates rendered, each with a "Link to file" action: FAAE \u00b7 Response to report 6; Current Situation for Democracy and Human Rights Defenders Around the World; Bill C-219 \u2026; Committee Business. | PASS (need > 0) |

Overall: PASS (feed > 0, link candidates > 0, semantic rows > 0).

Screenshots (this worktree, gitignored `tmp/`, sha256 verified on disk):
- `tmp/preview-home-binding-only/01-file-page.png` `90aa1a551f6ac15c2d719ae2e118efbba5c34297c8b6695d2ff6c9eef05418e3`
- `tmp/preview-home-binding-only/02-semantic.png` `647bf89bbaf50de526605524219e2f79ee7c90c9d9728b98194b242eb26d0971`
- `tmp/preview-home-binding-only/03-link-search.png` `537ab18c84ed8b7b3ef40ab34e61e9d8a3eea185bd4251609659ed5ba2734f62`

## Diagnostic (not validation)

Direct API calls were not run: rendered validation passed, so no
failure classification was needed.

## Accountability

- Searched: committed config + prior evidence docs
  (`preview-home-binding-fix.md`, `preview-redeploy-live-verification.md`),
  `cf` versions/deployments readback of e5aa994f, operator secret
  NAMES in main-checkout `services/home/.dev.vars`, prior Playwright
  validation scripts in main-checkout `tmp/preview-home-binding/`.
- Used: worktree at a6caef2/81674de, temp-config + secrets-file deploy
  recipe from the prior attempt minus `CIVICSIGNAL_API_URL`, storage-
  state Chromium pattern from the prior UI shoots.
- Not enough: nothing reused was insufficient; the only change from
  the failed e5aa994f recipe is removing the URL override so the
  service binding carries traffic.
