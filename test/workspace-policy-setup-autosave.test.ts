import { readFileSync } from 'node:fs';
import { Miniflare } from 'miniflare';
import { RouterContextProvider } from 'react-router';
import { afterAll, beforeAll, describe, expect, it, vi } from 'vitest';
import { setupCopy } from '../services/home/app/policy-setup-copy';
import { featureKeys, evaluateFeature, type GateConfig } from '../services/home/app/gates';
import { appEnv, type AppEnv } from '../services/home/app/env.server';
import { workspaceGateContext, type WorkspaceGate } from '../services/home/app/middleware.server';
import { loadPolicySetup, submitPolicySetup, type PolicySetupAutosaveResponse } from '../services/home/app/workspace-policy-setup.server';
// @ts-expect-error Vitest transforms TSX; tooling's tsconfig leaves JSX disabled.
import { action as filesAction, loader as filesLoader } from '../services/home/app/routes/workspace-files.tsx';
import { createWorkspaceAccess } from '../src/web/workspace-access.server';
import type { PolicySetupDraft } from '../src/web/policy-setup';
import { applyHomeAuthMigrations } from './helpers/home-migrations';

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

const origin = 'https://civicsignal.test';
const secret = 'policy-setup-autosave-route-test-signing-secret-0123456789';
const workspaces = ['autosave-create', 'autosave-files', 'autosave-explicit', 'autosave-invalid',
  'autosave-gate', 'autosave-viewer', 'autosave-loader'] as const;
type WorkspaceId = typeof workspaces[number];

function copyShape(value: unknown): unknown {
  if (typeof value === 'function') return `fn:${value.length}`;
  if (value && typeof value === 'object') {
    return Object.fromEntries(Object.entries(value).sort(([a], [b]) => a.localeCompare(b))
      .map(([key, nested]) => [key, copyShape(nested)]));
  }
  return typeof value;
}

function copyStrings(value: unknown): string[] {
  if (typeof value === 'string') return [value];
  if (value && typeof value === 'object') return Object.values(value).flatMap(copyStrings);
  return [];
}

const routeSource = readFileSync(new URL('../services/home/app/routes/workspace-policy-setup.tsx', import.meta.url), 'utf8');
const serverSource = readFileSync(new URL('../services/home/app/workspace-policy-setup.server.ts', import.meta.url), 'utf8');
const filesSource = readFileSync(new URL('../services/home/app/routes/workspace-files.tsx', import.meta.url), 'utf8');
const filesCss = readFileSync(new URL('../services/home/app/workspace-files.css', import.meta.url), 'utf8');
const evidenceSource = readFileSync(new URL('../services/home/app/policy-setup-evidence.tsx', import.meta.url), 'utf8');
const setupCss = readFileSync(new URL('../services/home/app/policy-setup.css', import.meta.url), 'utf8');

