import { z } from 'zod';
import { policyFileEventHistoryCursor } from './policy-file-events.server';
import { allowedPolicyFileMember, createPolicyFiles, PolicyFileError } from './policy-files.server';
import { gazetteMetadataKind, isOfficialGazetteUrl, type GazetteLanguage } from './policy-gazette';

const revisionBasis = 'source-feed-metadata-fingerprint-v1';
const readable = allowedPolicyFileMember('workspace.read');
const canWrite = allowedPolicyFileMember('workspace.policy.write');
const writable = `${readable} AND ${canWrite}`;
const position = z.number().int().min(1).max(Number.MAX_SAFE_INTEGER - 1);
const briefKey = z.object({ fileId: z.string().min(1).max(200), briefId: z.uuid() });

const correctionPair = z.object({
  briefId: briefKey.shape.briefId,
  oldPosition: position,
  correctionPosition: position,
});
const orderedPair = (input: z.infer<typeof correctionPair>) => input.oldPosition < input.correctionPosition;
export const attestedReferenceInput = correctionPair.refine(orderedPair);

const attestationInput = briefKey.extend({
  ...correctionPair.shape,
  proofUrl: z.string().trim().max(1500).refine(value =>
    !/[\s\p{Cc}\\]/u.test(value) && isOfficialGazetteUrl(value)
    && /^\/rp-pr\/p[12]\/.+\.(?:html|pdf)$/iu.test(new URL(value).pathname)),
  reason: z.string().trim().min(1).max(500).refine(value => !/\p{Cc}/u.test(value)),
}).refine(orderedPair);

type Actor = { workspaceId: string; userId: string };
type EventRow = {
  position: number;
  nativeId: string;
  language: GazetteLanguage;
  metadataFingerprint: string;
  eventKind: z.infer<typeof gazetteMetadataKind>;
  citation: string;
  sourceUrl: string;
};
type AttestationRow = { actorUserId: string; proofUrl: string; reason: string; attestedAt: number };

function exactSnapshotEvent(snapshot: string, ref: string, event: string) {
  // Read paths from the outer JSON so malformed legacy reference entries
  // cannot be mistaken for objects or passed to json_extract as bare text.
  const path = (key: string) => `${ref}.fullkey || '.source.${key}'`;
  const field = (key: string) => `json_extract(${snapshot}, ${path(key)})`;
  const fieldType = (key: string) => `json_type(${snapshot}, ${path(key)})`;
  // Strip SQL column affinity so numeric JSON IDs cannot compare equal to
  // the same digits stored as text. Keep the frozen position strictly integer.
  return `${ref}.type = 'object'
    AND ${event}.source = 'gazette'
    AND (
      ${field('source')}, ${field('revisionBasis')}, ${field('language')}, ${field('sourceId')},
      ${field('revisionId')}, ${fieldType('sourceEvent.position')}, ${field('sourceEvent.position')},
      ${field('sourceEvent.nativeId')}, ${field('sourceEvent.metadataFingerprint')}, ${field('sourceEvent.eventKind')}
    ) = (
      'gazette', '${revisionBasis}', +${event}.language, +${event}.native_id,
      +${event}.revision_fingerprint, 'integer', +${event}.position,
      +${event}.native_id, +${event}.revision_fingerprint, +${event}.event_kind
    )`;
}

function snapshotContainsExactEvent(snapshot: string, event: string) {
  return `EXISTS (
    SELECT 1 FROM json_each(${snapshot}, '$.references') AS gazette_ref
    WHERE json_type(${snapshot}, '$.references') = 'array'
      AND ${exactSnapshotEvent(snapshot, 'gazette_ref', event)}
  )`;
}

function affectedGazetteEdges(snapshot: string, workspace: string, file: string, joins = '') {
  return `FROM policy_file_gazette_supersession AS gazette_edge
    JOIN policy_file_event AS gazette_old ON gazette_old.workspace_id = gazette_edge.workspace_id
      AND gazette_old.file_id = gazette_edge.file_id AND gazette_old.position = gazette_edge.old_position
    ${joins}
    WHERE gazette_edge.workspace_id = (${workspace}) AND gazette_edge.file_id = (${file})
      AND ${snapshotContainsExactEvent(snapshot, 'gazette_old')}`;
}

/** Trusted SQL expressions only. Use inside an already authorized share projection; returns a boolean only. */
export function briefNeedsCorrection(snapshotJsonSql: string, workspaceSql: string, fileSql: string) {
  return `EXISTS (SELECT 1 ${affectedGazetteEdges(snapshotJsonSql, workspaceSql, fileSql)})`;
}

