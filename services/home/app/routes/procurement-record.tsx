import { useLoaderData } from 'react-router';
import { toProcurementRecordView } from '../../../../src/procurement/record-view';
import { ProcurementRecordPage } from '../procurement-chain';
import { CivicSignalShell } from '../root';
import { loadProcurementRecord, procurementRecordResponse } from './procurement-record.server';
import type { Route } from './+types/procurement-record';

export async function loader(args: Route.LoaderArgs) {
  const data = await loadProcurementRecord(args);
  return procurementRecordResponse(data, new URL(args.request.url).searchParams.get('format'));
}

export function headers() {
  return { 'Cache-Control': 'public, max-age=60' };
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
