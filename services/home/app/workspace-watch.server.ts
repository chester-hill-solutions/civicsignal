import { readRequestBytes } from '../../../src/http';
import { isOfficialStatutesUrl } from '../../../src/web/policy-evidence.server';
import { sameWatchScope, watchChangeResponse, watchCheckLimit, type SavedWatchCheck } from '../../../src/web/policy-watch';
import { workspaceRetrievalFailure, type WorkspaceRetrievalFailure, workspaceStatuteRequest } from './workspace-statute.server';

type WatchResult = { state: 'complete'; check: SavedWatchCheck } | { state: 'partial'; check: SavedWatchCheck } | WorkspaceRetrievalFailure;

export async function checkWatchedProvision(request: NonNullable<Awaited<ReturnType<typeof workspaceStatuteRequest>>>,
  scope: SavedWatchCheck['scope'], window: SavedWatchCheck['recordedWindow'], now = Date.now): Promise<WatchResult> {
  try {
    const response = await request('/api/changes', { ...scope, recordedSince: window.since, recordedUntil: window.until, limit: watchCheckLimit });
    if (response.status !== 200) return await workspaceRetrievalFailure(response);
    const bytes = await readRequestBytes(response, 128 * 1024, 'The change feed is missing.');
    const parsed = watchChangeResponse.safeParse(JSON.parse(new TextDecoder('utf-8', { fatal: true, ignoreBOM: false }).decode(bytes)));
    if (!parsed.success || !sameWatchScope(parsed.data.scope, scope)) return { state: 'uncertain' };
    const { recordedWindow, coverage, items, hasMore, count } = parsed.data;
    if (recordedWindow.since !== window.since || recordedWindow.until !== window.until || items.length !== count ||
        (hasMore && count !== watchCheckLimit) || !validEvents(items, scope.sourceId, window)) return { state: 'uncertain' };

    return { state: hasMore ? 'partial' : 'complete', check: { scope, coverage, recordedWindow,
      items: items.map(item => ({ ...item, sourceUrl: item.sourceUrl && isOfficialStatutesUrl(item.sourceUrl) ? item.sourceUrl : null })),
      checkedAt: new Date(now()).toISOString() } };
  } catch {
    return { state: 'uncertain' };
  }
}

function validEvents(items: SavedWatchCheck['items'], sourceId: string, window: SavedWatchCheck['recordedWindow']) {
  const since = Date.parse(window.since);
  const until = Date.parse(window.until);
  return items.every((item, index) => {
    const recorded = Date.parse(item.recordedAt);
    return item.rowId === sourceId && item.id > (items[index - 1]?.id ?? 0) && recorded >= since && recorded <= until;
  });
}
