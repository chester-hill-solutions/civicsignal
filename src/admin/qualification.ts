/** Local, read-only qualification evidence for one source/language lane.
 * Independent manifests are inputs, never inferred from acquired records. */
import { monitoredStagingPublications, publicationCadence } from './publication-monitoring';
import type { FamilyLedger } from './pipeline-ledger';
import type { QualificationExpectation } from './settings';

export type QualificationLanguage = 'en' | 'fr';
export interface OfficialManifest {
  source: string;
  language: QualificationLanguage;
  eventTypes: readonly string[];
  dateRange: { from: string; through: string };
  /** Independently observed official event identities. */
  events: readonly { id: string; date: string; eventType: string }[];
}
export interface QualificationRegistryJob {
  id: string; collection: string; family: string; starts?: { kind?: string; crons?: readonly string[] };
}
export interface QualificationReplay {
  job: string; language: QualificationLanguage; occurrence: string; expectedAt: string; outcome: string;
}
export interface ScheduledQualificationEvidence {
  job: string; language: QualificationLanguage; expectedAt: string; observedAt: string | null; outcome: 'succeeded' | 'failed' | 'skipped';
}
export interface QualificationExpectationScope {
  sourceId: string | null;
  jobId: string | null;
  partition: string | null;
  language: QualificationLanguage | null;
}
export interface QualificationExpectationProjection {
  scope: QualificationExpectationScope;
  state: 'persisted' | 'seeded' | 'invalid' | 'unavailable' | 'unmapped';
  value: QualificationExpectation | null;
}

/** Tuple encoding mirrors the scoped settings identity and never inherits sibling scopes. */
export function qualificationExpectationKey(scope: QualificationExpectationScope): string {
  return JSON.stringify([scope.sourceId, scope.jobId, scope.partition, scope.language]);
}

export interface SourceQualificationCard {
  source: string;
  language: QualificationLanguage;
  eventTypes: readonly string[];
  dateRange: OfficialManifest['dateRange'] | null;
  cadence: string;
  gaps: readonly { id: string; date: string; eventType: string }[];
  lastSuccess: string | null;
  recovery: { state: 'none' | 'skipped' | 'repair-available' | 'replayed'; skippedAt: string | null; detail: string };
  evidence: { independentManifest: boolean; scheduledRuns: number; replayRuns: number };
  /** Configuration metadata only; this never contributes qualification evidence. */
  expectation: QualificationExpectationProjection;
  qualification: 'unqualified' | 'replay-verified' | 'scheduled-shadow';
  blockers: readonly string[];
}

const isoDay = (value: string) => {
  if (!/^\d{4}-\d{2}-\d{2}$/u.test(value)) return false;
  const date = new Date(`${value}T00:00:00Z`);
  return Number.isFinite(date.getTime()) && date.toISOString().slice(0, 10) === value;
};
const verifiedCompletion = (value: string | null, expectedAt: string) => {
  if (!value || !Number.isFinite(Date.parse(value)) || new Date(value).toISOString() !== value) return false;
  return Date.parse(value) >= Date.parse(expectedAt);
};
const idKey = (source: string, language: QualificationLanguage) => `${source}:${language}`;
const cadenceFromJob = (job: QualificationRegistryJob | undefined, language: QualificationLanguage) => {
  if (!job?.starts?.crons?.length) return language === 'fr' ? 'Fréquence inconnue' : 'Cadence unknown';
  return job.starts.crons.map(cron => {
    const match = /^(\d{1,2}) (\d{1,2}) \* \* (\*|[A-Z,-]+)$/u.exec(cron);
    if (!match || Number(match[1]) > 59 || Number(match[2]) > 23) return language === 'fr' ? 'Fréquence inconnue' : 'Cadence unknown';
    const day = match[3] === 'SAT' ? (language === 'fr' ? 'Le samedi à' : 'Saturdays at') : match[3] === '*' ? (language === 'fr' ? 'Tous les jours à' : 'Daily at') : (language === 'fr' ? 'Horaires inconnus' : 'Unknown schedule');
    return `${day} ${String(Number(match[2])).padStart(2, '0')}:${String(Number(match[1])).padStart(2, '0')} UTC`;
  }).join(' · ');
};

function validManifest(manifest: OfficialManifest | undefined): manifest is OfficialManifest {
  if (!manifest || !manifest.source || !manifest.eventTypes.length || !isoDay(manifest.dateRange.from) || !isoDay(manifest.dateRange.through)
    || manifest.dateRange.from > manifest.dateRange.through) return false;
  const ids = new Set<string>();
  return manifest.events.length > 0 && manifest.events.every(event => {
    if (!event.id || !isoDay(event.date) || event.date < manifest.dateRange.from || event.date > manifest.dateRange.through
      || !manifest.eventTypes.includes(event.eventType) || ids.has(event.id)) return false;
    ids.add(event.id);
    return true;
  });
}

/** Compare official identities independently with observed lane identities. */
export function compareOfficialManifest(manifest: OfficialManifest | undefined, observed: ReadonlySet<string> | undefined) {
  if (!validManifest(manifest) || !observed) return null;
  return manifest.events.filter(event => !observed.has(event.id));
}

