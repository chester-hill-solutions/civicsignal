import { z } from 'zod';
import {
  citationSchema, moneyValueSchema, procurementRoles, publicCoverageFor,
  type ProcurementChain, type ProcurementRole,
} from './chain';

/**
 * Public page components as data.
 *
 * These builders are the contract between the read model and the React
 * components. They are deliberately separate from the route so the Who, award
 * and coverage blocks can be tested against the fixture before P2.1 exists.
 * FIN-16 is not part of any public view.
 */

const text = z.string().trim().min(1);
const optionalText = z.string().trim().min(1).nullable();
const localized = z.strictObject({ en: text, fr: text });

export const procurementRoleLabels: Record<ProcurementRole, { en: string; fr: string }> = {
  buyer: { en: 'Buyer', fr: 'Acheteur' },
  'contracting-authority': { en: 'Contracting authority', fr: 'Autorité contractante' },
  'end-user': { en: 'End user', fr: 'Utilisateur final' },
};

export const whoOrganizationSchema = z.strictObject({
  id: text,
  nameEn: text,
  nameFr: optionalText,
  stated: z.literal(true),
  citation: citationSchema,
});
export type WhoOrganization = z.infer<typeof whoOrganizationSchema>;

export const whoRoleSchema = z.strictObject({
  role: z.enum(procurementRoles),
  label: localized,
  organizations: z.array(whoOrganizationSchema),
  stated: z.boolean(),
  conflict: z.boolean(),
});
export type WhoRole = z.infer<typeof whoRoleSchema>;

export const whoBlockSchema = z.strictObject({
  roles: z.array(whoRoleSchema).length(3),
  conflictCount: z.number().int().nonnegative(),
  unstatedLabel: localized,
});
export type WhoBlock = z.infer<typeof whoBlockSchema>;

export function toWhoBlock(chain: ProcurementChain): WhoBlock {
  const roles = procurementRoles.map(role => {
    const organizations = chain.organizations.filter(org => org.role === role).map(org => whoOrganizationSchema.parse({
      id: org.id, nameEn: org.nameEn, nameFr: org.nameFr, stated: true as const, citation: org.citation,
    }));
    return whoRoleSchema.parse({
      role, label: procurementRoleLabels[role], organizations,
      stated: organizations.length > 0,
      conflict: new Set(organizations.map(org => org.id)).size > 1,
    });
  });
  return whoBlockSchema.parse({
    roles,
    conflictCount: roles.filter(role => role.conflict).length,
    unstatedLabel: { en: 'Not stated in the notice', fr: 'Non indiqué dans l’avis' },
  });
}

export const contractHistoryRowSchema = z.strictObject({
  contractNumber: text,
  title: text,
  url: z.url({ protocol: /^https$/ }),
  retrievalDate: z.iso.date(),
  citation: citationSchema,
});
export type ContractHistoryRow = z.infer<typeof contractHistoryRowSchema>;

export const awardHistorySchema = z.strictObject({
  awards: z.array(z.strictObject({
    contractNumber: text,
    awardedAt: z.string().regex(/^\d{4}-\d{2}-\d{2}$/).nullable(),
    amount: z.number().nonnegative().nullable(),
    currency: optionalText,
    dateAnomaly: z.boolean(),
    citation: citationSchema,
  })),
  values: z.array(moneyValueSchema),
  contractHistory: z.strictObject({
    state: z.enum(['connected', 'not-connected']),
    matches: z.array(contractHistoryRowSchema),
    note: localized,
  }),
  proactiveOmitted: z.literal(true),
  fin16Public: z.literal(false),
});
export type AwardHistory = z.infer<typeof awardHistorySchema>;

