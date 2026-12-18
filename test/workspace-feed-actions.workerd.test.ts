import { Miniflare } from 'miniflare';
import { RouterContextProvider } from 'react-router';
import { afterAll, beforeAll, describe, expect, it, vi } from 'vitest';
import { createPolicyFiles, maxEvidenceProofLength } from '../src/web/policy-files.server';
import { createEvidenceProofs, type PolicySourceEvidenceInput } from '../src/web/policy-evidence.server';
import { policyBriefSourceKey } from '../src/web/policy-source-evidence';
import { CONSULTATION_ATTRIBUTIONS, CONSULTATION_LICENCE, CONSULTATION_DATASET_URL, CONSULTATION_LICENCE_URL } from '../src/corpora/consultations';
import { createWorkspaceAccess } from '../src/web/workspace-access.server';
import { normalizeForSearch } from '../src/text';
import { applyHomeAuthMigrations } from './helpers/home-migrations';
import { featureKeys, evaluateFeature, type GateConfig } from '../services/home/app/gates';
import { appEnv, type AppEnv } from '../services/home/app/env.server';
import { workspaceGateContext, type WorkspaceGate } from '../services/home/app/middleware.server';

type FeedRouteArgs = {
  context: RouterContextProvider;
  request: Request;
  url: URL;
  params: { workspaceId: string };
};
type FeedRoute = {
  action: (args: FeedRouteArgs) => Promise<unknown>;
  loader: (args: FeedRouteArgs) => Promise<unknown>;
};
type BriefRouteArgs = {
  context: RouterContextProvider;
  request: Request;
  url: URL;
  params: { workspaceId: string; fileId: string };
};
type BriefRoute = { loader: (args: BriefRouteArgs) => Promise<unknown> };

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

const workspaceFeedRoute = await vi.importActual('../services/home/app/routes/workspace-feed.tsx') as FeedRoute;
const policyBriefRoute = await vi.importActual('../services/home/app/routes/policy-brief.tsx') as BriefRoute;

const origin = 'https://civicsignal.test';
const workspaceId = 'feed-actions-workspace';
const otherWorkspaceId = 'feed-actions-other-workspace';
const fileId = 'feed-actions-file';
const otherFileId = 'feed-actions-other-file';
const noCriteriaFileId = 'feed-actions-no-criteria';
const foreignFileId = 'feed-actions-foreign-file';
const secret = 'feed-actions-route-test-signing-secret-0123456789';
const owner = { workspaceId, fileId, userId: 'owner' };
const API_CREDENTIALS = JSON.stringify({ [workspaceId]: { id: workspaceId, key: 'local-server-key' } });

const gateConfig: GateConfig = { plan: 'enterprise', disabled: false, quotaExhausted: false,
  killSwitch: new Set(), allowlist: {}, overrides: {} };

function makeGate(database: D1Database, options: {
  workspaceId?: string; userId?: string; role?: WorkspaceGate['role'];
  canWritePolicy?: boolean; disabled?: readonly string[];
} = {}): WorkspaceGate {
  const targetWorkspace = options.workspaceId ?? workspaceId;
  const userId = options.userId ?? 'owner';
  const role = options.role ?? 'owner';
  const canWritePolicy = options.canWritePolicy ?? role !== 'viewer';
  const actor = { workspaceId: targetWorkspace, role, canWritePolicy, canManageMembers: role === 'owner' };
  const evaluated = Object.fromEntries(featureKeys.map(key => [key, evaluateFeature(key, gateConfig, actor)])) as WorkspaceGate['features'];
  for (const key of options.disabled ?? []) {
    evaluated[key as keyof typeof evaluated] = { allowed: false, denial: 'feature_unavailable', source: 'kill-switch' };
  }
  return { workspaceId: targetWorkspace, workspaceName: 'Feed actions', userId, role, canWritePolicy,
    canManageMembers: role === 'owner', plan: 'enterprise', headers: new Headers({ 'Cache-Control': 'private, no-store' }),
    database, access: createWorkspaceAccess(database), features: evaluated };
}

function makeArgs(database: D1Database, options: {
  workspaceId?: string; userId?: string; role?: WorkspaceGate['role']; canWritePolicy?: boolean;
  disabled?: readonly string[]; form?: FormData; search?: string; env?: Partial<AppEnv>;
} = {}): FeedRouteArgs {
  const userId = options.userId ?? 'owner';
  const targetWorkspace = options.workspaceId ?? workspaceId;
  const url = new URL(`/workspaces/${targetWorkspace}/feed${options.search ?? ''}`, origin);
  const method = options.form ? 'POST' : 'GET';
  const request = new Request(url, { method, body: options.form, headers: { 'x-fixture-user': userId } });
  const context = new RouterContextProvider();
  const env = { APP_AUTH_DB: database, APP_AUTH_SECRET: secret, WORKSPACE_GATE_PLAN: 'enterprise',
    ...options.env } as AppEnv;
  context.set(appEnv, env);
  context.set(workspaceGateContext, makeGate(database, {
    workspaceId: targetWorkspace, userId, role: options.role, canWritePolicy: options.canWritePolicy,
    disabled: options.disabled,
  }));
  return { context, request, url, params: { workspaceId: targetWorkspace } };
}

function form(values: Record<string, string>) {
  const result = new FormData();
  for (const [key, value] of Object.entries(values)) result.set(key, value);
  return result;
}

function payload<T>(result: unknown): T {
  if (!result || typeof result !== 'object' || !('data' in result)) throw new Error('Expected a React Router data response');
  return (result as { data: T }).data;
}

function responseInit(result: unknown): ResponseInit | null {
  if (!result || typeof result !== 'object' || !('init' in result)) return null;
  return (result as { init?: ResponseInit | null }).init ?? null;
}

function expectStatus(result: unknown, status: number) {
  expect(responseInit(result)?.status ?? 200).toBe(status);
  expect(new Headers(responseInit(result)?.headers).get('Cache-Control')).toBe('private, no-store');
}

async function expectGateDenied(result: Promise<unknown>) {
  try {
    await result;
    throw new Error('Expected the feature gate to deny this mutation');
  } catch (error) {
    if (!(error instanceof Response)) throw error;
    expect([402, 403]).toContain(error.status);
    expect(error.headers.get('Cache-Control')).toBe('private, no-store');
  }
}

