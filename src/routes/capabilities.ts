import { CORPUS_POLICIES } from '../corpora/policies';
import { publishedParserVersion } from '../corpora/parser-version';
import { loadD1CorpusPublication } from '../corpora/registry';
import type { CorpusAvailabilityMap } from '../corpora/types';
import { ENCODER_CONTRACT, type EncoderContract } from '../encoder';
import { corsHeaders } from '../http';
import { CIVICSIGNAL_VERSION } from '../product-version';
import type { Env } from '../types';
import { discoveryContext, discoverSources, statuteSource, type DiscoverySource } from './discovery-sources';
import { HYDAT_ENDPOINTS, HYDAT_SOURCE_ID } from './hydat-contract';
import { apprenticeshipQuestions, type ResearchQuestion } from './discovery-questions';
import { AGENT_GUIDE, AUTH_GUIDE, PIPELINE_INVENTORY_DOC } from './agent-guides';
import { MCP_TOOL_DESCRIPTIONS } from '../mcp/tool-descriptions';
import { OPENCODE_ZEN_DEEPSEEK_MODEL } from '../byok';
import { HYBRID_RETRIEVAL_POLICY } from '../corpora/hybrid';
import { retrievalPolicyVersion } from '../corpora/retrieval-observation';
import { JEV_MODEL } from '../jev';

export interface Capabilities {
  retrieval: {
    semantic: boolean;
    exactCitations: boolean;
    mode: 'hybrid' | 'rerank' | 'vector-floor' | 'exact-only' | 'unavailable';
    policy: string;
    reranker: string;
    note: string;
  };
  sources: DiscoverySource[];
  researchQuestions: ResearchQuestion[];
  encoder: EncoderContract;
  product: string;
  description: string;
  baseUrl: string;
  version: string;
  pricing: {
    model: string;
    freeMonthlyAllowance: number;
    unitPriceUsd: number | null;
    billing: string;
    note: string;
  };
  coverage: {
    corpusId: string; title: string; publisher: string; licence: string; licenceUrl: string;
    redistribution: string; attribution: string; conditions: string[];
    rowCount: number; revision?: string; parserVersion?: string; asOf?: string; lastRunAt?: string;
  }[];
  unavailableCoverage: { corpusId: string; title: string; reason: string }[];
  auth: { serverKeys: string; browserKeys: string; oauth: string; header: string; capability: string };
  endpoints: { path: string; description: string }[];
  scopes: { parameter: string; format: string; values: string[]; note: string }[];
  mcp: { url: string; transport: string; tools: { name: string; description: string }[] };
  errors: { code: string; meaning: string }[];
}

function policyAvailable(id: string, sources: DiscoverySource[]) {
  return sources.some(source => source.status === 'available' && (source.id === id
    || (id === 'funding-canada' && (source.id === 'nserc' || source.id === 'esdc'))
    || (id === 'consultations-canada' && source.id === 'consultations')
    || (id === 'bills-canada' && (source.id === 'bill-trace'
      || (source.id === 'parliament' && source.editions.some(row => row.scope.startsWith('bills/')))))));
}

export function retrievalCapabilities(env: Env, populated: boolean): Capabilities['retrieval'] {
  const semantic = populated && Boolean(env.VECTORIZE && env.ENCODER_TOKEN && (env.ENCODER_SERVICE || env.ENCODER_URL));
  const hybrid = semantic && env.HYBRID_SEARCH === 'on' && Boolean(env.SEARCH_ZEN_KEY && env.CORPORA);
  let mode: Capabilities['retrieval']['mode'];
  if (!populated) mode = 'unavailable';
  else if (!semantic) mode = 'exact-only';
  else if (hybrid) mode = 'hybrid';
  else if (env.JEV_KEY) mode = 'rerank';
  else mode = 'vector-floor';
  const policy = mode === 'hybrid' ? HYBRID_RETRIEVAL_POLICY
    : mode === 'rerank' || mode === 'vector-floor' ? `vectorize:${retrievalPolicyVersion('vectorize')}`
      : mode === 'exact-only' ? 'exact-citation' : 'unavailable';
  const reranker = mode === 'hybrid' ? OPENCODE_ZEN_DEEPSEEK_MODEL : mode === 'rerank' ? JEV_MODEL : 'disabled';
  return {
    semantic, exactCitations: populated, mode, policy, reranker,
    note: 'The manifest reports the configured topic policy; authenticated responses report the policy and provider outcomes actually used for the request.',
  };
}

