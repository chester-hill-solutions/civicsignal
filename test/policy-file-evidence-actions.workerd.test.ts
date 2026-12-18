import { Miniflare } from 'miniflare';
import { RouterContextProvider } from 'react-router';
import { afterAll, beforeAll, describe, expect, it, vi } from 'vitest';
import { createPolicyFiles } from '../src/web/policy-files.server';
import { createEvidenceProofs, type PolicySourceEvidenceInput } from '../src/web/policy-evidence.server';
import { createPolicyGazette } from '../src/web/policy-gazette.server';
import { BILLS_CANADA } from '../src/corpora/policies';
import {
  CONSULTATION_ATTRIBUTIONS, CONSULTATION_DATASET_URL, CONSULTATION_LICENCE, CONSULTATION_LICENCE_URL,
} from '../src/corpora/consultations';
import { billFeedOfficialUrl, billFeedRecordKey, type FeedRecord } from '../src/web/policy-file-feed';
import { metadataFingerprintV1, policyBriefSourceKey, type PolicyEvidenceReference } from '../src/web/policy-source-evidence';
import { createWorkspaceAccess } from '../src/web/workspace-access.server';
import { applyHomeAuthMigrations } from './helpers/home-migrations';
import { featureKeys, evaluateFeature, type GateConfig } from '../services/home/app/gates';
import { appEnv, type AppEnv } from '../services/home/app/env.server';
import { workspaceGateContext, type WorkspaceGate } from '../services/home/app/middleware.server';

type FileRouteArgs = { context: RouterContextProvider; request: Request; url: URL; params: { workspaceId: string; fileId: string } };
type FileRoute = { action: (args: FileRouteArgs) => Promise<unknown>; loader: (args: FileRouteArgs) => Promise<unknown> };
type BriefRoute = { loader: (args: FileRouteArgs) => Promise<unknown> };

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

const policyFileRoute = await vi.importActual('../services/home/app/routes/policy-file.tsx') as FileRoute;
const policyFileSettingsRoute = await vi.importActual('../services/home/app/routes/policy-file-settings.tsx') as FileRoute;
const policyBriefRoute = await vi.importActual('../services/home/app/routes/policy-brief.tsx') as BriefRoute;

const workspaceId = 'm15-evidence-workspace';
const otherWorkspaceId = 'm15-evidence-other';
const fileId = 'm15-evidence-file';
const otherFileId = 'm15-evidence-other-file';
const billFileId = 'm15-evidence-bill-file';
const consultationFileId = 'm15-evidence-consultation-file';
const secret = 'm15-evidence-route-test-signing-secret-long-enough';
const owner = { workspaceId, fileId, userId: 'owner' };
const committee: PolicySourceEvidenceInput = {
  source: 'committee', sourceId: 'house-envi-m15-route-item', language: 'en', kind: 'meeting',
  title: 'Server-resolved committee record', citation: 'ENVI meeting 123',
  officialUrl: 'https://www.ourcommons.ca/DocumentViewer/en/45-1/ENVI/meeting-123',
  sourceDate: '2026-12-10', excerpt: null,
};
const billSession = '45-1';

function catalogueBill(key: string, legisInfoId: number, language: 'en' | 'fr', title: string): FeedRecord {
  const firstReadingDate = '2026-12-08';
  return {
    recordKey: billFeedRecordKey(billSession, key, language), source: 'bill', kind: 'bill', title,
    meta: { type: language === 'fr' ? 'Projet de loi' : 'Bill', language,
      officialUrl: billFeedOfficialUrl(billSession, key, language), date: firstReadingDate },
    bill: { session: billSession, key, legisInfoId, status: language === 'fr' ? 'À l’étude' : 'Under consideration', firstReadingDate },
    matchReasons: ['term'], hiddenExclusionCount: 0, flags: [], saved: false, tracked: false,
    reader: { path: '', contentState: 'metadata-only' },
  };
}

function consultationMetadata(language: 'en' | 'fr') {
  const issuer = language === 'fr' ? 'Emploi et Développement social Canada' : 'Employment and Social Development Canada';
  return {
    id: 'esdc-edsc_C-1235757', ownerOrg: 'esdc-edsc', registrationNumber: 'C-1235757', language,
    title: language === 'fr' ? 'Consultation sur l’accessibilité des technologies' : 'Accessibility technologies consultation',
    issuer, statusCode: 'O', status: language === 'fr' ? 'Ouvert' : 'Open',
    startDate: '2026-10-27', endDate: '2027-01-29',
    officialUrl: language === 'fr' ? 'https://www.canada.ca/fr/consultation.html' : 'https://www.canada.ca/en/consultation.html',
    sourceLinkKind: 'official' as const, sourceLinkGap: false,
    observedAt: '2026-11-24T12:00:00.000Z', revision: 1, firstObservedAt: '2026-10-27T12:00:00.000Z',
  };
}

function catalogueConsultation(language: 'en' | 'fr', overrides: Partial<FeedRecord> = {}): FeedRecord {
  const metadata = consultationMetadata(language);
  return {
    recordKey: `consultation:${metadata.id}:${language}`, source: 'consultation', kind: 'consultation',
    title: metadata.title,
    meta: {
      type: 'Consultation', subtype: `${metadata.issuer} · ${metadata.status}`, language,
      body: CONSULTATION_ATTRIBUTIONS[language], date: metadata.startDate, dateISO: metadata.startDate,
      deadline: metadata.endDate, deadlineState: 'stated', deadlineDateISO: metadata.endDate,
      officialUrl: metadata.officialUrl,
    },
    consultation: metadata,
    matchReasons: ['term'], hiddenExclusionCount: 0, flags: [], saved: false, tracked: false,
    reader: { path: '', contentState: 'metadata-only' }, ...overrides,
  };
}

function catalogueBinding(...records: FeedRecord[]) {
  return vi.fn(async (request: Request) => {
    const url = new URL(request.url);
    if (url.pathname !== '/api/workspace/feed') return new Response(null, { status: 404 });
    return Response.json({ records: records.filter(record => record.meta.language === url.searchParams.get('language')),
      coverage: [{ source: 'bill', state: 'partial' }], hiddenExclusionCount: 0, checkedAt: '2026-12-09T12:00:00Z' });
  });
}

