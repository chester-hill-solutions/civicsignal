import { createAppAuth } from '../../../src/web/auth.server';
import { readRequestBytes, RequestInputError } from '../../../src/http';
import { createPolicyFiles, PolicyFileError } from '../../../src/web/policy-files.server';
import { createWorkspaceAccess, WorkspaceAccessError, type ResolvedWorkspace } from '../../../src/web/workspace-access.server';
import type { AppEnv } from './env.server';

type WorkspaceUser = Awaited<ReturnType<ReturnType<typeof createAppAuth>['requireWorkspaceUser']>>['user'];

/**
 * The verified session a workspace request carries. `expiresAt` is optional
 * so a caller that only needs the database and access (or a test stubbing this
 * function) can omit it; the shell renders no expiry notice when it is absent.
 */
export type WorkspaceRequest = {
  user: WorkspaceUser;
  headers: Headers;
  expiresAt?: number | null;
  database: D1Database;
  access: ReturnType<typeof createWorkspaceAccess>;
};

export async function workspaceRequest(env: AppEnv, request: Request, url: URL): Promise<WorkspaceRequest> {
  const { user, headers, expiresAt } = await createAppAuth(env).requireWorkspaceUser(request, url);
  const database = env.APP_AUTH_DB;
  if (!database) throw new Response(null, { status: 503, headers });
  return { user, headers, expiresAt, database, access: createWorkspaceAccess(database) };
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

/** The verified session a workspace child route already holds from its layout middleware. */
export type WorkspaceFileSession = { database: D1Database; userId: string; headers: Headers };

/**
 * Read one policy file for an already-authenticated session. The workspace
 * layout resolved the gate once, so this does not re-run workspaceRequest;
 * the file statement's own membership predicate still authorizes the read.
 */
export async function readWorkspacePolicyFile(session: WorkspaceFileSession,
  params: { workspaceId: string; fileId: string }, resolved?: ResolvedWorkspace) {
  const { database, userId, headers } = session;
  try {
    const { workspaceId, fileId } = params;
    return { record: await createPolicyFiles(database).read({ userId, workspaceId, fileId }, undefined, resolved),
      headers, database, userId };
  } catch (error) {
    if (error instanceof PolicyFileError) throw new Response(null, { status: error.status, headers });
    return workspaceReadError(error, headers);
  }
}
