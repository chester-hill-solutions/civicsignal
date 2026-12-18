/**
 * The authored-brief editor route: /workspaces/:workspaceId/files/:fileId/briefs/:briefId/edit
 *
 * Loader: Suspense standard (https://reactrouter.com/how-to/suspense). Only
 * access and the brief head with its current document are awaited; version
 * history, citation resolution and the source rail are promises rendered by
 * <Await> inside <Suspense>. streamTimeout is not overridden per route: the
 * shared entry (services/home/app/entry.server.tsx) sets 5s deliberately -
 * the deferred reads here are two or three indexed D1 queries each, so 5s is
 * several times their expected latency while still bounding a hung stream -
 * and that entry also registers the Node unhandledRejection handler. Lowering
 * it would turn a slow-but-healthy read into a streamed error; raising it
 * would only hold a Worker open longer.
 *
 * Proposal intents (S3):
 * - 'proposal-generate' calls createPolicyBriefs(...).generate; 'proposal-decide'
 *   calls .decide. Both require 'workspace.brief_ai' in the action; the loader
 *   exposes the gate decision so the panel can render locked or budget copy.
 * - the editor receives a validated proposal, never raw model output, and an
 *   accepted proposal is applied to editor state only - the author still
 *   saves explicitly. The panel never calls the save intent.
 * - the AI runner is the workspace binding (env.AI); tests stub it and this
 *   route never reaches a provider on its own.
 */
import { data, type ShouldRevalidateFunctionArgs } from 'react-router';
import { RequestInputError } from '../../../../src/http';
import { createBriefAccess } from '../../../../src/web/brief-access.server';
import {
  createPolicyBriefs, decideBriefProposalInput, generateBriefProposalInput, savePolicyBriefInput,
} from '../../../../src/web/policy-briefs.server';
import { createPolicyFiles, PolicyFileError } from '../../../../src/web/policy-files.server';
import { createPolicyGazette } from '../../../../src/web/policy-gazette.server';
import { isCompletedProvisionCheck } from '../../../../src/web/policy-watch';
import { WorkspaceAccessError } from '../../../../src/web/workspace-access.server';
import { BriefEditor, type BriefEditorActionResult } from '../brief-editor';
import { briefEditorCopy } from '../brief-editor-copy';
import { loadBriefEditor } from '../brief-editor-loader.server';
import { appEnv, type AppEnv } from '../env.server';
import { FeatureDenied } from '../feature-denial';
import { featureDenial, featureMiddleware, featureState, requireFeature, resolvedWorkspace, workspaceGate } from '../middleware.server';
import { languageFromParams, useAppLanguage } from '../root';
import { readWorkspaceForm, workspaceReadError } from '../workspace.server';
import type { Route } from './+types/policy-brief-editor';

export const middleware: Route.MiddlewareFunction[] = [featureMiddleware('workspace.brief')];

function parseJsonField(value: FormDataEntryValue | null): unknown {
  if (typeof value !== 'string') return undefined;
  try { return JSON.parse(value); } catch { return undefined; }
}

/**
 * The final-save guard's refusal (409). The error kind is owned by src/web;
 * it is compared by value so this route compiles before and after that kind
 * lands, and a stale expectedVersion stays a plain conflict.
 */
function finalSaveBlocked(error: PolicyFileError): boolean {
  const code: string = error.code;
  return error.status === 409 && code === 'final-blocked';
}

export async function loader({ context, params }: Route.LoaderArgs) {
  const gate = workspaceGate(context);
  const denied = featureDenial(context, 'workspace.brief');
  if (denied) return data({ denied, workspaceId: gate.workspaceId }, { headers: gate.headers });
  const env = context.get(appEnv);
  const { database, headers } = gate;
  const resolved = resolvedWorkspace(gate);
  const actor = { workspaceId: gate.workspaceId, fileId: params.fileId, userId: gate.userId };
  try {
    const briefs = createPolicyBriefs(database);
    const files = createPolicyFiles(database);
    const gazette = createPolicyGazette(database);
    const briefAccess = createBriefAccess(database);
    const editor = await loadBriefEditor(actor, params.briefId, {
      access: accessActor => briefAccess.access(accessActor, resolved),
      brief: (briefActor, briefId) => briefs.read(briefActor, briefId, resolved),
      versions: (briefActor, briefId) => briefs.versions(briefActor, briefId, resolved),
      citations: (briefActor, document) => briefs.resolveCitations(briefActor, document, resolved),
      rail: async briefActor => {
        const [record, references, { watches }] = await Promise.all([
          files.read(briefActor, undefined, resolved), gazette.references(briefActor), files.readWatches(briefActor, resolved),
        ]);
        return { evidence: record.evidence, notes: record.notes, gazette: references,
          checks: watches.filter(isCompletedProvisionCheck) };
      },
    });
    const briefAi = featureState(context, 'workspace.brief_ai');
    return data({ workspaceId: actor.workspaceId, fileId: actor.fileId, denied: null, ...editor,
      briefAiAllowed: briefAi.allowed, briefAiDenial: briefAi.allowed ? null : briefAi.denial }, { headers });
  } catch (error) {
    if (error instanceof PolicyFileError) throw new Response(null, { status: error.status, headers });
    return workspaceReadError(error, headers);
  }
}

