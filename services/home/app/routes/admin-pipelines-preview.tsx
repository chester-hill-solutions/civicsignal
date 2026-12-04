import { data } from 'react-router';
import type { AdminDailyRefresh } from '../../../../src/admin/daily-refresh';
import inventory from '../../../../src/routes/pipeline-inventory.json';
import { inventoryEvidence } from '../admin-freshness';
import { AdminShell } from '../admin-shell';
import { AdminPipelinesScreen } from './admin-pipelines';
import type { Route } from './+types/admin-pipelines-preview';

const previewDaily: Extract<AdminDailyRefresh, { state: 'available' }> = {
  state: 'available',
  occurredAt: '2026-12-03T15:15:26.000Z',
  instanceId: 'daily-refresh-preview',
  status: 'degraded',
  verification: null,
  sources: [
    { source: 'consultations', observedAt: '2026-12-03T15:15:26.000Z', status: 'published', retained: false },
    { source: 'outcomes', observedAt: '2026-12-03T15:15:26.000Z', status: 'degraded', editions: 50, retained: false },
    { source: 'nserc', observedAt: '2026-12-03T15:15:26.000Z', status: 'published', retained: false },
    { source: 'esdc', observedAt: '2026-12-03T15:15:26.000Z', status: 'published', retained: false },
    { source: 'house', observedAt: '2026-12-01T15:16:05.000Z', status: 'failed', publisherStatus: 403, retained: true },
  ],
};

export async function loader({ url }: Route.LoaderArgs) {
  if (!import.meta.env.DEV) throw new Response(null, { status: 404 });
  const { adminPreviewOverview } = await import('../../../../src/admin/preview');
  const language = url.searchParams.get('lang') === 'fr' ? 'fr' : 'en';
  const production = adminPreviewOverview.pipelines.find(pipeline => pipeline.id === 'LAW-01');
  const serving = {
    lastRunAt: production?.latestAttempt?.occurredAt ?? adminPreviewOverview.checkedAt,
    freshness: { status: 'current' as const },
  };
  const evidence = inventoryEvidence({ ...adminPreviewOverview, mode: 'live' as const }, serving, previewDaily);
  return data({
    language, asOf: inventory.asOf, checkedAt: adminPreviewOverview.checkedAt, available: true,
    pipelines: inventory.pipelines, evidence,
  } as const);
}

export function meta({ location }: Route.MetaArgs) {
  const french = new URLSearchParams(location.search).get('lang') === 'fr';
  return [
    { title: french ? 'Aperçu des pipelines · CivicSignal' : 'Pipeline preview · CivicSignal' },
    { name: 'description', content: french
      ? 'Aperçu de développement du registre complet des 113 familles de publications.'
      : 'Development preview of the complete 113-family publication registry.' },
  ];
}

export default function AdminPipelinesPreview({ loaderData }: Route.ComponentProps) {
  return <AdminShell preview><AdminPipelinesScreen {...loaderData} /></AdminShell>;
}