describe('policy setup autosave copy and UI contract', () => {
  it('keeps EN and FR autosave copy in parity with non-empty translated strings', () => {
    expect(copyShape(setupCopy.fr)).toEqual(copyShape(setupCopy.en));
    for (const text of [...copyStrings(setupCopy.en), ...copyStrings(setupCopy.fr)]) {
      expect(text.trim().length).toBeGreaterThan(0);
    }
    for (const key of ['autosaveSaving', 'autosaved', 'autosaveOff', 'autosaveInvalid'] as const) {
      expect(setupCopy.en[key].trim().length).toBeGreaterThan(0);
      expect(setupCopy.fr[key].trim().length).toBeGreaterThan(0);
      expect(setupCopy.fr[key]).not.toBe(setupCopy.en[key]);
    }
  });

  it('adds an autosave intent that saves partial drafts under drafts feature and write gates without redirecting', () => {
    expect(serverSource).toContain("intent: z.enum(['save', 'review', 'autosave'])");
    expect(serverSource).toContain("if (intent === 'save' || autosave) requireFeature(context, 'workspace.drafts')");
    expect(serverSource).toContain("const autosaveAvailable = gate.canWritePolicy && featureState(context, 'workspace.drafts').allowed;");
    expect(serverSource).toContain('const parsed = (wantsReview ? readyPolicySetupDraftSchema : policySetupDraftSchema)');
    expect(serverSource).toContain('if (wantsAutosave) return data<PolicySetupAutosaveResponse>({ ok: false, error: \'invalid\' }');
    expect(serverSource).toContain('if (wantsAutosave) return data<PolicySetupAutosaveResponse>({ ok: true, version: saved.version, updatedAt: saved.updatedAt }');
    expect(serverSource).toContain('if (new Set(entries.map(([key]) => key)).size !== entries.length) throw new RequestInputError');
    expect(serverSource).toContain('function autosaveError(');
    expect(routeSource).toContain("formData?.get('intent') === 'autosave' && currentUrl.href === nextUrl.href");
  });

  it('debounces edits, flushes on blur/visibility/pagehide/unmount, and serializes explicit submits behind autosave', () => {
    expect(routeSource).toContain('const AUTOSAVE_DELAY_MS = 800;');
    expect(routeSource).toContain('setTimeout(');
    expect(routeSource).toContain('clearTimeout(');
    expect(routeSource).toContain("data.set('intent', 'autosave')");
    expect(routeSource).toContain('onInput={autosave.handleInput}');
    expect(routeSource).toContain('onBlur={autosave.handleBlur}');
    expect(routeSource).toContain("document.addEventListener('visibilitychange'");
    expect(routeSource).toContain("window.addEventListener('pagehide'");
    expect(routeSource).toContain('keepalive: true');
    expect(routeSource).toContain('inFlightRef.current = true');
    expect(routeSource).toContain('pendingSubmitRef.current');
    expect(routeSource).toContain('form.requestSubmit');
    expect(routeSource).toContain('versionInputRef.current.value = String(response.version)');
    expect(routeSource).not.toContain('crypto.randomUUID');
  });

  it('stops on conflict, announces status/errors accessibly, and keeps the explicit review/confirm flow', () => {
    expect(routeSource).toContain('stoppedRef.current = true');
    expect(routeSource).toContain("setError('conflict')");
    expect(routeSource).toContain("if (error === 'conflict') alertRef.current?.focus();");
    expect(routeSource).toContain('role="alert"');
    expect(routeSource).toContain('error === \'conflict\' && <Link to={resumeHref}>{t.openCurrent}</Link>');
    expect(routeSource).toContain('tabIndex={-1} ref={alertRef}');
    expect(routeSource).toContain("{statusText && <p className=\"policy-setup-status\" role=\"status\" data-state={status === 'saved' ? 'saved' : 'saving'}>{statusText}</p>}");
    expect(routeSource).toContain('available={setup.autosaveAvailable}');
    expect(routeSource).toContain('!available && <p className="policy-setup-autosave-note">{t.autosaveOff}</p>');
    expect(routeSource).toContain('name="intent" value="review"');
    expect(routeSource).toContain('name="intent" value="save"');
    expect(routeSource).toContain('name="intent" value="confirm"');
  });

  it('keeps Files listing drafts for resume and discard, and styles the autosave note at the body step', () => {
    expect(filesSource).toContain('createPolicySetups(gate.database).listDrafts(actor)');
    expect(filesSource).toContain('value="discard-draft"');
    expect(filesSource).toContain('name="draftId" value={draft.id}');
    expect(filesSource).toContain('{draft.title || t.draftEdit}');
    expect(filesSource).toContain('t.resume');
    expect(setupCss).toContain('.policy-setup-autosave-note');
    expect(setupCss).toContain('font-size: 13px;');
    expect(setupCss).toContain('overflow-wrap: anywhere;');
    expect(routeSource).toContain('policy-setup-form');
  });

  it('strips repeated header guidance and moves exclusions and preview scope into quiet disclosures', () => {
    expect(routeSource).not.toContain('editDescription');
    expect(routeSource).not.toContain('reviewDescription');
    expect(routeSource).not.toContain('className="workspace-surface-description"');
    expect(routeSource).toContain('<details className="policy-setup-exclusions-field" open={Boolean(exclusionsValue) || Boolean(invalid(exclusions)) || undefined}>');
    expect(routeSource).toContain('<summary>{t.exclusions}</summary>');
    expect(routeSource).toContain('<label className="sr-only" htmlFor={exclusions}>{t.exclusions}</label>');
    expect(routeSource).toContain('name="intent" value="review"');
    expect(routeSource).toContain('name="intent" value="save"');
    expect(routeSource).toContain('name="intent" value="confirm"');
    expect(routeSource).toContain('name="draftId" value={setup.draftId}');
    expect(routeSource).toContain('name="reviewedGazette"');
    expect(routeSource).toContain('htmlFor="setup-title"');
    expect(routeSource).toContain('htmlFor="setup-question"');
    expect(evidenceSource).toContain('<details className="policy-setup-note">');
    expect(evidenceSource).toContain('<summary>{t.previewAbout}</summary>');
    expect(evidenceSource).toContain('<p className="muted">{t.previewScope}</p>');
    expect(evidenceSource).toContain('<p className="muted">{t.cost}</p>');
    expect(evidenceSource).toContain('t.evidenceCount(preview.count)');
    expect(evidenceSource).toContain('t.capped');
    expect(routeSource).not.toContain('t.cost');
    expect(setupCss).toContain('.policy-setup-exclusions-field > summary {');
    expect(setupCss).toContain('.policy-setup-note > summary {');
    expect(setupCss).toContain('min-block-size: 44px;');
  });

  it('keeps the Files empty guidance in one quiet disclosure and flattens draft chrome', () => {
    expect(filesSource).toContain("import '../workspace-files.css';");
    expect(filesSource).toContain('<details data-disclosure="files-about">');
    expect(filesSource).toContain('<summary>{t.about}</summary>');
    expect(filesSource).not.toContain('workspace-files-layout');
    expect(filesSource).not.toContain('draftsDescription');
    expect(filesSource).toContain('<WorkspaceEmpty title={t.empty} />');
    expect(filesSource).toContain('id="create-policy-file"');
    expect(filesCss).toContain("[data-disclosure='files-about'] > summary {");
    expect(filesCss).toContain("[data-surface='workspace-files'] .workspace-draft-strip {");
    expect(filesCss).toContain('min-block-size: 44px;');
    expect(filesCss).toContain('overflow-wrap: anywhere;');
  });
});

