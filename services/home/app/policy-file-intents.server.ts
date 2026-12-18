import { data, type RouterContextProvider } from 'react-router';
import { z } from 'zod';
import { PolicyFileError } from '../../../src/web/policy-files.server';
import { feedRecordSchema, feedResponseSchema, type FeedRecord } from '../../../src/web/policy-file-feed';
import { structuralLinkSources, structuralTargetFor, type StructuralLinkSource } from '../../../src/web/policy-file-links';
import { createPolicyFileStructuralLinks } from '../../../src/web/policy-file-links.server';
import { policyFileSharePath } from '../../../src/web/policy-file-share';
import { createPolicyFileShares } from '../../../src/web/policy-file-share.server';
import type { AppEnv } from './env.server';
import { requireFeature } from './middleware.server';
import { workspaceApiRequestResolved } from './workspace-api.server';

/** The signed-in member a policy-file request acts for. */
export type PolicyFileActor = { userId: string; workspaceId: string; fileId: string };

export type LinkResult = { state: 'attached' | 'detached' | 'invalid' | 'not-found' | 'unavailable'; recordKey?: string };
export type LinkSearchResult = { state: 'ok' | 'invalid' | 'unavailable'; candidates?: FeedRecord[] };
export type ShareResult = { state: 'created'; path: string; expiresAt: number } | { state: 'revoked' }
  | { state: 'invalid' | 'unavailable' };

type IntentContext = Readonly<RouterContextProvider>;

// structuralLinkInput carries a superRefine, and Zod 4 refuses pick/omit on a
// refined object schema. Detach only needs the identity fields, so parse them
// with an explicit schema instead of deriving one.
const detachInput = z.object({
  source: z.enum(structuralLinkSources),
  recordKey: z.string().trim().min(1).max(300),
});

async function searchLinkCandidates({ context, env, actor, form, headers }: {
  context: IntentContext; env: AppEnv; actor: PolicyFileActor; form: FormData; headers: Headers;
}) {
  requireFeature(context, 'workspace.file_feed');
  const query = String(form.get('linkQuery') ?? '').trim();
  const language = form.get('language') === 'fr' ? 'fr' : 'en';
  if (query.length < 2 || query.length > 120) {
    return data<LinkSearchResult>({ state: 'invalid' }, { status: 400, headers });
  }
  const request = await workspaceApiRequestResolved(env, actor.workspaceId);
  if (!request) return data<LinkSearchResult>({ state: 'unavailable' }, { status: 503, headers });
  try {
    const response = await request('/api/workspace/feed', {
      [language === 'fr' ? 'termFr' : 'termEn']: query, language, limit: 12,
    });
    if (response.status !== 200) { await response.body?.cancel(); return data<LinkSearchResult>({ state: 'unavailable' }, { status: 503, headers }); }
    const parsed = feedResponseSchema.safeParse(await response.json());
    if (!parsed.success) return data<LinkSearchResult>({ state: 'unavailable' }, { status: 503, headers });
    const candidates = parsed.data.records
      // The record endpoint used to verify attachments does not resolve bills.
      .filter(record => record.source !== 'bill' && structuralTargetFor(record) !== null)
      .slice(0, 8)
      .map(record => ({ ...record, hiddenExclusionCount: 0, reader: { ...record.reader, path: `?reader=${encodeURIComponent(record.recordKey)}` } }));
    return data<LinkSearchResult>({ state: 'ok', candidates }, { headers });
  } catch {
    return data<LinkSearchResult>({ state: 'unavailable' }, { status: 503, headers });
  }
}

