import { data, redirect, useNavigation, type ShouldRevalidateFunctionArgs } from 'react-router';
import { readWorkspaceFeed } from '../../../../src/web/workspace-feed.server';
import { workspaceFeedDismissalTerm, workspaceFeedFilterParamKeys } from '../../../../src/web/workspace-feed';
import { createPolicyFiles, maxEvidenceProofLength, PolicyFileError } from '../../../../src/web/policy-files.server';
import { createSavedPolicyBriefs } from '../../../../src/web/policy-saved-briefs.server';
import {
  createPolicyFileDismissals, createPolicyFileFlags, feedDismissalInput, feedFlagInput,
} from '../../../../src/web/policy-file-flags.server';
import { createPolicyFileCriteria } from '../../../../src/web/policy-criteria.server';
import { createPolicySetups } from '../../../../src/web/policy-setup.server';
import { WorkspaceAccessError } from '../../../../src/web/workspace-access.server';
import { appEnv, type AppEnv } from '../env.server';
import { FeatureDenied } from '../feature-denial';
import { featureDenial, featureMiddleware, featureState, requireFeature, workspaceGate } from '../middleware.server';
import { languageFromParams, localeHref, useAppLanguage } from '../root';
import { policyBriefHref } from '../workspace-paths';
import { workspaceFeedCopy } from '../workspace-feed-copy';
import { WorkspaceFeedView } from '../workspace-feed-page';
import { workspaceApiRequestResolved } from '../workspace-api.server';
import { readWorkspaceForm, workspaceReadError } from '../workspace.server';
import type { Route } from './+types/workspace-feed';

export const middleware: Route.MiddlewareFunction[] = [featureMiddleware('workspace.file_feed')];

export async function loader({ context, url, params }: Route.LoaderArgs) {
  const gate = workspaceGate(context);
  const denied = featureDenial(context, 'workspace.core') ?? featureDenial(context, 'workspace.file_feed');
  if (denied) return data({ denied, workspaceId: params.workspaceId }, { headers: gate.headers });
  const env = context.get(appEnv);
  try {
    // Resolve the workspace credential once; every authorized file reuses it.
    const committeeRequest = await workspaceApiRequestResolved(env, gate.workspaceId);
    const feed = await readWorkspaceFeed(gate.database, { workspaceId: gate.workspaceId, userId: gate.userId }, {
      language: languageFromParams(url.searchParams),
      committeeRequest: committeeRequest ?? undefined,
      evidenceSecret: env.APP_AUTH_SECRET,
    });
    return data({
      denied: null,
      workspaceId: gate.workspaceId,
      ...feed,
      flagsEnabled: featureState(context, 'workspace.flags').allowed,
      readerEnabled: featureState(context, 'workspace.reader').allowed,
      canWrite: gate.canWritePolicy,
      canBrief: featureState(context, 'workspace.brief').allowed,
    }, { headers: gate.headers });
  } catch (error) {
    return workspaceReadError(error, gate.headers);
  }
}

type FeedActor = { workspaceId: string; userId: string; fileId: string };

function invalidAction(headers: Headers) {
  return data({ state: 'invalid' as const }, { status: 400, headers });
}

function featureMutationError(error: unknown, headers: Headers) {
  if (error instanceof Response) throw error;
  if (error instanceof PolicyFileError) {
    if (error.code === 'invalid') return invalidAction(headers);
    if (error.status === 404) throw new Response(null, { status: 404, headers });
    return data({ state: 'unavailable' as const }, { status: 503, headers });
  }
  if (error instanceof WorkspaceAccessError) {
    if (error.status === 404) throw new Response(null, { status: 404, headers });
    if (error.status === 403) return data({ state: 'forbidden' as const }, { status: 403, headers });
  }
  return data({ state: 'unavailable' as const }, { status: 503, headers });
}

async function saveSourceEvidence(context: Route.ActionArgs['context'], env: AppEnv, actor: FeedActor,
  form: FormData, database: D1Database, headers: Headers) {
  requireFeature(context, 'workspace.file_feed');
  const proofs = form.getAll('proof');
  const [proof] = proofs;
  if (proofs.length !== 1 || typeof proof !== 'string' || !proof || proof.length > maxEvidenceProofLength) {
    return invalidAction(headers);
  }
  try {
    const state = await createPolicyFiles(database, { evidenceSecret: env.APP_AUTH_SECRET })
      .saveSourceEvidence({ ...actor, proof });
    return data({ state }, { headers });
  } catch (error) {
    if (error instanceof Response) throw error;
    if (error instanceof PolicyFileError) {
      if (error.code === 'invalid') return data({ state: 'invalid' as const }, { status: 400, headers });
      if (error.code === 'not-found') throw new Response(null, { status: 404, headers });
      return data({ state: 'unavailable' as const }, { status: 503, headers });
    }
    if (error instanceof WorkspaceAccessError) {
      if (error.status === 404) throw new Response(null, { status: 404, headers });
      if (error.status === 403) return data({ state: 'forbidden' as const }, { status: 403, headers });
    }
    return data({ state: 'unavailable' as const }, { status: 503, headers });
  }
}

