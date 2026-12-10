import { truncate } from '@chester-hill-solutions/corpus';
import { z } from 'zod';
import { normalizeProvisionSection } from '../../../src/corpora/citation-resolution';
import { readJsonBody } from '../../../src/http';
import { isOfficialStatutesUrl } from '../../../src/web/policy-evidence.server';
import type { AppEnv } from './env.server';
import { workspaceApiRequest } from './workspace-api.server';

export const statuteLookupForm = z.object({ act: z.string().trim().min(1).max(200), section: z.string().trim().min(1).max(60),
  language: z.enum(['en', 'fr']),
});

const statute = z.object({
  id: z.string().min(1), kind: z.literal('statute'), corpusId: z.literal('statutes-canada'),
  citationUrl: z.string().max(1500).refine(isOfficialStatutesUrl), language: z.enum(['en', 'fr']), body: z.string().optional(), excerpt: z.string().optional(),
  extra: z.object({ act: z.string().min(1), section: z.string().min(1), citation: z.string().optional(),
    status: z.string().optional(), inForce: z.boolean() }),
});
const responseSchema = z.object({ items: z.array(statute).max(1), attribution: z.string().min(1) });
const uncertainSchema = z.object({ code: z.literal('USAGE_UNAVAILABLE'), uncertain: z.literal(true),
  operationId: z.uuid().optional(), month: z.string().regex(/^\d{4}-\d{2}$/u).optional(),
});

export type WorkspaceStatute = { id: string; act: string; section: string; citation?: string; sourceUrl: string;
  language: 'en' | 'fr'; status?: string; inForce: boolean; excerpt: string | null };
export type WorkspaceRetrievalFailure = { state: 'unavailable' | 'quota' } | { state: 'uncertain'; operationId?: string; month?: string };
export type StatuteLookup = { state: 'found'; provision: WorkspaceStatute; attribution: string }
  | { state: 'empty' } | WorkspaceRetrievalFailure;

type LookupEnv = Pick<AppEnv, 'WORKSPACE_STATUTE_LOOKUP_ID' | 'WORKSPACE_STATUTE_LOOKUP_KEY'> & {
  CIVICSIGNAL_API?: Pick<NonNullable<AppEnv['CIVICSIGNAL_API']>, 'fetch'>;
};

export function workspaceStatuteRequest(env: LookupEnv, workspaceId: string) {
  const request = workspaceApiRequest(env, workspaceId);
  return request ? (path: '/api/statutes' | '/api/changes' | '/api/gazette/changes', query: Record<string, string | number>) =>
    request(path, query) : null;
}

export async function workspaceRetrievalFailure(response: Response): Promise<WorkspaceRetrievalFailure> {
  if (response.status === 503) {
    const uncertain = uncertainSchema.safeParse(await readJsonBody(response, 64 * 1024).catch(() => null));
    return uncertain.success ? { state: 'uncertain', operationId: uncertain.data.operationId, month: uncertain.data.month } : { state: 'unavailable' };
  }
  await response.body?.cancel().catch(() => {});
  return { state: response.status === 429 ? 'quota' : 'unavailable' };
}

export function workspaceStatuteLookup(env: LookupEnv, workspaceId: string) {
  const request = workspaceStatuteRequest(env, workspaceId);
  if (!request) return null;

  return async (query: z.infer<typeof statuteLookupForm>): Promise<StatuteLookup> => {
    try {
      const { act, section, language } = query;
      const response = await request('/api/statutes', { act, section, language, limit: 1 });
      if (response.status !== 200) return await workspaceRetrievalFailure(response);
      const parsed = responseSchema.safeParse(await readJsonBody(response, 1024 * 1024));
      if (!parsed.success) return { state: 'uncertain' };
      const item = parsed.data.items[0];
      if (!item) return { state: 'empty' };
      if (item.language !== query.language || item.extra.act !== query.act || item.extra.section !== normalizeProvisionSection(query.section)) {
        return { state: 'uncertain' };
      }
      return { state: 'found', attribution: parsed.data.attribution, provision: {
        id: item.id, sourceUrl: item.citationUrl, language: item.language, ...item.extra,
        excerpt: item.excerpt ? truncate(item.excerpt, 1800) : item.body ? truncate(item.body, 1800) : null,
      } };
    } catch {
      // A transport failure can follow retrieval and usage settlement. Let the user decide whether to submit again.
      return { state: 'uncertain' };
    }
  };
}
