import { createMcpHandler, McpServer } from '@modelcontextprotocol/server';
import { z } from 'zod';
import type { BriefRequest, BriefResponse } from '../routes/brief';
import { readStatuteChanges } from '../routes/changes';
import { loadCorpusAvailability, UnsupportedCoverageError } from '../corpora/registry';
import { RequestInputError } from '../http';
import { BillableDenied } from '../metering';
import { AccessError } from '../access';
import { CIVICSIGNAL_VERSION } from '../product-version';
import { citeProvision } from './cite';
import { MCP_TOOL_DESCRIPTIONS } from './tool-descriptions';
import { listPublicationPipelines, publicationPipelineInput, publicationPipelineOutput } from './publication-pipelines';
import { procurementChainInput, readProcurementChainTool } from './procurement';
import { advertisedMcpTools, retrievalCapabilities } from '../routes/capabilities';
import { MCP_LIMIT_MAX, HTTP_RETRIEVAL_LIMIT_MAX, type CorpusContext } from '../corpora/types';
import type { Env } from '../types';
import { observeRetrievalContext, type RetrievalObservation } from '../corpora/retrieval-observation';

export interface CivicSignalMcpOptions {
  request: Request;
  env: Env;
  ctx: CorpusContext;
  retrieveBrief: (query: BriefRequest, context: CorpusContext) => Promise<BriefResponse>;
  /** Required: the authenticated entry point authorizes and meters successful work. */
  runRetrieval: <T>(work: () => Promise<T>) => Promise<T>;
}

function result(data: object, summary: string) {
  return {
    structuredContent: { summary, result: data as Record<string, unknown> },
    content: [{ type: 'text' as const, text: JSON.stringify(data, null, 2) }],
  };
}

const outputSchema = z.object({ summary: z.string(), result: z.record(z.string(), z.unknown()) });
const annotations = { readOnlyHint: true, idempotentHint: true, openWorldHint: false } as const;
const topic = z.string().trim().min(1).max(4_000).describe('A legal question or topic. Include the current instrument title when known.');
const keywords = z.array(z.string().trim().min(1).max(80)).max(8).optional().describe('Additional terms that help narrow the topic.');
const searchLanguage = z.enum(['en', 'fr']).optional().describe('Language of the provisions. Inferred from the search text when omitted.');
const citationLanguage = z.enum(['en', 'fr']).optional().describe('Language of the provision. Inferred from the instrument title when omitted.');
const federalJurisdiction = z.literal('CA').optional().describe('Federal jurisdiction. Omit for the same federal scope.');

/**
 * The one error mapping for every MCP tool.
 *
 * Provider and database exceptions may contain request details, so only
 * deliberate client messages and the bounded retrieval observations reach the
 * MCP SDK. Anything unrecognized becomes a generic upstream failure.
 */
export function toolErrorResult(error: unknown, retrieval: RetrievalObservation[]): ReturnType<typeof result> & { isError: true } {
  let code: string;
  let status: number | undefined;
  let message: string;
  let denial: Record<string, unknown> | undefined;
  if (error instanceof RequestInputError) {
    code = 'INVALID_ARGUMENT'; status = error.status; message = error.message;
  } else if (error instanceof UnsupportedCoverageError) {
    code = 'UNSUPPORTED_COVERAGE'; status = error.status; message = error.message;
  } else if (error instanceof AccessError) {
    code = error.code; status = error.status; message = error.message;
  } else if (error instanceof BillableDenied) {
    denial = error.outcome.body; status = error.outcome.status;
    code = String(denial?.['code'] ?? 'USAGE_UNAVAILABLE'); message = error.message;
  } else {
    code = 'UPSTREAM_UNAVAILABLE'; status = 503; message = 'The retrieval could not complete. Retry later.';
  }
  return { ...result({ ...denial, code, message, ...(status ? { status } : {}), retrieval }, message), isError: true };
}

async function runTool(options: CivicSignalMcpOptions, work: (context: CorpusContext, retrieval: RetrievalObservation[]) => Promise<ReturnType<typeof result>>): Promise<ReturnType<typeof result> & { isError?: boolean }> {
  const observed = observeRetrievalContext(options.ctx);
  try {
    return await options.runRetrieval(() => work(observed.ctx, observed.retrieval));
  } catch (error) {
    return toolErrorResult(error, observed.retrieval);
  }
}

