import { allowedPolicyFileMember, createPolicyFiles, PolicyFileError } from './policy-files.server';
import type { ResolvedWorkspace } from './workspace-access.server';
import { gazetteLanguages, gazettePage, gazetteTermsForm, isOfficialGazetteUrl, type GazetteLanguage, type GazettePage, type GazetteReference, type GazetteWatch } from './policy-gazette';
import { createPolicyFileCriteria } from './policy-criteria.server';
import { legacyMetadataFingerprintV1, type PolicyEvidenceReference } from './policy-source-evidence';
import { policyBriefFingerprint, policyBriefSourceKey } from './policy-brief';
import {
  attestedGazetteReferenceCandidate, attestedReferenceInput, hasExactSavedGazetteReference,
} from './policy-brief-corrections.server';

type FileActor = { userId: string; workspaceId: string; fileId: string };
type LaneActor = FileActor & { language: GazetteLanguage; version: string };
type LaneRow = Omit<GazetteWatch, 'page'> & { latestPage: string | null; criteriaRevisionId: string | null };
type SavedSourceEvent = { position: number; nativeId: string; metadataFingerprint: string; eventKind: GazetteReference['gazette']['kind'] };
export type SavedGazetteReference = GazetteReference & Pick<PolicyEvidenceReference,
  'source' | 'revisionId' | 'revisionBasis' | 'officialUrl' | 'excerpt' | 'anchors'> & { sourceEvent?: SavedSourceEvent };
export type TypedGazetteReference = PolicyEvidenceReference & { gazette: GazetteReference['gazette']; sourceEvent?: SavedSourceEvent };
type ReferenceRow = {
  sourceId: string; language: GazetteLanguage; citation: string; sourceUrl: string;
  part: GazetteReference['gazette']['part']; kind: GazetteReference['gazette']['kind'];
  publicationDate: string; observedAt: string;
  sourceEventPosition: number | null; sourceEventNativeId: string | null;
  sourceEventMetadataFingerprint: string | null; sourceEventKind: string | null;
};
type Lease = LaneActor & { leaseId: string };
const readable = allowedPolicyFileMember('workspace.read');
const writable = `${readable} AND ${allowedPolicyFileMember('workspace.policy.write')}`;
const actorArgs = ({ workspaceId, userId, fileId }: FileActor) => [workspaceId, userId, fileId] as const;

function metadataPayloadMatches(raw: string, event: GazettePage['events'][number]) {
  try {
    const payload = JSON.parse(raw) as Record<string, unknown>;
    const keys = Object.keys(payload).sort();
    return keys.length === 5 && keys.join(',') === 'citationUrl,editionId,label,part,publicationDate'
      && payload.label === event.label && payload.editionId === event.editionId && payload.part === event.part
      && payload.publicationDate === event.publicationDate && payload.citationUrl === event.citationUrl;
  } catch {
    return false;
  }
}

// Re-observation time is display provenance; only the source-feed v1 metadata binds this position.
function durableEventMatches(row: DurableGazetteEvent | null, event: GazettePage['events'][number], language: GazetteLanguage) {
  return Boolean(row && row.source === 'gazette' && row.language === language && row.eventKind === event.kind
    && row.sourceUrl === event.citationUrl && row.publishedAt === event.publicationDate && row.publishedPrecision === 'day'
    && /^[a-f0-9]{64}$/u.test(row.metadataFingerprint) && row.nativeId.trim().length > 0
    && metadataPayloadMatches(row.payloadJson, event));
}

type DurableGazetteEvent = {
  position: number; source: string; nativeId: string; language: string; metadataFingerprint: string; eventKind: string;
  sourceUrl: string | null; publishedAt: string | null; publishedPrecision: string | null;
  payloadJson: string;
};