/**
 * The MCP tools this deployment advertises.
 *
 * The capabilities manifest and the MCP server's tools/list both derive from
 * this one list, so a tool cannot be served without being documented, or
 * documented without being served. authReady is false on a deployment with no
 * workspace authentication: the inventory tool is public but still requires a
 * key to call, so it is only advertised where authentication is configured.
 */
export function advertisedMcpTools(env: Env, retrieval: Capabilities['retrieval'], authReady: boolean): Capabilities['mcp']['tools'] {
  const tools: Capabilities['mcp']['tools'] = [];
  if (authReady) tools.push({ name: 'list_publication_pipelines', description: MCP_TOOL_DESCRIPTIONS.list_publication_pipelines });
  // Procurement chains are MCP only; there is no HTTP route.
  if (env.PROCUREMENT_DB) tools.push({ name: 'procurement_chain', description: MCP_TOOL_DESCRIPTIONS.procurement_chain });
  if (retrieval.semantic) {
    tools.push({ name: 'brief_topic', description: MCP_TOOL_DESCRIPTIONS.brief_topic });
    tools.push({ name: 'statute_lookup', description: MCP_TOOL_DESCRIPTIONS.statute_lookup });
  }
  if (retrieval.exactCitations) {
    tools.push({ name: 'cite_provision', description: MCP_TOOL_DESCRIPTIONS.cite_provision });
    tools.push({ name: 'statute_changes', description: MCP_TOOL_DESCRIPTIONS.statute_changes });
  }
  return tools;
}

function retrievalEndpoints(env: Env, sources: DiscoverySource[], retrieval: Capabilities['retrieval'], authReady: boolean) {
  // HYDAT is public and keyless: its parameterized routes are declared from the
  // shared contract rather than derived from an example edition.
  const endpoints: Capabilities['endpoints'] = HYDAT_ENDPOINTS.map(({ path, description }) => ({ path, description }));
  if (retrieval.exactCitations) {
    endpoints.push({ path: '/api/statutes', description: retrieval.semantic ? 'Look up a federal provision or search by topic.' : 'Look up an exact federal act and section.' });
    endpoints.push({ path: '/api/brief', description: 'Federal statute brief with explicit unavailable and excluded coverage. Exact citations are resolved structurally.' });
    endpoints.push({ path: '/api/changes', description: 'Bounded, paginated metadata for observed statute corpus changes; no full text.' });
  }
  if (retrieval.semantic) {
    endpoints.push({ path: '/api/chat', description: 'Cited federal statute chat using the caller\'s generation key. Retrieval uses the CivicSignal key.' });
  }
  if (retrieval.exactCitations && env.VECTORIZE) {
    endpoints.push({ path: '/api/match', description: 'Nearest vector matches using the published 768-dimension encoder contract; matches do not assert answerability.' });
  }
  if (authReady && retrieval.exactCitations) {
    endpoints.push({ path: '/api/workspace/feed', description: 'One normalized workspace feed across connected sources, with deterministic matches, coverage, hidden-exclusion counts and reader content state.' });
    endpoints.push({ path: '/api/workspace/related', description: 'Semantic-related preview over the 768-dimension EmbeddingGemma 2 chunk index; explicitly untrusted and separate from the deterministic feed.' });
    endpoints.push({ path: '/api/workspace/record', description: 'Resolve one committee study, report or government response by record key for structural links and the reader.' });
  }
  const listed = new Set(endpoints.map(endpoint => endpoint.path));
  for (const source of sources) {
    // HYDAT's endpoints are declared above; its editions are examples.
    if (source.id === HYDAT_SOURCE_ID) continue;
    for (const edition of source.editions) {
      const path = edition.request.split('?')[0];
      if (path && !listed.has(path)) {
        endpoints.push({ path, description: source.name + '. See sources for supported editions and examples.' });
        listed.add(path);
      }
    }
  }
  return endpoints;
}

