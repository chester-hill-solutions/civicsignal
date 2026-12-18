import { textSha256 } from '../../../src/corpora/text-store';
import { readRequestBytes } from '../../../src/http';
import { SourceFeedResponseSchema, type SourceFeedResponse } from '../../../src/routes/source-feed-contract';
import { createPolicyFileEventStore, PolicyFileEventsError, StalePolicyFileSourcePageError,
  type CommitPolicyFileSourcePageResult, type PolicyFileEventInput, type PolicyFileEventMatchInput, type PolicyFileEventMatchReasonCode,
  type PolicyFileEventGap, type PolicyFileEventJson, type PolicyFileSourceLane, type PolicyFileSourcePageObservation } from '../../../src/web/policy-file-events.server';
import { gazettePageLimit, isOfficialGazetteUrl, type GazetteLanguage, type GazettePage } from '../../../src/web/policy-gazette';
import { createPolicyGazette } from '../../../src/web/policy-gazette.server';
import type { GateActor } from './gates';
import { resolveRuntimeGate } from './gates.server';
import { workspaceRetrievalFailure, workspaceStatuteRequest, type WorkspaceRetrievalFailure } from './workspace-statute.server';

const cursorRejected = 'The source feed cursor is no longer valid for this database.';
const cursorSyntax = /^[A-Za-z0-9_-]{1,4096}$/u;
const sourceFeedFingerprintV1 = 'source-feed-fingerprint-v1';
// Every watch version gets its own partition; the store's numeric rule version stays fixed within it.
const gazetteRuleVersion = 1;

export type SourceFeedFingerprintV1 = {
  source: SourceFeedResponse['scope']['source'];
  language: SourceFeedResponse['scope']['language'];
  recordId: string;
  kind: SourceFeedResponse['events'][number]['kind'];
  publicationDate: string;
  citationUrl: string;
  editionId: string;
  part?: 'I' | 'II' | undefined;
  label: string;
};

export async function sourceFeedEventKeyV1(fields: SourceFeedFingerprintV1): Promise<string> {
  const identity = JSON.stringify([sourceFeedFingerprintV1, fields.source, fields.language, fields.recordId,
    fields.kind, fields.publicationDate, fields.citationUrl, fields.editionId, fields.part ?? null, fields.label]);
  return textSha256(Uint8Array.from(new TextEncoder().encode(identity)));
}

export type WorkspaceGazetteActor = Pick<GateActor, 'workspaceId' | 'role' | 'canWritePolicy' | 'canManageMembers'>;

/**
 * Resolve the runtime Gazette entitlement and current workspace role together with
 * the required API feature entitlement and workspace credential before any request.
 * Failures close the path: missing settings, denial or missing credentials return null.
 */
export async function workspaceGazetteRequest(env: Parameters<typeof workspaceStatuteRequest>[0],
  actor: WorkspaceGazetteActor) {
  if (!env.APP_AUTH_DB) return null;
  try {
    const gate = await resolveRuntimeGate(env.APP_AUTH_DB, env, actor);
    if (!gate.features['workspace.gazette_watch'].allowed || !gate.features['workspace.file_feed'].allowed) return null;
    return await workspaceStatuteRequest(env, actor.workspaceId);
  } catch {
    return null;
  }
}

type GazetteWatchInput = { language: GazetteLanguage; term: string; cursor: string | null; baseline: boolean };
type GazetteAdapterFailure = ({ state: 'baselineRequired' } | WorkspaceRetrievalFailure) & { gap: PolicyFileEventGap };
type AdaptedGazetteItem = {
  display: GazettePage['events'][number];
  event: PolicyFileEventInput;
  reasonCodes: PolicyFileEventMatchReasonCode[];
  sourceObservations: Array<{ feedSequenceId: number; rawSourceKind: SourceFeedResponse['events'][number]['kind']; sourceObservedAt: string }>;
};
type GazetteAdapterResult =
  | { state: 'saved'; cursor: string; page: GazettePage; items: AdaptedGazetteItem[]; gaps: PolicyFileEventGap[] }
  | GazetteAdapterFailure;

function adapterFailure(state: GazetteAdapterFailure['state'], kind: PolicyFileEventGap['kind'], detail: string): GazetteAdapterFailure {
  return { state, gap: { kind, detail } };
}

export async function checkGazetteLane(request: NonNullable<Awaited<ReturnType<typeof workspaceGazetteRequest>>>, watch: GazetteWatchInput,
  now = Date.now) {
  const firstObservedAt = new Date(now()).toISOString();
  const result = await readGazettePage(request, watch, firstObservedAt, now);
  if (result.state !== 'saved') return { state: result.state } as const;
  return { state: 'saved', cursor: result.cursor, page: result.page } as const;
}

