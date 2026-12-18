import { describe, expect, it } from 'vitest';
import { emitCorpusItem, emitCorpusItems } from '@chester-hill-solutions/corpus';
import { CANADA_GAZETTE, CONSULTATIONS_CANADA, CORPUS_POLICIES, FUNDING_CANADA, STATUTES_CANADA, HANSARD_FEDERAL, NEWS_CANADA, GDELT } from '../src/corpora/policies';
import {
  CONSULTATION_ATTRIBUTIONS, CONSULTATION_DATASET_URL, CONSULTATION_LICENCE,
  CONSULTATION_LICENCE_URL,
} from '../src/corpora/consultations';
import { MetadataScopeViolation, assertMetadataOnlyResponse, consultationRights, fundingRights } from '../src/corpora/metadata-scope';
import { PROCUREMENT_POLICIES, PROCUREMENT_POLICY_BY_ID, ProcurementLicenceViolation, assertPublicProcurementPolicy, emitPrivateValidationItem, emitPublicProcurementItem, emitPublicProcurementItems } from '../src/procurement/licensing';


/**
 * The product's licence declarations.
 *
 * The enforcement mechanism itself is tested in `@chester-hill-solutions/corpus`.
 * What this file checks is the part that belongs to *this* product: that each
 * corpus is declared under the regime its source actually permits. That is a
 * fact about Elections Canada, the House of Commons, the publishers and GDELT —
 * not about the package — and it is the thing that goes wrong silently, because a
 * mis-declared corpus still returns a well-formed response.
 */