/**
 * requireFeature's denial is a thrown Response. The editor turns it into panel
 * copy instead of an error page: 429 is the metered budget, 402/403 the plan.
 * The budget amount itself is gate configuration (D8), never a constant here.
 */
function aiGate(context: Route.ActionArgs['context']): { denial: 'quota' | 'locked'; status: number } | null {
  try {
    requireFeature(context, 'workspace.brief_ai');
    return null;
  } catch (error) {
    if (!(error instanceof Response)) throw error;
    return { denial: error.status === 429 ? 'quota' : 'locked', status: error.status };
  }
}

/** One failure shape for both proposal intents, so the union stays discriminated. */
function proposalFailure(intent: 'proposal-generate' | 'proposal-decide',
  state: 'conflict' | 'invalid' | 'forbidden' | 'unavailable', operationId: string | undefined,
  status: number, headers: Headers) {
  return intent === 'proposal-generate'
    ? data<BriefEditorActionResult>({ intent: 'proposal-generate', state, operationId }, { status, headers })
    : data<BriefEditorActionResult>({ intent: 'proposal-decide', state, operationId }, { status, headers });
}

/** A JSON array field; undefined when absent, null when malformed so the schema rejects it. */
function jsonArray(value: FormDataEntryValue | null): unknown {
  if (value === null) return undefined;
  if (typeof value !== 'string') return null;
  try { return JSON.parse(value); } catch { return null; }
}

async function proposalAction({ context, env, database, actor, form, intent, headers, briefId }: {
  context: Route.ActionArgs['context'];
  env: AppEnv;
  database: D1Database;
  actor: { workspaceId: string; fileId: string; userId: string };
  form: FormData;
  intent: 'proposal-generate' | 'proposal-decide';
  headers: Headers;
  briefId: string;
}) {
  const submitted = form.get('operationId');
  const operationId = typeof submitted === 'string' ? submitted : undefined;
  const denied = aiGate(context);
  if (denied) {
    return data<BriefEditorActionResult>({ intent, state: 'denied', denial: denied.denial, operationId },
      { status: denied.status, headers });
  }
  try {
    if (intent === 'proposal-generate') {
      const parsed = generateBriefProposalInput.safeParse({
        briefId,
        operationId: form.get('operationId'),
        mode: form.get('mode'),
        blockIds: jsonArray(form.get('blockIds')),
        sourceKeys: jsonArray(form.get('sourceKeys')),
        noteIds: jsonArray(form.get('noteIds')),
        checkKeys: jsonArray(form.get('checkKeys')),
      });
      if (!parsed.success) return data<BriefEditorActionResult>({ intent, state: 'invalid', operationId }, { status: 400, headers });
      const result = await createPolicyBriefs(database, { ai: env.AI }).generate(actor, parsed.data);
      if (result.state === 'unavailable') {
        return data<BriefEditorActionResult>({ intent, state: 'unavailable',
          operationId: parsed.data.operationId, mode: result.mode }, { headers });
      }
      return data<BriefEditorActionResult>({ intent, state: 'proposed',
        operationId: parsed.data.operationId, proposal: result.proposal }, { headers });
    }
    const parsed = decideBriefProposalInput.safeParse({
      proposalId: form.get('proposalId'),
      operationId: form.get('operationId'),
      decision: form.get('decision'),
      blockIds: jsonArray(form.get('blockIds')),
    });
    if (!parsed.success) return data<BriefEditorActionResult>({ intent, state: 'invalid', operationId }, { status: 400, headers });
    const decided = await createPolicyBriefs(database).decide(actor, parsed.data);
    return data<BriefEditorActionResult>({ intent, state: 'decided', operationId: parsed.data.operationId,
      proposalId: decided.proposalId, decision: decided.decision, status: decided.status,
      blockIds: decided.blockIds, ...(decided.document ? { document: decided.document } : {}) }, { headers });
  } catch (error) {
    if ((error instanceof PolicyFileError || error instanceof WorkspaceAccessError) && error.status === 404) {
      throw new Response(null, { status: 404, headers });
    }
    if (error instanceof WorkspaceAccessError && error.status === 403) {
      return proposalFailure(intent, 'forbidden', operationId, 403, headers);
    }
    if (error instanceof PolicyFileError || error instanceof RequestInputError) {
      const state = error instanceof PolicyFileError && error.status === 409 ? 'conflict' as const : 'invalid' as const;
      return proposalFailure(intent, state, operationId, error.status, headers);
    }
    return proposalFailure(intent, 'unavailable', operationId, 503, headers);
  }
}

