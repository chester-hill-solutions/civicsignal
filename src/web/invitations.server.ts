/**
 * Workspace invitations around the CHS auth-d1 invitation API.
 *
 * Only the SHA-256 token hash is stored. A raw token exists in the response
 * that shows it once to the inviter and in the accept POST that spends it;
 * it is never persisted or logged here.
 */
import {
  cancelInvitation, createInvitation, listPendingInvitations, redeemInvitation, resendInvitation, workspaceInvitations,
} from '@chester-hill-solutions/auth-d1';
import { workspaceMembers, workspaces } from '@chester-hill-solutions/auth-d1/schema';
import { InviteError, hashOpaqueToken, normalizeEmail, verifyOpaqueToken } from '@chester-hill-solutions/auth';
import { EmailSchema } from '@chester-hill-solutions/validation';
import { and, eq } from 'drizzle-orm';
import { drizzle } from 'drizzle-orm/d1';
import { consumeRateLimit, rateLimitKey, rateLimitRetryAfter } from './auth.server';
import { requireSubordinateRole, WorkspaceAccessError } from './workspace-access.server';
import { assignableWorkspaceRoles, workspaceRoles, type WorkspaceRole } from './workspace-role-policy';

export type InvitationView = {
  id: string;
  workspaceId: string;
  workspaceName: string;
  email: string;
  roleId: string;
  status: 'pending' | 'accepted' | 'canceled' | 'expired' | 'superseded';
  expiresAt: number;
  acceptedByUserId: string | null;
  invitedByUserId: string;
};

export type PendingInvitation = { id: string; email: string; roleId: string; expiresAt: number };

const errorStatus = {
  invalid: 403, 'wrong-email': 403, unverified: 403, expired: 410, consumed: 409, 'not-found': 404, forbidden: 403,
  'invalid-email': 400, 'invalid-role': 400, 'invalid-name': 400, 'invalid-password': 400,
  'existing-account': 409, unavailable: 503,
} as const;

export type InvitationErrorCode = keyof typeof errorStatus;

export class InvitationError extends Error {
  readonly status: number;

  constructor(readonly code: InvitationErrorCode) {
    super(code);
    this.name = 'InvitationError';
    this.status = errorStatus[code];
  }
}

function mapInviteError(error: unknown): InvitationError {
  if (!(error instanceof InviteError)) return new InvitationError('unavailable');
  switch (error.code) {
    case 'INVITE_TOKEN_INVALID': return new InvitationError('invalid');
    case 'INVITE_EMAIL_MISMATCH': return new InvitationError('wrong-email');
    case 'INVITE_EXPIRED': return new InvitationError('expired');
    case 'INVITE_NOT_PENDING': return new InvitationError('consumed');
    case 'INVITE_ALREADY_CONSUMED': return new InvitationError('consumed');
    case 'INVITE_NOT_FOUND': return new InvitationError('not-found');
    case 'INVITE_INVALID_EMAIL': return new InvitationError('invalid-email');
    default: return new InvitationError('unavailable');
  }
}

/** Maximum accepted token length; opaque tokens are far shorter. */
const MAX_TOKEN_LENGTH = 512;

/** Read an invitation by its raw token. The token is hashed for the lookup. */
export async function findInvitation(database: D1Database, rawToken: string): Promise<InvitationView | null> {
  const token = rawToken.trim();
  if (!token || token.length > MAX_TOKEN_LENGTH) return null;
  const [row] = await drizzle(database).select({
    id: workspaceInvitations.id,
    workspaceId: workspaceInvitations.workspaceId,
    workspaceName: workspaces.name,
    email: workspaceInvitations.email,
    roleId: workspaceInvitations.roleId,
    status: workspaceInvitations.status,
    expiresAt: workspaceInvitations.expiresAt,
    acceptedByUserId: workspaceInvitations.acceptedByUserId,
    invitedByUserId: workspaceInvitations.invitedByUserId,
    tokenHash: workspaceInvitations.tokenHash,
  }).from(workspaceInvitations)
    .innerJoin(workspaces, eq(workspaces.id, workspaceInvitations.workspaceId))
    .where(eq(workspaceInvitations.tokenHash, hashOpaqueToken(token)))
    .limit(1);
  if (!row || !verifyOpaqueToken(token, row.tokenHash)) return null;
  const { tokenHash: _tokenHash, ...invitation } = row;
  return { ...invitation, workspaceName: invitation.workspaceName ?? invitation.workspaceId, expiresAt: invitation.expiresAt.getTime() };
}

