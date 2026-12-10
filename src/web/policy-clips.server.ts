import { z } from 'zod';
import { PolicyFileError } from './policy-files.server';
import { authorizeWorkspace, createWorkspaceAccess, type ResolvedWorkspace } from './workspace-access.server';
import { allowedWorkspaceMember } from './workspace-permissions';

type Actor = { userId: string; workspaceId: string };
export type ClipActor = Actor & { fileId: string };

export const clipConfidences = ['high', 'medium', 'low', 'unknown'] as const;
export type ClipConfidence = typeof clipConfidences[number];
export type ClipClockSource = 'stream' | 'asr' | 'wall';
export type ClipLanguage = 'en' | 'fr' | 'und';
export type ClipTrack = 'fl' | 'en' | 'fr';

const confidence = z.enum(clipConfidences);
const language = z.enum(['en', 'fr', 'und']);
const track = z.enum(['fl', 'en', 'fr']);

export const clipExcerptForm = z.object({
  language,
  track,
  startMs: z.int(),
  endMs: z.int(),
  text: z.string().max(4000),
  asrModel: z.string().optional(),
  asrVersion: z.string().optional(),
  confidenceFlag: confidence.optional(),
}).refine(excerpt => excerpt.endMs > excerpt.startMs, { path: ['endMs'], message: 'end-after-start' });

export const saveClipForm = z.object({
  operationId: z.uuid(),
  sessionKey: z.string().trim().min(1),
  channel: z.string().trim().min(1),
  officialUrl: z.string().trim().min(1).max(1500),
  inMs: z.int(),
  outMs: z.int(),
  clockSource: z.enum(['stream', 'asr', 'wall']),
  asrOffsetMs: z.int().default(0),
  note: z.string().trim().max(4000).optional(),
  asrModel: z.string().optional(),
  asrVersion: z.string().optional(),
  confidenceFlag: confidence.optional(),
  transcriptAvailable: z.boolean(),
  officialRecordUrl: z.string().trim().max(1500).optional(),
  // A clip saved without a transcript has no excerpts; with one, at least one is required.
  excerpts: z.array(clipExcerptForm),
}).refine(clip => clip.outMs > clip.inMs, { path: ['outMs'], message: 'out-after-in' })
  .refine(clip => !clip.transcriptAvailable || clip.excerpts.length > 0,
    { path: ['excerpts'], message: 'excerpts-required' });

export type ClipExcerptInput = z.input<typeof clipExcerptForm>;
export type SaveClipInput = z.input<typeof saveClipForm>;
export type SaveClipResult = { result: 'saved' | 'already-submitted' | 'duplicate'; clipId: string };

export type ClipExcerpt = {
  id: string;
  language: ClipLanguage | null;
  track: ClipTrack | null;
  startMs: number;
  endMs: number;
  text: string;
  asrModel: string | null;
  asrVersion: string | null;
  confidenceFlag: ClipConfidence | null;
};

export type ClipRecord = {
  id: string;
  sessionKey: string;
  channel: string;
  officialUrl: string;
  inMs: number;
  outMs: number;
  clockSource: ClipClockSource;
  asrOffsetMs: number;
  note: string | null;
  author: string | null;
  createdAt: number;
  asrModel: string | null;
  asrVersion: string | null;
  confidenceFlag: ClipConfidence | null;
  transcriptAvailable: boolean;
  officialRecordUrl: string | null;
  excerpts: ClipExcerpt[];
};

export type ClipListInput = { fileId: string; limit?: number; offset?: number };

function pageNumber(value: number | undefined, fallback: number, minimum: number, maximum: number) {
  if (value === undefined || !Number.isFinite(value)) return fallback;
  return Math.min(Math.max(Math.trunc(value), minimum), maximum);
}

type ExcerptValues = Omit<ClipExcerpt, 'id'>;
type StoredExcerpt = ClipExcerpt & { clipId: string };
type StoredClip = Omit<ClipRecord, 'excerpts' | 'transcriptAvailable'> & { transcriptAvailable: number };
type NormalizedClip = Omit<StoredClip, 'id' | 'createdAt' | 'author' | 'transcriptAvailable'> & {
  operationId: string;
  transcriptAvailable: 0 | 1;
  excerpts: ExcerptValues[];
};

