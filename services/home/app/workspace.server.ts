import { createAppAuth } from '../../../src/web/auth.server';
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
