import { readFile } from 'node:fs/promises';
import { describe, expect, it } from 'vitest';
import { buildProcurementChains, citationSchema, toChainPage, type ChainInput } from '../src/procurement/chain';
import { projectPublicChainPage } from '../src/procurement/public';
import { toProcurementRecordView } from '../src/procurement/record-view';
import { buildPublicTraceability, publicTraceabilitySchema } from '../src/procurement/traceability';
import { toPublicPageComponents } from '../src/procurement/view';
import { normalizeForSearch } from '../src/text';

type Crosswalk = { id: string; nameEn: string; nameFr: string | null; names: string[] }[];
type Fixture = ChainInput & { organizations: Crosswalk };
const fixture = JSON.parse(await readFile(new URL('./fixtures/procurement/dnd-chain-input.json', import.meta.url), 'utf8')) as Fixture;

function identityResolver(crosswalk: Crosswalk) {
  const index = new Map<string, { id: string; nameEn: string; nameFr: string | null }>();
  for (const org of crosswalk) {
    const identity = { id: org.id, nameEn: org.nameEn, nameFr: org.nameFr };
    for (const name of [org.nameEn, org.nameFr, ...org.names]) {
      if (name) index.set(normalizeForSearch(name), identity);
    }
  }
  return (name: { en: string | null; fr: string | null }) =>
    index.get(normalizeForSearch(name.en ?? '')) ?? index.get(normalizeForSearch(name.fr ?? '')) ?? null;
}

const chains = buildProcurementChains(fixture, {
  asOf: '2026-12-04T23:59:59Z',
  resolver: identityResolver(fixture.organizations),
});
const chain = chains.find(item => item.chainId === 'pchain:w0107-275641')!;
const awardChain = chains.find(item => item.chainId === 'pchain:w8486-270966-a')!;

