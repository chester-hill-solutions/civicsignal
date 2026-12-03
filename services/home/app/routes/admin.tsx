import { data } from 'react-router';
import { createAppAuth } from '../../../../src/web/auth.server';
import { readAdminOverview } from '../../../../src/admin/monitoring';
import { readDailyRefresh } from '../../../../src/admin/daily-refresh';
import { createStagingPublicationObserver } from '../../../../src/admin/occurrence-observer';
import { AdminOverviewScreen } from '../admin-overview';
import { readServingSnapshot } from '../admin-data.server';
import { appEnv } from '../env.server';
import type { Route } from './+types/admin';

export async function loader({ context, request, url }: Route.LoaderArgs) {
  const env = context.get(appEnv);
  const { headers } = await createAppAuth(env).requireStaff(request, url);
  const [overview, serving, daily] = await Promise.all([
    readAdminOverview({ archive: env.STAGING_PUBLICATIONS, observeOccurrence: createStagingPublicationObserver({
      accountId: env.STAGING_PUBLICATIONS_ACCOUNT_ID, token: env.STAGING_PUBLICATIONS_METADATA_TOKEN,
    }) }), readServingSnapshot(env.CIVICSIGNAL_API),
    readDailyRefresh(env.STAGING_DAILY_REPORTS, env.STAGING_CONSULTATION_REPORTS),
  ]);
  return data({ overview, serving, daily }, { headers });
}

export function headers({ loaderHeaders }: Route.HeadersArgs) {
  return loaderHeaders;
}

export function meta() {
  return [{ title: 'Admin · CivicSignal' }];
}

export default function Admin({ loaderData }: Route.ComponentProps) {
  return <AdminOverviewScreen {...loaderData} />;
}
