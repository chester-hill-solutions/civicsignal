import { describe, expect, it } from 'vitest';
import { listPublicationPipelines, publicationPipelineInput } from '../src/mcp/publication-pipelines';
import { PIPELINE_INVENTORY_DOC, PIPELINE_INVENTORY_PATH } from '../src/routes/agent-guides';
import { pipelineInventory, pipelineInventoryResponse } from '../src/routes/pipeline-inventory';

/**
 * The MCP pipeline tool and the HTTP inventory are two surfaces over one
 * snapshot. If either one parses its own copy of the inventory they can drift
 * apart, so these tests read both surfaces and compare them.
 */

interface InventoryPayload {
  schemaVersion: number;
  asOf: string;
  total: number;
  byPriority: Record<string, number>;
  byStatus: Record<string, number>;
  pipelines: { id: string; name: string; priority: string; status: string }[];
  links: { documentation: string; liveCapabilities: string };
}

function http(path: string): Response {
  const response = pipelineInventoryResponse(path, 'GET');
  if (!response) throw new Error(`no inventory response for ${path}`);
  return response;
}

async function payload(): Promise<InventoryPayload> {
  return await http(PIPELINE_INVENTORY_PATH).json() as InventoryPayload;
}

function tool(input: Record<string, unknown> = {}) {
  return listPublicationPipelines(publicationPipelineInput.parse(input), 'https://api.example/mcp').result;
}

describe('the MCP pipeline inventory reads the published snapshot', () => {
  it('reports the same snapshot and counts as the HTTP payload', async () => {
    const published = await payload();
    const mcp = tool();
    expect(mcp.asOf).toBe(published.asOf);
    expect(mcp.totalPipelines).toBe(published.total);
    expect(mcp.byPriority).toEqual(published.byPriority);
    expect(mcp.byStatus).toEqual(published.byStatus);
    expect(mcp.pipelines).toEqual(published.pipelines.slice(0, 20));
  });

  it('returns exactly the payload rows a filter selects, and pages them', async () => {
    const published = await payload();
    const blocked = tool({ status: 'blocked', limit: 50 }).pipelines;
    expect(blocked).toEqual(published.pipelines.filter((row) => row.status === 'blocked'));
    const first = tool({ status: 'blocked', limit: 2 });
    const second = tool({ status: 'blocked', limit: 2, offset: first.nextOffset });
    expect([...first.pipelines, ...second.pipelines]).toEqual(blocked);
    const [sample] = published.pipelines;
    if (!sample) throw new Error('the inventory has no pipelines');
    expect(tool({ id: sample.id.toLowerCase(), limit: 1 }).pipelines).toEqual([sample]);
  });

  it('keeps the HTTP payload and documentation derived from the same snapshot', async () => {
    expect(await http(PIPELINE_INVENTORY_PATH).text()).toBe(JSON.stringify({
      schemaVersion: 1,
      ...pipelineInventory,
      links: { documentation: PIPELINE_INVENTORY_DOC, liveCapabilities: '/.well-known/civicsignal.json' },
    }));

    const documentation = await http(PIPELINE_INVENTORY_DOC).text();
    expect(documentation).toContain(
      `The **${pipelineInventory.asOf}** snapshot lists **${pipelineInventory.total}** federal publication families tracked by CivicSignal.`,
    );
    expect(documentation).toContain(`Send an anonymous \`GET ${PIPELINE_INVENTORY_PATH}\` to retrieve the complete snapshot.`);
    for (const [status, count] of Object.entries(pipelineInventory.byStatus)) {
      expect(documentation).toContain(`| \`${status}\` | ${count} |`);
    }
    const rows = pipelineInventory.pipelines.map(({ id, name, priority, status }) =>
      `| \`${id}\` | ${name} | \`${priority}\` | \`${status}\` |`);
    expect(documentation).toContain(rows.join('\n'));
  });
});
