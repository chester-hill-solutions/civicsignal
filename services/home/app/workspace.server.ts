import { createAppAuth } from '../../../src/web/auth.server';
import { readRequestBytes, RequestInputError } from '../../../src/http';
import { createPolicyFiles, PolicyFileError } from '../../../src/web/policy-files.server';
import { createWorkspaceAccess, WorkspaceAccessError } from '../../../src/web/workspace-access.server';
import type { AppEnv } from './env.server';

export async function workspaceRequest(env: AppEnv, request: Request, url: URL) {
  const { user, headers } = await createAppAuth(env).requireWorkspaceUser(request, url);
  const database = env.APP_AUTH_DB;
  if (!database) throw new Response(null, { status: 503, headers });
  return { user, headers, database, access: createWorkspaceAccess(database) };
}

export function workspaceReadError(error: unknown, headers: Headers): never {
  const status = error instanceof WorkspaceAccessError ? error.status : 503;
  throw new Response(null, { status, headers });
}

export async function readWorkspaceForm(request: Request) {
  const bytes = await readRequestBytes(request, 64 * 1024, 'Use a workspace form.');
  const type = request.headers.get('Content-Type');
  if (!type) throw new RequestInputError('Use a workspace form.');
  try { return await new Response(bytes, { headers: { 'Content-Type': type } }).formData(); }
  catch { throw new RequestInputError('Use a workspace form.'); }
}

export async function readWorkspacePolicyFile(env: AppEnv, request: Request, url: URL, params: { workspaceId: string; fileId: string }) {
  const { user, headers, database } = await workspaceRequest(env, request, url);
  try {
    const { workspaceId, fileId } = params;
    return { record: await createPolicyFiles(database).read({ userId: user.id, workspaceId, fileId }), headers, database, userId: user.id };
  } catch (error) {
    if (error instanceof PolicyFileError) throw new Response(null, { status: error.status, headers });
    return workspaceReadError(error, headers);
  }
}
