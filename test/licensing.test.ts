/* eslint-disable @typescript-eslint/no-non-null-assertion -- test fixtures and the local slice use known-shape records. */
import { describe, expect, it } from 'vitest';
import { emitCorpusItem, emitCorpusItems } from '@chester-hill-solutions/corpus';
import { CANADA_GAZETTE, CORPUS_POLICIES, STATUTES_CANADA, HANSARD_FEDERAL, NEWS_CANADA, GDELT } from '../src/corpora/policies';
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
