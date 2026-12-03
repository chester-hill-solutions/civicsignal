import { data } from 'react-router';
import { createAppAuth } from '../../../../src/web/auth.server';
import { AdminOverviewScreen } from '../admin-overview';
import { readAdminData } from '../admin-data.server';
import { appEnv } from '../env.server';
import type { Route } from './+types/admin';

export async function loader({ context, request, url }: Route.LoaderArgs) {
  const env = context.get(appEnv);
  const { headers } = await createAppAuth(env).requireStaff(request, url);
  return data(await readAdminData(env), { headers });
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
