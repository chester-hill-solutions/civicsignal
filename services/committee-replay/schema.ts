import { z } from 'zod';
import { refSchema } from '../federal-register/inventory';
import { occurrence } from '../weekly-archive/refresh';

export const BASE = 'weekly/committee-replay';

export const replayPayload = z.object({ scheduledTime: occurrence, mode: z.literal('replay').default('replay') });
export const noticesPayload = z.object({
  scheduledTime: occurrence, mode: z.literal('notices'),
  noticesMaxCommittees: z.number().int().positive().optional(),
});
export const payload = z.preprocess(
  value => value && typeof value === 'object' && !('mode' in value) ? { ...value, mode: 'replay' } : value,
  z.discriminatedUnion('mode', [replayPayload, noticesPayload]),
);

export const outcome = z.enum(['verified', 'partial', 'refused', 'challenged', 'timeout', 'not-modified']);

export const noticesReport = z.object({
  scope: z.literal('notices'),
  phase: z.literal('complete'),
  complete: z.literal(true),
  notices: z.object({
    occurrence: z.string().regex(/^committee-notices-\d+$/u),
    manifest: refSchema,
    previousManifest: refSchema.nullable(),
    lastGood: refSchema.nullable(),
    coverage: z.object({
      session: z.string(),
      noticesPerLanguage: z.object({ en: z.number().int().nonnegative(), fr: z.number().int().nonnegative() }),
      paired: z.number().int().nonnegative(),
      linkedOriginals: z.literal('deferred'),
    }).passthrough(),
    outcomes: z.object({
      verified: z.number().int().nonnegative(), partial: z.number().int().nonnegative(),
      refused: z.number().int().nonnegative(), challenged: z.number().int().nonnegative(),
      timeout: z.number().int().nonnegative(), 'not-modified': z.number().int().nonnegative(),
    }),
    failures: z.array(z.object({
      url: z.string().url(), outcome, httpStatus: z.number().int().nullable(),
      checkedAt: z.string(), attempts: z.number().int().positive(), lastGood: z.boolean(),
    })),
    replayed: z.literal(true),
    sourcesVerified: z.number().int().nonnegative(),
    bytesVerified: z.number().int().nonnegative(),
    requests: z.number().int().nonnegative(),
    reused: z.number().int().nonnegative(),
  }),
});

export const replayReport = z.object({
  scope: z.literal('offline-replay'),
  phase: z.literal('complete'),
  complete: z.literal(true),
  originalsVerified: z.number().int().positive(),
  publicationParts: z.object({ pages: z.number().int().positive(), restored: z.array(z.object({
    url: z.string().url(), archivedSha256: z.string().regex(/^[a-f0-9]{64}$/u),
    downloadIndexSha256: z.string().regex(/^[a-f0-9]{64}$/u).nullable(),
  })) }),
  materialization: z.object({ materialized: z.literal(true), sourceEquivalent: z.literal(true) }),
  servingTestsPassed: z.literal(1),
  servingState: refSchema.refine(ref => ref.key === `${BASE}/manifests/${ref.sha256}.json`),
});
