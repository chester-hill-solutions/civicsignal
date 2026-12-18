import { describe, expect, it, vi } from 'vitest';
import { workspaceStatuteLookup } from '../services/home/app/workspace-statute.server';

const workspace = 'test-policy-workspace';
const fakeKey = 'test-only-statute-key';
const query = { act: 'Canada Health Act', section: '8', language: 'en' } as const;
const result = {
  id: 'acts-en-151510', corpusId: 'statutes-canada', kind: 'statute', language: 'en',
  citationUrl: 'https://laws-lois.justice.gc.ca/en/acts/C-6/section-8.html', body: 'Statute text.',
  extra: { act: 'Canada Health Act', section: '8', citation: 'C-6', inForce: true, status: 'in-force' },
};

async function makeLookup(fetch: (input: RequestInfo | URL) => Promise<Response>, id = workspace) {
  return workspaceStatuteLookup({ CIVICSIGNAL_API: { fetch }, WORKSPACE_STATUTE_LOOKUP_ID: workspace,
    WORKSPACE_STATUTE_LOOKUP_KEY: fakeKey }, id);
}

describe('workspace statute lookup transport', () => {
  it('uses an exact request with a mandatory workspace assertion and leaves the key out of the note reference', async () => {
    const fetch = vi.fn(async (input: RequestInfo | URL) => {
      const request = new Request(input);
      expect(request).toMatchObject({ method: 'GET', redirect: 'manual' });
      expect(request.headers.get('Authorization')).toBe(`Bearer ${fakeKey}`);
      const url = new URL(request.url);
      expect(url).toMatchObject({ origin: 'https://api.civicsignal.chesterhillsolutions.ca', pathname: '/api/statutes' });
      expect(Object.fromEntries(url.searchParams)).toEqual({ ...query, workspace, limit: '1' });
      return Response.json({ items: [result], attribution: 'Justice Laws Website', debug: fakeKey });
    });
    const lookup = await makeLookup(fetch);
    const provision = await lookup?.(query);
    expect(provision).toMatchObject({ state: 'found', provision: { id: result.id, sourceUrl: result.citationUrl }, attribution: 'Justice Laws Website' });
    expect(JSON.stringify(provision)).not.toContain(fakeKey);
    expect(fetch).toHaveBeenCalledTimes(1);
  });

  it('disables the adapter for a different workspace or a missing key', async () => {
    const fetch = vi.fn();
    expect(await makeLookup(fetch, 'a-different-workspace')).toBeNull();
    expect(await workspaceStatuteLookup({ CIVICSIGNAL_API: { fetch }, WORKSPACE_STATUTE_LOOKUP_ID: workspace }, workspace)).toBeNull();
    expect(fetch).not.toHaveBeenCalled();
  });

  it('distinguishes empty results, unavailable service, quota and uncertain metering', async () => {
    const operationId = '505959dc-5a1b-41e0-8256-1574f569c27f';
    const fetch = vi.fn(async () => Response.json({ items: [], attribution: 'Justice Laws Website' }))
      .mockResolvedValueOnce(Response.json({ code: 'USAGE_UNAVAILABLE', uncertain: true, operationId, month: '2026-12' }, { status: 503 }))
      .mockResolvedValueOnce(new Response(null, { status: 503 }))
      .mockResolvedValueOnce(new Response(null, { status: 429 }))
      .mockResolvedValueOnce(Response.redirect('https://unexpected.test'));
    const lookup = await makeLookup(fetch);
    expect(await lookup?.(query)).toEqual({ state: 'uncertain', operationId, month: '2026-12' });
    expect(fetch).toHaveBeenCalledTimes(1);
    expect(await lookup?.(query)).toEqual({ state: 'unavailable' });
    expect(await lookup?.(query)).toEqual({ state: 'quota' });
    expect(await lookup?.(query)).toEqual({ state: 'unavailable' });
    expect(await lookup?.(query)).toEqual({ state: 'empty' });
    expect(fetch).toHaveBeenCalledTimes(5);
  });

  it('does not substitute a provision from the wrong instrument, section or language', async () => {
    const fetch = vi.fn(async () => Response.json({ items: [result], attribution: 'Justice Laws Website' }))
      .mockResolvedValueOnce(Response.json({ items: [{ ...result, language: 'fr' }], attribution: 'Justice Laws Website' }))
      .mockResolvedValueOnce(Response.json({ items: [{ ...result, extra: { ...result.extra, act: 'Another Act' } }], attribution: 'Justice Laws Website' }))
      .mockResolvedValueOnce(Response.json({ items: [{ ...result, extra: { ...result.extra, section: '9' } }], attribution: 'Justice Laws Website' }));
    const lookup = await makeLookup(fetch);
    for (let attempt = 0; attempt < 3; attempt++) expect(await lookup?.(query)).toEqual({ state: 'uncertain' });
  });

  it('never exposes a publisher lookalike or an oversized successful response, with no retry', async () => {
    const fetch = vi.fn(async () => Response.json({ items: [result], attribution: 'Justice Laws Website' }))
      .mockResolvedValueOnce(Response.json({ items: [{ ...result, citationUrl: 'https://laws-lois.justice.gc.ca.example.test/section-8.html' }],
        attribution: 'Untrusted label' }))
      .mockResolvedValueOnce(Response.json({ items: [{ ...result, body: 'a'.repeat(1024 * 1024) }], attribution: 'Justice Laws Website' }));
    const lookup = await makeLookup(fetch);
    expect(await lookup?.(query)).toEqual({ state: 'uncertain' });
    expect(await lookup?.(query)).toEqual({ state: 'uncertain' });
    expect(fetch).toHaveBeenCalledTimes(2);
  });
});
