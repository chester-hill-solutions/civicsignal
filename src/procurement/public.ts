import {
  toPublicPageComponents, type AwardHistory, type ContractHistoryRow, type CoverageView, type WhoBlock,
} from './view';
import { readChainPage, type ProcurementDatabase } from './store';
import { emitPublicProcurementItem, type ProcurementSourceId, type PublicProcurementItem } from './licensing';
import type { ChainPage, Citation } from './chain';
import {
  buildPublicTraceability, publicCitationsForPage, type ContractHistoryTraceRow, type PublicTraceability,
} from './traceability';

/**
 * The public procurement read boundary.
 *
 * The page is built by the read model, then every citation is passed through the
 * V5.6 gate before it leaves. The public route and the MCP tool call this same
 * function, so parity is structural rather than a copy.
 */

export type PublicProcurementChain = {
  page: ChainPage;
  /** Optional additive public projection; legacy clients may ignore it. */
  licensedItems?: PublicProcurementItem[];
  traceability?: PublicTraceability;
  who: WhoBlock;
  awardHistory: AwardHistory;
  coverage: CoverageView;
  access: ChainPage['access'];
};

export type PublicChainProjection = {
  page: ChainPage;
  licensedItems: PublicProcurementItem[];
  traceability: PublicTraceability;
};

const FIN_14_NOTICE_TYPES = new Set([
  'Request for Information\u0000Demande de renseignements',
  'Advance Contract Award Notice\u0000Préavis d’attribution du contrat',
]);
const FIN_13_NOTICE_TYPES = new Set([
  'Not Applicable\u0000Sans objet',
  'RFP against Supply Arrangement\u0000Demande de proposition découlant d’un arrangement en matière d’approvisionnement',
  'Request for Proposal\u0000Demande de propositions',
  'Request for Standing Offer\u0000Demande d’offre à commandes',
]);
const CANADABUYS_RECEIPT_COLLECTIONS = new Set(['canadabuys-procurement-links', 'canadabuys-tender-notices']);

function matchingReceipt(citation: Citation, page: ChainPage) {
  return page.chain.coverage.sources.find(receipt => receipt.sourceUrl === citation.receipt.sourceUrl
    && receipt.sha256 === citation.receipt.sha256
    && receipt.observedAt === citation.receipt.observedAt
    && CANADABUYS_RECEIPT_COLLECTIONS.has(receipt.collection));
}

/**
 * Kept for consumers of the former source-only API. A source kind alone does
 * not carry enough receipt/edition context for safe classification.
 */
export function sourceIdForCitation(_source: Citation['source']): ProcurementSourceId | null {
  return null;
}

export function sourceIdForContextualCitation(citation: Citation, page: ChainPage): ProcurementSourceId | null {
  const receipt = matchingReceipt(citation, page);
  if (!receipt) return null;
  switch (citation.source) {
    case 'canadabuys-tender': {
      const edition = page.chain.editions.find(item => item.citation.source === citation.source
        && item.citation.recordId === citation.recordId
        && item.citation.receipt.sourceUrl === citation.receipt.sourceUrl
        && item.citation.receipt.sha256 === citation.receipt.sha256
        && item.citation.receipt.observedAt === citation.receipt.observedAt);
      const noticeType = edition?.noticeTypeEn && edition.noticeTypeFr
        ? `${edition.noticeTypeEn}\u0000${edition.noticeTypeFr}`
        : null;
      const sourceUrl = receipt.sourceUrl;
      if (!edition || edition.citation.recordId !== citation.recordId
        || !/\/(?:\d{4}-\d{4}-)?TenderNotice-AvisAppelOffres\.csv$|\/openTenderNotice-ouvertAvisAppelOffres\.csv$/i.test(sourceUrl)) return null;
      // The tender-notices pipeline collection is FIN-13. FIN-14 is only the
      // contextual classification of these exact bilingual notice types in a
      // matching tender edition. Unknown/missing pairs fail closed.
      if (noticeType && FIN_14_NOTICE_TYPES.has(noticeType)) return 'fin-14';
      if (noticeType && FIN_13_NOTICE_TYPES.has(noticeType)) return 'fin-13';
      return null;
    }
    case 'canadabuys-award': return /\/(?:\d{4}-\d{4}-)?awardNotice-avisAttribution\.csv$/i.test(receipt.sourceUrl) ? 'fin-15' : null;
    case 'canadabuys-contract-history': return /\/(?:\d{4}-\d{4}-)?contractHistory-contratsOctroyes\.csv$|\/contractHistoryComplete-contratsOctroyesComplet\.csv$/i.test(receipt.sourceUrl) ? 'fin-15' : null;
    case 'proactive-disclosure': return 'fin-16';
    default: return null;
  }
}

export function projectPublicChainPage(
  page: ChainPage,
  contractHistoryRows: readonly ContractHistoryTraceRow[] = [],
): PublicChainProjection {
  if (page.contractHistory.proactive.length > 0 || page.chain.contractHistory.proactive.length > 0) {
    throw new Error('Public procurement page contains FIN-16 proactive rows.');
  }
  if ([...page.coverage.sources, ...page.chain.coverage.sources]
    .some(source => source.collection === 'federal-proactive-contracts')
    || [...page.coverage.fields, ...page.chain.coverage.fields].some(field => field.field === 'proactive-disclosure')) {
    throw new Error('Public procurement page contains FIN-16 receipt or coverage.');
  }
  const licensedItems = publicCitationsForPage(page, contractHistoryRows).map(citation => {
    if (citation.source === 'proactive-disclosure') {
      throw new Error('Public procurement page contains a FIN-16 citation.');
    }
    const sourceId = sourceIdForContextualCitation(citation, page);
    if (!sourceId) throw new Error(`No public procurement policy for ${citation.source}.`);
    return emitPublicProcurementItem({
      sourceId,
      recordId: citation.recordId,
      title: page.chain.title.en,
      citationUrl: citation.url ?? citation.receipt.sourceUrl,
      retrievalDate: citation.receipt.observedAt.slice(0, 10),
    });
  });
  return { page, licensedItems, traceability: buildPublicTraceability(page, contractHistoryRows) };
}

/** Preserve the original public boundary signature and return value. */
export function emitPublicChainPage(page: ChainPage): ChainPage {
  projectPublicChainPage(page);
  return page;
}

export async function readPublicProcurementChain(
  db: ProcurementDatabase,
  chainId: string,
  contractHistoryRows: readonly ContractHistoryRow[] = [],
): Promise<PublicProcurementChain | null> {
  const page = await readChainPage(db, chainId);
  if (!page) return null;
  const components = toPublicPageComponents(page.chain, [...contractHistoryRows]);
  const emitted = projectPublicChainPage(page, components.awardHistory.contractHistory.matches);
  return { ...emitted, ...components, access: emitted.page.access };
}