export type InvitationState = 'valid' | 'expired' | 'accepted' | 'invalid';

export type InvitationAcceptState =
  | 'invalid' | 'expired' | 'joined' | 'wrong-email' | 'unverified' | 'signed-out' | 'sign-up' | 'join';

/**
 * Page state for an invite link. Emails are normalized on both sides: the
 * invitation is stored as the inviter typed it in older rows, and the session
 * email casing is provider-dependent.
 */
export function invitationAcceptanceState(
  invitation: InvitationView | null,
  user: { id: string; email: string; emailVerified?: boolean | null } | null,
  options: { hasAccount: boolean; alreadyMember: boolean },
): InvitationAcceptState {
  const state = invitationState(invitation);
  if (!invitation || state === 'invalid') return 'invalid';
  if (state === 'expired') return 'expired';
  // An accepted invite is "joined" only while the membership still exists: a
  // removed member's old link must not look like a way back in.
  if (state === 'accepted') {
    return user && invitation.acceptedByUserId === user.id && options.alreadyMember ? 'joined' : 'invalid';
  }
  if (!user) return options.hasAccount ? 'signed-out' : 'sign-up';
  if (normalizeEmail(user.email) !== normalizeEmail(invitation.email)) return 'wrong-email';
  if (user.emailVerified !== true) return 'unverified';
  return options.alreadyMember ? 'joined' : 'join';
}

/** The page state for an invitation at a moment in time. GET never mutates it. */
export function invitationState(invitation: InvitationView | null, now = Date.now()): InvitationState {
  if (!invitation) return 'invalid';
  if (invitation.status === 'accepted') return 'accepted';
  if (invitation.status === 'expired') return 'expired';
  if (invitation.status !== 'pending') return 'invalid';
  return invitation.expiresAt <= now ? 'expired' : 'valid';
}

export async function accountExistsForEmail(database: D1Database, email: string): Promise<boolean> {
  const row = await database.prepare('SELECT id FROM user WHERE lower(trim(email)) = ? LIMIT 1')
    .bind(normalizeEmail(email)).first<{ id: string }>();
  return Boolean(row);
}

/**
 * Mint an invitation. The rank check is repeated here, server-side, so no
 * caller can invite at or above its own role.
 */
export async function inviteMember(database: D1Database, input: {
  workspaceId: string; managerRole: WorkspaceRole; invitedByUserId: string; email: string; role: string;
}): Promise<{ id: string; email: string; rawToken: string }> {
  const parsed = EmailSchema.safeParse(input.email.trim());
  if (!parsed.success || parsed.data.length > 254) throw new InvitationError('invalid-email');
  let role: WorkspaceRole;
  try { role = requireSubordinateRole(input.role, input.managerRole); }
  catch (error) {
    const code = error instanceof WorkspaceAccessError ? error.code : 'unavailable';
    throw new InvitationError(code === 'invalid-role' ? 'invalid-role' : code === 'forbidden' ? 'forbidden' : 'unavailable');
  }
  try {
    const { invitation, rawToken } = await createInvitation(drizzle(database), {
      id: `inv_${crypto.randomUUID()}`, workspaceId: input.workspaceId, email: parsed.data,
      roleId: role, invitedByUserId: input.invitedByUserId,
    });
    return { id: invitation.id, email: invitation.email, rawToken };
  } catch (error) { throw mapInviteError(error); }
}

export async function listInvitations(database: D1Database, workspaceId: string): Promise<PendingInvitation[]> {
  const rows = await listPendingInvitations(drizzle(database), workspaceId).catch(() => { throw new InvitationError('unavailable'); });
  return rows.map(row => ({ id: row.id, email: row.email, roleId: row.roleId, expiresAt: row.expiresAt.getTime() }))
    .sort((a, b) => a.expiresAt - b.expiresAt || a.email.localeCompare(b.email) || a.id.localeCompare(b.id));
}