/** Supported coverage requires a queryable publication. */
function buildCapabilities(env: Env, origin: string, availability: CorpusAvailabilityMap, sources: DiscoverySource[], authReady: boolean): Capabilities {
  const baseUrl = origin.replace(/\/$/, '');
  const statutes = availability['statutes-canada'];
  const populated = sources.some(source => source.id === 'statutes-canada' && source.status === 'available');
  const retrieval = retrievalCapabilities(env, populated);
  const endpoints = retrievalEndpoints(env, sources, retrieval, authReady);
  const tools = advertisedMcpTools(env, retrieval, authReady);
  return {
    retrieval,
    sources, researchQuestions: apprenticeshipQuestions(sources),
    product: env.PRODUCT_NAME ?? 'CivicSignal',
    description: 'Canadian federal policy research. Use sources for queryable editions, dates, example requests and API specifications on this deployment.',
    baseUrl, version: CIVICSIGNAL_VERSION, encoder: ENCODER_CONTRACT,
    pricing: {
      model: 'metered successful retrievals', freeMonthlyAllowance: Number(env.FREE_MONTHLY_ALLOWANCE ?? 1000),
      unitPriceUsd: null, billing: 'Workspace usage ledger; paid pricing is determined by the configured billing plan.',
      note: 'One unit per successful HTTP or MCP retrieval. The pipeline inventory, validation and retrieval failures, plus MCP initialization, discovery and notifications, consume no units. A lost usage acknowledgement can return USAGE_UNAVAILABLE with uncertain:true and operationId after a unit was committed. Monthly allowance is shared across workspace keys.',
    },
    coverage: CORPUS_POLICIES.filter((policy) => policy.id === 'statutes-canada' && populated).map((policy) => ({
      corpusId: policy.id, title: policy.title, publisher: policy.publisher, licence: policy.licence,
      licenceUrl: policy.licenceUrl, redistribution: policy.redistribution, attribution: policy.attribution,
      conditions: policy.conditions, rowCount: statutes?.rowCount ?? 0, revision: statutes?.revision,
      parserVersion: statutes?.parserVersion && publishedParserVersion(statutes.parserVersion),
      asOf: statutes?.asOf, lastRunAt: statutes?.lastRunAt,
    })),
    unavailableCoverage: CORPUS_POLICIES.filter(policy => !policyAvailable(policy.id, sources)).map((policy) => ({
      corpusId: policy.id, title: policy.title,
      reason: 'No queryable edition was verified on this deployment.',
    })),
    auth: {
      serverKeys: 'Authorization: Bearer <workspace API key>', browserKeys: 'Public pk_ keys are not accepted. Keep server keys out of public browser code.',
      oauth: 'OAuth is unavailable.', header: 'Authorization', capability: 'civicsignal.retrieve',
    },
    endpoints, scopes: [{ parameter: 'scope', format: 'topic or jurisdiction:CA', values: ['topic', 'jurisdiction:CA'],
      note: 'Only the current Canadian federal corpus is supported. Provincial, riding, municipality and region filtering are rejected. Use the change feed for dated source changes.' }],
    mcp: { url: `${baseUrl}/mcp`, transport: 'streamable-http', tools },
    errors: [
      { code: 'KEY_REQUIRED', meaning: 'No Bearer API key was presented.' },
      { code: 'KEY_INVALID', meaning: 'The API key is unknown or revoked.' },
      { code: 'CAPABILITY_REQUIRED', meaning: 'The key does not permit corpus retrieval.' },
      { code: 'FUSE_EXCEEDED', meaning: 'The workspace monthly allowance is exhausted.' },
      { code: 'USAGE_UNAVAILABLE', meaning: 'Usage could not be confirmed. When uncertain:true, a unit may already be committed; retain operationId and month for reconciliation.' },
      { code: 'INVALID_ARGUMENT', meaning: 'Fix the request and retry.' },
      { code: 'UNSUPPORTED_COVERAGE', meaning: 'This corpus, date filter or geography is unavailable; no retrieval is billed.' },
      { code: 'NOT_FOUND', meaning: 'The requested record does not exist.' },
      { code: 'RETRIEVAL_UNAVAILABLE', meaning: 'The required retrieval backend is unavailable.' },
      { code: 'WRONG_KEY_KIND', meaning: 'A public browser key was supplied; use a workspace API key.' },
      { code: 'WORKSPACE_MISMATCH', meaning: 'The key does not belong to the requested workspace.' },
      { code: 'WORKSPACE_DISABLED', meaning: 'The workspace is disabled or suspended.' },
      { code: 'METHOD_NOT_ALLOWED', meaning: 'The route does not support this HTTP method.' },
      { code: 'UPSTREAM_UNAVAILABLE', meaning: 'An upstream service failed; retry later.' },
      { code: 'AUTH_UNAVAILABLE', meaning: 'The authentication backend is unavailable; retry.' },
    ],
  };
}