function readPage(raw: string | null, row: Pick<LaneRow, 'term' | 'language'>) {
  if (!raw) return null;
  try {
    const result = gazettePage.safeParse(JSON.parse(raw));
    return result.success && result.data.language === row.language && result.data.term === row.term ? result.data : null;
  } catch {
    return null;
  }
}

export function createPolicyGazette(database: D1Database) {
  const files = createPolicyFiles(database);

  async function references(actor: FileActor, eventKeys?: readonly string[]): Promise<SavedGazetteReference[]> {
    const rows = await database.prepare(`SELECT reference.event_key AS sourceId, reference.language,
        reference.label AS citation, reference.source_url AS sourceUrl, reference.part, reference.kind,
        reference.publication_date AS publicationDate, reference.observed_at AS observedAt,
        event.position AS sourceEventPosition, event.native_id AS sourceEventNativeId,
        event.revision_fingerprint AS sourceEventMetadataFingerprint, event.event_kind AS sourceEventKind
      FROM policy_file_gazette_reference AS reference
      LEFT JOIN policy_file_gazette_reference_event_link AS link
        ON link.workspace_id = reference.workspace_id AND link.file_id = reference.file_id AND link.event_key = reference.event_key
      LEFT JOIN policy_file_event AS event
        ON event.workspace_id = link.workspace_id AND event.file_id = link.file_id AND event.position = link.position
          AND event.source = 'gazette'
      WHERE reference.workspace_id = ?1 AND reference.file_id = ?3 AND ${readable}
      ${eventKeys ? 'AND reference.event_key IN (SELECT value FROM json_each(?4))' : ''}
      ORDER BY reference.saved_at DESC, reference.event_key`).bind(...actorArgs(actor), ...(eventKeys ? [JSON.stringify(eventKeys)] : [])).all<ReferenceRow>();
    return Promise.all(rows.results.map(async ({ part, kind, publicationDate, observedAt, sourceEventPosition,
      sourceEventNativeId, sourceEventMetadataFingerprint, sourceEventKind, ...source }) => {
      const sourceEvent: SavedSourceEvent | undefined = sourceEventPosition !== null && sourceEventNativeId !== null && sourceEventMetadataFingerprint !== null
        && (sourceEventKind === 'added' || sourceEventKind === 'corrected' || sourceEventKind === 'removed')
        ? { position: sourceEventPosition, nativeId: sourceEventNativeId,
          metadataFingerprint: sourceEventMetadataFingerprint, eventKind: sourceEventKind } : undefined;
      const revisionId = sourceEvent?.metadataFingerprint ?? await legacyMetadataFingerprintV1('gazette', {
        sourceId: source.sourceId, language: source.language, citation: source.citation,
        officialUrl: source.sourceUrl, part, kind, publicationDate,
      });
      return { ...source, source: 'gazette' as const, revisionId,
        revisionBasis: sourceEvent ? 'source-feed-metadata-fingerprint-v1' as const
          : 'legacy-opaque-gazette-key-metadata-fingerprint-v1' as const,
        officialUrl: source.sourceUrl, excerpt: null, anchors: null,
        gazette: { part, kind, publicationDate, observedAt }, ...(sourceEvent ? { sourceEvent } : {}) };
    }));
  }

  /**
   * Typed brief projection. Keep the existing event_key-based `references`
   * shape for feed compatibility; linked rows here use the durable event's
   * native ID and v1 fingerprint, while opaque legacy rows stay unlinked.
   */
  async function typedReferences(actor: FileActor): Promise<TypedGazetteReference[]> {
    const saved = await references(actor);
    return saved.map(reference => ({ ...reference,
      sourceId: reference.sourceEvent?.nativeId ?? reference.sourceId,
      title: reference.citation, kind: reference.gazette.kind, sourceDate: reference.gazette.publicationDate,
      metadata: { part: reference.gazette.part, kind: reference.gazette.kind,
        publicationDate: reference.gazette.publicationDate },
    }));
  }

  async function read(actor: FileActor, resolved?: ResolvedWorkspace) {
    const record = await files.readFile(actor, resolved);
    const [lanes, saved] = await Promise.all([
      database.prepare(`SELECT language, term, version, page_id AS pageId, latest_page AS latestPage,
          criteria_revision_id AS criteriaRevisionId
        FROM policy_file_gazette_watch WHERE workspace_id = ?1 AND file_id = ?3 AND ${readable}
        ORDER BY language`).bind(...actorArgs(actor)).all<LaneRow>(), references(actor),
    ]);
    const watches = lanes.results.map(({ latestPage, ...row }) => ({ ...row, page: readPage(latestPage, row) }));
    const savedKeys = new Set(saved.map(source => source.sourceId));
    const linkedPositions = new Set(saved.flatMap(source => source.sourceEvent ? [source.sourceEvent.position] : []));
    // Keep saved legacy keys while also marking the current observation's key for a linked position.
    for (const watch of watches) {
      for (const event of watch.page?.events ?? []) {
        if (event.durableIdentity && linkedPositions.has(event.durableIdentity.position)) savedKeys.add(event.eventKey);
      }
    }
    return { ...record, watches, savedKeys: [...savedKeys] };
  }

  async function saveTerms(actor: FileActor, terms: Partial<Record<GazetteLanguage, string>>) {
    await files.requireLookupAccess(actor);
    const parsed = gazetteTermsForm.safeParse({ termEn: terms.en ?? '', termFr: terms.fr ?? '' });
    if (!parsed.success) throw new PolicyFileError('invalid');
    await createPolicyFileCriteria(database).saveGazetteTerms(actor,
      { en: parsed.data.termEn, fr: parsed.data.termFr });
  }

  async function acquire(actor: LaneActor, now: number) {
    await files.requireLookupAccess(actor);
    const leaseId = crypto.randomUUID();
    const lane = await database.prepare(`UPDATE policy_file_gazette_watch SET lease_id = ?7, lease_until = ?8
      WHERE workspace_id = ?1 AND file_id = ?3 AND language = ?4 AND version = ?5
        AND (lease_until IS NULL OR lease_until <= ?6) AND ${writable}
      RETURNING term, cursor, latest_page AS latestPage, criteria_revision_id AS criteriaRevisionId`)
      .bind(...actorArgs(actor), actor.language, actor.version, now, leaseId, now + 60_000)
      .first<{ term: string; cursor: string | null; latestPage: string | null; criteriaRevisionId: string | null }>();
    if (!lane) return null;
    const previous = readPage(lane.latestPage, { term: lane.term, language: actor.language });
    return { leaseId, term: lane.term, cursor: lane.cursor, criteriaRevisionId: lane.criteriaRevisionId,
      baseline: lane.cursor === null || Boolean(previous?.baseline && previous.hasMore),
      needsBaseline: lane.cursor !== null && !previous };
  }

  async function finish(actor: Lease, cursor: string, page: GazettePage) {
    const result = await database.prepare(`UPDATE policy_file_gazette_watch
      SET cursor = ?7, page_id = ?6, latest_page = ?8, lease_id = NULL, lease_until = NULL
      WHERE workspace_id = ?1 AND file_id = ?3 AND language = ?4 AND version = ?5 AND lease_id = ?6 AND ${writable}`)
      .bind(...actorArgs(actor), actor.language, actor.version, actor.leaseId, cursor, JSON.stringify(page)).run();
    return result.meta.changes > 0;
  }

  async function release(actor: Lease) {
    // Only the server-created lease can release itself, including after the writer is demoted.
    await database.prepare(`UPDATE policy_file_gazette_watch SET lease_id = NULL, lease_until = NULL
      WHERE workspace_id = ?1 AND file_id = ?2 AND language = ?3 AND version = ?4 AND lease_id = ?5`)
      .bind(actor.workspaceId, actor.fileId, actor.language, actor.version, actor.leaseId).run();
  }

  async function reset(actor: LaneActor, now: number) {
    await files.requireLookupAccess(actor);
    const result = await database.prepare(`UPDATE policy_file_gazette_watch SET version = ?6,
        cursor = NULL, page_id = NULL, latest_page = NULL, lease_id = NULL, lease_until = NULL
      WHERE workspace_id = ?1 AND file_id = ?3 AND language = ?4 AND version = ?5
        AND (lease_until IS NULL OR lease_until <= ?7) AND ${writable}`)
      .bind(...actorArgs(actor), actor.language, actor.version, crypto.randomUUID(), now).run();
    return result.meta.changes > 0;
  }

  async function saveReference(actor: LaneActor & { pageId: string; eventKey: string }) {
    await files.requireLookupAccess(actor);
    const lane = await database.prepare(`SELECT term, latest_page AS latestPage FROM policy_file_gazette_watch
      WHERE workspace_id = ?1 AND file_id = ?3 AND language = ?4 AND version = ?5 AND page_id = ?6 AND ${writable}`)
      .bind(...actorArgs(actor), actor.language, actor.version, actor.pageId)
      .first<{ term: string; latestPage: string | null }>();
    const event = lane && readPage(lane.latestPage, { term: lane.term, language: actor.language })?.events
      .find(item => item.eventKey === actor.eventKey);
    if (!event) throw new PolicyFileError('already-submitted');

    const durablePosition = event.durableIdentity?.position;
    if (durablePosition === undefined) throw new PolicyFileError('invalid');

    const durable = await database.prepare(`SELECT position, source, native_id AS nativeId, language,
        revision_fingerprint AS metadataFingerprint, event_kind AS eventKind, source_url AS sourceUrl,
        published_at AS publishedAt, published_precision AS publishedPrecision, payload_json AS payloadJson
      FROM policy_file_event WHERE workspace_id = ?1 AND file_id = ?3 AND position = ?4 AND ${writable}`)
      .bind(...actorArgs(actor), durablePosition).first<DurableGazetteEvent>();
    if (!lane.latestPage || !durableEventMatches(durable, event, actor.language)) {
      throw new PolicyFileError('already-submitted');
    }

    // Keep observedAt as the first saved reference's display timestamp, never as v1 identity.
    const bindings = [...actorArgs(actor), actor.language, actor.version, actor.pageId, event.eventKey,
      event.label, event.citationUrl, event.part, event.kind, event.publicationDate, event.observedAt,
      durablePosition, lane.latestPage, event.editionId] as const;
    const checks = `event.source = 'gazette' AND event.language = ?4 AND event.event_kind = ?11
      AND event.source_url = ?9 AND event.published_at = ?12 AND event.published_precision = 'day'
      AND json_extract(event.payload_json, '$.label') = ?8
      AND json_extract(event.payload_json, '$.editionId') = ?16
      AND json_extract(event.payload_json, '$.part') = ?10
      AND json_extract(event.payload_json, '$.publicationDate') = ?12
      AND json_extract(event.payload_json, '$.citationUrl') = ?9`;
    await database.batch([
      database.prepare(`INSERT INTO policy_file_gazette_reference(
          workspace_id,file_id,event_key,language,label,source_url,part,kind,publication_date,observed_at)
        SELECT lane.workspace_id,lane.file_id,?7,lane.language,?8,?9,?10,?11,?12,?13
        FROM policy_file_gazette_watch AS lane
        JOIN policy_file_event AS event ON event.workspace_id=lane.workspace_id AND event.file_id=lane.file_id
          AND event.position=?14
        WHERE lane.workspace_id=?1 AND lane.file_id=?3 AND lane.language=?4 AND lane.version=?5
          AND lane.page_id=?6 AND lane.latest_page=?15 AND ${writable} AND ${checks}
          AND NOT EXISTS (SELECT 1 FROM policy_file_gazette_reference_event_link AS link
            WHERE link.workspace_id=event.workspace_id AND link.file_id=event.file_id AND link.position=event.position)
        ON CONFLICT(workspace_id,file_id,event_key) DO NOTHING`).bind(...bindings),
      database.prepare(`INSERT INTO policy_file_gazette_reference_event_link(workspace_id,file_id,event_key,position)
        SELECT lane.workspace_id,lane.file_id,reference.event_key,event.position
        FROM policy_file_gazette_watch AS lane
        JOIN policy_file_event AS event ON event.workspace_id=lane.workspace_id AND event.file_id=lane.file_id
          AND event.position=?14
        JOIN policy_file_gazette_reference AS reference ON reference.workspace_id=lane.workspace_id
          AND reference.file_id=lane.file_id AND reference.event_key=?7
        WHERE changes()=1 AND lane.workspace_id=?1 AND lane.file_id=?3 AND lane.language=?4 AND lane.version=?5
          AND lane.page_id=?6 AND lane.latest_page=?15 AND ${writable} AND ${checks}
          AND reference.language=?4 AND reference.label=?8 AND reference.source_url=?9
          AND reference.part=?10 AND reference.kind=?11 AND reference.publication_date=?12
        ON CONFLICT DO NOTHING`).bind(...bindings),
    ]);

    await files.requireLookupAccess(actor);
    const linked = await database.prepare(`SELECT reference.event_key AS eventKey, reference.language, reference.label,
        reference.source_url AS sourceUrl, reference.part, reference.kind,
        reference.publication_date AS publicationDate
      FROM policy_file_gazette_reference_event_link AS link
      JOIN policy_file_gazette_reference AS reference ON reference.workspace_id=link.workspace_id
        AND reference.file_id=link.file_id AND reference.event_key=link.event_key
      WHERE link.workspace_id=?1 AND link.file_id=?3 AND link.position=?4 AND ${writable}`)
      .bind(...actorArgs(actor), durablePosition)
      .first<{ eventKey: string; language: string; label: string; sourceUrl: string; part: string; kind: string;
        publicationDate: string }>();
    if (linked) {
      if (linked.language === actor.language && linked.label === event.label && linked.sourceUrl === event.citationUrl
        && linked.part === event.part && linked.kind === event.kind && linked.publicationDate === event.publicationDate) return;
      throw new PolicyFileError('already-submitted');
    }

    // A pre-existing direct/legacy row is intentionally not retroactively linked.
    throw new PolicyFileError('already-submitted');
  }

  /** Save metadata from an exact attested correction, even after its watch page has advanced. */
  async function saveAttestedReference(actor: FileActor, input: unknown) {
    await files.requireLookupAccess(actor);
    const parsed = attestedReferenceInput.safeParse(input);
    if (!parsed.success) throw new PolicyFileError('invalid');
    const { briefId, oldPosition, correctionPosition } = parsed.data;
    const scope = [...actorArgs(actor), briefId, oldPosition, correctionPosition] as const;
    const sourceUrl = await database.prepare(`${attestedGazetteReferenceCandidate} SELECT source_url FROM candidate`)
      .bind(...scope).first<string>('source_url');
    if (!sourceUrl || !isOfficialGazetteUrl(sourceUrl)) throw new PolicyFileError('invalid');

    // This is an opaque storage key. The committed position and its retained
    // fingerprint remain the evidence identity used by saved briefs.
    const eventKey = await policyBriefFingerprint(JSON.stringify([
      'attested-gazette-reference-v1', actor.workspaceId, actor.fileId, correctionPosition,
    ]));
    // The link is inserted only for a reference created in this batch.
    // Recheck the authorized candidate in both writes and in the retry read.
    const [, linked, verified] = await database.batch<{ saved?: number }>([
      database.prepare(`${attestedGazetteReferenceCandidate}
        INSERT INTO policy_file_gazette_reference (
          workspace_id,file_id,event_key,language,label,source_url,part,kind,publication_date,observed_at
        )
        SELECT event.workspace_id,event.file_id,?8,event.language,json_extract(event.payload_json,'$.label'),
          event.source_url,json_extract(event.payload_json,'$.part'),event.event_kind,event.published_at,event.event_at
        FROM candidate AS event WHERE event.source_url=?7
          AND NOT EXISTS (SELECT 1 FROM policy_file_gazette_reference_event_link AS link
            WHERE link.workspace_id=event.workspace_id AND link.file_id=event.file_id AND link.position=event.position)
        ON CONFLICT(workspace_id,file_id,event_key) DO NOTHING`).bind(...scope, sourceUrl, eventKey),
      database.prepare(`${attestedGazetteReferenceCandidate}
        INSERT INTO policy_file_gazette_reference_event_link (workspace_id,file_id,event_key,position)
        SELECT event.workspace_id,event.file_id,?8,event.position
        FROM candidate AS event WHERE event.source_url=?7 AND changes()=1 RETURNING position`)
        .bind(...scope, sourceUrl, eventKey),
      database.prepare(`${attestedGazetteReferenceCandidate}
        SELECT ${hasExactSavedGazetteReference('event')} AS saved
        FROM candidate AS event WHERE event.source_url=?7`).bind(...scope, sourceUrl),
    ]);
    if (linked?.results.length) return { state: 'saved' as const };
    const result = verified?.results[0];
    if (result?.saved) return { state: 'already-saved' as const };
    if (result) throw new PolicyFileError('already-submitted');
    await files.requireLookupAccess(actor);
    throw new PolicyFileError('invalid');
  }

  /** Add only a durable Gazette event selected from the current signed lane page. */
  async function addReferenceToBrief(actor: LaneActor & { pageId: string; eventKey: string }) {
    await files.requireLookupAccess(actor);
    const lane = await database.prepare(`SELECT term, latest_page AS latestPage FROM policy_file_gazette_watch
      WHERE workspace_id=?1 AND file_id=?3 AND language=?4 AND version=?5 AND page_id=?6 AND ${writable}`)
      .bind(...actorArgs(actor), actor.language, actor.version, actor.pageId).first<{ term: string; latestPage: string | null }>();
    const event = lane && readPage(lane.latestPage, { term: lane.term, language: actor.language })?.events
      .find(item => item.eventKey === actor.eventKey);
    const position = event?.durableIdentity?.position;
    if (!event || position === undefined) throw new PolicyFileError('invalid');

    const matchesEvent = (reference: TypedGazetteReference) => reference.sourceEvent?.position === position
      && reference.sourceEvent.nativeId.length > 0
      && reference.sourceEvent.metadataFingerprint === (reference.revisionBasis === 'source-feed-metadata-fingerprint-v1'
        ? reference.revisionId : '');
    const existed = (await typedReferences(actor)).some(matchesEvent);
    await saveReference(actor);
    await files.requireLookupAccess(actor);
    const reference = (await typedReferences(actor)).find(matchesEvent);
    if (!reference) throw new PolicyFileError('already-submitted');
    return { state: existed ? 'already-saved' as const : 'saved' as const, sourceKey: policyBriefSourceKey(reference) };
  }

  /**
   * Legacy client-metadata save is retained as a fail-closed route seam only.
   * Current feed rows have no durable auth-D1 event pointer, so title/URL/date
   * fields from the browser cannot authorize a saved source identity.
   */
  async function saveLiveReference(actor: FileActor, _input: unknown): Promise<'saved' | 'already-saved'> {
    await files.requireLookupAccess(actor);
    throw new PolicyFileError('invalid');
  }

  return { read, references, typedReferences, saveTerms, acquire, finish, release, reset,
    saveReference, saveAttestedReference, addReferenceToBrief, saveLiveReference };
}
