# External sign-in for invited members

**Status:** design packet, 2026-12-07. Decides the shape of Phase 2; it implements nothing. Phase 2 lands behind `APP_PASSWORD_AUTH` after this document merges.

## 1. Problem and scope

Production sign-in is Google Workspace only, restricted to the staff domain. `socialProviders.google.hd` and `databaseHooks.user.create.before` in `src/web/auth.server.ts` admit staff-domain identities, and `requireStaffSession` additionally requires a Google `account` row. `APP_PASSWORD_AUTH` is off in production, so `services/home/app/routes/sign-in.tsx` renders no email form and `participantPending` in `services/home/app/sign-in-copy.ts` says external participant sign-in is unavailable. A member outside the staff domain cannot enter a workspace.

"Real external path" means: an invited person can accept an invitation, establish a credential, sign in, and reach only the workspace they were invited to - without an operator hand-creating their account and without a public registration surface.

In scope: invite-only account creation, invite redemption, password reset, rate limits, external session policy, membership/role binding, EN/FR copy.

Out of scope: self-signup or any public registration route; changes to staff Google sign-in; choosing an email provider (open decision); magic link unless the user asks for it.

## 2. Threat model and abuse cases

Assets: invite tokens, reset tokens, session cookies, workspace membership. Existing controls are better-auth cookies (`cookiePrefix: 'civicsignal'`, HttpOnly/Secure), `trustedOrigins: [origin]`, `accountLinking` disabled, `encryptOAuthTokens: true`, and the permission checks in `src/web/workspace-access.server.ts`.

| Abuse case | Impact | Mitigation |
| --- | --- | --- |
| Invite token theft (forwarded mail, shared link, mailbox compromise) | Attacker joins the workspace as the invitee | Single use, 7-day default TTL, hash-only storage, cancel/resend rotates, redemption requires a signed-in verified session matching the invite email, role comes from the invite row |
| Invite-link leakage (Referer, proxy or server logs, browser history, screenshots, chat forwarding) | Anyone who sees the URL can redeem the invite | `Referrer-Policy: no-referrer` (or a redirect page), never log the raw token or full URL, short TTL, single use, rotate on resend, prefer POST for redemption |
| CSRF on invite redemption | A third-party site triggers the redeem action with the victim's session | Same-origin check (already in `createAppAuth`), POST-only action, no state change on GET |
| Invite replay | Rejoin after removal, or duplicate membership | Compare-and-set `pending -> accepted`; an accepted invite is only recoverable by the same user; a re-invite is a new row |
| Expired invite honored | Late join with a stale link | Expiry is checked before the CAS and again in its WHERE clause; expired status returns 410 |
| Email mismatch redemption | Attacker with their own account redeems the victim's link | `verifiedEmail` is read from the session, never the form, and must equal the normalized invite email (403 otherwise) |
| Email enumeration | Learning who has an account | Invite creation accepts any valid email without a lookup; reset returns the same message for unknown emails; sign-in errors stay generic |
| Credential stuffing | Account takeover from reused or breached passwords | Rate limits (section 7), Turnstile after repeated failures, minimum password length, optional breached-password check, revocable sessions |
| Password reset poisoning | Victim follows a reset link to an attacker host, or Host-header injection | Reset URL is built from the configured `baseURL` (`APP_ORIGIN`), origin checks and `trustedOrigins` apply, sender domain gets DMARC, no password is ever emailed |
| Session fixation / theft | Stolen cookie impersonates the member | better-auth issues a fresh token at sign-in; HttpOnly/Secure cookie; 8 h absolute with no refresh; `revokeSessionsOnPasswordReset`; `revokeOtherSessions` on password change; `cf-connecting-ip` recorded |
| Workspace hopping / cross-tenant access | Reading another workspace | Every workspace route resolves membership through `requireWorkspace`; redemption uses `invitation.workspace_id`, never a request field; membership is unique per workspace/user |
| Role escalation via invite | Invitee joins as owner/admin | Issuer must pass `requireWorkspace(actor,'manage-members')` and `subordinateRole` first; CHS `createInvitation` does not check rank itself, so the app must; redemption copies the role from the invitation row |
| Stale invite after membership removal | Removed member rejoins with an old pending invite | Cancel pending invites on removal; access fails on the next request because the membership row is gone; optionally revoke the user's sessions |
| Shared or forwarded magic link (if chosen) | Bearer link is the account until expiry | Single use, short TTL, bind to email and browser; one reason magic link is not recommended now |
| Phishing of reset mail | Password harvested by a lookalike sender or link | One sender identity and canonical origin, DMARC, no password request in email, warning copy |
| Invite spam / mailbox flooding | Abuse of managers or the mail provider | Only managers can invite; per-workspace and per-manager rate limits; one pending invite per workspace/email |

