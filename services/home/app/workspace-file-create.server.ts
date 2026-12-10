import { validateFormData } from '@chester-hill-solutions/validation';
import type { ActionFunctionArgs } from 'react-router';
import { data, redirect } from 'react-router';
import { RequestInputError } from '../../../src/http';
import { createPolicyFileForm, createPolicyFiles, PolicyFileError } from '../../../src/web/policy-files.server';
import { createPolicySetups } from '../../../src/web/policy-setup.server';
import { requireFeature } from './middleware.server';
import { WorkspaceAccessError } from '../../../src/web/workspace-access.server';
import { appEnv } from './env.server';
import { languageFromParams, localeHref } from './root';
import { policyFileHref } from './workspace-paths';
import { readWorkspaceForm, workspaceRequest } from './workspace.server';

type CreateResult = { error: 'invalid' | 'unavailable' | 'forbidden' | 'resubmit' } | { discarded: boolean };

export async function createWorkspacePolicyFile({ context, params, request, url }: ActionFunctionArgs) {
  if (request.method !== 'POST') throw new Response(null, { status: 405, headers: { Allow: 'POST' } });
  const { user, headers, database } = await workspaceRequest(context.get(appEnv), request, url);
  const workspaceId = params.workspaceId;
  if (!workspaceId) throw new Response(null, { status: 404, headers });
  try {
    const form = await readWorkspaceForm(request);
    if (form.get('intent') === 'discard-draft') {
      requireFeature(context, 'workspace.drafts');
      const draftId = String(form.get('draftId') ?? '');
      return data<CreateResult>({ discarded: await createPolicySetups(database).discard({ userId: user.id, workspaceId, draftId }) }, { headers });
    }
    const parsed = await validateFormData(createPolicyFileForm, form);
    if (!parsed.success) return data<CreateResult>({ error: 'invalid' }, { status: 400, headers });
    requireFeature(context, 'workspace.setup');
    const fileId = await createPolicyFiles(database).create({ userId: user.id, workspaceId, ...parsed.data });
    return redirect(localeHref(policyFileHref(workspaceId, fileId), languageFromParams(url.searchParams)), { status: 303, headers });
  } catch (error) {
    if (error instanceof Response) throw error;
    if (error instanceof RequestInputError) return data<CreateResult>({ error: 'invalid' }, { status: error.status, headers });
    if (error instanceof WorkspaceAccessError && error.status === 404) throw new Response(null, { status: 404, headers });
    if (error instanceof WorkspaceAccessError && error.status === 403) return data<CreateResult>({ error: 'forbidden' }, { status: 403, headers });
    if (error instanceof PolicyFileError) return data<CreateResult>({ error: 'resubmit' }, { status: error.status, headers });
    return data<CreateResult>({ error: 'unavailable' }, { status: 503, headers });
  }
}