export async function action({ context, request, params }: Route.ActionArgs) {
  requireFeature(context, 'workspace.brief');
  if (request.method !== 'POST') throw new Response(null, { status: 405, headers: { Allow: 'POST' } });
  const env = context.get(appEnv);
  const gate = workspaceGate(context);
  const { database, headers } = gate;
  const actor = { workspaceId: gate.workspaceId, fileId: params.fileId, userId: gate.userId };
  const form = await readWorkspaceForm(request);
  const intent = form.get('intent');
  if (intent === 'proposal-generate' || intent === 'proposal-decide') {
    return proposalAction({ context, env, database, actor, form, intent, headers, briefId: params.briefId });
  }
  if (intent !== 'save') return data<BriefEditorActionResult>({ intent: 'save', state: 'invalid' }, { status: 400, headers });
  // Echoed on every result so the editor can match a response to the save in
  // flight even when the request fails before the repository sees it.
  const submittedOperationId = form.get('operationId');
  let operationId: string | undefined = typeof submittedOperationId === 'string' ? submittedOperationId : undefined;
  try {
    const parsed = savePolicyBriefInput.safeParse({
      briefId: params.briefId,
      expectedVersion: Number(form.get('expectedVersion')),
      expectedFingerprint: form.get('expectedFingerprint'),
      operationId: form.get('operationId'),
      status: form.get('status') ?? 'draft',
      document: parseJsonField(form.get('document')),
    });
    if (!parsed.success) return data<BriefEditorActionResult>({ intent: 'save', state: 'invalid', operationId }, { status: 400, headers });
    operationId = parsed.data.operationId;
    const saved = await createPolicyBriefs(database).save(actor, parsed.data);
    return data<BriefEditorActionResult>({ intent: 'save', state: 'saved', operationId, version: saved.version }, { headers });
  } catch (error) {
    if ((error instanceof PolicyFileError || error instanceof WorkspaceAccessError) && error.status === 404) {
      throw new Response(null, { status: 404, headers });
    }
    if (error instanceof WorkspaceAccessError && error.status === 403) {
      return data<BriefEditorActionResult>({ intent: 'save', state: 'forbidden', operationId }, { status: 403, headers });
    }
    if (error instanceof PolicyFileError || error instanceof RequestInputError) {
      const state = error instanceof PolicyFileError
        ? finalSaveBlocked(error) ? 'final-blocked' as const : error.status === 409 ? 'conflict' as const : 'invalid' as const
        : 'invalid' as const;
      return data<BriefEditorActionResult>({ intent: 'save', state, operationId }, { status: error.status, headers });
    }
    return data<BriefEditorActionResult>({ intent: 'save', state: 'unavailable', operationId }, { status: 503, headers });
  }
}

export function headers({ loaderHeaders, actionHeaders }: Route.HeadersArgs) {
  return actionHeaders.has('Cache-Control') ? actionHeaders : loaderHeaders;
}

export function shouldRevalidate({ formMethod, actionStatus, defaultShouldRevalidate }: ShouldRevalidateFunctionArgs) {
  return (formMethod === 'POST' && actionStatus === 409) || defaultShouldRevalidate;
}

export function meta({ location }: Route.MetaArgs) {
  return [{ title: `${briefEditorCopy[languageFromParams(new URLSearchParams(location.search))].metaTitle} · CivicSignal` }];
}

export default function PolicyBriefEditor({ loaderData, actionData }: Route.ComponentProps) {
  const language = useAppLanguage();
  if (loaderData.denied) {
    return <FeatureDenied decision={loaderData.denied} title={briefEditorCopy[language].metaTitle} language={language} level="h2" />;
  }
  return <BriefEditor key={loaderData.brief.id} workspaceId={loaderData.workspaceId} fileId={loaderData.fileId}
    data={loaderData} result={actionData} />;
}
