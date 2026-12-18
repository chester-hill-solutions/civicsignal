import { ProcurementRouteErrorBoundary, ProcurementWatchRoute } from '../workspace-procurement';
import { loadProcurementWatch, procurementWatchAction, type ProcurementWatchScope } from './workspace-procurement.server';
import type { Route } from './+types/workspace-procurement';

/** The watch scope a workspace URL selects: alerts and organization are suffixes of the pursuit surface. */
function scopeFromPath(pathname: string): ProcurementWatchScope {
  const path = pathname.replace(/\/+$/, '');
  if (path.endsWith('/alerts')) return 'alerts';
  if (path.endsWith('/organization')) return 'organization';
  return 'pursuit';
}

export async function loader({ context, request }: Route.LoaderArgs) {
  return loadProcurementWatch(context, request, scopeFromPath(new URL(request.url).pathname));
}

export async function action({ context, request }: Route.ActionArgs) {
  return procurementWatchAction(context, request);
}

export function headers({ loaderHeaders }: Route.HeadersArgs) { return loaderHeaders; }

export function meta({ location }: Route.MetaArgs) {
  const french = new URLSearchParams(location.search).get('lang') === 'fr';
  return [{ title: (french ? 'Approvisionnement' : 'Procurement') + ' · CivicSignal' }];
}

export default function Route() {
  return <ProcurementWatchRoute />;
}

export function ErrorBoundary() {
  return <ProcurementRouteErrorBoundary />;
}