function normalizeClip(input: z.output<typeof saveClipForm>): NormalizedClip {
  const text = (value: string | undefined) => value && value.length > 0 ? value : null;
  return {
    operationId: input.operationId,
    sessionKey: input.sessionKey,
    channel: input.channel,
    officialUrl: input.officialUrl,
    inMs: input.inMs,
    outMs: input.outMs,
    clockSource: input.clockSource,
    asrOffsetMs: input.asrOffsetMs,
    note: text(input.note),
    asrModel: text(input.asrModel),
    asrVersion: text(input.asrVersion),
    confidenceFlag: input.confidenceFlag ?? null,
    transcriptAvailable: input.transcriptAvailable ? 1 : 0,
    officialRecordUrl: text(input.officialRecordUrl),
    excerpts: input.excerpts.map(excerpt => ({
      language: excerpt.language,
      track: excerpt.track,
      startMs: excerpt.startMs,
      endMs: excerpt.endMs,
      text: excerpt.text,
      asrModel: text(excerpt.asrModel),
      asrVersion: text(excerpt.asrVersion),
      confidenceFlag: excerpt.confidenceFlag ?? null,
    })),
  };
}

function excerptSignature(excerpts: readonly ExcerptValues[]) {
  return JSON.stringify(excerpts
    .map(excerpt => [excerpt.language, excerpt.track, excerpt.startMs, excerpt.endMs, excerpt.text,
      excerpt.asrModel, excerpt.asrVersion, excerpt.confidenceFlag])
    .sort((left, right) => JSON.stringify(left).localeCompare(JSON.stringify(right))));
}

function clipsMatch(stored: StoredClip, storedExcerpts: readonly ExcerptValues[], clip: NormalizedClip) {
  return stored.sessionKey === clip.sessionKey && stored.channel === clip.channel
    && stored.officialUrl === clip.officialUrl && stored.inMs === clip.inMs && stored.outMs === clip.outMs
    && stored.clockSource === clip.clockSource && stored.asrOffsetMs === clip.asrOffsetMs
    && stored.note === clip.note && stored.asrModel === clip.asrModel && stored.asrVersion === clip.asrVersion
    && stored.confidenceFlag === clip.confidenceFlag
    && stored.transcriptAvailable === clip.transcriptAvailable
    && stored.officialRecordUrl === clip.officialRecordUrl
    && excerptSignature(storedExcerpts) === excerptSignature(clip.excerpts);
}

function clipRecord(stored: StoredClip, excerpts: readonly StoredExcerpt[]): ClipRecord {
  const { transcriptAvailable, ...clip } = stored;
  return {
    ...clip,
    transcriptAvailable: transcriptAvailable === 1,
    excerpts: excerpts.map(({ clipId: _clipId, ...excerpt }) => excerpt),
  };
}

