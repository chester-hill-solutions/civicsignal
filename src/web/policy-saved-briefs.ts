import { z } from 'zod';
import { briefSkeletonMaxBulletLength, briefSkeletonMaxBullets, briefSkeletonMaxHeadingLength, briefSkeletonMaxSections, type BriefSkeleton } from './policy-brief';
import { policyEvidenceSources, policyRevisionBases } from './policy-source-evidence';

const language = z.enum(['en', 'fr']);
const uuid = z.uuid();
const unique = (keys: string[]) => new Set(keys).size === keys.length;

export const briefRevisionReasonMaxLength = 500;
export const briefRevisionReasonInput = z.string().trim().min(1).max(briefRevisionReasonMaxLength);

export const policyBriefSkeletonInput = z.object({ sections: z.array(z.object({
  heading: z.string().trim().min(1).max(briefSkeletonMaxHeadingLength),
  bullets: z.array(z.object({
    text: z.string().trim().min(1).max(briefSkeletonMaxBulletLength),
    sourceKey: z.string().min(1).max(1500).optional(),
  })).max(briefSkeletonMaxBullets),
})).max(briefSkeletonMaxSections) });

export const savePolicyBriefInput = z.object({
  operationId: uuid,
  language,
  sourceKeys: z.array(z.string().min(1).max(1500)).min(1).max(24).refine(unique),
  noteIds: z.array(uuid).max(20).refine(unique),
  checkKeys: z.array(z.string().min(1).max(100)).max(10).refine(unique),
  skeleton: policyBriefSkeletonInput.optional(),
  expectedFingerprint: z.string().regex(/^[a-f0-9]{64}$/u),
  revision: z.object({
    parentBriefId: uuid,
    reason: briefRevisionReasonInput,
  }).optional(),
});

export const briefSkeletonRequestInput = z.object({
  language,
  sourceKeys: z.array(z.string().min(1).max(1500)).min(1).max(24).refine(unique),
  noteIds: z.array(uuid).max(20).refine(unique),
});

export function skeletonKeysInSelection(skeleton: BriefSkeleton, sourceKeys: readonly string[]): boolean {
  const allowed = new Set(sourceKeys);
  return skeleton.sections.every(section => section.bullets.every(bullet => !bullet.sourceKey || allowed.has(bullet.sourceKey)));
}

export type SavePolicyBriefInput = z.infer<typeof savePolicyBriefInput>;