/** Pure projection: freshness cadence, registry and ledger are all read-only inputs. */
export function buildQualificationCards(input: {
  manifests: readonly OfficialManifest[];
  observed: ReadonlyMap<string, ReadonlySet<string>>;
  jobs: readonly QualificationRegistryJob[];
  ledger: Readonly<Record<string, FamilyLedger | undefined>>;
  replays?: readonly QualificationReplay[];
  /** Independently recorded scheduler evidence; ledger success alone has no language attribution. */
  scheduledEvidence?: readonly ScheduledQualificationEvidence[];
  /** Exact source × job × partition × language identities, with no sibling fallback. */
  expectations?: ReadonlyMap<string, QualificationExpectationProjection>;
}): SourceQualificationCard[] {
  const manifests = new Map(input.manifests.map(item => [idKey(item.source, item.language), item]));
  const sources = [...monitoredStagingPublications.map(source => ({ id: source.id, collection: source.collection })),
    { id: 'gazette-part-ii', collection: 'refresh' }];
  return sources.flatMap(source => (['en', 'fr'] as const).map(language => {
    const manifest = manifests.get(idKey(source.id, language));
    const observed = input.observed.get(idKey(source.id, language));
    const valid = validManifest(manifest);
    const gaps = compareOfficialManifest(manifest, observed) ?? [];
    const job = input.jobs.find(candidate => candidate.collection === source.collection && (source.id === 'gazette-part-ii' ? candidate.id === 'gazette.refresh' : true));
    const expectationScope: QualificationExpectationScope = {
      sourceId: source.id,
      jobId: job?.id ?? null,
      // These cards have no partition dimension today. Null is an exact scope, not a wildcard.
      partition: null,
      language,
    };
    const expectation = input.expectations?.get(qualificationExpectationKey(expectationScope))
      ?? { scope: expectationScope, state: 'unmapped' as const, value: null };
    const family = job && input.ledger[job.family];
    const attempts = family?.allAttempts.filter(attempt => attempt.job === job?.id) ?? [];
    const latestAttempt = attempts[0];
    const skipped = latestAttempt?.outcome === 'skipped' ? latestAttempt : undefined;
    const repairable = latestAttempt?.backfill ? latestAttempt : undefined;
    const replayRuns = (input.replays ?? []).filter(run => run.job === job?.id && run.language === language
      && run.outcome === 'succeeded' && run.occurrence === skipped?.expectedAt);
    // Replay inputs are explicitly synthetic evidence and can never count as a
    // scheduled occurrence, even when they repair the same job's fixture.
    const replayed = replayRuns[0];
    const scheduled = (input.scheduledEvidence ?? []).filter(run => run.job === job?.id && run.language === language).sort((a, b) => b.expectedAt.localeCompare(a.expectedAt));
    const latestScheduled = scheduled[0];
    const verifiedSuccesses = scheduled.filter(run => run.outcome === 'succeeded' && verifiedCompletion(run.observedAt, run.expectedAt));
    const scheduledRuns = verifiedSuccesses.length;
    const lastSuccess = verifiedSuccesses.map(run => run.observedAt!).sort().at(-1) ?? null;
    const blockers: string[] = [];
    if (!manifest) blockers.push('Missing independent official manifest for this language.');
    else if (!valid) blockers.push('Independent official manifest is malformed or inconsistent.');
    if (!observed) blockers.push('No observed-record set for this source and language.');
    if (valid && gaps.length) blockers.push(`${gaps.length} official manifest event(s) absent from observed records.`);
    if (!job) blockers.push('No matching pipeline registry entry.');
    if (!scheduledRuns) blockers.push('No latest successful scheduled evidence with an actual completion time.');
    const recovery = skipped
      ? { state: replayed ? 'replayed' as const : 'skipped' as const, skippedAt: skipped.expectedAt, detail: replayed ? `Occurrence ${skipped.expectedAt} was skipped; successful synthetic replay repaired missed event ${replayed.occurrence}. Scheduled recovery remains unproven.` : `Occurrence ${skipped.expectedAt} was skipped; no matching successful synthetic repair is recorded.` }
      : replayed
        ? { state: 'replayed' as const, skippedAt: null, detail: `Successful synthetic replay repaired missed event ${replayed.occurrence}; scheduled recovery remains unproven.` }
        : repairable
          ? { state: 'repair-available' as const, skippedAt: null, detail: `Failed occurrence ${repairable.expectedAt} permits operator backfill after cause is understood.` }
          : { state: 'none' as const, skippedAt: null, detail: 'No recorded repair evidence.' };
    const latestLedgerSuccess = attempts.find(attempt => attempt.outcome === 'succeeded');
    const latestCompletionMatchesLedger = latestAttempt?.outcome === 'succeeded'
      && latestLedgerSuccess?.expectedAt === latestScheduled?.expectedAt
      && latestScheduled?.outcome === 'succeeded'
      && verifiedCompletion(latestScheduled.observedAt, latestScheduled.expectedAt);
    const qualified = Boolean(valid && observed && job && scheduledRuns > 0 && gaps.length === 0 && latestCompletionMatchesLedger);
    return {
      source: source.id, language,
      eventTypes: manifest?.eventTypes ?? [], dateRange: manifest?.dateRange ?? null,
      cadence: source.id === 'gazette-part-ii' ? cadenceFromJob(job, language) : publicationCadence(source.collection, language), gaps,
      lastSuccess, recovery,
      evidence: { independentManifest: Boolean(manifest), scheduledRuns, replayRuns: replayRuns.length },
      expectation,
      qualification: qualified ? 'scheduled-shadow' : replayed && valid && observed && gaps.length === 0 && job ? 'replay-verified' : 'unqualified',
      blockers,
    };
  }));
}