async function addSourceToBrief(context: Route.ActionArgs['context'], env: AppEnv, actor: FeedActor,
  form: FormData, database: D1Database, url: URL, headers: Headers) {
  requireFeature(context, 'workspace.file_feed');
  requireFeature(context, 'workspace.brief');
  const proofs = form.getAll('proof');
  const sourceKeys = form.getAll('sourceKey');
  const [proof] = proofs;
  const [submittedSourceKey] = sourceKeys;
  if (proofs.length > 1 || sourceKeys.length > 1 || (proofs.length === 0 && sourceKeys.length === 0)) {
    return invalidAction(headers);
  }
  try {
    let sourceKey: string;
    if (proofs.length === 1) {
      if (typeof proof !== 'string' || !proof || proof.length > maxEvidenceProofLength) return invalidAction(headers);
      // The signed proof is authoritative. Any accompanying client key or metadata is ignored.
      sourceKey = (await createPolicyFiles(database, { evidenceSecret: env.APP_AUTH_SECRET })
        .addEvidenceToBrief({ ...actor, proof })).sourceKey;
    } else {
      if (typeof submittedSourceKey !== 'string' || !submittedSourceKey || submittedSourceKey.length > 4096) {
        return invalidAction(headers);
      }
      try {
        sourceKey = await createSavedPolicyBriefs(database).resolveAddToBrief(actor, submittedSourceKey);
      } catch (error) {
        if (error instanceof PolicyFileError && error.code === 'already-submitted') return invalidAction(headers);
        throw error;
      }
    }
    const destination = new URL(localeHref(policyBriefHref(actor.workspaceId, actor.fileId),
      languageFromParams(url.searchParams)), url);
    destination.searchParams.set('add', sourceKey);
    return redirect(`${destination.pathname}${destination.search}`, { headers });
  } catch (error) {
    if (error instanceof Response) throw error;
    if (error instanceof PolicyFileError) {
      return data({ state: error.code === 'invalid' ? 'invalid' as const : 'unavailable' as const },
        { status: error.status, headers });
    }
    if (error instanceof WorkspaceAccessError) {
      if (error.status === 404) throw new Response(null, { status: 404, headers });
      if (error.status === 403) return data({ state: 'forbidden' as const }, { status: 403, headers });
    }
    return data({ state: 'unavailable' as const }, { status: 503, headers });
  }
}

async function submitFlag(context: Route.ActionArgs['context'], actor: FeedActor, form: FormData,
  intent: 'flag' | 'unflag', database: D1Database, headers: Headers) {
  requireFeature(context, 'workspace.flags');
  const recordKeys = form.getAll('recordKey');
  const flags = form.getAll('flag');
  if (recordKeys.length !== 1 || flags.length !== 1) return invalidAction(headers);
  const parsed = feedFlagInput.safeParse({ recordKey: recordKeys[0], flag: flags[0] });
  if (!parsed.success) return invalidAction(headers);
  try {
    const flagsService = createPolicyFileFlags(database);
    const active = intent === 'flag'
      ? await flagsService.set({ ...actor, ...parsed.data })
      : await flagsService.clear({ ...actor, ...parsed.data });
    return data({ state: active ? 'saved' as const : 'cleared' as const, ...parsed.data }, { headers });
  } catch (error) {
    return featureMutationError(error, headers);
  }
}

async function submitDismiss(context: Route.ActionArgs['context'], actor: FeedActor, form: FormData,
  database: D1Database, url: URL, headers: Headers) {
  requireFeature(context, 'workspace.flags');
  const recordKeys = form.getAll('recordKey');
  const reasons = form.getAll('reason');
  const languages = form.getAll('language');
  if (recordKeys.length !== 1 || reasons.length !== 1 || languages.length > 1) return invalidAction(headers);
  const rawRecordKey = recordKeys[0];
  const reason = reasons[0];
  const rawLanguage = languages[0];
  if (typeof rawRecordKey !== 'string' || typeof reason !== 'string'
    || (languages.length === 1 && rawLanguage !== 'en' && rawLanguage !== 'fr')) return invalidAction(headers);
  const recordKey = rawRecordKey.trim();
  if (!recordKey || recordKey.length > 300) return invalidAction(headers);
  if (reason !== 'off-topic' && reason !== 'term-ambiguity' && reason !== 'wrong-subject') return invalidAction(headers);
  const rowLanguage = languages.length === 1 ? rawLanguage as 'en' | 'fr' : undefined;
  try {
    await createPolicyFiles(database).requireLookupAccess(actor);
    const criteria = await createPolicyFileCriteria(database).read(actor).catch(() => null);
    const draft = criteria?.revision.criteria
      ?? (await createPolicySetups(database).readFileSetup(actor).catch(() => null))?.draft;
    const term = workspaceFeedDismissalTerm(draft, rowLanguage, languageFromParams(url.searchParams));
    if (!term) return invalidAction(headers);
    const parsed = feedDismissalInput.safeParse({ recordKey, reason, term });
    if (!parsed.success) return invalidAction(headers);
    await createPolicyFileDismissals(database).set({ ...actor, ...parsed.data });
    return data({
      state: 'saved' as const, recordKey: parsed.data.recordKey, term: parsed.data.term, reason: parsed.data.reason,
    }, { headers });
  } catch (error) {
    return featureMutationError(error, headers);
  }
}

