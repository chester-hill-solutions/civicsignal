# Self-serve workspace API key issuance

**Status:** Design. The owner decided **full self-serve** key issuance; this document makes that decision safe and implementable. This slice changes documentation only.

**Citation convention:** every claim about current behaviour cites `file:line`.

## 1. Problem and decision

A workspace API key exists today only through an operator:

- `scripts/mint-key.ts` is *preparation only*: it prints the raw key once and writes reviewed SQL to a protected file (`scripts/mint-key.ts:1-2,18,26-29`).
- The operator applies that SQL to D1; the key is valid only afterwards (`docs/V1-OPERATIONS.md:285-296`).
- Rotation and revocation repeat the same manual cycle (`docs/V1-OPERATIONS.md:298-307`).

This is a deliberate deferral, not a defect: "No self-serve key issuance or paid price" (`docs/MASTER.md:156`), and "Manual pilot provisioning is allowed. No self-serve key flow is required before D-06" (`docs/MASTER.md:346-347`).

**Decision:** workspace owners and admins mint, list, rotate and revoke their own keys from the workspace. Operator provisioning stays supported.

| | Today | After this design |
| --- | --- | --- |
| Who issues | Operator (`docs/V1-OPERATIONS.md:285-307`) | Workspace owner/admin (§3) |
| Where | Prepared SQL applied by hand (`scripts/mint-key.ts:24-29`) | Workspace route → `workspace_api_key` (§6) |
| Key format | `sk_live_…` / `sk_temp_<ms>_…` (`src/key-operations.ts:19`) | Unchanged |
| Hash and verify | CHS `hashOpaqueToken` / `verifyApiKey` (`src/key-operations.ts:1,22`; `src/access.ts:2,47-50`) | Unchanged |
| Capability | `civicsignal.retrieve` (`src/access.ts:10`) | Unchanged |
| Billing identity | Workspace id (`src/access.ts:63-71`) | Unchanged |
| Audit | Operator process | `workspace_key_audit` (§7) |

**Why self-serve:** it removes an operator from every pilot onboarding, rotation and lost-key recovery, while the security-relevant pieces (key format, hashing, verification, capability, billing identity) do not move.

**Non-goals:**

- No key management over a Bearer key. A key can retrieve; it can never mint, list or revoke another key.
- No per-key scopes beyond `civicsignal.retrieve`.
- No per-key billing or usage attribution.
- No public or internal JSON API for issuance; the surface is the session-only workspace route (§2, §6).
- No email delivery: the deployment has no email provider (`src/web/auth.server.ts:21-26`).

## 2. Trust model

### 2.1 Credentials

| Credential | Example | Stored in | Presented to | Authenticates | May manage keys? |
| --- | --- | --- | --- | --- | --- |
| Browser session | better-auth cookie | `APP_AUTH_DB` = `civicsignal-app-auth` (`services/home/wrangler.jsonc:26-30`) | Home | a person (`src/web/auth.server.ts:51-69`; `services/home/app/workspace.server.ts:22-27`) | **Yes, the only one** |
| Server workspace key | `sk_live_…` | `workspace_api_key.key_hash` in `AUTH_DB` (`migrations/0005_workspace_auth.sql:11-25`; `wrangler.jsonc:34`) | API Worker (`src/access.ts:34-55`) | a workload | No |
| Temporary workspace key | `sk_temp_<ms>_…` | same table | API Worker | a workload, time-bounded (`src/temporary-keys.ts:1-8`; `src/access.ts:39`) | No |
| Public browser key | `pk_…` | legacy KV (`src/spine/api-keys.ts:80`) | API Worker | nothing on the API; rejected (`src/access.ts:40-42`) | No |

### 2.2 Where the boundary moves

From **operator** to **workspace owner/admin**. It does not move to API keys: a leaked key gains retrieval, never issuance.

### 2.3 Issuer and verifier

The API owns verification (`src/access.ts:2,47-50`). The browser session and the role model live in Home (`services/home/app/workspace.server.ts:22-27`; `src/web/workspace-access.server.ts`). Home never verifies API keys, and the API never sees the session cookie: Home strips it before forwarding (`services/home/api-surface.ts:47-54`). The only shared object is the `workspace_api_key` table in `AUTH_DB`.

### 2.4 Chosen placement: Home issues, API verifies

Home performs issuance against a new `API_AUTH_DB` binding (the same `civicsignal-api-auth` database, `wrangler.jsonc:34`), using CHS `createApiKey` / `listApiKeys` / `revokeApiKey` (`vendor/@chester-hill-solutions/auth-d1/dist/api-key.d.ts:10-49`). Reasons:

- The role check exists only in Home (§3).
- CHS already provides token generation, hashing, insert, list, revoke and rotate; nothing new is written (`vendor/@chester-hill-solutions/auth/dist/index.d.ts:6`).
- Home already binds a D1 owned by the API Worker: `PROCUREMENT_DB` is the same `civicsignal` database as the API's `CIVIC_DB` (`services/home/wrangler.jsonc:32-35`; `wrangler.jsonc:21-27`).
- Home is the only public surface; the API Worker has no public address of its own (`services/home/api-surface.ts:4-13`).

