import { z } from 'zod';
import { AccessError } from '../access';
import { readPublicProcurementChain, type PublicProcurementChain } from '../procurement/public';
import type { Env } from '../types';

export const procurementChainInput = z.object({
  chainId: z.string().trim().min(1).max(200).describe('Procurement chain id, for example pchain:w0107-275641.'),
  language: z.enum(['en', 'fr']).default('en').describe('Preferred label language; the record keeps both published languages.'),
}).strict();

export async function readProcurementChainTool(env: Env, args: z.infer<typeof procurementChainInput>): Promise<PublicProcurementChain> {
  if (!env.PROCUREMENT_DB) throw new AccessError('RETRIEVAL_UNAVAILABLE', 'The procurement store is not connected.', 503);
  const chain = await readPublicProcurementChain(env.PROCUREMENT_DB, args.chainId);
  if (!chain) throw new AccessError('NOT_FOUND', 'Procurement chain not found.', 404);
  return chain;
}
