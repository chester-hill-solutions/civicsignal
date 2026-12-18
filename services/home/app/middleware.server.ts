import { createContext, redirect, type MiddlewareFunction, type RouterContextProvider } from 'react-router';
import { WorkspaceAccessError, type ResolvedWorkspace } from '../../../src/web/workspace-access.server';
import { RuntimeSettingsError } from '../../../src/admin/settings.server';
import type { WorkspaceRole } from '../../../src/web/workspace-role-policy';
import { appEnv, type AppEnv } from './env.server';
import { denialStatus, roleAllows, type DenialState, type FeatureAccess, type FeatureDecision, type FeatureKey, type Plan } from './gates';
import { resolveRuntimeGate } from './gates.server';
import { workspaceRequest } from './workspace.server';

export type WorkspaceSession = {
  userId: string;
  headers: Headers;
  /** Real session expiry (epoch ms) for the shell notice; absent means unknown. */
  expiresAt?: number | null;
  database: D1Database;
  access: ReturnType<typeof import('../../../src/web/workspace-access.server').createWorkspaceAccess>;
};

export type WorkspaceGate = WorkspaceSession & {
  workspaceId: string;
  workspaceName: string;
  role: WorkspaceRole;
  canWritePolicy: boolean;
  canManageMembers: boolean;
  plan: Plan;
  features: Record<FeatureKey, FeatureDecision>;
};

export const workspaceSessionContext = createContext<WorkspaceSession | null>(null);
export const workspaceGateContext = createContext<WorkspaceGate | null>(null);

type AppMiddleware = MiddlewareFunction<Response | void>;

export async function workspaceAuthMiddleware({ context, request }: Parameters<AppMiddleware>[0]) {
  const env = context.get(appEnv);
  const { user, headers, expiresAt, database, access } = await workspaceRequest(env, request, new URL(request.url));
  context.set(workspaceSessionContext, { userId: user.id, headers, expiresAt, database, access });
}

export async function workspaceScopeMiddleware({ context, params, request }: Parameters<AppMiddleware>[0]) {
  const session = context.get(workspaceSessionContext);
  if (!session) {
    const url = new URL(request.url);
    throw redirect(`/sign-in?continue=${encodeURIComponent(`${url.pathname}${url.search}`)}`);
  }
  const workspaceId = params.workspaceId;
  if (!workspaceId) throw new Response(null, { status: 404, headers: session.headers });
  try {
    const workspace = await session.access.requireWorkspace({ userId: session.userId, workspaceId });
    const env = context.get(appEnv);
    const actor = { workspaceId, role: workspace.role, canWritePolicy: workspace.canWritePolicy,
      canManageMembers: workspace.canManageMembers };
    const gate = await resolveRuntimeGate(session.database, env, actor);
    context.set(workspaceGateContext, {
      ...session, workspaceId, workspaceName: workspace.name, role: workspace.role,
      canWritePolicy: workspace.canWritePolicy, canManageMembers: workspace.canManageMembers,
      plan: gate.plan, features: gate.features,
    });
  } catch (error) {
    if (error instanceof WorkspaceAccessError) throw new Response(null, { status: error.status, headers: session.headers });
    if (error instanceof RuntimeSettingsError) throw new Response(null, { status: 503, headers: session.headers });
    throw error;
  }
}

export function workspaceGate(context: Readonly<RouterContextProvider>): WorkspaceGate {
  const gate = context.get(workspaceGateContext);
  if (!gate) throw new Response(null, { status: 503 });
  return gate;
}

/** The gate's workspace in requireWorkspace's shape, for readers that skip their own lookup. */
export function resolvedWorkspace(gate: WorkspaceGate): ResolvedWorkspace {
  return { id: gate.workspaceId, name: gate.workspaceName, role: gate.role,
    canManageMembers: gate.canManageMembers, canWritePolicy: gate.canWritePolicy };
}

export type FeatureDenial = Extract<FeatureDecision, { allowed: false }>;

export function featureState(context: Readonly<RouterContextProvider>, key: FeatureKey): FeatureDecision {
  return context.get(workspaceGateContext)?.features[key]
    ?? { allowed: false, denial: 'feature_unavailable', source: 'workspace' };
}

function denialResponse(denial: DenialState, gate?: WorkspaceGate) {
  return new Response(null, { status: denialStatus(denial), headers: gate?.headers });
}

export function featureDenial(context: Readonly<RouterContextProvider>, key: FeatureKey): FeatureDenial | null {
  const decision = featureState(context, key);
  return decision.allowed ? null : decision;
}

export function requireFeature(context: Readonly<RouterContextProvider>, key: FeatureKey): void {
  const decision = featureState(context, key);
  if (!decision.allowed) throw denialResponse(decision.denial, context.get(workspaceGateContext) ?? undefined);
}

export function requireWorkspaceRole(context: Readonly<RouterContextProvider>, access: Exclude<FeatureAccess, 'read'>): void {
  const gate = workspaceGate(context);
  if (!roleAllows(access, gate)) throw denialResponse('feature_unavailable', gate);
}

/** Route middleware: hard-block mutations, allow GET/HEAD so the loader can render a soft denial. */
export function featureMiddleware(key: FeatureKey): AppMiddleware {
  return async ({ context, request }, next: Parameters<AppMiddleware>[1]) => {
    const decision = featureState(context, key);
    if (decision.allowed) return next();
    if (request.method === 'GET' || request.method === 'HEAD') return next();
    throw denialResponse(decision.denial, context.get(workspaceGateContext) ?? undefined);
  };
}
