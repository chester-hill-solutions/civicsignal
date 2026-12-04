import { describe, expect, it, vi } from 'vitest';
import { checkGazetteLane, workspaceGazetteRequest } from '../services/home/app/workspace-gazette.server';

const watch = { language: 'fr' as const, term: 'du dindon', cursor: 'PreviousCursor', baseline: false };
const source = 'https://gazette.gc.ca/rp-pr/p2/2026/2026-04-22/html/sor-dors65-fra.html';
const observed = '2026-12-03T18:00:00Z';
const scope = { source: 'gazette', language: 'fr', publisher: 'Government of Canada', redistribution: 'metadata-only',
  attribution: 'Source: Canada Gazette, Government of Canada.', editions: [
    { editionId: 'i', part: 'I', publicationDate: '2026-04-18', observedAt: observed },
    { editionId: 'ii', part: 'II', publicationDate: '2026-04-22', observedAt: observed },
  ] };
const correction = { id: 12, part: 'II', kind: 'corrected', recordId: 'record', editionId: 'ii', label: 'Règlement modifié',
  publicationDate: '2026-04-22', observedAt: observed, citationUrl: source, matches: { before: true, after: false } };

function requestFor(fetch: (input: RequestInfo | URL) => Promise<Response>) {
  const env = { CIVICSIGNAL_API: { fetch }, WORKSPACE_STATUTE_LOOKUP_ID: 'test-workspace',
    WORKSPACE_STATUTE_LOOKUP_KEY: 'test-key', WORKSPACE_GAZETTE_WATCH: 'on' };
  expect(workspaceGazetteRequest({ ...env, WORKSPACE_GAZETTE_WATCH: undefined }, 'test-workspace')).toBeNull();
  expect(workspaceGazetteRequest(env, 'other-workspace')).toBeNull();
  const request = workspaceGazetteRequest(env, 'test-workspace');
  if (!request) throw new Error('Gazette fixtures need their local service binding.');
  return request;
}

describe('workspace Gazette lane', () => {
  it('makes one scoped request and retains a correction that stopped matching and both covered parts', async () => {
    const fetch = vi.fn(async (input: RequestInfo | URL) => {
      const url = new URL(new Request(input).url);
      expect(url.pathname).toBe('/api/gazette/changes');
      expect(Object.fromEntries(url.searchParams)).toEqual({ language: 'fr', topic: watch.term, cursor: watch.cursor, limit: '20', workspace: 'test-workspace' });
      return Response.json({ scope, events: [correction], hasMore: false, nextCursor: 'NextCursor' });
    });
    expect(await checkGazetteLane(requestFor(fetch), watch)).toMatchObject({ state: 'saved', cursor: 'NextCursor', page: {
      baseline: false, editions: [{ part: 'I', editionCount: 1 }, { part: 'II', editionCount: 1 }],
      events: [expect.objectContaining({ kind: 'corrected', citationUrl: source, matches: { before: true, after: false } })],
    } });
    expect(fetch).toHaveBeenCalledTimes(1);
  });

  it('keeps a rebuilt journal distinct and rejects unverified links or mismatched editions without advancing', async () => {
    const fetch = vi.fn<(_input: RequestInfo | URL) => Promise<Response>>()
      .mockResolvedValueOnce(Response.json({ error: 'The source feed cursor is no longer valid for this database.' }, { status: 400 }))
      .mockResolvedValueOnce(Response.json({ scope, events: [{ ...correction, citationUrl: 'https://other.example/' }], hasMore: false, nextCursor: 'NextCursor' }))
      .mockResolvedValueOnce(Response.json({ scope, events: [{ ...correction, editionId: 'unknown' }], hasMore: false, nextCursor: 'NextCursor' }))
      .mockResolvedValueOnce(Response.json({ scope, events: [], hasMore: false, nextCursor: watch.cursor }));
    const request = requestFor(fetch);
    expect(await checkGazetteLane(request, watch)).toEqual({ state: 'baselineRequired' });
    expect(await checkGazetteLane(request, watch)).toEqual({ state: 'uncertain' });
    expect(await checkGazetteLane(request, watch)).toEqual({ state: 'uncertain' });
    expect(await checkGazetteLane(request, watch)).toMatchObject({ state: 'saved', page: { baseline: false, events: [] } });
    expect(fetch).toHaveBeenCalledTimes(4);
  });
});