async function expectNotFoundResponse(result: Promise<unknown>) {
  const error = await result.then(() => null, failure => failure);
  expect(error).toBeInstanceOf(Response);
  expect((error as Response).status).toBe(404);
  expect((error as Response).headers.get('Cache-Control')).toBe('private, no-store');
}

function redirectLocation(result: unknown) {
  if (!(result instanceof Response)) throw new Error('Expected a redirect Response');
  const value = result.headers.get('Location');
  if (!value) throw new Error('Expected a Location header');
  return new URL(value, origin);
}

type CommitteeEvidenceInput = Extract<PolicySourceEvidenceInput, { source: 'committee' }>;

const committeeRecord = (sourceId: string): CommitteeEvidenceInput => ({
  source: 'committee', sourceId, language: 'en', kind: 'meeting',
  title: 'Server-resolved committee record', citation: 'ENVI meeting ' + sourceId,
  officialUrl: 'https://www.ourcommons.ca/DocumentViewer/en/45-1/ENVI/meeting-123',
  sourceDate: '2026-12-10', excerpt: null,
});

const criteriaJson = JSON.stringify({
  question: 'What changed?', termEn: 'clean electricity', termFr: 'électricité propre',
  exclusionsEn: [], exclusionsFr: [],
});

describe.runIf(process.env.CIVICSIGNAL_WORKERD_TESTS === '1').sequential('workspace feed route actions with disposable Workerd D1', () => {
  let worker: Miniflare;
  let database: D1Database;
  let files: ReturnType<typeof createPolicyFiles>;
  let nextRecord = 0;

  const freshSourceId = (prefix: string) => `${prefix}-${++nextRecord}`;

  async function proofFor(record: PolicySourceEvidenceInput, actor = owner) {
    const issued = await files.issueSourceEvidenceProof(actor, record);
    if (!issued) throw new Error('Expected the server to issue a scoped evidence proof');
    return issued;
  }

  async function scopedProof(actor: { workspaceId: string; fileId: string; userId: string }, record: PolicySourceEvidenceInput) {
    const proof = await createEvidenceProofs({ evidenceSecret: secret }).issue(actor, record);
    if (!proof) throw new Error('Expected a scoped fixture proof');
    return proof;
  }

  async function post(values: Record<string, string> | FormData, options: Parameters<typeof makeArgs>[1] = {}) {
    const body = values instanceof FormData ? values : form(values);
    return workspaceFeedRoute.action(makeArgs(database, { ...options, form: body }));
  }

  async function loadFeed(options: Parameters<typeof makeArgs>[1] = {}) {
    return workspaceFeedRoute.loader(makeArgs(database, options));
  }

  async function count(table: string, where = '1=1', ...binds: (string | number)[]) {
    const row = await database.prepare(`SELECT COUNT(*) AS count FROM ${table} WHERE ${where}`)
      .bind(...binds).first<{ count: number }>();
    return Number(row?.count ?? 0);
  }

  async function sourceCount(sourceId: string, targetFileId = fileId) {
    return count('policy_file_source_evidence', 'workspace_id=?1 AND file_id=?2 AND source_id=?3', workspaceId, targetFileId, sourceId);
  }

  async function flagRows(targetFileId = fileId) {
    const { results } = await database.prepare(`SELECT record_key AS recordKey, flag FROM policy_file_feed_flag
      WHERE workspace_id=?1 AND file_id=?2 ORDER BY record_key, flag`).bind(workspaceId, targetFileId).all<{ recordKey: string; flag: string }>();
    return results;
  }

  beforeAll(async () => {
    const name = 'workspace-feed-actions-route-test';
    worker = new Miniflare({ telemetry: { enabled: false }, workers: [{ config: {
      name, compatibilityDate: '2026-10-22', env: { DB: { type: 'd1', id: name, dev: { remote: false } } },
      manifest: { mainModule: 'worker.js', modules: { 'worker.js': {
        type: 'esm', contents: 'export default { fetch() { return new Response(null); } };',
      } } },
    } }] });
    database = await worker.getD1Database('DB', name);
    await applyHomeAuthMigrations(database);
    const noteAt = Date.parse('2026-12-12T12:00:00Z');
    const foreignNoteAt = Date.parse('2026-12-13T12:00:00Z');
    await database.batch([
      database.prepare("INSERT INTO workspace(id,name) VALUES (?1,'Feed actions'),(?2,'Other tenant')")
        .bind(workspaceId, otherWorkspaceId),
      database.prepare(`INSERT INTO user(id,name,email,email_verified) VALUES
        ('owner','Owner','owner@feed.test',1),('member','Member','member@feed.test',1),
        ('viewer','Viewer','viewer@feed.test',1),('other-owner','Other owner','other-owner@feed.test',1)`),
      database.prepare(`INSERT INTO workspace_member(id,workspace_id,user_id,role_id) VALUES
        ('fa-owner',?1,'owner','owner'),('fa-member',?1,'member','member'),
        ('fa-viewer',?1,'viewer','viewer'),('fa-other-owner',?2,'other-owner','owner')`)
        .bind(workspaceId, otherWorkspaceId),
      database.prepare(`INSERT INTO policy_file(workspace_id,id,title,created_by) VALUES
        (?1,?2,'Feed action file','owner'),(?1,?3,'Other same-workspace file','owner'),
        (?1,?4,'No criteria file','owner'),(?5,?6,'Foreign tenant file','other-owner')`)
        .bind(workspaceId, fileId, otherFileId, noCriteriaFileId, otherWorkspaceId, foreignFileId),
      database.prepare(`INSERT INTO policy_file_criteria_revision
        (workspace_id,file_id,revision_id,sequence,criteria_json,origin,actor_user_id,created_at,reason,operation_id)
        VALUES (?1,?2,'fa-rev-1',1,?3,'setup','owner',1,'Fixture','fa-op')`)
        .bind(workspaceId, fileId, criteriaJson),
      database.prepare(`INSERT INTO policy_file_criteria_head(workspace_id,file_id,current_revision_id,version)
        VALUES (?1,?2,'fa-rev-1',1)`).bind(workspaceId, fileId),
      database.prepare(`INSERT INTO policy_file_note(workspace_id,file_id,id,author_id,body,created_at) VALUES
        (?1,?2,'main-note','owner','Main feed note',?3),
        (?4,?5,'foreign-note','other-owner','OTHER TENANT SECRET NOTE',?6)`)
        .bind(workspaceId, fileId, noteAt, otherWorkspaceId, foreignFileId, foreignNoteAt),
    ]);
    files = createPolicyFiles(database, { evidenceSecret: secret });
  }, 120_000);

  afterAll(async () => { await worker?.dispose(); });

  it('saves signed evidence idempotently, ignores forged fields, and rejects forged or foreign proofs', async () => {
    const record = committeeRecord(freshSourceId('save-ok'));
    const proof = await proofFor(record);
    const result = await post({
      intent: 'save-source-evidence', fileId, proof: proof.proof,
      title: 'Forged title', officialUrl: 'https://attacker.test/', excerpt: 'Forged body', revisionId: 'forged',
    });
    expect(payload<{ state: string }>(result)).toEqual({ state: 'saved' });
    expectStatus(result, 200);
    expect(await sourceCount(record.sourceId)).toBe(1);
    const stored = await database.prepare(`SELECT title,official_url AS officialUrl,excerpt FROM policy_file_source_evidence
      WHERE workspace_id=?1 AND file_id=?2 AND source_id=?3`).bind(workspaceId, fileId, record.sourceId)
      .first<{ title: string; officialUrl: string; excerpt: string | null }>();
    expect(stored).toEqual({ title: record.title, officialUrl: record.officialUrl, excerpt: null });

    const repeated = await post({ intent: 'save-source-evidence', fileId, proof: proof.proof });
    expect(payload<{ state: string }>(repeated)).toEqual({ state: 'already-saved' });
    expectStatus(repeated, 200);
    expect(await sourceCount(record.sourceId)).toBe(1);

    const tampered = `${proof.proof.startsWith('A') ? 'B' : 'A'}${proof.proof.slice(1)}`;
    const tamperedResult = await post({ intent: 'save-source-evidence', fileId, proof: tampered });
    expect(payload<{ state: string }>(tamperedResult)).toEqual({ state: 'invalid' });
    expectStatus(tamperedResult, 400);

    const otherFileRecord = committeeRecord(freshSourceId('save-other-file'));
    const otherFileProof = await proofFor(otherFileRecord, { ...owner, fileId: otherFileId });
    const otherFileResult = await post({ intent: 'save-source-evidence', fileId, proof: otherFileProof.proof });
    expect(payload<{ state: string }>(otherFileResult)).toEqual({ state: 'invalid' });
    expectStatus(otherFileResult, 400);
    expect(await sourceCount(otherFileRecord.sourceId, fileId)).toBe(0);
    expect(await sourceCount(otherFileRecord.sourceId, otherFileId)).toBe(0);

    const otherUserRecord = committeeRecord(freshSourceId('save-other-user'));
    const otherUserProof = await scopedProof({ workspaceId, fileId, userId: 'member' }, otherUserRecord);
    const otherUserResult = await post({ intent: 'save-source-evidence', fileId, proof: otherUserProof });
    expect(payload<{ state: string }>(otherUserResult)).toEqual({ state: 'invalid' });
    expectStatus(otherUserResult, 400);
    expect(await sourceCount(otherUserRecord.sourceId)).toBe(0);

    await expectNotFoundResponse(post({ intent: 'save-source-evidence', fileId: 'missing-file', proof: proof.proof }));
    await expectNotFoundResponse(post({ intent: 'save-source-evidence', fileId: foreignFileId, proof: proof.proof },
      { workspaceId: otherWorkspaceId, userId: 'owner' }));

    const viewerRecord = committeeRecord(freshSourceId('save-viewer'));
    const viewerProof = await scopedProof({ workspaceId, fileId, userId: 'viewer' }, viewerRecord);
    const viewerResult = await post({ intent: 'save-source-evidence', fileId, proof: viewerProof },
      { userId: 'viewer', role: 'viewer', canWritePolicy: false });
    expect(payload<{ state: string }>(viewerResult)).toEqual({ state: 'forbidden' });
    expectStatus(viewerResult, 403);
    expect(await sourceCount(viewerRecord.sourceId)).toBe(0);

    const gatedRecord = committeeRecord(freshSourceId('save-gated'));
    const gatedProof = await proofFor(gatedRecord);
    await expectGateDenied(post({ intent: 'save-source-evidence', fileId, proof: gatedProof.proof },
      { disabled: ['workspace.file_feed'] }));
    expect(await sourceCount(gatedRecord.sourceId)).toBe(0);
  }, 45_000);

  it('adds exactly the signed source to a brief in French, resolves saved source keys, and denies gated or viewer adds', async () => {
    const record = committeeRecord(freshSourceId('add-ok'));
    const proof = await proofFor(record);
    const added = await post({
      intent: 'add-source-to-brief', fileId, proof: proof.proof,
      sourceKey: JSON.stringify(['committee', 'forged', 'forged', 'metadata-fingerprint-v1', 'fr']),
      title: 'Forged title', officialUrl: 'https://attacker.test/', excerpt: 'Forged text',
    }, { search: '?lang=fr' });
    expect(added).toBeInstanceOf(Response);
    const location = redirectLocation(added);
    const expectedSearch = new URLSearchParams([['lang', 'fr'], ['add', proof.sourceKey]]);
    expect(location.pathname).toBe(`/workspaces/${workspaceId}/files/${fileId}/brief`);
    expect(location.search).toBe(`?${expectedSearch.toString()}`);
    expect((added as Response).headers.get('Cache-Control')).toBe('private, no-store');
    expect(await sourceCount(record.sourceId)).toBe(1);
    expect(await count('policy_file_saved_brief', 'workspace_id=?1 AND file_id=?2', workspaceId, fileId)).toBe(0);

    const briefContext = makeArgs(database, { search: '?lang=fr' });
    const brief = payload<{ initialSelection: { sourceKeys: string[]; noteIds: string[]; checkKeys: string[] } }>(
      await policyBriefRoute.loader({
        context: briefContext.context,
        request: new Request(location, { headers: { 'x-fixture-user': 'owner' } }),
        url: location,
        params: { workspaceId, fileId },
      }));
    expect(brief.initialSelection).toEqual({ sourceKeys: [proof.sourceKey], noteIds: [], checkKeys: [] });

    const exactKeyAdd = await post({ intent: 'add-source-to-brief', fileId, sourceKey: proof.sourceKey },
      { search: '?lang=fr' });
    expect(exactKeyAdd).toBeInstanceOf(Response);
    const exactLocation = redirectLocation(exactKeyAdd);
    expect(exactLocation.search).toBe(`?${expectedSearch.toString()}`);
    expect(await sourceCount(record.sourceId)).toBe(1);

    const forgedKey = JSON.stringify(['committee', 'not-saved', 'fake', 'metadata-fingerprint-v1', 'en']);
    const forgedResult = await post({ intent: 'add-source-to-brief', fileId, sourceKey: forgedKey });
    expect(payload<{ state: string }>(forgedResult)).toEqual({ state: 'invalid' });
    expectStatus(forgedResult, 400);
    expect(await count('policy_file_saved_brief', 'workspace_id=?1 AND file_id=?2', workspaceId, fileId)).toBe(0);

    await database.prepare(`INSERT INTO policy_file_evidence(
        workspace_id,file_id,corpus_id,source_id,language,act,section,citation,source_url,attribution,excerpt,observed_at,saved_by,saved_at)
      VALUES (?1,?2,'statutes-canada','statute-feed-1','en','Food and Drugs Act','16.1',
        'Food and Drugs Act, s. 16.1','https://laws-lois.justice.gc.ca/eng/acts/F-27/section-16.1.html',
        'Justice Laws Website',NULL,'2026-12-01T00:00:00Z','owner',?3)`)
      .bind(workspaceId, fileId, Date.now()).run();
    const statute = (await files.typedEvidence(owner)).find(item => item.source === 'statute' && item.sourceId === 'statute-feed-1');
    if (!statute) throw new Error('Expected the saved statute fixture');
    const statuteKey = policyBriefSourceKey(statute);
    const statuteAdd = await post({ intent: 'add-source-to-brief', fileId, sourceKey: statuteKey }, { search: '?lang=fr' });
    expect(statuteAdd).toBeInstanceOf(Response);
    const statuteLocation = redirectLocation(statuteAdd);
    expect(statuteLocation.searchParams.get('lang')).toBe('fr');
    expect(statuteLocation.searchParams.get('add')).toBe(statuteKey);
    expect(await count('policy_file_saved_brief', 'workspace_id=?1 AND file_id=?2', workspaceId, fileId)).toBe(0);

    const briefGatedRecord = committeeRecord(freshSourceId('add-brief-gated'));
    const briefGatedProof = await proofFor(briefGatedRecord);
    await expectGateDenied(post({ intent: 'add-source-to-brief', fileId, proof: briefGatedProof.proof },
      { disabled: ['workspace.brief'] }));
    expect(await sourceCount(briefGatedRecord.sourceId)).toBe(0);

    const feedGatedRecord = committeeRecord(freshSourceId('add-feed-gated'));
    const feedGatedProof = await proofFor(feedGatedRecord);
    await expectGateDenied(post({ intent: 'add-source-to-brief', fileId, proof: feedGatedProof.proof },
      { disabled: ['workspace.file_feed'] }));
    expect(await sourceCount(feedGatedRecord.sourceId)).toBe(0);

    const viewerRecord = committeeRecord(freshSourceId('add-viewer'));
    const viewerProof = await scopedProof({ workspaceId, fileId, userId: 'viewer' }, viewerRecord);
    const viewerResult = await post({ intent: 'add-source-to-brief', fileId, proof: viewerProof },
      { userId: 'viewer', role: 'viewer', canWritePolicy: false });
    expect(payload<{ state: string }>(viewerResult)).toEqual({ state: 'forbidden' });
    expectStatus(viewerResult, 403);
    expect(await sourceCount(viewerRecord.sourceId)).toBe(0);

    await expectNotFoundResponse(post({ intent: 'add-source-to-brief', fileId, sourceKey: proof.sourceKey },
      { workspaceId: otherWorkspaceId, userId: 'owner' }));
  }, 60_000);

  it('sets and clears all flags while enforcing input shape, viewer permission and feature gates', async () => {
    const recordKey = 'record:flag-target';
    for (const flag of ['priority', 'review', 'follow-up', 'irrelevant'] as const) {
      const result = await post({ intent: 'flag', fileId, recordKey, flag });
      expect(payload(result)).toEqual({ state: 'saved', recordKey, flag });
      expectStatus(result, 200);
    }
    expect(await flagRows()).toHaveLength(4);
    const repeated = await post({ intent: 'flag', fileId, recordKey, flag: 'priority' });
    expect(payload(repeated)).toEqual({ state: 'saved', recordKey, flag: 'priority' });
    expect(await flagRows()).toHaveLength(4);

    const unflag = await post({ intent: 'unflag', fileId, recordKey, flag: 'priority' });
    expect(payload(unflag)).toEqual({ state: 'saved', recordKey, flag: 'priority' });
    expect(await flagRows()).toHaveLength(3);
    const unflagAgain = await post({ intent: 'unflag', fileId, recordKey, flag: 'priority' });
    expect(payload(unflagAgain)).toEqual({ state: 'cleared', recordKey, flag: 'priority' });

    for (const values of [
      { intent: 'flag', fileId, recordKey, flag: 'bogus' },
      { intent: 'flag', fileId, recordKey: '', flag: 'review' },
      { intent: 'flag', fileId, recordKey: 'x'.repeat(301), flag: 'review' },
    ]) {
      const invalid = await post(values);
      expect(payload<{ state: string }>(invalid)).toEqual({ state: 'invalid' });
      expectStatus(invalid, 400);
    }
    const duplicateFlag = form({ intent: 'flag', fileId, recordKey, flag: 'review' });
    duplicateFlag.append('flag', 'priority');
    const duplicateResult = await post(duplicateFlag);
    expect(payload<{ state: string }>(duplicateResult)).toEqual({ state: 'invalid' });
    expectStatus(duplicateResult, 400);

    const viewerResult = await post({ intent: 'flag', fileId, recordKey: 'record:viewer', flag: 'priority' },
      { userId: 'viewer', role: 'viewer', canWritePolicy: false });
    expect(payload<{ state: string }>(viewerResult)).toEqual({ state: 'forbidden' });
    expectStatus(viewerResult, 403);
    expect((await flagRows()).some(row => row.recordKey === 'record:viewer')).toBe(false);

    await expectGateDenied(post({ intent: 'flag', fileId, recordKey: 'record:gated', flag: 'review' },
      { disabled: ['workspace.flags'] }));
    expect((await flagRows()).some(row => row.recordKey === 'record:gated')).toBe(false);

    await expectNotFoundResponse(post({ intent: 'flag', fileId: 'missing-file', recordKey, flag: 'review' }));
    await expectNotFoundResponse(post({ intent: 'flag', fileId: foreignFileId, recordKey, flag: 'review' },
      { workspaceId: otherWorkspaceId, userId: 'owner' }));
  }, 45_000);

  it('derives dismissal terms from current criteria, hides and restores rows, and enforces gates and roles', async () => {
    const dismiss = await post({
      intent: 'dismiss', fileId, recordKey: 'note:main-note', reason: 'off-topic', language: 'fr', term: 'BOGUS CLIENT TERM',
    }, { search: '?lang=en' });
    expect(payload(dismiss)).toEqual({
      state: 'saved', recordKey: 'note:main-note', term: 'électricité propre', reason: 'off-topic',
    });
    expectStatus(dismiss, 200);
    const dismissal = await database.prepare(`SELECT term, reason FROM policy_file_feed_dismissal
      WHERE workspace_id=?1 AND file_id=?2 AND record_key=?3`).bind(workspaceId, fileId, 'note:main-note')
      .first<{ term: string; reason: string }>();
    expect(dismissal).toEqual({ term: normalizeForSearch('électricité propre'), reason: 'off-topic' });

    const hidden = payload<{
      rows: Array<{ fileId: string; recordKey: string }>;
      files: Array<{ id: string; dismissedCount: number }>;
      flagsEnabled: boolean; readerEnabled: boolean; canWrite: boolean; canBrief: boolean;
    }>(await loadFeed());
    expect(hidden.flagsEnabled).toBe(true);
    expect(hidden.readerEnabled).toBe(true);
    expect(hidden.canWrite).toBe(true);
    expect(hidden.canBrief).toBe(true);
    expect(hidden.rows.some(row => row.fileId === fileId && row.recordKey === 'note:main-note')).toBe(false);
    expect(hidden.files.find(file => file.id === fileId)?.dismissedCount).toBe(1);
    expect(JSON.stringify(hidden)).not.toContain('OTHER TENANT SECRET NOTE');

    await expectGateDenied(post({ intent: 'undismiss', fileId, recordKey: 'note:main-note', term: 'électricité propre' },
      { disabled: ['workspace.flags'] }));
    expect(await count('policy_file_feed_dismissal', 'workspace_id=?1 AND file_id=?2 AND record_key=?3',
      workspaceId, fileId, 'note:main-note')).toBe(1);
    const viewerUndismiss = await post({ intent: 'undismiss', fileId, recordKey: 'note:main-note', term: 'électricité propre' },
      { userId: 'viewer', role: 'viewer', canWritePolicy: false });
    expect(payload<{ state: string }>(viewerUndismiss)).toEqual({ state: 'forbidden' });
    expectStatus(viewerUndismiss, 403);
    expect(await count('policy_file_feed_dismissal', 'workspace_id=?1 AND file_id=?2 AND record_key=?3',
      workspaceId, fileId, 'note:main-note')).toBe(1);

    const undismiss = await post({ intent: 'undismiss', fileId, recordKey: 'note:main-note', term: 'électricité propre' });
    expect(payload(undismiss)).toEqual({ state: 'cleared', recordKey: 'note:main-note' });
    expectStatus(undismiss, 200);
    expect(await count('policy_file_feed_dismissal', 'workspace_id=?1 AND file_id=?2 AND record_key=?3',
      workspaceId, fileId, 'note:main-note')).toBe(0);
    const restored = payload<{
      rows: Array<{ fileId: string; recordKey: string }>;
      files: Array<{ id: string; dismissedCount: number }>;
      flagsEnabled: boolean; readerEnabled: boolean; canWrite: boolean; canBrief: boolean;
    }>(await loadFeed());
    expect(restored.rows.some(row => row.fileId === fileId && row.recordKey === 'note:main-note')).toBe(true);
    expect(restored.files.find(file => file.id === fileId)?.dismissedCount).toBe(0);

    const viewerDismiss = await post({ intent: 'dismiss', fileId, recordKey: 'note:viewer-dismiss', reason: 'wrong-subject', language: 'en' },
      { userId: 'viewer', role: 'viewer', canWritePolicy: false });
    expect(payload<{ state: string }>(viewerDismiss)).toEqual({ state: 'forbidden' });
    expectStatus(viewerDismiss, 403);
    expect(await count('policy_file_feed_dismissal', 'workspace_id=?1 AND file_id=?2 AND record_key=?3',
      workspaceId, fileId, 'note:viewer-dismiss')).toBe(0);

    await expectNotFoundResponse(post({ intent: 'dismiss', fileId: 'missing-file', recordKey: 'note:missing-dismiss',
      reason: 'off-topic', language: 'en' }));
    expect(await count('policy_file_feed_dismissal', 'workspace_id=?1 AND file_id=?2', workspaceId, 'missing-file')).toBe(0);
    await expectNotFoundResponse(post({ intent: 'dismiss', fileId: foreignFileId, recordKey: 'note:foreign-dismiss',
      reason: 'off-topic', language: 'en' }));
    expect(await count('policy_file_feed_dismissal', 'workspace_id=?1 AND record_key=?2', workspaceId, 'note:foreign-dismiss')).toBe(0);

    await expectGateDenied(post({ intent: 'dismiss', fileId, recordKey: 'note:gated-dismiss', reason: 'off-topic' },
      { disabled: ['workspace.flags'] }));
    expect(await count('policy_file_feed_dismissal', 'workspace_id=?1 AND file_id=?2 AND record_key=?3',
      workspaceId, fileId, 'note:gated-dismiss')).toBe(0);

    const noCriteria = await post({ intent: 'dismiss', fileId: noCriteriaFileId, recordKey: 'note:none', reason: 'off-topic', language: 'en' });
    expect(payload<{ state: string }>(noCriteria)).toEqual({ state: 'invalid' });
    expectStatus(noCriteria, 400);

    const invalidInputs: Array<Record<string, string>> = [
      { intent: 'dismiss', fileId, recordKey: 'note:x', reason: 'bogus', language: 'en' },
      { intent: 'dismiss', fileId, recordKey: 'x'.repeat(301), reason: 'off-topic', language: 'en' },
      { intent: 'dismiss', fileId, recordKey: 'note:x', reason: 'off-topic', language: 'de' },
      { intent: 'undismiss', fileId, recordKey: 'note:x', term: 'x'.repeat(301) },
    ];
    for (const values of invalidInputs) {
      const invalid = await post(values);
      expect(payload<{ state: string }>(invalid)).toEqual({ state: 'invalid' });
      expectStatus(invalid, 400);
    }
  }, 60_000);

  it('projects safe reader state and proof fields through the loader without tenant leaks', async () => {
    const committeeLive = {
      recordKey: 'committee:feed-live-proof:en', source: 'committee', kind: 'meeting', title: 'Live committee proof row',
      meta: { type: 'Meeting', date: '2026-12-16', language: 'en', committee: 'Housing',
        officialUrl: 'https://www.ourcommons.ca/DocumentViewer/en/45-1/ENVI/meeting-123' },
      matchReasons: ['term'], flags: [], saved: false, tracked: false, excerpt: 'COMMITTEE_SECRET_EXCERPT',
      evidenceProof: 'FORGED_LIVE_PROOF', sourceKey: 'FORGED_LIVE_KEY',
      reader: { path: '', contentState: 'full' },
    };
    const fundingNotice = 'Source: Natural Sciences and Engineering Research Council of Canada (NSERC). Metadata only; not the official version. Non-commercial use only under the Canada.ca Terms and conditions (https://www.canada.ca/en/transparency/terms.html); commercial reproduction is not approved.';
    const fundingLive = {
      recordKey: 'funding:live:en', source: 'funding', kind: 'funding', title: 'Live funding row',
      meta: { type: 'Funding opportunity', language: 'en', body: fundingNotice, officialUrl: 'https://example.test/funding-live' },
      excerpt: 'SECRET_FUNDING_EXCERPT', matchReasons: ['term'], flags: [], saved: false, tracked: false,
      reader: { path: '', contentState: 'full' },
    };
    const consultationLive = {
      recordKey: 'consultation:live:en', source: 'consultation', kind: 'consultation', title: 'Live consultation row',
      meta: { type: 'Consultation', language: 'en', body: 'Rights: Open Government Licence – Canada.',
        officialUrl: 'https://example.test/consultation-live' },
      excerpt: 'SECRET_CONSULTATION_EXCERPT', matchReasons: ['term'], flags: [], saved: false, tracked: false,
      reader: { path: '', contentState: 'excerpt' },
    };
    const fetchMock = vi.fn(async (input: RequestInfo | URL) => {
      const request = input instanceof Request ? input : new Request(input);
      const url = new URL(request.url);
      if (url.pathname !== '/api/workspace/feed') return Response.json({ records: [], coverage: [], hiddenExclusionCount: 0, checkedAt: null });
      const term = url.searchParams.get('termEn') ?? url.searchParams.get('termFr') ?? '';
      if (!term.includes('clean')) {
        return Response.json({ records: [], coverage: [{ source: 'committee', state: 'covered' }], hiddenExclusionCount: 0, checkedAt: '2026-12-16T12:00:00Z' });
      }
      return Response.json({
        records: [committeeLive, fundingLive, consultationLive],
        coverage: [
          { source: 'committee', state: 'partial' },
          { source: 'funding', state: 'partial' },
          { source: 'consultation', state: 'partial' },
        ],
        hiddenExclusionCount: 0, checkedAt: '2026-12-16T12:00:00Z',
      });
    });
    const loaded = payload<{
      rows: Array<{
        fileId: string; recordKey: string; source: string; kind: string;
        evidenceProof?: string; sourceKey?: string; readerContentState?: string; readerExcerpt?: string;
        meta: Record<string, unknown>;
      }>;
      files: Array<{ id: string }>;
      flagsEnabled: boolean; readerEnabled: boolean; canWrite: boolean; canBrief: boolean;
    }>(await loadFeed({
      env: {
        CIVICSIGNAL_API: { fetch: fetchMock } as unknown as AppEnv['CIVICSIGNAL_API'],
        WORKSPACE_API_CREDENTIALS: API_CREDENTIALS,
      },
    }));
    expect(loaded).toMatchObject({ flagsEnabled: true, readerEnabled: true, canWrite: true, canBrief: true });
    expect(loaded.files.some(file => file.id === foreignFileId)).toBe(false);
    expect(JSON.stringify(loaded)).not.toContain('OTHER TENANT SECRET NOTE');
    const rows = new Map(loaded.rows.map(row => [row.recordKey, row]));

    const committee = rows.get('committee:feed-live-proof:en');
    expect(committee).toMatchObject({ readerContentState: 'metadata-only' });
    expect(committee).not.toHaveProperty('readerExcerpt');
    expect(typeof committee?.evidenceProof).toBe('string');
    expect(committee?.evidenceProof).not.toBe('FORGED_LIVE_PROOF');
    expect(typeof committee?.sourceKey).toBe('string');
    expect(committee?.sourceKey).not.toBe('FORGED_LIVE_KEY');

    for (const key of ['funding:live:en', 'consultation:live:en']) {
      const row = rows.get(key);
      expect(row).toMatchObject({ readerContentState: 'metadata-only' });
      expect(row).not.toHaveProperty('readerExcerpt');
      expect(row).not.toHaveProperty('evidenceProof');
      expect(row).not.toHaveProperty('sourceKey');
      expect(row).not.toHaveProperty('gazetteEvent');
      expect(row?.meta).not.toHaveProperty('body');
    }
    expect(rows.get('funding:live:en')?.meta.attribution).toBe(fundingNotice);

    const note = rows.get('note:main-note');
    expect(note).toMatchObject({ readerContentState: 'full', readerExcerpt: 'Main feed note' });
    expect(note).not.toHaveProperty('excerpt');
    expect(note?.meta).not.toHaveProperty('body');

    const statute = rows.get('evidence:statute-feed-1:en');
    expect(statute).toMatchObject({ source: 'evidence', kind: 'Provision', readerContentState: 'metadata-only' });
    expect(typeof statute?.evidenceProof).toBe('string');
    expect(typeof statute?.sourceKey).toBe('string');

    const json = JSON.stringify(loaded);
    for (const secretValue of ['COMMITTEE_SECRET_EXCERPT', 'SECRET_FUNDING_EXCERPT', 'SECRET_CONSULTATION_EXCERPT',
      'FORGED_LIVE_PROOF', 'FORGED_LIVE_KEY', 'OTHER TENANT SECRET NOTE']) {
      expect(json).not.toContain(secretValue);
    }
  }, 60_000);

  it('issues and saves consultation metadata-only proofs through the cross-file Feed and Add to brief', async () => {
    const metadata = {
      id: 'esdc-edsc_C-900001', ownerOrg: 'esdc-edsc', registrationNumber: 'C-900001', language: 'en' as const,
      title: 'Accessibility consultation for clean electricity',
      issuer: 'Employment and Social Development Canada', statusCode: 'O', status: 'Open',
      startDate: '2026-10-27', endDate: '2027-01-29',
      officialUrl: 'https://www.canada.ca/en/consultation-clean-electricity.html',
      sourceLinkKind: 'official' as const, sourceLinkGap: false,
      observedAt: '2026-11-24T12:00:00.000Z', revision: 1, firstObservedAt: '2026-10-27T12:00:00.000Z',
    };
    const proven = {
      recordKey: 'consultation:esdc-edsc_C-900001:en', source: 'consultation', kind: 'consultation',
      title: metadata.title,
      meta: {
        type: 'Consultation', subtype: 'Employment and Social Development Canada · Open',
        language: 'en', body: CONSULTATION_ATTRIBUTIONS.en, date: metadata.startDate, dateISO: metadata.startDate,
        deadline: metadata.endDate, deadlineState: 'stated', deadlineDateISO: metadata.endDate,
        officialUrl: metadata.officialUrl,
      },
      consultation: metadata, matchReasons: ['term'], flags: [], saved: false, tracked: false,
      evidenceProof: 'FORGED_CONSULTATION_PROOF', sourceKey: 'FORGED_CONSULTATION_KEY',
      reader: { path: '', contentState: 'metadata-only' },
    };
    const unproven = {
      ...proven, recordKey: 'consultation:esdc-edsc_C-900002:en', title: 'Read-only consultation',
      consultation: undefined, evidenceProof: 'FORGED_READ_ONLY_PROOF', sourceKey: 'FORGED_READ_ONLY_KEY',
      excerpt: 'SECRET_READ_ONLY_DESCRIPTION', reader: { path: '', contentState: 'full' },
    };
    const fetchMock = vi.fn(async (input: RequestInfo | URL) => {
      const request = input instanceof Request ? input : new Request(input);
      const url = new URL(request.url);
      if (url.pathname !== '/api/workspace/feed') {
        return Response.json({ records: [], coverage: [], hiddenExclusionCount: 0, checkedAt: null });
      }
      const term = url.searchParams.get('termEn') ?? url.searchParams.get('termFr') ?? '';
      if (!term.includes('clean')) {
        return Response.json({ records: [], coverage: [{ source: 'consultation', state: 'partial' }],
          hiddenExclusionCount: 0, checkedAt: '2026-12-16T12:00:00Z' });
      }
      return Response.json({
        records: [proven, unproven],
        coverage: [{ source: 'consultation', state: 'partial' }],
        hiddenExclusionCount: 0, checkedAt: '2026-12-16T12:00:00Z',
      });
    });
    const env = {
      CIVICSIGNAL_API: { fetch: fetchMock } as unknown as AppEnv['CIVICSIGNAL_API'],
      WORKSPACE_API_CREDENTIALS: API_CREDENTIALS,
    };
    const loaded = payload<{
      rows: Array<{
        recordKey: string; source: string; kind: string; title: string;
        evidenceProof?: string; sourceKey?: string; consultation?: typeof metadata;
        readerContentState?: string; readerExcerpt?: string; meta: Record<string, unknown>;
      }>;
      canWrite: boolean; canBrief: boolean;
    }>(await loadFeed({ env }));
    const rows = new Map(loaded.rows.map(row => [row.recordKey, row]));
    const provenRow = rows.get(proven.recordKey);
    expect(provenRow).toMatchObject({
      source: 'consultation', kind: 'consultation', consultation: metadata,
      readerContentState: 'metadata-only',
    });
    expect(typeof provenRow?.evidenceProof).toBe('string');
    expect(provenRow?.evidenceProof).not.toBe('FORGED_CONSULTATION_PROOF');
    expect(typeof provenRow?.sourceKey).toBe('string');
    expect(provenRow?.sourceKey).not.toBe('FORGED_CONSULTATION_KEY');
    expect(provenRow).not.toHaveProperty('readerExcerpt');
    const unprovenRow = rows.get(unproven.recordKey);
    expect(unprovenRow).toMatchObject({ source: 'consultation', readerContentState: 'metadata-only' });
    expect(unprovenRow).not.toHaveProperty('consultation');
    expect(unprovenRow).not.toHaveProperty('evidenceProof');
    expect(unprovenRow).not.toHaveProperty('sourceKey');
    expect(JSON.stringify(loaded)).not.toMatch(/SECRET_CONSULTATION_DESCRIPTION|SECRET_READ_ONLY_DESCRIPTION|FORGED_CONSULTATION_PROOF|FORGED_READ_ONLY_PROOF/iu);

    const proof = provenRow!.evidenceProof!;
    const sourceKey = provenRow!.sourceKey!;
    const save = await post({
      intent: 'save-source-evidence', fileId, proof,
      title: 'Forged consultation title', officialUrl: 'https://attacker.test/',
      excerpt: 'Forged consultation body', description: 'Forged description', revisionId: 'forged',
    });
    expect(payload<{ state: string }>(save)).toEqual({ state: 'saved' });
    expectStatus(save, 200);
    const repeated = await post({ intent: 'save-source-evidence', fileId, proof });
    expect(payload<{ state: string }>(repeated)).toEqual({ state: 'already-saved' });
    expectStatus(repeated, 200);
    expect(await sourceCount(metadata.id)).toBe(1);
    const stored = await database.prepare(`SELECT title, citation, official_url AS officialUrl, attribution,
        excerpt, anchors_json AS anchorsJson, metadata_json AS metadataJson
      FROM policy_file_source_evidence WHERE workspace_id=?1 AND file_id=?2 AND source_id=?3`)
      .bind(workspaceId, fileId, metadata.id).first<Record<string, unknown>>();
    expect(stored).toMatchObject({
      title: metadata.title, citation: 'Consultation C-900001 — ' + metadata.title,
      officialUrl: metadata.officialUrl, attribution: CONSULTATION_ATTRIBUTIONS.en,
      excerpt: null, anchorsJson: null,
    });
    const storedMetadata = JSON.parse(String(stored?.metadataJson)) as Record<string, unknown>;
    expect(storedMetadata).toMatchObject({
      ...metadata, attribution: CONSULTATION_ATTRIBUTIONS.en, licence: CONSULTATION_LICENCE,
      licenceUrl: CONSULTATION_LICENCE_URL, datasetUrl: CONSULTATION_DATASET_URL,
    });
    expect(JSON.stringify(storedMetadata)).not.toMatch(/"(?:description|rationale|reportUrl|participationNotices|submissions)":|SECRET/iu);

    const added = await post({
      intent: 'add-source-to-brief', fileId, proof,
      sourceKey: JSON.stringify(['consultation', 'forged', 'forged', 'metadata-fingerprint-v1', 'fr']),
      title: 'Forged title', excerpt: 'Forged body', description: 'Forged description',
    }, { search: '?lang=fr' });
    expect(added).toBeInstanceOf(Response);
    const location = redirectLocation(added);
    expect(location.pathname).toBe(`/workspaces/${workspaceId}/files/${fileId}/brief`);
    expect(location.searchParams.get('lang')).toBe('fr');
    expect(location.searchParams.get('add')).toBe(sourceKey);
    expect(await sourceCount(metadata.id)).toBe(1);
    const briefContext = makeArgs(database, { search: '?lang=fr' });
    const brief = payload<{
      sources: Array<{ source: string; sourceId: string; metadata?: Record<string, unknown> }>;
      initialSelection: { sourceKeys: string[]; noteIds: string[]; checkKeys: string[] };
    }>(await policyBriefRoute.loader({
      context: briefContext.context,
      request: new Request(location, { headers: { 'x-fixture-user': 'owner' } }),
      url: location, params: { workspaceId, fileId },
    }));
    expect(brief.initialSelection).toEqual({ sourceKeys: [sourceKey], noteIds: [], checkKeys: [] });
    const savedSource = brief.sources.find(source => source.source === 'consultation' && source.sourceId === metadata.id);
    expect(savedSource).toBeTruthy();
    expect(savedSource?.metadata).toMatchObject({ id: metadata.id, language: 'en', title: metadata.title });
    expect(JSON.stringify(brief)).not.toMatch(/"(?:description|rationale|reportUrl|participationNotices|submissions)":|SECRET/iu);

    const viewerProof = await scopedProof({ workspaceId, fileId, userId: 'viewer' },
      { source: 'consultation', ...metadata, excerpt: null });
    const viewerResult = await post({ intent: 'save-source-evidence', fileId, proof: viewerProof },
      { userId: 'viewer', role: 'viewer', canWritePolicy: false });
    expect(payload<{ state: string }>(viewerResult)).toEqual({ state: 'forbidden' });
    expectStatus(viewerResult, 403);
    const crossWorkspace = await post({ intent: 'save-source-evidence', fileId: foreignFileId, proof },
      { workspaceId: otherWorkspaceId, userId: 'other-owner' });
    expect(payload<{ state: string }>(crossWorkspace)).toEqual({ state: 'invalid' });
    expect(await sourceCount(metadata.id)).toBe(1);
  }, 60_000);

  it('rejects oversized inputs before writes and tolerates many extra form fields', async () => {
    const oversizedProof = 'x'.repeat(maxEvidenceProofLength + 1);
    const proofResult = await post({ intent: 'save-source-evidence', fileId, proof: oversizedProof });
    expect(payload<{ state: string }>(proofResult)).toEqual({ state: 'invalid' });
    expectStatus(proofResult, 400);
    const addProofResult = await post({ intent: 'add-source-to-brief', fileId, proof: oversizedProof });
    expect(payload<{ state: string }>(addProofResult)).toEqual({ state: 'invalid' });
    expectStatus(addProofResult, 400);

    const oversizedInputs: Array<Record<string, string>> = [
      { intent: 'flag', fileId: 'f'.repeat(161), recordKey: 'note:x', flag: 'review' },
      { intent: 'flag', fileId, recordKey: 'r'.repeat(301), flag: 'review' },
      { intent: 'dismiss', fileId, recordKey: 'r'.repeat(301), reason: 'off-topic', language: 'en' },
      { intent: 'undismiss', fileId, recordKey: 'note:x', term: 't'.repeat(301) },
      { intent: 'add-source-to-brief', fileId, sourceKey: 's'.repeat(4097) },
      { intent: 'unknown', fileId },
      { intent: 'flag', fileId, flag: 'review' },
    ];
    for (const values of oversizedInputs) {
      const invalid = await post(values);
      expect(payload<{ state: string }>(invalid)).toEqual({ state: 'invalid' });
      expectStatus(invalid, 400);
    }
    const duplicateFile = form({ intent: 'flag', fileId, recordKey: 'record:dup-file', flag: 'review' });
    duplicateFile.append('fileId', otherFileId);
    const duplicateResult = await post(duplicateFile);
    expect(payload<{ state: string }>(duplicateResult)).toEqual({ state: 'invalid' });
    expectStatus(duplicateResult, 400);

    const many = form({ intent: 'flag', fileId, recordKey: 'record:many-fields', flag: 'follow-up' });
    for (let index = 0; index < 200; index += 1) many.set(`extra-${index}`, `value-${index}`);
    const manyResult = await post(many);
    expect(payload(manyResult)).toEqual({ state: 'saved', recordKey: 'record:many-fields', flag: 'follow-up' });
    expect((await flagRows()).some(row => row.recordKey === 'record:many-fields' && row.flag === 'follow-up')).toBe(true);

    const record = committeeRecord(freshSourceId('many-field-save'));
    const proof = await proofFor(record);
    const manySave = form({ intent: 'save-source-evidence', fileId, proof: proof.proof });
    for (let index = 0; index < 200; index += 1) manySave.set(`forged-${index}`, `value-${index}`);
    const manySaveResult = await post(manySave);
    expect(payload<{ state: string }>(manySaveResult)).toEqual({ state: 'saved' });
    expect(await sourceCount(record.sourceId)).toBe(1);
  }, 60_000);
});