async function readGazettePage(request: NonNullable<Awaited<ReturnType<typeof workspaceGazetteRequest>>>, watch: GazetteWatchInput,
  firstObservedAt: string, now: () => number): Promise<GazetteAdapterResult> {
  try {
    const response = await request('/api/gazette/changes', { language: watch.language, topic: watch.term, limit: gazettePageLimit,
      ...(watch.cursor === null ? {} : { cursor: watch.cursor }) });
    if (response.status === 400 && watch.cursor) {
      let error: unknown;
      try {
        error = await feedJson(response, 64 * 1024);
      } catch {
        return adapterFailure('unavailable', 'fetch-failure', 'The Gazette source feed request failed.');
      }
      if (typeof error === 'object' && error && 'error' in error && error.error === cursorRejected) {
        return adapterFailure('baselineRequired', 'cursor-gap', 'The Gazette source feed rejected its continuation cursor.');
      }
      return adapterFailure('unavailable', 'fetch-failure', 'The Gazette source feed request failed.');
    }
    if (response.status !== 200) {
      return { ...(await workspaceRetrievalFailure(response)), gap: {
        kind: 'fetch-failure', detail: 'The Gazette source feed request failed.',
      } };
    }

    let body: unknown;
    try {
      body = await feedJson(response, 1024 * 1024);
    } catch {
      return adapterFailure('uncertain', 'other', 'The Gazette source feed response could not be parsed.');
    }
    const parsed = SourceFeedResponseSchema.safeParse(body);
    if (!parsed.success) {
      return adapterFailure('uncertain', 'malformed-item', 'The Gazette source feed response did not match its schema.');
    }

    const { scope, events, hasMore, nextCursor } = parsed.data;
    const first = summarizePart(scope.editions, 'I');
    const second = summarizePart(scope.editions, 'II');
    if (scope.source !== 'gazette' || scope.language !== watch.language || scope.redistribution !== 'metadata-only' || !first || !second) {
      return adapterFailure('uncertain', 'other', 'The Gazette source feed scope or metadata was not safely representable.');
    }
    if (!cursorSyntax.test(nextCursor) || !validPage(parsed.data, watch.cursor)) {
      return adapterFailure('uncertain', 'cursor-gap', 'The Gazette source feed page did not preserve a trusted cursor sequence.');
    }

    const adapted = await Promise.all(events.map(event => toEvent(event, scope, firstObservedAt)));
    const represented = adapted.filter((item): item is AdaptedGazetteItem => item !== null);
    const itemGaps = adapted.flatMap((item, index) => item === null ? [{
      kind: 'malformed-item' as const,
      detail: 'A Gazette page item could not be safely represented.',
      ...(events[index]!.recordId.length <= 500 ? { nativeId: events[index]!.recordId } : {}),
    }] : []);
    const coalesced = coalesceRepeatedMetadata(represented);
    const unmatched = coalesced.items.filter(item => item.reasonCodes.length === 0);
    const items = coalesced.items.filter(item => item.reasonCodes.length > 0);
    const unmatchedGaps = unmatched.map(item => ({ kind: 'malformed-item' as const,
      detail: 'A Gazette page item did not match the watched term.', nativeId: item.event.nativeId }));
    const gaps = [...itemGaps, ...coalesced.gaps, ...unmatchedGaps];
    const editions: GazettePage['editions'] = [first, second];
    const page: GazettePage = { language: watch.language, term: watch.term, baseline: watch.baseline, hasMore,
      checkedAt: new Date(now()).toISOString(), editions, events: items.map(item => item.display),
      attribution: scope.attribution.slice(0, 350), gapCount: gaps.length };
    return { state: 'saved', cursor: nextCursor, page, items, gaps };
  } catch {
    return adapterFailure('uncertain', 'fetch-failure', 'The Gazette source feed request failed.');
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

async function toEvent(event: SourceFeedResponse['events'][number], scope: SourceFeedResponse['scope'], firstObservedAt: string)
  : Promise<AdaptedGazetteItem | null> {
  const { part, matches, citationUrl, publicationDate, observedAt, label, kind, editionId, recordId } = event;
  if (!part || !matches || !label.trim() || recordId.length > 500 ||
      editionId.length > 300 || citationUrl.length > 1500 || !isOfficialGazetteUrl(citationUrl)) return null;
  const observedTimezone = observedAt.endsWith('Z') ? 'UTC' : observedAt.match(/([+-]\d{2}:\d{2})$/u)?.[1];
  if (!observedTimezone) return null;

  const language = scope.language;
  const revisionFingerprint = await sourceFeedEventKeyV1({ source: scope.source, language, recordId, kind,
    publicationDate, citationUrl, editionId, part, label });
  // Keep the saved-reference key stable; the durable fingerprint is separate identity.
  const legacyIdentity = JSON.stringify([language, recordId, kind, observedAt, citationUrl, label]);
  const legacyEventKey = await textSha256(Uint8Array.from(new TextEncoder().encode(legacyIdentity)));
  const reasonCodes: PolicyFileEventMatchReasonCode[] = [
    ...(matches.before ? ['watch-term-before' as const] : []),
    ...(matches.after ? ['watch-term-after' as const] : []),
  ];
  const display: GazettePage['events'][number] = {
    eventKey: legacyEventKey, label: label.slice(0, 600), citationUrl, kind, part, editionId,
    publicationDate, observedAt, matches,
  };
  const durable: PolicyFileEventInput = {
    source: scope.source,
    nativeId: recordId,
    language,
    revisionFingerprint,
    eventKind: kind,
    sourceUrl: citationUrl,
    published: { value: publicationDate, precision: 'day', timezone: null },
    event: { value: observedAt, precision: 'instant', timezone: observedTimezone },
    firstObservedAt,
    payload: { label: label.slice(0, 600), editionId, part, publicationDate, citationUrl },
    provenance: { adapter: sourceFeedFingerprintV1, sourceObservations: [
      { feedSequenceId: event.id, rawSourceKind: kind, sourceObservedAt: observedAt },
    ], publisher: scope.publisher, attribution: scope.attribution,
      redistribution: scope.redistribution },
  };
  return { display, event: durable, reasonCodes,
    sourceObservations: [{ feedSequenceId: event.id, rawSourceKind: kind, sourceObservedAt: observedAt }] };
}

function coalesceRepeatedMetadata(items: AdaptedGazetteItem[]) {
  const grouped = new Map<string, AdaptedGazetteItem>();
  const ordered: AdaptedGazetteItem[] = [];
  const gaps: PolicyFileEventGap[] = [];
  const gapIdentities = new Set<string>();
  for (const item of items) {
    const identity = logicalEventKey(item.event);
    const prior = grouped.get(identity);
    if (!prior) {
      grouped.set(identity, item);
      ordered.push(item);
      continue;
    }

    prior.display = { ...prior.display, matches: {
      before: prior.display.matches.before || item.display.matches.before,
      after: prior.display.matches.after || item.display.matches.after,
    } };
    const reasons = new Set([...prior.reasonCodes, ...item.reasonCodes]);
    prior.reasonCodes = [
      ...(reasons.has('watch-term-before') ? ['watch-term-before' as const] : []),
      ...(reasons.has('watch-term-after') ? ['watch-term-after' as const] : []),
    ];
    prior.sourceObservations.push(...item.sourceObservations);
    const provenance = prior.event.provenance as Record<string, PolicyFileEventJson>;
    prior.event = { ...prior.event, provenance: { ...provenance, sourceObservations: prior.sourceObservations } };
    if (!gapIdentities.has(identity)) {
      gapIdentities.add(identity);
      gaps.push({ kind: 'other', detail: 'Revision detail unavailable for repeated metadata identity.', nativeId: prior.event.nativeId });
    }
  }
  return { items: ordered, gaps };
}

type GazetteManualActor = { userId: string; workspaceId: string; fileId: string; language: GazetteLanguage; version: string };
type GazetteManualResult = WorkspaceRetrievalFailure | { state: 'pageSaved' | 'baselineRequired' | 'busy' | 'stale' | 'unrecorded' };

/** Use the semantic rule revision for match identity, never the rotating watch/cursor generation. */
export function gazetteLiveMatchesForCriteria(actor: Pick<GazetteManualActor, 'workspaceId' | 'fileId'>,
  criteriaRevisionId: string, items: Array<Pick<AdaptedGazetteItem, 'event' | 'reasonCodes'>>): PolicyFileEventMatchInput[] {
  return items.map(({ event, reasonCodes }) => ({
    workspaceId: actor.workspaceId,
    fileId: actor.fileId,
    source: event.source,
    nativeId: event.nativeId,
    language: event.language,
    revisionFingerprint: event.revisionFingerprint,
    eventKind: event.eventKind,
    ruleRevisionId: criteriaRevisionId,
    reasonCodes,
    origin: 'live',
  }));
}

/** One manually requested source page. Durable cursor authority is independent of the legacy display-page cache. */
export async function runGazetteManualCheck(database: D1Database, gazette: ReturnType<typeof createPolicyGazette>,
  actor: GazetteManualActor, request: Awaited<ReturnType<typeof workspaceGazetteRequest>>, now = Date.now): Promise<GazetteManualResult> {
  if (!request) return { state: 'unavailable' };
  const acquired = await gazette.acquire(actor, now());
  if (!acquired) return { state: 'busy' };
  const displayLease = { ...actor, leaseId: acquired.leaseId };
  try {
    if (!acquired.criteriaRevisionId) return { state: 'unrecorded' };
    const sourceLane: PolicyFileSourceLane = { workspaceId: actor.workspaceId, fileId: actor.fileId,
      // The feed query omits `part`, so this opaque query-version partition covers both Gazette parts.
      source: 'gazette', language: actor.language, partition: `both:${actor.version}` };
    const store = createPolicyFileEventStore(database);
    const laneState = await store.readSourceLane(sourceLane);
    const cursorStart = laneState?.cursor ?? null;
    const startedAtMs = now();
    const durableLease = await store.reserveSourcePage({ ...sourceLane, expectedCursor: cursorStart,
      expectedLaneVersion: laneState?.laneVersion ?? 0, ruleVersion: gazetteRuleVersion,
      authorizedUserId: actor.userId, now: startedAtMs });
    if (!durableLease) return { state: 'busy' };

    const runId = crypto.randomUUID();
    const pageId = crypto.randomUUID();
    const startedAt = new Date(startedAtMs).toISOString();
    const baseline = cursorStart === null || acquired.baseline;
    const result = await readGazettePage(request, { language: actor.language, term: acquired.term,
      cursor: cursorStart, baseline }, startedAt, now);
    const endedAt = new Date(Math.max(startedAtMs, now())).toISOString();

    if (result.state !== 'saved') {
      const observation = sourceObservation(runId, pageId, cursorStart, cursorStart, startedAt, endedAt,
        'failed', [result.gap]);
      try {
        await store.commitSourcePage({ lease: durableLease, nextCursor: cursorStart, events: [], matches: [],
          observation, now: now() });
      } catch (error) {
        return commitFailureResult(error);
      }
      return { state: result.state, ...('operationId' in result ? { operationId: result.operationId } : {}),
        ...('month' in result ? { month: result.month } : {}) } as GazetteManualResult;
    }

    const events = result.items.map(item => item.event);
    const matches = gazetteLiveMatchesForCriteria(actor, acquired.criteriaRevisionId, result.items);
    const observation = sourceObservation(runId, pageId, cursorStart, result.cursor, startedAt, endedAt,
      result.gaps.length ? 'partial' : 'success', result.gaps);
    let committed: CommitPolicyFileSourcePageResult;
    try {
      committed = await store.commitSourcePage({ lease: durableLease, nextCursor: result.cursor, events, matches,
        observation, now: now() });
    } catch (error) {
      return commitFailureResult(error);
    }

    const page = pageWithDurablePositions(result.page, result.items, committed.positions);
    const saved = await gazette.finish(displayLease, result.cursor, page).catch(() => false);
    if (!saved) return { state: 'unrecorded' };
    return { state: result.gaps.length > 0 ? 'uncertain' : 'pageSaved' };
  } finally {
    await gazette.release(displayLease).catch(() => {});
  }
}

function logicalEventKey(event: Pick<PolicyFileEventInput,
  'source' | 'nativeId' | 'language' | 'revisionFingerprint' | 'eventKind'>) {
  return JSON.stringify([event.source, event.nativeId, event.language, event.revisionFingerprint, event.eventKind]);
}

function pageWithDurablePositions(page: GazettePage, items: AdaptedGazetteItem[],
  positions: CommitPolicyFileSourcePageResult['positions']): GazettePage {
  const positionsByIdentity = new Map(positions.map(item => [logicalEventKey(item), item.position]));
  return { ...page, events: items.map(({ display, event }) => {
    const position = positionsByIdentity.get(logicalEventKey(event));
    if (position === undefined) throw new Error('Committed Gazette event has no durable position.');
    return { ...display, durableIdentity: { position } };
  }) };
}

function sourceObservation(runId: string, pageId: string, cursorStart: string | null, cursorEnd: string | null,
  startedAt: string, endedAt: string, outcome: PolicyFileSourcePageObservation['outcome'], knownGaps: PolicyFileEventGap[])
  : PolicyFileSourcePageObservation {
  return { runId, pageId, cursorStart, cursorEnd, startedAt, endedAt, outcome, coverageThrough: null,
    knownGaps, officialHeadEvidence: null, runComplete: false };
}

function commitFailureResult(error: unknown): GazetteManualResult {
  if (error instanceof StalePolicyFileSourcePageError || (error instanceof PolicyFileEventsError && error.status === 409)) {
    return { state: 'stale' };
  }
  return { state: 'uncertain' };
}
