import { PIPELINE_INVENTORY_DOC, PIPELINE_INVENTORY_PATH } from './agent-guides';
import inventory from './pipeline-inventory.json';
import { securityHeaders } from '../security-headers';

const descriptions = {
  scheduled: 'Recurring intake with native run evidence for the stated pipeline scope.',
  scheduled_pending: 'Recurring intake is configured and awaits its standing receipt.',
  local: 'A local collector or replay exists.',
  blocked: 'An established acquisition route failed.',
  manual: 'Hosted acquisition and archive replay passed. Recurring intake is pending.',
  derived: 'A hosted corpus exists and typed recurring extraction is pending.',
  missing: 'An official publication route was identified and a repeatable collector is pending.',
  discovery: 'A publisher or publication series has been identified and its acquisition route is still being verified.',
};

/** The one parsed snapshot both the HTTP route and the MCP tool read. */
export const pipelineInventory = inventory;

/** The exact JSON body served by the HTTP inventory route. */
export const pipelineInventoryPayload = JSON.stringify({ schemaVersion: 1, ...inventory, links: {
  documentation: PIPELINE_INVENTORY_DOC,
  liveCapabilities: '/.well-known/civicsignal.json',
} });

/** The developer documentation rendered from the same snapshot. */
export const pipelineInventoryDocumentation = [
  '# CivicSignal federal publication pipelines',
  '',
  `The **${inventory.asOf}** snapshot lists **${inventory.total}** federal publication families tracked by CivicSignal. Each ID identifies a publication family. Several families may share a collector.`,
  '',
  'For current API coverage, select a source with status `available` in the [live capabilities manifest](/.well-known/civicsignal.json). The pipeline statuses below describe acquisition and verification as of the snapshot date.',
  '',
  '## JSON API',
  '',
  'Send an anonymous `GET ' + PIPELINE_INVENTORY_PATH + '` to retrieve the complete snapshot.',
  'The response includes `asOf`, `total`, `byPriority`, `byStatus`, and `pipelines`. Each pipeline has an `id`, `name`, `priority`, and `status`. Inventory requests use zero workspace units.',
  '',
  '| Status | Recorded families | Meaning |',
  '| --- | ---: | --- |',
  ...Object.entries(descriptions).map(([status, meaning]) =>
    `| \`${status}\` | ${inventory.byStatus[status as keyof typeof inventory.byStatus]} | ${meaning} |`),
  '',
  '`P1` prioritizes decisions and opportunities to act. `P2` covers supporting context, implementation, and accountability. `P3` covers deeper historical and specialist sources.',
  '',
  '## Pipeline inventory',
  '',
  '| ID | Publication family | Priority | Status |',
  '| --- | --- | --- | --- |',
  ...inventory.pipelines.map(({ id, name, priority, status }) => `| \`${id}\` | ${name} | \`${priority}\` | \`${status}\` |`),
  '',
].join('\n');

export function pipelineInventoryResponse(path: string, method: string): Response | undefined {
  if (path !== PIPELINE_INVENTORY_PATH && path !== PIPELINE_INVENTORY_DOC) return undefined;
  const headers = new Headers({ 'Access-Control-Allow-Origin': '*', 'Allow': 'GET, HEAD, OPTIONS', ...securityHeaders() });
  if (method === 'OPTIONS') {
    headers.set('Access-Control-Allow-Methods', 'GET, HEAD, OPTIONS');
    return new Response(null, { status: 204, headers });
  }
  if (method !== 'GET' && method !== 'HEAD') return new Response(null, { status: 405, headers });
  const json = path === PIPELINE_INVENTORY_PATH;
  headers.set('Content-Type', json ? 'application/json; charset=UTF-8' : 'text/markdown; charset=UTF-8');
  headers.set('Cache-Control', 'public, max-age=300');
  headers.set('Link', json ? `<${PIPELINE_INVENTORY_DOC}>; rel="describedby"` : `<${PIPELINE_INVENTORY_PATH}>; rel="alternate"; type="application/json"`);
  return new Response(method === 'HEAD' ? null : json ? pipelineInventoryPayload : pipelineInventoryDocumentation, { headers });
}
