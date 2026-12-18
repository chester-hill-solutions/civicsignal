import { readFileSync } from 'node:fs';
import { Miniflare } from 'miniflare';
import { RouterContextProvider } from 'react-router';
import { afterAll, beforeAll, describe, expect, it, vi } from 'vitest';
import { policyBriefSourceKey } from '../src/web/brief-citation';
import { createPolicyClips } from '../src/web/policy-clips.server';
import { createPolicyFiles } from '../src/web/policy-files.server';
import { createWorkspaceAccess } from '../src/web/workspace-access.server';
import { applyHomeAuthMigrations, splitSqlStatements } from './helpers/home-migrations';
import { evaluateFeature, featureKeys, type GateConfig } from '../services/home/app/gates';
import { appEnv, type AppEnv } from '../services/home/app/env.server';
import { workspaceGateContext, type WorkspaceGate } from '../services/home/app/middleware.server';

type ActionArgs = { context: RouterContextProvider; request: Request; url: URL; params: { workspaceId: string } };
type FileActionArgs = ActionArgs & { params: { workspaceId: string; fileId: string } };
type LiveRoute = { action: (args: ActionArgs) => Promise<unknown> };
type FileRoute = { action: (args: FileActionArgs) => Promise<unknown> };
type BriefRoute = { loader: (args: FileActionArgs) => Promise<unknown> };

vi.mock('../src/web/auth.server', async importOriginal => {
  const actual = await importOriginal<typeof import('../src/web/auth.server')>();
  return { ...actual, createAppAuth: () => ({
    async requireWorkspaceUser(request: Request) {
      const id = request.headers.get('x-fixture-user');
      if (!id) throw new Error('Expected a fixture session user');
      return { user: { id, email: `${id}@example.test`, emailVerified: true },
        headers: new Headers({ 'Cache-Control': 'private, no-store' }) };
    },
  }) };
});

const liveRoute = await vi.importActual('../services/home/app/routes/workspace-live.tsx') as LiveRoute;
const policyFileRoute = await vi.importActual('../services/home/app/routes/policy-file.tsx') as FileRoute;
const policyBriefRoute = await vi.importActual('../services/home/app/routes/policy-brief.tsx') as BriefRoute;

const workspaceId = 's11-clip-brief-workspace';
const otherWorkspaceId = 's11-clip-brief-other-workspace';
const otherFileId = 's11-clip-brief-other-file';
const foreignFileId = 's11-clip-brief-foreign-file';
const sessionId = '46265:2026-12-08';
const playerUrl = 'https://senparlvu.parl.gc.ca/harmony/en/powerbrowser?fk=123&globalstreamid=7';
const secret = 's11-clip-brief-route-test-signing-secret-long-enough';

const gateConfig: GateConfig = { plan: 'enterprise', disabled: false, quotaExhausted: false,
  killSwitch: new Set(), allowlist: {}, overrides: { 'workspace.parlvu': true } };

function makeGate(database: D1Database, userId: string, disabled: readonly string[] = []): WorkspaceGate {
  const role = userId === 'viewer' ? 'viewer' : 'owner';
  const canWritePolicy = role !== 'viewer';
  const canManageMembers = role === 'owner';
  const actor = { workspaceId, role, canWritePolicy, canManageMembers };
  const features = Object.fromEntries(featureKeys.map(key =>
    [key, evaluateFeature(key, gateConfig, actor)])) as WorkspaceGate['features'];
  for (const key of disabled) {
    features[key as keyof typeof features] = { allowed: false, denial: 'feature_unavailable', source: 'kill-switch' };
  }
  return { workspaceId, workspaceName: 'S11 clip brief', userId, role, canWritePolicy, canManageMembers,
    plan: 'enterprise', headers: new Headers({ 'Cache-Control': 'private, no-store' }), database,
    access: createWorkspaceAccess(database), features };
}

function form(values: Record<string, string>) {
  const result = new FormData();
  for (const [key, value] of Object.entries(values)) result.set(key, value);
  return result;
}

function payload<T>(result: unknown): T {
  if (result && typeof result === 'object' && 'data' in result) return (result as { data: T }).data;
  return result as T;
}

