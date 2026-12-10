import { z } from 'zod';
import { briefCheckKey, briefCheckKeySchema, briefSourceKey, briefSourceKeySchema } from './brief-citation';
import { assemblePolicyBrief, briefSkeletonMaxBulletLength, briefSkeletonMaxBullets, briefSkeletonMaxHeadingLength, briefSkeletonMaxSections, policyBriefFingerprint, type BriefSkeleton } from './policy-brief';
import { generateBriefSkeleton, type BriefAiRunner, type BriefSkeletonNote, type BriefSkeletonReference } from './policy-brief-skeleton.server';
import { createPolicyFiles, PolicyFileError } from './policy-files.server';
import { allowedWorkspaceMember } from './workspace-permissions';
import { createPolicyGazette } from './policy-gazette.server';
import type { ResolvedWorkspace } from './workspace-access.server';

const language = z.enum(['en', 'fr']);
const uuid = z.uuid();
const unique = (keys: string[]) => new Set(keys).size === keys.length;
const pageSize = 20;
const maximumBriefBytes = 256 * 1024;

export const savePolicyBriefInput = z.object({
  operationId: uuid,
  language,
  sourceKeys: z.array(z.string().min(1).max(1500)).min(1).max(24).refine(unique),
  noteIds: z.array(uuid).max(20).refine(unique),
  checkKeys: z.array(z.string().min(1).max(100)).max(10).refine(unique),
  skeleton: z.object({ sections: z.array(z.object({
    heading: z.string().trim().min(1).max(briefSkeletonMaxHeadingLength),
    bullets: z.array(z.object({
      text: z.string().trim().min(1).max(briefSkeletonMaxBulletLength),
      sourceKey: z.string().min(1).max(1500).optional(),
    })).max(briefSkeletonMaxBullets),
  })).max(briefSkeletonMaxSections) }).optional(),
  expectedFingerprint: z.string().regex(/^[a-f0-9]{64}$/u),
});

export const briefSkeletonRequestInput = z.object({
  language,
  sourceKeys: z.array(z.string().min(1).max(1500)).min(1).max(24).refine(unique),
  noteIds: z.array(uuid).max(20).refine(unique),
});

function skeletonKeysInSelection(skeleton: BriefSkeleton, sourceKeys: readonly string[]): boolean {
  const allowed = new Set(sourceKeys);
  return skeleton.sections.every(section => section.bullets.every(bullet => !bullet.sourceKey || allowed.has(bullet.sourceKey)));
}

type FileActor = { workspaceId: string; userId: string; fileId: string };
export type SavePolicyBriefInput = z.infer<typeof savePolicyBriefInput>;
export type SavedPolicyBriefSummary = { id: string; title: string; firstLine: string; sourceCount: number; noteCount: number;
  language: z.infer<typeof language>; author: string; savedAt: number };
export type SavedPolicyBrief = SavedPolicyBriefSummary & {
  text: string; snapshot: Omit<ReturnType<typeof assemblePolicyBrief>, 'text'>;
};
type BriefRow = SavedPolicyBriefSummary & { text: string; snapshotJson: string };

const readable = allowedWorkspaceMember('workspace.read');
const writable = `${readable} AND ${allowedWorkspaceMember('workspace.policy.write')}`;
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

