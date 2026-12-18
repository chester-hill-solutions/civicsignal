import { z } from 'zod';
import { policySetupDraftSchema, type PolicySetupDraft } from './policy-setup';

/** Same field validation as guided setup, with the file title deliberately outside criteria. */
export const policyCriteriaSchema = policySetupDraftSchema.omit({ title: true });
export type PolicyCriteria = z.infer<typeof policyCriteriaSchema>;

export const policyCriteriaOriginSchema = z.enum(['setup', 'legacy-seed', 'edit']);
export type PolicyCriteriaOrigin = z.infer<typeof policyCriteriaOriginSchema>;

export const policyCriteriaEditSchema = z.strictObject({
  fileId: z.string().trim().min(1).max(300),
  expectedRevisionId: z.string().min(1).max(500),
  expectedVersion: z.number().int().positive(),
  operationId: z.uuid(),
  reason: z.string().trim().min(1).max(1000),
  criteria: policyCriteriaSchema,
});

export const policyCriteriaPreviewSchema = z.strictObject({
  fileId: z.string().trim().min(1).max(300),
  criteria: policyCriteriaSchema,
  windowDays: z.number().int().min(1).max(30).default(30),
});

export type PolicyCriteriaRevision = {
  workspaceId: string;
  fileId: string;
  revisionId: string;
  sequence: number;
  previousRevisionId: string | null;
  criteria: PolicyCriteria;
  origin: PolicyCriteriaOrigin;
  actorUserId: string | null;
  createdAt: number;
  reason: string;
  operationId: string;
};

export type PolicyCriteriaRecord = {
  revision: PolicyCriteriaRevision;
  headVersion: number;
};

export function criteriaFromSetupDraft(draft: PolicySetupDraft): PolicyCriteria {
  const { question, termEn, termFr, exclusionsEn, exclusionsFr } = policySetupDraftSchema.parse(draft);
  return { question, termEn, termFr, exclusionsEn, exclusionsFr };
}

/** Gazette's current adapter supports one positive term per language, but not exclusions. */
export function eligiblePolicyCriteriaGazetteLanguages(criteria: PolicyCriteria): Array<'en' | 'fr'> {
  return (['en', 'fr'] as const).filter(language =>
    Boolean(language === 'en' ? criteria.termEn : criteria.termFr)
      && (language === 'en' ? criteria.exclusionsEn : criteria.exclusionsFr).length === 0);
}

export function policyCriteriaJson(criteria: PolicyCriteria): string {
  const parsed = policyCriteriaSchema.parse(criteria);
  return JSON.stringify({
    question: parsed.question,
    termEn: parsed.termEn,
    termFr: parsed.termFr,
    exclusionsEn: parsed.exclusionsEn,
    exclusionsFr: parsed.exclusionsFr,
  });
}
