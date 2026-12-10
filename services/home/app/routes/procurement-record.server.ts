import type { RouterContextProvider } from 'react-router';
import { procurementStoreMessages } from '../../../../src/procurement/workspace';
import { readPublicProcurementChain, type PublicProcurementChain } from '../../../../src/procurement/public';
import { appEnv } from '../env.server';
import { optionalProcurementStore } from '../procurement-env.server';

type LoaderContext = Pick<RouterContextProvider, 'get'>;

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
  const db = optionalProcurementStore(args.context.get(appEnv));
  if (!db) throw unavailable(procurementStoreMessages.notConnected);
  try {
    const data = await readPublicProcurementChain(db, chainId);
    if (!data) throw notFound();
    return { ...data, lang };
  } catch (error) {
    if (error instanceof Response) throw error;
    if (String(error).includes('no such table')) throw unavailable(procurementStoreMessages.notMigrated);
    throw error;
  }
}