## 3. Method recommendation

| Option | Cost | What it buys / risk |
| --- | --- | --- |
| **A. Invite-only email + password** on the existing better-auth path with `disableSignUp: true`, plus invite and reset | Password storage and reset flow; email delivery or copyable links; credential-stuffing exposure | Reuses `beginEmailSignIn` and the CHS invitation API; works without email delivery if the inviter shares the link; the user already approved password auth for the cohort |
| **B. Magic link** | New better-auth plugin; email delivery is mandatory; link forwarding is a bearer-token risk | No password to store or reset; lower credential risk, higher delivery dependency |
| **C. Operator-provisioned password accounts** (status quo) | Manual account per participant; no invite, reset or membership binding; does not scale | Already wired on staging (`APP_PASSWORD_AUTH=on`, PR 109) but is not a real external path |

**Recommendation: A.** It is the only option that reaches a self-service external member and still works today without an email provider (the inviter can hand over the one-time link), and it reuses the existing email/password route and the CHS invitation API instead of adding a new method.

What would change it: if storing passwords is unacceptable, or email delivery is reliable and links can be short-lived, B wins. If the cohort stays tiny and short-lived and manual provisioning is acceptable, C is cheapest but leaves nothing durable behind.

## 4. Invite flow

- **Who can invite:** a workspace owner/admin who passes `requireWorkspace(actor,'manage-members')` in `src/web/workspace-access.server.ts`. The `workspace.members.manage` feature is seeded to owner/admin in `0002_workspace_membership.sql`. The issuer chooses a role through `subordinateRole`, which already refuses a role at or above the manager's rank.
- **Token handling:** `createInvitation` in CHS auth-d1 generates an opaque token, stores only its SHA-256 hash (`tokenHash`), and returns `rawToken` once. The app shows or sends it once and never persists or logs it; the link page sends `Referrer-Policy: no-referrer` and the raw token never appears in logs. The default TTL is 7 days. `resendInvitation` rotates the token and expiry (the old link dies), `cancelInvitation` marks it canceled, and a new invite for the same workspace/email supersedes the pending one (partial unique index in `WORKSPACE_INVITATION_DDL`).
- **Redemption:** the invitee must be signed in with a verified email. The app calls `redeemInvitation` with `invitationId`, `rawToken`, `userId`, and `verifiedEmail` taken from the session. The package checks the token hash, email equality, pending status and expiry, CASes `pending -> accepted`, then inserts `workspace_member` with the invitation's role and `invited_by`. `InviteError` defaults to 400; the app should map its codes to 403, 410 and 409 for correct copy and HTTP semantics. Redemption is a POST action with the same-origin check from `createAppAuth`, never a GET that changes state.
- **No account yet:** sign-up-on-invite is the only account creation path. It cannot be "invite after account creation", because a new external person has no self-signup route. `emailAndPassword.disableSignUp` is `true` and better-auth rejects `signUpEmail` even when called server-side, so this needs a package-level helper in `@chester-hill-solutions/auth-d1` (validate invite, create `user` + credential `account`, set `email_verified`, then redeem) rather than a fork of better-auth internals in CivicSignal. The public sign-up endpoint stays disabled.
- **Email verification:** the token proves control of the address only when it was delivered by email. With a copyable link, the inviter is asserting the identity out of band. Recommended: mark `email_verified` at acceptance because the token was minted for that address and only the inviter can hand it out; if the user wants stronger proof, require a reset round trip before first sign-in (open decision 6).

