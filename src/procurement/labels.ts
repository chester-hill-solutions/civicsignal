import type { Citation } from './chain';

/**
 * The bilingual words the public procurement surfaces share.
 *
 * The record page and the cited brief must name a source, a coverage state and
 * a cadence the same way. Keeping them here means a brief cannot quietly call
 * CanadaBuys something the record page does not, and neither page repeats the
 * other's table.
 */
export const procurementLabels = {
  en: {
    dataThrough: 'Data through',
    observed: 'Observed',
    sourceCount: (n: number) => n === 1 ? '1 source' : `${n} sources`,
    age: (hours: number) => `${hours} hours old`,
    states: { current: 'Current', stale: 'Stale', partial: 'Partial' },
    fields: { 'end-user': 'End user', 'proactive-disclosure': 'Proactive disclosure' },
    cadences: { daily: 'Daily', weekly: 'Weekly', quarterly: 'Quarterly', unknown: 'Unknown' },
    sources: {
      'canadabuys-tender': 'CanadaBuys tender', 'canadabuys-award': 'CanadaBuys award',
      'canadabuys-contract-history': 'CanadaBuys contract history', 'proactive-disclosure': 'Proactive disclosure',
      fixture: 'Fixture',
    } as Record<Citation['source'], string>,
  },
  fr: {
    dataThrough: 'Données au',
    observed: 'Observé',
    sourceCount: (n: number) => n === 1 ? '1 source' : `${n} sources`,
    age: (hours: number) => `${hours} heures`,
    states: { current: 'À jour', stale: 'Périmé', partial: 'Partiel' },
    fields: { 'end-user': 'Utilisateur final', 'proactive-disclosure': 'Divulgation proactive' },
    cadences: { daily: 'Quotidien', weekly: 'Hebdomadaire', quarterly: 'Trimestriel', unknown: 'Inconnu' },
    sources: {
      'canadabuys-tender': 'Avis d’appel d’offres CanadaBuys', 'canadabuys-award': 'Avis d’attribution CanadaBuys',
      'canadabuys-contract-history': 'Historique des contrats CanadaBuys', 'proactive-disclosure': 'Divulgation proactive',
      fixture: 'Données de test',
    } as Record<Citation['source'], string>,
  },
};