**Rejected alternative:** an issuance endpoint on the API Worker. Because the API cannot read the session (`services/home/api-surface.ts:47-54`), Home would have to assert the user's identity with a new shared secret or signed token. That is new authentication machinery for no security gain: Home already decides the role, holds the session secret and database (`src/web/auth.server.ts:13-27,229-240`), and a compromised Home can already act as any user. Recorded as open decision **O-1**.

## 3. Authorization

The exact check, in **both** the loader and the action:

```ts
const workspace = await access.requireWorkspace(
  { userId: user.id, workspaceId: params.workspaceId },
  'manage-members',
);
```

`requireWorkspace` (`src/web/workspace-access.server.ts:95-106`):

1. resolves the caller's membership in the URL workspace; a non-member gets `not-found` (404) (`:95-97`);
2. requires `workspace.read` (`:97`);
3. for `manage-members`, requires role `owner` or `admin` **and** the `workspace.members.manage` feature permission (`:98-104`).

The role model seeds `workspace.members.manage` to owner and admin only (`services/home/auth-migrations/0002_workspace_membership.sql:59-72`), with ranks owner 3 > admin 2 > member 1 > viewer 0 (`services/home/auth-migrations/0002_workspace_membership.sql:10-16`; `src/web/workspace-role-policy.ts:3-8`).

Consequences:

- owner/admin may mint, list, rotate and revoke;
- member/viewer get `forbidden` (403) from the action and the loader, and the nav entry is hidden exactly as the members entry is (`services/home/app/workspace-copy.ts:34-48`);
- a user who is not a member of the URL workspace gets `not-found` (404), never a redirect to their own workspace.

**Why `manage-members`:** it is the existing "manage this workspace" capability, and a key is a workspace credential of the same sensitivity as membership. Reusing it needs no new auth migration and no change to `requireWorkspace`. A dedicated `workspace.keys.manage` permission is open decision **O-2**.

**The URL workspace is the only workspace input.** No form field carries a workspace id; every key-store statement binds the workspace returned by `requireWorkspace`.

## 4. Key model

### 4.1 Kinds

| Kind | Raw format | Expiry | Intended use |
| --- | --- | --- | --- |
| Server | `sk_live_` + opaque token (`src/key-operations.ts:19-20`; `vendor/@chester-hill-solutions/auth-d1/dist/api-key.js:28-29`) | none by default | long-lived integrations |
| Temporary | `sk_temp_<13-digit epoch ms>_` + token (`src/key-operations.ts:19`; `src/temporary-keys.ts:1-8`) | required, 1 h to 30 d | CI, contractors, short pilots |

`pk_` browser keys are not mintable here: they are a different legacy surface and the API rejects them (`src/access.ts:40-42`).

### 4.2 Capabilities

Exactly one: `civicsignal.retrieve` (`src/access.ts:10`), the same constant the operator path writes (`src/key-operations.ts:2,23`). No key-management capability exists, so a key can never authorize §6 even if it reaches the route: the route requires a session.

### 4.3 Naming

Required, trimmed, 1-200 characters (`src/key-operations.ts:14`; CHS also rejects an empty name at `vendor/@chester-hill-solutions/auth-d1/dist/api-key.js:25-27`). Names are labels, not identity: duplicates are allowed. Control characters are rejected; the UI renders names as text.

### 4.4 Listing fields

| Field | Source | Shown to customer |
| --- | --- | --- |
| `id` (`wak_…`) | `workspace_api_key.id` (`migrations/0005_workspace_auth.sql:12`; `vendor/@chester-hill-solutions/auth-d1/dist/api-key.js:17-19`) | yes |
| Display prefix (16 chars) | `display_prefix` (`vendor/@chester-hill-solutions/auth-d1/dist/api-key.js:6,38`) | yes |
| Name | `name` (`vendor/@chester-hill-solutions/auth-d1/dist/api-key.js:36`) | yes |
| Capabilities | `capabilities` JSON (`vendor/@chester-hill-solutions/auth-d1/dist/api-key.js:39`) | yes, as a fixed label |
| Status | `status` plus derived expiry (`vendor/@chester-hill-solutions/auth-d1/dist/api-key.js:40`) | yes (`active` / `expired` / `revoked`) |
| Created | `created_at` (`vendor/@chester-hill-solutions/auth-d1/dist/api-key.js:42`) | yes |
| Expires | new `expires_at` column (§10.1) | yes; `null` = never |
| Last used | `last_used_at`, written by verification (`vendor/@chester-hill-solutions/auth-d1/dist/api-key.js:66-69`) | yes |
| Key hash | `key_hash` (`migrations/0005_workspace_auth.sql:15`) | **never** |
| Raw key | exists only at mint | **never after the reveal** |

`listApiKeys` returns whole rows, including `key_hash` (`vendor/@chester-hill-solutions/auth-d1/dist/api-key.js:111-116`). The Home module must therefore use an explicit column projection (or map to `KeySummary` and drop the hash) before any value reaches a loader, an action or the page. This is a required test (§12).