async function submitUndismiss(context: Route.ActionArgs['context'], actor: FeedActor, form: FormData,
  database: D1Database, headers: Headers) {
  requireFeature(context, 'workspace.flags');
  const recordKeys = form.getAll('recordKey');
  const terms = form.getAll('term');
  if (recordKeys.length !== 1 || terms.length !== 1) return invalidAction(headers);
  const rawRecordKey = recordKeys[0];
  const rawTerm = terms[0];
  if (typeof rawRecordKey !== 'string' || typeof rawTerm !== 'string') return invalidAction(headers);
  const recordKey = rawRecordKey.trim();
  const term = rawTerm.trim();
  if (!recordKey || recordKey.length > 300 || !term || term.length > 300) return invalidAction(headers);
  try {
    const cleared = await createPolicyFileDismissals(database).clear({ ...actor, recordKey, term });
    return data({ state: cleared ? 'cleared' as const : 'saved' as const, recordKey }, { headers });
  } catch (error) {
    return featureMutationError(error, headers);
  }
}

export async function action({ context, request, url }: Route.ActionArgs) {
  const gate = workspaceGate(context);
  const { headers, database } = gate;
  if (request.method !== 'POST') throw new Response(null, { status: 405, headers });
  let form: FormData;
  try { form = await readWorkspaceForm(request); }
  catch { return invalidAction(headers); }
  const intents = form.getAll('intent');
  const [intent] = intents;
  if (intents.length !== 1 || typeof intent !== 'string' || !intent) return invalidAction(headers);
  const fileIds = form.getAll('fileId');
  const [fileId] = fileIds;
  if (fileIds.length !== 1 || typeof fileId !== 'string' || !fileId || fileId.length > 160) {
    return invalidAction(headers);
  }
  const actor: FeedActor = { workspaceId: gate.workspaceId, userId: gate.userId, fileId };
  if (intent === 'save-source-evidence') {
    return saveSourceEvidence(context, context.get(appEnv), actor, form, database, headers);
  }
  if (intent === 'add-source-to-brief') {
    return addSourceToBrief(context, context.get(appEnv), actor, form, database, url, headers);
  }
  if (intent === 'flag' || intent === 'unflag') {
    return submitFlag(context, actor, form, intent, database, headers);
  }
  if (intent === 'dismiss') return submitDismiss(context, actor, form, database, url, headers);
  if (intent === 'undismiss') return submitUndismiss(context, actor, form, database, headers);
  return invalidAction(headers);
}

export function headers({ loaderHeaders, parentHeaders }: Route.HeadersArgs) {
  return parentHeaders.has('Cache-Control') ? parentHeaders : loaderHeaders;
}

export function shouldRevalidate({ currentUrl, nextUrl, formMethod, defaultShouldRevalidate }: ShouldRevalidateFunctionArgs) {
  // Filters live in the URL but only re-slice bounded preview data; do not reload authorized files.
  if (!formMethod && currentUrl.pathname === nextUrl.pathname) {
    const current = new URLSearchParams(currentUrl.search);
    const next = new URLSearchParams(nextUrl.search);
    for (const key of workspaceFeedFilterParamKeys) { current.delete(key); next.delete(key); }
    if (current.toString() === next.toString()) return false;
  }
  return defaultShouldRevalidate;
}

export function meta({ location }: Route.MetaArgs) {
  const language = languageFromParams(new URLSearchParams(location.search));
  return [{ title: `${workspaceFeedCopy[language].title} · CivicSignal` }];
}

export default function WorkspaceFeedRoute({ loaderData }: Route.ComponentProps) {
  const language = useAppLanguage();
  const navigation = useNavigation();
  if (loaderData.denied) {
    return <FeatureDenied decision={loaderData.denied} title={workspaceFeedCopy[language].title} language={language} />;
  }
  return <WorkspaceFeedView workspaceId={loaderData.workspaceId} data={loaderData}
    language={language} loading={navigation.state !== 'idle'}
    flagsEnabled={loaderData.flagsEnabled} readerEnabled={loaderData.readerEnabled}
    canWrite={loaderData.canWrite} canBrief={loaderData.canBrief} />;
}
