import { readFileSync } from 'node:fs';
import { assertProductRoles, hashOpaqueToken } from '@chester-hill-solutions/auth';
import { WORKSPACE_INVITATION_DDL } from '@chester-hill-solutions/auth-d1';
import { Miniflare } from 'miniflare';
import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import { createAppAuth } from '../src/web/auth.server';
import {
  cancelInvitationForWorkspace, findInvitation, invitationAcceptanceState, invitationState, inviteMember,
  limitInvitationAction, listInvitations, redeemForUser, resendInvitationForWorkspace, signUpWithInvitation,
  type InvitationView,
} from '../src/web/invitations.server';
import { workspaceRoleDefinitions } from '../src/web/workspace-role-policy';
import { testD1 } from './helpers/d1';

const migration = (file: string) => readFileSync(`services/home/auth-migrations/${file}`, 'utf8');
const AUTH_SCHEMA = ['0001_browser_auth.sql', '0002_workspace_membership.sql', '0014_workspace_invitation.sql']
  .map(migration).join('\n');

function fixture() {
  const local = testD1({ schema: AUTH_SCHEMA });
  local.sqlite.exec(`
    INSERT INTO workspace(id, name) VALUES ('ws-a', 'Alpha'), ('ws-b', 'Beta');
    INSERT INTO user(id, name, email, email_verified) VALUES
      ('u-owner', 'Owner', 'owner@example.org', 1),
      ('u-member', 'Member', 'member@example.org', 1),
      ('u-invitee', 'Invitee', 'invitee@example.org', 1);
    INSERT INTO workspace_member(id, workspace_id, user_id, role_id) VALUES ('wm-owner', 'ws-a', 'u-owner', 'admin');
  `);
  return local;
}

const invitationView = (overrides: Partial<InvitationView> = {}): InvitationView => ({
  id: 'inv', workspaceId: 'ws-a', workspaceName: 'Alpha', email: 'invitee@example.org', roleId: 'member',
  status: 'pending', expiresAt: Date.now() + 60_000, acceptedByUserId: null, invitedByUserId: 'u-owner', ...overrides,
});

const invite = (db: D1Database, overrides: Partial<Parameters<typeof inviteMember>[1]> = {}) => inviteMember(db, {
  workspaceId: 'ws-a', managerRole: 'admin', invitedByUserId: 'u-owner', email: 'invitee@example.org', role: 'member',
  ...overrides,
});