export async function deploymentCapabilities(env: Env, origin: string): Promise<Capabilities> {
  const [publication, context] = await Promise.all([loadD1CorpusPublication(env.CIVIC_DB), discoveryContext(env)]);
  const [statutes, previews] = await Promise.all([statuteSource(context, publication.availability['statutes-canada']), discoverSources(context)]);
  return buildCapabilities(env, origin, publication.availability, [statutes, ...previews], context.authReady);
}

export async function capabilitiesResponse(env: Env, origin: string, correlationId: string): Promise<Response> {
  return new Response(JSON.stringify(await deploymentCapabilities(env, origin), null, 2), {
    headers: {
      'content-type': 'application/json; charset=UTF-8',
      'Cache-Control': 'public, max-age=300',
      ...corsHeaders(env, null, correlationId),
    },
  });
}

function sourceInstructions(source: DiscoverySource): string {
  if (source.status !== 'available') return `- ${source.name} (${source.status})`;
  const rows = source.editions.map(row => {
    const dates = [row.observedAt && 'observed ' + row.observedAt, row.publishedAt && 'published locally ' + row.publishedAt,
      row.coverageThrough && 'coverage through ' + row.coverageThrough, row.latestRecordDate && 'latest record ' + row.latestRecordDate];
    return `  - ${row.scope} (${row.language}), ${dates.filter(Boolean).join(', ') || 'freshness unknown'}. GET ${row.request}`;
  });
  return [`- ${source.name}. ${source.question}`, ...rows, ...(source.openapi ? ['  - OpenAPI: ' + source.openapi] : [])].join('\n');
}

export function llmsTxt(caps: Capabilities): string {
  return [`# ${caps.product}`, '',
    'CivicSignal is in pre-alpha. API and MCP contracts can change between deployments.',
    `Start with [live capabilities](${caps.baseUrl}/.well-known/civicsignal.json). Resolve request paths on this API origin.`,
    `[Agent guide](${caps.baseUrl}${AGENT_GUIDE}) and [authentication](${caps.baseUrl}${AUTH_GUIDE}).`,
    `ParlVu caption pages: ${caps.baseUrl}/{en|fr}/parlvu/<sessionId> (session ids like 46229:2026-12-07), with transcript.json and transcript.vtt?track=fl|en|fr.`,
    'Use only available editions. Dates describe the stored records. Recheck the official source for later changes.',
    'Discovery is public and free. Retrieval requires Authorization: Bearer <workspace API key> with civicsignal.retrieve.',
    caps.pricing.note,
    `Topic retrieval: ${caps.retrieval.mode} (${caps.retrieval.policy}); reranker: ${caps.retrieval.reranker}. ${caps.retrieval.note}`,
    '', '## Sources', ...caps.sources.map(sourceInstructions), '', '## Research questions',
    ...caps.researchQuestions.flatMap(q => [`- ${q.question} (${q.status})`,
      ...q.steps.map(step => `  - ${step.instruction} GET ${step.request}`),
      ...(q.missingSources.length ? ['  - Missing coverage: ' + q.missingSources.join(', ')] : []), '  - ' + q.limits]),
    '', `MCP tools at ${caps.mcp.url}: ${caps.mcp.tools.map(tool => tool.name).join(', ') || 'none available'}.`,
    `[Publication pipeline inventory](${caps.baseUrl}${PIPELINE_INVENTORY_DOC}) lists pipeline IDs, priorities and acquisition status.`,
    ...(caps.endpoints.some(e => e.path === '/api/chat') ? ['Chat also requires X-CivicSignal-BYOK-Provider and X-CivicSignal-BYOK-Key.'] : []),
    'Consult each available source’s OpenAPI document for supported filters, lookup operations, and citation fields.', '',
  ].join('\n');
}
