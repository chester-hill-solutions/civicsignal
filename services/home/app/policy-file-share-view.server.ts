import { createPolicyGazette } from '../../../src/web/policy-gazette.server';
import { createPolicySetups } from '../../../src/web/policy-setup.server';
import { createPolicyFileShares } from '../../../src/web/policy-file-share.server';
import { readPolicyFileFeed } from '../../../src/web/policy-file-feed.server';
import { relevanceFor, type FeedRecord } from '../../../src/web/policy-file-feed';
import { normalizeForSearch } from '../../../src/text';
import { WorkspaceAccessError, createWorkspaceAccess } from '../../../src/web/workspace-access.server';
import type { AppEnv } from './env.server';
import { workspaceApiRequestResolved } from './workspace-api.server';
import { resolveRuntimeGate } from './gates.server';
import type { GateActor, FeatureKey, FeatureDecision } from './gates';

type ShareViewInput = {
  database: D1Database;
  env: AppEnv;
  token: string;
  userId: string;
  language: 'en' | 'fr';
};

async function resolveShareContent({ database, env, token, userId }: ShareViewInput) {
  const shares = createPolicyFileShares(database);
  const metadata = await shares.resolveMetadata(token, userId);
  if (metadata.state === 'expired') return metadata;
  if (metadata.state !== 'ok') return metadata;

  let workspace;
  try {
    workspace = await createWorkspaceAccess(database).requireWorkspace({ userId, workspaceId: metadata.workspaceId });
  } catch (error) {
    if (error instanceof WorkspaceAccessError && error.status !== 503) return { state: 'not-entitled' as const };
    throw error;
  }
  const actor: GateActor = { workspaceId: metadata.workspaceId, role: workspace.role,
    canWritePolicy: workspace.canWritePolicy, canManageMembers: workspace.canManageMembers };
  const gate = await resolveRuntimeGate(database, env, actor);
  if (!gate.features['workspace.policy_files'].allowed || !gate.features['workspace.policy_view'].allowed) {
    return { state: 'feature-disabled' as const };
  }

  const content = await shares.readContent(metadata, userId);
  return content.state === 'ok' ? { ...content, features: gate.features } : content;
}

async function readSupportingShareData({ database, env, userId, language }: ShareViewInput,
  resolved: Extract<Awaited<ReturnType<typeof resolveShareContent>>, { state: 'ok'; features: Record<FeatureKey, FeatureDecision> }>) {
  const actor = { workspaceId: resolved.workspaceId, fileId: resolved.fileId, userId };
  const committeeRequest = resolved.features['workspace.file_feed'].allowed
    ? await workspaceApiRequestResolved(env, resolved.workspaceId) ?? undefined
    : undefined;
  return Promise.all([
    readPolicyFileFeed(database, actor, {
      committeeRequest, language,
    }).catch(() => null),
    createPolicyGazette(database).references(actor).catch(() => []),
    createPolicySetups(database).readFileSetup(actor).catch(() => null),
  ]);
}

function buildShareView(resolved: Extract<Awaited<ReturnType<typeof resolveShareContent>>, { state: 'ok' }>,
  feed: Awaited<ReturnType<typeof readPolicyFileFeed>> | null,
  gazette: Awaited<ReturnType<ReturnType<typeof createPolicyGazette>['references']>>,
  setup: Awaited<ReturnType<ReturnType<typeof createPolicySetups>['readFileSetup']>>,
  language: 'en' | 'fr') {
  const draft = setup?.draft;
  const termFor = (row: FeedRecord) => (row.meta.language === 'fr' ? draft?.termFr : draft?.termEn)
    || (language === 'fr' ? draft?.termFr : draft?.termEn) || '';
  const dismissedKeys = new Set((feed?.dismissals ?? []).map(item =>
    item.recordKey + '|' + normalizeForSearch(item.term)));
  const groupOf = (row: FeedRecord): 'likely' | 'passing' | 'dismissed' => {
    if (dismissedKeys.has(row.recordKey + '|' + normalizeForSearch(termFor(row)))) return 'dismissed';
    return relevanceFor(row, termFor(row));
  };
  const { record } = resolved;
  return {
    view: 'ok' as const,
    file: record.file, notes: record.notes, evidence: record.evidence,
    expiresAt: resolved.share.expiresAt, workspaceId: resolved.workspaceId, fileId: resolved.fileId,
    checkedAt: feed?.checkedAt ?? null,
    groups: {
      likely: (feed?.rows ?? []).filter(row => groupOf(row) === 'likely'),
      passing: (feed?.rows ?? []).filter(row => groupOf(row) === 'passing'),
      dismissed: (feed?.rows ?? []).filter(row => groupOf(row) === 'dismissed'),
    },
    coverage: feed?.coverage ?? [],
    gazetteRefs: gazette.map(ref => ({
      sourceId: ref.sourceId, citation: ref.citation, sourceUrl: ref.sourceUrl,
      part: ref.gazette.part, publicationDate: ref.gazette.publicationDate,
    })),
  };
}

export async function loadPolicyFileShareView({ database, env, token, userId, language }: ShareViewInput) {
  try {
    const resolved = await resolveShareContent({ database, env, token, userId, language });
    if (resolved.state === 'expired') return { view: 'expired' as const, expiresAt: resolved.expiresAt };
    if (resolved.state === 'feature-disabled') return { view: 'feature-disabled' as const };
    if (resolved.state !== 'ok') return { view: resolved.state };
    const [feed, gazette, setup] = await readSupportingShareData({ database, env, token, userId, language }, resolved);
    return buildShareView(resolved, feed, gazette, setup, language);
  } catch (error) {
    if (error instanceof Response) throw error;
    return { view: 'unavailable' as const };
  }
}