/** Compare sanitized, frozen share snapshots. Every exposed affected citation must be replaced exactly. */
export function briefCorrectionReplacementComplete(
  oldSnapshotSql: string, newSnapshotSql: string, workspaceSql: string, fileSql: string,
) {
  const replacementJoin = `LEFT JOIN policy_file_event AS replacement
    ON replacement.workspace_id = gazette_edge.workspace_id AND replacement.file_id = gazette_edge.file_id
      AND replacement.position = gazette_edge.correction_position AND replacement.event_kind = 'corrected'`;
  // An empty affected set has no replacement to review. A failing row makes
  // the entire replacement incomplete even when all other rows are satisfied.
  return `(SELECT COALESCE(MIN(
      NOT ${snapshotContainsExactEvent(newSnapshotSql, 'gazette_old')}
      AND ${snapshotContainsExactEvent(newSnapshotSql, 'replacement')}
    ), 0)
    ${affectedGazetteEdges(oldSnapshotSql, workspaceSql, fileSql, replacementJoin)}
  )`;
}

// An attestation may name one retained metadata observation, not an edition
// guessed from a repeated V1 identity. Match rows are used only to bound when
// the same position was re-observed, never to establish a predecessor link.
function unambiguousEndpoint(event: string) {
  return `${event}.source = 'gazette'
    AND ${event}.language IN ('en', 'fr')
    AND ${event}.event_kind IN ('added', 'corrected', 'removed')
    AND length(${event}.revision_fingerprint) = 64
    AND ${event}.revision_fingerprint NOT GLOB '*[^a-f0-9]*'
    AND ${event}.source_url = json_extract(${event}.payload_json, '$.citationUrl')
    AND ${event}.published_at = json_extract(${event}.payload_json, '$.publicationDate')
    AND ${event}.published_precision = 'day'
    AND json_type(${event}.payload_json, '$.label') = 'text'
    AND length(trim(json_extract(${event}.payload_json, '$.label'))) > 0
    AND json_extract(${event}.payload_json, '$.part') IN ('I', 'II')
    AND json_type(${event}.payload_json, '$.editionId') = 'text'
    AND length(trim(json_extract(${event}.payload_json, '$.editionId'))) > 0
    AND json_extract(${event}.provenance_json, '$.adapter') = 'source-feed-fingerprint-v1'
    AND json_type(${event}.provenance_json, '$.sourceObservations') = 'array'
    AND json_array_length(${event}.provenance_json, '$.sourceObservations') = 1
    AND json_type(${event}.provenance_json, '$.sourceObservations[0].feedSequenceId') = 'integer'
    AND json_extract(${event}.provenance_json, '$.sourceObservations[0].rawSourceKind') = ${event}.event_kind
    AND json_extract(${event}.provenance_json, '$.sourceObservations[0].sourceObservedAt') = ${event}.event_at
    AND NOT EXISTS (
      SELECT 1 FROM policy_file_event AS duplicate
      WHERE duplicate.workspace_id = ${event}.workspace_id AND duplicate.file_id = ${event}.file_id
        AND duplicate.source = ${event}.source AND duplicate.native_id = ${event}.native_id
        AND duplicate.language = ${event}.language AND duplicate.revision_fingerprint = ${event}.revision_fingerprint
        AND duplicate.position <> ${event}.position
    )
    AND 1 = (
      SELECT COUNT(DISTINCT observation.observation_id)
      FROM policy_file_event_match AS association
      JOIN policy_file_event_source_observation AS observation USING (observation_id, workspace_id, file_id)
      WHERE association.workspace_id = ${event}.workspace_id AND association.file_id = ${event}.file_id
        AND association.event_position = ${event}.position AND association.origin = 'live'
        AND observation.source = ${event}.source AND observation.language = ${event}.language
        AND observation.outcome IN ('success', 'partial')
    )`;
}

export function hasExactSavedGazetteReference(event: string) {
  return `EXISTS (
    SELECT 1 FROM policy_file_gazette_reference_event_link AS link
    JOIN policy_file_gazette_reference AS saved USING (workspace_id, file_id, event_key)
    WHERE link.workspace_id = ${event}.workspace_id AND link.file_id = ${event}.file_id
      AND link.position = ${event}.position
      AND saved.language = ${event}.language AND saved.kind = ${event}.event_kind
      AND saved.source_url = ${event}.source_url AND saved.publication_date = ${event}.published_at
      AND saved.label = json_extract(${event}.payload_json, '$.label')
      AND saved.part = json_extract(${event}.payload_json, '$.part')
  )`;
}

