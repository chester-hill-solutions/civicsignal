import {
  createPolicyFileEventStore,
  PolicyFileEventsError,
  type PolicyFileEventPage,
  type PolicyFileEventPageCursor,
  type PolicyFileEventSnapshot,
} from '../../../src/web/policy-file-events.server';

export const POLICY_FILE_HISTORY_PAGE_SIZE = 50;

export type PolicyFileHistoryActor = { userId: string; workspaceId: string; fileId: string };

export type PolicyFileHistoryPageLoad =
  | { state: 'ready'; page: PolicyFileEventPage; cursor: PolicyFileEventPageCursor | null }
  | { state: 'invalid-cursor' | 'unavailable'; page: null; cursor: null };

export type PolicyFileHistoryReadResult =
  | { state: 'success'; insertedCount: number; positionCount: number }
  | { state: 'invalid' | 'stale' | 'unavailable' };

function invalidHistoryInput(): never {
  throw new PolicyFileEventsError(400, 'Invalid displayed history page.');
}

function emptyHistoryFilters(value: unknown): value is Record<string, never> {
  return value !== null && typeof value === 'object' && !Array.isArray(value) && Object.keys(value).length === 0;
}

function parseHistoryCursor(searchParams: URLSearchParams, actor: Pick<PolicyFileHistoryActor, 'workspaceId' | 'fileId'>): PolicyFileEventPageCursor | null {
  const values = searchParams.getAll('historyCursor');
  if (values.length === 0) return null;
  if (values.length !== 1 || values[0]!.length > 4000) invalidHistoryInput();
  let value: unknown;
  try { value = JSON.parse(values[0]!); } catch { return invalidHistoryInput(); }
  if (!value || typeof value !== 'object' || Array.isArray(value)) invalidHistoryInput();
  const cursor = value as Record<string, unknown>;
  const keys = Object.keys(cursor).sort().join(',');
  if (keys !== 'afterPosition,fileId,filterKey,filters,highWater,matchHighWater,workspaceId'
    || cursor.workspaceId !== actor.workspaceId || cursor.fileId !== actor.fileId
    || !Number.isSafeInteger(cursor.highWater) || Number(cursor.highWater) < 0
    || !Number.isSafeInteger(cursor.matchHighWater) || Number(cursor.matchHighWater) < 0
    || !Number.isSafeInteger(cursor.afterPosition) || Number(cursor.afterPosition) < 1
    || typeof cursor.filterKey !== 'string' || cursor.filterKey.length === 0
    || !emptyHistoryFilters(cursor.filters)) invalidHistoryInput();
  return cursor as unknown as PolicyFileEventPageCursor;
}

function parseHistorySnapshot(form: FormData, actor: PolicyFileHistoryActor): PolicyFileEventSnapshot {
  const values = form.getAll('snapshot');
  if (values.length !== 1 || typeof values[0] !== 'string' || values[0].length > 4000) invalidHistoryInput();
  let value: unknown;
  try { value = JSON.parse(values[0]); } catch { return invalidHistoryInput(); }
  if (!value || typeof value !== 'object' || Array.isArray(value)) invalidHistoryInput();
  const snapshot = value as Record<string, unknown>;
  const keys = Object.keys(snapshot).sort().join(',');
  if (keys !== 'fileId,filterKey,filters,highWater,matchHighWater,workspaceId'
    || snapshot.workspaceId !== actor.workspaceId || snapshot.fileId !== actor.fileId
    || !Number.isSafeInteger(snapshot.highWater) || Number(snapshot.highWater) < 0
    || !Number.isSafeInteger(snapshot.matchHighWater) || Number(snapshot.matchHighWater) < 0
    || typeof snapshot.filterKey !== 'string' || snapshot.filterKey.length === 0
    || !emptyHistoryFilters(snapshot.filters)) invalidHistoryInput();
  return snapshot as unknown as PolicyFileEventSnapshot;
}

function sameHistorySnapshot(left: PolicyFileEventSnapshot, right: PolicyFileEventSnapshot) {
  return left.workspaceId === right.workspaceId && left.fileId === right.fileId
    && left.highWater === right.highWater && left.matchHighWater === right.matchHighWater
    && left.filterKey === right.filterKey
    && emptyHistoryFilters(left.filters) && emptyHistoryFilters(right.filters);
}

