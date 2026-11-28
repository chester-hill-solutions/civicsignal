import { z } from 'zod/mini';
import { AGENT_GUIDE, AUTH_GUIDE } from '../../src/routes/agent-guides';

export const CAPABILITIES_PATH = '/.well-known/civicsignal.json';
export const INSTRUCTIONS_PATH = '/llms.txt';

const legacyManifest = z.looseObject({
  product: z.string(),
  version: z.literal('0.1.0'),
  endpoints: z.array(z.object({ path: z.string() })),
  mcp: z.object({ tools: z.array(z.object({ name: z.string() })) }),
});

const endpointDescriptions = new Map([
  ['/api/statutes', 'Federal statute and regulation lookup.'],
  ['/api/brief', 'Topic brief. Check its source results before relying on coverage.'],
  ['/api/news', 'Legacy news route.'],
  ['/api/bills', 'Legacy bills route.'],
  ['/api/debates', 'Legacy debate route.'],
]);

const toolDescriptions = new Map([
  ['cite_provision', 'Resolve an exact statute citation.'],
  ['statute_lookup', 'Search statute provisions by topic.'],
  ['brief_topic', 'Request a topic brief. Check which sources returned results.'],
  ['debate_citations', 'Legacy debate tool. Check result coverage before relying on it.'],
]);

const coverageNote = 'This legacy API lists advertised routes and tools. Edition availability, languages, and freshness must be checked in retrieval results.';

export function documentLegacyManifest(value: unknown, origin: string) {
  const manifest = legacyManifest.parse(value);
  return {
    ...manifest,
    baseUrl: origin,
    description: 'Cited Canadian federal law research with a legacy HTTP API and MCP connection.',
    coverage: [],
    coverageNote,
    auth: { header: 'Authorization', serverKeys: 'Authorization: Bearer <workspace API key>', guide: origin + AUTH_GUIDE },
    scopes: [{ parameter: 'scope', format: 'topic', values: ['topic'], note: 'Use topic framing. Geographic coverage has not been verified.' }],
    endpoints: manifest.endpoints.flatMap(({ path }) => {
      const description = endpointDescriptions.get(path);
      return description ? [{ path, description }] : [];
    }),
    mcp: {
      url: origin + '/mcp', transport: 'streamable-http',
      tools: manifest.mcp.tools.flatMap(({ name }) => {
        const description = toolDescriptions.get(name);
        return description ? [{ name, description }] : [];
      }),
    },
    documentation: { agents: origin + AGENT_GUIDE, authentication: origin + AUTH_GUIDE },
  };
}

export function legacyInstructions(manifest: ReturnType<typeof documentLegacyManifest>): string {
  return [
    '# CivicSignal', '',
    `Start with the [API manifest](${manifest.baseUrl}${CAPABILITIES_PATH}) for the deployed version, routes, and tools.`,
    `[Agent guide](${manifest.documentation.agents}) · [Authentication](${manifest.documentation.authentication})`, '',
    manifest.coverageNote,
    'Send Authorization: Bearer <workspace API key> for retrieval.', '',
    '## HTTP routes',
    ...manifest.endpoints.map(({ path, description }) => `- GET ${path}. ${description}`), '',
    `## MCP at ${manifest.mcp.url}`,
    'Connect using Streamable HTTP and read tools/list for input schemas.',
    ...manifest.mcp.tools.map(({ name, description }) => `- ${name}. ${description}`), '',
    'Use cite_provision for exact citations and follow the official URL in the result.', '',
  ].join('\n');
}
