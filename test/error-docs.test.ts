import { beforeAll, describe, expect, it } from 'vitest';
import { deploymentCapabilities } from '../src/routes/capabilities';
import { AGENT_GUIDE, AUTH_GUIDE, agentGuide } from '../src/routes/agent-guides';
import { GAZETTE_ERROR_CODES } from '../src/routes/gazette-contract';
import { HANSARD_ERROR_CODES } from '../src/routes/hansard-contract';
import { GAZETTE_FEED_WORKSPACE_MISMATCH, SOURCE_FEED_ERROR_CODES } from '../src/routes/source-feed-contract';
import { WRITTEN_QUESTION_ERROR_CODES } from '../src/routes/written-questions-contract';

const origin = 'https://civicsignal.test';

/**
 * Codes that stay inside one corpus family and never reach the public HTTP or
 * MCP contract: GEDS returns NO_SNAPSHOT_AS_OF when no historical snapshot
 * exists, and the CHAT_FAILED branch is unreachable behind the BYOK generation
 * error mapping. They are intentionally absent from the manifest.
 */
const FAMILY_INTERNAL_CODES = ['NO_SNAPSHOT_AS_OF', 'CHAT_FAILED'] as const;

let manifestCodes: string[] = [];

beforeAll(async () => {
  manifestCodes = (await deploymentCapabilities({}, origin)).errors.map(({ code }) => code);
});

function guide(path: string): string {
  return agentGuide(path, origin) ?? '';
}

function errorsSection(markdown: string): string {
  return markdown.split('## Errors')[1]?.split('\n## ')[0] ?? '';
}

describe('public error-code inventory', () => {
  it('lists every documented contract error code in the capabilities manifest', () => {
    const contractCodes = new Set([
      ...Object.values(WRITTEN_QUESTION_ERROR_CODES).flat(),
      ...Object.values(SOURCE_FEED_ERROR_CODES).flat(),
      ...Object.values(HANSARD_ERROR_CODES).flat(),
      ...Object.values(GAZETTE_ERROR_CODES).flat(),
      GAZETTE_FEED_WORKSPACE_MISMATCH,
    ]);
    expect(contractCodes.size).toBeGreaterThan(0);
    for (const code of contractCodes) expect(manifestCodes, code).toContain(code);
  });

  it('lists each public error code once', () => {
    expect(new Set(manifestCodes).size).toBe(manifestCodes.length);
  });

  it('documents only manifest error codes in the authentication guide', () => {
    const codes = [...guide(AUTH_GUIDE).matchAll(/`([A-Z][A-Z0-9_]+)`/g)].flatMap(([, code]) => (code ? [code] : []));
    expect(codes.length).toBeGreaterThan(0);
    for (const code of codes) expect(manifestCodes, code).toContain(code);
  });

  it('documents both error shapes in the agent guide', () => {
    const markdown = guide(AGENT_GUIDE);
    const section = errorsSection(markdown);
    expect(section).not.toBe('');
    expect(markdown.indexOf('## Errors')).toBeGreaterThan(markdown.indexOf('## HTTP API'));
    expect(markdown.indexOf('## Errors')).toBeLessThan(markdown.indexOf('## MCP'));
    for (const term of ['error', 'code', 'correlationId', 'timestamp', 'retrieval', 'generation', 'isError', 'structuredContent']) {
      expect(section, term).toContain(term);
    }
  });

  it('keeps family-internal codes out of the public inventory', () => {
    for (const code of FAMILY_INTERNAL_CODES) expect(manifestCodes, code).not.toContain(code);
  });
});