const gateConfig: GateConfig = { plan: 'enterprise', disabled: false, quotaExhausted: false,
  killSwitch: new Set(), allowlist: {}, overrides: {} };

function makeGate(database: D1Database, options: {
  workspaceId: WorkspaceId; userId?: string; role?: WorkspaceGate['role'];
  canWritePolicy?: boolean; disabled?: readonly string[];
}): WorkspaceGate {
  const userId = options.userId ?? 'owner';
  const role = options.role ?? 'owner';
  const canWritePolicy = options.canWritePolicy ?? role !== 'viewer';
  const actor = { workspaceId: options.workspaceId, role, canWritePolicy, canManageMembers: role === 'owner' };
  const evaluated = Object.fromEntries(featureKeys.map(key => [key, evaluateFeature(key, gateConfig, actor)])) as WorkspaceGate['features'];
  for (const key of options.disabled ?? []) {
    evaluated[key as keyof typeof evaluated] = { allowed: false, denial: 'feature_unavailable', source: 'kill-switch' };
  }
  return { workspaceId: options.workspaceId, workspaceName: 'Autosave', userId, role, canWritePolicy,
    canManageMembers: role === 'owner', plan: 'enterprise', headers: new Headers({ 'Cache-Control': 'private, no-store' }),
    database, access: createWorkspaceAccess(database), features: evaluated };
}

type RouteArgs = { context: RouterContextProvider; request: Request; url: URL; params: { workspaceId: string } };

function makeArgs(database: D1Database, options: {
  workspaceId: WorkspaceId; userId?: string; role?: WorkspaceGate['role']; canWritePolicy?: boolean;
  disabled?: readonly string[]; form?: FormData; search?: string;
}): RouteArgs {
  const userId = options.userId ?? 'owner';
  const url = new URL(`/workspaces/${options.workspaceId}/files/setup${options.search ?? ''}`, origin);
  const request = new Request(url, { method: options.form ? 'POST' : 'GET', body: options.form,
    headers: { 'x-fixture-user': userId, ...(options.form ? {} : {}) } });
  const context = new RouterContextProvider();
  const env = { APP_AUTH_DB: database, APP_AUTH_SECRET: secret, WORKSPACE_GATE_PLAN: 'enterprise' } as AppEnv;
  context.set(appEnv, env);
  context.set(workspaceGateContext, makeGate(database, {
    workspaceId: options.workspaceId, userId, role: options.role, canWritePolicy: options.canWritePolicy,
    disabled: options.disabled,
  }));
  return { context, request, url, params: { workspaceId: options.workspaceId } };
}