### 4.5 Limits

At most **10 active keys** per workspace (`status = 'active'` and not expired). Open decision **O-3**.

## 5. Lifecycle

### 5.1 Mint

1. Flag on, session present, `requireWorkspace(…, 'manage-members')` (§3).
2. Rate limits (§8), checked **before** validation, as the invitation guard does (`services/home/app/routes/workspace-members.tsx:109-118,153-157`).
3. Validate: trimmed name 1-200 (`src/key-operations.ts:14`); for a temporary key, an integer epoch-ms expiry in the future, at least 1 h and at most 30 d away (mirrors `src/key-operations.ts:16-18`).
4. Billing preflight: `SELECT enabled FROM civic_workspace_billing WHERE workspace_id = ?`. Missing or `0` → 403 `workspace-disabled`. This is the same rule as use-time authorization (`src/access.ts:56-62`) and the operator instruction "Issue keys only for an existing workspace with an enabled billing profile" (`docs/V1-OPERATIONS.md:287`). It also guarantees the `workspace` foreign-key target exists (`migrations/0005_workspace_auth.sql:13,28`).
5. Active-count guard: 10 or more → 409 `key-limit`.
6. `createApiKey(db, { workspaceId, name, capabilities: [RETRIEVE_CAPABILITY], createdByUserId: user.id, keyPrefix: kind === 'temporary' ? `sk_temp_${expiresAt}` : 'sk_live' })` (`vendor/@chester-hill-solutions/auth-d1/dist/api-key.d.ts:10-29`). This is the only token generation and hashing in the feature.
7. `UPDATE workspace_api_key SET expires_at = ?, updated_at = ? WHERE id = ? AND workspace_id = ?` for temporary keys: the CHS table declaration has no expiry column (`vendor/@chester-hill-solutions/auth-d1/dist/api-key-sql.d.ts:2`).
8. Insert the audit row(s) (§7) in the same `db.batch()` as step 7 where possible.
9. Return `KeyReveal` (including `rawKey`) from the action and write nothing else.
10. If a step after 6 fails, revoke the just-created key (compensation) and return 503 `unavailable`.

**One-time reveal.** The raw key appears only in the POST response: no loader returns it, no GET returns it, no column stores it, no log records it. Use a fetcher form, not a document POST, so the value never enters browser history (the one-time invitation link follows the same pattern, `services/home/app/routes/workspace-members.tsx:230-246`). The response is `Cache-Control: private, no-store` (`services/home/app-worker.ts:27`; `src/web/auth.server.ts:67`). The page shows it until dismissed; dismissal removes it from the rendered tree, and the next navigation discards the fetcher data.

### 5.2 Revoke

- `revokeApiKey(db, keyId, workspaceId)` (`vendor/@chester-hill-solutions/auth-d1/dist/api-key.d.ts:35`) updates only when id, workspace and `status = 'active'` all match (`vendor/@chester-hill-solutions/auth-d1/dist/api-key.js:77-84`).
- `false` → 404 `not-found`. Unknown id, another workspace's id and an already-revoked id are deliberately indistinguishable.
- `true` → audit row.
- **Immediate:** every request re-reads the row by hash with `status = 'active'`, with no cache in the D1 path (`vendor/@chester-hill-solutions/auth-d1/dist/api-key.js:55-63`); the legacy KV cache is not on this path (`src/spine/api-keys.ts:83-84`).
- Allowed even when the workspace is disabled, so a suspended customer can still clean up.

### 5.3 Rotate (overlap with expiry)

- Available for server keys (`sk_live_`) only. Temporary keys are already bounded: mint a replacement and revoke the old one when ready.
- Mint a replacement (5.1) with the same name and kind, then set the old key's expiry:
  `UPDATE workspace_api_key SET expires_at = ?, updated_at = ? WHERE id = ? AND workspace_id = ? AND status = 'active'`.
- Overlap: default **24 h**, maximum **72 h**, `0` = revoke immediately. The owner chooses at rotation time.
- Audit: a `mint` row for the new key and a `rotate` row for the old one (the old row records the overlap end in the response, not in the audit).
- The overlap is only real because `src/access.ts` enforces `expires_at` (§10.3). Without that check the column would be display-only and the old key would keep working.

### 5.4 Expiry

- Temporary keys are rejected from the raw prefix before hashing (`src/temporary-keys.ts:3-8`; `src/access.ts:39`) with 401 `KEY_INVALID`.
- The stored `expires_at` is a second check for every key, including rotated server keys, in the same query that reads the billing profile (§10.3). An expired row answers 401 `KEY_INVALID`, exactly like a revoked one, so the response does not distinguish the states.
- Expired rows keep `status = 'active'` unless revoked; the listing derives `expired` from `expires_at` so they never look usable.

### 5.5 Disabled or suspended workspace

| Operation | Behaviour |
| --- | --- |
| Mint, rotate | 403 `workspace-disabled` before any key write (`src/access.ts:56-62` rule; `docs/V1-OPERATIONS.md:287`) |
| Use an existing key | 403 `WORKSPACE_DISABLED` (`src/access.ts:60-62`; `src/routes/capabilities.ts:183`) |
| List, revoke | Allowed (read and cleanup) |

