import { z } from 'zod';
import { citationSchema, sourceReceiptSchema, type ChainPage, type Citation } from './chain';

/**
 * Read-only fact/evidence projection for the public chain. All identifiers are
 * derived from existing chain, source-record, edition, change, and citation
 * identities. It is not a persisted graph; missing source fields and locators
 * remain explicit gaps rather than inferred metadata.
 */
const editionRefSchema = z.strictObject({
  referenceNumber: z.string().min(1),
  amendmentNumber: z.string().min(1),
  publishedAt: z.string().date(),
});

const traceabilityGapSchema = z.enum([
  'source-field-and-row-locator-not-retained',
  'derivation-rule-version-not-retained',
  'referenced-edition-not-found',
  'matching-award-not-found',
  'contract-history-rows-not-provided',
  'citation-not-retained',
]);

const evidenceSchema = z.strictObject({
  evidenceId: z.string().min(1),
  sourceRecordId: z.string().min(1),
  citation: citationSchema,
  receipt: sourceReceiptSchema,
  edition: editionRefSchema.nullable(),
  fieldPath: z.null(),
  locator: z.null(),
  gap: z.literal('source-field-and-row-locator-not-retained'),
  factIds: z.array(z.string().min(1)),
});

const factSchema = z.strictObject({
  factId: z.string().min(1),
  kind: z.enum([
    'chain-title', 'chain-identity', 'solicitation', 'stage', 'kicker', 'edition', 'change',
    'role', 'award', 'money', 'action', 'contract-history-state', 'contract-history-row',
  ]),
  evidenceIds: z.array(z.string().min(1)),
  derivationBasis: z.string().nullable(),
  gaps: z.array(traceabilityGapSchema).min(1),
});

export const publicTraceabilitySchema = z.strictObject({
  contract: z.literal('civicsignal.procurement.traceability.v1'),
  chainId: z.string().min(1),
  evidence: z.array(evidenceSchema),
  facts: z.array(factSchema),
});

export type PublicTraceability = z.infer<typeof publicTraceabilitySchema>;
export type PublicTraceabilityFact = PublicTraceability['facts'][number];
export type ContractHistoryTraceRow = { contractNumber: string; citation?: Citation | null };

function citationKey(citation: Citation): string {
  return JSON.stringify([
    citation.source, citation.recordId, citation.url, citation.publishedAt,
    citation.language, citation.receipt.sourceUrl, citation.receipt.sha256, citation.receipt.observedAt,
  ]);
}

function stableId(prefix: string, parts: readonly string[]): string {
  return [prefix, ...parts.map(part => encodeURIComponent(part))].join(':');
}

function evidenceIdFor(citation: Citation): string {
  return stableId('evidence', [
    citation.source, citation.recordId, citation.url ?? '', citation.language, citation.receipt.sourceUrl,
    citation.receipt.sha256, citation.receipt.observedAt,
  ]);
}

function sameReceipt(citation: Citation, receipt: PublicTraceability['evidence'][number]['receipt']): boolean {
  return receipt.sourceUrl === citation.receipt.sourceUrl
    && receipt.sha256 === citation.receipt.sha256
    && receipt.observedAt === citation.receipt.observedAt;
}

export function publicCitationsForPage(
  page: ChainPage,
  contractHistoryRows: readonly ContractHistoryTraceRow[] = [],
): Citation[] {
  if (page.contractHistory.proactive.length > 0 || page.chain.contractHistory.proactive.length > 0) {
    throw new Error('Public traceability cannot include FIN-16 proactive rows.');
  }
  const citations = [
    ...page.citations,
    page.actionVerdict.citation,
    ...(page.changePanel.latest ? [page.changePanel.latest.citation] : []),
    ...page.changePanel.changes.map(change => change.citation),
    ...page.chain.editions.map(edition => edition.citation),
    ...page.chain.changes.map(change => change.citation),
    ...page.chain.organizations.map(organization => organization.citation),
    ...page.chain.awards.map(award => award.citation),
    ...(page.chain.money?.values ?? []).map(value => value.citation),
    ...contractHistoryRows.flatMap(row => row.citation ? [row.citation] : []),
  ];
  const unique = new Map<string, Citation>();
  for (const citation of citations) {
    if (citation.source === 'proactive-disclosure') {
      throw new Error('Public traceability cannot include FIN-16 citations.');
    }
    unique.set(citationKey(citation), citation);
  }
  return [...unique.values()];
}

