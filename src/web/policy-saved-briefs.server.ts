import { z } from 'zod';
import { briefSourceKey, briefSourceKeySchema } from './brief-citation';
import { assemblePolicyBrief, policyBriefCheckKey, policyBriefFingerprint, policyBriefSourceKey } from './policy-brief';
import { generateBriefSkeleton, type BriefAiRunner, type BriefSkeletonNote, type BriefSkeletonReference } from './policy-brief-skeleton.server';
import { allowedPolicyFileMember, createPolicyFiles, PolicyFileError } from './policy-files.server';
import { createPolicyGazette } from './policy-gazette.server';
import type { ResolvedWorkspace } from './workspace-access.server';
import { policyEvidenceSources, policyRevisionBases } from './policy-source-evidence';
import {
  briefSkeletonRequestInput,
  savePolicyBriefInput,
  skeletonKeysInSelection,
  type SavePolicyBriefInput,
} from './policy-saved-briefs';

export {
  briefRevisionReasonInput,
  briefRevisionReasonMaxLength,
  briefSkeletonRequestInput,
  policyBriefSkeletonInput,
  savePolicyBriefInput,
  skeletonKeysInSelection,
  type SavePolicyBriefInput,
} from './policy-saved-briefs';

const language = z.enum(['en', 'fr']);
const uuid = z.uuid();
const sourceKey = z.tuple([
  z.enum(policyEvidenceSources), z.string().min(1).max(500), z.string().min(1).max(500),
  z.enum(policyRevisionBases), language,
]);
const checkKey = z.tuple([uuid, z.iso.datetime()]);
const pageSize = 20;
const maximumBriefBytes = 256 * 1024;

type FileActor = { workspaceId: string; userId: string; fileId: string };
export type SavedPolicyBriefSummary = { id: string; title: string; firstLine: string; sourceCount: number; noteCount: number;
  language: z.infer<typeof language>; author: string; savedAt: number };
export type SavedPolicyBrief = SavedPolicyBriefSummary & {
  text: string; snapshot: Omit<ReturnType<typeof assemblePolicyBrief>, 'text'>;
};
type BriefRow = SavedPolicyBriefSummary & { text: string; snapshotJson: string };

const readable = allowedPolicyFileMember('workspace.read');
const writable = `${readable} AND ${allowedPolicyFileMember('workspace.policy.write')}`;
const revisionParentExists = `EXISTS (
  SELECT 1 FROM policy_file_saved_brief AS parent
  WHERE parent.workspace_id = ?1 AND parent.file_id = ?3 AND parent.id = ?4
)`;
const summaryColumns = `id, title, language, author_name AS author, saved_at AS savedAt,
  COALESCE(NULLIF(json_extract(snapshot_json, '$.references[0].source.citation'), ''),
    NULLIF(substr(json_extract(snapshot_json, '$.notes[0].note.body'), 1, 140), ''), title) AS firstLine,
  COALESCE(json_array_length(snapshot_json, '$.references'), 0) AS sourceCount,
  COALESCE(json_array_length(snapshot_json, '$.notes'), 0) AS noteCount`;
const actorArgs = ({ workspaceId, userId, fileId }: FileActor) => [workspaceId, userId, fileId] as const;

function parseKeys<T>(keys: readonly string[], schema: z.ZodType<T>) {
  return keys.map(key => {
    try {
      const parsed = schema.parse(JSON.parse(key));
      if (JSON.stringify(parsed) === key) return parsed;
    } catch {
      // The client may only submit the canonical key from the prepared brief.
    }
    throw new PolicyFileError('invalid');
  });
}

/** Saved brief input accepts the revision-exact 5-tuple key and the legacy 3-tuple citation key. */
function parseSourceKeys(keys: readonly string[]) {
  return keys.map(key => {
    for (const schema of [sourceKey, briefSourceKeySchema] as const) {
      try {
        const parsed = schema.parse(JSON.parse(key));
        if (JSON.stringify(parsed) === key) return parsed;
      } catch {
        // Try the next accepted canonical shape.
      }
    }
    throw new PolicyFileError('invalid');
  });
}

function selectedRows<T>(keys: readonly string[], rows: readonly T[], keyFor: (row: T) => string) {
  const expected = new Set(keys);
  const result = rows.filter(row => expected.delete(keyFor(row)));
  if (expected.size > 0) throw new PolicyFileError('already-submitted');
  return result;
}

type SourceRow = Parameters<typeof policyBriefSourceKey>[0] & { citation: string; sourceUrl: string };