/** Tool discovery and protocol messages never enter runRetrieval. */
export function createCivicSignalMcpHandler(options: CivicSignalMcpOptions) {
  return createMcpHandler(async () => {
    const availability = await loadCorpusAvailability(options.ctx);
    const populated = Boolean(options.ctx.db && availability['statutes-canada']?.available);
    // The manifest and tools/list share one advertised set. Authentication has
    // already happened here, so the public inventory tool is always listed.
    const advertised = new Set(advertisedMcpTools(options.env, retrievalCapabilities(options.env, populated), true).map(tool => tool.name));
    const server = new McpServer({ name: 'CivicSignal', version: CIVICSIGNAL_VERSION }, {
      capabilities: { tools: {} },
      maxToolInputElements: 128,
      instructions: 'CivicSignal pre-alpha provides cited Canadian federal statute retrieval in English and French. ' +
        'Use tools/list to confirm available tools. Use list_publication_pipelines for CivicSignal pipeline IDs and acquisition status. See /.well-known/civicsignal.json for queryable HTTP sources, coverage dates and research questions. ' +
        'Riding, municipality, region, provincial and historical-version filtering are unsupported. ' +
        'Use statute_lookup or brief_topic to identify relevant instruments and sections. Topic results can rank transitional provisions highly when a question uses a former instrument title. Refine with the current title when needed. ' +
        'Before relying on a provision, use cite_provision with its full official instrument title and section label. Check the returned status and official source URL. Use statute_changes for observed corpus updates. ' +
        'Statute retrieval tools are listed when their published corpus and required backends are available. ' +
        (options.env.PROCUREMENT_DB ? 'procurement_chain reads a public federal procurement chain by ID; it is MCP only, with no HTTP route. ' : '') +
        'Every MCP request requires a workspace API key with civicsignal.retrieve. Each successful retrieval consumes one workspace unit, including an empty result. ' +
        'Initialization, discovery, the pipeline inventory, notifications and retrieval failures consume no units. ' +
        'A lost usage acknowledgement can leave a committed unit and an uncertain usage error; retain the operation ID for reconciliation. ' +
        'Results are not an official version of the law; consult their source links.',
    });

    server.registerTool('list_publication_pipelines', {
      title: 'Find federal publication pipelines',
      description: MCP_TOOL_DESCRIPTIONS.list_publication_pipelines,
      inputSchema: publicationPipelineInput,
      outputSchema: publicationPipelineOutput,
      annotations: { ...annotations, destructiveHint: false },
    }, args => {
      const payload = listPublicationPipelines(args, options.request.url);
      return { structuredContent: payload, content: [{ type: 'text' as const, text: JSON.stringify(payload) }] };
    });

    if (advertised.has('procurement_chain')) {
      server.registerTool('procurement_chain', {
        title: 'Read a procurement chain',
        description: MCP_TOOL_DESCRIPTIONS.procurement_chain,
        inputSchema: procurementChainInput,
        outputSchema,
        annotations,
      }, async (args) => runTool(options, async () => {
        const chain = await readProcurementChainTool(options.env, args);
        return result(chain, chain.page.chain.chainId + ' procurement chain.');
      }));
    }

    if (advertised.has('brief_topic')) {
      server.registerTool('brief_topic', {
        title: 'Brief a federal statute topic',
        description: MCP_TOOL_DESCRIPTIONS.brief_topic,
        inputSchema: z.object({ topic, keywords, language: searchLanguage,
          jurisdiction: federalJurisdiction,
          limit: z.number().int().min(1).max(MCP_LIMIT_MAX).optional().describe('Maximum number of provisions. Defaults to 25.'),
        }).strict(),
        outputSchema, annotations,
      }, async (args) => runTool(options, async (context, retrieval) => {
        const { data, summary } = await readTopicBrief(options, args, context, 'brief_topic');
        return result({ ...data, retrieval }, summary);
      }));

      server.registerTool('statute_lookup', {
        title: 'Search federal statutes and regulations',
        description: MCP_TOOL_DESCRIPTIONS.statute_lookup,
        inputSchema: z.object({ topic, keywords, language: searchLanguage,
          jurisdiction: federalJurisdiction,
          limit: z.number().int().min(1).max(HTTP_RETRIEVAL_LIMIT_MAX).optional().describe('Maximum number of matches. Defaults to 25.'),
        }).strict(),
        outputSchema, annotations,
      }, async (args) => runTool(options, async (context, retrieval) => {
        const { data, summary } = await readTopicBrief(options, args, context, 'statute_lookup');
        return result({ ...data, retrieval }, summary);
      }));
    }

    if (advertised.has('cite_provision')) {
      server.registerTool('cite_provision', {
        title: 'Resolve an exact federal statute citation',
        description: MCP_TOOL_DESCRIPTIONS.cite_provision,
        inputSchema: z.object({
          act: z.string().trim().min(2).max(200).describe('Full official Act or regulation title in the requested language. Use extra.act from a search result.'),
          section: z.string().trim().min(1).max(60).describe('Provision label as published, such as 12 or 5.1. Use extra.section from a search result.'),
          language: citationLanguage,
          limit: z.number().int().min(1).max(20).default(20).describe('Maximum number of matching records. Defaults to 20.'),
        }).strict(),
        outputSchema, annotations,
      }, async (args) => runTool(options, async (context, retrieval) => {
        const cited = await citeProvision(args, context);
        return result({ items: cited.items, language: cited.language, requestedSection: cited.requestedSection, retrieval }, cited.summary);
      }));

      server.registerTool('statute_changes', {
        title: 'Read observed federal statute changes',
        description: MCP_TOOL_DESCRIPTIONS.statute_changes,
        inputSchema: z.object({
          after: z.number().int().min(0).max(Number.MAX_SAFE_INTEGER).optional().describe('Exclusive event cursor. Use the previous result’s nextAfter to continue. Omit to begin at the first event.'),
          limit: z.number().int().min(1).max(100).optional().describe('Maximum number of events per page. Defaults to 50.'),
          since: z.string().min(10).max(24).optional().describe('Source revision date or UTC timestamp, inclusive.'),
          until: z.string().min(10).max(24).optional().describe('Source revision date or UTC timestamp, inclusive.'),
          change: z.enum(['added', 'changed', 'removed']).optional(),
        }).strict(),
        outputSchema, annotations,
      }, async (args) => runTool(options, async () => {
        const changes = await readStatuteChanges(args, options.ctx);
        return result(changes, `${changes.count} observed federal statute change(s)${changes.hasMore ? '; more available' : ''}.`);
      }));
    }
    return server;
  }, { maxRequestBodySize: 128 * 1024 });
}