function eventJson(event: string) {
  return `json_object(
    'position', ${event}.position, 'nativeId', ${event}.native_id, 'language', ${event}.language,
    'metadataFingerprint', ${event}.revision_fingerprint, 'eventKind', ${event}.event_kind,
    'citation', json_extract(${event}.payload_json, '$.label'), 'sourceUrl', ${event}.source_url)`;
}

function briefAndExactCitations(authorization: string) {
  return `WITH brief AS (
    SELECT workspace_id, file_id, id, snapshot_json
    FROM policy_file_saved_brief
    WHERE workspace_id = ?1 AND file_id = ?3 AND id = ?4 AND ${authorization}
  ), cited AS (
    SELECT DISTINCT event.*
    FROM brief JOIN json_each(brief.snapshot_json, '$.references') AS ref
    JOIN policy_file_event AS event ON event.workspace_id = brief.workspace_id AND event.file_id = brief.file_id
      AND event.position = json_extract(brief.snapshot_json, ref.fullkey || '.source.sourceEvent.position')
    WHERE json_type(brief.snapshot_json, '$.references') = 'array'
      AND ${exactSnapshotEvent('brief.snapshot_json', 'ref', 'event')}
  )`;
}

/** Candidate CTE for the explicit save. Bind workspace, user, file, brief, old position, correction position in that order. */
export const attestedGazetteReferenceCandidate = `${briefAndExactCitations(writable)}, candidate AS (
  SELECT correction.*
  FROM cited AS old
  JOIN policy_file_gazette_supersession AS edge ON edge.workspace_id = old.workspace_id
    AND edge.file_id = old.file_id AND edge.old_position = old.position
  JOIN policy_file_event AS correction ON correction.workspace_id = edge.workspace_id
    AND correction.file_id = edge.file_id AND correction.position = edge.correction_position
  WHERE old.position = ?5 AND correction.position = ?6 AND correction.position > old.position
    AND correction.event_kind = 'corrected' AND correction.native_id = old.native_id
    AND correction.language = old.language AND correction.revision_fingerprint <> old.revision_fingerprint
    AND json_extract(correction.provenance_json, '$.redistribution') = 'metadata-only'
    AND ${hasExactSavedGazetteReference('old')}
    AND ${unambiguousEndpoint('old')} AND ${unambiguousEndpoint('correction')}
    AND NOT EXISTS (
      SELECT 1 FROM policy_file_gazette_supersession AS successor
      WHERE successor.workspace_id = correction.workspace_id AND successor.file_id = correction.file_id
        AND successor.old_position = correction.position
    )
)`;

