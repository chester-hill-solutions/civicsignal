import { data as routeData, useLoaderData } from 'react-router';
import { toProcurementRecordView } from '../../../../src/procurement/record-view';
import { ProcurementRecordPage } from '../procurement-chain';
import { CivicSignalShell } from '../root';
import { loadProcurementRecord, procurementRecordCacheHeaders, procurementRecordResponse } from './procurement-record.server';
import type { Route } from './+types/procurement-record';

export async function loader(args: Route.LoaderArgs) {
  const format = new URL(args.request.url).searchParams.get('format');
  const record = await loadProcurementRecord(args);
  if (format === 'json') return procurementRecordResponse(record, format);
  return routeData(record, { headers: procurementRecordCacheHeaders(record, format) });
}

export function headers({ loaderHeaders }: Route.HeadersArgs) {
  return loaderHeaders;
}

export function meta() {
  return [{ title: 'Procurement record · CivicSignal' }];
}

export default function ProcurementRecord() {
  const data = useLoaderData<typeof loader>();
  if (data instanceof Response) return null;
  const view = toProcurementRecordView(data);
  return <CivicSignalShell>
    <ProcurementRecordPage view={view} />
  </CivicSignalShell>;
}