describe('public procurement traceability contract', () => {
  it('covers every chain in the retained 15-chain fixture with receipt-backed evidence or gaps', () => {
    expect(chains).toHaveLength(15);
    for (const chain of chains) {
      const page = toChainPage(chain);
      const projection = projectPublicChainPage(page);
      const { traceability } = projection;
      expect(traceability.chainId).toBe(chain.chainId);
      expect(page.chain.contractHistory.proactive).toHaveLength(0);
      expect(page.chain.coverage.sources.every(receipt => receipt.collection !== 'federal-proactive-contracts')).toBe(true);
      expect(page.chain.coverage.fields.every(field => field.field !== 'proactive-disclosure')).toBe(true);
      expect(page.citations.every(citation => citation.source !== 'proactive-disclosure')).toBe(true);
      expect(projection.licensedItems.every(item => item.public && item.sourceId !== 'fin-16')).toBe(true);

      const evidenceById = new Map(traceability.evidence.map(item => [item.evidenceId, item]));
      for (const evidence of traceability.evidence) {
        const receipt = page.chain.coverage.sources.find(candidate => candidate.sourceUrl === evidence.receipt.sourceUrl
          && candidate.sha256 === evidence.receipt.sha256 && candidate.observedAt === evidence.receipt.observedAt);
        expect(receipt).toBeDefined();
        expect(receipt?.collection).not.toBe('federal-proactive-contracts');
        expect(evidence.citation.source).not.toBe('proactive-disclosure');
        expect(evidence.sourceRecordId).toBe(evidence.citation.recordId);
        expect(evidence.fieldPath).toBeNull();
        expect(evidence.locator).toBeNull();
        expect(evidence.gap).toBe('source-field-and-row-locator-not-retained');
      }
      for (const fact of traceability.facts) {
        expect(fact.kind).not.toBe('vendor');
        if (fact.evidenceIds.length === 0) {
          expect(fact.gaps).toContain('citation-not-retained');
          continue;
        }
        for (const evidenceId of fact.evidenceIds) {
          const evidence = evidenceById.get(evidenceId);
          expect(evidence).toBeDefined();
          expect(evidence?.factIds).toContain(fact.factId);
          expect(evidence?.citation.source).not.toBe('proactive-disclosure');
        }
      }
    }
  });

  it('links each current citation to its retained receipt and existing tender edition', () => {
    const pages = [toChainPage(chain), toChainPage(awardChain)];
    const projections = pages.map(page => buildPublicTraceability(page));
    for (const [index, traceability] of projections.entries()) {
      const page = pages[index]!;
      expect(publicTraceabilitySchema.parse(traceability)).toEqual(traceability);
      expect(traceability.contract).toBe('civicsignal.procurement.traceability.v1');
      expect(traceability.chainId).toBe(page.chain.chainId);
      expect(traceability.evidence).toHaveLength(page.citations.length);

      for (const item of traceability.evidence) {
        expect(item.sourceRecordId).toBe(item.citation.recordId);
        expect(item.receipt.sourceUrl).toBe(item.citation.receipt.sourceUrl);
        expect(item.receipt.sha256).toBe(item.citation.receipt.sha256);
        expect(item.receipt.observedAt).toBe(item.citation.receipt.observedAt);
        expect(item.fieldPath).toBeNull();
        expect(item.locator).toBeNull();
        expect(item.gap).toBe('source-field-and-row-locator-not-retained');
      }

      const evidenceIds = new Set(traceability.evidence.map(item => item.evidenceId));
      for (const fact of traceability.facts) {
        if (fact.evidenceIds.length === 0) expect(fact.gaps).toContain('citation-not-retained');
        else expect(fact.gaps).toContain('source-field-and-row-locator-not-retained');
        expect(fact.evidenceIds.every(id => evidenceIds.has(id))).toBe(true);
      }
      for (const evidence of traceability.evidence) {
        for (const factId of evidence.factIds) {
          expect(traceability.facts.find(fact => fact.factId === factId)?.evidenceIds).toContain(evidence.evidenceId);
        }
      }
    }

    const factKinds = new Set(projections.flatMap(traceability => traceability.facts.map(fact => fact.kind)));
    expect(factKinds).toEqual(new Set([
      'chain-title', 'chain-identity', 'solicitation', 'stage', 'kicker', 'edition', 'change',
      'role', 'award', 'money', 'action', 'contract-history-state',
    ]));
    const notProvided = projections[0]!.facts.find(fact => fact.kind === 'contract-history-state');
    expect(notProvided?.evidenceIds).toEqual([]);
    expect(notProvided?.gaps).toContain('contract-history-rows-not-provided');
    expect(notProvided?.gaps).toContain('citation-not-retained');
    const multiEditionPage = pages[0]!;
    expect(multiEditionPage.chain.editions.length).toBeGreaterThan(1);
    const latestEdition = multiEditionPage.chain.editions[0]!;
    const olderEdition = multiEditionPage.chain.editions.at(-1)!;
    expect(latestEdition.publishedAt >= olderEdition.publishedAt).toBe(true);
    const latestEvidence = projections[0]!.evidence.find(item => item.citation.recordId === latestEdition.citation.recordId);
    const olderEvidence = projections[0]!.evidence.find(item => item.citation.recordId === olderEdition.citation.recordId);
    const titleFact = projections[0]!.facts.find(fact => fact.kind === 'chain-title');
    expect(titleFact?.evidenceIds).toContain(latestEvidence?.evidenceId);
    expect(titleFact?.evidenceIds).not.toContain(olderEvidence?.evidenceId);
    expect(projections[0]!.facts.find(fact => fact.kind === 'contract-history-state')?.gaps)
      .toContain('contract-history-rows-not-provided');
    expect(buildPublicTraceability(pages[0]!).facts.map(fact => fact.factId))
      .toEqual(projections[0]!.facts.map(fact => fact.factId));

    const projection = projectPublicChainPage(pages[0]!);
    const components = toPublicPageComponents(pages[0]!.chain);
    const view = toProcurementRecordView({
      ...projection, ...components, access: projection.page.access, lang: 'en',
    });
    const viewFactIds = new Set(view.citations.flatMap(citation => citation.factIds ?? []));
    const evidencedFactIds = new Set(projections[0]!.facts.filter(fact => fact.evidenceIds.length > 0).map(fact => fact.factId));
    expect(viewFactIds).toEqual(evidencedFactIds);
  });

  it('links a displayed exact contract-history row through the record view', () => {
    // Synthetic row identity only: the URL, object hash, byte count and
    // observation time below are the retained consolidated-history receipt.
    const page = toChainPage(awardChain);
    const historyUrl = 'https://canadabuys.canada.ca/opendata/pub/contractHistoryComplete-contratsOctroyesComplet.csv';
    const historySha256 = '094160dd171309908bbd67e91d20cebe29c6e474bf47db20fb4a327eedd3eef4';
    const historyObservedAt = '2026-11-29T08:29:06.355841Z';
    const historyReceipt = {
      collection: 'canadabuys-procurement-links', sourceUrl: historyUrl, sha256: historySha256,
      bytes: 65455437, observedAt: historyObservedAt, cadence: 'unknown' as const,
    };
    const pageWithReceipt = {
      ...page,
      chain: { ...page.chain, coverage: { ...page.chain.coverage, sources: [...page.chain.coverage.sources, historyReceipt] } },
    };
    const historyCitation = citationSchema.parse({
      source: 'canadabuys-contract-history',
      recordId: 'synthetic-only-contract-history-record',
      url: historyUrl,
      publishedAt: null,
      language: 'en',
      receipt: { sourceUrl: historyUrl, sha256: historySha256, observedAt: historyObservedAt },
    });
    const contractNumber = awardChain.awards[0]?.contractNumber;
    if (!contractNumber) throw new Error('Missing fixture award contract number');

    const unmatchedState = buildPublicTraceability(pageWithReceipt, [{
      contractNumber: 'SYNTHETIC-UNMATCHED-CONTRACT', citation: historyCitation,
    }]);
    const unmatchedStateFact = unmatchedState.facts.find(fact => fact.kind === 'contract-history-state');
    const historyEvidenceId = unmatchedState.evidence.find(item => item.citation.recordId === historyCitation.recordId)?.evidenceId;
    expect(unmatchedStateFact?.evidenceIds).toEqual(historyEvidenceId ? [historyEvidenceId] : []);
    expect(unmatchedStateFact?.gaps).toContain('matching-award-not-found');
    expect(unmatchedStateFact?.evidenceIds.some(id => unmatchedState.evidence.find(item => item.evidenceId === id)?.citation.source === 'canadabuys-award'))
      .toBe(false);

    const historyRow = { contractNumber, citation: historyCitation };
    const projection = projectPublicChainPage(pageWithReceipt, [historyRow]);
    const rowForView = {
      contractNumber,
      title: pageWithReceipt.chain.title.en,
      url: historyUrl,
      retrievalDate: historyObservedAt.slice(0, 10),
      citation: historyCitation,
    };
    const components = toPublicPageComponents(pageWithReceipt.chain, [rowForView]);
    const view = toProcurementRecordView({
      ...projection,
      ...components,
      access: projection.page.access,
      lang: 'en',
    });
    const fact = projection.traceability.facts.find(item => item.kind === 'contract-history-row');
    const citationView = view.citations.find(item => item.recordId === historyCitation.recordId);
    expect(fact?.evidenceIds).toContain(projection.traceability.evidence.find(item => item.citation.recordId === historyCitation.recordId)?.evidenceId);
    expect(citationView?.factIds).toContain(fact?.factId);
    expect(view.contractRows[0]?.citation).not.toBeNull();
    expect(projection.licensedItems.find(item => item.recordId === historyCitation.recordId)?.sourceId).toBe('fin-15');
  });

  it('marks reference-only solicitation and contract-history gaps instead of inventing evidence', () => {
    const page = toChainPage(awardChain);
    const unmatchedContractRow = buildPublicTraceability(page, [{ contractNumber: 'SYNTHETIC-UNMATCHED-CONTRACT' }])
      .facts.find(item => item.kind === 'contract-history-row');
    expect(unmatchedContractRow?.gaps).toContain('citation-not-retained');
    expect(unmatchedContractRow?.gaps).toContain('matching-award-not-found');

    const tender = fixture.tenderNotices[0];
    if (!tender) throw new Error('Missing tender fixture');
    const referenceOnlyInput: ChainInput = {
      ...fixture,
      tenderNotices: [{ ...tender, solicitationNumber: null }],
      awardNotices: [],
      proactiveContracts: [],
    };
    const referenceOnly = buildProcurementChains(referenceOnlyInput, {
      asOf: '2026-12-04T23:59:59Z', resolver: identityResolver(fixture.organizations),
    })[0];
    if (!referenceOnly) throw new Error('Missing reference-only chain');
    const solicitation = buildPublicTraceability(toChainPage(referenceOnly)).facts
      .find(item => item.kind === 'solicitation');
    expect(solicitation?.evidenceIds).toHaveLength(0);
    expect(solicitation?.gaps).toContain('citation-not-retained');
  });

  it('fails closed when a public citation has no matching retained receipt', () => {
    const page = toChainPage(chain);
    const citation = page.citations[0];
    if (!citation) throw new Error('Missing fixture citation');
    const missingReceipt = {
      ...page,
      chain: {
        ...page.chain,
        coverage: {
          ...page.chain.coverage,
          sources: page.chain.coverage.sources.filter(source => source.sourceUrl !== citation.receipt.sourceUrl
            || source.sha256 !== citation.receipt.sha256 || source.observedAt !== citation.receipt.observedAt),
        },
      },
    };
    expect(() => buildPublicTraceability(missingReceipt)).toThrow(/no public matching receipt/);
  });

  it('rejects FIN-16 citations rather than exposing their receipt or evidence', () => {
    const privateChain = buildProcurementChains(fixture, {
      asOf: '2026-12-04T23:59:59Z', resolver: identityResolver(fixture.organizations),
    }).find(item => item.chainId === 'pchain:s5463484')!;
    const page = toChainPage(privateChain);
    const privateCitation = privateChain.contractHistory.proactive[0]?.citation;
    expect(page.chain.contractHistory.proactive).toHaveLength(0);
    expect(page.citations.some(citation => citation.source === 'proactive-disclosure')).toBe(false);
    if (privateCitation) {
      expect(() => buildPublicTraceability({ ...page, citations: [...page.citations, privateCitation] }))
        .toThrow(/FIN-16/);
    }
  });
});
