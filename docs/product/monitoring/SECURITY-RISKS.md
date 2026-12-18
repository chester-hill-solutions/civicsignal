# CivicSignal monitoring: security, privacy & reliability risks

**Review scope:** local source review of the monitoring-related working-tree diff and new qualification/M12/migration files, plus `docs/MONITORING-STRATEGY.md` §§3, 4, 10, 11 and `docs/product/monitoring/FRICTION.md`. No secrets/credential files, hosted services, or external systems were accessed; tests were not run. Findings distinguish current behavior from planned M14–M19 work.

**Severity convention:** only the confirmed finding is severity-rated. “Design priority” is not a claim that an unimplemented path is exploitable.

## 1. [a] Confirmed: member share bypasses policy-file feature gates

**Severity: Medium — entitlement bypass within the same workspace; not a cross-tenant access path.**

The ordinary policy-file route applies `workspace.policy_files` and `workspace.policy_view` middleware (`services/home/app/routes/policy-file.tsx:38–41`) and checks the policy-files feature in its loader (`services/home/app/routes/policy-file.tsx:114–117`). The separate share loader does not consult those gates: it resolves the share, reads the feed, then returns file data (`services/home/app/routes/policy-file-share.tsx:79–95,105–120`). A valid token and current file membership are still required (`src/web/policy-file-share.server.ts:127–146`), but a workspace member can reach notes/evidence through the share route while the normal file route is feature-disabled. The share route is registered separately (`services/home/app/routes.ts:13`).

**Minimal fix:** resolve only the share’s workspace/file metadata first, evaluate the same server-side entitlement before reading or returning file content, then load the preview. Add a route-level regression test with the feature disabled: no notes, evidence, feed, or other file payload is returned and no API adapter fetch occurs.

## 2. [b] Design risk: credentials, trusted API origin, and metered identity (M02/M19)

**Design priority: High before self-serve credential operations; no current cross-workspace credential bypass found.**

The JSON map parser rejects malformed entries, mismatched IDs, whitespace keys, and duplicate keys (`services/home/app/workspace-api.server.ts:19–43`). Legacy fallback is constrained to an exact workspace ID and only when the map is absent (`services/home/app/workspace-api.server.ts:76–83`); existing tests cover malformed-map fail-closed behavior and the fallback boundary (`test/workspace-api.test.ts:63–99`). The API worker authenticates the bearer key first, derives the metering customer from that authenticated workspace, and rejects a conflicting workspace header/query (`src/access.ts:46–72`; `src/index.ts:97–103,165–185`). Local integration tests cover independent metering and swapped/revoked keys (`test/workspace-api-metering.test.ts:112–160`).

Two lifecycle gaps remain for M02/M19:

- The environment map supports one `{id,key}` per workspace, with no shown overlapping-rotation or operator workflow (`services/home/app/workspace-api.server.ts:17–18,76–83`; `services/home/app/env.server.ts:19–22`). Strategy §10.1 says the map is local-only, not the final provisioning/rotation path (`docs/MONITORING-STRATEGY.md:215–216`).
- `CIVICSIGNAL_API_URL` accepts any HTTPS origin (`services/home/app/workspace-api.server.ts:57–66`) and the request sends the workspace bearer key to that origin (`services/home/app/workspace-api.server.ts:94–99`). This value is environment-controlled, not user-controlled; **no user-controlled SSRF path was found**. A hosted misconfiguration or compromised setting could nevertheless redirect credentials to an untrusted HTTPS service. The env type describes this as a local/preview origin (`services/home/app/env.server.ts:17–22`), but the helper does not enforce an origin allowlist.

**Minimal fix:** make the authenticated admin settings service the runtime source of truth; bind credentials to a validated workspace record, support a tested overlap/cutover/revoke sequence, reveal a new secret once only, and never return/log it again. In production, allow only the fixed service binding or explicitly approved CivicSignal origins; retain local loopback only in the local/preview mode. Keep the header as a consistency check—the API key remains the identity and billing authority.

**Required evidence:** two-tenant concurrent retrieval and billing; wrong-workspace, revoked, missing, malformed and stale credentials produce zero unauthorized reads/charges; rotation overlap then immediate old-key revocation; hostile API-origin configuration is rejected before the secret is attached. `test/workspace-api-revocation.workerd.test.ts:8` is opt-in, so local test coverage alone does not establish hosted configuration.

## 3. [b] Design risk: M19 creates a high-impact control plane

**Design priority: High before M19; severity not rated because the admin settings path is not present in the reviewed monitoring code.**

M19 now requires every operational setting to be changed through an authenticated admin portal and shared validated settings service, including gates, tenant overrides, source controls, retrieval credentials, RBAC templates, notification policy, and brief-sharing defaults (`docs/MONITORING-STRATEGY.md:64,306–315`). The reviewed app still exposes these controls as optional environment strings (`services/home/app/env.server.ts:17–29`); the existing workspace member action only changes membership through the workspace access service (`services/home/app/routes/workspace-members.tsx:78–103`). I found no M19 admin settings route/store in the inspected monitoring surfaces.

Because one portal would control secrets and entitlements across tenants, workspace-manager authority must not imply platform-admin authority. Every read/write needs an authenticated, unrevoked admin principal and explicit setting-level permission; tenant overrides must be scoped to one verified workspace, with platform-wide changes separately authorized. Effective preview must be side-effect-free and redact secrets. Use versioned compare-and-set updates so stale previews cannot overwrite newer policy; commit setting and audit event atomically, and make rollback a new audited compensating change rather than silently restoring revoked credentials or permissions. Audit records should be append-only/tamper-resistant, include actor/reason/version and omit secret values.

