/** Independent M12 monitoring scorecard. Ground truth and serving evidence are separate inputs. */
export type M12Split = 'calibration' | 'holdout';
export type M12Origin = 'official' | 'synthetic';
export type M12Truth = 'relevant' | 'irrelevant' | 'unknown';
export interface M12Case {
  id: string;
  developmentId: string;
  split: M12Split;
  origin: M12Origin;
  family: string;
  language: 'en' | 'fr' | 'both' | 'unknown';
  severity: 'critical' | 'urgent' | 'digest' | 'unknown';
  truth: M12Truth;
  /** Official source availability; null means genuinely unknown, never inferred from ingestion. */
  officialAvailableAt: string | null;
}
export interface M12Prediction {
  caseId: string;
  reachedCorrectFile: boolean | null;
  onTime: boolean | null;
  channel: 'urgent' | 'digest' | 'none' | 'unknown';
  actionable: boolean | null;
  useful: boolean | null;
  ingestedAt: string | null;
  acceptedAt: string | null;
}
export interface M12Dataset { version: string; cases: M12Case[]; predictions: M12Prediction[] }
type Fraction = { numerator: number; denominator: number; value: number | null };
type Slice = { cases: number; relevantCases: number; unknownTruth: number; recall: Fraction; urgentPrecision: Fraction; urgentJudgmentsMissing: number; digestUsefulness: Fraction; digestJudgmentsMissing: number; criticalMisses: number; lag: { availabilityToAcceptance: Timing; ingestionToAcceptance: Timing } };
type Timing = { known: number; missing: number; p95Minutes: number | null };
const fraction = (n: number, d: number): Fraction => ({ numerator: n, denominator: d, value: d ? n / d : null });
const timestamp = (v: unknown): v is string => typeof v === 'string' && /^\d{4}-\d{2}-\d{2}T\d{2}:\d{2}:\d{2}(?:\.\d+)?(?:Z|[+-]\d{2}:\d{2})$/.test(v) && Number.isFinite(Date.parse(v));
const nullableBoolean = (v: unknown): v is boolean | null => v === null || typeof v === 'boolean';

function validate(input: unknown): asserts input is M12Dataset {
  if (!input || typeof input !== 'object' || Array.isArray(input)) throw new Error('Invalid M12 dataset object');
  const data = input as Record<string, unknown>;
  if (typeof data.version !== 'string' || !data.version || !Array.isArray(data.cases) || !Array.isArray(data.predictions)) throw new Error('Invalid M12 dataset fields');
  const ids = new Set<string>();
  const developmentSplits = new Map<string, M12Split>();
  for (const raw of data.cases) {
    if (!raw || typeof raw !== 'object' || Array.isArray(raw)) throw new Error('Invalid case object');
    const c = raw as Record<string, unknown>;
    if (typeof c.id !== 'string' || !c.id || ids.has(c.id)) throw new Error(`Missing or duplicate case id: ${String(c.id)}`);
    ids.add(c.id);
    if (typeof c.developmentId !== 'string' || !c.developmentId || typeof c.split !== 'string' || !['calibration', 'holdout'].includes(c.split) || typeof c.origin !== 'string' || !['official', 'synthetic'].includes(c.origin) || typeof c.truth !== 'string' || !['relevant', 'irrelevant', 'unknown'].includes(c.truth)) throw new Error(`Invalid case metadata: ${c.id}`);
    const priorSplit = developmentSplits.get(c.developmentId);
    if (priorSplit && priorSplit !== c.split) throw new Error(`Development leaks across splits: ${c.developmentId}`);
    if (priorSplit) throw new Error(`Duplicate developmentId: ${c.developmentId}`);
    developmentSplits.set(c.developmentId, c.split as M12Split);
    if (typeof c.family !== 'string' || !c.family || typeof c.language !== 'string' || !['en', 'fr', 'both', 'unknown'].includes(c.language) || typeof c.severity !== 'string' || !['critical', 'urgent', 'digest', 'unknown'].includes(c.severity)) throw new Error(`Invalid case strata: ${c.id}`);
    if (!(c.officialAvailableAt === null || timestamp(c.officialAvailableAt))) throw new Error(`Invalid officialAvailableAt: ${c.id}`);
  }
  const seen = new Set<string>();
  for (const raw of data.predictions) {
    if (!raw || typeof raw !== 'object' || Array.isArray(raw)) throw new Error('Invalid prediction object');
    const p = raw as Record<string, unknown>;
    if (typeof p.caseId !== 'string' || !ids.has(p.caseId) || seen.has(p.caseId)) throw new Error(`Unexpected or duplicate prediction: ${String(p.caseId)}`);
    seen.add(p.caseId);
    if (typeof p.channel !== 'string' || !['urgent', 'digest', 'none', 'unknown'].includes(p.channel)) throw new Error(`Invalid prediction channel: ${p.caseId}`);
    for (const field of ['reachedCorrectFile', 'onTime', 'actionable', 'useful']) if (!nullableBoolean(p[field])) throw new Error(`Invalid ${field}: ${p.caseId}`);
    for (const field of ['ingestedAt', 'acceptedAt']) if (!(p[field] === null || timestamp(p[field]))) throw new Error(`Invalid ${field}: ${p.caseId}`);
  }
}

