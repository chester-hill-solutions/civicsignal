import { getOptionalStringParam } from '@chester-hill-solutions/search-params';
import { data, type ActionFunctionArgs, type LoaderFunctionArgs } from 'react-router';
import { z } from 'zod';
import { RequestInputError } from '../../../src/http';
import { createPolicyFiles, maxEvidenceProofLength, PolicyFileError } from '../../../src/web/policy-files.server';
import { WorkspaceAccessError, type ResolvedWorkspace } from '../../../src/web/workspace-access.server';
import { appEnv, type AppEnv } from './env.server';
import { resolvedWorkspace, workspaceGate } from './middleware.server';
import { citationLabel } from './workspace-statute-citation';
import { statuteLookupForm, workspaceStatuteLookup, type StatuteLookup } from './workspace-statute.server';
import { readWorkspaceForm, workspaceReadError, workspaceRequest } from './workspace.server';

export type WorkspaceSourceRecordsResponse =
  | { kind: 'lookup'; lookup: StatuteLookup; fileId: string | null; evidenceProof: string | null }
  | { kind: 'save'; state: 'saved' | 'already-saved'; fileId: string }
  | { kind: 'error'; state: 'invalid' | 'forbidden' | 'unavailable' };

const formSchema = z.discriminatedUnion('intent', [
  statuteLookupForm.extend({ intent: z.literal('lookup'), fileId: z.string().max(160).optional() }).strict(),
  z.strictObject({ intent: z.literal('save'), fileId: z.string().min(1).max(160), proof: z.string().min(1).max(maxEvidenceProofLength) }),
]);
type WorkspaceActor = { workspaceId: string; userId: string };
type LookupInput = Extract<z.infer<typeof formSchema>, { intent: 'lookup' }>;

async function parseSourceRecordsForm(request: Request) {
  const entries = Array.from((await readWorkspaceForm(request)).entries());
  if (new Set(entries.map(([name]) => name)).size !== entries.length) throw new RequestInputError('Use each field once.');
  const parsed = formSchema.safeParse(Object.fromEntries(entries));
  if (!parsed.success) throw new RequestInputError('Enter an act or regulation and section, or select a valid policy file and result.');
  return parsed.data;
}

export type WorkspaceSourceRecordsPanel = {
  workspaceId: string; canWritePolicy: boolean; lookupAvailable: boolean;
  files: { id: string; title: string }[]; selectedFileId: string | null;
};

/**
 * The lookup panel data for one workspace request. /records used to own it,
 * and /sources now composes it with the saved-sources library, so both callers
 * share this reader instead of repeating the access and file checks.
 */
export async function readWorkspaceSourceRecordsPanel({ env, database, userId, workspaceId, url, resolved }: {
  env: AppEnv; database: D1Database; userId: string; workspaceId: string; url: URL; resolved?: ResolvedWorkspace;
}): Promise<WorkspaceSourceRecordsPanel> {
  const { workspace, files } = await createPolicyFiles(database).list({ workspaceId, userId }, resolved);
  const { canWritePolicy } = workspace;
  const fileOptions = canWritePolicy ? files : [];
  const selected = getOptionalStringParam(url.searchParams, 'file');
  const selectedFileId = fileOptions.find(file => file.id === selected)?.id ?? null;
  const lookupAvailable = canWritePolicy && Boolean(await workspaceStatuteLookup(env, workspaceId));
  return { workspaceId, canWritePolicy, lookupAvailable, files: fileOptions, selectedFileId };
}

export async function loadWorkspaceSourceRecords({ context, request, url, params }: LoaderFunctionArgs) {
  const env = context.get(appEnv);
  const { user, database, headers } = await workspaceRequest(env, request, url);
  const workspaceId = params.workspaceId;
  if (!workspaceId) throw new Response(null, { status: 404, headers });
  try {
    return data(await readWorkspaceSourceRecordsPanel({ env, database, userId: user.id, workspaceId, url }), { headers });
  } catch (error) {
    return workspaceReadError(error, headers);
  }
}

async function lookupSources(input: LookupInput, { env, actor, headers, files, requireWritePolicy }: {
  env: AppEnv; actor: WorkspaceActor; headers: Headers; files: ReturnType<typeof createPolicyFiles>;
  requireWritePolicy: () => Promise<unknown>;
}) {
  const fileId = input.fileId || null;
  const target = fileId === null ? null : { ...actor, fileId };
  const requireLookupAccess = target ? () => files.requireLookupAccess(target) : requireWritePolicy;
  if (target) await requireLookupAccess();
  const lookup = await workspaceStatuteLookup(env, actor.workspaceId);
  const result: StatuteLookup = lookup ? await lookup(input) : { state: 'unavailable' };
  await requireLookupAccess();
  const evidenceProof = result.state === 'found' && target ? await files.issueEvidenceProof(target, {
    sourceId: result.provision.id, act: result.provision.act, section: result.provision.section, language: result.provision.language,
    citation: citationLabel(result.provision), sourceUrl: result.provision.sourceUrl, attribution: result.attribution, excerpt: result.provision.excerpt,
  }) : null;
  const status = result.state === 'quota' ? 429 : result.state === 'unavailable' || result.state === 'uncertain' ? 503 : 200;
  return data<WorkspaceSourceRecordsResponse>({ kind: 'lookup', lookup: result, fileId, evidenceProof }, { status, headers });
}

export async function submitWorkspaceSourceRecords({ context, request, params }: ActionFunctionArgs) {
  const env = context.get(appEnv);
  const gate = workspaceGate(context);
  // A copy: an action runs before revalidation loaders in the same request, and
  // the Allow header must not leak onto their responses through the shared gate.
  const headers = new Headers(gate.headers);
  const database = gate.database;
  const access = gate.access;
  if (request.method !== 'POST') {
    headers.set('Allow', 'POST');
    throw new Response(null, { status: 405, headers });
  }
  const workspaceId = params.workspaceId;
  if (!workspaceId) throw new Response(null, { status: 404, headers });
  const actor = { workspaceId, userId: gate.userId };
  const requireWritePolicy = () => access.requireWorkspace(actor, 'write-policy');
  try {
    await requireWritePolicy();
    const input = await parseSourceRecordsForm(request);
    const files = createPolicyFiles(database, { evidenceSecret: env.APP_AUTH_SECRET });
    if (input.intent === 'lookup') return await lookupSources(input, { env, actor, headers, files, requireWritePolicy });
    const state = await files.saveEvidence({ ...actor, fileId: input.fileId, proof: input.proof });
    return data<WorkspaceSourceRecordsResponse>({ kind: 'save', fileId: input.fileId, state }, { headers });
  } catch (error) {
    const status = error instanceof RequestInputError || error instanceof PolicyFileError || error instanceof WorkspaceAccessError ? error.status : 503;
    if (status === 404) throw new Response(null, { status, headers });
    const state = status === 403 ? 'forbidden' : status === 400 || status === 413 ? 'invalid' : 'unavailable';
    return data<WorkspaceSourceRecordsResponse>({ kind: 'error', state }, { headers, status });
  }
}