function formData(values: Record<string, string>) {
  const data = new FormData();
  for (const [key, value] of Object.entries(values)) data.set(key, value);
  return data;
}

function resultData<T>(result: unknown): T {
  if (!result || typeof result !== 'object' || !('data' in result)) throw new Error('Expected a React Router data response');
  return (result as { data: T }).data;
}

function responseInit(result: unknown): ResponseInit | null {
  if (!result || typeof result !== 'object' || !('init' in result)) return null;
  return (result as { init?: ResponseInit | null }).init ?? null;
}

function resultStatus(result: unknown) {
  return responseInit(result)?.status ?? 200;
}

function redirectLocation(result: unknown) {
  if (!(result instanceof Response)) throw new Error('Expected a redirect Response');
  const location = result.headers.get('Location');
  if (!location) throw new Error('Expected a Location header');
  return new URL(location, origin);
}

async function expectDenied(result: Promise<unknown>) {
  try {
    await result;
    throw new Error('Expected the mutation to be denied');
  } catch (error) {
    if (!(error instanceof Response)) throw error;
    expect([402, 403]).toContain(error.status);
  }
}

const blankFields = { title: '', question: '', termEn: '', termFr: '', exclusionsEn: '', exclusionsFr: '' };

function autosaveForm(draftId: string, version: number | null, fields: Partial<typeof blankFields> = {}) {
  const data = formData({ intent: 'autosave', draftId, version: version === null ? '' : String(version), ...blankFields, ...fields });
  return data;
}

