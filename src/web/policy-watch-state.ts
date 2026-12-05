import type { GazetteLanguage } from './policy-gazette';
import type { PolicySetupDraft } from './policy-setup';

export const policyWatchLanguages = ['en', 'fr'] as const;

/**
 * The four states a setup term can be in once a file exists.
 *
 * - watching: a Gazette lane exists and the term carries no exclusions.
 * - saved-not-watching: the term was saved in setup, but no lane exists because
 *   Gazette checks were unavailable for this workspace.
 * - not-watching-exclusions: the term has exclusions, so Gazette watch cannot
 *   apply it. Setup never creates a lane for it.
 * - watching-with-exclusions: a lane exists for a term that now carries
 *   exclusions. This is the read-time reconciliation state for older lanes; it
 *   requires an explicit acknowledgement instead of deleting the lane.
 */
export type PolicyWatchStateKind = 'watching' | 'saved-not-watching' | 'not-watching-exclusions' | 'watching-with-exclusions';

export type PolicyWatchLane = { language: GazetteLanguage; term: string; version: string };

export type PolicyWatchState = {
  language: GazetteLanguage;
  term: string;
  exclusions: string[];
  kind: PolicyWatchStateKind;
  laneVersion: string | null;
  lanePresent: boolean;
  createdBySetup: boolean;
  acknowledgementRequired: boolean;
};

type SetupWatchSource = Pick<PolicySetupDraft, 'termEn' | 'termFr' | 'exclusionsEn' | 'exclusionsFr'>;

const terms = { en: 'termEn', fr: 'termFr' } as const;
const exclusions = { en: 'exclusionsEn', fr: 'exclusionsFr' } as const;

export function isWatching(state: Pick<PolicyWatchState, 'kind'>) {
  return state.kind === 'watching' || state.kind === 'watching-with-exclusions';
}

/**
 * Derive the per-language watch state from the saved setup draft, the locales
 * confirmed into lanes, and the lanes that currently exist.
 *
 * The lane is authoritative for whether a watch is live; the setup record is
 * authoritative for the term, its exclusions, and whether a missing lane was
 * expected. Existing lanes are never removed by this function.
 */
export function derivePolicyWatchStates(
  draft: SetupWatchSource,
  createdLocales: readonly GazetteLanguage[],
  lanes: readonly PolicyWatchLane[],
): PolicyWatchState[] {
  const created = new Set(createdLocales);
  const lanesByLanguage = new Map(lanes.map(lane => [lane.language, lane]));

  return policyWatchLanguages.flatMap(language => {
    const term = draft[terms[language]];
    if (!term) return [];
    const stateExclusions = draft[exclusions[language]];
    const lane = lanesByLanguage.get(language);
    const hasExclusions = stateExclusions.length > 0;
    const kind: PolicyWatchStateKind = hasExclusions
      ? lane && created.has(language) ? 'watching-with-exclusions' : 'not-watching-exclusions'
      : lane || created.has(language) ? 'watching'
        : 'saved-not-watching';
    return [{
      language,
      term,
      exclusions: stateExclusions,
      kind,
      laneVersion: lane?.version ?? null,
      lanePresent: Boolean(lane),
      createdBySetup: created.has(language),
      acknowledgementRequired: kind === 'watching-with-exclusions',
    }];
  });
}

export function hasPendingWatchAcknowledgement(states: readonly PolicyWatchState[]) {
  return states.some(state => state.acknowledgementRequired);
}

/** Legacy files without a setup record still have lanes; treat them as watching. */
export function laneWatchStates(lanes: readonly PolicyWatchLane[]): PolicyWatchState[] {
  return policyWatchLanguages.flatMap(language => {
    const lane = lanes.find(item => item.language === language);
    return lane ? [{
      language, term: lane.term, exclusions: [], kind: 'watching' as const, laneVersion: lane.version,
      lanePresent: true, createdBySetup: false, acknowledgementRequired: false,
    }] : [];
  });
}
