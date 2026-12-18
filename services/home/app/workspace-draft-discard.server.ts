import type { ActionFunctionArgs } from 'react-router';
import { data } from 'react-router';
import { RequestInputError } from '../../../src/http';
import { createPolicySetups } from '../../../src/web/policy-setup.server';
import { requireFeature } from './middleware.server';
import { WorkspaceAccessError } from '../../../src/web/workspace-access.server';
import { appEnv } from './env.server';
import { readWorkspaceForm, workspaceRequest } from './workspace.server';

type DiscardResult = { discarded: boolean };

export async function discardWorkspacePolicySetupDraft({ context, params, request, url }: ActionFunctionArgs) {
  if (request.method !== 'POST') throw new Response(null, { status: 405, headers: { Allow: 'POST' } });
  const { user, headers, database } = await workspaceRequest(context.get(appEnv), request, url);
  const workspaceId = params.workspaceId;
  if (!workspaceId) throw new Response(null, { status: 404, headers });

  try {
    const form = await readWorkspaceForm(request);
    if (form.get('intent') !== 'discard-draft') throw new Response(null, { status: 400, headers });
    requireFeature(context, 'workspace.drafts');
    const draftId = String(form.get('draftId') ?? '');
    return data<DiscardResult>({ discarded: await createPolicySetups(database).discard({ userId: user.id, workspaceId, draftId }) }, { headers });
  } catch (error) {
    if (error instanceof Response) throw error;
    if (error instanceof RequestInputError) throw new Response(null, { status: error.status, headers });
    if (error instanceof WorkspaceAccessError) throw new Response(null, { status: error.status, headers });
    throw new Response(null, { status: 503, headers });
  }
}
