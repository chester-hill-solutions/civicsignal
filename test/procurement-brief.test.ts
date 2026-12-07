import { describe, expect, it } from 'vitest';
import { briefChainCountMessage, briefChainCountState, filterBriefChains, seatLabel } from '../src/procurement/brief-form';
import { briefCoverageView, citedBriefDataThrough, readableCitation, sourceReceiptName } from '../src/procurement/brief-view';
import type { ChainCoverage, Citation } from '../src/procurement/chain';
import { formatProcurementObserved } from '../src/procurement/format';

const receipt = {
  collection: 'canadabuys-procurement-links',
  sourceUrl: 'https://canadabuys.canada.ca/opendata/pub/2026-2027-TenderNotice-AvisAppelOffres.csv',
  sha256: 'a'.repeat(64), bytes: 1, observedAt: '2026-11-29T08:29:06.355841+00:00', cadence: 'daily' as const,
};

const coverage: ChainCoverage = {
  asOf: '2026-12-04T23:59:59Z', ageHours: 0, staleAfterHours: 24, state: 'current', cadence: 'daily',
  sources: [receipt],
  fields: [{ field: 'end-user', covered: 2, total: 3, note: { en: 'End user rows', fr: 'Lignes d’utilisateur final' } }],
  notes: [{ en: 'Chain observed 29 Nov 2026.', fr: 'Chaîne observée le 29 nov. 2026.' }],
};

const citation: Citation = {
  source: 'canadabuys-tender', recordId: 'W0107-275641/A', url: 'https://canadabuys.canada.ca/notice',
  publishedAt: '2026-11-28', language: 'en',
  receipt: { sourceUrl: receipt.sourceUrl, sha256: receipt.sha256, observedAt: receipt.observedAt },
};

describe('cited brief form rules', () => {
  it('accepts exactly the 3 to 10 boundary and rejects either side of it', () => {
    expect(briefChainCountState(2)).toBe('too-few');
    expect(briefChainCountState(3)).toBe('ok');
    expect(briefChainCountState(10)).toBe('ok');
    expect(briefChainCountState(11)).toBe('too-many');
  });

  it('states the boundary in both languages', () => {
    expect(briefChainCountMessage(2, 'en')).toBe('Select at least 3 chains.');
    expect(briefChainCountMessage(11, 'en')).toBe('Select at most 10 chains.');
    expect(briefChainCountMessage(3, 'en')).toBe('3 chains selected');
    expect(briefChainCountMessage(2, 'fr')).toBe('Sélectionnez au moins 3 chaînes.');
    expect(briefChainCountMessage(11, 'fr')).toBe('Sélectionnez au plus 10 chaînes.');
    expect(briefChainCountMessage(10, 'fr')).toBe('10 chaînes sélectionnées');
  });

  it('searches chain titles, actions and ids in either language, accent-insensitively', () => {
    const chains = [
      { chainId: 'pchain:w0107-275641', title: { en: 'Radar maintenance', fr: 'Entretien radar' }, action: { label: { en: 'Bid now', fr: 'Soumissionner' } } },
      { chainId: 'pchain:w8486-270966-a', title: { en: 'Sonar upgrade', fr: 'Mise à niveau sonar' }, action: { label: { en: 'No action', fr: 'Aucune action' } } },
    ];
    expect(filterBriefChains(chains, '').map(chain => chain.chainId)).toEqual(chains.map(chain => chain.chainId));
    expect(filterBriefChains(chains, 'radar').map(chain => chain.chainId)).toEqual(['pchain:w0107-275641']);
    expect(filterBriefChains(chains, 'ENTRETIEN').map(chain => chain.chainId)).toEqual(['pchain:w0107-275641']);
    expect(filterBriefChains(chains, 'mise a niveau').map(chain => chain.chainId)).toEqual(['pchain:w8486-270966-a']);
    expect(filterBriefChains(chains, 'w8486').map(chain => chain.chainId)).toEqual(['pchain:w8486-270966-a']);
    expect(filterBriefChains(chains, 'zzz')).toEqual([]);
  });

  it('labels both seats in French', () => {
    expect(seatLabel('capture', 'en')).toBe('Capture');
    expect(seatLabel('capture', 'fr')).toBe('Capture (soumission)');
    expect(seatLabel('bd-gr', 'fr')).toBe('BD / GR');
  });
});

describe('cited brief artifact', () => {
  it('shows data-through and recomputed coverage instead of the stored state', () => {
    const view = briefCoverageView(coverage, 'en', '2026-12-05T00:00:00Z');
    expect(view.dataThrough).toBe(formatProcurementObserved(receipt.observedAt, 'en'));
    expect(view.state).toBe('Stale');
    expect(view.fields).toEqual(['End user 2/3']);
    expect(view.caveat).toBe(coverage.notes[0]?.en);
  });

  it('keeps coverage current when the observation is fresh and every field is covered', () => {
    const full = { ...coverage, fields: coverage.fields.map(field => ({ ...field, covered: field.total })) };
    const view = briefCoverageView(full, 'en', '2026-11-29T10:00:00Z');
    expect(view.state).toBe('Current');
    expect(view.caveat).toBeNull();
  });

  it('translates the coverage summary', () => {
    const view = briefCoverageView(coverage, 'fr', '2026-12-05T00:00:00Z');
    expect(view.state).toBe('Périmé');
    expect(view.cadence).toBe('Quotidien');
    expect(view.caveat).toBe(coverage.notes[0]?.fr);
  });

  it('never dates a brief later than its evidence, even when the stored asOf is the preparation clock', () => {
    expect(citedBriefDataThrough({ asOf: '2026-12-05T00:00:00Z', chains: [{ coverage }] })).toBe(receipt.observedAt);
    expect(citedBriefDataThrough({ asOf: '2026-11-28T00:00:00Z', chains: [{ coverage }] })).toBe('2026-11-28T00:00:00Z');
  });

  it('renders a citation a reader can recognize', () => {
    expect(readableCitation(citation, 'en')).toContain('CanadaBuys tender');
    expect(readableCitation(citation, 'en')).toContain('W0107-275641/A');
    expect(readableCitation(citation, 'en')).toContain('Nov');
    expect(readableCitation(citation, 'fr')).toContain('Avis d’appel d’offres CanadaBuys');
  });

  it('names a source receipt by host and file, not an opaque URL', () => {
    expect(sourceReceiptName(receipt.sourceUrl)).toBe('canadabuys.canada.ca · 2026-2027-TenderNotice-AvisAppelOffres.csv');
    expect(sourceReceiptName('not a url')).toBe('not a url');
  });
});