Disabling is a billing-row flag, not a key status: keys resume if the workspace is re-enabled.

## 6. UI and API surface

### 6.1 Route

- `services/home/app/routes/workspace-keys.tsx`, registered next to `members` (`services/home/app/routes.ts:24`): `/workspaces/:workspaceId/keys`.
- Nav entry in `workspaceDestinations` (`services/home/app/workspace-copy.ts:34-48`), shown only to `canManageMembers` and only when the flag is on.
- **Rollout flag:** `WORKSPACE_API_KEYS`, exact value `on` (declared in `services/home/app/env.server.ts` like `PARLVU_PREVIEW`, `:31`; comparison pattern `services/home/app/routes/workspace-live-answer.ts:24`). Unset or any other value → 404 from the loader and action, before authentication. It is **off by default in production** and is not set in `services/home/wrangler.jsonc` until rollout.
- Also register `workspace.api_keys` in the gate registry (`services/home/app/gates.ts:7-23,40-56`) so the existing kill switch and per-workspace allowlist (`:80-96`) can stop the feature without a deploy.

### 6.2 UI states

| State | Trigger | Renders |
| --- | --- | --- |
| Hidden | flag off | 404; no nav entry |
| Signed out | no session | redirect to sign-in (`src/web/auth.server.ts:51-69`) |
| Denied | member/viewer | 403 (`forbidden`); no nav entry |
| List | any member of the workspace with permission | key table (§4.4) and a mint button |
| Empty | no keys | explanatory empty state, no table |
| Mint form | mint button | name, kind (server/temporary), expiry for temporary, pending submit |
| Reveal | mint or rotate success | raw key once, copy button, "cannot be shown again" warning, acknowledge |
| Rotate confirm | rotate button | overlap choice (0-72 h), confirm dialog |
| Revoke confirm | revoke button | `AlertDialog` pattern from `services/home/app/routes/workspace-members.tsx:304-324` |
| Rotated | rotate success | reveal plus "the old key expires at …" |
| Error | action error | feedback text per code (`services/home/app/routes/workspace-members.tsx:41-52,194-199`) |
| Limited | 429 | "Too many key changes. Try again in N seconds." |

### 6.3 Internal endpoints

Form-encoded requests to the same route (`fetcher.Form`, as at `services/home/app/routes/workspace-members.tsx:209`); the action answers `data(result, { status, headers })` (`services/home/app/routes/workspace-members.tsx:149-184`).

| Method | Path | `intent` | Request fields | Success result | Status |
| --- | --- | --- | --- | --- | --- |
| GET | `/workspaces/:workspaceId/keys` | - | - | HTML with `KeySummary[]` | 200 |
| POST | `/workspaces/:workspaceId/keys` | `mint` | `name`, `kind` (`server`\|`temporary`), `expiresAt` (epoch ms, temporary only) | `{ outcome: 'minted', key: KeyReveal }` | 200 |
| POST | `/workspaces/:workspaceId/keys` | `revoke` | `keyId` | `{ outcome: 'revoked', keyId }` | 200 |
| POST | `/workspaces/:workspaceId/keys` | `rotate` | `keyId`, `overlapHours` (0-72) | `{ outcome: 'rotated', key: KeyReveal, oldKeyExpiresAt }` | 200 |

Envelope: the existing workspace-route discriminated union (`outcome` or `error`), as at `services/home/app/routes/workspace-members.tsx:83-86`.

```ts
type KeyErrorCode = 'forbidden' | 'not-found' | 'workspace-disabled'
  | 'invalid-name' | 'invalid-expiry' | 'invalid-key' | 'key-limit' | 'limited' | 'unavailable';
type KeyReveal = { id: string; name: string; displayPrefix: string; kind: 'server' | 'temporary';
  capabilities: ['civicsignal.retrieve']; createdAt: number; expiresAt: number | null; rawKey: string };
type KeySummary = { id: string; name: string; displayPrefix: string; kind: 'server' | 'temporary' | 'legacy';
  status: 'active' | 'expired' | 'revoked'; capabilities: string[]; createdAt: number;
  expiresAt: number | null; lastUsedAt: number | null };
```

No API Worker route is added. The public API's contract conventions still apply to the codes and statuses this route reuses (`docs/API-CONTRACT-INVENTORY.md:30-34,49-55`); its shared error envelope is `ErrorEnvelopeSchema` (`src/http.ts:140-160`) and its billing denial body is separate (`docs/API-CONTRACT-INVENTORY.md:206-219`), but the HTML route returns React Router data, not that JSON envelope.

### 6.4 Error codes

