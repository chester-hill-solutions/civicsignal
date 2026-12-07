import { ProcurementRouteErrorBoundary, ProcurementWatchRoute } from '../workspace-procurement';
import { loadProcurementWatch, procurementWatchAction } from './workspace-procurement.server';
import type { Route } from './+types/workspace-procurement-alerts';

export async function loader({ context, request }: Route.LoaderArgs) {
  return loadProcurementWatch(context, request, 'alerts');
}

export async function action({ context, request }: Route.ActionArgs) {
  return procurementWatchAction(context, request);
}

export function headers({ loaderHeaders }: Route.HeadersArgs) { return loaderHeaders; }

export default function Route() {
  return <ProcurementWatchRoute scope="alerts" />;
}

export function ErrorBoundary() {
  return <ProcurementRouteErrorBoundary />;
}