## 5. Reset flow

- **Path:** better-auth `requestPasswordReset` (`/forget-password`) and `resetPassword` (`/reset-password`). `sendResetPassword` must be configured in `createAppAuth`; today it is not, and better-auth returns `RESET_PASSWORD_DISABLED` (400) instead of sending anything. The sign-in route has no forgot-password link yet.
- **Token:** stored in the existing `verification` table as `reset-password:<token>` with the user id as value and a TTL (`resetPasswordTokenExpiresIn`, default 3600 s). Single use: the row is consumed in the same operation that changes the password.
- **Session revocation:** set `emailAndPassword.revokeSessionsOnPasswordReset: true` so all sessions for the account are deleted; also call `revokeOtherSessions` after a signed-in password change.
- **Account scope:** only accounts with a credential (`account.password`) should receive a reset. A staff Google-only account must not gain a password through reset, even though `requireStaffSession` would still deny admin without a Google account row.
- **Enumeration and limits:** generic response ("If this email exists..."), per-email and per-IP limits (section 7), no account-existence signal in the UI.
- **Until email delivery exists:** an operator can mint a one-time reset link through the same better-auth API and hand it over, or set a temporary password out of band. Neither is self-service.

## 6. Session lifetime and refresh

- **Current:** `session: { expiresIn: 8 * 60 * 60, disableSessionRefresh: true }` in `src/web/auth.server.ts`: absolute expiry, no sliding refresh. `services/home/app/session-expiry.tsx` warns 30 minutes before (`SESSION_WARNING_WINDOW_MS`) and links to `/sign-in?continue=...`.
- **External members:** V5.3 sessions are 75 and 45 minutes, so 8 h is ample for the pilot. Recommendation: keep 8 h absolute with no refresh for Phase 2; it bounds a stolen cookie and reuses the tested warning. If external use becomes all-day, raise the absolute window (for example 12 h) rather than enabling refresh; refresh re-opens the stolen-session window and was deliberately disabled.
- **Idle vs absolute:** the `session` table has `expires_at` only, with no idle timer, so an idle timeout would be new machinery. Not recommended now.
- **Drafts:** saved setup drafts live in D1 (`workspace.drafts`, policy-setup tables), so a session ending loses only unsaved form input. The warning tells the user to sign in again and the continue URL returns them to the page. Add an autosave or a save nudge before the warning if pilot feedback shows loss.

## 7. Rate limiting and lockout

- better-auth's built-in limiter is enabled in production by default (10 s window, max 100) and defaults to per-isolate memory storage (`node_modules/better-auth/dist/context/create-context.mjs`). On Workers that is best-effort: requests land on different isolates. Database storage needs a `rateLimit` model in the adapter schema, which the CHS `authSchema` does not have today.
- **Recommended layering:** (1) app-level D1 counters for auth endpoints, durable across isolates; (2) the built-in limiter as a cheap per-isolate first line; (3) a Cloudflare WAF rate-limit rule for volumetric credential stuffing, owned by the operator.
- **Proposed starting thresholds** (tune with evidence): sign-in 5 per 15 min per email+IP and 20 per 15 min per IP; reset 3 per hour per email and 10 per hour per IP; invite redeem 10 per hour per IP and 5 per hour per token; invite create 20 per hour per manager and 50 per day per workspace.
- **Lockout:** return 429 with `Retry-After`; no permanent account lock, because locking by email alone is a denial-of-service vector. After repeated failures require Turnstile (better-auth captcha plugin) or a short cooldown. Recovery is automatic when the window passes, or by password reset; operators can revoke sessions or membership.

