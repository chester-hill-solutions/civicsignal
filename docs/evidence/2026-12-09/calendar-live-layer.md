# Calendar live layer — cause, fix and three states

**2026-12-09, account `ad5ec479b9a421faa2ed06c3d1c2b23a`.**

The workspace Calendar's "Today's live proceedings" panel rendered
"Live information is unavailable right now" for every signed-in workspace and
never reached a ready state. The API route itself was healthy. This receipt
records the proven cause, the fix, and the sitting / empty / unavailable states.

## Proven cause

Three separate gaps, all between Home and the API:

1. **No feed credential on the deployed Home Worker.** Home reads
   `WORKSPACE_STATUTE_LOOKUP_KEY` and refuses to build a request without it.
   The version observed serving the panel (Home version 21,
   `51fa07a4-76f9-4ead-aa1a-e927d9745e9f`) carried only
   `APP_AUTH_SECRET`, `APP_GOOGLE_CLIENT_ID` and
   `APP_GOOGLE_CLIENT_SECRET`; `WORKSPACE_STATUTE_LOOKUP_ID` and
   `WORKSPACE_STATUTE_LOOKUP_KEY` were absent. `workspaceApiRequest`
   returned `null` before any request, and `loadCalendarLive` maps that to
   unavailable.
2. **The pilot workspace guard gated the public feed.** After a key was
   installed, `loadCalendarLive(env, params.workspaceId)` still called
   `workspaceApiRequest`, which requires
   `WORKSPACE_STATUTE_LOOKUP_ID === workspaceId`. The key is issued to
   `ws_demo_policy`; the signed-in public workspace is
   `cosmetics-regulation-pilot`. The panel therefore stayed unavailable with a
   valid key, as it did on the surface-restore version 36
   (`d4dbcb1f-a383-4019-a86f-a35eb3be05a1`, tag
   `main-6a42110-surface-restore`) before the fix.
3. **The public host was serving a pre-API-surface branch.** At 16:42 the
   public `GET /api/parlvu/live` answered Home's HTML 404, not the API's
   `401 KEY_REQUIRED`. Home version 28 (`1b4edf7e`, tag
   `parlvu-sitting-answer`) predates Home's API forwarding; the surface was
   reverted until the 17:40 restore deploy. This did not affect the
   server-side binding call directly, but it made the documented public route
   unreachable and hid the API from any curl-based check.

Local dev failed for a fourth reason: `services/home/.dev.vars` pointed
`CIVICSIGNAL_API_URL` at the retired
`https://preview-policy-feed-civicsignal.chester-hill-solutions.workers.dev`,
which answers 404:

```http
GET https://preview-policy-feed-civicsignal.chester-hill-solutions.workers.dev/api/parlvu/live
HTTP/2 404
```

The API itself was healthy. With the workspace key from `services/home/.dev.vars`
(scoped to `ws_demo_policy`, active, `civicsignal.retrieve`), a service-binding
probe to the deployed `civicsignal` Worker answered:

```http
GET /api/parlvu/live
Authorization: Bearer <workspace key>
HTTP 200
```

```json
{"fetchedAt":1796840015725,"attribution":{"parlvu":{"label":"ParlVu (Parliament of Canada)","url":"https://parlvu.parl.gc.ca/"},"hansard":{"label":"Debates (Hansard) - official record","url":"https://www.ourcommons.ca/en/parliamentary-business/debates"},"notice":{"en":"Live meeting metadata from ParlVu. ParlVu is the only record until Hansard publishes the official debate.","fr":"Métadonnées des séances en direct de ParlVu. ParlVu est le seul compte rendu jusqu'à la publication du hansard officiel."}},"sessions":[]}
```

The parser was not the break: the body's `sessions` array was explicit and
empty, and `mapLiveResponse` maps that to ready-empty, not unavailable.

## Fix

- `workspaceLiveRequest` is a separate authenticated request builder for
  `/api/parlvu/live`. It uses the same configured workspace key but sends no
  workspace parameter and does not require the URL workspace to equal the
  key's issuing workspace. The route returns public publisher metadata and the
  API meters the read to the key's workspace.
- `workspaceApiRequest` keeps the workspace equality guard for
  `/api/statutes`, `/api/changes` and `/api/gazette/changes`.
- `loadCalendarLive` logs the reason for an unavailable read (missing
  credential, or the API status) and never logs the key.
- A durable `sk_live_` key was issued for `ws_demo_policy`, inserted as a
  hash in the API auth D1, and set as the Home
  `WORKSPACE_STATUTE_LOOKUP_KEY`/`WORKSPACE_STATUTE_LOOKUP_ID` secrets. The
  raw value was not printed or committed.
- `services/home/dev.vars.example` is committed; `docs/LOCAL-HOSTING.md`
  documents a local API worker, a remote-backed local API worker, and the
  public surface, and calls out the retired preview host.

Follow-up before broad use: the feed key is issued to `ws_demo_policy`, so
every live read is metered to that workspace's allowance. The panel now works
for every signed-in workspace, but a busy surface would exhaust one pilot
workspace's fuse. Give the feed its own workspace/plan, or raise the allowance,
before opening it beyond the pilot.

## The three states

### 1. Real sitting — archived 2026-12-08, 12 sessions

