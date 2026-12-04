import { textSha256 } from '../../../src/corpora/text-store';
import { readRequestBytes } from '../../../src/http';
import { SourceFeedResponseSchema, type SourceFeedResponse } from '../../../src/routes/source-feed-contract';
import { gazettePageLimit, isOfficialGazetteUrl, type GazetteLanguage, type GazettePage } from '../../../src/web/policy-gazette';
import type { AppEnv } from './env.server';
import { workspaceRetrievalFailure, workspaceStatuteRequest, type WorkspaceRetrievalFailure } from './workspace-statute.server';

type GazetteCheck = { state: 'saved'; page: GazettePage; cursor: string } | { state: 'baselineRequired' } | WorkspaceRetrievalFailure;
const cursorRejected = 'The source feed cursor is no longer valid for this database.';
const cursorSyntax = /^[A-Za-z0-9_-]{1,4096}$/u;

export function workspaceGazetteRequest(env: Parameters<typeof workspaceStatuteRequest>[0] & Pick<AppEnv, 'WORKSPACE_GAZETTE_WATCH'>, workspaceId: string) {
  return env.WORKSPACE_GAZETTE_WATCH === 'on' ? workspaceStatuteRequest(env, workspaceId) : null;
}

export async function checkGazetteLane(request: NonNullable<ReturnType<typeof workspaceGazetteRequest>>, watch: {
  language: GazetteLanguage; term: string; cursor: string | null; baseline: boolean;
}, now = Date.now): Promise<GazetteCheck> {
  try {
    const response = await request('/api/gazette/changes', { language: watch.language, topic: watch.term, limit: gazettePageLimit,
      ...(watch.cursor === null ? {} : { cursor: watch.cursor }) });
    if (response.status === 400 && watch.cursor) {
      const error = await feedJson(response, 64 * 1024);
      if (typeof error === 'object' && error && 'error' in error && error.error === cursorRejected) return { state: 'baselineRequired' };
      return { state: 'unavailable' };
    }
    if (response.status !== 200) return await workspaceRetrievalFailure(response);
    const parsed = SourceFeedResponseSchema.safeParse(await feedJson(response, 1024 * 1024));
    if (!parsed.success) return { state: 'uncertain' };
    const { scope, events, hasMore, nextCursor } = parsed.data;
    const first = summarizePart(scope.editions, 'I');
    const second = summarizePart(scope.editions, 'II');
    if (scope.source !== 'gazette' || scope.language !== watch.language || scope.redistribution !== 'metadata-only' ||
        !first || !second || !cursorSyntax.test(nextCursor) || !validPage(parsed.data, watch.cursor)) return { state: 'uncertain' };
    const shaped = await Promise.all(events.map(event => toEvent(event, watch.language)));
    if (shaped.some(event => event === null)) return { state: 'uncertain' };
    return { state: 'saved', cursor: nextCursor, page: { language: watch.language, term: watch.term,
      baseline: watch.baseline, hasMore, checkedAt: new Date(now()).toISOString(), editions: [first, second],
      events: shaped.filter(event => event !== null), attribution: scope.attribution.slice(0, 350) } };
  } catch {
    return { state: 'uncertain' };
  }
}

function validPage({ events, hasMore, nextCursor, scope }: SourceFeedResponse, prior: string | null) {
  if (events.length > gazettePageLimit || (hasMore && events.length !== gazettePageLimit)) return false;
  if ((events.length > 0 || hasMore) && nextCursor === prior) return false;
  const editions = new Set(scope.editions.map(edition => JSON.stringify([edition.editionId, edition.part, edition.publicationDate])));
  return events.every((event, index) => event.id > (events[index - 1]?.id ?? 0) &&
    editions.has(JSON.stringify([event.editionId, event.part, event.publicationDate])));
}

async function feedJson(response: Response, maxBytes: number): Promise<unknown> {
  const bytes = await readRequestBytes(response, maxBytes, 'The Gazette feed response is missing.');
  return JSON.parse(new TextDecoder('utf-8', { fatal: true, ignoreBOM: false }).decode(bytes));
}

function summarizePart<Part extends 'I' | 'II'>(editions: SourceFeedResponse['scope']['editions'], part: Part) {
  const matches = editions.filter(edition => edition.part === part);
  const latest = matches.map(edition => edition.publicationDate).sort().at(-1);
  return latest ? { part, editionCount: matches.length, latest } : null;
}

async function toEvent(event: SourceFeedResponse['events'][number], language: GazetteLanguage) {
  const { part, matches, citationUrl, publicationDate, observedAt, label, kind, editionId } = event;
  if (!part || !matches || (!matches.before && !matches.after) || !label.trim() || editionId.length > 300 ||
      citationUrl.length > 1500 || !isOfficialGazetteUrl(citationUrl)) return null;
  const identity = JSON.stringify([language, event.recordId, kind, observedAt, citationUrl, label]);
  const eventKey = await textSha256(Uint8Array.from(new TextEncoder().encode(identity)));
  return { eventKey, part, matches, citationUrl, publicationDate, observedAt, label: label.slice(0, 600), kind, editionId };
}
