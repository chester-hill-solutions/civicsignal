import { asCapabilityId, requireActorCapability, type ApiKeyAuthorizationActor } from '@chester-hill-solutions/auth';
import { verifyApiKey } from '@chester-hill-solutions/auth-d1';
import type { MeteredCustomer } from '@chester-hill-solutions/api-billing';
import { drizzle } from 'drizzle-orm/d1';
import { integer, sqliteTable, text } from 'drizzle-orm/sqlite-core';
import { isExpiredTemporaryKey } from './temporary-keys';
import type { Env } from './types';

export const RETRIEVE_CAPABILITY = asCapabilityId('civicsignal.retrieve');

// The product owns its plan. CHS auth owns workspace and key identity.
export const workspaceBilling = sqliteTable('civic_workspace_billing', {
  workspaceId: text('workspace_id').primaryKey(),
  plan: text('plan', { enum: ['free', 'metered', 'enterprise'] }).notNull(),
  fuseLimit: integer('fuse_limit').notNull(),
  fuseSoftWarn: integer('fuse_soft_warn', { mode: 'boolean' }).notNull(),
  stripeCustomerId: text('stripe_customer_id'),
  enabled: integer('enabled', { mode: 'boolean' }).notNull(),
});

/** Columns of the joined key/billing read; a missing billing row leaves them null. */
type KeyBillingRow = {
  plan: 'free' | 'metered' | 'enterprise' | null;
  fuse_limit: number | null;
  fuse_soft_warn: number | null;
  stripe_customer_id: string | null;
  enabled: number | null;
  expires_at: number | null;
};

export interface RetrievalIdentity {
  actor: ApiKeyAuthorizationActor;
  customer: MeteredCustomer;
}

export class AccessError extends Error {
  constructor(readonly code: string, message: string, readonly status: number) {
    super(message);
    this.name = 'AccessError';
  }
}

/** The two 401 messages in French; every other error (403, 503, …) stays English. */
const AUTH_401_FR = {
  KEY_REQUIRED: 'Une clé API Bearer est requise.',
  KEY_INVALID: 'La clé API est invalide, expirée ou révoquée.',
} as const;

/**
 * The only localized API error text. Accept-Language decides French for fr or
 * fr-*; anything else keeps the English message. `code`, correlationId and
 * timestamp are untouched because only the message changes.
 */
function authErrorMessage(request: Request, code: keyof typeof AUTH_401_FR, english: string): string {
  const accepted = request.headers.get('Accept-Language')?.split(',')[0]?.trim().split(';')[0]?.trim().toLowerCase() ?? '';
  return accepted === 'fr' || accepted.startsWith('fr-') ? AUTH_401_FR[code] : english;
}

export async function authenticateRequest(env: Env, request: Request): Promise<RetrievalIdentity> {
  const authorization = request.headers.get('Authorization');
  if (!authorization) throw new AccessError('KEY_REQUIRED', authErrorMessage(request, 'KEY_REQUIRED', 'A Bearer API key is required.'), 401);
  const secret = /^Bearer\s+(\S+)$/i.exec(authorization)?.[1];
  if (!secret) throw new AccessError('KEY_INVALID', authErrorMessage(request, 'KEY_INVALID', 'The authorization header is invalid.'), 401);
  if (isExpiredTemporaryKey(secret)) throw new AccessError('KEY_INVALID', authErrorMessage(request, 'KEY_INVALID', 'The temporary key has expired or is invalid.'), 401);
  if (secret.startsWith('pk_')) {
    throw new AccessError('WRONG_KEY_KIND', 'A public browser key cannot authorize this route.', 403);
  }
  const authDb = env.AUTH_DB ?? env.CIVIC_DB;
  if (!authDb) throw new AccessError('AUTH_UNAVAILABLE', 'Authorization is unavailable.', 503);

  const db = drizzle(authDb);
  const actor = await verifyApiKey(db, secret).catch(() => {
    throw new AccessError('AUTH_UNAVAILABLE', 'Authorization is unavailable.', 503);
  });
  if (!actor) throw new AccessError('KEY_INVALID', authErrorMessage(request, 'KEY_INVALID', 'The API key is unknown or revoked.'), 401);
  try {
    requireActorCapability(actor, RETRIEVE_CAPABILITY);
  } catch {
    throw new AccessError('CAPABILITY_REQUIRED', 'The key does not permit corpus retrieval.', 403);
  }
  // One joined read on the verified key row and its billing profile: the
  // expiry check costs no extra round trip.
  const row = await authDb.prepare(`SELECT b.plan, b.fuse_limit, b.fuse_soft_warn,
      b.stripe_customer_id, b.enabled, k.expires_at
    FROM workspace_api_key k
    LEFT JOIN civic_workspace_billing b ON b.workspace_id = k.workspace_id
    WHERE k.id = ? AND k.workspace_id = ?`)
    .bind(actor.keyId, actor.workspaceId).first<KeyBillingRow>().catch(() => {
      throw new AccessError('AUTH_UNAVAILABLE', 'Authorization is unavailable.', 503);
    });
  // The key vanished between verification and this read.
  if (!row) throw new AccessError('KEY_INVALID', authErrorMessage(request, 'KEY_INVALID', 'The API key is unknown or revoked.'), 401);
  if (row.plan === null || row.enabled === null || !row.enabled) {
    throw new AccessError('WORKSPACE_DISABLED', 'The workspace is unavailable.', 403);
  }
  // A recorded expiry is enforced even when the hash verified. Same answer as
  // a revoked key, so the response does not distinguish the states.
  if (row.expires_at !== null && row.expires_at <= Date.now()) {
    throw new AccessError('KEY_INVALID', authErrorMessage(request, 'KEY_INVALID', 'The API key is unknown or revoked.'), 401);
  }
  return {
    actor,
    customer: {
      id: actor.workspaceId,
      plan: row.plan,
      fuseLimit: row.fuse_limit ?? 0,
      fuseSoftWarn: Boolean(row.fuse_soft_warn),
      stripeCustomerId: row.stripe_customer_id ?? undefined,
    },
  };
}
