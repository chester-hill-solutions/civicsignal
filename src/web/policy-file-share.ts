import { z } from 'zod';

/** Client-safe contract for member-only policy-file shares (B1). */
export const policyFileShareDurations = [7, 30] as const;
export type PolicyFileShareDuration = typeof policyFileShareDurations[number];

export const policyFileShareTokenSchema = z.string().regex(/^[A-Za-z0-9_-]{43}$/u);

export const createPolicyFileShareInput = z.object({
  durationDays: z.union([z.literal(7), z.literal(30)]),
});
export type CreatePolicyFileShareInput = z.infer<typeof createPolicyFileShareInput>;

export const policyFileShareSchema = z.object({
  id: z.uuid(),
  createdBy: z.string(),
  createdAt: z.number().int().nonnegative(),
  expiresAt: z.number().int().positive(),
  revokedAt: z.number().int().positive().nullable(),
  status: z.enum(['active', 'expired', 'revoked']),
  accessCount: z.number().int().nonnegative(),
  canRevoke: z.boolean(),
});
export type PolicyFileShare = z.infer<typeof policyFileShareSchema>;

export const createdPolicyFileShareSchema = policyFileShareSchema.extend({
  /** Returned once at creation; only its hash is stored. */
  token: policyFileShareTokenSchema,
});
export type CreatedPolicyFileShare = z.infer<typeof createdPolicyFileShareSchema>;

export function policyFileShareStatus(share: Pick<PolicyFileShare, 'expiresAt' | 'revokedAt'>, now: number) {
  if (share.revokedAt !== null) return 'revoked' as const;
  return share.expiresAt <= now ? 'expired' as const : 'active' as const;
}

export function policyFileSharePath(token: string) {
  return `/workspaces/share/${encodeURIComponent(token)}`;
}
