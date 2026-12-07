import { appEnv, type AppEnv } from '../env.server';
import { readBrief } from '../../../../src/procurement/workspace';
import type { CitedBrief } from '../../../../src/procurement/chain';

type LoaderContext = { get(context: typeof appEnv): AppEnv };

export type PublicBriefData = { brief: CitedBrief; lang: 'en' | 'fr' };

/**
 * The public brief read. It takes no workspace session: a brief is readable
 * by anyone holding its unguessable id, which is what makes the URL safe to
 * forward to a colleague with no account.
 */
export async function loadProcurementBrief(args: {
  context: LoaderContext;
  params: { lang?: string; briefId?: string };
}): Promise<PublicBriefData> {
  const lang = args.params.lang === 'fr' ? 'fr' : args.params.lang === 'en' ? 'en' : null;
  if (!lang || !args.params.briefId) throw new Response(null, { status: 404 });
  const db = args.context.get(appEnv).PROCUREMENT_DB;
  if (!db) throw new Response('Procurement store is not connected.', { status: 503 });
  let briefId: string;
  try {
    briefId = decodeURIComponent(args.params.briefId);
  } catch {
    throw new Response(null, { status: 404 });
  }
  const brief = await readBrief(db, briefId);
  if (!brief) throw new Response(null, { status: 404 });
  return { brief, lang };
}