describe.runIf(process.env.CIVICSIGNAL_WORKERD_TESTS === '1')('ParlVu clip to brief route in disposable D1', () => {
  const name = 'civicsignal-parlvu-clip-brief-s11';
  const captionsName = 'civicsignal-parlvu-clip-brief-s11-captions';
  let worker: Miniflare;
  let database: D1Database;
  let captionsDatabase: D1Database;
  let files: ReturnType<typeof createPolicyFiles>;
  let clips: ReturnType<typeof createPolicyClips>;

  beforeAll(async () => {
    worker = new Miniflare({ telemetry: { enabled: false }, workers: [{ config: {
      name, compatibilityDate: '2026-10-22',
      env: {
        DB: { type: 'd1', id: name, dev: { remote: false } },
        CAPTIONS_DB: { type: 'd1', id: captionsName, dev: { remote: false } },
      },
      manifest: { mainModule: 'worker.js', modules: { 'worker.js': {
        type: 'esm', contents: 'export default { fetch() { return new Response(null); } };',
      } } },
    } }] });
    database = await worker.getD1Database('DB', name);
    captionsDatabase = await worker.getD1Database('CAPTIONS_DB', name);
    const captionDdl = readFileSync(new URL('./fixtures/parlvu/captions-schema.sql', import.meta.url), 'utf8');
    await captionsDatabase.batch(splitSqlStatements(captionDdl).map(statement => captionsDatabase.prepare(statement)));
    const runId = `${sessionId}:en`;
    await captionsDatabase.prepare(`INSERT INTO caption_run
        (id, content_entity_id, event_date, title, track, mode, player_url, playlist_url, media_start_at,
         pre_roll_ms, model, status, audio_ms, speech_ms, segments, first_published_at,
         published_through_ms, updated_at, ended_at)
      VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)`)
      .bind(runId, '46265', '2026-12-08', 'HoC Sitting No. 181', 'en', 'backfill', playerUrl,
        'https://parlvuaudio02.azureedge.net/secret/Playlist.m3u8?DVR', '2026-12-08T10:00:41', 0, 'whisper',
        'complete', 100_000, 100_000, 1, 1, 100_000, 1, 1).run();
    await captionsDatabase.prepare(`INSERT INTO caption_segment
        (id, run_id, sequence, source_start_ms, source_end_ms, start_ms, end_ms, language, text,
         audio_sha256, model, observed_at, published_at, utterances_json)
      VALUES (?, ?, ?, ?, ?, ?, ?, 'en', ?, ?, 'whisper', 0, 1, NULL)`)
      .bind(`${runId}:1`, runId, 1, 0, 100_000, 0, 100_000,
        'The minister said the clause would apply.', 'sha-s11').run();

    await applyHomeAuthMigrations(database);
    await database.batch([
      database.prepare('INSERT INTO workspace(id, name) VALUES (?1, ?2), (?3, ?4)')
        .bind(workspaceId, 'S11 clip brief', otherWorkspaceId, 'S11 other'),
      database.prepare(`INSERT INTO user(id, name, email, email_verified) VALUES
        ('owner','Owner','owner@example.test',1), ('writer','Writer','writer@example.test',1),
        ('viewer','Viewer','viewer@example.test',1), ('other-owner','Other owner','other-owner@example.test',1)`),
      database.prepare(`INSERT INTO workspace_member(id, workspace_id, user_id, role_id) VALUES
        ('s11-owner',?1,'owner','owner'), ('s11-writer',?1,'writer','member'),
        ('s11-viewer',?1,'viewer','viewer'), ('s11-other-owner',?2,'other-owner','owner')`)
        .bind(workspaceId, otherWorkspaceId),
      database.prepare(`INSERT INTO policy_file(workspace_id, id, title, created_by) VALUES
        (?1, ?2, 'Other clip file', 'owner'), (?3, ?4, 'Foreign clip file', 'other-owner')`)
        .bind(workspaceId, otherFileId, otherWorkspaceId, foreignFileId),
    ]);
    files = createPolicyFiles(database);
    clips = createPolicyClips(database, { now: () => Date.parse('2026-12-08T21:30:00Z') });
  }, 120_000);

  afterAll(async () => { await worker?.dispose(); });

  async function newFile(title: string) {
    return files.create({ userId: 'owner', workspaceId, operationId: crypto.randomUUID(), title });
  }

  function liveArgs(options: {
    form?: FormData; userId?: string; language?: 'en' | 'fr'; disabled?: readonly string[];
  } = {}): ActionArgs {
    const userId = options.userId ?? 'owner';
    const url = new URL(`https://civicsignal.test/workspaces/${workspaceId}/live`);
    if (options.language === 'fr') url.searchParams.set('lang', 'fr');
    const request = new Request(url, { method: 'POST', body: options.form,
      headers: { 'x-fixture-user': userId } });
    const context = new RouterContextProvider();
    context.set(appEnv, { APP_AUTH_DB: database, APP_AUTH_SECRET: secret, WORKSPACE_GATE_PLAN: 'enterprise',
      WORKSPACE_GATE_KILL: options.disabled?.join(','), PARLVU_PREVIEW: 'on', CAPTIONS_DB: captionsDatabase } as AppEnv);
    context.set(workspaceGateContext, makeGate(database, userId, options.disabled));
    return { context, request, url, params: { workspaceId } };
  }

  function fileArgs(options: {
    fileId: string; form?: FormData; userId?: string; language?: 'en' | 'fr'; disabled?: readonly string[];
  }): FileActionArgs {
    const userId = options.userId ?? 'owner';
    const url = new URL(`https://civicsignal.test/workspaces/${workspaceId}/files/${options.fileId}`);
    if (options.language === 'fr') url.searchParams.set('lang', 'fr');
    const request = new Request(url, { method: 'POST', body: options.form,
      headers: { 'x-fixture-user': userId } });
    const context = new RouterContextProvider();
    context.set(appEnv, { APP_AUTH_DB: database, APP_AUTH_SECRET: secret, WORKSPACE_GATE_PLAN: 'enterprise',
      WORKSPACE_GATE_KILL: options.disabled?.join(','), PARLVU_PREVIEW: 'on', CAPTIONS_DB: captionsDatabase } as AppEnv);
    context.set(workspaceGateContext, makeGate(database, userId, options.disabled));
    return { context, request, url, params: { workspaceId, fileId: options.fileId } };
  }

  function redirectLocation(response: Response) {
    const location = response.headers.get('Location');
    if (location === null) throw new Error('Expected a redirect Location header');
    return new URL(location, 'https://civicsignal.test');
  }

  async function briefArgs(url: URL, fileId: string, userId = 'owner'): Promise<FileActionArgs> {
    const request = new Request(url, { headers: { 'x-fixture-user': userId } });
    const context = new RouterContextProvider();
    context.set(appEnv, { APP_AUTH_DB: database, APP_AUTH_SECRET: secret, WORKSPACE_GATE_PLAN: 'enterprise',
      PARLVU_PREVIEW: 'on', CAPTIONS_DB: captionsDatabase } as AppEnv);
    context.set(workspaceGateContext, makeGate(database, userId));
    return { context, request, url, params: { workspaceId, fileId } };
  }

  function saveForm(fileId: string, operationId: string, inMs = 10_000, outMs = 20_000) {
    return form({ intent: 'save-clip', fileId, operationId, inMs: String(inMs), outMs: String(outMs),
      note: 'Minister on the clause', clockSource: 'stream', asrOffsetMs: '0', sessionId, playerUrl });
  }

  async function saveClipAt(fileId: string, inMs: number, outMs: number, actor = { userId: 'owner', workspaceId }) {
    return clips.saveClip({ ...actor, fileId }, {
      operationId: crypto.randomUUID(), sessionKey: sessionId, channel: 'HoC Sitting No. 181', officialUrl: playerUrl,
      inMs, outMs, clockSource: 'stream', asrOffsetMs: 0, note: 'Minister on the clause', transcriptAvailable: true,
      excerpts: [{ language: 'en', track: 'en', startMs: inMs, endMs: outMs, text: 'The minister said the clause would apply.' }],
    });
  }

  async function citationRows(fileId: string) {
    return (await database.prepare(`SELECT corpus_id AS corpusId, source_id AS sourceId, language, citation, source_url AS sourceUrl
      FROM policy_file_evidence WHERE workspace_id = ?1 AND file_id = ?2 AND corpus_id = 'parlvu-hoc'
      ORDER BY source_id, language`).bind(workspaceId, fileId).all<Record<string, unknown>>()).results;
  }

  async function savedBriefCount(fileId: string) {
    return (await database.prepare('SELECT count(*) AS total FROM policy_file_saved_brief WHERE workspace_id = ? AND file_id = ?')
      .bind(workspaceId, fileId).first<{ total: number }>())?.total ?? 0;
  }

  it('saves a clip, cites it to the brief in one action, repeats idempotently, and preselects exactly that source', async () => {
    const fileId = await newFile('Clip brief route');
    const saved = payload<{ state: string; fileId: string; fileTitle: string; clipId: string }>(
      await liveRoute.action(liveArgs({ language: 'fr', form: saveForm(fileId, crypto.randomUUID()) })));
    expect(saved).toMatchObject({ state: 'saved', fileId, fileTitle: 'Clip brief route' });

    const cite = () => liveRoute.action(liveArgs({ language: 'fr', form: form({
      intent: 'cite-clip-to-brief', clipId: saved.clipId, fileId, language: 'fr',
      citation: 'Forged citation', excerpt: 'Forged excerpt', officialUrl: 'https://attacker.test/',
    }) }));
    const first = await cite();
    expect(first).toBeInstanceOf(Response);
    const response = first as Response;
    expect(response.status).toBe(303);
    expect(response.headers.get('Cache-Control')).toContain('no-store');
    const location = redirectLocation(response);
    expect(location.pathname).toBe(`/workspaces/${workspaceId}/files/${fileId}/brief`);
    expect(location.searchParams.get('lang')).toBe('fr');
    const addKey = location.searchParams.get('add') ?? '';
    expect(addKey).toContain(`parlvu:clip:${saved.clipId}`);

    const rows = await citationRows(fileId);
    expect(rows).toHaveLength(1);
    expect(rows[0]).toMatchObject({ corpusId: 'parlvu-hoc', sourceId: `parlvu:clip:${saved.clipId}`,
      language: 'en', sourceUrl: playerUrl });
    expect(String(rows[0]?.citation)).toContain('unofficial transcript');
    const projected = (await files.typedEvidence({ userId: 'owner', workspaceId, fileId }))
      .find(item => item.sourceId === `parlvu:clip:${saved.clipId}` && item.language === 'en');
    if (!projected) throw new Error('Expected the cited clip evidence row');
    expect(policyBriefSourceKey(projected)).toBe(addKey);

    const repeated = await cite();
    expect(repeated).toBeInstanceOf(Response);
    expect((repeated as Response).headers.get('Location')).toBe(response.headers.get('Location'));
    expect(await citationRows(fileId)).toHaveLength(1);

    const brief = payload<{ initialSelection: { sourceKeys: string[]; noteIds: string[]; checkKeys: string[] };
      sources: { sourceId: string; language: string }[] }>(
      await policyBriefRoute.loader(await briefArgs(location, fileId)));
    expect(brief.initialSelection).toEqual({ sourceKeys: [addKey], noteIds: [], checkKeys: [] });
    expect(brief.sources.filter(source => source.sourceId === `parlvu:clip:${saved.clipId}`)).toHaveLength(1);
    expect(await savedBriefCount(fileId)).toBe(0);
  }, 30_000);

  it('still cites the existing clip after a duplicate save without duplicating evidence', async () => {
    const fileId = await newFile('Duplicate clip brief route');
    const saved = payload<{ state: string; clipId: string }>(
      await liveRoute.action(liveArgs({ form: saveForm(fileId, crypto.randomUUID(), 20_000, 30_000) })));
    expect(saved.state).toBe('saved');
    const duplicate = payload<{ state: string; clipId: string }>(
      await liveRoute.action(liveArgs({ form: saveForm(fileId, crypto.randomUUID(), 20_000, 30_000) })));
    expect(duplicate).toEqual({ state: 'duplicate', fileId, fileTitle: 'Duplicate clip brief route',
      clipId: saved.clipId });

    const citeDuplicate = () => liveRoute.action(liveArgs({ form: form({
      intent: 'cite-clip-to-brief', clipId: duplicate.clipId, fileId, language: 'en',
    }) }));
    const first = await citeDuplicate();
    expect(first).toBeInstanceOf(Response);
    expect((first as Response).status).toBe(303);
    const again = await citeDuplicate();
    expect((again as Response).headers.get('Location')).toBe((first as Response).headers.get('Location'));
    expect(await citationRows(fileId)).toHaveLength(1);
  }, 30_000);

  it('keeps the separate cite-clip action and adds cite-clip-to-brief on the policy-file route', async () => {
    const fileId = await newFile('Policy file clip brief route');
    const oldClip = (await saveClipAt(fileId, 30_000, 40_000)).clipId;
    const oldCite = () => policyFileRoute.action(fileArgs({ fileId, language: 'fr', form: form({
      intent: 'cite-clip', clipId: oldClip, language: 'fr',
    }) }));
    expect(payload(await oldCite())).toEqual({ state: 'saved' });
    expect(payload(await oldCite())).toEqual({ state: 'already-saved' });
    expect(await citationRows(fileId)).toHaveLength(1);

    const newClip = (await saveClipAt(fileId, 40_000, 50_000)).clipId;
    const result = await policyFileRoute.action(fileArgs({ fileId, language: 'fr', form: form({
      intent: 'cite-clip-to-brief', clipId: newClip, language: 'fr', title: 'Forged title',
    }) }));
    expect(result).toBeInstanceOf(Response);
    const response = result as Response;
    expect(response.status).toBe(303);
    expect(response.headers.get('Cache-Control')).toContain('no-store');
    const location = redirectLocation(response);
    expect(location.pathname).toBe(`/workspaces/${workspaceId}/files/${fileId}/brief`);
    expect(location.searchParams.get('lang')).toBe('fr');
    const addKey = location.searchParams.get('add') ?? '';
    expect(addKey).toContain(`parlvu:clip:${newClip}`);
    expect(await citationRows(fileId)).toHaveLength(2);

    const repeated = await policyFileRoute.action(fileArgs({ fileId, language: 'fr', form: form({
      intent: 'cite-clip-to-brief', clipId: newClip, language: 'fr',
    }) }));
    expect((repeated as Response).headers.get('Location')).toBe(response.headers.get('Location'));
    expect(await citationRows(fileId)).toHaveLength(2);
  }, 30_000);

  it('rejects invalid, foreign, viewer and gate-denied cites without writing', async () => {
    const fileId = await newFile('Denied clip brief route');
    const clip = await saveClipAt(fileId, 50_000, 60_000);
    const otherFileClip = await saveClipAt(otherFileId, 50_000, 60_000);
    const foreignClip = await saveClipAt(foreignFileId, 50_000, 60_000, { userId: 'other-owner', workspaceId: otherWorkspaceId });
    const cite = (clipId: string, extra: Parameters<typeof liveArgs>[0] = {}) =>
      liveRoute.action(liveArgs({ ...extra, form: form({
        intent: 'cite-clip-to-brief', clipId, fileId, language: 'en',
      }) }));

    const invalid = await cite('missing-clip');
    expect(invalid).not.toBeInstanceOf(Response);
    expect(payload<{ state: string }>(invalid)).toEqual({ state: 'saveInvalid' });
    const foreignFile = await cite(otherFileClip.clipId);
    expect(payload<{ state: string }>(foreignFile)).toEqual({ state: 'saveInvalid' });
    const foreignWorkspace = await cite(foreignClip.clipId);
    expect(payload<{ state: string }>(foreignWorkspace)).toEqual({ state: 'saveInvalid' });

    const viewerLive = await cite(clip.clipId, { userId: 'viewer' });
    expect(payload<{ state: string }>(viewerLive).state).toMatch(/permission|saveForbidden/);
    const viewerFile = payload<{ state: string }>(await policyFileRoute.action(fileArgs({
      fileId, userId: 'viewer', form: form({ intent: 'cite-clip-to-brief', clipId: clip.clipId, language: 'en' }),
    })));
    expect(viewerFile).toEqual({ state: 'saveForbidden' });

    const gateDeniedLive = await cite(clip.clipId, { disabled: ['workspace.brief'] });
    expect(payload<{ state: string }>(gateDeniedLive)).toEqual({ state: 'saveUnavailable' });
    await expect(policyFileRoute.action(fileArgs({
      fileId, disabled: ['workspace.brief'], form: form({
        intent: 'cite-clip-to-brief', clipId: clip.clipId, language: 'en',
      }),
    }))).rejects.toMatchObject({ status: 403 });
    await expect(policyFileRoute.action(fileArgs({
      fileId, disabled: ['workspace.file_feed'], form: form({
        intent: 'cite-clip-to-brief', clipId: clip.clipId, language: 'en',
      }),
    }))).rejects.toMatchObject({ status: 403 });
    expect(await citationRows(fileId)).toEqual([]);
  }, 60_000);
});