export function toAwardHistory(chain: ProcurementChain, rows: ContractHistoryRow[] = []): AwardHistory {
  const matches = rows.filter(row => chain.awards.some(award => award.contractNumber === row.contractNumber));
  return awardHistorySchema.parse({
    awards: chain.awards.map(award => ({
      contractNumber: award.contractNumber,
      awardedAt: award.awardedAt,
      amount: award.amount,
      currency: award.currency,
      dateAnomaly: award.dateAnomaly,
      citation: award.citation,
    })),
    values: chain.money?.values ?? [],
    contractHistory: {
      state: matches.length ? 'connected' : 'not-connected',
      matches,
      note: matches.length
        ? { en: 'Contract history is shown only where the contract number matches exactly.', fr: 'L’historique du contrat n’est affiché que lorsque le numéro de contrat correspond exactement.' }
        : { en: 'Contract history is not connected for this chain. Award notices are the public award record.', fr: 'L’historique du contrat n’est pas relié pour cette chaîne. Les avis d’attribution constituent le dossier public d’attribution.' },
    },
    proactiveOmitted: true,
    fin16Public: false,
  });
}

export const coveragePartialFieldSchema = z.strictObject({
  field: text,
  source: z.enum(['canadabuys-tender', 'proactive-disclosure']),
  covered: z.number().int().nonnegative(),
  total: z.number().int().nonnegative(),
  note: localized,
});
export type CoveragePartialField = z.infer<typeof coveragePartialFieldSchema>;

export const coverageViewSchema = z.strictObject({
  state: z.enum(['current', 'stale', 'partial']),
  asOf: z.iso.datetime({ offset: true }),
  ageHours: z.number().nonnegative(),
  staleAfterHours: z.number().int().positive(),
  sourceDates: z.array(z.strictObject({
    sourceUrl: z.url(),
    observedAt: z.iso.datetime({ offset: true }),
    cadence: z.enum(['daily', 'weekly', 'quarterly', 'unknown']),
  })),
  partialFields: z.array(coveragePartialFieldSchema),
  notes: z.array(localized),
  observation: z.strictObject({
    state: z.enum(['observed', 'not-observed-in-import']),
    note: localized,
    removedByBuyer: z.literal(false),
  }),
  closingTimeZone: z.literal('not-stated'),
});
export type CoverageView = z.infer<typeof coverageViewSchema>;

export function toCoverageView(chain: ProcurementChain, now?: string | Date): CoverageView {
  // Serve-time: publicCoverageFor recomputes age/state from the stored
  // source timestamps against `now` (default: current time); the stored
  // frozen age/state in coverage_json do not override it.
  const coverage = publicCoverageFor(chain.coverage, now);
  const noted = chain.observationNote ?? (chain.observationState === 'not-observed-in-import' ? {
    en: 'This record was not observed in the latest import. That does not mean the buyer removed it.',
    fr: 'Ce document n’a pas été observé dans la dernière importation. Cela ne signifie pas que l’acheteur l’a retiré.',
  } : { en: 'Observed in the latest import.', fr: 'Observé dans la dernière importation.' });
  return coverageViewSchema.parse({
    state: coverage.state,
    asOf: coverage.asOf,
    ageHours: coverage.ageHours,
    staleAfterHours: coverage.staleAfterHours,
    // The chain's own evidence. The materialization-wide set stays on the
    // coverage model (labelled) but is not this record's source list.
    sourceDates: (coverage.usedSources ?? coverage.sources).map(source => ({
      sourceUrl: source.sourceUrl, observedAt: source.observedAt, cadence: source.cadence,
    })),
    partialFields: coverage.fields.filter(field => field.covered < field.total).map(field => coveragePartialFieldSchema.parse({
      field: field.field,
      // end-user coverage comes from the CanadaBuys tender export; proactive
      // disclosure is its own archived source. Naming the source keeps a
      // partial freshness line actionable instead of only saying "partial".
      source: field.field === 'end-user' ? 'canadabuys-tender' : 'proactive-disclosure',
      covered: field.covered,
      total: field.total,
      note: field.note,
    })),
    notes: coverage.notes,
    observation: { state: chain.observationState, note: noted, removedByBuyer: false },
    closingTimeZone: 'not-stated',
  });
}

export type PublicPageComponents = {
  who: WhoBlock;
  awardHistory: AwardHistory;
  coverage: CoverageView;
};

export function toPublicPageComponents(chain: ProcurementChain, contractHistoryRows: ContractHistoryRow[] = [], now?: string | Date): PublicPageComponents {
  return {
    who: toWhoBlock(chain),
    awardHistory: toAwardHistory(chain, contractHistoryRows),
    coverage: toCoverageView(chain, now),
  };
}