async function attachStructuralLink({ context, env, actor, form, database, headers }: {
  context: IntentContext; env: AppEnv; actor: PolicyFileActor; form: FormData; database: D1Database; headers: Headers;
}) {
  requireFeature(context, 'workspace.file_feed');
  const recordKey = String(form.get('recordKey') ?? '').trim();
  if (!recordKey || recordKey.length > 300) return data<LinkResult>({ state: 'invalid' }, { status: 400, headers });
  const request = await workspaceApiRequestResolved(env, actor.workspaceId);
  if (!request) return data<LinkResult>({ state: 'unavailable' }, { status: 503, headers });
  try {
    const response = await request('/api/workspace/record', { recordKey });
    if (response.status !== 200) { await response.body?.cancel(); return data<LinkResult>({ state: 'not-found' }, { status: 404, headers }); }
    const body = (await response.json()) as { record?: unknown };
    const parsed = feedRecordSchema.safeParse(body.record);
    if (!parsed.success) return data<LinkResult>({ state: 'not-found' }, { status: 404, headers });
    const record = parsed.data;
    const targetType = structuralTargetFor(record);
    if (!targetType) return data<LinkResult>({ state: 'invalid' }, { status: 400, headers });
    await createPolicyFileStructuralLinks(database).attach({
      ...actor, source: record.source as StructuralLinkSource, targetType, recordKey: record.recordKey,
      kind: record.kind, title: record.title, officialUrl: record.meta.officialUrl,
      language: record.meta.language, date: record.meta.date,
    });
    return data<LinkResult>({ state: 'attached', recordKey: record.recordKey }, { headers });
  } catch (error) {
    if (error instanceof PolicyFileError) {
      return data<LinkResult>({ state: error.code === 'invalid' ? 'invalid' : 'unavailable' },
        { status: error.status, headers });
    }
    return data<LinkResult>({ state: 'unavailable' }, { status: 503, headers });
  }
}

async function detachStructuralLink({ context, actor, form, database, headers }: {
  context: IntentContext; actor: PolicyFileActor; form: FormData; database: D1Database; headers: Headers;
}) {
  requireFeature(context, 'workspace.file_feed');
  const parsed = detachInput.safeParse({ source: form.get('source'), recordKey: form.get('recordKey') });
  if (!parsed.success) return data<LinkResult>({ state: 'invalid' }, { status: 400, headers });
  try {
    await createPolicyFileStructuralLinks(database).detach({ ...actor, ...parsed.data });
    return data<LinkResult>({ state: 'detached', recordKey: parsed.data.recordKey }, { headers });
  } catch (error) {
    if (error instanceof PolicyFileError) {
      return data<LinkResult>({ state: error.code === 'invalid' ? 'invalid' : 'unavailable' },
        { status: error.status, headers });
    }
    return data<LinkResult>({ state: 'unavailable' }, { status: 503, headers });
  }
}

async function shareIntent(options: {
  actor: PolicyFileActor; form: FormData; intent: string; database: D1Database; headers: Headers;
}) {
  const shares = createPolicyFileShares(options.database);
  try {
    if (options.intent === 'create-share') {
      const durationDays = Number(options.form.get('durationDays'));
      const created = await shares.create(options.actor, { durationDays });
      return data<ShareResult>({ state: 'created', path: policyFileSharePath(created.token), expiresAt: created.expiresAt },
        { headers: options.headers });
    }
    const shareId = String(options.form.get('shareId') ?? '');
    if (!shareId) return data<ShareResult>({ state: 'invalid' }, { status: 400, headers: options.headers });
    await shares.revoke({ ...options.actor, shareId });
    return data<ShareResult>({ state: 'revoked' }, { headers: options.headers });
  } catch (error) {
    if (error instanceof PolicyFileError) {
      return data<ShareResult>({ state: error.code === 'invalid' ? 'invalid' : 'unavailable' },
        { status: error.status, headers: options.headers });
    }
    return data<ShareResult>({ state: 'unavailable' }, { status: 503, headers: options.headers });
  }
}

/**
 * Handles the intents that belong to the file settings surface. Returns null
 * for an intent this surface does not own so the route can answer 400 instead
 * of falling through to another form parser.
 */
export async function runPolicyFileSettingsIntent(options: {
  context: IntentContext;
  env: AppEnv;
  actor: PolicyFileActor;
  form: FormData;
  intent: string;
  database: D1Database;
  headers: Headers;
}) {
  switch (options.intent) {
    case 'link-search': return searchLinkCandidates(options);
    case 'attach-link': return attachStructuralLink(options);
    case 'detach-link': return detachStructuralLink(options);
    case 'create-share':
    case 'revoke-share': return shareIntent({ ...options, intent: options.intent });
    default: return null;
  }
}