| Code | HTTP | Condition | Precedent |
| --- | --- | --- | --- |
| `forbidden` | 403 | role lacks `manage-members` | `src/web/workspace-access.server.ts:17-20,102-104` |
| `not-found` | 404 | not a member; unknown, foreign or revoked key | `src/web/workspace-access.server.ts:95-97`; `vendor/@chester-hill-solutions/auth-d1/dist/api-key.js:81` |
| `workspace-disabled` | 403 | no billing row or `enabled = 0` | `src/access.ts:60-62`; `src/routes/capabilities.ts:183` |
| `invalid-name` | 400 | empty or over 200 characters | `src/key-operations.ts:14` |
| `invalid-expiry` | 400 | not a future integer, or outside 1 h to 30 d | `src/key-operations.ts:16-18` |
| `invalid-key` | 400 | malformed or over-long key id | `src/key-operations.ts:6-9` |
| `key-limit` | 409 | 10 active keys | new; no existing API code |
| `limited` | 429 | rate limit; `Retry-After` | `src/web/auth.server.ts:195-198`; `services/home/app/routes/workspace-members.tsx:114-117` |
| `unavailable` | 503 | D1 or key-store failure | `src/web/workspace-access.server.ts:48-50` |

`KEY_INVALID`, `CAPABILITY_REQUIRED`, `WRONG_KEY_KIND` and `WORKSPACE_MISMATCH` are consumer API codes and are not reused for the management UI; `workspace-disabled` carries the meaning of `WORKSPACE_DISABLED` (`src/routes/capabilities.ts:183`).

### 6.5 Headers and documentation

- `Cache-Control: private, no-store`, `Vary: Cookie` (`services/home/app-worker.ts:27`; `src/web/auth.server.ts:67`). No CORS.
- Build-slice documentation updates: the auth guide says where to get a key (`src/routes/agent-guides.ts:8-25`), the API docs authentication block (`services/home/app/routes/docs.tsx:24`; `services/home/app/api-docs-content.ts:8,130-142`), the key lifecycle in `docs/V1-OPERATIONS.md:285-307`, and the deferral row in `docs/MASTER.md:156`.

## 7. Audit trail

### 7.1 What is recorded

Only successful mutations (`mint`, `revoke`, `rotate`), one row per key acted on:

| Column | Value |
| --- | --- |
| `workspace_id` | The workspace resolved by `requireWorkspace` |
| `key_id` | `wak_…` of the key acted on (for `rotate`, the old key; the replacement has its own `mint` row) |
| `actor_user_id` | The session user id |
| `action` | `mint` / `revoke` / `rotate` |
| `key_kind` | `server` / `temporary` |
| `source_ip` | `CF-Connecting-IP`, or null |
| `created_at` | Epoch ms |

Never recorded: the raw key, the key hash, the token, the session token.

### 7.2 Where

`AUTH_DB`, next to the keys: key issuance and revocation SQL must target the authoritative auth store (`docs/CORPUS-ROLLBACK.md:36-41`) and survive corpus switches. Applied explicitly like every `AUTH_DB` migration (`docs/V1-OPERATIONS.md:247-249`).

```sql
CREATE TABLE IF NOT EXISTS workspace_key_audit (
  id TEXT PRIMARY KEY NOT NULL,
  workspace_id TEXT NOT NULL,
  key_id TEXT NOT NULL,
  actor_user_id TEXT NOT NULL,
  action TEXT NOT NULL CHECK (action IN ('mint', 'revoke', 'rotate')),
  key_kind TEXT NOT NULL CHECK (key_kind IN ('server', 'temporary')),
  source_ip TEXT,
  created_at INTEGER NOT NULL
);
CREATE INDEX IF NOT EXISTS workspace_key_audit_workspace_idx
  ON workspace_key_audit(workspace_id, created_at DESC);
```

No foreign keys: `user` lives in the other database (`services/home/auth-migrations/0001_browser_auth.sql:2-10`), and the audit is a record, not a child of the key row.

### 7.3 Retention and visibility

- Retention: **180 days** (open decision **O-5**), pruned opportunistically on each write, following the counter-prune pattern in `src/web/auth.server.ts:190-194`. No cron.
- Customer view: the last 20 events on the keys page, visible to owner/admin only (the same gate as §3), with time, actor name, action, key name/prefix and IP. Actor names are resolved from `APP_AUTH_DB` with `listMembers` (`src/web/workspace-access.server.ts:108-118`); a departed member shows as their user id.
- Operator-script actions are not audited here because they bypass Home; `docs/V1-OPERATIONS.md` should state that.

## 8. Abuse limits

Implemented with the existing fixed-window counters: `consumeRateLimit` on Home's `APP_AUTH_DB` with the `auth_rate_limit` table (`src/web/auth.server.ts:183-199`; `services/home/auth-migrations/0014_workspace_invitation.sql:25-33`). Counter keys are opaque digests from `rateLimitKey`, so raw user and workspace ids never reach D1 (`src/web/auth.server.ts:172-176`).

| Action | Bucket | Key | Limit | Window |
| --- | --- | --- | --- | --- |
| Mint, rotate | `workspace-key-mint-actor` | `rateLimitKey('key-mint-actor', userId)` | 5 | 1 h |
| Mint, rotate | `workspace-key-mint-workspace` | `rateLimitKey('key-mint-workspace', workspaceId)` | 10 | 24 h |
| Revoke | `workspace-key-revoke-actor` | `rateLimitKey('key-revoke-actor', userId)` | 30 | 1 h |
| Active keys | - | `count(*)` in `workspace_api_key` | 10 | - |

