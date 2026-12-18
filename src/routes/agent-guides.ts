export const AUTH_GUIDE = '/auth.md';
export const AGENT_GUIDE = '/docs/agents.md';
export const PIPELINE_INVENTORY_PATH = '/api/pipelines';
export const PIPELINE_INVENTORY_DOC = '/docs/pipelines.md';

export function agentGuide(path: string, origin: string): string | undefined {
  const manifest = `[live capabilities](${origin}/.well-known/civicsignal.json)`;
  if (path === AUTH_GUIDE) {
    return [
      '# CivicSignal authentication',
      '',
      'The capabilities manifest, `/llms.txt`, and documentation are public. Use a workspace API key with `civicsignal.retrieve` for data requests.',
      'Send `Authorization: Bearer <workspace API key>` and store the key in your client’s secret configuration.',
      'Workspace owners and admins can mint, rotate and revoke keys in their workspace when self-serve keys are enabled; operators can still provision keys.',
      'Every MCP request also requires the key, including initialization and `tools/list`. These protocol requests use zero units.',
      '',
      '- HTTP 401 `KEY_REQUIRED` means the request omitted the authorization header. `KEY_INVALID` covers malformed headers and unknown, expired, or revoked keys.',
      '- HTTP 403 `CAPABILITY_REQUIRED` means the key lacks the retrieval capability. `WRONG_KEY_KIND` means a public browser key was supplied.',
      '- For an exact `/api/statutes` lookup, optionally supply `workspace` to require that the key belongs to that workspace. A mismatch returns HTTP 403 `WORKSPACE_MISMATCH` before usage is consumed.',
      '- The same `workspace` assertion is accepted on `/api/changes` and the Gazette, House and Senate change feeds; a mismatch returns HTTP 403 `WORKSPACE_MISMATCH` before usage is consumed. Other routes reject the parameter.',
      '- HTTP 403 `WORKSPACE_DISABLED` means the workspace is disabled or suspended. HTTP 503 `AUTH_UNAVAILABLE` means the authentication backend could not be reached; retry.',
      `- Check ${manifest} for this deployment’s version, authentication details, pricing, and monthly allowance.`,
      '',
      '## Get access',
      '',
      `1. Sign in at ${origin}/sign-in. CivicSignal staff use their Google Workspace account; email and password sign-in is available only where the operator has enabled it.`,
      `2. Join a workspace. A workspace owner or admin adds you using your verified CivicSignal email, or sends an invitation link for ${origin}/accept-invite. There is no public self-signup.`,
      `3. Get a key. Workspace owners and admins manage keys at ${origin}/workspaces → API keys when self-serve keys are enabled; otherwise ask the operator to provision a workspace key.`,
      '4. Send the key as `Authorization: Bearer <workspace API key>`. The raw key is shown once, so store it in a secret manager.',
      '',
      `[Agent guide](${origin}${AGENT_GUIDE})`,
      '',
    ].join('\n');
  }
  if (path === AGENT_GUIDE) {
    return [
      '# CivicSignal agent guide',
      '',
      'CivicSignal is in pre-alpha. API routes, response fields, and MCP tools can change between deployments.',
      '',
      `Read ${manifest} for the API version, reported coverage, advertised routes, and MCP tools on this hostname. Under \`sources\`, find the served editions, languages, dates, and example requests.`,
      '',
      '## HTTP API',
      '',
      '- Federal statutes and regulations support exact citation, observed changes, and topic search where the encoder is available.',
      '- Check `sources` for HTTP previews of parliamentary catalogues, House written questions and replies, House and Senate Hansard, committees and calls for briefs, Canada Gazette, federal consultations, NSERC and ESDC funding, ECCC audits and evaluations, and the federal directory.',
      '- The preview sources listed under `sources`, plus `/api/match` and `/api/chat`, are HTTP-only: no MCP tool exposes them. Call them on this API origin with your workspace key.',
      '- For a preview, choose an edition from a source with status `available` and send its example request to this API origin with your workspace key. A linked OpenAPI document describes request and response fields. Private staging archives have their own access controls.',
      `- Read the dated [federal publication pipeline inventory](${origin}${PIPELINE_INVENTORY_DOC}) or fetch \`GET ${PIPELINE_INVENTORY_PATH}\` for stable IDs, priorities, and recorded acquisition statuses. Use the live capabilities manifest for queryable sources.`,
      '- Lists use a source-specific key (`items`, `events`, `matches`, `records`, `results`) and a source-specific pagination field (`nextOffset`, `nextCursor`, `nextAfter`+`hasMore`, or an echoed `offset`/`limit`); each linked OpenAPI document shows the exact fields.',
      `- The statute, brief, change, chat, match and workspace routes are described by the [core OpenAPI document](${origin}/api/openapi.json).`,
      '',
      '## Errors',
      '',
      '- HTTP errors return a JSON body with `error` (human message), `code` (machine code), `correlationId`, and `timestamp`. Quote `correlationId` when reporting a problem. A response can also carry `retrieval` (bounded observations) or `generation` (a BYOK generation failure: `provider`, `phase`, and optional `upstreamStatus` or `validationCode`). Billing denials may instead carry `count`, `limit`, `month`, `operationId`, and `uncertain`, without `timestamp`.',
      '- A missing record returns either HTTP 404 or a documented 200 shape: a null item inside a coverage wrapper, or a state union. Each linked OpenAPI document describes which.',
      '- MCP tool errors return a result with `isError: true`. `structuredContent.result` carries `code`, `message`, and optional `status` and `retrieval`; it has no `correlationId` or `timestamp`. The text content repeats that JSON.',
      `- ${manifest} lists the authoritative public error codes under \`errors\`; this section only adds detail.`,
      '',
      '## MCP',
      '',
      `Connect to \`${origin}/mcp\` using Streamable HTTP. Configure the workspace key, initialize, and call \`tools/list\` to confirm current tools.`,
      `For pipeline IDs and acquisition status, read the [pipeline inventory](${origin}${PIPELINE_INVENTORY_DOC}) or call the public HTTP inventory route. Use \`tools/list\` for the retrieval tools enabled on this deployment.`,
      '',
      '| Tool | What it covers |',
      '| --- | --- |',
      '| `list_publication_pipelines` | Filter or count the dated publication pipeline inventory. Use `{"id":"LAW-05"}` for one family or `{"status":"blocked","limit":0}` for a count. Uses zero workspace units. |',
      '| `cite_provision` | Resolve a federal instrument and section exactly. |',
      '| `statute_lookup` | Search the current federal corpus by topic where semantic retrieval is available. |',
      '| `brief_topic` | Build a cited brief from federal statutes and regulations where semantic retrieval is available. |',
      '| `statute_changes` | Page through observed statute corpus additions, changes, and removals. |',
      '| `procurement_chain` | Read a public federal procurement chain by ID where the procurement store is connected. MCP only; there is no HTTP route. Uses one workspace unit. |',
      '',
      'MCP content retrieval covers federal statutes and regulations. Use HTTP for other available sources. Follow official source URLs for citations and for changes since the reported coverage date.',
      '',
      `[Authentication guide](${origin}${AUTH_GUIDE})`,
      '',
    ].join('\n');
  }
  return undefined;
}