**Current evidence caveat:** existing share-view audit is best-effort: insert failures are swallowed (`src/web/policy-file-share.server.ts:149–155`). Do not treat this as proof of durable audit coverage for M19.

**Required evidence:** deny unauthenticated, revoked, workspace-only and cross-tenant admin actions; test stale-version conflict, rollback, concurrent updates, tenant override isolation, preview redaction/no side effects, and one-time secret reveal. Demonstrate audit records cannot be edited/deleted by the settings administrator and that audit failure is visible rather than silently interpreted as success. Notification-policy edits must not change user-owned opt-in, timezone, or read state.

## 4. [b] Design risk: external snapshots, custom RBAC, and assignment access loss (M08/M16/M18)

**Design priority: High before external brief delivery; no current external-link or custom-role defect established.**

Current shares are intentionally member-only: the token is a pointer, and the server rechecks entitlement to the exact file (`src/web/policy-file-share.server.ts:51–59,127–159`). But the route returns the live file’s notes and evidence (`services/home/app/routes/policy-file-share.tsx:105–120`), and the UI explicitly labels them “Shared notes” (`services/home/app/routes/policy-file-share.tsx:37–55`). That is not itself a leak to outsiders because the current route requires an entitled workspace member. It is unsafe to reuse as M16’s external brief share.

M16 requires a fixed, view-only snapshot with server-checked publish permission, expiry/revocation, and no notes, membership, other files, or private sources (`docs/MONITORING-STRATEGY.md:61,322–332`). Existing roles are a fixed four-role list (`src/web/workspace-role-policy.ts:3–15`); customizable permission mappings are future M18, not a current feature. M18 must ensure an actor cannot grant permissions they cannot manage, self-escalate, or remove the last owner, and must audit every role change (`docs/MONITORING-STRATEGY.md:63,87`). Assignment policy is also explicit: assignees must retain file access, and open items return to the team when access is lost (`docs/MONITORING-STRATEGY.md:134,344–350`).

**Minimal fix:** make external publication a separate permission-checked snapshot path, with an explicit allowlisted payload and server-side expiry/revocation on every access. Keep notes and workspace/member identifiers out by construction. Centralize custom-role and assignment checks in the same server authorization contract; make last-owner and “actor cannot grant beyond own authority” invariants atomic with the membership change.

**Required evidence:** cross-tenant and non-member snapshot denial; revoke/expiry immediately blocks access; snapshot contents exclude notes and membership; role-change audit has before/after actor and reason; parallel demotion/removal cannot remove the last owner; loss of assignee access returns an open item to the team without leaking its contents in notifications. The current share audit’s swallowed-error path (`src/web/policy-file-share.server.ts:149–155`) should not be reused as the only evidence for role changes.

## 5. [b/c] M09 delivery and source-content trust need explicit boundaries and evidence

**Design priority: High before notifications or broader source adapters; no current notification service or user-controlled SSRF path found.**

The strategy says notifications are not enabled locally and requires digest-by-default, per-person/per-file opt-in, native permission, authenticated deep links, minimal content, and delivery-time rechecks of RBAC, membership and preferences (`docs/MONITORING-STRATEGY.md:81,136–139,338–343`). A policy edit in the future M19 portal must not silently opt users in or broaden recipients. If queued work is delivered after membership/permission loss, private criteria, notes, or client names must not appear in the payload. Corrections should reach only still-authorized original recipients.

Separately, committee citations currently validate HTTPS syntax but not an approved source origin (`src/corpora/committee-corpus.ts:31–37`); the shared feed schema accepts `officialUrl` as any string (`src/web/policy-file-feed.ts:73–95`), and feed records carry parsed source URLs into that field (`src/routes/workspace-feed.ts:200–213,276–306`). The share route renders that value as an external link (`services/home/app/routes/policy-file-share.tsx:208–210`). This is a potential unsafe outbound link if a bad URL reaches the corpus, not evidence that an attacker can currently poison that corpus or that the server fetches it. Some existing source code already uses stronger source-origin checks, e.g. Hansard (`src/corpora/hansard.ts:38–49`) and Gazette extra records (`src/corpora/gazette-extra.ts:54–72`). Keep excerpts and titles as inert text; no HTML execution path was established in this review.

Qualification/evaluation also need provenance evidence, not just valid shapes: `src/admin/qualification.ts:58–73` checks manifest consistency and compares IDs, while `src/eval/m12.ts:35–64` validates case/prediction fields. Neither function proves that an “official” manifest, relevance label, or availability timestamp was independently sourced. The strategy explicitly leaves independent M12 sample collection/promotion audits outstanding (`docs/MONITORING-STRATEGY.md:220`).

**Required evidence before promotion:** exact source-origin/path allowlists at ingestion and output boundaries; hostile-URL fixtures (lookalike hosts, userinfo, malformed schemes) remain inert/rejected; no fetch target can be derived from a parsed URL; hostile-looking excerpts render as text; notification permission denial, quiet hours, recipient removal/revocation, duplicate/ambiguous delivery, correction routing and payload redaction all pass local tests. Independently audit official M12 identities/timestamps and labels, split integrity, tenant boundaries, and source qualification before treating the scorecard as promotion evidence.