- A blocked request returns 429 `limited` with `Retry-After` (`src/web/auth.server.ts:201-211`; `services/home/app/routes/workspace-members.tsx:114-117`).
- **Failure backoff:** every attempt counts, including rejected ones; the next window starts fresh, so there is no permanent lockout (`src/web/auth.server.ts:178-198`).
- **Minting storm:** the per-workspace daily cap, the active-key cap, the audit trail, the gate kill switch and the rollout flag are independent controls.
- The active-key guard is a pre-check plus a post-insert count check: if two concurrent requests both pass the pre-check, the later row is revoked and the request answers `key-limit`. The rate limit bounds the race window.

## 9. Threat model

### 9.1 Leaked key

- *Scenario:* a customer's server key leaks from config or a log.
- *Mitigation:* only a SHA-256 hash is stored (`vendor/@chester-hill-solutions/auth-d1/dist/api-key.js:37`; `src/key-operations.ts:22`). The holder gets retrieval only (`src/access.ts:10,52-55`) and cannot mint, list or revoke, because §6 is session-only (`services/home/app/workspace.server.ts:22-27`). Spend is bounded by the workspace fuse (`src/metering.ts:116-146`; `src/access.ts:56-71`). Revocation applies on the next request (`vendor/@chester-hill-solutions/auth-d1/dist/api-key.js:55-63`), and `last_used_at` shows use (`:66-69`).
- *Residual:* the key spends the workspace allowance until revoked. There is no per-key fuse in this slice.

### 9.2 Minting storm

- *Scenario:* a stolen owner session or a script mints keys in a loop.
- *Mitigation:* §8 limits, the 10-key cap, the audit trail, the gate kill switch and the rollout flag.
- *Residual:* a stolen owner session can reach the cap. There is no email alert because there is no email provider (`src/web/auth.server.ts:21-26`); the audit list is the detection path.

### 9.3 Cross-workspace misuse

- *Scenario:* a session, key id or form value from workspace A is used to mint or revoke in workspace B.
- *Mitigation:* the URL workspace is checked against membership (`src/web/workspace-access.server.ts:95-97`); a non-member gets 404. No form field carries a workspace id. Every statement binds the resolved workspace, and revocation is scoped by id **and** workspace (`vendor/@chester-hill-solutions/auth-d1/dist/api-key.js:81`; `src/key-operations.ts:32`). The billing preflight joins the same workspace.
- *Residual:* a user who belongs to both A and B can act in each. That is intended.

### 9.4 Key enumeration

- *Scenario:* guessing key ids or prefixes to learn what exists.
- *Mitigation:* no unauthenticated surface exists; listing is scoped to a workspace the caller belongs to. Key ids are `wak_` + a random UUID (`vendor/@chester-hill-solutions/auth-d1/dist/api-key.js:17-19`). Unknown, foreign and revoked ids all answer the same 404 (`vendor/@chester-hill-solutions/auth-d1/dist/api-key.js:81-84`). The 16-character display prefix is a hint shown only to workspace members and is not accepted for authentication; the verifier requires the full key's hash (`vendor/@chester-hill-solutions/auth-d1/dist/api-key.js:58-63`), looked up on a unique index (`migrations/0005_workspace_auth.sql:15`).
- *Residual:* a member can enumerate their own workspace's keys. That is the feature.

### 9.5 Disabled or suspended workspace

- *Scenario:* a suspended workspace mints or uses keys.
- *Mitigation:* mint and rotate check the billing row first (`src/access.ts:56-62` rule; `docs/V1-OPERATIONS.md:287`). Use answers 403 `WORKSPACE_DISABLED` (`src/access.ts:60-62`). List and revoke still work.
- *Residual:* keys stay active in D1 and resume if the workspace is re-enabled. That is a billing-state model, not a key-state model.

### 9.6 Billing attachment

- *Scenario:* usage from a minted key lands on another ledger or escapes the workspace allowance.
- *Mitigation:* keys carry no customer id. The request identity is `actor.workspaceId` → `customer.id` (`src/access.ts:63-71`), the billing package's customer is exactly that workspace-shaped id (`vendor/@chester-hill-solutions/api-billing/dist/types.d.ts:17-37`), and the ledger object is `customer:<workspace id>` (`docs/V1-OPERATIONS.md:21-24`; `docs/CORPUS-ROLLBACK.md:36-39`). A minted key is indistinguishable from an operator key at use time. This feature writes no ledger entries.
- *Residual:* all keys share one allowance (`docs/V1-OPERATIONS.md:24`), so one leaked key can exhaust it for the workspace. That is the existing model.

### 9.7 Plaintext leakage