export function createPolicyBriefCorrections(database: D1Database) {
  const files = createPolicyFiles(database);

  async function readBriefReview(actor: Actor, key: z.infer<typeof briefKey>) {
    await files.readFile({ ...actor, fileId: key.fileId });
    if (!briefKey.safeParse(key).success) throw new PolicyFileError('not-found');

    const result = await database.prepare(`${briefAndExactCitations(readable)}
      SELECT ${canWrite} AS canAttest,
        CASE WHEN old.position IS NOT NULL THEN ${eventJson('old')} END AS oldEvent,
        CASE WHEN correction.position IS NOT NULL THEN ${eventJson('correction')} END AS newEvent,
        edge.actor_user_id AS actorUserId, edge.proof_url AS proofUrl, edge.reason, edge.attested_at AS attestedAt,
        CASE WHEN edge.old_position IS NULL AND ${canWrite}
          AND ${hasExactSavedGazetteReference('old')} AND ${unambiguousEndpoint('old')}
          THEN 1 ELSE 0 END AS eligible,
        (SELECT COALESCE(MAX(match_position), 0) FROM policy_file_event_match
          WHERE workspace_id = ?1 AND file_id = ?3) AS matchHighWater
      FROM brief
      LEFT JOIN cited AS old ON true
      LEFT JOIN policy_file_gazette_supersession AS edge
        ON edge.workspace_id = brief.workspace_id AND edge.file_id = brief.file_id AND edge.old_position = old.position
      LEFT JOIN policy_file_event AS correction ON correction.workspace_id = edge.workspace_id
        AND correction.file_id = edge.file_id AND correction.position = edge.correction_position
      ORDER BY old.position`)
      .bind(actor.workspaceId, actor.userId, key.fileId, key.briefId)
      .all<AttestationRow & { canAttest: number; eligible: number; oldEvent: string | null;
        newEvent: string | null; matchHighWater: number }>();
    if (result.results.length === 0) throw new PolicyFileError('not-found');

    function eventDetail(json: string, matchHighWater: number) {
      const event: EventRow = JSON.parse(json);
      return { ...event, revisionBasis, revisionId: event.metadataFingerprint,
        sourceUrl: isOfficialGazetteUrl(event.sourceUrl) ? event.sourceUrl : null,
        historyCursor: policyFileEventHistoryCursor(actor.workspaceId, key.fileId, event.position, matchHighWater) };
    }

    const citedEvents = result.results.flatMap(row => row.eligible && row.oldEvent
      ? [eventDetail(row.oldEvent, row.matchHighWater)] : []);
    const corrections = result.results.flatMap(row => row.oldEvent && row.newEvent ? [{
      basis: 'reviewer-attested' as const,
      oldEvent: eventDetail(row.oldEvent, row.matchHighWater),
      newEvent: eventDetail(row.newEvent, row.matchHighWater),
      actorUserId: row.actorUserId, proofUrl: row.proofUrl, reason: row.reason, attestedAt: row.attestedAt,
    }] : []);
    return { needsCorrection: corrections.length > 0, corrections, citedEvents,
      canAttest: Boolean(result.results[0]?.canAttest) };
  }

  async function attest(actor: Actor, input: unknown) {
    const parsed = attestationInput.safeParse(input);
    if (!parsed.success) throw new PolicyFileError('invalid');
    const { fileId, briefId, oldPosition, correctionPosition, proofUrl, reason } = parsed.data;
    await files.requireLookupAccess({ ...actor, fileId });
    const scope = [actor.workspaceId, actor.userId, fileId, briefId, oldPosition, correctionPosition] as const;
    const insert = database.prepare(`${briefAndExactCitations(writable)}
      INSERT INTO policy_file_gazette_supersession (
        workspace_id, file_id, old_position, correction_position, brief_id, actor_user_id, proof_url, reason, attested_at
      )
      SELECT old.workspace_id, old.file_id, old.position, correction.position, ?4, ?2, ?7, ?8, ?9
      FROM cited AS old JOIN policy_file_event AS correction
        ON correction.workspace_id = old.workspace_id AND correction.file_id = old.file_id
        AND correction.position = ?6
      WHERE old.position = ?5
        AND correction.position > old.position AND correction.event_kind = 'corrected'
        AND correction.native_id = old.native_id AND correction.language = old.language
        AND correction.revision_fingerprint <> old.revision_fingerprint
        AND ${hasExactSavedGazetteReference('old')}
        AND ${unambiguousEndpoint('old')} AND ${unambiguousEndpoint('correction')}
        AND NOT EXISTS (
          SELECT 1 FROM policy_file_gazette_supersession AS prior
          WHERE prior.workspace_id = old.workspace_id AND prior.file_id = old.file_id
            AND (prior.old_position = old.position OR prior.correction_position = correction.position)
        ) RETURNING old_position`)
      .bind(...scope, proofUrl, reason, Date.now());
    const status = database.prepare(`${briefAndExactCitations(writable)}
      SELECT EXISTS (
          SELECT 1 FROM cited AS old
          JOIN policy_file_gazette_supersession AS prior
            ON prior.workspace_id = old.workspace_id AND prior.file_id = old.file_id AND prior.old_position = old.position
          WHERE old.position = ?5 AND prior.correction_position = ?6 AND prior.brief_id = ?4
            AND prior.actor_user_id = ?2 AND prior.proof_url = ?7 AND prior.reason = ?8
        ) AS exactRetry,
        EXISTS (
          SELECT 1 FROM cited AS old
          JOIN policy_file_gazette_supersession AS prior ON prior.workspace_id = old.workspace_id AND prior.file_id = old.file_id
          WHERE old.position = ?5 AND (prior.old_position = ?5 OR prior.correction_position = ?6)
        ) AS conflict
      FROM brief`).bind(...scope, proofUrl, reason);

    // Atomically check current file/brief permissions, eligibility, uniqueness
    // and idempotency. The edge is its own audit, so no partial audit can remain.
    const [written, verified] = await database.batch<{ exactRetry?: number; conflict?: number }>([insert, status]);
    if (written?.results.length) return { state: 'attested' as const };
    const outcome = verified?.results[0];
    if (!outcome) {
      await files.requireLookupAccess({ ...actor, fileId });
      throw new PolicyFileError('not-found');
    }
    if (outcome.exactRetry) return { state: 'already-attested' as const };
    throw new PolicyFileError(outcome.conflict ? 'already-submitted' : 'invalid');
  }

  return { readBriefReview, attest };
}
