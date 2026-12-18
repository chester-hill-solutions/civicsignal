import { splitSqlStatements } from './helpers/home-migrations';
import { readFile } from 'node:fs/promises';
import { Miniflare } from 'miniflare';
import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import { createPolicyClips, type ClipExcerptInput, type SaveClipInput } from '../src/web/policy-clips.server';
import { createPolicyFiles } from '../src/web/policy-files.server';

const owner = { workspaceId: 'workspace-a', userId: 'owner' };
const writer = { workspaceId: 'workspace-a', userId: 'writer' };
const viewer = { workspaceId: 'workspace-a', userId: 'viewer' };
const outsider = { workspaceId: 'workspace-a', userId: 'outsider' };
const other = { workspaceId: 'workspace-b', userId: 'owner' };

const authMigrations = ['0001_browser_auth.sql', '0002_workspace_membership.sql',
  '0003_workspace_policy_files.sql', '0019_policy_file_clips.sql'];

async function migrate(db: D1Database, migrations: readonly string[]) {
  for (const migration of migrations) {
    const ddl = await readFile(`services/home/auth-migrations/${migration}`, 'utf8');
    await db.batch(splitSqlStatements(ddl).map(statement => db.prepare(statement)));
  }
}

function excerpt(overrides: Partial<ClipExcerptInput> = {}): ClipExcerptInput {
  return { language: 'en', track: 'fl', startMs: 1000, endMs: 4000, text: 'The minister said…',
    asrModel: '@cf/openai/whisper', asrVersion: '2026-11', confidenceFlag: 'medium', ...overrides };
}

function clipInput(operationId: string, overrides: Partial<SaveClipInput> = {}): SaveClipInput {
  return {
    operationId,
    sessionKey: 'hoc-2026-12-07',
    channel: 'HoC Sitting No. 180',
    officialUrl: 'https://parlavu.parl.gc.ca/en/player?stream=floor',
    inMs: 1000,
    outMs: 5000,
    clockSource: 'asr',
    asrOffsetMs: 250,
    note: 'Minister on the clause',
    asrModel: '@cf/openai/whisper',
    asrVersion: '2026-11',
    confidenceFlag: 'medium',
    transcriptAvailable: true,
    excerpts: [excerpt()],
    ...overrides,
  };
}

const clipColumns = ['id', 'workspace_id', 'file_id', 'session_key', 'channel', 'official_url', 'in_ms', 'out_ms',
  'clock_source', 'asr_offset_ms', 'note', 'author_id', 'created_at', 'operation_id', 'asr_model', 'asr_version',
  'confidence_flag', 'transcript_available', 'official_record_url'] as const;
const excerptColumns = ['id', 'clip_id', 'language', 'track', 'start_ms', 'end_ms', 'text', 'asr_model',
  'asr_version', 'confidence_flag', 'created_at'] as const;

type ColumnValue = string | number | null;