function selectedSourceRows<T extends SourceRow>(keys: readonly string[], rows: readonly T[]) {
  const expected = new Set(keys);
  const result: (T | Pick<T, 'sourceId' | 'language' | 'citation' | 'sourceUrl'>)[] = [];
  for (const row of rows) {
    if (expected.delete(policyBriefSourceKey(row))) {
      result.push(row);
      continue;
    }
    if (expected.delete(briefSourceKey(row))) {
      // Legacy 3-tuple keys cannot identify a revision; mirror the historical
      // minimal projection for evidence so saved copy stays reproducible.
      result.push(row.gazette ? row : {
        sourceId: row.sourceId, language: row.language, citation: row.citation, sourceUrl: row.sourceUrl,
      });
    }
  }
  if (expected.size > 0) throw new PolicyFileError('already-submitted');
  return result;
}

export function createSavedPolicyBriefs(database: D1Database, options?: { ai?: { run: BriefAiRunner } }) {
  const ai = options?.ai;
  const files = createPolicyFiles(database);
  const gazette = createPolicyGazette(database);

  async function list(actor: FileActor, cursor?: string, resolved?: ResolvedWorkspace) {
    await files.readFile(actor, resolved);
    if (cursor !== undefined && !uuid.safeParse(cursor).success) throw new PolicyFileError('invalid');
    const { results } = await database.prepare(`SELECT ${summaryColumns} FROM policy_file_saved_brief
      WHERE workspace_id = ?1 AND file_id = ?3 AND ${readable}
        AND (?4 IS NULL OR (saved_at, id) < (
          SELECT saved_at, id FROM policy_file_saved_brief WHERE workspace_id = ?1 AND file_id = ?3 AND id = ?4
        ))
      ORDER BY saved_at DESC, id DESC LIMIT ?5`)
      .bind(...actorArgs(actor), cursor ?? null, pageSize + 1).all<SavedPolicyBriefSummary>();
    const briefs = results.slice(0, pageSize);
    return { briefs, nextCursor: results.length > pageSize ? briefs.at(-1)?.id ?? null : null };
  }

  async function read(actor: FileActor & { briefId: string }, resolved?: ResolvedWorkspace): Promise<SavedPolicyBrief> {
    await files.readFile(actor, resolved);
    if (!uuid.safeParse(actor.briefId).success) throw new PolicyFileError('not-found');
    const row = await database.prepare(`SELECT ${summaryColumns}, copy_text AS text, snapshot_json AS snapshotJson
      FROM policy_file_saved_brief WHERE workspace_id = ?1 AND file_id = ?3 AND id = ?4 AND ${readable}`)
      .bind(...actorArgs(actor), actor.briefId).first<BriefRow>();
    if (!row) throw new PolicyFileError('not-found');
    const { snapshotJson, ...brief } = row;
    const storedSnapshot = JSON.parse(snapshotJson) as Record<string, unknown>;
    const version = storedSnapshot['snapshotVersion'] ?? 1;
    if (version !== 1 && version !== 2) throw new PolicyFileError('invalid');
    // Expose the same snapshot shape for both versions without rewriting the stored row.
    delete storedSnapshot['snapshotVersion'];
    const snapshot: SavedPolicyBrief['snapshot'] = storedSnapshot as SavedPolicyBrief['snapshot'];
    return { ...brief, snapshot };
  }

  async function requireRevisionParent(actor: FileActor, parentBriefId: string) {
    const parent = await database.prepare(`SELECT 1 WHERE ${revisionParentExists} AND ${writable}`)
      .bind(...actorArgs(actor), parentBriefId).first();
    if (!parent) {
      await files.requireLookupAccess(actor);
      throw new PolicyFileError('not-found');
    }
  }

  async function replay(actor: FileActor, id: string, fingerprint: string, parentBriefId: string | null) {
    const prior = await database.prepare(`SELECT author_id AS authorId, request_fingerprint AS fingerprint
      FROM policy_file_saved_brief WHERE workspace_id = ?1 AND file_id = ?3 AND id = ?4 AND ${writable}
      AND (?5 IS NULL OR EXISTS (
        SELECT 1 FROM policy_brief_revision AS revision
        JOIN policy_file_saved_brief AS parent ON parent.workspace_id = revision.workspace_id
          AND parent.file_id = revision.file_id AND parent.id = revision.parent_brief_id
        WHERE revision.workspace_id = ?1 AND revision.file_id = ?3 AND revision.parent_brief_id = ?5
          AND revision.child_brief_id = ?4 AND revision.created_by = ?2
      ))`)
      .bind(...actorArgs(actor), id, parentBriefId).first<{ authorId: string; fingerprint: string }>();
    if (!prior) return null;
    if (prior.authorId !== actor.userId || prior.fingerprint !== fingerprint) throw new PolicyFileError('already-submitted');
    return { id, outcome: 'existing' as const };
  }

  async function assembleSelection(actor: FileActor, selection: SavePolicyBriefInput, checkIds: string[]) {
    const [{ file, notes }, evidence, observations, checkResults] = await Promise.all([
      files.read(actor, { noteIds: selection.noteIds }),
      files.typedEvidence(actor),
      gazette.typedReferences(actor),
      checkIds.length > 0 ? files.readSelectedCheckResults(actor, checkIds) : [],
    ]);
    const checks = selectedRows(selection.checkKeys, checkResults, ({ watch }) => policyBriefCheckKey(watch));
    const references = selectedSourceRows(selection.sourceKeys, [...evidence, ...observations]);
    const brief = assemblePolicyBrief({ title: file.title, language: selection.language,
      sources: references,
      notes: selectedRows(selection.noteIds, notes.map(({ id, author, body, sourceUrl, citation }) =>
        ({ id, author, body, sourceUrl, citation })), note => note.id),
      checks: checks.map(({ watch }) => watch), skeleton: selection.skeleton });
    return { title: file.title, checkResults: checks.map(({ watch, storedResult }) => [watch.id, storedResult]), ...brief };
  }

  async function save(actor: FileActor & SavePolicyBriefInput) {
    await files.requireLookupAccess(actor);
    const input = savePolicyBriefInput.safeParse(actor);
    if (!input.success) throw new PolicyFileError('invalid');
    const selection = input.data;
    const revision = selection.revision;
    const parentBriefId = revision?.parentBriefId ?? null;
    if (parentBriefId === selection.operationId) throw new PolicyFileError('invalid');
    if (parentBriefId !== null) await requireRevisionParent(actor, parentBriefId);

    const keys = parseSourceKeys(selection.sourceKeys);
    const checks = parseKeys(selection.checkKeys, checkKey);
    if (selection.skeleton && !skeletonKeysInSelection(selection.skeleton, selection.sourceKeys)) {
      throw new PolicyFileError('invalid');
    }
    const requestFields = [selection.language, selection.expectedFingerprint,
      [...selection.sourceKeys].sort(), [...selection.noteIds].sort(), [...selection.checkKeys].sort(), selection.skeleton ?? null];
    const fingerprint = await policyBriefFingerprint(JSON.stringify(revision
      ? [2, revision.parentBriefId, revision.reason, ...requestFields]
      : [1, ...requestFields]));
    const existing = await replay(actor, selection.operationId, fingerprint, parentBriefId);
    if (existing) return existing;

    const { title, text, checkResults, ...snapshot } = await assembleSelection(actor, selection, checks.map(([id]) => id));
    const snapshotJson = JSON.stringify({ snapshotVersion: 2, ...snapshot });
    if (new TextEncoder().encode(text).byteLength + new TextEncoder().encode(snapshotJson).byteLength > maximumBriefBytes) {
      throw new PolicyFileError('invalid');
    }
    if (await policyBriefFingerprint(text) !== selection.expectedFingerprint) throw new PolicyFileError('already-submitted');

    // Check file, actor, and current selections in the same statement that creates the immutable snapshot.
    const savedAt = Date.now();
    const insert = database.prepare(`INSERT INTO policy_file_saved_brief(
        workspace_id, file_id, id, title, language, author_id, author_name, saved_at, request_fingerprint, copy_text, snapshot_json)
      SELECT file.workspace_id, file.id, ?4, file.title, ?5, author.id, author.name, ?6, ?7, ?8, ?9
      FROM policy_file AS file JOIN user AS author ON author.id = ?2
      WHERE file.workspace_id = ?1 AND file.id = ?3 AND file.title = ?10 AND ${writable}
      AND NOT EXISTS (
        SELECT 1 FROM json_each(?11) AS selected
        WHERE CASE
          WHEN json_array_length(selected.value) = 3 THEN CASE json_extract(selected.value, '$[0]')
            WHEN 1 THEN NOT EXISTS (
              SELECT 1 FROM policy_file_gazette_reference AS reference
              WHERE reference.workspace_id = ?1 AND reference.file_id = ?3
                AND reference.event_key = json_extract(selected.value, '$[1]')
                AND reference.language = json_extract(selected.value, '$[2]'))
            ELSE NOT EXISTS (
              SELECT 1 FROM policy_file_evidence AS evidence
              WHERE evidence.workspace_id = ?1 AND evidence.file_id = ?3
                AND evidence.corpus_id IN ('statutes-canada', 'parlvu-hoc')
                AND evidence.source_id = json_extract(selected.value, '$[1]')
                AND evidence.language = json_extract(selected.value, '$[2]'))
          END
          ELSE NOT EXISTS (
            SELECT 1 FROM (
              SELECT 'statute' AS source, source_id AS sourceId, revision_id AS revisionId,
                  revision_basis AS revisionBasis, language
                FROM policy_file_evidence WHERE workspace_id=?1 AND file_id=?3 AND corpus_id='statutes-canada'
              UNION ALL
              SELECT 'statute', source_id, revision_id, revision_basis, language
                FROM policy_file_evidence_revision WHERE workspace_id=?1 AND file_id=?3 AND corpus_id='statutes-canada'
              UNION ALL
              SELECT source, source_id, revision_id, revision_basis, language
                FROM policy_file_source_evidence WHERE workspace_id=?1 AND file_id=?3
              UNION ALL
              SELECT 'gazette', event.native_id, event.revision_fingerprint, 'source-feed-metadata-fingerprint-v1', event.language
                FROM policy_file_gazette_reference_event_link AS link
                JOIN policy_file_event AS event ON event.workspace_id=link.workspace_id AND event.file_id=link.file_id
                  AND event.position=link.position AND event.source='gazette'
                JOIN policy_file_gazette_reference AS reference ON reference.workspace_id=link.workspace_id
                  AND reference.file_id=link.file_id AND reference.event_key=link.event_key
                WHERE link.workspace_id=?1 AND link.file_id=?3
              UNION ALL
              SELECT 'gazette', reference.event_key, NULL, NULL, reference.language
                FROM policy_file_gazette_reference AS reference
                WHERE reference.workspace_id=?1 AND reference.file_id=?3
                  AND NOT EXISTS (SELECT 1 FROM policy_file_gazette_reference_event_link AS link
                    WHERE link.workspace_id=reference.workspace_id AND link.file_id=reference.file_id
                      AND link.event_key=reference.event_key)
            ) AS available
            WHERE available.source=json_extract(selected.value, '$[0]')
              AND available.sourceId=json_extract(selected.value, '$[1]')
              AND available.language=json_extract(selected.value, '$[4]')
              AND ((available.revisionId=json_extract(selected.value, '$[2]')
                  AND available.revisionBasis=json_extract(selected.value, '$[3]'))
                OR (available.revisionId IS NULL AND available.revisionBasis IS NULL
                  AND json_extract(selected.value, '$[3]') IN (
                    'legacy-metadata-fingerprint-v1', 'legacy-opaque-gazette-key-metadata-fingerprint-v1')))
          )
        END)
      AND NOT EXISTS (SELECT 1 FROM json_each(?12) AS picked
        WHERE NOT EXISTS (SELECT 1 FROM policy_file_note AS note
          WHERE note.workspace_id = ?1 AND note.file_id = ?3 AND note.id = picked.value))
      AND NOT EXISTS (SELECT 1 FROM json_each(?13) AS picked
        WHERE NOT EXISTS (SELECT 1 FROM policy_file_watch AS watch
          WHERE watch.workspace_id = ?1 AND watch.file_id = ?3 AND watch.id = json_extract(picked.value, '$[0]')
            AND watch.last_result = json_extract(picked.value, '$[1]')))
      AND (?14 IS NULL OR (
        EXISTS (SELECT 1 FROM policy_file_saved_brief AS parent
          WHERE parent.workspace_id = ?1 AND parent.file_id = ?3 AND parent.id = ?14)
        AND NOT EXISTS (SELECT 1 FROM policy_brief_revision WHERE child_brief_id = ?4)
      ))
      ON CONFLICT(workspace_id, file_id, id) DO NOTHING RETURNING id`)
      .bind(...actorArgs(actor), selection.operationId, selection.language, savedAt, fingerprint, text, snapshotJson, title,
        JSON.stringify(keys), JSON.stringify(selection.noteIds), JSON.stringify(checkResults), parentBriefId);
    let inserted: { id: string } | null;
    if (revision) {
      // D1 executes the batch in order in a single transaction. Each append
      // requires the previous insert to have happened in this batch.
      const [child] = await database.batch<{ id: string }>([
        insert,
        database.prepare(`INSERT INTO policy_brief_revision(
            workspace_id, file_id, created_by, parent_brief_id, child_brief_id, created_at)
          SELECT ?1, ?3, ?2, parent.id, child.id, ?6
          FROM policy_file_saved_brief AS parent JOIN policy_file_saved_brief AS child USING (workspace_id, file_id)
          WHERE parent.workspace_id = ?1 AND parent.file_id = ?3 AND parent.id = ?4 AND child.id = ?5
            AND changes() = 1 AND ${writable}`)
          .bind(...actorArgs(actor), revision.parentBriefId, selection.operationId, savedAt),
        database.prepare(`INSERT INTO policy_brief_share_audit(
            id, workspace_id, file_id, brief_id, share_id, actor_user_id, action, reason, created_at)
          SELECT ?7, ?1, ?3, revision.parent_brief_id, NULL, ?2, 'revision.created', ?8, ?6
          FROM policy_brief_revision AS revision
          WHERE revision.workspace_id = ?1 AND revision.file_id = ?3 AND revision.parent_brief_id = ?4
            AND revision.child_brief_id = ?5 AND revision.created_by = ?2 AND changes() = 1 AND ${writable}`)
          .bind(...actorArgs(actor), revision.parentBriefId, selection.operationId, savedAt, crypto.randomUUID(), revision.reason),
      ]);
      inserted = child?.results[0] ?? null;
    } else {
      inserted = await insert.first<{ id: string }>();
    }
    if (inserted) return { id: inserted.id, outcome: 'saved' as const };
    await files.requireLookupAccess(actor);
    if (parentBriefId !== null) await requireRevisionParent(actor, parentBriefId);
    const concurrent = await replay(actor, selection.operationId, fingerprint, parentBriefId);
    if (concurrent) return concurrent;
    throw new PolicyFileError('already-submitted');
  }

  async function skeleton(actor: FileActor, input: unknown) {
    await files.requireLookupAccess(actor);
    const parsed = briefSkeletonRequestInput.safeParse(input);
    if (!parsed.success) throw new PolicyFileError('invalid');
    const { language, sourceKeys, noteIds } = parsed.data;
    parseSourceKeys(sourceKeys);
    const stub = { operationId: crypto.randomUUID(), language, sourceKeys, noteIds,
      checkKeys: [] as string[], expectedFingerprint: '0'.repeat(64) };
    const loaded = await assembleSelection(actor, stub, []);
    const references: BriefSkeletonReference[] = loaded.references.map(({ number, source }) => ({
      number, sourceKey: policyBriefSourceKey(source), citation: source.citation,
      sourceUrl: source.sourceUrl, gazette: Boolean(source.gazette),
    }));
    const skeletonNotes: BriefSkeletonNote[] = loaded.notes.map(({ note }) => ({ id: note.id, body: note.body, author: note.author }));
    return generateBriefSkeleton({ ai, language, title: loaded.title, references, notes: skeletonNotes });
  }

  /** Resolve client-visible keys back to immutable server rows before an Add-to-brief selection. */
  async function resolveBriefSelection(actor: FileActor, sourceKeys: readonly string[]) {
    await files.requireLookupAccess(actor);
    parseSourceKeys(sourceKeys);
    const [evidence, gazetteReferences] = await Promise.all([files.typedEvidence(actor), gazette.typedReferences(actor)]);
    const resolved = selectedSourceRows(sourceKeys, [...evidence, ...gazetteReferences]);
    return resolved.map(policyBriefSourceKey);
  }

  /** Feed-row Add is stricter for Gazette: only a durable event-position key is selectable. */
  async function resolveAddToBrief(actor: FileActor, sourceKeyValue: string) {
    const [key] = parseSourceKeys([sourceKeyValue]);
    if (!key) throw new PolicyFileError('invalid');
    const legacy = key.length === 3;
    const sourceKind = legacy ? (key[0] ? 'gazette' : 'statute') : key[0];
    const basis = legacy ? null : key[3];
    if (sourceKind === 'gazette' && basis !== 'source-feed-metadata-fingerprint-v1') {
      throw new PolicyFileError('invalid');
    }
    const [canonical] = await resolveBriefSelection(actor, [sourceKeyValue]);
    return canonical;
  }

  return { list, read, save, skeleton, resolveBriefSelection, resolveAddToBrief };
}