The live route is pinned to today, so the real-sitting state was checked with
the archived 2026-12-08 body read from the production store through
`readParlvuLiveSessions` (the same projection the route returns). Twelve
sessions: the HoC sitting, Question Period, and ten committee meetings. The
committed fixture is
`test/fixtures/parlvu/live-2026-12-08.json`; the chamber row is:

```json
{"id":"46265:2026-12-08","contentEntityId":"46265","eventDate":"2026-12-08","title":"HoC Sitting No. 181","venue":"West Block - Chamber","channelKind":"chamber","playerUrl":"https://parlvu.parl.gc.ca/Harmony/en/PowerBrowser/PowerBrowserV2?fk=13741839","status":"adjourned","live":false,"stale":true,"mediaStartAt":null,"mediaEndAt":null,"scheduledStartAt":"2026-12-08T10:00:00","actualStartAt":"2026-12-08T10:01:00","actualEndAt":"2026-12-08T19:41:00","lastSeenAt":1796834518908,"streams":[{"language":"en","kind":"audio","audioOnly":true,"isLive":false,"tag":"English Audio"}],"superseded":false,"hansard":null}
```

Rendered panel (server render of the committed fixture through the real
`LiveProceedings` component): 12 items, each with "Awaiting Hansard" and a
"Watch on ParlVu" link to
`https://parlvu.parl.gc.ca/Harmony/en/PowerBrowser/PowerBrowserV2?fk=…`.
Screenshot: `/private/tmp/civicsignal-calendar-live/sitting.png`.

The test `maps the archived 2026-12-08 sitting body to twelve ended sessions`
asserts the mapping, and `renders the archived sitting with status and official
player links` asserts the rendered item count, status label and links.

### 2. Empty — the House is scheduled, no live list

After deploying `calendar-live-layer` (Home version 37,
`d39d09da-26f3-4638-b04d-3d664fc25975`), the public API answered with the
explicit empty list:

```http
GET https://civicsignal.chesterhillsolutions.ca/api/parlvu/live
Authorization: Bearer <workspace key>
HTTP/2 200
```

```json
{"fetchedAt":1796840015725,"sessions":[]}
```

The signed-in public Calendar
(`/workspaces/cosmetics-regulation-pilot/calendar`, 2026-12-09) rendered:

> Today's live proceedings
> From the ParlVu live feed. This is not the published House schedule above.
> The House is scheduled to sit today, but no live proceedings are listed yet.

That is the ready-empty state, not unavailable: the published House calendar
marks 2026-12-09 as a sitting day, so the scheduled variant is the honest copy.
The generic empty copy ("No live proceedings are listed today.") is asserted for
a non-sitting day. Screenshot:
`/private/tmp/civicsignal-calendar-live/empty-deployed-panel.png`.

### 3. Unavailable — no credential or no API

Before the fix, the same signed-in page rendered:

> Live information is unavailable right now. The published schedule above is
> unaffected.

After the fix, the loader still maps a missing credential, a 401/429/500/501, a
transport timeout and a malformed body to unavailable. It does not turn them
into an empty list. The unit cases cover 401, 429, 500, 501, malformed JSON and
a timeout; the panel test asserts the unavailable copy while asserting the empty
copy is absent. Screenshot of the unavailable panel:
`/private/tmp/civicsignal-calendar-live/unavailable.png`.

Direct loader checks against a dead origin (`http://127.0.0.1:9`) and against
no configured credential returned:

```json
{"apiDown":{"state":"unavailable"},"noCredential":{"state":"unavailable"}}
```

## Deploy and checks

- Code landed on `main` as `66942b6` (`fix(calendar): reach the live feed
  from any workspace`), deployed from a clean main worktree at that commit.
- Home Worker version 37, `d39d09da-26f3-4638-b04d-3d664fc25975`, tag
  `calendar-live-layer`. A later sibling deploy (version 38,
  `3497172d-a0ac-40a7-ba0f-92ab894f9a34`, 18:16) was rechecked after it
  landed and still serves the ready-empty panel with the feed secrets.
- `scripts/deploy-cf.sh --execute --only home` verified the public surface
  9/9, including `GET /api/parlvu/live` `401 KEY_REQUIRED`.
- Public checks after deploy:
  - no Authorization → `401 application/json`
  - a random `sk_live_` key → `401`
  - the issued feed key → `200` with the empty-sessions body above
- Tests: `test/calendar-live.test.ts` 31 passed; the related workspace and
  ParlVu tests 65 passed, 5 skipped.
- `bun run typecheck` passed all five programs.
- `bun run check:lint-ratchet`: 13 rules across 946 files.

## Accountability

- **Searched:** the Home workspace credential builder, Calendar live loader and
  route, ParlVu store projection, the existing Calendar/ParlVu tests, the
  ParlVu live-operations runbook, the deploy entrypoint and public-surface
  verifier.
- **Used:** the existing workspace key and `CIVICSIGNAL_API` binding, the
  existing `CalendarLive` states and copy, the existing fixture style, and the
  existing deploy verification. The live route could not keep the
  workspace-scoped pilot guard because it is not a workspace-scoped route.
- **Not enough:** no committed `dev.vars` template existed, so one was added;
  the public host was briefly serving a branch deploy without the API surface,
  which the deploy verifier now catches.