describe.runIf(process.env.CIVICSIGNAL_WORKERD_TESTS === '1')('ParlVu clip records in D1', () => {
  const name = 'civicsignal-parlvu-clips';
  let worker: Miniflare;
  let db: D1Database;
  let files: ReturnType<typeof createPolicyFiles>;
  let clips: ReturnType<typeof createPolicyClips>;
  let clock = 0;

  function rawClip(fileId: string, overrides: Partial<Record<typeof clipColumns[number], ColumnValue>> = {}) {
    const row: Record<typeof clipColumns[number], ColumnValue> = {
      id: crypto.randomUUID(), workspace_id: 'workspace-a', file_id: fileId, session_key: 'session-1',
      channel: 'HoC Sitting No. 180', official_url: 'https://parlavu.parl.gc.ca/en/player', in_ms: 0, out_ms: 1000,
      clock_source: 'stream', asr_offset_ms: 0, note: null, author_id: null, created_at: 1,
      operation_id: crypto.randomUUID(), asr_model: null, asr_version: null, confidence_flag: null,
      transcript_available: 1, official_record_url: null, ...overrides,
    };
    return db.prepare(`INSERT INTO policy_file_clip(${clipColumns.join(', ')})
      VALUES (${clipColumns.map(() => '?').join(', ')})`).bind(...clipColumns.map(column => row[column]));
  }

  function rawExcerpt(clipId: string, overrides: Partial<Record<typeof excerptColumns[number], ColumnValue>> = {}) {
    const row: Record<typeof excerptColumns[number], ColumnValue> = {
      id: crypto.randomUUID(), clip_id: clipId, language: 'en', track: 'fl', start_ms: 0, end_ms: 1000,
      text: 'Spoken text', asr_model: null, asr_version: null, confidence_flag: null, created_at: 1, ...overrides,
    };
    return db.prepare(`INSERT INTO policy_file_clip_excerpt(${excerptColumns.join(', ')})
      VALUES (${excerptColumns.map(() => '?').join(', ')})`).bind(...excerptColumns.map(column => row[column]));
  }

  async function newFile(title: string, actor = owner) {
    return files.create({ ...actor, operationId: crypto.randomUUID(), title });
  }

  async function fileClips(fileId: string) {
    return (await db.prepare('SELECT count(*) AS total FROM policy_file_clip WHERE workspace_id = ? AND file_id = ?')
      .bind('workspace-a', fileId).first<{ total: number }>())?.total ?? 0;
  }

  async function fileExcerpts(fileId: string) {
    return (await db.prepare(`SELECT count(*) AS total FROM policy_file_clip_excerpt
      WHERE clip_id IN (SELECT id FROM policy_file_clip WHERE workspace_id = ? AND file_id = ?)`)
      .bind('workspace-a', fileId).first<{ total: number }>())?.total ?? 0;
  }

  beforeAll(async () => {
    worker = new Miniflare({ telemetry: { enabled: false }, workers: [{ config: {
      name, compatibilityDate: '2026-10-22', env: { DB: { type: 'd1', id: name, dev: { remote: false } } },
      manifest: { mainModule: 'worker.js', modules: { 'worker.js': {
        type: 'esm', contents: 'export default { fetch() { return new Response(null); } };',
      } } },
    } }] });
    db = await worker.getD1Database('DB', name);
    await migrate(db, authMigrations);
    await db.batch([
      db.prepare("INSERT INTO workspace(id, name) VALUES ('workspace-a', 'Research'), ('workspace-b', 'Other')"),
      db.prepare(`INSERT INTO user(id, name, email, email_verified) VALUES
        ('owner','Owner','owner@chsolutions.ca',1), ('writer','Writer','writer@chsolutions.ca',1),
        ('viewer','Viewer','viewer@chsolutions.ca',1), ('outsider','Staff outsider','outsider@chsolutions.ca',1),
        ('owner-b','Owner B','owner-b@chsolutions.ca',1)`),
      db.prepare(`INSERT INTO workspace_member(id, workspace_id, user_id, role_id) VALUES
        ('owner-a','workspace-a','owner','owner'), ('writer-a','workspace-a','writer','member'),
        ('viewer-a','workspace-a','viewer','viewer'), ('owner-b','workspace-b','owner-b','owner')`),
    ]);
    files = createPolicyFiles(db);
    clips = createPolicyClips(db, { now: () => ++clock });
  });
  afterAll(async () => { await worker?.dispose(); });

  it('applies the clip migration with the documented columns, checks, foreign keys and indexes', async () => {
    const fileId = await newFile('Migration structure');
    const columns = async (table: string) =>
      (await db.prepare(`PRAGMA table_info(${table})`).all<{ name: string }>()).results.map(row => row.name);
    expect(await columns('policy_file_clip')).toEqual([...clipColumns]);
    expect(await columns('policy_file_clip_excerpt')).toEqual([...excerptColumns]);

    const clipForeignKeys = (await db.prepare('PRAGMA foreign_key_list(policy_file_clip)')
      .all<{ table: string, from: string, to: string, on_delete: string }>()).results;
    expect(clipForeignKeys).toEqual(expect.arrayContaining([
      expect.objectContaining({ table: 'policy_file', from: 'file_id', to: 'id', on_delete: 'CASCADE' }),
      expect.objectContaining({ table: 'user', from: 'author_id', to: 'id', on_delete: 'SET NULL' }),
    ]));
    const excerptForeignKeys = (await db.prepare('PRAGMA foreign_key_list(policy_file_clip_excerpt)')
      .all<{ table: string, from: string, to: string, on_delete: string }>()).results;
    expect(excerptForeignKeys).toEqual([expect.objectContaining({
      table: 'policy_file_clip', from: 'clip_id', to: 'id', on_delete: 'CASCADE',
    })]);

    const clipIndexes = (await db.prepare('PRAGMA index_list(policy_file_clip)')
      .all<{ name: string, unique: number }>()).results;
    expect(clipIndexes.map(index => index.name)).toEqual(expect.arrayContaining([
      'policy_file_clip_file_created', 'policy_file_clip_overlap',
    ]));
    const uniqueIndexes = clipIndexes.filter(index => index.unique === 1).map(index => index.name);
    const indexedColumns = await Promise.all(uniqueIndexes.map(async index =>
      (await db.prepare(`PRAGMA index_info(${index})`).all<{ name: string }>()).results.map(row => row.name)));
    expect(indexedColumns).toContainEqual(['workspace_id', 'file_id', 'operation_id']);
    const excerptIndexes = (await db.prepare('PRAGMA index_list(policy_file_clip_excerpt)')
      .all<{ name: string }>()).results;
    expect(excerptIndexes.map(index => index.name)).toContain('policy_file_clip_excerpt_clip');

    const clipId = crypto.randomUUID();
    await rawClip(fileId, { id: clipId }).run();
    await rawExcerpt(clipId).run();
    for (const invalid of [{ out_ms: 0 }, { clock_source: 'page' }, { official_url: '' },
      { official_url: 'x'.repeat(1501) }, { note: 'x'.repeat(4001) }, { confidence_flag: 'certain' },
      { transcript_available: 2 }, { file_id: 'missing' }]) {
      await expect(rawClip(fileId, invalid).run()).rejects.toThrow();
    }
    for (const invalid of [{ end_ms: 0 }, { text: 'x'.repeat(4001) }, { language: 'es' }, { track: 'de' }]) {
      await expect(rawExcerpt(clipId, invalid).run()).rejects.toThrow();
    }
  });

  it('saves one clip with its excerpts and replays the same operation id as saved', async () => {
    const fileId = await newFile('Replay');
    const input = clipInput(crypto.randomUUID(), { excerpts: [excerpt(), excerpt({ startMs: 4000, endMs: 6000, text: 'Second line' })] });
    const first = await clips.saveClip({ ...writer, fileId }, input);
    expect(first.result).toBe('saved');
    expect(await fileClips(fileId)).toBe(1);
    expect(await fileExcerpts(fileId)).toBe(2);
    await expect(clips.saveClip({ ...writer, fileId }, input)).resolves.toEqual(first);
    expect(await fileClips(fileId)).toBe(1);
    expect(await fileExcerpts(fileId)).toBe(2);
  });

  it('rejects different content under the same operation id without a second row', async () => {
    const fileId = await newFile('Different content');
    const operationId = crypto.randomUUID();
    const first = await clips.saveClip({ ...writer, fileId }, clipInput(operationId));
    expect(first.result).toBe('saved');
    await expect(clips.saveClip({ ...writer, fileId }, clipInput(operationId, { note: 'Changed note' })))
      .resolves.toEqual({ result: 'already-submitted', clipId: first.clipId });
    await expect(clips.saveClip({ ...writer, fileId }, clipInput(operationId, {
      excerpts: [excerpt({ text: 'Changed excerpt' })],
    }))).resolves.toEqual({ result: 'already-submitted', clipId: first.clipId });
    expect(await fileClips(fileId)).toBe(1);
  });

  it('detects overlapping and nested clips while allowing touching intervals and other sessions', async () => {
    const fileId = await newFile('Overlap');
    const original = clipInput(crypto.randomUUID(), { inMs: 1000, outMs: 5000 });
    const first = await clips.saveClip({ ...writer, fileId }, original);
    expect(first.result).toBe('saved');
    await expect(clips.saveClip({ ...writer, fileId }, original)).resolves.toEqual(first);
    await expect(clips.saveClip({ ...writer, fileId }, clipInput(crypto.randomUUID(), { inMs: 4000, outMs: 6000 })))
      .resolves.toEqual({ result: 'duplicate', clipId: first.clipId });
    await expect(clips.saveClip({ ...writer, fileId }, clipInput(crypto.randomUUID(), { inMs: 2000, outMs: 3000 })))
      .resolves.toEqual({ result: 'duplicate', clipId: first.clipId });
    expect(await fileClips(fileId)).toBe(1);
    await clips.saveClip({ ...writer, fileId }, clipInput(crypto.randomUUID(), { inMs: 5000, outMs: 7000 }));
    await clips.saveClip({ ...writer, fileId }, clipInput(crypto.randomUUID(), { inMs: 500, outMs: 1000 }));
    await clips.saveClip({ ...writer, fileId }, clipInput(crypto.randomUUID(), { sessionKey: 'hoc-2026-12-08' }));
    expect(await fileClips(fileId)).toBe(4);
  });

  it('returns the existing clip id for a duplicate save so callers can still cite it', async () => {
    const fileId = await newFile('Duplicate citation target');
    const first = await clips.saveClip({ ...writer, fileId }, clipInput(crypto.randomUUID(), { inMs: 1000, outMs: 5000 }));
    expect(first.result).toBe('saved');
    const duplicate = await clips.saveClip({ ...owner, fileId }, clipInput(crypto.randomUUID(), { inMs: 4000, outMs: 6000 }));
    expect(duplicate).toEqual({ result: 'duplicate', clipId: first.clipId });
    expect(await fileClips(fileId)).toBe(1);
    const listed = await clips.listClips(viewer, { fileId });
    expect(listed.clips.map(clip => clip.id)).toEqual([first.clipId]);
  });

  it('denies viewers and non-members without writing, while viewers can read', async () => {
    const fileId = await newFile('Permissions');
    const input = clipInput(crypto.randomUUID());
    await expect(clips.saveClip({ ...viewer, fileId }, input)).rejects.toMatchObject({ status: 403 });
    await expect(clips.saveClip({ ...outsider, fileId }, input)).rejects.toMatchObject({ status: 404 });
    expect(await fileClips(fileId)).toBe(0);
    await expect(clips.listClips(viewer, { fileId })).resolves.toMatchObject({ clips: [] });
    await expect(clips.listClips(outsider, { fileId })).rejects.toMatchObject({ status: 404 });
  });

  it('rejects invalid input with a typed error and writes nothing', async () => {
    const fileId = await newFile('Invalid input');
    const base = clipInput(crypto.randomUUID());
    const invalidInputs: SaveClipInput[] = [
      { ...base, operationId: crypto.randomUUID(), outMs: base.inMs },
      { ...base, operationId: crypto.randomUUID(), note: 'x'.repeat(4001) },
      { ...base, operationId: crypto.randomUUID(), transcriptAvailable: true, excerpts: [] },
      { ...base, operationId: crypto.randomUUID(), excerpts: [excerpt({ text: 'x'.repeat(4001) })] },
      { ...base, operationId: crypto.randomUUID(), excerpts: [excerpt({ startMs: 500, endMs: 500 })] },
    ];
    for (const input of invalidInputs) {
      await expect(clips.saveClip({ ...writer, fileId }, input)).rejects.toMatchObject({ status: 400 });
    }
    expect(await fileClips(fileId)).toBe(0);
  });

  it('saves without excerpts when no transcript was available, but not when one was', async () => {
    const fileId = await newFile('No transcript');
    const saved = await clips.saveClip({ ...writer, fileId }, clipInput(crypto.randomUUID(), {
      transcriptAvailable: false, excerpts: [],
    }));
    expect(saved.result).toBe('saved');
    expect(await fileClips(fileId)).toBe(1);
    expect(await fileExcerpts(fileId)).toBe(0);
    const listed = await clips.listClips(writer, { fileId });
    expect(listed.clips[0]).toMatchObject({ transcriptAvailable: false, excerpts: [] });
    await expect(clips.saveClip({ ...writer, fileId }, clipInput(crypto.randomUUID(), {
      transcriptAvailable: true, excerpts: [],
    }))).rejects.toMatchObject({ status: 400 });
    expect(await fileClips(fileId)).toBe(1);
  });

  it('lists clips for one file newest first with their excerpts attached', async () => {
    const fileId = await newFile('Clip list');
    const otherFileId = await newFile('Other clip list');
    const firstExcerpts = [excerpt(), excerpt({ startMs: 4000, endMs: 6000, text: 'Second line' })];
    const first = await clips.saveClip({ ...writer, fileId }, clipInput(crypto.randomUUID(), {
      inMs: 0, outMs: 1000, excerpts: firstExcerpts,
    }));
    const second = await clips.saveClip({ ...writer, fileId }, clipInput(crypto.randomUUID(), { inMs: 1000, outMs: 2000 }));
    const third = await clips.saveClip({ ...owner, fileId }, clipInput(crypto.randomUUID(), { inMs: 2000, outMs: 3000 }));
    const elsewhere = await clips.saveClip({ ...writer, fileId: otherFileId }, clipInput(crypto.randomUUID()));

    const listed = await clips.listClips(viewer, { fileId });
    expect(listed.clips.map(clip => clip.id)).toEqual([third.clipId, second.clipId, first.clipId]);
    expect(listed.clips[2]).toMatchObject({ author: 'Writer', transcriptAvailable: true,
      excerpts: [{ text: firstExcerpts[0]?.text, startMs: 1000, endMs: 4000, confidenceFlag: 'medium' },
        { text: 'Second line', startMs: 4000, endMs: 6000 }] });
    expect((await clips.listClips(viewer, { fileId, limit: 1, offset: 1 })).clips.map(clip => clip.id))
      .toEqual([second.clipId]);
    expect((await clips.listClips(viewer, { fileId: otherFileId })).clips.map(clip => clip.id))
      .toEqual([elsewhere.clipId]);
  });

  it('cascades clips and excerpts when the policy file is deleted', async () => {
    const fileId = await newFile('Cascade');
    await clips.saveClip({ ...writer, fileId }, clipInput(crypto.randomUUID(), {
      excerpts: [excerpt(), excerpt({ startMs: 4000, endMs: 6000 })],
    }));
    expect(await fileClips(fileId)).toBe(1);
    expect(await fileExcerpts(fileId)).toBe(2);
    await db.prepare('DELETE FROM policy_file WHERE workspace_id = ? AND id = ?').bind('workspace-a', fileId).run();
    expect(await fileClips(fileId)).toBe(0);
    expect(await fileExcerpts(fileId)).toBe(0);
  });
});
