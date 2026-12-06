import { appEnv, type AppEnv } from '../env.server';
import { readPublicProcurementChain, type PublicProcurementChain } from '../../../../src/procurement/public';

type LoaderContext = { get(context: typeof appEnv): AppEnv };

export type ProcurementRecordData = PublicProcurementChain & { lang: 'en' | 'fr' };

function notFound() {
  return new Response(null, { status: 404 });
}

function unavailable(message: string) {
  return new Response(message, { status: 503, headers: { 'Content-Type': 'text/plain; charset=UTF-8' } });
}

export function procurementRecordResponse(data: ProcurementRecordData, format: string | null): ProcurementRecordData | Response {
  return format === 'json'
    ? Response.json(data, { headers: { 'Cache-Control': 'public, max-age=60' } })
    : data;
}

export async function loadProcurementRecord(args: {
  context: LoaderContext;
  params: { lang?: string; chainId?: string };
}): Promise<ProcurementRecordData> {
  const lang = args.params.lang === 'fr' ? 'fr' : args.params.lang === 'en' ? 'en' : null;
  if (!lang || !args.params.chainId) throw notFound();
  let chainId: string;
  try {
    chainId = decodeURIComponent(args.params.chainId);
  } catch {
    throw notFound();
  }
  const db = args.context.get(appEnv).PROCUREMENT_DB;
  if (!db) throw unavailable('Procurement store is not connected.');
  try {
    const data = await readPublicProcurementChain(db, chainId);
    if (!data) throw notFound();
    return { ...data, lang };
  } catch (error) {
    if (error instanceof Response) throw error;
    if (String(error).includes('no such table')) throw unavailable('Procurement store is not migrated.');
    throw error;
  }
}