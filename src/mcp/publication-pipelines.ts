import { z } from 'zod';
import { PIPELINE_INVENTORY_PATH } from '../routes/agent-guides';
import { pipelineInventory as inventory } from '../routes/pipeline-inventory';
import { normalizeForSearch } from '../text';

const priority = z.enum(['P1', 'P2', 'P3']);
const status = z.enum(Object.keys(inventory.byStatus) as (keyof typeof inventory.byStatus)[]);
const id = z.string().trim().regex(/^[A-Za-z]+-\d+$/u).max(24);
const pipelineSchema = z.object({ id, name: z.string(), priority, status });
const pipelines = z.array(pipelineSchema).parse(inventory.pipelines);

export const publicationPipelineInput = z.strictObject({
  id: id.optional().describe('Exact CivicSignal pipeline ID, for example LAW-05. Case is ignored.'),
  query: z.string().trim().min(2).max(120).optional()
    .describe('Words to match in the pipeline name. All words must appear, ignoring case and accents.'),
  priority: priority.optional().describe('Filter by recorded priority. Omit to include all priorities.'),
  status: status.optional().describe('Filter by recorded acquisition status. Omit to include all statuses.'),
  limit: z.number().int().min(0).max(50).default(20).describe('Maximum rows to return. Defaults to 20. Use 0 for counts only.'),
  offset: z.number().int().min(0).max(Number.MAX_SAFE_INTEGER).default(0)
    .describe('Start at 0. Pass nextOffset with the same filters for the next page of this snapshot.'),
});

const count = z.number().int().nonnegative();
export const publicationPipelineOutput = z.object({
  summary: z.string(),
  result: z.object({
    asOf: z.iso.date(), totalPipelines: count, totalMatches: count,
    byPriority: z.record(priority, count).describe('Priority counts across the inventory.'),
    byStatus: z.record(status, count).describe('Status counts across the inventory.'),
    pipelines: z.array(pipelineSchema).max(50),
    nextOffset: count.nullable(),
    inventoryUrl: z.url(), capabilitiesUrl: z.url(),
  }),
});

export function listPublicationPipelines(input: z.output<typeof publicationPipelineInput>, requestUrl: string) {
  const { query, limit, offset } = input;
  const requestedId = input.id?.toUpperCase();
  const words = query ? normalizeForSearch(query).split(/\s+/u) : [];
  const matches = pipelines.filter(pipeline =>
    (!requestedId || pipeline.id === requestedId) && (!input.priority || pipeline.priority === input.priority) &&
    (!input.status || pipeline.status === input.status) && words.every(word => normalizeForSearch(pipeline.name).includes(word)));
  const page = matches.slice(offset, offset + limit);
  const nextOffset = limit > 0 && offset + page.length < matches.length ? offset + page.length : null;
  const summary = matches.length === 0 ? 'No pipelines match. Verify the ID or broaden the filters.'
    : `${matches.length} matching publication pipelines in the ${inventory.asOf} snapshot. ${page.length} rows returned.`;
  return { summary, result: {
    asOf: inventory.asOf, totalPipelines: inventory.total, totalMatches: matches.length,
    byPriority: inventory.byPriority, byStatus: inventory.byStatus, pipelines: page, nextOffset,
    inventoryUrl: new URL(PIPELINE_INVENTORY_PATH, requestUrl).href,
    capabilitiesUrl: new URL('/.well-known/civicsignal.json', requestUrl).href,
  } };
}