- *Scenario:* the raw key reaches logs, D1, a response after the reveal, an error message, or browser history.
- *Mitigation:* the only raw value comes from CHS `createApiKey`, documented "return once to the caller; never store or log it" (`vendor/@chester-hill-solutions/auth-d1/dist/api-key.d.ts:20-24`). The action returns it and nothing else; no loader returns it. A fetcher form keeps it out of history (`services/home/app/routes/workspace-members.tsx:230-246`). Responses are no-store (`services/home/app-worker.ts:27`). D1 stores the hash (`vendor/@chester-hill-solutions/auth-d1/dist/api-key.js:37`). Listing uses an explicit projection that excludes `key_hash` (`vendor/@chester-hill-solutions/auth-d1/dist/api-key.js:111-116` returns it, so the projection is mandatory). The audit stores neither. The UI renders it once and drops it on dismiss.
- *Residual:* the raw key is in the POST response body and in client memory by necessity, readable by devtools. That is the same exposure as the operator script's stdout (`scripts/mint-key.ts:28-29`).
- *Build rule:* never log request headers, action data or key rows. Tested (§12).

### 9.8 Operator-script coexistence

- *Scenario:* the operator script and self-serve disagree about format or collide.
- *Mitigation:* same table and formats (`src/key-operations.ts:19-26` vs `vendor/@chester-hill-solutions/auth-d1/dist/api-key.js:28-44`), with a unique `key_hash` (`migrations/0005_workspace_auth.sql:15`). `expires_at` is nullable, so the script's column list still inserts (`src/key-operations.ts:24-26`). The script stays preparation-only (`scripts/mint-key.ts:2`).
- *Residual:* operator mints are unaudited and outside §8 (intended: a trusted operator). The script cannot set a rotation overlap because it cannot update the old key's expiry; an operator can still revoke.

## 10. Migration and compatibility

### 10.1 Schema (AUTH_DB)

`migrations/0019_workspace_key_lifecycle.sql`, applied explicitly to `AUTH_DB` (the `docs/V1-OPERATIONS.md:247-249` pattern):

```sql
-- Nullable: existing rows keep no recorded expiry.
ALTER TABLE workspace_api_key ADD COLUMN expires_at INTEGER;
CREATE INDEX IF NOT EXISTS workspace_api_key_expiry_idx
  ON workspace_api_key(expires_at) WHERE expires_at IS NOT NULL;
-- plus workspace_key_audit from §7.2
```

### 10.2 Home binding

Add to `services/home/wrangler.jsonc`:

```jsonc
{ "binding": "API_AUTH_DB", "database_name": "civicsignal-api-auth",
  "database_id": "e86875e3-77cb-473f-b4a1-8d37c77edafd" }
```

The id is the API's `AUTH_DB` (`wrangler.jsonc:34`). No `migrations_dir`: migrations are applied explicitly.

### 10.3 Expiry enforcement in the API

In `src/access.ts`, replace the billing read (`src/access.ts:56-59`) with one joined read, so there is no extra round trip:

```sql
SELECT b.plan, b.fuse_limit, b.fuse_soft_warn, b.stripe_customer_id, b.enabled, k.expires_at
FROM workspace_api_key k
LEFT JOIN civic_workspace_billing b ON b.workspace_id = k.workspace_id
WHERE k.id = ? AND k.workspace_id = ?
```

Then:

- no row → 401 `KEY_INVALID` (the key vanished after verification);
- `b.plan` null or `enabled = 0` → 403 `WORKSPACE_DISABLED` (unchanged meaning, `src/access.ts:60-62`);
- `expires_at IS NOT NULL AND expires_at <= Date.now()` → 401 `KEY_INVALID`;
- otherwise build the same `MeteredCustomer` as today (`src/access.ts:63-71`).

Note: `verifyApiKey` has already touched `last_used_at` before this check (`vendor/@chester-hill-solutions/auth-d1/dist/api-key.js:66-69`), so a rejected expired key still updates that field. Accepted.

### 10.4 Existing keys

- Existing rows have `expires_at = NULL` and behave exactly as today: status and hash verification are unchanged (`vendor/@chester-hill-solutions/auth-d1/dist/api-key.js:55-63`).
- Legacy temporary keys keep the prefix check (`src/temporary-keys.ts:3-8`). Their expiry cannot be backfilled: only the hash is stored (`migrations/0005_workspace_auth.sql:15`), so the UI shows it as unknown until the key is revoked or replaced.
- No key is re-issued, and no status changes.

### 10.5 Operator script remains supported

