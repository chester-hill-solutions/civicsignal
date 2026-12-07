import { data } from 'react-router';
import type { AdminDailyRefresh } from '../../../../src/admin/daily-refresh';
import inventory from '../../../../src/routes/pipeline-inventory.json';
import { inventoryEvidence } from '../admin-freshness';
import { AdminShell } from '../admin-shell';
import { summarizeLedger, type LedgerRead, type LedgerRunRow } from '../../../../src/admin/pipeline-ledger';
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

const ledgerRow = (family: string, collection: string, expectedAt: string, overrides: Partial<LedgerRunRow> = {}): LedgerRunRow => ({
  job: `${family}.${collection}`, family, collection, service: 'preview-service', cron: '0 14 * * *', crons: null,
  cron_owner: 'preview-service',
  expected_at: Date.parse(expectedAt), expected_at_utc: null, expected_at_local: null,
  status: 'observed', verdict: null, reason_code: null, next_action: null,
  workflow_state: 'unknown', receipt_state: 'unknown', coverage: 'unknown', serving: 'unknown',
  receipt_key: null, backfill: 0,
  family_degraded: ['failed', 'degraded'].includes(overrides.status ?? 'observed') ? 1 : 0,
  ...overrides,
});

// Development preview of the four separate states: a failed latest attempt
// beside older verified data and serving (FIN-07), degraded child phases, and
// a family with nothing but an observed occurrence.
const previewLedger: LedgerRead = {
  available: true,
  families: summarizeLedger([
    ledgerRow('FIN-07', 'cihr-funding-opportunities', '2026-12-03T14:30:00Z', { status: 'failed', workflow_state: 'errored',
      receipt_state: 'missing', verdict: 'failed-instance', next_action: 'check owner service logs; backfill allowed' }),
    ledgerRow('FIN-07', 'cihr-funding-opportunities', '2026-12-01T14:30:00Z', { status: 'complete', workflow_state: 'complete',
      receipt_state: 'verified', coverage: 'complete', serving: 'verified', receipt_key: 'weekly/publication-cihr-funding-opportunities/runs/dec1.json' }),
    ledgerRow('REG-16', 'health-canada-notices-of-compliance', '2026-12-03T14:30:00Z', { status: 'degraded',
      receipt_state: 'degraded', coverage: 'partial', serving: 'stale' }),
    ledgerRow('REG-16', 'health-canada-notices-of-compliance', '2026-12-02T14:30:00Z', { status: 'complete',
      receipt_state: 'verified', coverage: 'complete', serving: 'verified' }),
    ledgerRow('DAT-01', 'statcan-daily', '2026-12-03T17:45:00Z'),
  ]),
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
    pipelines: inventory.pipelines, evidence, ledger: previewLedger,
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
