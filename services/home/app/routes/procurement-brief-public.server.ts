import type { RouterContextProvider } from 'react-router';
import { procurementStoreMessages, readBrief } from '../../../../src/procurement/workspace';
import { readProcurementMaterialization, type ProcurementDatabase, type ProcurementMaterializationPointer } from '../../../../src/procurement/store';
import type { CitedBrief } from '../../../../src/procurement/chain';
import { appEnv } from '../env.server';
import { optionalProcurementStore } from '../procurement-env.server';

type LoaderContext = Pick<RouterContextProvider, 'get'>;

export type PublicBriefData = {
  brief: CitedBrief;
  lang: 'en' | 'fr';
  /**
   * Secondary reads, streamed after the brief paints. Object of promise keys,
   * never a bare promise (standing frontend standard).
   */
  deferred: { catalogue: Promise<ProcurementMaterializationPointer | null> };
};

export type ProcurementBriefDeps = {
  /** Test seam: the deferred catalogue read. Defaults to the real store read. */
  readCatalogue?: (db: ProcurementDatabase) => Promise<ProcurementMaterializationPointer | null>;
};

/**
 * The public brief read. It takes no workspace session: a brief is readable
 * by anyone holding its unguessable id, which is what makes the URL safe to
 * forward to a colleague with no account.
 *
 * The public boundary refuses FIN-16 proactive disclosure even if a stored
 * brief was written by an older or buggy producer: a public page must never
 * show gated material because of what happens to be in the row.
 */
export async function loadProcurementBrief(args: {
  context: LoaderContext;
  params: { lang?: string; briefId?: string };
}, deps: ProcurementBriefDeps = {}): Promise<PublicBriefData> {
  const lang = args.params.lang === 'fr' ? 'fr' : args.params.lang === 'en' ? 'en' : null;
  if (!lang || !args.params.briefId) throw new Response(null, { status: 404 });
  const db = optionalProcurementStore(args.context.get(appEnv));
  if (!db) throw new Response(procurementStoreMessages.notConnected, { status: 503 });
  let briefId: string;
  try {
    briefId = decodeURIComponent(args.params.briefId);
  } catch {
    throw new Response(null, { status: 404 });
  }
  const brief = await readBrief(db, briefId);
  if (!brief) throw new Response(null, { status: 404 });
  for (const chain of brief.chains) {
    for (const citation of chain.citations) {
      if (citation.source === 'proactive-disclosure') throw new Response(null, { status: 404 });
    }
  }
  for (const source of brief.sources) {
    if (source.collection === 'federal-proactive-contracts') throw new Response(null, { status: 404 });
  }
  // Start after the brief is known good, do not await: the header and chains
  // render from the brief, and this footer line fills in when the store answers.
  const catalogue = (deps.readCatalogue ?? readProcurementMaterialization)(db);
  return { brief, lang, deferred: { catalogue } };
}