`scripts/mint-key.ts` is unchanged and keeps working: its INSERT omits `expires_at` (`src/key-operations.ts:24-26`), which defaults to NULL. `docs/V1-OPERATIONS.md:285-307` stays valid; the build slice adds a note that self-serve exists and that operator actions are not in the customer audit. Rotation overlap is not available to the script (it cannot update the old key's expiry), but mint and revoke are.

### 10.6 No plaintext migration

There is nothing to migrate: existing rows hold hashes. Raw keys are never exported, imported or re-hashed. The operator's "check an existing key" step (`docs/V1-OPERATIONS.md:280-283`) still requires the customer-held raw key and is unchanged.

### 10.7 Prerequisites and preflight

- **Workspace identity parity.** Home resolves workspaces from `APP_AUTH_DB` (`civicsignal-app-auth`, `services/home/wrangler.jsonc:26-30`), while keys and billing live in `AUTH_DB` (`civicsignal-api-auth`, `wrangler.jsonc:34`). The design assumes the same workspace ids exist in both, as `docs/V1-OPERATIONS.md:23` describes ("The CHS workspace ID equals the former customer ID"). Preflight for each workspace: a `civic_workspace_billing` row exists in `AUTH_DB`. If not, mint answers `workspace-disabled` and no foreign-key error is exposed. Record parity as a release check.
- The migration is applied to `AUTH_DB` before the flag is turned on.
- The CHS `auth-d1` version is pinned (`vendor/@chester-hill-solutions`); if upstream later adds its own expiry column, reconcile rather than fork (`house-rules`).

### 10.8 Rollback

Set `WORKSPACE_API_KEYS` off: the route answers 404 and nothing else changes. Tables and `expires_at` values remain, and §10.3 keeps enforcing them. If the §10.3 check itself must be rolled back, revoke any rotated key whose overlap is still pending first; otherwise its expiry would stop being enforced.

## 11. Open decisions

| ID | Decision | Recommendation | Trade-off |
| --- | --- | --- | --- |
| O-1 | Where issuance runs: Home binds the key store (§2.4) vs an API endpoint with a Home→API assertion | Home binds the key store | Fewest moving parts and no new auth protocol; Home gains write access to the key store, inside the trust domain it already has |
| O-2 | Permission: reuse `manage-members` vs a dedicated `workspace.keys.manage` | Reuse `manage-members` for the first slice | Zero new auth schema; key management cannot be delegated separately from member management |
| O-3 | Max active keys per workspace | 10 | Enough for prod/staging/CI/rotation; a lower cap frustrates, a higher one weakens the blast-radius bound |
| O-4 | Rotation overlap | Default 24 h, max 72 h | A day covers most redeploys; a longer window keeps an old secret alive |
| O-5 | Audit retention | 180 days | Enough for incident review; longer retains actor IPs and ids |
| O-6 | Source IP in the audit | Store `CF-Connecting-IP` | Useful for investigations; personal data, hence bounded retention |
| O-7 | Temporary key maximum lifetime | 30 days | Long enough for a pilot; shorter forces churn |
| O-8 | Rollout flag: `WORKSPACE_API_KEYS` env plus the gate key vs the gate registry alone | Env flag plus `workspace.api_keys` | Two controls (deploy-time and per-workspace); a single gate would be simpler but couples rollout to plan config |

## 12. Test plan for the build slice

Each bullet maps to a required proof. Test files follow the existing fixtures: `test/helpers/d1.ts` (`testD1`) and the Home auth schema reader used in `test/invitations.test.ts:15-30`.

- **Role gate:** owner and admin can load and mint; member and viewer get `forbidden` (403); a non-member gets `not-found` (404); the nav entry is absent without `canManageMembers` (extend `test/workspace-navigation.test.ts`). Fixtures mirror `test/workspace-membership.test.ts:7-11`.
- **Scope enforcement:** a minted row has `capabilities = ["civicsignal.retrieve"]`; `authenticateRequest` accepts it; no key-management route accepts a Bearer key (assert the route requires a session and ignores `Authorization`).
- **Immediate revocation:** revoke, then authenticate the raw key → 401 `KEY_INVALID` (extend the `test/access.test.ts:38-47` pattern); the revoked row is not listed as active.
- **Cross-workspace rejection:** an owner of A posts `workspaceId = B` → 404, no key row, no audit row; revoking B's key id from A → 404 and B's key still authenticates.
- **Expiry and rotation:** a temporary key is rejected at its deadline (existing `test/key-operations.test.ts:7-27`); a rotated old key still authenticates before the overlap end and gets 401 after it; `expires_at` is enforced by `authenticateRequest` even when the prefix check would pass.
- **Rate limits:** the sixth mint in an hour → 429 with `Retry-After`; the daily workspace cap; the revoke cap; a rejected attempt still counts.
- **Max keys:** the eleventh active key → 409 `key-limit`, and no extra active row remains.
- **No plaintext in logs, D1 or UI:** the stored row has a 64-hex hash and no raw key; the audit row has no key material; the list payload has neither `keyHash` nor `rawKey`; a console spy records nothing during mint/revoke; the page after dismissal contains no raw key.
- **Billing attachment:** usage from a minted key increments the same `customer:<workspace id>` ledger (the `InMemoryUsageLedger` pattern in `test/access.test.ts:48-64`).
- **Disabled workspace:** mint and rotate → 403 `workspace-disabled`; retrieval with an existing key → 403 `WORKSPACE_DISABLED`; revoke still succeeds.
- **Operator script still works:** run `scripts/mint-key.ts`, apply the SQL, authenticate; revoke with the script and authenticate → 401; a self-serve key and a script key coexist in one workspace.
- **Flag off:** the loader and action return 404 and the key store is not read.
- **CHS only:** key issuance imports `createApiKey`/`revokeApiKey` from `@chester-hill-solutions/auth-d1` and defines no hashing or token generation of its own.