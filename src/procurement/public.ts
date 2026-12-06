import { toPublicPageComponents, type AwardHistory, type CoverageView, type WhoBlock } from './view';
import { readChainPage, type ProcurementDatabase } from './store';
import { emitPublicProcurementItem, type ProcurementSourceId } from './licensing';
import type { ChainPage, Citation } from './chain';

/**
 * The public procurement read boundary.
 *
 * The page is built by the read model, then every citation is passed through the
 * V5.6 gate before it leaves. The public route and the MCP tool call this same
 * function, so parity is structural rather than a copy.
 */

export type PublicProcurementChain = {
  page: ChainPage;
  who: WhoBlock;
  awardHistory: AwardHistory;
  coverage: CoverageView;
  access: ChainPage['access'];
};

export function sourceIdForCitation(source: Citation['source']): ProcurementSourceId | null {
  switch (source) {
    case 'canadabuys-tender': return 'fin-13';
    case 'canadabuys-award': return 'fin-15';
    case 'canadabuys-contract-history': return 'fin-15';
    case 'proactive-disclosure': return 'fin-16';
    default: return null;
  }
}

export function emitPublicChainPage(page: ChainPage): ChainPage {
  if (page.contractHistory.proactive.length > 0 || page.chain.contractHistory.proactive.length > 0) {
    throw new Error('Public procurement page contains FIN-16 proactive rows.');
  }
  for (const citation of page.citations) {
    if (citation.source === 'proactive-disclosure') {
      throw new Error('Public procurement page contains a FIN-16 citation.');
    }
    const sourceId = sourceIdForCitation(citation.source);
    if (!sourceId) throw new Error(`No public procurement policy for ${citation.source}.`);
    emitPublicProcurementItem({
      sourceId,
      recordId: citation.recordId,
      title: page.chain.title.en,
      citationUrl: citation.url ?? citation.receipt.sourceUrl,
      retrievalDate: citation.receipt.observedAt.slice(0, 10),
    });
  }
  return page;
}

export async function readPublicProcurementChain(db: ProcurementDatabase, chainId: string): Promise<PublicProcurementChain | null> {
  const page = await readChainPage(db, chainId);
  if (!page) return null;
  const emitted = emitPublicChainPage(page);
  const components = toPublicPageComponents(emitted.chain);
  return { page: emitted, ...components, access: emitted.access };
}