import { data, useNavigation, type ShouldRevalidateFunctionArgs } from 'react-router';
import { readWorkspaceFeed } from '../../../../src/web/workspace-feed.server';
import { workspaceFeedFilterParamKeys } from '../../../../src/web/workspace-feed';
import { appEnv } from '../env.server';
import { FeatureDenied } from '../feature-denial';
import { featureDenial, featureMiddleware, workspaceGate } from '../middleware.server';
import { languageFromParams, useAppLanguage } from '../root';
import { workspaceFeedCopy } from '../workspace-feed-copy';
import { WorkspaceFeedView } from '../workspace-feed-page';
import { workspaceApiRequestResolved } from '../workspace-api.server';
import { workspaceReadError } from '../workspace.server';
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
    return data({ denied: null, workspaceId: gate.workspaceId, ...feed }, { headers: gate.headers });
  } catch (error) {
    return workspaceReadError(error, gate.headers);
  }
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
    language={language} loading={navigation.state !== 'idle'} />;
}