async function invitationInWorkspace(database: D1Database, workspaceId: string, invitationId: string) {
  const [row] = await drizzle(database).select({ workspaceId: workspaceInvitations.workspaceId })
    .from(workspaceInvitations).where(eq(workspaceInvitations.id, invitationId)).limit(1);
  if (!row || row.workspaceId !== workspaceId) throw new InvitationError('not-found');
}

/** Rotate the token and expiry; the previous link stops working. */
export async function resendInvitationForWorkspace(database: D1Database, workspaceId: string, invitationId: string): Promise<{ rawToken: string }> {
  await invitationInWorkspace(database, workspaceId, invitationId);
  try { return { rawToken: (await resendInvitation(drizzle(database), invitationId)).rawToken }; }
  catch (error) { throw mapInviteError(error); }
}

export async function cancelInvitationForWorkspace(database: D1Database, workspaceId: string, invitationId: string): Promise<void> {
  await invitationInWorkspace(database, workspaceId, invitationId);
  try { await cancelInvitation(drizzle(database), invitationId); }
  catch (error) { throw mapInviteError(error); }
}

/**
 * Throttle invitation create/resend/cancel: 20 per hour per manager and 50 per
 * day per workspace in the D1 counters. Returns Retry-After seconds when
 * limited, null otherwise.
 */
export async function limitInvitationAction(database: D1Database, input: {
  workspaceId: string; managerId: string;
}, now = Date.now()): Promise<number | null> {
  return rateLimitRetryAfter(await Promise.all([
    consumeRateLimit(database, { bucket: 'workspace-invite-manager', key: await rateLimitKey('invite-manager', input.managerId),
      limit: 20, windowSeconds: 60 * 60 }, now),
    consumeRateLimit(database, { bucket: 'workspace-invite-workspace', key: await rateLimitKey('invite-workspace', input.workspaceId),
      limit: 50, windowSeconds: 24 * 60 * 60 }, now),
  ]));
}

/**
 * Re-check the delegation the invitation promised, as upstream auth-d1 does at
 * redemption: the inviter must still be a member and their *current* role must
 * still be allowed to invite the invitation's role. A removed or demoted
 * inviter revokes the invitation.
 */
async function assertDelegationStillValid(database: D1Database, invitation: InvitationView): Promise<void> {
  const [inviter] = await drizzle(database).select({ roleId: workspaceMembers.roleId }).from(workspaceMembers)
    .where(and(eq(workspaceMembers.workspaceId, invitation.workspaceId), eq(workspaceMembers.userId, invitation.invitedByUserId)))
    .limit(1);
  if (!inviter) throw new InvitationError('forbidden');
  const managerRole = workspaceRoles.find(role => role === inviter.roleId);
  const invitedRole = workspaceRoles.find(role => role === invitation.roleId);
  if (!managerRole || !invitedRole || !assignableWorkspaceRoles(managerRole).includes(invitedRole)) {
    throw new InvitationError('forbidden');
  }
}

async function findMembershipId(database: D1Database, workspaceId: string, userId: string): Promise<string | null> {
  const [row] = await drizzle(database).select({ id: workspaceMembers.id }).from(workspaceMembers)
    .where(and(eq(workspaceMembers.workspaceId, workspaceId), eq(workspaceMembers.userId, userId))).limit(1);
  return row?.id ?? null;
}

/** Whether the user already holds a membership in the workspace. */
export async function hasMembership(database: D1Database, workspaceId: string, userId: string): Promise<boolean> {
  return (await findMembershipId(database, workspaceId, userId)) !== null;
}

/**
 * Redeem for an authenticated user. `verifiedEmail` comes from the session
 * (or the account just created for the invite), never from a form field.
 */
