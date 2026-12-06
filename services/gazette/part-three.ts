import { z } from 'zod';
import { GAZETTE_PART_THREE_INTERNAL_PATH, GazettePartThreeCitationQuery, GazettePartThreeIssue,
  GazettePartThreeLookup, GazettePartThreeRecord } from '../../src/corpora/gazette-part-three';
import { bytesFor, refSchema } from '../federal-register/inventory';
import { occurrence } from '../weekly-archive/refresh';
import { gazettePrefix, partThreeManifest } from './collections.generated';

const base = gazettePrefix;
const hash = z.string().regex(/^[a-f0-9]{64}$/u);
const publication = z.object({
  manifest: z.literal(partThreeManifest), manifestSha256: hash, issue: GazettePartThreeIssue,
  chapters: z.number().int().positive().max(500), sources: z.number().int().positive(),
  records: z.array(GazettePartThreeRecord).min(1).max(500).optional(),
}).refine(({ records, chapters }) => records === undefined || (records.length === chapters &&
  new Set(records.map(record => `${record.statuteYear}:${record.chapter}`)).size === chapters));

export const partThreeReport = z.discriminatedUnion('complete', [
  z.object({ complete: z.literal(true), status: z.enum(['verified', 'unchanged']), publication }),
  z.object({ complete: z.literal(false), status: z.literal('degraded'), reason: z.string().min(1),
    lastVerified: publication.nullable() }),
]);

const headSchema = z.object({ scheduledTime: occurrence, instanceId: z.string(), receiptKey: z.string(),
  status: z.literal('complete'), state: refSchema });
const receiptSchema = headSchema.extend({ schemaVersion: z.literal(1), report: refSchema });
const readerSchema = z.object({ partThree: partThreeReport });

async function readControl(bucket: R2Bucket, key: string): Promise<unknown> {
  const object = await bucket.get(key);
  if (!object || object.size > 64 * 1024) throw new Error('Missing or oversized Gazette control object.');
  return object.json();
}

async function verifiedPublication(bucket: R2Bucket) {
  const head = headSchema.parse(await readControl(bucket, `${base}/latest-complete.json`));
  if (head.instanceId !== `gazette-${head.scheduledTime}` || head.receiptKey !== `${base}/runs/${head.instanceId}.json` ||
      head.state.key !== `${base}/manifests/${head.state.sha256}.json`) throw new Error('Invalid Gazette archive head.');
  const receipt = receiptSchema.parse(await readControl(bucket, head.receiptKey));
  if (receipt.instanceId !== head.instanceId || receipt.scheduledTime !== head.scheduledTime || receipt.receiptKey !== head.receiptKey ||
      receipt.state.key !== head.state.key || receipt.state.sha256 !== head.state.sha256 || receipt.state.bytes !== head.state.bytes ||
      receipt.report.key !== `${base}/reports/${receipt.report.sha256}.json`) throw new Error('Invalid Gazette archive receipt.');
  const raw = await bytesFor(bucket, receipt.report);
  const { partThree } = readerSchema.parse(JSON.parse(new TextDecoder('utf-8', { fatal: true, ignoreBOM: false }).decode(raw)));
  return partThree.complete ? partThree.publication : partThree.lastVerified;
}

const empty = (status: number) => new Response(null, { status, headers: { 'cache-control': 'no-store' } });

export async function partThreeCitation(request: Request, bucket: R2Bucket): Promise<Response> {
  const url = new URL(request.url);
  if (url.origin !== 'https://gazette.internal' || url.pathname !== GAZETTE_PART_THREE_INTERNAL_PATH) return empty(404);
  if (request.method !== 'GET') return empty(405);
  const params = url.searchParams;
  if (params.size !== 2) return empty(400);
  const identity = GazettePartThreeCitationQuery.safeParse(Object.fromEntries(params));
  if (!identity.success) return empty(400);
  try {
    const verified = await verifiedPublication(bucket);
    if (!verified?.records) return empty(503);
    const record = verified.records.find(entry => entry.statuteYear === identity.data.statuteYear && entry.chapter === identity.data.chapter);
    if (!record) return empty(404);
    return Response.json(GazettePartThreeLookup.parse({ issue: verified.issue, record }), { headers: { 'cache-control': 'no-store' } });
  } catch {
    return empty(503);
  }
}