describe('workspace invitation migration', () => {
  it('declares a coherent CHS delegation hierarchy', () => {
    expect(() => assertProductRoles(workspaceRoleDefinitions)).not.toThrow();
  });

  it('carries the pinned CHS invitation DDL and the D1 rate-limit counters', () => {
    const sql = migration('0014_workspace_invitation.sql');
    expect(sql).toContain(WORKSPACE_INVITATION_DDL.trim());
    expect(sql).toMatch(/CREATE TABLE IF NOT EXISTS auth_rate_limit \(/u);
    expect(sql).toMatch(/PRIMARY KEY \(bucket, key, window_start\)/u);
  });
});

describe('invitation issuance', () => {
  it('requires a manager and a strictly lower role', async () => {
    const { db, close } = fixture();
    try {
      await expect(invite(db, { managerRole: 'member' })).rejects.toMatchObject({ code: 'forbidden' });
      await expect(invite(db, { managerRole: 'viewer' })).rejects.toMatchObject({ code: 'forbidden' });
      await expect(invite(db, { managerRole: 'admin', role: 'admin' })).rejects.toMatchObject({ code: 'forbidden' });
      await expect(invite(db, { managerRole: 'admin', role: 'owner' })).rejects.toMatchObject({ code: 'forbidden' });
      await expect(invite(db, { role: 'superuser' })).rejects.toMatchObject({ code: 'invalid-role' });
      await expect(invite(db, { email: 'not an email' })).rejects.toMatchObject({ code: 'invalid-email' });
      await expect(invite(db, { managerRole: 'owner', role: 'admin' })).resolves.toMatchObject({ rawToken: expect.any(String) });
    } finally { close(); }
  });

  it('shows the raw token once and stores only its hash', async () => {
    const { db, sqlite, close } = fixture();
    try {
      const { id, rawToken } = await invite(db);
      const row = sqlite.prepare('SELECT token_hash, email, status FROM workspace_invitation WHERE id = ?').get(id);
      expect(row).toEqual({ token_hash: hashOpaqueToken(rawToken), email: 'invitee@example.org', status: 'pending' });
      expect(JSON.stringify(sqlite.prepare('SELECT * FROM workspace_invitation').all())).not.toContain(rawToken);
      expect((await findInvitation(db, rawToken))?.id).toBe(id);
      expect(await findInvitation(db, `${rawToken}x`)).toBeNull();
    } finally { close(); }
  });

  it('supersedes the previous pending invite and rotates on resend', async () => {
    const { db, sqlite, close } = fixture();
    try {
      const first = await invite(db);
      const second = await invite(db);
      expect(sqlite.prepare('SELECT status FROM workspace_invitation WHERE id = ?').get(first.id)).toEqual({ status: 'superseded' });
      const superseded = await findInvitation(db, first.rawToken);
      expect(superseded && invitationState(superseded)).toBe('invalid');
      expect(await listInvitations(db, 'ws-a')).toHaveLength(1);
      const resent = await resendInvitationForWorkspace(db, 'ws-a', second.id);
      expect(resent.rawToken).not.toBe(second.rawToken);
      expect(await findInvitation(db, second.rawToken)).toBeNull();
      expect(await findInvitation(db, resent.rawToken)).not.toBeNull();
    } finally { close(); }
  });

  it('scopes resend and cancel to the selected workspace', async () => {
    const { db, close } = fixture();
    try {
      const { id } = await invite(db);
      await expect(resendInvitationForWorkspace(db, 'ws-b', id)).rejects.toMatchObject({ code: 'not-found' });
      await expect(cancelInvitationForWorkspace(db, 'ws-b', id)).rejects.toMatchObject({ code: 'not-found' });
      await cancelInvitationForWorkspace(db, 'ws-a', id);
      await expect(cancelInvitationForWorkspace(db, 'ws-a', id)).rejects.toMatchObject({ code: 'not-found' });
    } finally { close(); }
  });
});

describe('invitation acceptance state', () => {
  it('matches a mixed-case invited email against the session email', () => {
    const invitation = invitationView({ email: 'Invitee@Example.ORG' });
    const member = { hasAccount: true, alreadyMember: false };
    expect(invitationAcceptanceState(invitation, { id: 'u-invitee', email: 'invitee@example.org', emailVerified: true }, member)).toBe('join');
    expect(invitationAcceptanceState(invitation, { id: 'u-invitee', email: 'INVITEE@example.org', emailVerified: true }, member)).toBe('join');
    expect(invitationAcceptanceState(invitation, { id: 'u-member', email: 'member@example.org', emailVerified: true }, member)).toBe('wrong-email');
    expect(invitationAcceptanceState(invitation, { id: 'u-invitee', email: 'invitee@example.org', emailVerified: false }, member)).toBe('unverified');
    expect(invitationAcceptanceState(invitation, null, { hasAccount: false, alreadyMember: false })).toBe('sign-up');
    expect(invitationAcceptanceState(invitation, null, { hasAccount: true, alreadyMember: false })).toBe('signed-out');
  });

  it('shows an accepted invite as joined only while the membership still exists', () => {
    const accepted = invitationView({ status: 'accepted', acceptedByUserId: 'u-invitee' });
    const user = { id: 'u-invitee', email: 'invitee@example.org', emailVerified: true };
    expect(invitationAcceptanceState(accepted, user, { hasAccount: true, alreadyMember: true })).toBe('joined');
    expect(invitationAcceptanceState(accepted, user, { hasAccount: true, alreadyMember: false })).toBe('invalid');
    expect(invitationAcceptanceState(accepted, { ...user, id: 'u-member' }, { hasAccount: true, alreadyMember: true })).toBe('invalid');
  });
});

describe('invitation management limits', () => {
  it('caps per manager and per workspace, and both windows recover', async () => {
    const { db, close } = fixture();
    try {
      const now = Date.UTC(2026, 11, 7, 12, 0, 0);
      const call = (managerId: string, at = now) => limitInvitationAction(db, { workspaceId: 'ws-a', managerId }, at);
      for (let attempt = 0; attempt < 20; attempt += 1) expect(await call('m1')).toBeNull();
      expect(await call('m1')).toBeGreaterThan(0);
      for (let attempt = 0; attempt < 20; attempt += 1) expect(await call('m2')).toBeNull();
      for (let attempt = 0; attempt < 8; attempt += 1) expect(await call('m3')).toBeNull();
      expect(await call('m3')).toBeNull(); // the 50th is still allowed
      expect(await call('m4')).toBeGreaterThan(0); // workspace cap, fresh manager
      expect(await call('m1', now + 60 * 60 * 1000)).toBeGreaterThan(0); // manager window reset, day cap holds
      expect(await call('m1', now + 24 * 60 * 60 * 1000)).toBeNull(); // both windows fresh
    } finally { close(); }
  });
});

describe('invitation redemption', () => {
  it('refuses an unverified session without spending the invitation', async () => {
    const { db, sqlite, close } = fixture();
    try {
      const { rawToken } = await invite(db);
      await expect(redeemForUser(db, { rawToken, userId: 'u-invitee', verifiedEmail: 'invitee@example.org', emailVerified: false }))
        .rejects.toMatchObject({ code: 'unverified', status: 403 });
      expect(sqlite.prepare('SELECT status FROM workspace_invitation WHERE token_hash = ?').get(hashOpaqueToken(rawToken)))
        .toEqual({ status: 'pending' });
      expect(sqlite.prepare('SELECT count(*) AS n FROM workspace_member WHERE user_id = ?').get('u-invitee')).toEqual({ n: 0 });
    } finally { close(); }
  });

  it('creates the membership with the invite role for the matching verified email', async () => {
    const { db, sqlite, close } = fixture();
    try {
      const { rawToken } = await invite(db, { role: 'viewer' });
      const result = await redeemForUser(db, { rawToken, userId: 'u-invitee', verifiedEmail: 'Invitee@Example.org', emailVerified: true });
      expect(result).toMatchObject({ workspaceId: 'ws-a', alreadyAccepted: false });
      expect(sqlite.prepare('SELECT role_id, invited_by FROM workspace_member WHERE workspace_id = ? AND user_id = ?')
        .get('ws-a', 'u-invitee')).toEqual({ role_id: 'viewer', invited_by: 'u-owner' });
    } finally { close(); }
  });

  it('refuses a wrong email (403), a forged token (403), an expired invite (410), and a canceled one (409)', async () => {
    const { db, sqlite, close } = fixture();
    try {
      const wrong = await invite(db, { email: 'invitee@example.org' });
      await expect(redeemForUser(db, { rawToken: wrong.rawToken, userId: 'u-member', verifiedEmail: 'member@example.org', emailVerified: true }))
        .rejects.toMatchObject({ code: 'wrong-email', status: 403 });
      await expect(redeemForUser(db, { rawToken: 'forged-token', userId: 'u-invitee', verifiedEmail: 'invitee@example.org', emailVerified: true }))
        .rejects.toMatchObject({ code: 'invalid', status: 403 });

      const expired = await invite(db);
      sqlite.prepare('UPDATE workspace_invitation SET expires_at = ? WHERE id = ?').run(Date.now() - 1000, expired.id);
      await expect(redeemForUser(db, { rawToken: expired.rawToken, userId: 'u-invitee', verifiedEmail: 'invitee@example.org', emailVerified: true }))
        .rejects.toMatchObject({ code: 'expired', status: 410 });

      const canceled = await invite(db);
      await cancelInvitationForWorkspace(db, 'ws-a', canceled.id);
      await expect(redeemForUser(db, { rawToken: canceled.rawToken, userId: 'u-invitee', verifiedEmail: 'invitee@example.org', emailVerified: true }))
        .rejects.toMatchObject({ code: 'consumed', status: 409 });
    } finally { close(); }
  });

  it('revokes the invitation when the inviter was removed or demoted', async () => {
    const { db, sqlite, close } = fixture();
    try {
      const { rawToken } = await invite(db, { managerRole: 'admin', role: 'member' });
      sqlite.prepare("UPDATE workspace_member SET role_id = 'member' WHERE id = 'wm-owner'").run();
      await expect(redeemForUser(db, { rawToken, userId: 'u-invitee', verifiedEmail: 'invitee@example.org', emailVerified: true }))
        .rejects.toMatchObject({ code: 'forbidden', status: 403 });
      sqlite.prepare("DELETE FROM workspace_member WHERE id = 'wm-owner'").run();
      await expect(redeemForUser(db, { rawToken, userId: 'u-invitee', verifiedEmail: 'invitee@example.org', emailVerified: true }))
        .rejects.toMatchObject({ code: 'forbidden', status: 403 });
      sqlite.prepare("INSERT INTO workspace_member(id, workspace_id, user_id, role_id) VALUES ('wm-owner', 'ws-a', 'u-owner', 'admin')").run();
      await expect(redeemForUser(db, { rawToken, userId: 'u-invitee', verifiedEmail: 'invitee@example.org', emailVerified: true }))
        .resolves.toMatchObject({ workspaceId: 'ws-a' });
    } finally { close(); }
  });

  it('refuses to re-create a removed membership from an accepted invite', async () => {
    const { db, sqlite, close } = fixture();
    try {
      const { rawToken } = await invite(db);
      const first = await redeemForUser(db, { rawToken, userId: 'u-invitee', verifiedEmail: 'invitee@example.org', emailVerified: true });
      sqlite.prepare('DELETE FROM workspace_member WHERE id = ?').run(first.membershipId);
      await expect(redeemForUser(db, { rawToken, userId: 'u-invitee', verifiedEmail: 'invitee@example.org', emailVerified: true }))
        .rejects.toMatchObject({ code: 'consumed', status: 409 });
      expect(sqlite.prepare('SELECT count(*) AS n FROM workspace_member WHERE user_id = ?').get('u-invitee')).toEqual({ n: 0 });
    } finally { close(); }
  });

  it('replays idempotently for the same user instead of duplicating the membership', async () => {
    const { db, sqlite, close } = fixture();
    try {
      const { rawToken } = await invite(db);
      const first = await redeemForUser(db, { rawToken, userId: 'u-invitee', verifiedEmail: 'invitee@example.org', emailVerified: true });
      const replay = await redeemForUser(db, { rawToken, userId: 'u-invitee', verifiedEmail: 'invitee@example.org', emailVerified: true });
      expect(replay).toMatchObject({ alreadyAccepted: true, membershipId: first.membershipId });
      expect(sqlite.prepare('SELECT count(*) AS n FROM workspace_member WHERE user_id = ?').get('u-invitee')).toEqual({ n: 1 });
    } finally { close(); }
  });
});

describe.runIf(process.env.CIVICSIGNAL_WORKERD_TESTS === '1')('sign-up on invitation in a real auth instance', () => {
  const name = 'civicsignal-invitations-auth';
  const origin = 'https://civic.example';
  let worker: Miniflare;
  let database: D1Database;
  let app: ReturnType<typeof createAppAuth>;

  beforeAll(async () => {
    worker = new Miniflare({ telemetry: { enabled: false }, workers: [{ config: {
      name,
      compatibilityDate: '2026-10-22',
      env: { APP_AUTH_DB: { type: 'd1', id: name, dev: { remote: false } } },
      manifest: { mainModule: 'worker.js', modules: { 'worker.js': {
        type: 'esm', contents: 'export default { fetch() { return new Response(null); } };',
      } } },
    } }] });
    database = await worker.getD1Database('APP_AUTH_DB', name);
    for (const file of ['0001_browser_auth.sql', '0002_workspace_membership.sql', '0014_workspace_invitation.sql']) {
      // Miniflare's D1 rejects comment-only statements; strip comments, then split.
      const statements = migration(file).split('\n').filter(line => !line.trim().startsWith('--')).join('\n')
        .split(';').map(statement => statement.trim()).filter(Boolean);
      await database.batch(statements.map(statement => database.prepare(statement)));
    }
    await database.batch([
      database.prepare("INSERT INTO workspace(id, name) VALUES ('ws-a', 'Alpha')"),
      database.prepare("INSERT INTO user(id, name, email, email_verified) VALUES ('u-owner', 'Owner', 'owner@example.org', 1)"),
      database.prepare("INSERT INTO workspace_member(id, workspace_id, user_id, role_id) VALUES ('wm-owner', 'ws-a', 'u-owner', 'admin')"),
    ]);
    app = createAppAuth({
      APP_AUTH_DB: database, APP_ORIGIN: origin,
      APP_AUTH_SECRET: 'only-for-local-civicsignal-auth-test-01234',
      APP_GOOGLE_CLIENT_ID: 'test-client.apps.googleusercontent.com',
      APP_GOOGLE_CLIENT_SECRET: 'local-test-client-secret',
      APP_STAFF_DOMAIN: 'staff.example',
      APP_PASSWORD_AUTH: 'on',
    });
  });

  afterAll(async () => { await worker?.dispose(); });

  it('creates exactly one verified user and one credential account, then binds the invite role', async () => {
    const { rawToken } = await invite(database, { email: 'newcomer@example.org', role: 'member' });
    const accepted = await signUpWithInvitation(database, app, { token: rawToken, name: 'New Comer', password: 'correct-horse-1' });
    expect(accepted.workspaceId).toBe('ws-a');
    expect(accepted.headers.get('set-cookie')).toContain('session_token');

    const users = await database.prepare('SELECT id, email_verified FROM user WHERE email = ?').bind('newcomer@example.org').all<{ id: string; email_verified: number }>();
    expect(users.results).toHaveLength(1);
    expect(users.results[0].email_verified).toBe(1);
    const accounts = await database.prepare('SELECT provider_id, password FROM account WHERE user_id = ?').bind(users.results[0].id).all<{ provider_id: string; password: string }>();
    expect(accounts.results).toHaveLength(1);
    expect(accounts.results[0].provider_id).toBe('credential');
    expect(accounts.results[0].password).toBeTruthy();
    expect(await database.prepare('SELECT role_id FROM workspace_member WHERE workspace_id = ? AND user_id = ?')
      .bind('ws-a', users.results[0].id).first()).toEqual({ role_id: 'member' });
  });

  it('creates no account without a valid token and none a second time', async () => {
    await expect(signUpWithInvitation(database, app, { token: 'not-a-token', name: 'Ghost', password: 'correct-horse-1' }))
      .rejects.toMatchObject({ code: 'invalid' });
    const canceled = await invite(database, { email: 'ghost@example.org' });
    await cancelInvitationForWorkspace(database, 'ws-a', canceled.id);
    await expect(signUpWithInvitation(database, app, { token: canceled.rawToken, name: 'Ghost', password: 'correct-horse-1' }))
      .rejects.toMatchObject({ code: 'consumed' });
    expect(await database.prepare("SELECT count(*) AS n FROM user WHERE email = 'ghost@example.org'").first()).toEqual({ n: 0 });

    const first = await invite(database, { email: 'twice@example.org' });
    await signUpWithInvitation(database, app, { token: first.rawToken, name: 'Twice', password: 'correct-horse-1' });
    await expect(signUpWithInvitation(database, app, { token: first.rawToken, name: 'Twice', password: 'correct-horse-1' }))
      .rejects.toMatchObject({ code: 'consumed' });
    const again = await invite(database, { email: 'twice@example.org' });
    await expect(signUpWithInvitation(database, app, { token: again.rawToken, name: 'Twice', password: 'correct-horse-1' }))
      .rejects.toMatchObject({ code: 'existing-account' });
    expect(await database.prepare("SELECT count(*) AS n FROM user WHERE email = 'twice@example.org'").first()).toEqual({ n: 1 });
  });

  it('refuses sign-up posting while a session is signed in', async () => {
    const { rawToken } = await invite(database, { email: 'blocked@example.org' });
    await expect(signUpWithInvitation(database, app, { token: rawToken, name: 'Blocked', password: 'correct-horse-1',
      sessionUser: { id: 'u-owner', email: 'owner@example.org' } })).rejects.toMatchObject({ code: 'wrong-email' });
    await expect(signUpWithInvitation(database, app, { token: rawToken, name: 'Blocked', password: 'correct-horse-1',
      sessionUser: { id: 'u-owner', email: 'blocked@example.org' } })).rejects.toMatchObject({ code: 'existing-account' });
    expect(await database.prepare("SELECT count(*) AS n FROM user WHERE email = 'blocked@example.org'").first()).toEqual({ n: 0 });
  });

  it('removes the created account, credential and session when redemption fails', async () => {
    const { rawToken } = await invite(database, { email: 'cleanup@example.org' });
    await database.prepare("DELETE FROM workspace_member WHERE id = 'wm-owner'").run();
    try {
      await expect(signUpWithInvitation(database, app, { token: rawToken, name: 'Cleanup', password: 'correct-horse-1' }))
        .rejects.toMatchObject({ code: 'forbidden' });
    } finally {
      await database.prepare("INSERT INTO workspace_member(id, workspace_id, user_id, role_id) VALUES ('wm-owner', 'ws-a', 'u-owner', 'admin')").run();
    }
    expect(await database.prepare("SELECT count(*) AS n FROM user WHERE email = 'cleanup@example.org'").first()).toEqual({ n: 0 });
    expect(await database.prepare('SELECT count(*) AS n FROM account WHERE user_id NOT IN (SELECT id FROM user)').first()).toEqual({ n: 0 });
    expect(await database.prepare('SELECT count(*) AS n FROM session WHERE user_id NOT IN (SELECT id FROM user)').first()).toEqual({ n: 0 });
  });
});

describe('invitation route wiring', () => {
  it('hides invitation controls and refuses their intents while password auth is off', () => {
    const route = readFileSync('services/home/app/routes/workspace-members.tsx', 'utf8');
    expect(route).toMatch(/passwordAuth && <InviteMemberForm/u);
    expect(route).toMatch(/!input\.passwordAuth[\s\S]{0,80}error: 'unavailable'/u);
  });

  it('never offers a create-account CTA on the invite page', () => {
    const route = readFileSync('services/home/app/routes/accept-invite.tsx', 'utf8');
    expect(route).toContain("signUpCta: 'Set password and join'");
    expect(route).toContain("signUpCta: 'Définir le mot de passe et joindre'");
    expect(route).not.toMatch(/Create account|Créer le compte/u);
  });
});
