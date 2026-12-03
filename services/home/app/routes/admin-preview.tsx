import { AdminOverviewScreen } from '../admin-overview';
import { AdminShell } from '../admin-shell';
import type { Route } from './+types/admin-preview';

export async function loader() {
  if (!import.meta.env.DEV) throw new Response(null, { status: 404 });
  const { adminPreviewOverview } = await import('../../../../src/admin/preview');
  return {
    overview: adminPreviewOverview,
    serving: { revision: '855cdfc6', rowCount: 277666, asOf: '2026-11-16', lastRunAt: '2026-12-01T00:47:45.069Z' },
  };
}

export function meta() {
  return [{ title: 'Admin preview · CivicSignal' }];
}

export default function AdminPreview({ loaderData }: Route.ComponentProps) {
  return <AdminShell preview><AdminOverviewScreen {...loaderData} /></AdminShell>;
}