export function buildPublicTraceability(
  page: ChainPage,
  contractHistoryRows: readonly ContractHistoryTraceRow[] = [],
): PublicTraceability {
  const evidenceByCitation = new Map<string, PublicTraceability['evidence'][number]>();
  for (const citation of publicCitationsForPage(page, contractHistoryRows)) {
    const receipt = page.chain.coverage.sources.find(candidate => sameReceipt(citation, candidate));
    if (!receipt || receipt.collection === 'federal-proactive-contracts') {
      throw new Error(`Public traceability has no public matching receipt for ${citation.source}:${citation.recordId}.`);
    }
    const edition = citation.source === 'canadabuys-tender'
      ? page.chain.editions.find(candidate => candidate.citation.recordId === citation.recordId
          && candidate.citation.source === citation.source
          && candidate.citation.publishedAt === citation.publishedAt
          && candidate.citation.receipt.sourceUrl === citation.receipt.sourceUrl
          && candidate.citation.receipt.sha256 === citation.receipt.sha256
          && candidate.citation.receipt.observedAt === citation.receipt.observedAt)
      : undefined;
    evidenceByCitation.set(citationKey(citation), {
      evidenceId: evidenceIdFor(citation),
      sourceRecordId: citation.recordId,
      citation,
      receipt,
      edition: edition ? {
        referenceNumber: edition.referenceNumber,
        amendmentNumber: edition.amendmentNumber,
        publishedAt: edition.publishedAt,
      } : null,
      fieldPath: null,
      locator: null,
      gap: 'source-field-and-row-locator-not-retained',
      factIds: [],
    });
  }

  const evidenceIdsFor = (citations: readonly Citation[]): string[] => {
    const ids = new Set<string>();
    for (const citation of citations) {
      const evidence = evidenceByCitation.get(citationKey(citation));
      if (!evidence) throw new Error(`Public fact citation is missing from traceability: ${citation.recordId}.`);
      ids.add(evidence.evidenceId);
    }
    return [...ids];
  };

  const facts: PublicTraceabilityFact[] = [];
  const addFact = (args: {
    kind: PublicTraceabilityFact['kind'];
    identity: string[];
    citations: Citation[];
    derivationBasis?: string | null;
    extraGaps?: PublicTraceabilityFact['gaps'];
  }) => {
    const evidenceIds = evidenceIdsFor(args.citations);
    const gaps = new Set<PublicTraceabilityFact['gaps'][number]>([
      ...(args.extraGaps ?? []),
      ...(evidenceIds.length ? ['source-field-and-row-locator-not-retained' as const] : ['citation-not-retained' as const]),
    ]);
    const fact: PublicTraceabilityFact = {
      factId: stableId('fact', [args.kind, page.chain.chainId, ...args.identity]),
      kind: args.kind,
      evidenceIds,
      derivationBasis: args.derivationBasis ?? null,
      gaps: [...gaps],
    };
    facts.push(fact);
    for (const evidenceId of evidenceIds) {
      const evidence = [...evidenceByCitation.values()].find(item => item.evidenceId === evidenceId);
      if (evidence && !evidence.factIds.includes(fact.factId)) evidence.factIds.push(fact.factId);
    }
  };

  for (const edition of page.chain.editions) {
    addFact({
      kind: 'edition',
      identity: [edition.referenceNumber, edition.amendmentNumber],
      citations: [edition.citation],
    });
  }

  for (const change of page.changePanel.changes) {
    const relatedEditions = [change.from, change.to].flatMap(reference => {
      if (!reference) return [];
      const edition = page.chain.editions.find(item => item.referenceNumber === reference.referenceNumber
        && item.amendmentNumber === reference.amendmentNumber);
      return edition ? [edition.citation] : [];
    });
    const missingEdition = [change.from, change.to].some(reference => reference !== null
      && !page.chain.editions.some(item => item.referenceNumber === reference.referenceNumber
        && item.amendmentNumber === reference.amendmentNumber));
    addFact({
      kind: 'change',
      identity: [change.changeId],
      citations: [change.citation, ...relatedEditions],
      extraGaps: ['derivation-rule-version-not-retained', ...(missingEdition ? ['referenced-edition-not-found' as const] : [])],
    });
  }

  for (const organization of page.chain.organizations) {
    addFact({
      kind: 'role',
      identity: [organization.role, organization.id, organization.citation.source, organization.citation.recordId],
      citations: [organization.citation],
      derivationBasis: organization.basis,
      extraGaps: organization.basis === 'derived-buyer' ? ['derivation-rule-version-not-retained'] : [],
    });
  }

  for (const award of page.chain.awards) {
    addFact({
      kind: 'award',
      identity: [award.citation.source, award.citation.recordId, award.contractNumber],
      citations: [award.citation],
    });
  }

  for (const value of page.chain.money?.values ?? []) {
    addFact({
      kind: 'money',
      identity: [value.currency, value.citation.source, value.citation.recordId],
      citations: [value.citation],
      derivationBasis: page.chain.money?.rule ?? null,
      extraGaps: ['derivation-rule-version-not-retained'],
    });
  }

  const action = page.actionVerdict;
  const actionEdition = action.basedOn
    ? page.chain.editions.find(item => item.referenceNumber === action.basedOn?.referenceNumber
        && item.amendmentNumber === action.basedOn?.amendmentNumber)
    : undefined;
  addFact({
    kind: 'action',
    identity: ['action'],
    citations: [action.citation, ...(actionEdition ? [actionEdition.citation] : [])],
    extraGaps: [
      'derivation-rule-version-not-retained',
      ...(action.basedOn && !actionEdition ? ['referenced-edition-not-found' as const] : []),
    ],
  });

  const sourceCitations = [
    ...page.chain.editions.map(edition => edition.citation),
    ...page.chain.awards.map(award => award.citation),
  ];
  // ChainPage editions are newest-first (the builder and read view use this order).
  const latestEdition = page.chain.editions[0];
  const titleCitation = latestEdition?.citation ?? page.chain.awards[0]?.citation ?? null;
  addFact({
    kind: 'chain-title',
    identity: ['title'],
    citations: titleCitation ? [titleCitation] : [],
  });
  addFact({
    kind: 'chain-identity',
    identity: ['identity'],
    citations: sourceCitations,
    extraGaps: ['derivation-rule-version-not-retained'],
  });
  addFact({
    kind: 'solicitation',
    identity: ['solicitation'],
    citations: page.chain.solicitationNumber ? sourceCitations : [],
    extraGaps: page.chain.solicitationNumber ? [] : ['citation-not-retained'],
  });
  addFact({
    kind: 'stage',
    identity: ['stage'],
    citations: [
      ...(latestEdition ? [latestEdition.citation] : []),
      ...page.chain.awards.map(award => award.citation),
    ],
    extraGaps: ['derivation-rule-version-not-retained'],
  });

  const buyer = page.chain.organizations.find(organization => organization.role === 'buyer')
    ?? page.chain.organizations[0];
  addFact({
    kind: 'kicker',
    identity: ['kicker'],
    citations: [
      ...(buyer ? [buyer.citation] : []),
      ...(latestEdition ? [latestEdition.citation] : []),
      ...(page.chain.solicitationNumber ? sourceCitations : []),
    ],
    extraGaps: ['derivation-rule-version-not-retained'],
  });

  const matchedAwardCitations = (contractNumber: string) => page.chain.awards
    .filter(award => award.contractNumber === contractNumber)
    .map(award => award.citation);
  const hasExactAward = (contractNumber: string) => page.chain.awards
    .some(award => award.contractNumber === contractNumber);
  const matchedContractRows = contractHistoryRows.filter(row => hasExactAward(row.contractNumber));
  const contractHistoryStateCitations = matchedContractRows.length
    ? matchedContractRows.flatMap(row => [
      ...(row.citation ? [row.citation] : []),
      ...matchedAwardCitations(row.contractNumber),
    ])
    : contractHistoryRows.flatMap(row => row.citation ? [row.citation] : []);
  addFact({
    kind: 'contract-history-state',
    identity: [matchedContractRows.length ? 'connected' : 'not-connected'],
    citations: contractHistoryStateCitations,
    derivationBasis: matchedContractRows.length ? 'exact-contract-number-match' : null,
    extraGaps: [
      'derivation-rule-version-not-retained',
      ...(contractHistoryRows.length === 0
        ? ['contract-history-rows-not-provided' as const, 'citation-not-retained' as const]
        : []),
      ...(contractHistoryRows.some(row => !hasExactAward(row.contractNumber))
        ? ['matching-award-not-found' as const]
        : []),
      ...(contractHistoryRows.some(row => !row.citation) ? ['citation-not-retained' as const] : []),
    ],
  });
  for (const row of contractHistoryRows) {
    const matched = hasExactAward(row.contractNumber);
    addFact({
      kind: 'contract-history-row',
      identity: [row.contractNumber, row.citation?.source ?? 'citation-not-retained', row.citation?.recordId ?? ''],
      citations: [
        ...(row.citation ? [row.citation] : []),
        ...(matched ? matchedAwardCitations(row.contractNumber) : []),
      ],
      derivationBasis: matched ? 'exact-contract-number-match' : null,
      extraGaps: [
        'derivation-rule-version-not-retained',
        ...(!row.citation ? ['citation-not-retained' as const] : []),
        ...(!matched ? ['matching-award-not-found' as const] : []),
      ],
    });
  }

  return publicTraceabilitySchema.parse({
    contract: 'civicsignal.procurement.traceability.v1',
    chainId: page.chain.chainId,
    evidence: [...evidenceByCitation.values()],
    facts,
  });
}