## 8. Staff path unchanged

Not touched: the Google provider configuration (`hd`, `prompt`, `mapProfileToUser`), `requireStaffSession` and its Google-account gate, `/admin` authorization, and staff sign-in copy. Password and invite accounts can never satisfy `requireStaffSession` because it requires a Google `account` row.

One existing subtlety Phase 2 should fix: the create hook is `isStaff(user, staffDomain) || passwordAuth`, so turning the flag on also admits non-staff Google identities; `hd` is only a hint. The hook should admit staff or an invite-backed signup only, keeping Google staff-only regardless of the flag.

## 9. Membership and role binding

- On redemption the package inserts `workspace_member(id, workspace_id, user_id, role_id, invited_by)` from the invitation row. The role is `workspace_invitation.role_id`, set by the issuer only after `subordinateRole`.
- `workspace-access.server.ts` is reused, not duplicated: invite issuing calls `requireWorkspace(...,'manage-members')`; the existing `addMember` path stays for people who already have verified accounts; the invite path should extend that membership writer rather than sit beside it as a second one.
- **Removed member:** `removeMember` deletes the row and the next request fails `requireWorkspace` (404) even while the session cookie is valid. Pending invites for that email should be canceled in the same action; session revocation is optional.
- **Multiple workspaces:** a user can hold several memberships, one per invite. Access is always resolved per `workspaceId`, never from the invite alone.

## 10. Email delivery

