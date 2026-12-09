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
 * S3 seam (no AI in this slice, and no AI UI):
 * - action intents: 'save' today; S3 adds 'proposal-generate' and
 *   'proposal-decide' (accept/reject, each with its own operationId).
 * - the proposal panel is a sibling of the document column and reads only
 *   the 'aiRunning' state from brief-editor-state.ts. Nothing in S2
 *   dispatches 'ai-started'; the state exists so the panel can plug in
 *   without reshaping the machine.
 * - policy_file_brief_proposal plugs into createPolicyBriefs in
 *   src/web/policy-briefs.server.ts; the editor receives a validated
 *   proposal, never raw model output, and an accepted proposal is applied to
 *   editor state only - the author still saves explicitly.
 */
import { data, type ShouldRevalidateFunctionArgs } from 'react-router';
import { RequestInputError } from '../../../../src/http';
import { createBriefAccess } from '../../../../src/web/brief-access.server';
import { createPolicyBriefs, savePolicyBriefInput } from '../../../../src/web/policy-briefs.server';
import { createPolicyFiles, PolicyFileError } from '../../../../src/web/policy-files.server';
import { createPolicyGazette } from '../../../../src/web/policy-gazette.server';
import { isCompletedProvisionCheck } from '../../../../src/web/policy-watch';
import { WorkspaceAccessError } from '../../../../src/web/workspace-access.server';
import { BriefEditor, type BriefEditorActionResult } from '../brief-editor';
import { briefEditorCopy } from '../brief-editor-copy';
import { loadBriefEditor } from '../brief-editor-loader.server';
import { appEnv } from '../env.server';
import { FeatureDenied } from '../feature-denial';
import { featureDenial, featureMiddleware, requireFeature, workspaceGate } from '../middleware.server';
import { languageFromParams, useAppLanguage } from '../root';
import { readWorkspaceForm, workspaceReadError, workspaceRequest } from '../workspace.server';
import type { Route } from './+types/policy-brief-editor';

export const middleware: Route.MiddlewareFunction[] = [featureMiddleware('workspace.brief')];

function parseJsonField(value: FormDataEntryValue | null): unknown {
  if (typeof value !== 'string') return undefined;
  try { return JSON.parse(value); } catch { return undefined; }
}

export async function loader({ context, request, url, params }: Route.LoaderArgs) {
  const denied = featureDenial(context, 'workspace.brief');
  if (denied) return data({ denied, workspaceId: params.workspaceId }, { headers: workspaceGate(context).headers });
  const env = context.get(appEnv);
  const { user, database, headers } = await workspaceRequest(env, request, url);
  const actor = { workspaceId: params.workspaceId, fileId: params.fileId, userId: user.id };
  try {
    const briefs = createPolicyBriefs(database);
    const files = createPolicyFiles(database);
    const gazette = createPolicyGazette(database);
    const briefAccess = createBriefAccess(database);
    const editor = await loadBriefEditor(actor, params.briefId, {
      access: accessActor => briefAccess.access(accessActor),
      brief: (briefActor, briefId) => briefs.read(briefActor, briefId),
      versions: (briefActor, briefId) => briefs.versions(briefActor, briefId),
      citations: (briefActor, document) => briefs.resolveCitations(briefActor, document),
      rail: async briefActor => {
        const [record, references, { watches }] = await Promise.all([
          files.read(briefActor), gazette.references(briefActor), files.readWatches(briefActor),
        ]);
        return { evidence: record.evidence, notes: record.notes, gazette: references,
          checks: watches.filter(isCompletedProvisionCheck) };
      },
    });
    return data({ workspaceId: actor.workspaceId, fileId: actor.fileId, denied: null, ...editor }, { headers });
  } catch (error) {
    if (error instanceof PolicyFileError) throw new Response(null, { status: error.status, headers });
    return workspaceReadError(error, headers);
  }
}

export async function action({ context, request, url, params }: Route.ActionArgs) {
  requireFeature(context, 'workspace.brief');
  if (request.method !== 'POST') throw new Response(null, { status: 405, headers: { Allow: 'POST' } });
  const env = context.get(appEnv);
  const { user, database, headers } = await workspaceRequest(env, request, url);
  const actor = { workspaceId: params.workspaceId, fileId: params.fileId, userId: user.id };
  const form = await readWorkspaceForm(request);
  // S3 adds 'proposal-generate' and 'proposal-decide' here; S2 has one intent.
  if (form.get('intent') !== 'save') return data<BriefEditorActionResult>({ state: 'invalid' }, { status: 400, headers });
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
    if (!parsed.success) return data<BriefEditorActionResult>({ state: 'invalid', operationId }, { status: 400, headers });
    operationId = parsed.data.operationId;
    const saved = await createPolicyBriefs(database).save(actor, parsed.data);
    return data<BriefEditorActionResult>({ state: 'saved', operationId, version: saved.version }, { headers });
  } catch (error) {
    if ((error instanceof PolicyFileError || error instanceof WorkspaceAccessError) && error.status === 404) {
      throw new Response(null, { status: 404, headers });
    }
    if (error instanceof WorkspaceAccessError && error.status === 403) {
      return data<BriefEditorActionResult>({ state: 'forbidden', operationId }, { status: 403, headers });
    }
    if (error instanceof PolicyFileError || error instanceof RequestInputError) {
      const state = error instanceof PolicyFileError && error.status === 409 ? 'conflict' as const : 'invalid' as const;
      return data<BriefEditorActionResult>({ state, operationId }, { status: error.status, headers });
    }
    return data<BriefEditorActionResult>({ state: 'unavailable', operationId }, { status: 503, headers });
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
