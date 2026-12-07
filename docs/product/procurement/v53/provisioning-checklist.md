# V5.3 provisioning checklist - DRAFT

**Status:** draft operator checklist, 2026-12-07.
**Owner:** EM coordinates; the operator executes; the PM owns the gate; the user authorizes.
**Account-creation procedure:** `docs/evidence/2026-12-07/staging-password-auth.md` is authoritative. This checklist tracks it and does not replace it.
**No account, workspace or credential exists yet.** No firm has been contacted.

## 0. Roles and authority

| Role | Can do | Cannot do |
|---|---|---|
| User | Authorize external access; approve firms, seats and consent terms | - |
| PM | Own the V5.3 gate; verify evidence | Provision without the user's authorization |
| EM | Coordinate the worker and the session schedule | Change production |
| Operator | Execute this checklist; hold credentials temporarily | Contact firms; deploy to production |
| Session lead | Run sessions; verify the checks | Hold the mapping key if the operator holds it too |

Rule: the person who creates an account does not also approve the user's external-access authorization.
Where a second person is available, the session lead verifies the operator's checks.

## 1. Gates - no account before every box is checked

- [ ] **G1. First fresh hosted receipt exists.**
  - The receipt at `procurement/freshness/<ET-date>.json` in `civicsignal-stage-weekly` has `state: fresh`, `ageHours` at or below 36, and `lane: hosted-worker`.
  - Record the R2 key and SHA-256 in the session log.
  - A missing receipt is not fresh. A `stale` or `failed` receipt blocks the session.
- [ ] **G2. Appendix A chain set is frozen.**
  - Five tasks, one real chain each, from FIN-13/14/15.
  - Each chain is verified against CanadaBuys the morning of the session, and the record is complete, dated and signed by the session lead.
  - No chain is selected after a session starts.
- [ ] **G3. Thresholds are frozen.** The user attests that VALIDATION.md section 4 thresholds are frozen before session one.
- [ ] **G4. D-08 is signed for FIN-13/14/15.** No FIN-16 row, value, citation or total appears anywhere.
- [ ] **G5. V5.1 and V5.2 evidence exists.** V5.2 has no false yes; a false yes blocks sessions.
- [ ] **G6. Consent note, recording tool and evidence store are approved.** See `docs/product/procurement/v53/consent-note.md` and `evidence-store-plan.md`.
- [ ] **G7. Firm list, seat nominees and economic buyer are approved by the user.**
- [ ] **G8. Session dates and the GR five-business-day follow-up rule are set.**
- [ ] **G9. The French arrangement is settled** if any French session runs.

If any gate is open: stop and record V5.3 as blocked. Do not substitute internal testers.

## 2. Staging URL reconfirmation

Approved external staging URL: `https://preview-home-member-gazette.chester-hill-solutions.workers.dev`.
The URL is approved, but reconfirm it at session time.

- [ ] Open `/sign-in` on the staging URL and confirm HTTP 200.
- [ ] Confirm the page shows the password form and the participant copy ("Participants with a preview account...").
- [ ] Read back the staging home worker version: it must be version 22 or later, `3e449847-3bd2-483e-ac62-d166a6880651` or later, with `APP_PASSWORD_AUTH=on`.
- [ ] Read back the binding by name. Never assume it is on.
- [ ] Confirm production `civicsignal-home` has no `APP_PASSWORD_AUTH` binding and stays Google staff-only (v14 `ba7b61ab` or later with no password auth).
- [ ] If production ever shows password auth: stop. Production must stay Google staff-only.
- [ ] Record the worker version, deployment id, URL and check time in the session log.

Do not deploy, change config, or touch the main checkout for this check.

## 3. External access authorization

- [ ] The user's authorization is recorded verbatim, with date and reference:
  "I authorize external participant access to `<URL>` for the V5.3 cohort."
- [ ] The authorized URL matches section 2.
- [ ] If the authorization is absent or narrower than the URL: stop. V5.3 is blocked.

## 4. Account creation via the documented D1 procedure

Preconditions from the procedure: staging version 22+ with password auth on; production still Google staff-only; the auth tables are in the `civicsignal-app-auth` D1 (id `64bb6d62-550c-476d-a9d8-001ff806b8e0`); the operator has the approved firm list, seat nominees and an out-of-band channel.

