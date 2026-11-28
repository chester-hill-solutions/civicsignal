export const AUTH_GUIDE = '/auth.md';
export const AGENT_GUIDE = '/docs/agents.md';

export function agentGuide(path: string, origin: string): string | undefined {
  const manifest = `[live capabilities](${origin}/.well-known/civicsignal.json)`;
  if (path === AUTH_GUIDE) {
    return [
      '# CivicSignal authentication',
      '',
      'The capabilities manifest, `/llms.txt`, and documentation are public. Use a workspace API key with `civicsignal.retrieve` for data requests.',
      'Send `Authorization: Bearer <workspace API key>` and store the key in your client’s secret configuration.',
      '',
      '- The public `0.1.0` deployment allows anonymous MCP tool discovery.',
      '- The `1.0.0-rc` deployment requires the key for every MCP request, including initialization and `tools/list`. These protocol requests use zero units.',
      '',
      '- HTTP 401 `KEY_REQUIRED` means the request omitted the authorization header. `KEY_INVALID` means the header, key, or key status is invalid.',
      '- HTTP 403 `CAPABILITY_REQUIRED` means the key lacks the retrieval capability. `WRONG_KEY_KIND` means a public browser key was supplied.',
      `- Check ${manifest} for this deployment’s version, authentication details, pricing, and monthly allowance.`,
      '',
      `[Agent guide](${origin}${AGENT_GUIDE})`,
      '',
    ].join('\n');
  }
  if (path === AGENT_GUIDE) {
    return [
      '# CivicSignal agent guide',
      '',
      `Read ${manifest} for the API version, reported coverage, advertised routes, and MCP tools on this hostname. Where \`sources\` is present, it lists editions, languages, dates, and example requests.`,
      '',
      '## HTTP API',
      '',
      '- On `0.1.0`, the manifest lists advertised routes and tools. Check authenticated retrieval results for edition coverage and freshness.',
      '- On `1.0.0-rc`, federal statutes and regulations support exact citation, observed changes, and topic search where the encoder is available. Check `sources` for HTTP previews of parliamentary catalogues, House written questions and replies, House and Senate Hansard, committees and calls for briefs, Canada Gazette, federal consultations, NSERC and ESDC funding, ECCC audits and evaluations, and the federal directory.',
      '- For a preview, choose an edition from a source with status `available` and send its example request to this API origin with your workspace key. A linked OpenAPI document describes request and response fields. Private staging archives have their own access controls.',
      '',
      '## MCP',
      '',
      `Connect to \`${origin}/mcp\` using Streamable HTTP. Configure the workspace key, initialize, and call \`tools/list\` to confirm current tools.`,
      '',
      '| Tool | What it covers |',
      '| --- | --- |',
      '| `cite_provision` | Resolve a federal instrument and section exactly. |',
      '| `statute_lookup` | Search the current federal corpus by topic where semantic retrieval is available. |',
      '| `brief_topic` | Build a cited brief from federal statutes and regulations where semantic retrieval is available. |',
      '| `debate_citations` | Advertised by the legacy `0.1.0` server. Its retrievable debate coverage is unverified. |',
      '| `statute_changes` | On `1.0.0-rc`, page through observed statute corpus additions, changes, and removals. |',
      '',
      'MCP retrieval on `1.0.0-rc` covers federal statutes and regulations. Use HTTP for other available sources. Follow official source URLs for citations and for changes since the reported coverage date.',
      '',
      `[Authentication guide](${origin}${AUTH_GUIDE})`,
      '',
    ].join('\n');
  }
  return undefined;
}
