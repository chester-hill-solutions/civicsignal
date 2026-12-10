import { readFileSync } from 'node:fs';
import { afterEach, describe, expect, it, vi } from 'vitest';
import { createCivicSignalMcpHandler } from '../src/mcp/server';
import { MCP_TOOL_DESCRIPTIONS } from '../src/mcp/tool-descriptions';
import { buildBrief } from '../src/routes/brief';
import { AGENT_GUIDE, agentGuide } from '../src/routes/agent-guides';
import { deploymentCapabilities } from '../src/routes/capabilities';
import { localD1 } from '../scripts/lib/local-d1';
import { sqliteCorpus } from './helpers/sqlite-corpus';
import type { CorpusContext } from '../src/corpora/types';
import type { Env } from '../src/types';
import { BillableDenied } from '../src/metering';

/** The encoder backends the capabilities manifest requires for semantic retrieval. */
const encoderBackend = { VECTORIZE: {}, ENCODER_TOKEN: 'fixture-only', ENCODER_SERVICE: {} } as unknown as Env;

interface RpcBody {
  result?: {
    tools?: { name: string; description: string; inputSchema: { required?: string[]; properties: Record<string, unknown> } }[];
    instructions?: string;
    serverInfo?: { name: string; version: string };
    isError?: boolean;
    structuredContent?: { summary: string; result: { items?: Record<string, unknown>[] } };
  };
}

const open: ReturnType<typeof sqliteCorpus>[] = [];
afterEach(() => { for (const fixture of open.splice(0)) fixture.close(); });

function fixture(populated = true, semantic = false, overrides: Partial<Env> = {}) {
  const fixture = sqliteCorpus();
  open.push(fixture);
  if (populated) fixture.sqlite.prepare(`INSERT INTO corpus_state(corpus_id,commit_sha,commit_date,as_of,row_count,last_run_at) VALUES ('statutes-canada', 'revision-1', '2026-10-20', '2026-10-20', 1, '2026-10-22T00:00:00Z')`).run();
  const ctx: CorpusContext = { db: fixture.db, fetch, now: () => new Date() };
  if (semantic) {
    ctx.vector = { async query() { return []; } };
    ctx.embedQuery = async () => [0.1];
  }
  const env = { ...overrides } as Env;
  let billed = 0;
  const runRetrieval = vi.fn(() => {});
  async function executeRetrieval<T>(work: () => Promise<T>): Promise<T> {
    runRetrieval();
    const value = await work();
    billed++;
    return value;
  }
  const handler = createCivicSignalMcpHandler({ request: new Request('https://api.example/mcp'), env, ctx,
    retrieveBrief: buildBrief, runRetrieval: executeRetrieval });
  async function rpc(method: string, params?: unknown, notification = false) {
    const response = await handler.fetch(new Request('https://api.example/mcp', {
      method: 'POST', headers: { 'Content-Type': 'application/json', Accept: 'application/json, text/event-stream', 'MCP-Protocol-Version': '2025-03-26' },
      body: JSON.stringify({ jsonrpc: '2.0', ...(notification ? {} : { id: 1 }), method, ...(params === undefined ? {} : { params }) }),
    }));
    const text = await response.text();
    const data = response.headers.get('content-type')?.includes('text/event-stream')
      ? text.split('\n').filter((line) => line.startsWith('data: ')).map((line) => line.slice(6)).at(-1)
      : text;
    return { status: response.status, body: data ? JSON.parse(data) as RpcBody : null };
  }
  return { ...fixture, ctx, env, rpc, runRetrieval, billed: () => billed };
}