- [ ] One account per participant seat. Target 12 accounts across 6 firms; minimum 10 completed users across 4 firms.
- [ ] Generate the user id and a one-time password in the operator's password manager.
- [ ] Hash the password locally without writing the plaintext anywhere.
- [ ] Build a reviewed batch file, mode 0600, outside the repo: `user` row with `email_verified = 1`, then `account` row with `provider_id = 'credential'`.
- [ ] Dry run the batch against D1 with the correct Cloudflare account id.
- [ ] Apply the batch. Record the user id and time in the mapping registry; never the password or hash.
- [ ] Confirm sign-up stays disabled. This SQL is the only account-creation path.
- [ ] Confirm no credential, hash or participant email was written to git, the board, the repl or chat.

## 5. One workspace per firm

Same database, same reviewed-batch pattern.

- [ ] Create one `workspace` row per firm with a slug.
- [ ] Add each seat as `workspace_member` with role `member`.
- [ ] Never grant `owner` or `admin` to a participant.
- [ ] Two seats from one firm share one workspace. A one-seat firm has one member.
- [ ] Sign in as each seat and confirm:
  - [ ] `/workspaces` shows exactly that firm's workspace.
  - [ ] `/admin` returns 403.
  - [ ] The DND organization watch (`org:dnd`) is present.
  - [ ] No other firm's member appears in the workspace.
- [ ] Signed-out check: a colleague opens a public record and a published brief with no account.
- [ ] Signed-in check per seat: the capture seat opens the pursuit watch; the GR seat opens the organization watch.

## 6. Participant handover, out of band

- [ ] Deliver the email address and one-time password through the approved out-of-band channel: a password-manager share or a sealed message.
- [ ] Never email a password in plaintext.
- [ ] Never paste a credential into the board, repl, git or chat.
- [ ] Ask the participant to change the password at first sign-in if a change path exists; otherwise rotate at the midpoint.
- [ ] Record only the handover date and method in the registry. No credential, ever.
- [ ] Confirm the participant can sign in before the session is booked as ready.

## 7. Mid-cohort and close

- [ ] Rotate at the midpoint if no self-service change path exists.
- [ ] No new account is created after the cohort starts without the same gates.
- [ ] At close, delete every session:
  - `DELETE FROM session WHERE user_id IN (...)`.
- [ ] At close, delete every credential account:
  - `DELETE FROM account WHERE provider_id = 'credential' AND user_id IN (...)`.
- [ ] Optionally remove `workspace_member` rows to revoke workspace access.
- [ ] Verify sign-in fails for every cohort account.
- [ ] If the cohort pauses instead of closing: rotate the password, delete sessions, keep the account.
- [ ] Remove the operator's copy of the credentials; revoke the password-manager shares.
- [ ] Keep the `user` rows and workspace history for the record.
- [ ] Record the close in the V5.3 evidence log with counts only, never credentials.

## 8. Never do

- No production config change and no production deploy.
- No self-signup path.
- No `owner` or `admin` role for a participant.
- No plaintext password in git, the board, the repl, chat or email.
- No participant email in the public repo.
- No shared operator login.
- No account before every gate in section 1.
- No firm contact.

## 9. Sign-off

| Gate or step | Evidence pointer | Checked by | Date |
|---|---|---|---|
| G1 fresh hosted receipt | | | |
| G2 Appendix A freeze | | | |
| G3 threshold attestation | | | |
| G4 D-08 | | | |
| G5 V5.1 / V5.2 | | | |
| G6 consent and store | | | |
| G7 firms, seats, buyer | | | |
| G8 dates and GR rule | | | |
| G9 French arrangement | | | |
| Staging URL reconfirmed | | | |
| External access authorized | | | |
| Accounts created | | | |
| Workspaces created and checked | | | |
| Handover complete | | | |
| Close complete | | | |

## 10. Open items for the user

1. Reconfirm the staging URL and authorize external access at session time.
2. Approve the firm list and the seat nominees.
3. Approve the consent note and the evidence store plan.
4. Freeze the Appendix A chain set and attest the thresholds.
5. Set the session dates and the GR follow-up dates.
6. Settle the French-session arrangement.