There is no email binding in any wrangler config (`services/home/wrangler.jsonc` and the repo's other wrangler files were checked) and no sender code. Invite and reset email cannot be sent today.

Needed: a sender identity (for example `no-reply@<domain>`), a provider and binding/API key, domain authentication (SPF, DKIM, DMARC), EN/FR templates, bounce and complaint handling, and idempotent sends. Provider and domain are a user decision (open decision 1).

What can ship without it: the inviter sees the one-time copyable invite link, and reset can be operator-issued. Magic link cannot ship at all without email. No secrets in the repo; the provider credential is a deploy-time secret.

## 11. Migrations

- `workspace_invitation` from `WORKSPACE_INVITATION_DDL` (CHS auth-d1) as the next migration in `services/home/auth-migrations/` (`0014_workspace_invitation.sql`; renumber if another migration lands first). It references `workspace`; the partial unique index keeps one pending invite per workspace/email.
- If D1 rate-limit counters are adopted: one small table, for example `auth_rate_limit(bucket, key, window_start, count, PRIMARY KEY(bucket, key, window_start))` plus an index. Alternatively extend `authSchema` in auth-d1 with better-auth's `rateLimit` model if the package should own it.
- No new account or session tables: `user`, `account` (with `password`), `session` and `verification` in `0001_browser_auth.sql` already cover credential accounts and reset tokens.
- `workspace_member` in `0002_workspace_membership.sql` is the binding target; no change needed.

## 12. Copy and UX

| State | Behaviour and copy intent (EN / FR) |
| --- | --- |
| Invite landing, valid | "You've been invited to <workspace>" / « Vous êtes invité·e dans <workspace> »; sign in or set a password. Never a "create account" CTA |
| Invite accepted | "You've joined <workspace>" / « Vous avez rejoint <workspace> », then the workspace |
| Wrong email | "This invitation is for <email>. Sign in with that address." / « Cette invitation est pour <email>. Connectez-vous avec cette adresse. » plus sign-out |
| Expired, canceled or superseded | "This invitation is no longer valid. Ask a workspace admin for a new one." / « Cette invitation n'est plus valide. Demandez-en une nouvelle à un administrateur. » |
| Reset sent | "If an account exists, we sent a reset link." / « Si un compte existe, nous avons envoyé un lien de réinitialisation. » |
| Reset done | "Password updated. Sign in." / « Mot de passe mis à jour. Connectez-vous. » (all sessions were revoked) |
| Rate limited | "Too many attempts. Try again in N minutes." / « Trop de tentatives. Réessayez dans N minutes. » |
| Invite pending (inviter) | List with resend and cancel; the raw link is shown once |

Constraints: EN/FR through the `sign-in-copy.ts` pattern; 320px layout and 44px touch targets (the house target recorded in the work log); the sign-in surface classifier (`signInSurface` in `services/home/app/sign-in-copy.ts`, tests in `test/sign-in-copy.test.ts`) should classify invite and reset targets as `workspace` when `continue` is a workspace path; `participantPending` copy changes when the path ships.

## 13. Tests

Unit: invite and reset copy/state mapping EN/FR; surface classification for invite/reset paths; only the token hash is stored; invite expiry, cancel, supersede and resend rotation; the role-rank check runs before `createInvitation`; generic reset response.

Miniflare/D1 integration (the `CIVICSIGNAL_WORKERD_TESTS=1` pattern in `test/web-auth.test.ts`):

- no-self-signup: `/api/auth/sign-up/email` returns 400 `EMAIL_PASSWORD_SIGN_UP_DISABLED` even with `APP_PASSWORD_AUTH=on`;
- invite redemption: matching email succeeds and creates membership with the invite role; wrong email 403; expired 410; canceled and replayed refused (mapped to 409); token from another invite 403;
- sign-up-on-invite creates exactly one user and one credential account, and no user is created without a valid token;
- reset: single use, TTL, session revocation, unknown-email response is indistinguishable;
- rate limit returns 429 and recovers after the window;
- a removed member loses workspace access while the session remains valid;
- staff regression: the staff Google flow and `requireStaffSession` are unchanged, and an external account never gets staff access.

## 14. Open decisions

1. **Email provider and sender domain.** Recommend Cloudflare Email Service if it is available in the account, otherwise a transactional provider; sender `no-reply@` on a CivicSignal domain; the user owns the domain and DNS decision.
2. **Invite expiry.** Recommend the package default of 7 days; 48 hours for high-sensitivity workspaces.
3. **Lockout policy.** Recommend time-boxed 429s plus Turnstile after five failures; no permanent lockout.
4. **External session policy.** Recommend keeping 8 h absolute with no refresh for the pilot; revisit with evidence.
5. **Magic link yes/no.** Recommend no for Phase 2; the invite/password path is sufficient and magic link strictly needs email delivery.
6. **How `email_verified` is established when the link is shared rather than emailed.** Recommend accepting the inviter's out-of-band assertion for the pilot, and requiring a reset round trip before sensitive actions once email delivery exists.

## Sources

- `src/web/auth.server.ts`; `src/web/workspace-access.server.ts`; `services/home/app/workspace.server.ts`; `services/home/app/middleware.server.ts`; `services/home/app/session-expiry.tsx`
- `services/home/app/routes/sign-in.tsx`; `services/home/app/sign-in-copy.ts`; `services/home/app/routes/workspace-members.tsx`
- `services/home/auth-migrations/0001_browser_auth.sql`, `0002_workspace_membership.sql`; `services/home/wrangler.jsonc`
- `vendor/@chester-hill-solutions/auth-d1/dist/invitation.{d.ts,js}`, `invitation-schema.d.ts`, `invitation-sql.js`, `workspace-access.d.ts`, `workspace-feature-access.d.ts`
- `docs/decisions/2026-12-07-V5.3-session-scheduling.md`; `docs/decisions/2026-12-07-D-06-audience.md`; `docs/RECONCILED-PLAN.md` (V5.3 auth decision, password-auth decision); `docs/product/procurement/V53-RECRUITMENT-DRAFT.md` section 4; `CONTEXT.md`
- better-auth 1.7.29 sources in `node_modules/better-auth/dist` (rate limiter, password routes, sign-up)