export async function redeemForUser(database: D1Database, input: {
  rawToken: string; userId: string; verifiedEmail: string; emailVerified: boolean; membershipId?: string;
}): Promise<{ workspaceId: string; membershipId: string; alreadyAccepted: boolean }> {
  // The session's verified flag is enforced here, not only on the page that
  // renders the join form: a direct POST must not redeem an unverified address.
  if (input.emailVerified !== true) throw new InvitationError('unverified');
  const invitation = await findInvitation(database, input.rawToken);
  if (!invitation) throw new InvitationError('invalid');
  if (invitation.status === 'accepted') {
    // The package recovers an accepted invite by re-inserting a missing
    // membership. That would undo a removal, so an accepted invite is only an
    // idempotent "joined" answer while the membership is still there; the
    // crash-recovery window is deliberately given up.
    if (normalizeEmail(input.verifiedEmail) !== invitation.email) throw new InvitationError('wrong-email');
    if (invitation.acceptedByUserId !== input.userId) throw new InvitationError('consumed');
    const membershipId = await findMembershipId(database, invitation.workspaceId, input.userId);
    if (!membershipId) throw new InvitationError('consumed');
    return { workspaceId: invitation.workspaceId, membershipId, alreadyAccepted: true };
  }
  await assertDelegationStillValid(database, invitation);
  try {
    const result = await redeemInvitation(drizzle(database), {
      invitationId: invitation.id, rawToken: input.rawToken.trim(),
      userId: input.userId, verifiedEmail: normalizeEmail(input.verifiedEmail), membershipId: input.membershipId,
    });
    return { workspaceId: result.invitation.workspaceId, membershipId: result.membershipId, alreadyAccepted: result.alreadyAccepted };
  } catch (error) {
    if (error instanceof InviteError) throw mapInviteError(error);
    throw error;
  }
}

export type AcceptedInvitation = { workspaceId: string; headers: Headers };

type InviteAccountCreator = {
  createInvitedUser: (input: { inviteEmail: string; name: string; password: string }) => Promise<{ userId: string; headers: Headers }>;
};

async function deleteUnredeemedUser(database: D1Database, userId: string) {
  await database.batch([
    database.prepare('DELETE FROM session WHERE user_id = ?').bind(userId),
    database.prepare('DELETE FROM account WHERE user_id = ?').bind(userId),
    database.prepare('DELETE FROM user WHERE id = ?').bind(userId),
  ]);
}

const MIN_PASSWORD_LENGTH = 8;
const MAX_PASSWORD_LENGTH = 128;

/**
 * Sign-up-on-invite: the only account-creation path. The token is validated
 * before anything is written, and a failed redemption removes the account it
 * just created so no user survives without a membership.
 */
export async function signUpWithInvitation(database: D1Database, accounts: InviteAccountCreator, input: {
  token: string; name: string; password: string; sessionUser?: { id: string; email: string } | null;
}): Promise<AcceptedInvitation> {
  const invitation = await findInvitation(database, input.token);
  if (!invitation) throw new InvitationError('invalid');
  // A signed-in visitor is re-derived server-side, not trusted from the form:
  // they can sign in or redeem, but never mint a second account.
  if (input.sessionUser) {
    throw new InvitationError(normalizeEmail(input.sessionUser.email) === invitation.email ? 'existing-account' : 'wrong-email');
  }
  if (invitation.status === 'expired' || (invitation.status === 'pending' && invitation.expiresAt <= Date.now())) {
    throw new InvitationError('expired');
  }
  if (invitation.status !== 'pending') throw new InvitationError('consumed');
  if (input.password.length < MIN_PASSWORD_LENGTH || input.password.length > MAX_PASSWORD_LENGTH) {
    throw new InvitationError('invalid-password');
  }
  const name = input.name.trim();
  if (!name || name.length > 120) throw new InvitationError('invalid-name');
  if (await accountExistsForEmail(database, invitation.email)) throw new InvitationError('existing-account');

  let created: { userId: string; headers: Headers } | undefined;
  try {
    created = await accounts.createInvitedUser({ inviteEmail: invitation.email, name, password: input.password });
    // The scoped sign-up hook marked this account verified for the invite address.
    await redeemForUser(database, { rawToken: input.token, userId: created.userId, verifiedEmail: invitation.email, emailVerified: true });
  } catch (error) {
    if (created) {
      try { await deleteUnredeemedUser(database, created.userId); }
      catch (cleanupError) {
        // Never pretend the account is gone: report both the original failure
        // and the cleanup failure instead of swallowing either.
        throw new Error('Invitation sign-up failed and the new account could not be removed.', {
          cause: new AggregateError([error, cleanupError]),
        });
      }
    }
    throw error;
  }
  if (!created) throw new InvitationError('unavailable');
  return { workspaceId: invitation.workspaceId, headers: created.headers };
}