describe.runIf(process.env.CIVICSIGNAL_WORKERD_TESTS === '1')('policy setup autosave route in disposable D1', { timeout: 30_000 }, () => {
  let worker: Miniflare;
  let database: D1Database;

  beforeAll(async () => {
    const name = 'policy-setup-autosave-test';
    worker = new Miniflare({ telemetry: { enabled: false }, workers: [{ config: {
      name, compatibilityDate: '2026-10-22', env: { DB: { type: 'd1', id: name, dev: { remote: false } } },
      manifest: { mainModule: 'worker.js', modules: { 'worker.js': {
        type: 'esm', contents: 'export default { fetch() { return new Response(null); } };',
      } } },
    } }] });
    database = await worker.getD1Database('DB', name);
    await applyHomeAuthMigrations(database);
    await database.batch([
      ...workspaces.map(id => database.prepare('INSERT INTO workspace(id,name) VALUES (?,?)').bind(id, id)),
      database.prepare(`INSERT INTO user(id,name,email,email_verified) VALUES
        ('owner','Owner','owner@autosave.test',1),('viewer','Viewer','viewer@autosave.test',1)`),
      ...workspaces.map(id => database.prepare("INSERT INTO workspace_member(id,workspace_id,user_id,role_id) VALUES (?,?,'owner','owner')")
        .bind(`owner-${id}`, id)),
      database.prepare("INSERT INTO workspace_member(id,workspace_id,user_id,role_id) VALUES ('viewer-autosave-viewer','autosave-viewer','viewer','viewer')"),
    ]);
  });

  afterAll(async () => { await worker?.dispose(); });

  async function post(form: FormData, options: Parameters<typeof makeArgs>[1]) {
    return submitPolicySetup(makeArgs(database, { ...options, form }) as never);
  }

  async function load(options: Parameters<typeof makeArgs>[1]) {
    return loadPolicySetup(makeArgs(database, options) as never);
  }

  async function setupRow(workspaceId: WorkspaceId, draftId: string) {
    return database.prepare(`SELECT draft_json AS draftJson, version, confirmed_at AS confirmedAt
      FROM policy_file_setup WHERE workspace_id = ? AND id = ? AND created_by = 'owner'`)
      .bind(workspaceId, draftId).first<{ draftJson: string; version: number; confirmedAt: number | null }>();
  }

  async function rowCount(workspaceId: WorkspaceId, sql = '1=1', ...binds: string[]) {
    const row = await database.prepare(`SELECT COUNT(*) AS count FROM policy_file_setup WHERE workspace_id = ? AND ${sql}`)
      .bind(workspaceId, ...binds).first<{ count: number }>();
    return Number(row?.count ?? 0);
  }

  it('creates one draft, updates the same draft version, and refuses stale-version writes', async () => {
    const workspaceId: WorkspaceId = 'autosave-create';
    const draftId = crypto.randomUUID();
    const first = await post(autosaveForm(draftId, null, { title: 'Cosmetics', termEn: 'cosmetic', exclusionsEn: 'ad\nadvertising' }), { workspaceId });
    expect(resultStatus(first)).toBe(200);
    const firstData = resultData<PolicySetupAutosaveResponse>(first);
    expect(firstData).toMatchObject({ ok: true, version: 1 });
    expect(await rowCount(workspaceId, 'id = ?', draftId)).toBe(1);
    expect(JSON.parse((await setupRow(workspaceId, draftId))?.draftJson ?? '')).toEqual({
      title: 'Cosmetics', question: '', termEn: 'cosmetic', termFr: '', exclusionsEn: ['ad', 'advertising'], exclusionsFr: [],
    });

    const second = await post(autosaveForm(draftId, 1, { title: 'Cosmetics safety', question: 'What changes?', termEn: 'cosmetic', exclusionsEn: 'advertising' }), { workspaceId });
    expect(resultData(second)).toMatchObject({ ok: true, version: 2 });
    expect(await rowCount(workspaceId, 'id = ?', draftId)).toBe(1);

    const repeated = await post(autosaveForm(draftId, 2, { title: 'Cosmetics safety', question: 'What changes?', termEn: 'cosmetic', exclusionsEn: 'advertising' }), { workspaceId });
    expect(resultData(repeated)).toMatchObject({ ok: true, version: 2 });

    const stale = await post(autosaveForm(draftId, 1, { title: 'Overwrite', question: 'Stale edit' }), { workspaceId });
    expect(resultStatus(stale)).toBe(409);
    expect(resultData(stale)).toEqual({ ok: false, error: 'conflict' });
    const current = await setupRow(workspaceId, draftId);
    expect(current?.version).toBe(2);
    expect(JSON.parse(current?.draftJson ?? '')).toEqual({ title: 'Cosmetics safety', question: 'What changes?',
      termEn: 'cosmetic', termFr: '', exclusionsEn: ['advertising'], exclusionsFr: [] });

    const loaded = resultData<{ saved: { id: string; version: number; draft: PolicySetupDraft }; draftId: string; stage: string; autosaveAvailable: boolean }>(
      await load({ workspaceId, search: `?draft=${draftId}` }));
    expect(loaded).toMatchObject({ draftId, stage: 'edit', autosaveAvailable: true,
      saved: { id: draftId, version: 2, draft: { title: 'Cosmetics safety', question: 'What changes?', termEn: 'cosmetic' } } });
  });

  it('creates exactly one shared file when confirm follows autosave and explicit save/review', async () => {
    const workspaceId: WorkspaceId = 'autosave-explicit';
    const draftId = crypto.randomUUID();
    const first = await post(autosaveForm(draftId, null, { title: 'Initial title' }), { workspaceId });
    expect(resultData(first)).toMatchObject({ ok: true, version: 1 });

    const fields = { title: 'Reviewed title', question: 'What changes?', termEn: 'cosmetic', termFr: 'cosmétique',
      exclusionsEn: 'advertising', exclusionsFr: '' };
    const saved = await post(formData({ intent: 'save', draftId, version: '1', ...fields }), { workspaceId });
    expect(saved).toBeInstanceOf(Response);
    expect((saved as Response).status).toBe(303);
    const savedLocation = redirectLocation(saved);
    expect(savedLocation.searchParams.get('draft')).toBe(draftId);
    expect(savedLocation.searchParams.get('saved')).toBe('1');
    expect((await setupRow(workspaceId, draftId))?.version).toBe(2);

    const replayed = await post(formData({ intent: 'save', draftId, version: '2', ...fields }), { workspaceId });
    expect((replayed as Response).status).toBe(303);
    expect((await setupRow(workspaceId, draftId))?.version).toBe(2);

    const reviewFields = { ...fields, question: 'What changes now?', exclusionsEn: '' };
    const reviewed = await post(formData({ intent: 'review', draftId, version: '2', ...reviewFields }), { workspaceId });
    expect((reviewed as Response).status).toBe(303);
    const reviewLocation = redirectLocation(reviewed);
    expect(reviewLocation.searchParams.get('step')).toBe('review');
    expect(reviewLocation.searchParams.get('draft')).toBe(draftId);
    expect((await setupRow(workspaceId, draftId))?.version).toBe(3);

    const confirmed = await post(formData({ intent: 'confirm', draftId, version: '3', reviewedGazette: '0' }), { workspaceId });
    expect((confirmed as Response).status).toBe(303);
    expect(redirectLocation(confirmed).pathname).toBe(`/workspaces/${workspaceId}/files/${draftId}`);
    const files = await database.prepare('SELECT COUNT(*) AS count FROM policy_file WHERE workspace_id = ? AND id = ?')
      .bind(workspaceId, draftId).first<{ count: number }>();
    expect(Number(files?.count)).toBe(1);
    expect((await setupRow(workspaceId, draftId))?.confirmedAt).not.toBeNull();

    const replayedConfirm = await post(formData({ intent: 'confirm', draftId, version: '3', reviewedGazette: '0' }), { workspaceId });
    expect((replayedConfirm as Response).status).toBe(303);
    expect(redirectLocation(replayedConfirm).pathname).toBe(`/workspaces/${workspaceId}/files/${draftId}`);
    const filesAfterReplay = await database.prepare('SELECT COUNT(*) AS count FROM policy_file WHERE workspace_id = ? AND id = ?')
      .bind(workspaceId, draftId).first<{ count: number }>();
    expect(Number(filesAfterReplay?.count)).toBe(1);

    const late = await post(autosaveForm(draftId, 3, { title: 'After confirm' }), { workspaceId });
    expect(resultStatus(late)).toBe(409);
    expect(resultData(late)).toEqual({ ok: false, error: 'conflict' });
    const file = await database.prepare('SELECT title FROM policy_file WHERE workspace_id = ? AND id = ?')
      .bind(workspaceId, draftId).first<{ title: string }>();
    expect(file).toEqual({ title: 'Reviewed title' });
  });

  it('lists, resumes and discards an autosaved draft through the Files surface', async () => {
    const workspaceId: WorkspaceId = 'autosave-files';
    const draftId = crypto.randomUUID();
    expect(resultData(await post(autosaveForm(draftId, null, { title: 'Autosaved draft' }), { workspaceId })))
      .toMatchObject({ ok: true, version: 1 });

    const listed = resultData<{ denied: unknown; workspace: { id: string; canWritePolicy: boolean };
      drafts: Array<{ id: string; title: string; updatedAt: number; stage: string }> }>(
      await filesLoader(makeArgs(database, { workspaceId }) as never));
    expect(listed.denied).toBeNull();
    expect(listed.workspace).toMatchObject({ id: workspaceId, canWritePolicy: true });
    expect(listed.drafts).toContainEqual({ id: draftId, title: 'Autosaved draft', updatedAt: expect.any(Number), stage: 'edit' });

    const discarded = await filesAction(makeArgs(database, {
      workspaceId, form: formData({ intent: 'discard-draft', draftId }),
    }) as never);
    expect(resultData<{ discarded: boolean }>(discarded)).toEqual({ discarded: true });
    expect(await rowCount(workspaceId, 'id = ?', draftId)).toBe(0);
    const loadedAfter = await load({ workspaceId, search: `?draft=${draftId}` }).then(() => null, error => error);
    expect(loadedAfter).toBeInstanceOf(Response);
    expect((loadedAfter as Response).status).toBe(404);
  });

  it('bounds invalid or oversize autosave fields and rejects duplicate form keys', async () => {
    const workspaceId: WorkspaceId = 'autosave-invalid';
    const draftId = crypto.randomUUID();
    const valid = await post(autosaveForm(draftId, null, { title: 'Valid' }), { workspaceId });
    expect(resultData(valid)).toMatchObject({ ok: true, version: 1 });
    const original = (await setupRow(workspaceId, draftId))?.draftJson;

    for (const fields of [
      { title: 'a'.repeat(161) },
      { question: 'q'.repeat(2001) },
      { termEn: 't'.repeat(301) },
      { exclusionsEn: 'one\ntwo\nthree\nfour\nfive\nsix' },
    ]) {
      const result = await post(autosaveForm(draftId, 1, fields), { workspaceId });
      expect(resultStatus(result)).toBe(400);
      expect(resultData(result)).toEqual({ ok: false, error: 'invalid' });
    }

    const duplicate = autosaveForm(draftId, 1, { title: 'First' });
    duplicate.append('title', 'Second');
    const duplicateResult = await post(duplicate, { workspaceId });
    expect(resultStatus(duplicateResult)).toBe(400);
    expect(resultData(duplicateResult)).toEqual({ ok: false, error: 'invalid' });

    const malformedId = await post(autosaveForm('not-a-uuid', null, { title: 'Bad id' }), { workspaceId });
    expect(resultStatus(malformedId)).toBe(400);
    const malformedVersion = await post(formData({ intent: 'autosave', draftId, version: 'abc', ...blankFields, title: 'Bad version' }), { workspaceId });
    expect(resultStatus(malformedVersion)).toBe(400);
    const row = await setupRow(workspaceId, draftId);
    expect(row?.version).toBe(1);
    expect(row?.draftJson).toBe(original);
    expect(await rowCount(workspaceId)).toBe(1);
  });

  it('enforces the setup and drafts gates plus write permission for autosave', async () => {
    const workspaceId: WorkspaceId = 'autosave-gate';
    const draftId = crypto.randomUUID();
    await expectDenied(post(autosaveForm(draftId, null, { title: 'No drafts gate' }), { workspaceId, disabled: ['workspace.drafts'] }));
    await expectDenied(post(autosaveForm(draftId, null, { title: 'No setup gate' }), { workspaceId, disabled: ['workspace.setup'] }));
    await expectDenied(post(formData({ intent: 'save', draftId, version: '', ...blankFields, title: 'No drafts gate' }),
      { workspaceId, disabled: ['workspace.drafts'] }));
    expect(await rowCount(workspaceId)).toBe(0);

    const gateOffLoader = resultData<{ denied: null; autosaveAvailable: boolean; saved: null }>(
      await load({ workspaceId, disabled: ['workspace.drafts'] }));
    expect(gateOffLoader).toMatchObject({ denied: null, autosaveAvailable: false, saved: null });
    const setupDenied = resultData<{ denied: { denial: string } }>(await load({ workspaceId, disabled: ['workspace.setup'] }));
    expect(setupDenied.denied.denial).toBe('feature_unavailable');

    await expectDenied(post(autosaveForm(draftId, null, { title: 'Viewer' }), {
      workspaceId: 'autosave-viewer', userId: 'viewer', role: 'viewer', canWritePolicy: false,
    }));
    expect(await rowCount('autosave-viewer')).toBe(0);
    const viewerLoader = resultData<{ denied: null; autosaveAvailable: boolean; saved: null }>(
      await load({ workspaceId: 'autosave-viewer', userId: 'viewer', role: 'viewer', canWritePolicy: false, search: '?new=1' }));
    expect(viewerLoader).toMatchObject({ denied: null, autosaveAvailable: false, saved: null });
    const ownerLoader = resultData<{ denied: null; autosaveAvailable: boolean }>(
      await load({ workspaceId: 'autosave-viewer', search: '?new=1' }));
    expect(ownerLoader).toMatchObject({ denied: null, autosaveAvailable: true });
    expect(await rowCount(workspaceId)).toBe(0);
  });

  it('returns one stable draft id from the loader and resumes an autosaved draft into review', async () => {
    const workspaceId: WorkspaceId = 'autosave-loader';
    const fresh = resultData<{ draftId: string; saved: null; stage: string; autosaveAvailable: boolean; denied: null }>(
      await load({ workspaceId }));
    expect(fresh).toMatchObject({ saved: null, stage: 'edit', autosaveAvailable: true, denied: null });
    expect(fresh.draftId).toMatch(/^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/u);

    const saved = await post(autosaveForm(fresh.draftId, null, { title: 'Ready', question: 'Ready question' }), { workspaceId });
    expect(resultData(saved)).toMatchObject({ ok: true, version: 1 });
    const ready = await post(autosaveForm(fresh.draftId, 1, { title: 'Ready', question: 'Ready question',
      termEn: 'cosmetic', termFr: 'cosmétique' }), { workspaceId });
    expect(resultData(ready)).toMatchObject({ ok: true, version: 2 });

    const resumed = resultData<{ draftId: string; stage: string; saved: { id: string; version: number; draft: PolicySetupDraft };
      autosaveAvailable: boolean }>(
      await load({ workspaceId, search: `?draft=${fresh.draftId}&step=review` }));
    expect(resumed).toMatchObject({ draftId: fresh.draftId, stage: 'review', autosaveAvailable: true,
      saved: { id: fresh.draftId, version: 2, draft: { title: 'Ready', question: 'Ready question',
        termEn: 'cosmetic', termFr: 'cosmétique' } } });
  });
});