function selectedRows<T>(keys: readonly string[], rows: readonly T[], keyFor: (row: T) => string) {
  const expected = new Set(keys);
  const result = rows.filter(row => expected.delete(keyFor(row)));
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
    const snapshot: SavedPolicyBrief['snapshot'] = JSON.parse(snapshotJson);
    return { ...brief, snapshot };
  }

  async function replay(actor: FileActor, id: string, fingerprint: string) {
    const prior = await database.prepare(`SELECT author_id AS authorId, request_fingerprint AS fingerprint
      FROM policy_file_saved_brief WHERE workspace_id = ?1 AND file_id = ?3 AND id = ?4 AND ${writable}`)
      .bind(...actorArgs(actor), id).first<{ authorId: string; fingerprint: string }>();
    if (!prior) return null;
    if (prior.authorId !== actor.userId || prior.fingerprint !== fingerprint) throw new PolicyFileError('already-submitted');
    return { id, outcome: 'existing' as const };
  }

  async function assembleSelection(actor: FileActor, selection: SavePolicyBriefInput, sources: z.infer<typeof briefSourceKeySchema>[],
    checkIds: string[]) {
    const statuteIds = sources.filter(([isGazette]) => !isGazette).map(([, id]) => id);
    const gazetteIds = sources.filter(([isGazette]) => isGazette).map(([, id]) => id);
    const [{ file, evidence, notes }, observations, checkResults] = await Promise.all([
      files.read(actor, { sourceIds: statuteIds, noteIds: selection.noteIds }),
      gazetteIds.length > 0 ? gazette.references(actor, gazetteIds) : [],
      checkIds.length > 0 ? files.readSelectedCheckResults(actor, checkIds) : [],
    ]);
    const checks = selectedRows(selection.checkKeys, checkResults, ({ watch }) => briefCheckKey(watch));
    const brief = assemblePolicyBrief({ title: file.title, language: selection.language,
      sources: selectedRows(selection.sourceKeys, [...evidence.map(({ sourceId, language: sourceLanguage, citation, sourceUrl }) =>
        ({ sourceId, language: sourceLanguage, citation, sourceUrl })), ...observations], briefSourceKey),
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
    const keys = parseKeys(selection.sourceKeys, briefSourceKeySchema);
    const checks = parseKeys(selection.checkKeys, briefCheckKeySchema);
    if (selection.skeleton && !skeletonKeysInSelection(selection.skeleton, selection.sourceKeys)) {
      throw new PolicyFileError('invalid');
    }
    const fingerprint = await policyBriefFingerprint(JSON.stringify([1, selection.language, selection.expectedFingerprint,
      [...selection.sourceKeys].sort(), [...selection.noteIds].sort(), [...selection.checkKeys].sort(), selection.skeleton ?? null]));
    const existing = await replay(actor, selection.operationId, fingerprint);
    if (existing) return existing;

    const { title, text, checkResults, ...snapshot } = await assembleSelection(actor, selection, keys, checks.map(([id]) => id));
    const snapshotJson = JSON.stringify(snapshot);
    if (new TextEncoder().encode(text).byteLength + new TextEncoder().encode(snapshotJson).byteLength > maximumBriefBytes) {
      throw new PolicyFileError('invalid');
    }
    if (await policyBriefFingerprint(text) !== selection.expectedFingerprint) throw new PolicyFileError('already-submitted');

    // Check file, actor, and current selections in the same statement that creates the immutable snapshot.
    const inserted = await database.prepare(`INSERT INTO policy_file_saved_brief(
        workspace_id, file_id, id, title, language, author_id, author_name, saved_at, request_fingerprint, copy_text, snapshot_json)
      SELECT file.workspace_id, file.id, ?4, file.title, ?5, author.id, author.name, ?6, ?7, ?8, ?9
      FROM policy_file AS file JOIN user AS author ON author.id = ?2
      WHERE file.workspace_id = ?1 AND file.id = ?3 AND file.title = ?10 AND ${writable}
      AND NOT EXISTS (SELECT 1 FROM json_each(?11) AS source
        WHERE CASE json_extract(source.value, '$[0]')
          WHEN 1 THEN NOT EXISTS (SELECT 1 FROM policy_file_gazette_reference AS reference
            WHERE reference.workspace_id = ?1 AND reference.file_id = ?3 AND reference.event_key = json_extract(source.value, '$[1]')
              AND reference.language = json_extract(source.value, '$[2]'))
          ELSE NOT EXISTS (SELECT 1 FROM policy_file_evidence AS evidence
            WHERE evidence.workspace_id = ?1 AND evidence.file_id = ?3 AND evidence.corpus_id IN ('statutes-canada','parlvu-hoc')
              AND evidence.source_id = json_extract(source.value, '$[1]') AND evidence.language = json_extract(source.value, '$[2]'))
        END)
      AND NOT EXISTS (SELECT 1 FROM json_each(?12) AS picked
        WHERE NOT EXISTS (SELECT 1 FROM policy_file_note AS note
          WHERE note.workspace_id = ?1 AND note.file_id = ?3 AND note.id = picked.value))
      AND NOT EXISTS (SELECT 1 FROM json_each(?13) AS picked
        WHERE NOT EXISTS (SELECT 1 FROM policy_file_watch AS watch
          WHERE watch.workspace_id = ?1 AND watch.file_id = ?3 AND watch.id = json_extract(picked.value, '$[0]')
            AND watch.last_result = json_extract(picked.value, '$[1]')))
      ON CONFLICT(workspace_id, file_id, id) DO NOTHING RETURNING id`)
      .bind(...actorArgs(actor), selection.operationId, selection.language, Date.now(), fingerprint, text, snapshotJson, title,
        JSON.stringify(keys), JSON.stringify(selection.noteIds), JSON.stringify(checkResults)).first<{ id: string }>();
    if (inserted) return { id: inserted.id, outcome: 'saved' as const };
    await files.requireLookupAccess(actor);
    const concurrent = await replay(actor, selection.operationId, fingerprint);
    if (concurrent) return concurrent;
    throw new PolicyFileError('already-submitted');
  }

  async function skeleton(actor: FileActor, input: unknown) {
    await files.requireLookupAccess(actor);
    const parsed = briefSkeletonRequestInput.safeParse(input);
    if (!parsed.success) throw new PolicyFileError('invalid');
    const { language, sourceKeys, noteIds } = parsed.data;
    const keys = parseKeys(sourceKeys, briefSourceKeySchema);
    const stub = { operationId: crypto.randomUUID(), language, sourceKeys, noteIds,
      checkKeys: [] as string[], expectedFingerprint: '0'.repeat(64) };
    const loaded = await assembleSelection(actor, stub, keys, []);
    const references: BriefSkeletonReference[] = loaded.references.map(({ number, source }) => ({
      number, sourceKey: briefSourceKey(source), citation: source.citation,
      sourceUrl: source.sourceUrl, gazette: Boolean(source.gazette),
    }));
    const skeletonNotes: BriefSkeletonNote[] = loaded.notes.map(({ note }) => ({ id: note.id, body: note.body, author: note.author }));
    return generateBriefSkeleton({ ai, language, title: loaded.title, references, notes: skeletonNotes });
  }

  return { list, read, save, skeleton };
}