describe('MCP discovery and retrieval boundary', () => {
  it('keeps initialization, discovery and notifications outside the billable callback', async () => {
    const { rpc, runRetrieval, billed } = fixture();
    const initialized = await rpc('initialize', { protocolVersion: '2025-03-26', capabilities: {}, clientInfo: { name: 'test', version: '1' } });
    expect(initialized.status).toBe(200);
    expect(initialized.body?.result?.serverInfo).toMatchObject({ name: 'CivicSignal', version: '0.1.0-pre-alpha' });
    expect(initialized.body?.result?.instructions).toContain('Topic results can rank transitional provisions highly');
    expect(initialized.body?.result?.instructions).toContain('use cite_provision with its full official instrument title and section label');
    expect((await rpc('notifications/initialized', undefined, true)).status).toBe(202);
    const tools = await rpc('tools/list');
    expect(tools.status).toBe(200);
    expect(tools.body?.result?.tools?.map((tool) => tool.name)).toEqual(['list_publication_pipelines', 'cite_provision', 'statute_changes']);
    const citeInput = tools.body?.result?.tools?.find(tool => tool.name === 'cite_provision')?.inputSchema;
    expect(citeInput?.required).toEqual(['act', 'section']);
    expect(citeInput?.properties.act).toMatchObject({ description: expect.stringContaining('extra.act') });
    expect(citeInput?.properties.section).toMatchObject({ description: expect.stringContaining('extra.section') });
    expect(runRetrieval).not.toHaveBeenCalled();
    expect(billed()).toBe(0);
  });

  it('enforces the advertised exact lookup limit when omitted and explains an empty result', async () => {
    const { rpc, sqlite, billed } = fixture();
    const insert = sqlite.prepare(`INSERT INTO statute_sections (id, corpus_id, act, section, language, source_url, text, search_text)
      VALUES (?, 'statutes-canada', 'Example Act', '12', 'en', 'https://example.test/section-12.html', 'Provision text', 'provision text')`);
    for (let index = 0; index < 21; index++) insert.run(`acts-en-${index}`);

    const found = await rpc('tools/call', { name: 'cite_provision', arguments: { act: 'Example Act', section: '12' } });
    expect(found.body?.result?.structuredContent?.result.items).toHaveLength(20);

    const empty = await rpc('tools/call', { name: 'cite_provision', arguments: { act: 'Example Act', section: '13' } });
    expect(empty.body?.result?.structuredContent).toMatchObject({
      summary: expect.stringContaining('Check the instrument title and section label'), result: { items: [] },
    });
    expect(billed()).toBe(2);
  });

  it('lists semantic tools only when the capabilities manifest enables semantic retrieval', async () => {
    const ready = fixture(true, true, encoderBackend);
    const tools = (await ready.rpc('tools/list')).body?.result?.tools;
    expect(tools?.map((tool) => tool.name)).toEqual(['list_publication_pipelines', 'brief_topic', 'statute_lookup', 'cite_provision', 'statute_changes']);
    expect(tools?.find((tool) => tool.name === 'brief_topic')?.description).toContain('cite_provision');
    expect(tools?.find((tool) => tool.name === 'brief_topic')?.description).toContain('Limit accepts 1-100');
    expect(tools?.find((tool) => tool.name === 'statute_lookup')?.description).toContain('current instrument title');
    expect(tools?.find((tool) => tool.name === 'statute_lookup')?.description).toContain('Limit accepts 1-50');
    expect(tools?.find((tool) => tool.name === 'cite_provision')?.description).toContain('full official instrument title');
    const empty = fixture(false, true, encoderBackend);
    expect((await empty.rpc('tools/list')).body?.result?.tools?.map(tool => tool.name)).toEqual(['list_publication_pipelines']);
    // A request context with vector and embed backends is not enough: the manifest's
    // semantic capability also requires the encoder bindings in the environment.
    const noEncoder = fixture(true, true);
    expect((await noEncoder.rpc('tools/list')).body?.result?.tools?.map(tool => tool.name))
      .toEqual(['list_publication_pipelines', 'cite_provision', 'statute_changes']);
  });

  it('agrees with the capabilities manifest about semantic tool availability', async () => {
    const semanticTools = (names: string[]) => names.filter((name) => name === 'brief_topic' || name === 'statute_lookup');
    for (const encoder of [true, false]) {
      const surface = fixture(true, true, encoder ? { ...encoderBackend } : {});
      // The manifest resolves coverage through the full D1 adapter, so the
      // fixture gains the workspace schema and one servable section.
      surface.sqlite.exec(readFileSync('migrations/0005_workspace_auth.sql', 'utf8'));
      surface.sqlite.exec(`INSERT INTO statute_sections (id, corpus_id, act, section, language, source_url, text, search_text)
        VALUES ('surface-one', 'statutes-canada', 'Example Act', '1', 'en', 'https://example.test/1', 'Text', 'text')`);
      surface.env.CIVIC_DB = localD1(surface.sqlite);
      surface.env.API_KEY_USAGE = {} as NonNullable<Env['API_KEY_USAGE']>;
      const listed = ((await surface.rpc('tools/list')).body?.result?.tools ?? []).map((tool) => tool.name);
      const manifest = await deploymentCapabilities(surface.env, 'https://api.example');
      expect(semanticTools(listed)).toEqual(semanticTools(manifest.mcp.tools.map((tool) => tool.name)));
      expect(semanticTools(listed)).toEqual(encoder ? ['brief_topic', 'statute_lookup'] : []);
    }
  });

  it('keeps tools/list, the manifest and the agent guide in parity across deployment bindings', async () => {
    const matrix: { label: string; overrides: Partial<Env> }[] = [
      { label: 'base', overrides: {} },
      { label: 'encoder bindings', overrides: { ...encoderBackend } },
      { label: 'procurement store', overrides: { PROCUREMENT_DB: {} as NonNullable<Env['PROCUREMENT_DB']> } },
      { label: 'encoder bindings and procurement store', overrides: { ...encoderBackend, PROCUREMENT_DB: {} as NonNullable<Env['PROCUREMENT_DB']> } },
    ];
    const guide = agentGuide(AGENT_GUIDE, 'https://api.example') ?? '';
    for (const { label, overrides } of matrix) {
      const surface = fixture(true, true, overrides);
      // The manifest resolves coverage and authentication through the full D1
      // adapter, so the fixture gains the workspace schema and one servable section.
      surface.sqlite.exec(readFileSync('migrations/0005_workspace_auth.sql', 'utf8'));
      surface.sqlite.exec(`INSERT INTO statute_sections (id, corpus_id, act, section, language, source_url, text, search_text)
        VALUES ('parity-one', 'statutes-canada', 'Example Act', '1', 'en', 'https://example.test/1', 'Text', 'text')`);
      surface.env.CIVIC_DB = localD1(surface.sqlite);
      surface.env.API_KEY_USAGE = {} as NonNullable<Env['API_KEY_USAGE']>;
      const listed = ((await surface.rpc('tools/list')).body?.result?.tools ?? []).map((tool) => tool.name);
      const manifest = (await deploymentCapabilities(surface.env, 'https://api.example')).mcp.tools.map((tool) => tool.name);
      expect(listed, label).toEqual(manifest);
      if (overrides.PROCUREMENT_DB) expect(listed, label).toContain('procurement_chain');
      for (const name of listed) {
        expect(guide, `${label}: ${name} is in the agent guide table`).toContain(`\`${name}\``);
        expect(Object.keys(MCP_TOOL_DESCRIPTIONS), `${label}: ${name} has a description`).toContain(name);
      }
    }
  });

  it('declares the HTTP-only surfaces in the agent guide', () => {
    const guide = agentGuide(AGENT_GUIDE, 'https://api.example') ?? '';
    for (const phrase of ['HTTP-only', 'preview sources', '/api/match', '/api/chat']) expect(guide).toContain(phrase);
  });

  it('executes the real change-feed read through the required callback exactly once', async () => {
    const { rpc, sqlite, runRetrieval, billed } = fixture();
    sqlite.exec(`INSERT INTO corpus_changes (corpus_id, change, row_id, instrument, citation, section, summary, source_url, occurred_at, recorded_at)
      VALUES ('statutes-canada', 'changed', 'row-1', 'Competition Act', 'C-34', '36', 'DO NOT EXPOSE', 'https://laws-lois.justice.gc.ca/en/acts/C-34/section-36.html', '2026-10-20', '2026-10-22')`);
    const called = await rpc('tools/call', { name: 'statute_changes', arguments: { after: 0, limit: 1 } });
    expect(called.body?.result?.isError).not.toBe(true);
    expect(called.body?.result?.structuredContent?.result.items).toHaveLength(1);
    expect(called.body?.result?.structuredContent?.result.items?.[0]).toMatchObject({ change: 'changed', citation: 'C-34', section: '36' });
    expect(JSON.stringify(called.body)).not.toContain('DO NOT EXPOSE');
    expect(runRetrieval).toHaveBeenCalledTimes(1);
    expect(billed()).toBe(1);
  });

  it('rejects unsupported tool arguments and failed reads without a successful unit', async () => {
    const { rpc, ctx, runRetrieval, billed } = fixture(true, true, encoderBackend);
    const unsupported = await rpc('tools/call', { name: 'statute_lookup', arguments: { topic: 'housing', jurisdiction: 'ON' } });
    expect(unsupported.body?.result?.isError).toBe(true);
    expect(runRetrieval).not.toHaveBeenCalled();
    const invalidDate = await rpc('tools/call', { name: 'statute_changes', arguments: { since: '2026-02-30' } });
    expect(invalidDate.body?.result?.isError).toBe(true);
    expect(billed()).toBe(0);
    ctx.db = { prepare() { throw new Error('SECRET UPSTREAM RESPONSE'); } };
    // Keep metadata readiness stable so the fault targets the feed operation.
    ctx.corpusAvailability = { 'statutes-canada': { available: true, rowCount: 1, reason: 'published' } };
    const failed = await rpc('tools/call', { name: 'statute_changes', arguments: {} });
    expect(failed.body?.result?.isError).toBe(true);
    expect(JSON.stringify(failed.body)).not.toContain('SECRET UPSTREAM RESPONSE');
    expect(JSON.stringify(failed.body)).toContain('The retrieval could not complete. Retry later.');
    expect(billed()).toBe(0);
  });

  it('preserves deliberate quota denials without executing the retrieval', async () => {
    const { rpc, runRetrieval, billed } = fixture();
    runRetrieval.mockImplementationOnce(() => {
      throw new BillableDenied({ allowed: false, status: 429, body: { code: 'FUSE_EXCEEDED', error: 'Monthly usage fuse exceeded' } });
    });
    const denied = await rpc('tools/call', { name: 'statute_changes', arguments: {} });
    expect(denied.body?.result?.isError).toBe(true);
    expect(JSON.stringify(denied.body)).toContain('Monthly usage fuse exceeded');
    expect(billed()).toBe(0);
  });
});