function parseHistoryPagePositions(form: FormData) {
  const rawPositions = form.getAll('position');
  const rawEventIds = form.getAll('eventId');
  if (rawPositions.length === 0 || rawPositions.length > POLICY_FILE_HISTORY_PAGE_SIZE
    || rawPositions.length !== rawEventIds.length) invalidHistoryInput();
  const positions: number[] = [];
  const eventIds: string[] = [];
  for (let index = 0; index < rawPositions.length; index += 1) {
    const rawPosition = rawPositions[index];
    const eventId = rawEventIds[index];
    if (typeof rawPosition !== 'string' || !/^\d+$/u.test(rawPosition)
      || typeof eventId !== 'string' || eventId.length === 0 || eventId.length > 200) invalidHistoryInput();
    const position = Number(rawPosition);
    if (!Number.isSafeInteger(position) || position < 1 || positions.includes(position) || eventIds.includes(eventId)) {
      invalidHistoryInput();
    }
    positions.push(position);
    eventIds.push(eventId);
  }
  return { positions, eventIds };
}

export async function listPolicyFileHistoryPage(
  database: D1Database,
  actor: PolicyFileHistoryActor,
  searchParams: URLSearchParams,
): Promise<PolicyFileHistoryPageLoad> {
  try {
    const cursor = parseHistoryCursor(searchParams, actor);
    const page = await createPolicyFileEventStore(database).listPage({ ...actor,
      limit: POLICY_FILE_HISTORY_PAGE_SIZE, filters: {}, cursor: cursor ?? undefined });
    return { state: 'ready', page, cursor };
  } catch (error) {
    if (error instanceof PolicyFileEventsError) {
      if (error.status === 404) throw error;
      if (error.status === 400) return { state: 'invalid-cursor', page: null, cursor: null };
    }
    return { state: 'unavailable', page: null, cursor: null };
  }
}

export async function markPolicyFileHistoryPageRead(
  database: D1Database,
  actor: PolicyFileHistoryActor,
  url: URL,
  form: FormData,
): Promise<PolicyFileHistoryReadResult> {
  try {
    const snapshot = parseHistorySnapshot(form, actor);
    const afterValues = form.getAll('pageAfterPosition');
    if (afterValues.length !== 1 || typeof afterValues[0] !== 'string' || !/^\d+$/u.test(afterValues[0])) {
      invalidHistoryInput();
    }
    const pageAfterPosition = Number(afterValues[0]);
    if (!Number.isSafeInteger(pageAfterPosition) || pageAfterPosition < 1) invalidHistoryInput();

    const routeCursor = parseHistoryCursor(url.searchParams, actor);
    if (routeCursor) {
      const { afterPosition: _afterPosition, ...cursorSnapshot } = routeCursor;
      if (!sameHistorySnapshot(snapshot, cursorSnapshot) || routeCursor.afterPosition !== pageAfterPosition) invalidHistoryInput();
    } else if (snapshot.highWater >= Number.MAX_SAFE_INTEGER || pageAfterPosition !== snapshot.highWater + 1) {
      invalidHistoryInput();
    }

    const { positions, eventIds } = parseHistoryPagePositions(form);
    const store = createPolicyFileEventStore(database);
    const page = await store.listPage({ ...actor, limit: POLICY_FILE_HISTORY_PAGE_SIZE, filters: {},
      cursor: { ...snapshot, afterPosition: pageAfterPosition } });
    if (!sameHistorySnapshot(snapshot, page.snapshot) || page.events.length !== positions.length
      || page.events.some((event, index) => event.position !== positions[index] || event.eventId !== eventIds[index])) {
      invalidHistoryInput();
    }
    const result = await store.markRead({ userId: actor.userId, snapshot: page.snapshot, positions });
    return { state: 'success', insertedCount: result.insertedCount, positionCount: result.positions.length };
  } catch (error) {
    if (error instanceof PolicyFileEventsError) {
      if (error.status === 404) throw error;
      return { state: error.status === 409 ? 'stale' : 'invalid' };
    }
    return { state: 'unavailable' };
  }
}