describe('the corpora this product serves', () => {
  it('declares a regime for every corpus', () => {
    expect(CORPUS_POLICIES.length).toBeGreaterThan(0);
    for (const policy of CORPUS_POLICIES) {
      expect(policy.redistribution).toMatch(/^(open|cite-only|metadata-only)$/);
      expect(policy.attribution.length).toBeGreaterThan(10);
      expect(policy.licenceUrl).toMatch(/^https:\/\//);
    }
  });

  it('reproduces federal statutes in full, because the corpus is openly licensed', () => {
    expect(STATUTES_CANADA.redistribution).toBe('open');
    expect(STATUTES_CANADA.allowFullText).toBe(true);
    const item = emitCorpusItem(STATUTES_CANADA, {
      corpusId: STATUTES_CANADA.id,
      kind: 'statute',
      id: 'acts-en-a-1-1',
      title: 'Access to Information Act s.1',
      body: 'This Act may be cited as the Access to Information Act.',
      citationUrl: 'https://laws-lois.justice.gc.ca/en/acts/A-1/section-1.html',
      source: 'Government of Canada',
    });
    expect(item.body).toContain('may be cited');
    expect(item.attribution).toContain('Open Government Licence');
  });

  it('quotes the debates and never reproduces them, because Hansard is Crown copyright', () => {
    expect(HANSARD_FEDERAL.redistribution).toBe('cite-only');
    expect(HANSARD_FEDERAL.allowFullText).toBe(false);
    const item = emitCorpusItem(HANSARD_FEDERAL, {
      corpusId: HANSARD_FEDERAL.id,
      kind: 'debate',
      id: 'h-1',
      title: 'Debate on housing',
      body: 'The full speech, which may not be reproduced.',
      excerpt: 'We must build more homes.',
      citationUrl: 'https://www.ourcommons.ca/DocumentViewer/en/45-1/house/sitting-1/hansard',
      source: 'House of Commons of Canada',
    });
    expect(item.body).toBeUndefined();
    expect(item.excerpt).toBe('We must build more homes.');
    expect(item.excerpt!.length).toBeLessThanOrEqual(HANSARD_FEDERAL.excerptMaxChars);
    expect(item.attribution).toContain('Crown copyright');
  });

  it('returns metadata only for Gazette and press records', () => {
    for (const policy of [CANADA_GAZETTE, NEWS_CANADA, GDELT]) {
      expect(policy.redistribution).toBe('metadata-only');
      expect(policy.allowFullText).toBe(false);
      expect(policy.excerptMaxChars).toBe(0);
      const item = emitCorpusItem(policy, {
        corpusId: policy.id,
        kind: 'news',
        id: 'n-1',
        title: 'A headline',
        body: 'Article text.',
        excerpt: 'A lede.',
        citationUrl: 'https://example.invalid/n-1',
        source: 'Some Outlet',
      });
      expect(item.body).toBeUndefined();
      expect(item.excerpt).toBeUndefined();
      expect(item.title).toBe('A headline');
    }
  });

  it('lets only the openly-licensed corpora carry a body', () => {
    // The federal statutes, the Ontario statutes and the election results are the
    // three that are open. Everything else — debates, the Gazette, bills, news and
    // the global press monitor — is quoted or referenced, never reproduced.
    const withBody = CORPUS_POLICIES.filter((p) => p.allowFullText).map((p) => p.id);
    expect(withBody.sort()).toEqual(
      ['statutes-canada', 'statutes-ontario', 'election-results'].sort(),
    );
  });

  it('drops an item from a corpus it has no policy for', () => {
    const policies = new Map(CORPUS_POLICIES.map((p) => [p.id, p]));
    const items = emitCorpusItems(policies, [
      {
        corpusId: STATUTES_CANADA.id,
        kind: 'statute',
        id: 's1',
        title: 'A section',
        citationUrl: 'https://example.invalid/s1',
        source: 'Government of Canada',
      },
      {
        corpusId: 'some-corpus-nobody-declared',
        kind: 'statute',
        id: 's2',
        title: 'A section',
        citationUrl: 'https://example.invalid/s2',
        source: 'Government of Canada',
      },
    ]);
    expect(items).toHaveLength(1);
    expect(items[0]?.corpusId).toBe(STATUTES_CANADA.id);
  });
});


describe('D-08 metadata-only funding and consultations scopes', () => {
  it('declares funding metadata as non-commercial Canada.ca Terms, not OGL, with no full text or excerpts', () => {
    expect(CORPUS_POLICIES).toContain(FUNDING_CANADA);
    expect(FUNDING_CANADA.id).toBe('funding-canada');
    expect(FUNDING_CANADA.redistribution).toBe('metadata-only');
    expect(FUNDING_CANADA.allowFullText).toBe(false);
    expect(FUNDING_CANADA.excerptMaxChars).toBe(0);
    expect(FUNDING_CANADA.requireSourceLink).toBe(true);
    expect(FUNDING_CANADA.licence).toContain('Canada.ca Terms and conditions');
    expect(FUNDING_CANADA.licence).toContain('non-commercial');
    expect(FUNDING_CANADA.licenceUrl).toBe('https://www.canada.ca/en/transparency/terms.html');
    expect(FUNDING_CANADA.licence).not.toMatch(/Open Government Licence/i);
    expect(FUNDING_CANADA.attribution).toMatch(/NSERC/);
    expect(FUNDING_CANADA.attribution).toMatch(/ESDC/);
    expect(FUNDING_CANADA.attribution).toMatch(/non-commercial/i);
    expect(FUNDING_CANADA.attribution).toMatch(/not the official version/);
    expect(FUNDING_CANADA.conditions.join(' ')).toContain('2026-12-18');
    const item = emitCorpusItem(FUNDING_CANADA, {
      corpusId: FUNDING_CANADA.id,
      kind: 'document',
      id: 'nserc-1',
      title: 'A funding call',
      body: 'SECRET PROGRAMME TERMS',
      excerpt: 'Programme terms excerpt',
      citationUrl: 'https://nserc-crsng.canada.ca/en/funding-opportunity/example',
      source: 'NSERC',
    });
    expect(item.body).toBeUndefined();
    expect(item.excerpt).toBeUndefined();
    expect(item.redistribution).toBe('metadata-only');
    expect(JSON.stringify(item)).not.toContain('SECRET PROGRAMME TERMS');
  });

  it('declares consultations catalogue metadata under OGL Canada with prose, outcome and notice exclusions', () => {
    expect(CORPUS_POLICIES).toContain(CONSULTATIONS_CANADA);
    expect(CONSULTATIONS_CANADA.id).toBe('consultations-canada');
    expect(CONSULTATIONS_CANADA.redistribution).toBe('metadata-only');
    expect(CONSULTATIONS_CANADA.allowFullText).toBe(false);
    expect(CONSULTATIONS_CANADA.excerptMaxChars).toBe(0);
    expect(CONSULTATIONS_CANADA.requireSourceLink).toBe(true);
    expect(CONSULTATIONS_CANADA.licence).toBe('Open Government Licence - Canada');
    expect(CONSULTATIONS_CANADA.licenceUrl).toBe('https://open.canada.ca/en/open-government-licence-canada');
    expect(CONSULTATIONS_CANADA.attribution).toContain('Contains information licensed under the Open Government Licence – Canada.');
    expect(CONSULTATIONS_CANADA.attribution).toMatch(/not endorsed/);
    expect(CONSULTATIONS_CANADA.conditions.join(' ')).toContain('2026-12-18');
    const item = emitCorpusItem(CONSULTATIONS_CANADA, {
      corpusId: CONSULTATIONS_CANADA.id,
      kind: 'document',
      id: 'esdc_C-1',
      title: 'A consultation',
      body: 'SECRET DESCRIPTION',
      excerpt: 'Description excerpt',
      citationUrl: 'https://www.canada.ca/en/consultation',
      source: 'Government of Canada',
    });
    expect(item.body).toBeUndefined();
    expect(item.excerpt).toBeUndefined();
    expect(item.redistribution).toBe('metadata-only');
    expect(JSON.stringify(item)).not.toContain('SECRET DESCRIPTION');
  });

  it('emits rights and fails closed on missing rights, observation date or excluded fields', () => {
    const funding = { observedAt: '2026-12-17T15:15:26.000Z', rights: fundingRights() };
    expect(funding.rights.nonCommercialOnly).toBe(true);
    expect(funding.rights.commercialUse).toBe('not-approved');
    expect(funding.rights.licence).not.toMatch(/Open Government Licence/i);
    expect(() => assertMetadataOnlyResponse(FUNDING_CANADA.id, funding)).not.toThrow();

    const consultations = { observedAt: '2026-12-17T15:15:00.000Z', rights: consultationRights() };
    expect(consultations.rights.metadataOnly).toBe(true);
    expect(consultations.rights.datasetUrl).toBe('https://open.canada.ca/data/en/dataset/7c03f039-3753-4093-af60-74b0f7b2385d');
    expect(() => assertMetadataOnlyResponse(CONSULTATIONS_CANADA.id, consultations)).not.toThrow();

    for (const [policyId, base] of [[FUNDING_CANADA.id, funding], [CONSULTATIONS_CANADA.id, consultations]] as const) {
      expect(() => assertMetadataOnlyResponse(policyId, { ...base, rights: undefined }))
        .toThrow(MetadataScopeViolation);
      expect(() => assertMetadataOnlyResponse(policyId, { ...base, observedAt: '' }))
        .toThrow(MetadataScopeViolation);
      expect(() => assertMetadataOnlyResponse(policyId, { ...base, rights: { ...base.rights, attribution: '' } }))
        .toThrow(MetadataScopeViolation);
    }

    const fundingExcluded = [
      { sections: [{ field: 'eligibility', text: 'terms' }] },
      { match: { snippet: 'excerpt' } },
      { snippet: 'excerpt' },
      { description: 'prose' },
      { awards: [] },
    ];
    for (const extra of fundingExcluded) {
      expect(() => assertMetadataOnlyResponse(FUNDING_CANADA.id, { ...funding, ...extra }))
        .toThrow(MetadataScopeViolation);
    }
    const consultationExcluded = [
      { description: 'prose description' },
      { rationale: 'why' },
      { target_participants_and_audience: 'audience' },
      { audience: 'audience' },
      { reportUrl: 'https://example.invalid/report.pdf' },
      { reportAvailableOnline: true },
      { participationNotices: [{ sections: [{ quote: 'notice text' }] }] },
      { outcomes: [] },
      { submissions: [] },
      { changedFields: ['editions.en.description'] },
    ];
    for (const extra of consultationExcluded) {
      expect(() => assertMetadataOnlyResponse(CONSULTATIONS_CANADA.id, { ...consultations, ...extra }))
        .toThrow(MetadataScopeViolation);
    }
  });

  it('keeps consultation feed, proof and saved-evidence attribution and licence links aligned with the signed D-08 scope', () => {
    expect(CONSULTATION_LICENCE).toBe('Open Government Licence – Canada');
    expect(CONSULTATION_LICENCE_URL).toBe(CONSULTATIONS_CANADA.licenceUrl);
    expect(CONSULTATION_DATASET_URL).toBe('https://open.canada.ca/data/en/dataset/7c03f039-3753-4093-af60-74b0f7b2385d');
    expect(consultationRights()).toMatchObject({
      attribution: CONSULTATIONS_CANADA.attribution, licence: CONSULTATIONS_CANADA.licence,
      licenceUrl: CONSULTATION_LICENCE_URL, datasetUrl: CONSULTATION_DATASET_URL, metadataOnly: true,
    });
    for (const [language, attribution] of Object.entries(CONSULTATION_ATTRIBUTIONS)) {
      expect(attribution).toContain('Contains information licensed under the Open Government Licence – Canada.');
      expect(attribution).toContain(CONSULTATION_LICENCE_URL);
      expect(attribution).toContain(CONSULTATION_DATASET_URL);
      expect(attribution).toMatch(language === 'en' ? /not endorsed by the Government of Canada/ : /non approuvée par le gouvernement du Canada/);
      expect(attribution).toMatch(language === 'en' ? /descriptions, outcome reports, participation notices and submissions are not included/ : /les descriptions, rapports de résultats, avis de participation et mémoires ne sont pas inclus/);
      expect(attribution).not.toMatch(/expands? (?:rights|scope)|grants? new rights/i);
    }
  });
});

describe('procurement public emission', () => {
  const valid = {
    sourceId: 'fin-13' as const,
    recordId: 'cb-test-1',
    title: 'A CanadaBuys notice',
    citationUrl: 'https://canadabuys.canada.ca/opendata/pub/2026-2027-TenderNotice-AvisAppelOffres.csv',
    retrievalDate: '2026-11-29',
  };

  it('emits a signed source with attribution and a retrieval date', () => {
    const item = emitPublicProcurementItem(valid);
    expect(item.public).toBe(true);
    expect(item.attribution).toContain('CanadaBuys');
    expect(item.retrievalDate).toBe('2026-11-29');
    expect(item.licence).toContain('Open Government Licence');
  });

  it('fails a public response when any row is FIN-16, lacks attribution or lacks a retrieval date', () => {
    expect(() => emitPublicProcurementItems([valid, { ...valid, sourceId: 'fin-16' }]))
      .toThrow(expect.objectContaining({ code: 'SOURCE_NOT_PUBLIC' }));
    expect(() => emitPublicProcurementItems([valid, { ...valid, recordId: 'bad-attribution', attribution: '' }]))
      .toThrow(expect.objectContaining({ code: 'MISSING_ATTRIBUTION' }));
    expect(() => emitPublicProcurementItems([valid, { ...valid, recordId: 'bad-date', retrievalDate: '' }]))
      .toThrow(expect.objectContaining({ code: 'MISSING_RETRIEVAL_DATE' }));
  });

  it('blocks FIN-16 from public emission and keeps it on the private path', () => {
    expect(() => emitPublicProcurementItem({ ...valid, sourceId: 'fin-16' }))
      .toThrow(ProcurementLicenceViolation);
    expect(() => emitPublicProcurementItem({ ...valid, sourceId: 'fin-16' }))
      .toThrow(expect.objectContaining({ code: 'SOURCE_NOT_PUBLIC' }));
    const privateItem = emitPrivateValidationItem({ ...valid, sourceId: 'fin-16' });
    expect(privateItem.public).toBe(false);
    expect(privateItem.sourceId).toBe('fin-16');
  });

  it('fails a public response without attribution', () => {
    expect(() => emitPublicProcurementItem({ ...valid, attribution: '' }))
      .toThrow(expect.objectContaining({ code: 'MISSING_ATTRIBUTION' }));
    const policy = PROCUREMENT_POLICY_BY_ID.get('fin-13')!;
    expect(() => assertPublicProcurementPolicy({ ...policy, attribution: '' }))
      .toThrow(expect.objectContaining({ code: 'MISSING_ATTRIBUTION' }));
  });

  it('fails a public row without a retrieval date', () => {
    expect(() => emitPublicProcurementItem({ ...valid, retrievalDate: '' }))
      .toThrow(expect.objectContaining({ code: 'MISSING_RETRIEVAL_DATE' }));
    expect(() => emitPublicProcurementItem({ ...valid, retrievalDate: 'not-a-date' }))
      .toThrow(expect.objectContaining({ code: 'MISSING_RETRIEVAL_DATE' }));
  });

  it('matches the signed D-08 scope: FIN-13/14/15 public, FIN-16 private', () => {
    expect(PROCUREMENT_POLICIES.filter(policy => policy.publicEmission === 'allowed').map(policy => policy.sourceId))
      .toEqual(['fin-13', 'fin-14', 'fin-15']);
    expect(PROCUREMENT_POLICY_BY_ID.get('fin-16')?.signedAt).toBeNull();
    for (const id of ['fin-13', 'fin-14', 'fin-15'] as const) {
      expect(PROCUREMENT_POLICY_BY_ID.get(id)?.signedAt).toBe('2026-12-04');
      expect(PROCUREMENT_POLICY_BY_ID.get(id)?.requireRetrievalDate).toBe(true);
    }
  });
});