function timing(values: number[], expected: number): Timing {
  values.sort((a, b) => a - b);
  return { known: values.length, missing: expected - values.length, p95Minutes: values.length ? values[Math.ceil(values.length * .95) - 1]! : null };
}

/** Missing predictions stay misses. Unjudged alerts are excluded from judged precision/usefulness. */
export function scoreM12(input: unknown) {
  validate(input);
  const predictions = new Map(input.predictions.map((p) => [p.caseId, p]));
  // Parse and derive each case's two lag measures once; strata only aggregate these values.
  const lagByCase = new Map(input.cases.map((c) => {
    const p = predictions.get(c.id);
    const accepted = p?.acceptedAt ? Date.parse(p.acceptedAt) : null;
    const available = c.origin === 'official' && c.officialAvailableAt ? Date.parse(c.officialAvailableAt) : null;
    const ingested = p?.ingestedAt ? Date.parse(p.ingestedAt) : null;
    return [c.id, {
      availability: available !== null && accepted !== null && accepted >= available ? (accepted - available) / 60_000 : null,
      ingestion: ingested !== null && accepted !== null && accepted >= ingested ? (accepted - ingested) / 60_000 : null,
    }];
  }));
  const slice = (cases: M12Case[]): Slice => {
    const known = cases.filter((c) => c.truth !== 'unknown');
    const relevant = known.filter((c) => c.truth === 'relevant');
    const urgent = known.filter((c) => predictions.get(c.id)?.channel === 'urgent');
    const digest = known.filter((c) => predictions.get(c.id)?.channel === 'digest');
    const hit = (c: M12Case) => { const p = predictions.get(c.id); return p?.reachedCorrectFile === true && p.onTime === true; };
    const availability = cases.filter((c) => c.origin === 'official').map((c) => lagByCase.get(c.id)!.availability).filter((v): v is number => v !== null);
    const ingestion = cases.map((c) => lagByCase.get(c.id)!.ingestion).filter((v): v is number => v !== null);
    return {
      cases: cases.length, relevantCases: relevant.length, unknownTruth: cases.length - known.length,
      recall: fraction(relevant.filter(hit).length, relevant.length),
      urgentPrecision: fraction(urgent.filter((c) => predictions.get(c.id)?.actionable !== null && predictions.get(c.id)?.actionable === true).length, urgent.filter((c) => predictions.get(c.id)?.actionable !== null).length),
      urgentJudgmentsMissing: urgent.filter((c) => predictions.get(c.id)?.actionable == null).length,
      digestUsefulness: fraction(digest.filter((c) => predictions.get(c.id)?.useful !== null && predictions.get(c.id)?.useful === true).length, digest.filter((c) => predictions.get(c.id)?.useful !== null).length),
      digestJudgmentsMissing: digest.filter((c) => predictions.get(c.id)?.useful == null).length,
      criticalMisses: relevant.filter((c) => c.severity === 'critical' && !hit(c)).length,
      lag: { availabilityToAcceptance: timing(availability, cases.filter((c) => c.origin === 'official').length), ingestionToAcceptance: timing(ingestion, cases.length) },
    };
  };
  const group = (cases: M12Case[], key: (c: M12Case) => string) => Object.fromEntries([...new Set(cases.map(key))].sort().map((name) => [name, slice(cases.filter((c) => key(c) === name))]));
  const reports = Object.fromEntries((['calibration', 'holdout'] as const).map((split) => {
    const cases = input.cases.filter((c) => c.split === split);
    const byOrigin = Object.fromEntries((['official', 'synthetic'] as const).map((origin) => {
      const originCases = cases.filter((c) => c.origin === origin);
      return [origin, { total: slice(originCases), byFamily: group(originCases, (c) => c.family), byLanguage: group(originCases, (c) => c.language), byFamilyLanguage: group(originCases, (c) => `${c.family} × ${c.language}`), bySeverity: group(originCases, (c) => c.severity) }];
    }));
    return [split, { byOrigin }];
  }));
  const sampleGate = (official: M12Case[]) => {
    const relevantByFamilyLanguage = Object.fromEntries([...new Set(official.map((c) => c.family))].sort().map((family) => [family, Object.fromEntries((['en', 'fr'] as const).map((language) => {
      const relevant = official.filter((c) => c.family === family && (c.language === language || c.language === 'both') && c.truth === 'relevant').length;
      return [language, { relevant, minimum: 30, sufficient: relevant >= 30 }];
    }))]));
    const developments = new Set(official.map((c) => c.developmentId));
    const critical = new Set(official.filter((c) => c.severity === 'critical').map((c) => c.developmentId)).size;
    const languages = Object.fromEntries((['en', 'fr'] as const).map((language) => [language, new Set(official.filter((c) => c.language === language || c.language === 'both').map((c) => c.developmentId)).size]));
    return { officialDevelopments: { count: developments.size, minimum: 200, sufficient: developments.size >= 200 }, criticalDevelopments: { count: critical, minimum: 40, sufficient: critical >= 40 }, languageDevelopments: Object.fromEntries(Object.entries(languages).map(([language, count]) => [language, { count, minimum: 40, sufficient: count >= 40 }])), relevantByFamilyLanguage };
  };
  const sampleSufficiency = { overall: sampleGate(input.cases.filter((c) => c.origin === 'official')),
    bySplit: Object.fromEntries((['calibration', 'holdout'] as const).map((split) => {
      const official = input.cases.filter((c) => c.split === split && c.origin === 'official');
      return [split, sampleGate(official)];
    })),
  };
  const missingPredictions = input.cases.filter((c) => !predictions.has(c.id)).map((c) => c.id);
  return { version: input.version, reports, sampleSufficiency, minimumRelevantPerLanguagePerFamily: 30, missingPredictions,
    timing: Object.fromEntries((['calibration', 'holdout'] as const).map((split) => [split, Object.fromEntries((['official', 'synthetic'] as const).map((origin) => {
      const cases = input.cases.filter((c) => c.split === split && c.origin === origin);
      const availability = cases.filter((c) => c.origin === 'official').map((c) => lagByCase.get(c.id)!.availability).filter((v): v is number => v !== null);
      const ingestion = cases.map((c) => lagByCase.get(c.id)!.ingestion).filter((v): v is number => v !== null);
      return [origin, { availabilityToAcceptance: timing(availability, cases.filter((c) => c.origin === 'official').length), ingestionToAcceptance: timing(ingestion, cases.length), missingAvailabilityTime: cases.filter((c) => c.origin === 'official' && !c.officialAvailableAt).length }];
    }))])),
  };
}
