import { describe, expect, it } from 'vitest';
import { scoreM12, type M12Dataset } from '../src/eval/m12';

const data: M12Dataset = {
  version: 'frozen-1',
  cases: [
    { id: 'off-en', developmentId: 'd1', split: 'holdout', origin: 'official', family: 'gazette', language: 'en', severity: 'critical', truth: 'relevant', officialAvailableAt: '2026-01-01T00:00:00Z' },
    { id: 'syn-fr', developmentId: 'd2', split: 'holdout', origin: 'synthetic', family: 'committee', language: 'fr', severity: 'urgent', truth: 'relevant', officialAvailableAt: null },
    { id: 'near', developmentId: 'd3', split: 'holdout', origin: 'official', family: 'gazette', language: 'en', severity: 'digest', truth: 'irrelevant', officialAvailableAt: null },
    { id: 'unknown', developmentId: 'd4', split: 'calibration', origin: 'official', family: 'bills', language: 'unknown', severity: 'unknown', truth: 'unknown', officialAvailableAt: null },
  ],
  predictions: [
    { caseId: 'off-en', reachedCorrectFile: true, onTime: true, channel: 'urgent', actionable: true, useful: null, ingestedAt: '2026-01-01T00:02:00Z', acceptedAt: '2026-01-01T00:05:00Z' },
    { caseId: 'syn-fr', reachedCorrectFile: true, onTime: false, channel: 'digest', actionable: null, useful: true, ingestedAt: null, acceptedAt: null },
    { caseId: 'near', reachedCorrectFile: false, onTime: null, channel: 'urgent', actionable: null, useful: null, ingestedAt: null, acceptedAt: null },
  ],
};

describe('independent M12 scorecard', () => {
  it('keeps truth independent, synthetic separate, and holdout separate', () => {
    const result = scoreM12(data);
    expect(result.reports.holdout.byOrigin.official.total.recall).toEqual({ numerator: 1, denominator: 1, value: 1 });
    expect(result.reports.holdout.byOrigin.synthetic.total.recall).toEqual({ numerator: 0, denominator: 1, value: 0 });
    expect(result.reports.holdout.byOrigin.official.total.urgentPrecision).toEqual({ numerator: 1, denominator: 1, value: 1 });
    expect(result.reports.holdout.byOrigin.official.total.urgentJudgmentsMissing).toBe(1);
    expect(result.reports.holdout.byOrigin.synthetic.total.digestUsefulness).toEqual({ numerator: 1, denominator: 1, value: 1 });
    expect(result.reports.holdout.byOrigin.official.byFamilyLanguage['gazette × en'].criticalMisses).toBe(0);
    expect(result.timing.holdout.official.availabilityToAcceptance).toEqual({ known: 1, missing: 1, p95Minutes: 5 });
    expect(result.timing.holdout.official.ingestionToAcceptance).toEqual({ known: 1, missing: 1, p95Minutes: 3 });
    expect(result.timing.holdout.official.missingAvailabilityTime).toBe(1);
    expect(result.timing.holdout.synthetic.availabilityToAcceptance).toEqual({ known: 0, missing: 0, p95Minutes: null });
    expect(result.reports.calibration.byOrigin.official.total.unknownTruth).toBe(1);
    expect(result.missingPredictions).toEqual(['unknown']);
  });
  it('reports null for unknown/empty denominators and counts missing predictions as misses', () => {
    const result = scoreM12({ ...data, predictions: [] });
    expect(result.reports.holdout.byOrigin.official.total.recall).toEqual({ numerator: 0, denominator: 1, value: 0 });
    expect(result.reports.holdout.byOrigin.official.total.urgentPrecision.value).toBeNull();
    expect(result.reports.calibration.byOrigin.official.total.recall.value).toBeNull();
    expect(result.timing.holdout.official.availabilityToAcceptance).toEqual({ known: 0, missing: 2, p95Minutes: null });
  });
  it('rejects duplicate and unrelated predictions', () => {
    expect(() => scoreM12({ ...data, predictions: [data.predictions[0]!, data.predictions[0]!] })).toThrow('duplicate prediction');
    expect(() => scoreM12({ ...data, predictions: [{ ...data.predictions[0]!, caseId: 'other' }] })).toThrow('Unexpected');
  });
  it('rejects malformed prediction enums, booleans and timestamps at runtime', () => {
    expect(() => scoreM12({ ...data, predictions: [{ ...data.predictions[0]!, channel: 'email' }] })).toThrow('channel');
    expect(() => scoreM12({ ...data, predictions: [{ ...data.predictions[0]!, actionable: 'yes' }] })).toThrow('actionable');
    expect(() => scoreM12({ ...data, predictions: [{ ...data.predictions[0]!, acceptedAt: 'yesterday-ish' }] })).toThrow('acceptedAt');
    expect(() => scoreM12({ ...data, cases: [{ ...data.cases[0]!, officialAvailableAt: 42 }] })).toThrow('officialAvailableAt');
  });
  it('reports overall official sample gates without requiring 200 in each split', () => {
    const cases = Array.from({ length: 200 }, (_, i) => ({ ...data.cases[0]!, id: `case-${i}`, developmentId: `development-${i}`, split: i < 100 ? 'calibration' as const : 'holdout' as const, severity: i < 40 ? 'critical' as const : 'digest' as const, language: i < 40 ? 'en' as const : i < 80 ? 'fr' as const : 'both' as const }));
    const result = scoreM12({ version: 'large', cases, predictions: [] });
    expect(result.sampleSufficiency.overall.officialDevelopments).toEqual({ count: 200, minimum: 200, sufficient: true });
    expect(result.sampleSufficiency.overall.criticalDevelopments.sufficient).toBe(true);
    expect(result.sampleSufficiency.overall.languageDevelopments.en.sufficient).toBe(true);
    expect(result.sampleSufficiency.bySplit.calibration.officialDevelopments.sufficient).toBe(false);
  });
  it('rejects split leakage, array-valued enums, and timestamps without a timezone', () => {
    expect(() => scoreM12({ ...data, cases: [data.cases[0], { ...data.cases[0]!, id: 'same-dev', split: 'calibration' }] })).toThrow('leaks across splits');
    expect(() => scoreM12({ ...data, cases: [{ ...data.cases[0]!, split: ['holdout'] }] })).toThrow('metadata');
    expect(() => scoreM12({ ...data, predictions: [{ ...data.predictions[0]!, acceptedAt: '2026-01-01T00:00:00' }] })).toThrow('acceptedAt');
    expect(() => scoreM12({ ...data, cases: [{ ...data.cases[0]!, officialAvailableAt: '2026-01-01' }] })).toThrow('officialAvailableAt');
  });
  it('rejects multiple scored cases for one development in the same split', () => {
    expect(() => scoreM12({ ...data, cases: [data.cases[0], { ...data.cases[0]!, id: 'same-development' }], predictions: [] })).toThrow('Duplicate development');
  });
});
