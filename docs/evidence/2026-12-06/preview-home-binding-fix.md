# Preview home binding fix — evidence (2026-12-06)

Verdict: FAIL (rendered validation). One authorized temp-config redeploy was
performed; the rendered home path still returns zero feed rows and zero link
candidates. No second deploy was attempted (one-redeploy scope).

## Deployments

- Before: preview home `preview-home-member-gazette`
  - version `5ffc8e84-493f-489f-a927-aa57b5054393` (worker version 18, tag `wave3-apiurlfix`)
  - deployment `aadbd15f-b773-496b-84bf-18615cac8398`, 100%
  - URL https://preview-home-member-gazette.chester-hill-solutions.workers.dev
  - cf readback already showed `CIVICSIGNAL_API_URL` set to the preview origin
    and `CIVICSIGNAL_API` service = `civicsignal` (production).
- Source commit for 5ffc8e84: `a6caef294442ae4e78e69a23f2d459f88f10d228`
  (origin/main at that deploy; per the 2026-12-06T15:30:55Z board flag to the
  UI session naming version 5ffc8e84 from origin/main a6caef2. cf readback
  annotations carry message/tag only, no SHA.)
- Worktree: clean worktree at a6caef2 (branch `fix/preview-home-binding`).
- After: preview home `preview-home-member-gazette`
  - version `e5aa994f-8adb-41ca-aaf8-02822da5363d` (worker version 19, tag `wave3-homebindingfix`)
  - deployment `6cb5db4c-c7fd-42a0-8f80-f04e767e338f`, 100%
  - URL https://preview-home-member-gazette.chester-hill-solutions.workers.dev

## Temp config override (uncommitted, restored)

Derived from the committed `services/home/cloudflare.config.ts` at a6caef2 with:

- worker name `preview-home-member-gazette`, `workersDev` true (prior preview recipe)
- `APP_ORIGIN` = preview URL, `APP_PASSWORD_AUTH` = on
- `CIVICSIGNAL_API_URL` = https://preview-policy-feed-semantic.chester-hill-solutions.workers.dev
- `CIVICSIGNAL_API` service binding retargeted to `preview-policy-feed-semantic`
- lookup-scoped secrets supplied via a temporary secrets file (names only):
  `APP_AUTH_SECRET`, `APP_GOOGLE_CLIENT_ID`, `APP_GOOGLE_CLIENT_SECRET`,
  `WORKSPACE_STATUTE_LOOKUP_ID`, `WORKSPACE_STATUTE_LOOKUP_KEY`
  (values provisioned programmatically from the existing operator source
  `services/home/.dev.vars` in the main checkout, with the lookup ID set to the
  seeded workspace; secret values never printed or committed)

Production worker `civicsignal` was not a deploy target. Account named
explicitly on cf commands (Chester Hill Solutions account in the committed
config). No pipeline-control changes; `starts_enabled` untouched. Admin frames
not attempted.

## Readback of new version e5aa994f

- `CIVICSIGNAL_API_URL` = https://preview-policy-feed-semantic.chester-hill-solutions.workers.dev (plain_text) - OK
- `CIVICSIGNAL_API` service = `preview-policy-feed-semantic` - OK
- `WORKSPACE_STATUTE_LOOKUP_ID`, `WORKSPACE_STATUTE_LOOKUP_KEY` present as secret_text (names only) - OK
- D1/R2/AI bindings unchanged from committed config

## Restoration / deletion

- Committed config restored after deploy: sha256 before deploy (committed) =
  after restore = `40fb4e491c3d60fc73d0854d9f7163e0482a4e56786d5f49d644ec9e74cb9b4c`;
  `git diff` clean for the config path (CONFIG-UNCHANGED).
- Temp secrets file `preview-home-binding-secrets.env` (0600, outside git)
  deleted after deploy; absence confirmed by name (`No such file or directory`).

## Rendered validation (real Chromium, storage-state session)

Method: headless Chromium (Playwright) with the prior preview storage-state
file (`ui-preview-storage-state.json`, seeded non-admin preview session), the
same pattern as the prior UI shoots. A real-Chrome browse tab was also opened;
the stored session did not authenticate via a JS-set cookie there, so counts
below are from Chromium with the storage state. Direct API calls were used
only as diagnostics afterwards and do not count as validation.

Page: https://preview-home-member-gazette.chester-hill-solutions.workers.dev/workspaces/530792e8-a505-4025-a9bb-3ef740cab838/files/cab03f01-02f6-4245-9fba-59c75174f9ec

| Check | Observed | Result |
|---|---|---|
| File page feed rows | 0 rows ("0 likely, 0 passing, 0 dismissed"; "Gazette: saved references only - live feed not connected, 8 sources not connected"; "No records mention these terms.") | FAIL (need > 0) |
| Semantic search (`Search related` button) | typed state: "Semantic search is unavailable right now." (binding present per readback; not a missing-binding gate) | typed state present, no result rows |
| Link candidate search (`Link a record`, query `cosmetic`) | 0 candidates; "Search is unavailable right now." | FAIL (need > 0) |

Screenshots (worktree artifacts, sha256):
- `tmp/preview-home-binding/01-file-page.png` `90aa1a551f6ac15c2d719ae2e118efbba5c34297c8b6695d2ff6c9eef05418e3`
- `tmp/preview-home-binding/02-semantic.png` `38b442a569f0c652d0db4fd092a7b3c825e146d92a6b4121f861732b25ed1cf0`
- `tmp/preview-home-binding/03-link-search.png` `d7f8cda72cb0e1aa39ec6cf71600d6828169128b8093c7e1c69dc793f0ec6d67`

## Diagnostic (not validation)

Direct calls to the preview API worker (same lookup key, programmatic only):

- `/api/workspace/feed?termEn=cosmetic&language=en&limit=12` -> HTTP 200, 12 records
- `/api/workspace/related` -> HTTP 200, 10 results, mode `semantic-related`,
  index `civicsignal-preview-related-gemma`
- `/health` -> HTTP 200

So the preview API and lookup key are healthy. In the home worker,
`workspaceApiRequest` (services/home/app/workspace-api.server.ts) uses the
global `fetch` whenever `CIVICSIGNAL_API_URL` is set, bypassing the service
binding. A worker global-fetch to a same-account `workers.dev` address fails
(error 1042 class; see the root wrangler config comment), which matches the
rendered symptom on both 5ffc8e84 and e5aa994f. The Dec-05 live-verified
preview instead relied on the service binding transport. Recommended next fix
(needs new authorization; not attempted here): temp config with
`CIVICSIGNAL_API` bound to `preview-policy-feed-semantic` and no
`CIVICSIGNAL_API_URL`, keeping the scoped lookup secrets, then re-validate
through the rendered home path.