/**
 * Count the returned rows that are not ordinary law, so a summary alone warns
 * against citing a placeholder or a repealed provision. Nothing is filtered:
 * the rows are still returned with their status and inForce fields.
 */
export function statusTally(items: BriefResponse['legislation']): string {
  let placeholder = 0;
  let repealed = 0;
  let notInForce = 0;
  for (const item of items) {
    const status = item.extra?.['status'];
    if (status === 'placeholder') placeholder++;
    else if (status === 'repealed') repealed++;
    else if (item.extra?.['inForce'] === false) notInForce++;
  }
  const parts = [
    placeholder ? `${placeholder} placeholder` : '',
    repealed ? `${repealed} repealed` : '',
    notInForce ? `${notInForce} not in force` : '',
  ].filter(Boolean);
  return parts.length ? ` (${parts.join(', ')})` : '';
}

function summarise(brief: BriefResponse): string {
  const unavailable = brief.coverage.filter((entry) => entry.status === 'unavailable').map((entry) => entry.corpusId);
  return `${brief.legislation.length} accepted federal statute section(s)${statusTally(brief.legislation)}.${unavailable.length ? ` Unavailable: ${unavailable.join(', ')}.` : ''}`;
}

/**
 * The one path behind brief_topic and statute_lookup.
 *
 * Both tools ask the same question of the same corpus, so they share the
 * retrieval and differ only in the contract they expose. statute_lookup is the
 * narrower projection: at most 50 matches, statutes only, with that corpus's
 * coverage and attribution. brief_topic is the full brief: at most 100
 * provisions across every section, with coverage, citation, sentiment and
 * spread. Two tools, one retrieval path, two preserved public contracts.
 */
async function readTopicBrief(
  options: CivicSignalMcpOptions,
  request: BriefRequest,
  context: CorpusContext,
  tool: 'brief_topic' | 'statute_lookup',
): Promise<{ data: object; summary: string }> {
  const brief = await options.retrieveBrief(tool === 'statute_lookup' ? { ...request, include: ['statutes-canada'] } : request, context);
  if (tool === 'statute_lookup') {
    return {
      data: { items: brief.legislation, coverage: brief.coverage.filter((entry) => entry.corpusId === 'statutes-canada'), attribution: brief.attribution },
      summary: `${brief.legislation.length} accepted federal statute section(s)${statusTally(brief.legislation)}.`,
    };
  }
  return { data: brief, summary: summarise(brief) };
}
