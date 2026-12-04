import { z } from 'zod';
import { gazetteTermsForm } from './policy-gazette';

const term = gazetteTermsForm.shape.termEn;
const optionalTerm = z.string().trim().pipe(z.union([z.literal(''), term]));
const exclusions = z.array(term).max(5);

export const policySetupDraftSchema = z.strictObject({
  title: z.string().trim().max(160),
  question: z.string().trim().max(2000),
  termEn: optionalTerm,
  termFr: optionalTerm,
  exclusionsEn: exclusions,
  exclusionsFr: exclusions,
});

export const readyPolicySetupDraftSchema = policySetupDraftSchema.extend({
  title: policySetupDraftSchema.shape.title.min(1),
  question: policySetupDraftSchema.shape.question.min(1),
}).superRefine((draft, context) => {
  if (draft.exclusionsEn.length && !draft.termEn) {
    context.addIssue({ code: 'custom', path: ['termEn'], message: 'Enter the English term before adding English exclusions.' });
  }
  if (draft.exclusionsFr.length && !draft.termFr) {
    context.addIssue({ code: 'custom', path: ['termFr'], message: 'Enter the French term before adding French exclusions.' });
  }
});

export type PolicySetupDraft = z.infer<typeof policySetupDraftSchema>;