const gateConfig: GateConfig = { plan: 'enterprise', disabled: false, quotaExhausted: false,
  killSwitch: new Set(), allowlist: {}, overrides: {} };
const gateActor = { workspaceId, role: 'owner' as const, canWritePolicy: true, canManageMembers: true };

function makeGate(database: D1Database, userId: string, disabled: readonly string[] = []): WorkspaceGate {
  const evaluated = Object.fromEntries(featureKeys.map(key => [key, evaluateFeature(key, gateConfig, gateActor)])) as WorkspaceGate['features'];
  for (const key of disabled) evaluated[key as keyof typeof evaluated] = {
    allowed: false, denial: 'feature_unavailable', source: 'kill-switch',
  };
  return { workspaceId, workspaceName: 'Evidence workspace', userId, role: 'owner', canWritePolicy: true,
    canManageMembers: true, plan: 'enterprise', headers: new Headers({ 'Cache-Control': 'private, no-store' }), database,
    access: createWorkspaceAccess(database), features: evaluated };
}

function makeArgs(database: D1Database, options: {
  userId?: string; workspaceId?: string; fileId?: string; method?: 'GET' | 'POST'; form?: FormData;
  language?: 'en' | 'fr'; disabled?: readonly string[]; catalogueFetch?: ReturnType<typeof catalogueBinding>;
} = {}): FileRouteArgs {
  const userId = options.userId ?? 'owner';
  const targetWorkspace = options.workspaceId ?? workspaceId;
  const targetFile = options.fileId ?? fileId;
  const url = new URL(`https://civicsignal.test/workspaces/${targetWorkspace}/files/${targetFile}`);
  if (options.language === 'fr') url.searchParams.set('lang', 'fr');
  const request = new Request(url, { method: options.method ?? (options.form ? 'POST' : 'GET'), body: options.form,
    headers: { 'x-fixture-user': userId } });
  const context = new RouterContextProvider();
  const env = {
    APP_AUTH_DB: database, APP_AUTH_SECRET: secret, WORKSPACE_GATE_PLAN: 'enterprise',
    WORKSPACE_GATE_KILL: options.disabled?.join(','),
    ...(options.catalogueFetch && {
      CIVICSIGNAL_API: { fetch: options.catalogueFetch },
      WORKSPACE_API_CREDENTIALS: JSON.stringify({ [workspaceId]: { id: workspaceId, key: 'fixture-catalogue-key' } }),
    }),
  } as AppEnv;
  context.set(appEnv, env);
  context.set(workspaceGateContext, makeGate(database, userId, options.disabled));
  return { context, request, url, params: { workspaceId: targetWorkspace, fileId: targetFile } };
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

async function expectGateDenied(result: Promise<unknown>) {
  try {
    await result;
    throw new Error('Expected the feature gate to deny this mutation');
  } catch (error) {
    if (!(error instanceof Response)) throw error;
    expect([402, 403]).toContain(error.status);
  }
}

describe.runIf(process.env.CIVICSIGNAL_WORKERD_TESTS === '1')('policy-file evidence route actions in disposable D1', () => {
  let worker: Miniflare;
  let database: D1Database;
  let files: ReturnType<typeof createPolicyFiles>;
  let nextRecord = 0;

  beforeAll(async () => {
    const name = 'policy-file-evidence-actions-route-test';
    worker = new Miniflare({ telemetry: { enabled: false }, workers: [{ config: {
      name, compatibilityDate: '2026-10-22', env: { DB: { type: 'd1', id: name, dev: { remote: false } } },
      manifest: { mainModule: 'worker.js', modules: { 'worker.js': {
        type: 'esm', contents: 'export default { fetch() { return new Response(null); } };',
      } } },
    } }] });
    database = await worker.getD1Database('DB', name);
    await applyHomeAuthMigrations(database);
    await database.batch([
      database.prepare('INSERT INTO workspace(id,name) VALUES (?1,?2),(?3,?4)')
        .bind(workspaceId, 'M15 Evidence', otherWorkspaceId, 'Other workspace'),
      database.prepare(`INSERT INTO user(id,name,email,email_verified) VALUES
        ('owner','Owner','owner@example.test',1),('viewer','Viewer','viewer@example.test',1),
        ('other-owner','Other owner','other-owner@example.test',1)`),
      database.prepare(`INSERT INTO workspace_member(id,workspace_id,user_id,role_id) VALUES
        ('m15-owner',?1,'owner','owner'),('m15-viewer',?1,'viewer','viewer'),('m15-other-owner',?2,'other-owner','owner')`)
        .bind(workspaceId, otherWorkspaceId),
      database.prepare(`INSERT INTO policy_file(workspace_id,id,title,created_by) VALUES
        (?1,?2,'M15 evidence route','owner'),(?1,?3,'Other file','owner'),(?4,?5,'Other tenant file','other-owner'),
        (?1,?6,'Bill evidence from catalogue','owner')`)
        .bind(workspaceId, fileId, otherFileId, otherWorkspaceId, 'm15-other-tenant-file', billFileId),
      database.prepare(`INSERT INTO policy_file_criteria_revision(workspace_id,file_id,revision_id,sequence,criteria_json,
        origin,actor_user_id,created_at,reason,operation_id)
        VALUES (?1,?2,'bills-criteria',1,?3,'edit','owner',1760000000000,'Fixture bill watch terms','bills-criteria')`)
        .bind(workspaceId, billFileId, JSON.stringify({ question: 'What bills affect wetlands?',
          termEn: 'wetlands', termFr: 'milieux humides', exclusionsEn: [], exclusionsFr: [] })),
      database.prepare(`INSERT INTO policy_file_criteria_head(workspace_id,file_id,current_revision_id,version)
        VALUES (?1,?2,'bills-criteria',1)`).bind(workspaceId, billFileId),
      database.prepare(`INSERT INTO policy_file(workspace_id,id,title,created_by) VALUES (?1,?2,'Consultations','owner')`)
        .bind(workspaceId, consultationFileId),
      database.prepare(`INSERT INTO policy_file_criteria_revision(workspace_id,file_id,revision_id,sequence,criteria_json,
        origin,actor_user_id,created_at,reason,operation_id)
        VALUES (?1,?2,'consultations-criteria',1,?3,'edit','owner',1760000000000,'Fixture consultation watch terms','consultations-criteria')`)
        .bind(workspaceId, consultationFileId, JSON.stringify({ question: 'What consultations affect accessibility?',
          termEn: 'accessibility', termFr: 'accessibilite', exclusionsEn: [], exclusionsFr: [] })),
      database.prepare(`INSERT INTO policy_file_criteria_head(workspace_id,file_id,current_revision_id,version)
        VALUES (?1,?2,'consultations-criteria',1)`).bind(workspaceId, consultationFileId),
    ]);
    files = createPolicyFiles(database, { evidenceSecret: secret });
  }, 120_000);

  afterAll(async () => { await worker?.dispose(); });

  async function proofFor(record: PolicySourceEvidenceInput, actor = owner) {
    const issued = await files.issueSourceEvidenceProof(actor, record);
    if (!issued) throw new Error('Expected the server to issue a scoped evidence proof');
    return issued;
  }

  async function sourceCount(sourceId: string, targetFileId = fileId) {
    const row = await database.prepare(`SELECT COUNT(*) AS count FROM policy_file_source_evidence
      WHERE workspace_id=?1 AND file_id=?2 AND source_id=?3`).bind(workspaceId, targetFileId, sourceId).first<{ count: number }>();
    return row?.count ?? 0;
  }

  async function loadBrief(search = '', language: 'en' | 'fr' = 'en') {
    const args = makeArgs(database, { language });
    args.url.search = search;
    const request = new Request(args.url, { headers: { 'x-fixture-user': 'owner' } });
    return policyBriefRoute.loader({ ...args, request } as FileRouteArgs);
  }

  it('saves only signed evidence, keeps Save separate, and adds exactly the server-resolved source in French', async () => {
    const savedOnlyRecord = { ...committee, sourceId: `saved-only-${++nextRecord}` };
    const savedOnlyProof = await proofFor(savedOnlyRecord);
    const saveArgs = makeArgs(database, { language: 'fr', form: form({
      intent: 'save-source-evidence', proof: savedOnlyProof.proof, title: 'Forged title', officialUrl: 'https://attacker.test/',
      excerpt: 'Forged body', revisionId: 'forged-revision',
    }) });
    const saveResult = await policyFileRoute.action(saveArgs);
    expect(payload<{ state: string }>(saveResult).state).toBe('saved');
    expect(await sourceCount(savedOnlyRecord.sourceId)).toBe(1);
    const savedRow = await database.prepare(`SELECT title,official_url AS officialUrl,excerpt FROM policy_file_source_evidence
      WHERE workspace_id=?1 AND file_id=?2 AND source_id=?3`).bind(workspaceId, fileId, savedOnlyRecord.sourceId)
      .first<{ title: string; officialUrl: string; excerpt: string | null }>();
    expect(savedRow).toEqual({ title: savedOnlyRecord.title, officialUrl: savedOnlyRecord.officialUrl, excerpt: null });
    const repeated = await policyFileRoute.action(makeArgs(database, { form: form({ intent: 'save-source-evidence', proof: savedOnlyProof.proof }) }));
    expect(payload<{ state: string }>(repeated).state).toBe('already-saved');
    expect(await sourceCount(savedOnlyRecord.sourceId)).toBe(1);
    const emptySelection = payload<{ initialSelection: { sourceKeys: string[]; noteIds: string[]; checkKeys: string[] } }>(
      await loadBrief());
    expect(emptySelection.initialSelection).toEqual({ sourceKeys: [], noteIds: [], checkKeys: [] });

    const addRecord = { ...committee, sourceId: `add-proof-${++nextRecord}` };
    const addProof = await proofFor(addRecord);
    const added = await policyFileRoute.action(makeArgs(database, { language: 'fr', form: form({
      intent: 'add-source-to-brief', proof: addProof.proof,
      sourceKey: JSON.stringify(['committee', 'forged', 'forged', 'metadata-fingerprint-v1', 'fr']),
      title: 'Forged title', officialUrl: 'https://attacker.test/', excerpt: 'Forged text',
    }) }));
    expect(added).toBeInstanceOf(Response);
    const location = new URL((added as Response).headers.get('Location')!, 'https://civicsignal.test');
    expect(location.searchParams.get('lang')).toBe('fr');
    expect(location.searchParams.get('add')).toBe(addProof.sourceKey);
    expect(await sourceCount(addRecord.sourceId)).toBe(1);

    const briefData = payload<{ initialSelection: { sourceKeys: string[]; noteIds: string[]; checkKeys: string[] } }>(
      await policyBriefRoute.loader({ ...makeArgs(database, { language: 'fr' }), url: location,
        request: new Request(location, { headers: { 'x-fixture-user': 'owner' } }) } as FileRouteArgs));
    expect(briefData.initialSelection).toEqual({ sourceKeys: [addProof.sourceKey], noteIds: [], checkKeys: [] });

    const exactKeyAdd = await policyFileRoute.action(makeArgs(database, { form: form({
      intent: 'add-source-to-brief', sourceKey: addProof.sourceKey,
    }) }));
    expect(new URL((exactKeyAdd as Response).headers.get('Location')!, 'https://civicsignal.test').searchParams.get('add'))
      .toBe(addProof.sourceKey);
  }, 30_000);

  it('rejects forged keys and unlinked Gazette references without writing', async () => {
    const noKey = await policyFileRoute.action(makeArgs(database, { form: form({
      intent: 'add-source-to-brief', sourceKey: JSON.stringify(['committee', 'not-saved', 'fake', 'metadata-fingerprint-v1', 'en']),
    }) }));
    expect(payload<{ state: string }>(noKey).state).toBe('invalid');

    const eventKey = 'f'.repeat(64);
    await database.prepare(`INSERT INTO policy_file_gazette_reference(
        workspace_id,file_id,event_key,language,label,source_url,part,kind,publication_date,observed_at)
      VALUES (?1,?2,?3,'fr','Unlinked Gazette row','https://gazette.gc.ca/unlinked','II','added','2026-12-01','2026-12-02T00:00:00Z')`)
      .bind(workspaceId, fileId, eventKey).run();
    const legacy = (await createPolicyGazette(database).typedReferences(owner)).find(item => item.sourceId === eventKey);
    if (!legacy) throw new Error('Expected the unlinked Gazette fixture');
    const rejected = await policyFileRoute.action(makeArgs(database, { form: form({
      intent: 'add-source-to-brief', sourceKey: policyBriefSourceKey(legacy),
    }) }));
    expect(payload<{ state: string }>(rejected).state).toBe('invalid');
    expect(await database.prepare(`SELECT COUNT(*) AS count FROM policy_file_gazette_reference
      WHERE workspace_id=?1 AND file_id=?2`).bind(workspaceId, fileId).first<{ count: number }>()).toMatchObject({ count: 1 });
    expect(await database.prepare(`SELECT COUNT(*) AS count FROM policy_file_saved_brief
      WHERE workspace_id=?1 AND file_id=?2`).bind(workspaceId, fileId).first<{ count: number }>()).toMatchObject({ count: 0 });
  }, 30_000);

  it('omits statute text only through the signed excerpt selector and preserves exact anchors when included', async () => {
    const statuteInput = (sourceId: string) => ({
      sourceId, act: 'Food and Drugs Act', section: '16.1', language: 'en', citation: `${sourceId}, s. 16.1`,
      sourceUrl: 'https://laws-lois.justice.gc.ca/eng/acts/F-27/section-16.1.html', attribution: 'Justice Laws Website',
      excerpt: 'Only this bounded statutory excerpt may be stored.',
    } satisfies PolicySourceEvidenceInput);
    const omitted = statuteInput(`statute-omit-${++nextRecord}`);
    const omitProof = await files.issueEvidenceProof(owner, omitted);
    if (!omitProof) throw new Error('Expected a signed statute proof');
    const omittedSave = await policyFileRoute.action(makeArgs(database, { form: form({
      intent: 'save-evidence', proof: omitProof, excerptChoice: 'omit', excerpt: 'Forged body text',
    }) }));
    expect(payload<{ state: string }>(omittedSave).state).toBe('saved');
    const omittedRow = await database.prepare(`SELECT excerpt,anchors_json AS anchorsJson FROM policy_file_evidence
      WHERE workspace_id=?1 AND file_id=?2 AND source_id=?3`).bind(workspaceId, fileId, omitted.sourceId)
      .first<{ excerpt: string | null; anchorsJson: string | null }>();
    expect(omittedRow).toEqual({ excerpt: null, anchorsJson: null });

    const included = statuteInput(`statute-include-${++nextRecord}`);
    const includeProof = await files.issueEvidenceProof(owner, included);
    if (!includeProof) throw new Error('Expected a signed statute proof');
    const includedSave = await policyFileRoute.action(makeArgs(database, { form: form({
      intent: 'save-evidence', proof: includeProof, excerptChoice: 'include', excerpt: 'Forged body text',
    }) }));
    expect(payload<{ state: string }>(includedSave).state).toBe('saved');
    const includedRow = await database.prepare(`SELECT excerpt,anchors_json AS anchorsJson FROM policy_file_evidence
      WHERE workspace_id=?1 AND file_id=?2 AND source_id=?3`).bind(workspaceId, fileId, included.sourceId)
      .first<{ excerpt: string | null; anchorsJson: string | null }>();
    expect(includedRow?.excerpt).toBe(included.excerpt);
    expect(JSON.parse(includedRow?.anchorsJson ?? 'null')).toEqual([{
      kind: 'statute-section', sourceId: included.sourceId, section: '16.1', start: 0, end: included.excerpt!.length,
    }]);
  }, 30_000);

  it('enforces feature gates, writer permission, and tenant boundaries before mutation', async () => {
    const feedDisabled = await proofFor({ ...committee, sourceId: `feed-disabled-${++nextRecord}` });
    await expectGateDenied(policyFileRoute.action(makeArgs(database, { disabled: ['workspace.file_feed'], form: form({
      intent: 'save-source-evidence', proof: feedDisabled.proof,
    }) })));
    expect(await sourceCount(`feed-disabled-${nextRecord}`)).toBe(0);

    const briefDisabled = await proofFor({ ...committee, sourceId: `brief-disabled-${++nextRecord}` });
    await expectGateDenied(policyFileRoute.action(makeArgs(database, { disabled: ['workspace.brief'], form: form({
      intent: 'add-source-to-brief', proof: briefDisabled.proof,
    }) })));
    expect(await sourceCount(`brief-disabled-${nextRecord}`)).toBe(0);

    const viewerRecord = { ...committee, sourceId: `viewer-denied-${++nextRecord}` };
    const viewerProof = await createEvidenceProofs({ evidenceSecret: secret }).issue(
      { workspaceId, fileId, userId: 'viewer' }, viewerRecord);
    if (!viewerProof) throw new Error('Expected a scoped fixture proof');
    const viewerResult = await policyFileRoute.action(makeArgs(database, { userId: 'viewer', form: form({
      intent: 'save-source-evidence', proof: viewerProof,
    }) }));
    expect(payload<{ state: string }>(viewerResult).state).toBe('forbidden');
    expect(await sourceCount(viewerRecord.sourceId)).toBe(0);

    const crossTenantRecord = { ...committee, sourceId: `tenant-denied-${++nextRecord}` };
    const crossTenantProof = await createEvidenceProofs({ evidenceSecret: secret }).issue(
      { workspaceId, fileId, userId: 'other-owner' }, crossTenantRecord);
    if (!crossTenantProof) throw new Error('Expected a scoped fixture proof');
    await expect(policyFileRoute.action(makeArgs(database, { userId: 'other-owner', form: form({
      intent: 'save-source-evidence', proof: crossTenantProof,
    }) }))).rejects.toMatchObject({ status: 404 });
    expect(await sourceCount(crossTenantRecord.sourceId)).toBe(0);
  }, 30_000);

  it('keeps Prepare brief available with empty evidence when brief entitlement is on', async () => {
    // Evidence rows are append-only; use the seeded empty file instead of clearing prior cases' data.
    const args = makeArgs(database, { fileId: otherFileId, method: 'GET', language: 'fr', disabled: ['workspace.file_feed'] });
    const loaderData = payload<{ briefReady: boolean; canBrief: boolean; typedSources: unknown[] }>(
      await policyFileRoute.loader(args));
    expect(loaderData).toMatchObject({ briefReady: true, canBrief: true });
    expect(loaderData.typedSources).toEqual([]);
  }, 30_000);

  async function billFromFileLoader(record: FeedRecord, language: 'en' | 'fr') {
    const catalogueFetch = catalogueBinding({ ...record, evidenceProof: 'not-a-home-proof', sourceKey: 'not-a-home-source-key' });
    const result = payload<{ feed: { rows: FeedRecord[] } }>(await policyFileRoute.loader(
      makeArgs(database, { fileId: billFileId, language, catalogueFetch })));
    expect(catalogueFetch).toHaveBeenCalledOnce();
    const request = catalogueFetch.mock.calls[0]![0];
    expect(request.headers.get('X-CivicSignal-Workspace')).toBe(workspaceId);
    const url = new URL(request.url);
    expect(url.pathname).toBe('/api/workspace/feed');
    expect(url.searchParams.get('language')).toBe(language);
    expect(url.searchParams.get(language === 'en' ? 'termEn' : 'termFr')).toBe(language === 'en' ? 'wetlands' : 'milieux humides');
    const row = result.feed.rows.find(item => item.recordKey === record.recordKey);
    if (!row?.evidenceProof || !row.sourceKey) throw new Error('Expected proof and source key issued by the real Home loader');
    expect(row.evidenceProof).not.toBe('not-a-home-proof');
    expect(row.sourceKey).not.toBe('not-a-home-source-key');
    expect(row.excerpt).toBeUndefined();
    expect(row.reader.contentState).toBe('metadata-only');
    return { proof: row.evidenceProof, sourceKey: row.sourceKey };
  }

  it('saves catalogue metadata without selecting it, then adds exactly one French bill to a new brief', async () => {
    const english = catalogueBill('c-42', 42, 'en', 'Wetlands Protection Act');
    const french = catalogueBill('c-42', 42, 'fr', 'Loi sur la protection des milieux humides');
    const saved = await billFromFileLoader(english, 'en');
    const added = await billFromFileLoader(french, 'fr');
    const sourceId = '45-1/c-42';
    expect(saved.sourceKey).not.toBe(added.sourceKey);
    const forged = { title: 'Forged bill title', officialUrl: 'https://attacker.test/', excerpt: 'Forged bill text',
      anchors: '[{"start":0,"end":10}]', revisionId: 'alternative-revision', language: 'en', sourceId: '45-1/c-999' };
    const saveArgs = () => makeArgs(database, { fileId: billFileId, disabled: ['workspace.brief'], form: form({
      ...forged, intent: 'save-source-evidence', proof: saved.proof,
    }) });
    expect(payload(await policyFileRoute.action(saveArgs()))).toEqual({ state: 'saved' });
    expect(payload(await policyFileRoute.action(saveArgs()))).toEqual({ state: 'already-saved' });
    expect(await sourceCount(sourceId, billFileId)).toBe(1);

    type BriefData = { sources: PolicyEvidenceReference[];
      initialSelection: { sourceKeys: string[]; noteIds: string[]; checkKeys: string[] } };
    const blank = payload<BriefData>(await policyBriefRoute.loader(makeArgs(database, { fileId: billFileId })));
    expect(blank.initialSelection).toEqual({ sourceKeys: [], noteIds: [], checkKeys: [] });
    expect(blank.sources).toHaveLength(1);
    const [englishSource] = blank.sources;
    expect(englishSource).toMatchObject({
      source: 'bill', sourceId, language: 'en', title: english.title, officialUrl: english.meta.officialUrl,
      attribution: BILLS_CANADA.attribution, excerpt: null, anchors: null, metadata: english.bill,
      revisionBasis: 'metadata-fingerprint-v1',
    });
    expect(policyBriefSourceKey(englishSource!)).toBe(saved.sourceKey);

    const add = () => policyFileRoute.action(makeArgs(database, { fileId: billFileId, language: 'fr', form: form({
      ...forged, intent: 'add-source-to-brief', proof: added.proof, sourceKey: saved.sourceKey,
    }) }));
    const result = await add();
    expect(result).toBeInstanceOf(Response);
    const location = new URL((result as Response).headers.get('Location')!, 'https://civicsignal.test');
    expect(location.searchParams.get('lang')).toBe('fr');
    expect(location.searchParams.get('add')).toBe(added.sourceKey);
    expect((await add() as Response).headers.get('Location')).toBe((result as Response).headers.get('Location'));
    expect(await sourceCount(sourceId, billFileId)).toBe(2);

    const args = makeArgs(database, { fileId: billFileId, language: 'fr' });
    const brief = payload<BriefData>(await policyBriefRoute.loader({ ...args, url: location,
      request: new Request(location, { headers: args.request.headers }) }));
    expect(brief.initialSelection).toEqual({ sourceKeys: [added.sourceKey], noteIds: [], checkKeys: [] });
    const frenchSource = brief.sources.find(source => source.language === 'fr');
    const citation = 'Projet de loi C-42 (45-1)';
    const revisionId = await metadataFingerprintV1('bill', {
      ...french.bill, sourceId, language: 'fr', title: french.title, officialUrl: french.meta.officialUrl, citation,
    });
    expect(frenchSource).toMatchObject({
      source: 'bill', sourceId, language: 'fr', title: french.title, officialUrl: french.meta.officialUrl,
      citation, revisionId, revisionBasis: 'metadata-fingerprint-v1', attribution: BILLS_CANADA.attribution,
      excerpt: null, anchors: null, metadata: french.bill,
    });
    expect(added.sourceKey).toBe(JSON.stringify(['bill', sourceId, revisionId, 'metadata-fingerprint-v1', 'fr']));
    expect(await sourceCount(forged.sourceId, billFileId)).toBe(0);
  }, 60_000);

  it('rejects forged bill inputs, role and route-gate denials, and proof replay into another file or tenant', async () => {
    const record = catalogueBill('c-43', 43, 'en', 'Wetlands Monitoring Act');
    const { proof, sourceKey } = await billFromFileLoader(record, 'en');
    const tampered = `${proof.startsWith('A') ? 'B' : 'A'}${proof.slice(1)}`;
    const save = form({ intent: 'save-source-evidence', proof });
    const add = form({ intent: 'add-source-to-brief', proof });
    const post = (body: FormData, options: Parameters<typeof makeArgs>[1] = {}) =>
      policyFileRoute.action(makeArgs(database, { fileId: billFileId, ...options, form: body }));

    const catalogueFetch = catalogueBinding(record);
    const disabled = payload<{ feedEnabled: boolean; feed: { rows: FeedRecord[] } }>(await policyFileRoute.loader(
      makeArgs(database, { fileId: billFileId, catalogueFetch, disabled: ['workspace.file_feed'] })));
    expect(disabled.feedEnabled).toBe(false);
    expect(disabled.feed.rows.some(item => item.recordKey === record.recordKey)).toBe(false);
    expect(catalogueFetch).not.toHaveBeenCalled();
    await expectGateDenied(post(save, { disabled: ['workspace.file_feed'] }));
    await expectGateDenied(post(add, { disabled: ['workspace.file_feed'] }));
    await expectGateDenied(post(add, { disabled: ['workspace.brief'] }));

    expect(payload(await post(form({ intent: 'save-source-evidence', proof: tampered, title: record.title }))))
      .toEqual({ state: 'invalid' });
    expect(payload(await post(form({ intent: 'add-source-to-brief', sourceKey, title: record.title }))))
      .toEqual({ state: 'invalid' });
    expect(payload(await post(save, { userId: 'viewer' }))).toEqual({ state: 'forbidden' });
    expect(payload(await post(save, { fileId: otherFileId }))).toEqual({ state: 'invalid' });
    expect(payload(await post(add, { workspaceId: otherWorkspaceId, fileId: 'm15-other-tenant-file', userId: 'other-owner' })))
      .toEqual({ state: 'invalid' });
    const rows = await database.prepare("SELECT count(*) AS count FROM policy_file_source_evidence WHERE source='bill' AND source_id=?")
      .bind('45-1/c-43').first<{ count: number }>();
    expect(rows?.count).toBe(0);
  }, 60_000);

  async function consultationFromFileLoader(record: FeedRecord, language: 'en' | 'fr') {
    const catalogueFetch = catalogueBinding({ ...record, evidenceProof: 'not-a-home-proof', sourceKey: 'not-a-home-source-key' });
    const result = payload<{ feed: { rows: FeedRecord[] } }>(await policyFileRoute.loader(
      makeArgs(database, { fileId: consultationFileId, language, catalogueFetch })));
    expect(catalogueFetch).toHaveBeenCalledOnce();
    const request = catalogueFetch.mock.calls[0]![0];
    expect(request.headers.get('X-CivicSignal-Workspace')).toBe(workspaceId);
    const url = new URL(request.url);
    expect(url.pathname).toBe('/api/workspace/feed');
    expect(url.searchParams.get('language')).toBe(language);
    expect(url.searchParams.get(language === 'en' ? 'termEn' : 'termFr')).toBe(language === 'en' ? 'accessibility' : 'accessibilite');
    const row = result.feed.rows.find(item => item.recordKey === record.recordKey);
    if (!row?.evidenceProof || !row.sourceKey) throw new Error('Expected consultation proof and source key issued by the real Home loader');
    expect(row.evidenceProof).not.toBe('not-a-home-proof');
    expect(row.sourceKey).not.toBe('not-a-home-source-key');
    expect(row.excerpt).toBeUndefined();
    expect(row.reader.contentState).toBe('metadata-only');
    expect(row.consultation).toEqual(record.consultation);
    return { proof: row.evidenceProof, sourceKey: row.sourceKey };
  }

  it('saves consultation metadata without selecting it, then adds exactly one French consultation to a brief', async () => {
    const english = catalogueConsultation('en');
    const french = catalogueConsultation('fr');
    const saved = await consultationFromFileLoader(english, 'en');
    const added = await consultationFromFileLoader(french, 'fr');
    const sourceId = 'esdc-edsc_C-1235757';
    expect(saved.sourceKey).not.toBe(added.sourceKey);
    const forged = { title: 'Forged consultation title', officialUrl: 'https://attacker.test/',
      excerpt: 'Forged consultation body', description: 'Forged description', anchors: '[{"start":0,"end":10}]',
      revisionId: 'alternative-revision', language: 'en', sourceId: 'esdc-edsc_C-9999999' };
    const saveArgs = () => makeArgs(database, { fileId: consultationFileId, disabled: ['workspace.brief'], form: form({
      ...forged, intent: 'save-source-evidence', proof: saved.proof,
    }) });
    expect(payload(await policyFileRoute.action(saveArgs()))).toEqual({ state: 'saved' });
    expect(payload(await policyFileRoute.action(saveArgs()))).toEqual({ state: 'already-saved' });
    expect(await sourceCount(sourceId, consultationFileId)).toBe(1);
    const stored = await database.prepare(`SELECT title,official_url AS officialUrl,attribution,excerpt,
        anchors_json AS anchorsJson,metadata_json AS metadataJson
      FROM policy_file_source_evidence WHERE workspace_id=?1 AND file_id=?2 AND source_id=?3 AND language='en'`)
      .bind(workspaceId, consultationFileId, sourceId).first<Record<string, unknown>>();
    expect(stored).toMatchObject({
      title: english.title, officialUrl: english.meta.officialUrl,
      attribution: CONSULTATION_ATTRIBUTIONS.en, excerpt: null, anchorsJson: null,
    });
    expect(JSON.parse(String(stored?.metadataJson))).toMatchObject({
      ...english.consultation, attribution: CONSULTATION_ATTRIBUTIONS.en, licence: CONSULTATION_LICENCE,
      licenceUrl: CONSULTATION_LICENCE_URL, datasetUrl: CONSULTATION_DATASET_URL,
    });
    expect(JSON.stringify(stored)).not.toMatch(/"(?:description|rationale|reportUrl|participationNotices|submissions)":|Forged/iu);

    type BriefData = { sources: PolicyEvidenceReference[];
      initialSelection: { sourceKeys: string[]; noteIds: string[]; checkKeys: string[] } };
    const blank = payload<BriefData>(await policyBriefRoute.loader(makeArgs(database, { fileId: consultationFileId })));
    expect(blank.initialSelection).toEqual({ sourceKeys: [], noteIds: [], checkKeys: [] });
    expect(blank.sources).toHaveLength(1);
    const [englishSource] = blank.sources;
    expect(englishSource).toMatchObject({
      source: 'consultation', sourceId, language: 'en', title: english.title,
      officialUrl: english.meta.officialUrl, attribution: CONSULTATION_ATTRIBUTIONS.en,
      excerpt: null, anchors: null, revisionBasis: 'metadata-fingerprint-v1', sourceDate: '2026-10-27',
      metadata: {
        ...english.consultation, attribution: CONSULTATION_ATTRIBUTIONS.en,
        licence: CONSULTATION_LICENCE, licenceUrl: CONSULTATION_LICENCE_URL, datasetUrl: CONSULTATION_DATASET_URL,
      },
    });
    expect(policyBriefSourceKey(englishSource!)).toBe(saved.sourceKey);

    const add = () => policyFileRoute.action(makeArgs(database, { fileId: consultationFileId, language: 'fr', form: form({
      ...forged, intent: 'add-source-to-brief', proof: added.proof, sourceKey: saved.sourceKey,
    }) }));
    const result = await add();
    expect(result).toBeInstanceOf(Response);
    const location = new URL((result as Response).headers.get('Location')!, 'https://civicsignal.test');
    expect(location.searchParams.get('lang')).toBe('fr');
    expect(location.searchParams.get('add')).toBe(added.sourceKey);
    expect((await add() as Response).headers.get('Location')).toBe((result as Response).headers.get('Location'));
    expect(await sourceCount(sourceId, consultationFileId)).toBe(2);

    const args = makeArgs(database, { fileId: consultationFileId, language: 'fr' });
    const brief = payload<BriefData>(await policyBriefRoute.loader({ ...args, url: location,
      request: new Request(location, { headers: args.request.headers }) }));
    expect(brief.initialSelection).toEqual({ sourceKeys: [added.sourceKey], noteIds: [], checkKeys: [] });
    const frenchSource = brief.sources.find(source => source.language === 'fr');
    const metadata = { ...french.consultation,
      attribution: CONSULTATION_ATTRIBUTIONS.fr, licence: CONSULTATION_LICENCE,
      licenceUrl: CONSULTATION_LICENCE_URL, datasetUrl: CONSULTATION_DATASET_URL } as Record<string, unknown>;
    const revisionId = await metadataFingerprintV1('consultation', {
      id: metadata.id, ownerOrg: metadata.ownerOrg, registrationNumber: metadata.registrationNumber,
      language: metadata.language, title: metadata.title, issuer: metadata.issuer,
      statusCode: metadata.statusCode, status: metadata.status, startDate: metadata.startDate, endDate: metadata.endDate,
      officialUrl: metadata.officialUrl, sourceLinkKind: metadata.sourceLinkKind, sourceLinkGap: metadata.sourceLinkGap,
      attribution: metadata.attribution, licence: metadata.licence, licenceUrl: metadata.licenceUrl,
      datasetUrl: metadata.datasetUrl,
    });
    expect(frenchSource).toMatchObject({
      source: 'consultation', sourceId, language: 'fr', title: french.title, officialUrl: french.meta.officialUrl,
      citation: 'Consultation C-1235757 — ' + french.title, revisionId,
      revisionBasis: 'metadata-fingerprint-v1', attribution: CONSULTATION_ATTRIBUTIONS.fr,
      excerpt: null, anchors: null, metadata,
    });
    expect(added.sourceKey).toBe(JSON.stringify(['consultation', sourceId, revisionId, 'metadata-fingerprint-v1', 'fr']));
    expect(await sourceCount(forged.sourceId, consultationFileId)).toBe(0);
    expect(JSON.stringify(brief)).not.toMatch(/"(?:description|rationale|reportUrl|participationNotices|submissions)":|Forged/iu);
  }, 60_000);

  it('rejects unproven consultation rows, forged consultation proofs, role and route-gate denials, and proof replay', async () => {
    const record = catalogueConsultation('en');
    const unproven: FeedRecord = {
      recordKey: 'consultation:esdc-edsc_C-1235758:en', source: 'consultation', kind: 'consultation',
      title: 'Read-only consultation',
      meta: { type: 'Consultation', language: 'en', body: CONSULTATION_ATTRIBUTIONS.en,
        officialUrl: 'https://www.canada.ca/en/read-only.html' },
      matchReasons: ['term'], hiddenExclusionCount: 0, flags: [], saved: false, tracked: false,
      reader: { path: '', contentState: 'metadata-only' },
    };
    const binding = catalogueBinding({ ...record, evidenceProof: 'forged-consultation-proof', sourceKey: 'forged-key' }, unproven);
    const loaded = payload<{ feed: { rows: FeedRecord[] } }>(await policyFileRoute.loader(
      makeArgs(database, { fileId: consultationFileId, language: 'en', catalogueFetch: binding })));
    const provenRow = loaded.feed.rows.find(row => row.recordKey === record.recordKey);
    const unprovenRow = loaded.feed.rows.find(row => row.recordKey === unproven.recordKey);
    expect(provenRow?.evidenceProof).toBeTruthy();
    expect(provenRow?.sourceKey).toBeTruthy();
    expect(unprovenRow?.evidenceProof).toBeUndefined();
    expect(unprovenRow?.sourceKey).toBeUndefined();
    expect(unprovenRow?.consultation).toBeUndefined();

    const { proof, sourceKey } = await consultationFromFileLoader(record, 'en');
    const tampered = `${proof.startsWith('A') ? 'B' : 'A'}${proof.slice(1)}`;
    const save = form({ intent: 'save-source-evidence', proof });
    const add = form({ intent: 'add-source-to-brief', proof });
    const post = (body: FormData, options: Parameters<typeof makeArgs>[1] = {}) =>
      policyFileRoute.action(makeArgs(database, { fileId: consultationFileId, ...options, form: body }));

    const disabled = payload<{ feedEnabled: boolean; feed: { rows: FeedRecord[] } }>(await policyFileRoute.loader(
      makeArgs(database, { fileId: consultationFileId, catalogueFetch: catalogueBinding(record), disabled: ['workspace.file_feed'] })));
    expect(disabled.feedEnabled).toBe(false);
    expect(disabled.feed.rows.some(item => item.recordKey === record.recordKey)).toBe(false);
    await expectGateDenied(post(save, { disabled: ['workspace.file_feed'] }));
    await expectGateDenied(post(add, { disabled: ['workspace.file_feed'] }));
    await expectGateDenied(post(add, { disabled: ['workspace.brief'] }));

    expect(payload(await post(form({ intent: 'save-source-evidence', proof: tampered, title: record.title }))))
      .toEqual({ state: 'invalid' });
    const forgedKey = JSON.stringify(['consultation', 'esdc-edsc_C-1235757', 'f'.repeat(64), 'metadata-fingerprint-v1', 'en']);
    expect(payload(await post(form({ intent: 'add-source-to-brief', sourceKey: forgedKey, title: record.title }))))
      .toEqual({ state: 'invalid' });
    const viewerProof = await createEvidenceProofs({ evidenceSecret: secret }).issue(
      { workspaceId, fileId: consultationFileId, userId: 'viewer' },
      { source: 'consultation', ...record.consultation!, excerpt: null });
    if (!viewerProof) throw new Error('Expected a scoped consultation fixture proof');
    expect(payload(await post(form({ intent: 'save-source-evidence', proof: viewerProof }), { userId: 'viewer' })))
      .toEqual({ state: 'forbidden' });
    expect(payload(await post(save, { fileId: otherFileId }))).toEqual({ state: 'invalid' });
    expect(payload(await post(add, { workspaceId: otherWorkspaceId, fileId: 'm15-other-tenant-file', userId: 'other-owner' })))
      .toEqual({ state: 'invalid' });
    expect(payload(await post(form({ intent: 'save-source-evidence', proof: 'forged' }))))
      .toEqual({ state: 'invalid' });
    expect(await sourceCount('esdc-edsc_C-1235757', consultationFileId)).toBe(2);
  }, 60_000);

  it('offers committee structural links but keeps bills out of search and rejects direct bill attachment', async () => {
    const bill = catalogueBill('c-44', 44, 'en', 'Wetlands Restoration Act');
    const study: FeedRecord = {
      recordKey: 'committee:house-envi-wetlands-study:en', source: 'committee', kind: 'study', title: 'Wetlands study',
      meta: { type: 'Study', language: 'en', officialUrl: 'https://www.ourcommons.ca/Committees/en/ENVI/Studies' },
      matchReasons: ['term'], hiddenExclusionCount: 0, flags: [], saved: false, tracked: false,
      reader: { path: '', contentState: 'metadata-only' },
    };
    const preview = catalogueBinding(bill, study);
    const catalogueFetch = vi.fn(async (request: Request) => {
      const url = new URL(request.url);
      if (url.pathname !== '/api/workspace/record') return preview(request);
      return url.searchParams.get('recordKey') === study.recordKey
        ? Response.json({ record: study }) : new Response(null, { status: 404 });
    });
    const linkAction = (values: Record<string, string>) =>
      policyFileSettingsRoute.action(makeArgs(database, { fileId: billFileId, catalogueFetch, form: form(values) }));
    const search = payload<{ state: string; candidates: FeedRecord[] }>(
      await linkAction({ intent: 'link-search', linkQuery: 'wetlands', language: 'en' }));
    expect(search.state).toBe('ok');
    expect(search.candidates.map(record => record.recordKey)).toEqual([study.recordKey]);
    expect(payload(await linkAction({ intent: 'attach-link', recordKey: bill.recordKey }))).toEqual({ state: 'not-found' });
    expect(payload(await linkAction({ intent: 'attach-link', recordKey: study.recordKey })))
      .toEqual({ state: 'attached', recordKey: study.recordKey });
    const links = await database.prepare('SELECT record_key FROM policy_file_structural_link WHERE workspace_id=? AND file_id=?')
      .bind(workspaceId, billFileId).all<{ record_key: string }>();
    expect(links.results).toEqual([{ record_key: study.recordKey }]);
  }, 30_000);

  it('keeps bill excerpts out of semantic related results', async () => {
    const result = { kind: 'meeting', title: 'Wetlands record', excerpt: 'Committee excerpt',
      method: 'semantic', score: 0.9, label: 'Related', contentState: 'excerpt' };
    const catalogueFetch = vi.fn(async (request: Request) => {
      if (new URL(request.url).pathname !== '/api/workspace/related') return new Response(null, { status: 404 });
      return Response.json({
        mode: 'semantic-related', trusted: false, index: { name: 'fixture', model: 'fixture', dimensions: 768 },
        checkedAt: '2026-12-09T12:00:00Z', queries: ['wetlands'], coverage: [],
        results: [
          { ...result, source: 'bill', kind: 'bill', recordKey: 'bill:45-1/c-44:en', excerpt: 'Unexpected bill text' },
          { ...result, source: 'committee', recordKey: 'committee:wetlands:en' },
        ],
      });
    });
    const response = payload<{ state: string; data: { results: { source: string; excerpt: string }[] } }>(
      await policyFileRoute.action(makeArgs(database, { fileId: billFileId, catalogueFetch,
        form: form({ intent: 'related-search', termEn: 'wetlands', language: 'en' }) })));
    expect(response.state).toBe('ok');
    expect(response.data.results).toMatchObject([{ source: 'committee', excerpt: 'Committee excerpt' }]);
  }, 30_000);
});
