# Staging password auth for the V5.3 cohort - 2026-12-07

Scope: enable password sign-in on the STAGING home Worker only, verify live,
and record the operator procedure for cohort accounts. Production stays
Google staff-only. No account credentials were created in this slice.

CoS decision (board notes.md:235, 2026-12-07T05:43:50Z): enable password auth
for the V5.3 cohort on the staging deployment only, per V5.3 checklist item 8
(operator-created accounts, one workspace per firm, accounts disabled or
rotated at close). Magic link remains a fallback only if the user later
rejects password auth.

## Staging deployment

- Worker: `preview-home-member-gazette`
- URL: https://preview-home-member-gazette.chester-hill-solutions.workers.dev
- Source: origin/main `96a542a` (includes PR 104 sign-in copy and return path)
- Version: `3e449847-3bd2-483e-ac62-d166a6880651`, number 22, tag
  `v53-password-auth`
- Deployment: `3fb2e923-1947-423d-9f1d-9d5fa4eb748c` at 100 percent,
  created 2026-12-07T05:49:38Z
- Method: `cf workers versions create` then `cf workers deployments create`
  with a temporary `services/home/cloudflare.config.ts` override, following
  the preview redeploy precedent in
  `docs/evidence/2026-12-06/preview-redeploy-live-verification.md`. No
  wrangler command was used.

Temporary override values (no secrets in it): worker name
`preview-home-member-gazette`, `workersDev` true, preview
`APP_ORIGIN`, `APP_PASSWORD_AUTH` `on`, `APP_STAFF_DOMAIN`
`chsolutions.ca`, service binding `CIVICSIGNAL_API` to
`preview-policy-feed-semantic`, the two D1 databases, the three staging R2
buckets, `STAGING_PUBLICATIONS_ACCOUNT_ID`, and the AI binding, mirroring
version 21. The five existing secrets (auth secret, Google client id/secret,
statute lookup id/key) were preserved by the upload and read back by name
only on version 22.

The tracked config was restored immediately after the version upload. Its
SHA-256 is again
`40fb4e491c3d60fc73d0854d9f7163e0482a4e56786d5f49d644ec9e74cb9b4c` and
`git status` is clean.

## Live readback

Staging, `GET https://preview-home-member-gazette.chester-hill-solutions.workers.dev/sign-in`
(HTTP 200):

- Heading: "Staff sign-in"
- Lead: "CivicSignal staff sign in with their @chsolutions.ca Google Workspace account."
- Button: "Continue with Google"
- Participant copy: "Participants with a preview account: sign in with the email and password issued by the CivicSignal team."
- Password form: email input, password input (`name="password"`), button
  "Sign in with email"

Production, `GET https://civicsignal.chesterhillsolutions.ca/sign-in` (HTTP
200):

- Heading: "Staff sign-in"
- Lead: "Use your @chsolutions.ca Google account."
- Button: "Continue with Google"
- No password input and no participant copy.

Production worker `civicsignal-home` is unchanged: version 14
`ba7b61ab-823f-486a-b446-b7d4d290a7aa` at 100 percent (tag
`procurement-beta-4ed79a1`). Nothing was deployed to production.

The live page proves the form and copy render. The sign-in transaction
itself (credential check, session, staff separation) is covered by the
workerd tests in `test/web-auth.test.ts`; no staging account was created to
exercise it live.

## Operator procedure - cohort accounts

Procedure only. Replace every `<...>` placeholder. Never put a real
password, hash, or participant email in git, the board, the repl, or chat.

### Preconditions

- Staging home is version 22 or later with `APP_PASSWORD_AUTH=on` (read it
  back by binding name; never assume).
- Production `civicsignal-home` still has no `APP_PASSWORD_AUTH` binding.
  If it ever appears there, stop: production must stay Google staff-only.
- The auth tables live in the `civicsignal-app-auth` D1 (id
  `64bb6d62-550c-476d-a9d8-001ff806b8e0`), shared with production. Creating
  an account does not enable production sign-in because production password
  auth stays off.
- Operator has the approved firm list, the seat nominees, and a channel to
  hand each participant a one-time password out of band.

### 1. Create one account per participant seat

Generate the user id and a one-time password in the operator's password
manager. Hash the password locally without writing the plaintext anywhere:

```bash
read -r -s PASSWORD
PASSWORD="$PASSWORD" bun -e 'import { hashPassword } from "better-auth/crypto"; process.stdout.write(await hashPassword(process.env.PASSWORD))'
unset PASSWORD
```

Put the resulting scrypt hash into a reviewed batch file, mode 0600, outside
the repo:

```json
[
  { "sql": "INSERT INTO user (id, name, email, email_verified) VALUES (?, ?, ?, 1)", "params": ["<user-id>", "<display name>", "<participant-email>"] },
  { "sql": "INSERT INTO account (id, account_id, provider_id, user_id, password) VALUES (?, ?, 'credential', ?, ?)", "params": ["<account-id>", "<user-id>", "<user-id>", "<scrypt-hash>"] }
]
```

Dry run, then apply to the shared auth database:

```bash
CLOUDFLARE_ACCOUNT_ID=ad5ec479b9a421faa2ed06c3d1c2b23a cf d1 query 64bb6d62-550c-476d-a9d8-001ff806b8e0 --batch @cohort-<firm>.json --dry-run
CLOUDFLARE_ACCOUNT_ID=ad5ec479b9a421faa2ed06c3d1c2b23a cf d1 query 64bb6d62-550c-476d-a9d8-001ff806b8e0 --batch @cohort-<firm>.json
```

`email_verified` must be 1: workspace membership and browser sessions
require a verified email. Sign-up stays disabled, so this SQL is the only
account creation path.

### 2. Create one workspace per firm and add its seats

Same database, same reviewed-batch pattern. Two seats from one firm share
one workspace; use one row per participant.

```json
[
  { "sql": "INSERT INTO workspace (id, name, slug) VALUES (?, ?, ?)", "params": ["firm-<slug>", "<firm name>", "<slug>"] },
  { "sql": "INSERT INTO workspace_member (id, workspace_id, user_id, role_id) VALUES (?, ?, ?, 'member')", "params": ["<membership-id>", "firm-<slug>", "<user-id>"] }
]
```

Role `member` can read, write policy files, and use the gated procurement
features. Do not grant `owner` or `admin` to participants.

Verify in the app: the participant signs in at the staging `/sign-in`,
lands on `/workspaces`, sees exactly their firm workspace, and gets 403 on
`/admin`. Confirm the workspace has no other firm's member.

### 3. Hand over credentials

Deliver the email address and one-time password through the approved
out-of-band channel (password manager share or sealed message). Ask the
participant to change it at first sign-in if a change path is available;
otherwise rotate at the midpoint. Never email a password in plaintext and
never paste one into the board, repl, git, or chat.

### 4. Close the cohort

At cohort close, revoke immediately (sessions last 8 hours and do not
refresh):

```json
[
  { "sql": "DELETE FROM session WHERE user_id IN (?, ?)", "params": ["<user-id-1>", "<user-id-2>"] },
  { "sql": "DELETE FROM account WHERE provider_id = 'credential' AND user_id IN (?, ?)", "params": ["<user-id-1>", "<user-id-2>"] }
]
```

Deleting the credential account disables sign-in while keeping the user row
and workspace history for the record. If the cohort pauses instead of
closing, rotate instead: hash a new random password and
`UPDATE account SET password = ? WHERE provider_id = 'credential' AND user_id = ?`,
then delete that user's sessions. Optionally remove
`workspace_member` rows to revoke workspace access as well.

Record the close in the V5.3 evidence log with counts only, never
credentials.

## Not done in this slice

- No cohort account, workspace, or credential was created.
- No production config or deployment was touched.
- No pipeline start, no spend beyond the authorized staging deploy.
- `docs/RECONCILED-PLAN.md` and
  `docs/decisions/2026-12-07-V5.3-session-scheduling.md` were not edited.

## Accountability

- Searched: `services/home/cloudflare.config.ts`, the preview redeploy
  evidence, the auth and workspace migrations, the workspace access queries,
  `cf` command discovery, and the board CoS decision.
- Used: the existing cf deploy/version pipeline, the existing preview worker
  bindings, the existing env-gated password auth, and the existing auth
  schema. No new provider, package, secret, or config file was added.
- Not enough: the tracked config names the production worker, so a temporary
  override was required and restored; no in-repo preview config exists yet.
  There is no account-creation script or admin UI, so the procedure is
  reviewed SQL until one is built.