export function createPolicyClips(database: D1Database, options: { now?: () => number } = {}) {
  const access = createWorkspaceAccess(database);
  const now = options.now ?? Date.now;

  async function findOverlap(actor: ClipActor, clip: NormalizedClip) {
    const row = await database.prepare(`SELECT id FROM policy_file_clip
      WHERE workspace_id = ?1 AND file_id = ?3 AND session_key = ?4
        AND NOT (?6 <= in_ms OR ?5 >= out_ms) AND operation_id <> ?7
        AND ${allowedWorkspaceMember('workspace.read')} AND ${allowedWorkspaceMember('workspace.policy.write')}
      ORDER BY created_at DESC, id LIMIT 1`)
      .bind(actor.workspaceId, actor.userId, actor.fileId, clip.sessionKey, clip.inMs, clip.outMs, clip.operationId)
      .first<{ id: string }>();
    return row?.id ?? null;
  }

  async function insertClip(actor: ClipActor, clip: NormalizedClip, createdAt: number) {
    const row = await database.prepare(`INSERT INTO policy_file_clip(
        id, workspace_id, file_id, session_key, channel, official_url, in_ms, out_ms, clock_source,
        asr_offset_ms, note, author_id, created_at, operation_id, asr_model, asr_version, confidence_flag,
        transcript_available, official_record_url)
      SELECT ?4, file.workspace_id, file.id, ?5, ?6, ?7, ?8, ?9, ?10, ?11, ?12, ?2, ?13, ?14, ?15, ?16, ?17, ?18, ?19
      FROM policy_file AS file
      WHERE file.workspace_id = ?1 AND file.id = ?3
        AND ${allowedWorkspaceMember('workspace.read')} AND ${allowedWorkspaceMember('workspace.policy.write')}
      ON CONFLICT(workspace_id, file_id, operation_id) DO NOTHING RETURNING id`)
      .bind(actor.workspaceId, actor.userId, actor.fileId, crypto.randomUUID(), clip.sessionKey, clip.channel,
        clip.officialUrl, clip.inMs, clip.outMs, clip.clockSource, clip.asrOffsetMs, clip.note, createdAt,
        clip.operationId, clip.asrModel, clip.asrVersion, clip.confidenceFlag, clip.transcriptAvailable,
        clip.officialRecordUrl)
      .first<{ id: string }>();
    return row?.id ?? null;
  }

  async function insertExcerpts(clipId: string, clip: NormalizedClip, createdAt: number) {
    // D1 refuses an empty batch, and a clip saved without a transcript has no excerpts.
    if (clip.excerpts.length === 0) return;
    const statements = clip.excerpts.map(excerpt => database.prepare(`INSERT INTO policy_file_clip_excerpt(
        id, clip_id, language, track, start_ms, end_ms, text, asr_model, asr_version, confidence_flag, created_at)
      VALUES (?1, ?2, ?3, ?4, ?5, ?6, ?7, ?8, ?9, ?10, ?11)`)
      .bind(crypto.randomUUID(), clipId, excerpt.language, excerpt.track, excerpt.startMs, excerpt.endMs,
        excerpt.text, excerpt.asrModel, excerpt.asrVersion, excerpt.confidenceFlag, createdAt));
    try {
      await database.batch(statements);
    } catch (error) {
      // The clip row is one statement and the excerpts are one batch, so a failed batch is the only
      // partial state. Remove the just-inserted clip (excerpts cascade) rather than leave it headerless.
      await database.prepare('DELETE FROM policy_file_clip WHERE id = ?').bind(clipId).run().catch(() => undefined);
      throw error;
    }
  }

  async function readExcerpts(clipIds: readonly string[]) {
    const excerpts = new Map<string, StoredExcerpt[]>();
    if (clipIds.length === 0) return excerpts;
    const { results } = await database.prepare(`SELECT id, clip_id AS clipId, language, track,
        start_ms AS startMs, end_ms AS endMs, text, asr_model AS asrModel, asr_version AS asrVersion,
        confidence_flag AS confidenceFlag
      FROM policy_file_clip_excerpt WHERE clip_id IN (SELECT value FROM json_each(?1))
      ORDER BY start_ms, end_ms, id`).bind(JSON.stringify(clipIds)).all<StoredExcerpt>();
    for (const excerpt of results) {
      const list = excerpts.get(excerpt.clipId) ?? [];
      list.push(excerpt);
      excerpts.set(excerpt.clipId, list);
    }
    return excerpts;
  }

  async function readReplay(actor: ClipActor, clip: NormalizedClip): Promise<SaveClipResult> {
    await access.requireWorkspace(actor, 'write-policy');
    const file = await database.prepare('SELECT id FROM policy_file WHERE workspace_id = ? AND id = ?')
      .bind(actor.workspaceId, actor.fileId).first<{ id: string }>();
    if (!file) throw new PolicyFileError('not-found');
    const stored = await database.prepare(`SELECT clip.id, clip.session_key AS sessionKey, clip.channel,
        clip.official_url AS officialUrl, clip.in_ms AS inMs, clip.out_ms AS outMs, clip.clock_source AS clockSource,
        clip.asr_offset_ms AS asrOffsetMs, clip.note, author.name AS author, clip.asr_model AS asrModel,
        clip.asr_version AS asrVersion, clip.confidence_flag AS confidenceFlag,
        clip.transcript_available AS transcriptAvailable, clip.official_record_url AS officialRecordUrl
      FROM policy_file_clip AS clip LEFT JOIN user AS author ON author.id = clip.author_id
      WHERE clip.workspace_id = ?1 AND clip.file_id = ?3 AND clip.operation_id = ?4
        AND ${allowedWorkspaceMember('workspace.read')} AND ${allowedWorkspaceMember('workspace.policy.write')}`)
      .bind(actor.workspaceId, actor.userId, actor.fileId, clip.operationId).first<StoredClip>();
    if (!stored) throw new PolicyFileError('not-found');
    const excerpts = await readExcerpts([stored.id]);
    return { result: clipsMatch(stored, excerpts.get(stored.id) ?? [], clip) ? 'saved' : 'already-submitted', clipId: stored.id };
  }

  async function saveClip(actor: ClipActor, input: SaveClipInput): Promise<SaveClipResult> {
    await access.requireWorkspace(actor, 'write-policy');
    const parsed = saveClipForm.safeParse(input);
    if (!parsed.success) throw new PolicyFileError('invalid');
    const clip = normalizeClip(parsed.data);
    const duplicate = await findOverlap(actor, clip);
    if (duplicate) return { result: 'duplicate', clipId: duplicate };
    const createdAt = now();
    const inserted = await insertClip(actor, clip, createdAt);
    if (!inserted) return readReplay(actor, clip);
    await insertExcerpts(inserted, clip, createdAt);
    return { result: 'saved', clipId: inserted };
  }

  async function listClips(actor: Actor, input: ClipListInput, resolved?: ResolvedWorkspace) {
    const workspace = await authorizeWorkspace(access, actor, resolved);
    const limit = pageNumber(input.limit, 50, 1, 100);
    const offset = pageNumber(input.offset, 0, 0, Number.MAX_SAFE_INTEGER);
    const [file, clips] = await database.batch<{ id: string; title: string } | StoredClip>([
      database.prepare(`SELECT id, title FROM policy_file
        WHERE workspace_id = ?1 AND id = ?3 AND ${allowedWorkspaceMember('workspace.read')}`)
        .bind(actor.workspaceId, actor.userId, input.fileId),
      database.prepare(`SELECT clip.id, clip.session_key AS sessionKey, clip.channel, clip.official_url AS officialUrl,
          clip.in_ms AS inMs, clip.out_ms AS outMs, clip.clock_source AS clockSource,
          clip.asr_offset_ms AS asrOffsetMs, clip.note, author.name AS author, clip.created_at AS createdAt,
          clip.asr_model AS asrModel, clip.asr_version AS asrVersion, clip.confidence_flag AS confidenceFlag,
          clip.transcript_available AS transcriptAvailable, clip.official_record_url AS officialRecordUrl
        FROM policy_file_clip AS clip LEFT JOIN user AS author ON author.id = clip.author_id
        WHERE clip.workspace_id = ?1 AND clip.file_id = ?3 AND ${allowedWorkspaceMember('workspace.read')}
        ORDER BY clip.created_at DESC, clip.id LIMIT ?4 OFFSET ?5`)
        .bind(actor.workspaceId, actor.userId, input.fileId, limit, offset),
    ]);
    const record = file.results[0] as { id: string; title: string } | undefined;
    if (!record) throw new PolicyFileError('not-found');
    const rows = clips.results as StoredClip[];
    const excerpts = await readExcerpts(rows.map(row => row.id));
    return { workspace, file: record, clips: rows.map(row => clipRecord(row, excerpts.get(row.id) ?? [])) };
  }

  /** The same file and read gate as listClips, without loading clips or excerpts. */
  async function countClips(actor: Actor, input: { fileId: string }, resolved?: ResolvedWorkspace) {
    await authorizeWorkspace(access, actor, resolved);
    const row = await database.prepare(`SELECT (SELECT count(*) FROM policy_file_clip AS clip
        WHERE clip.workspace_id = ?1 AND clip.file_id = ?3 AND ${allowedWorkspaceMember('workspace.read')}) AS total
      FROM policy_file AS file
      WHERE file.workspace_id = ?1 AND file.id = ?3 AND ${allowedWorkspaceMember('workspace.read')}`)
      .bind(actor.workspaceId, actor.userId, input.fileId).first<{ total: number }>();
    if (!row) throw new PolicyFileError('not-found');
    return row.total;
  }

  return { saveClip, listClips, countClips };
}
