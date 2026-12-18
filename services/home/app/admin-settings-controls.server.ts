import { createContext } from 'react-router';
import {
  GAZETTE_QUALIFICATION_SCOPE, projectGazetteQualificationEvidence,
  type GazetteQualificationEvidenceInput, type GazetteQualificationEvidenceSummary,
} from '../../../src/admin/gazette-qualification-evidence';
import {
  featureGatePlatformSettingsSchema, NOTIFICATION_POLICY_IDENTITY, notificationPolicySchema, qualificationExpectationSchema, workspaceFeatureGateOverridesSchema,
  type FeatureGatePlatformSettings, type NotificationPolicy, type QualificationExpectation, type QualificationSettingScope,
  type WorkspaceFeatureGateOverrides,
} from '../../../src/admin/settings';
import { qualificationExpectationKey } from '../../../src/admin/qualification';
import { monitoredStagingPublications } from '../../../src/admin/publication-monitoring';
import { createRuntimeSettings, RuntimeSettingsError, type RuntimeSettingAudit } from '../../../src/admin/settings.server';
import { createAdminRbacTemplates, AdminRbacTemplatesError, type WorkspaceCapabilityMatrix } from '../../../src/admin/rbac-templates.server';
import { workspaceRoles, type BuiltInWorkspaceRole } from '../../../src/web/workspace-role-policy';
import { jobFiles } from '../../pipeline-control/jobs/index.generated';
import { jobCrons, loadRegistry } from '../../pipeline-control/registry';
import {
  platformGateIdentity, platformSeed, projectGatePolicy, readPlatformGatePolicy, workspaceGateIdentity, workspaceSeed,
} from './gates.server';
import { featureKeys, featureRegistry } from './gates';
import type { AppEnv } from './env.server';

type Settings = ReturnType<typeof createRuntimeSettings>;
const qualificationDimensions = ['sourceId', 'jobId', 'partition', 'language'] as const;
const gazetteQualificationScopeId = qualificationExpectationKey(GAZETTE_QUALIFICATION_SCOPE);
export type GazetteQualificationEvidenceReader = () => Promise<GazetteQualificationEvidenceInput | null>;
// The normal Home request context does not set an artifact reader.
export const gazetteQualificationEvidenceReader = createContext<GazetteQualificationEvidenceReader | null>(null);
const jobs = new Map(loadRegistry(jobFiles).jobs.map(job => [job.id, job]));
const qualificationOptions: { sources: string[]; jobs: string[]; gazetteEvidenceScopeId?: string } = {
  sources: ['gazette-part-ii', ...monitoredStagingPublications.map(source => source.id)],
  jobs: [...jobs.keys()],
  gazetteEvidenceScopeId: gazetteQualificationScopeId,
};

function qualificationIdentity(scope: QualificationSettingScope) {
  return { group: 'qualification', scope, key: 'expectation' } as const;
}

type ControlScope =
  | { control: 'platform-gate'; scopeId: '' }
  | { control: 'workspace-gate'; scopeId: string }
  | { control: 'template'; scopeId: BuiltInWorkspaceRole }
  | { control: 'notifications'; scopeId: '' }
  | { control: 'qualification'; scopeId: string; qualificationScope: QualificationSettingScope };

type AuditEntry = Pick<RuntimeSettingAudit, 'id' | 'actorUserId' | 'reason' | 'before' | 'after' | 'version' | 'createdAt'> & {
  action: RuntimeSettingAudit['action'] | 'template.changed' | 'template.rolled-back';
};

type LoadedControl = { version: number; audit: AuditEntry[] } & (
  | { control: 'platform-gate'; scopeId: ''; value: FeatureGatePlatformSettings; persisted: boolean }
  | { control: 'workspace-gate'; scopeId: string; value: WorkspaceFeatureGateOverrides; persisted: boolean; workspaceName: string | null }
  | { control: 'template'; scopeId: BuiltInWorkspaceRole; value: WorkspaceCapabilityMatrix }
  | { control: 'notifications'; scopeId: ''; value: NotificationPolicy; persisted: boolean }
  | { control: 'qualification'; scopeId: string; qualificationScope: QualificationSettingScope;
      value: QualificationExpectation; persisted: boolean; declaredCrons: string[] | null }
);

export type ControlErrorCode = 'invalid' | 'forbidden' | 'not-found' | 'unavailable';

function errorCode(error: unknown): ControlErrorCode | 'conflict' {
  if (!(error instanceof RuntimeSettingsError || error instanceof AdminRbacTemplatesError)) return 'unavailable';
  return error.code === 'conflict' || error.code === 'stale-version' ? 'conflict' : error.code;
}

function exactId(value: unknown): value is string {
  return typeof value === 'string' && value.length > 0 && value.length <= 200
    && value === value.trim() && !/[\u0000-\u001f\u007f]/u.test(value);
}

function readScope(control: unknown, scopeId: unknown): ControlScope {
  if (control === 'platform-gate' && scopeId === '') return { control, scopeId };
  if (control === 'notifications' && scopeId === '') return { control, scopeId };
  if (control === 'workspace-gate' && exactId(scopeId)) return { control, scopeId };
  const role = workspaceRoles.find(roleId => roleId === scopeId);
  if (control === 'template' && role) return { control, scopeId: role };
  if (control === 'qualification' && typeof scopeId === 'string' && scopeId.length <= 4000) {
    const tuple = parseCandidate(scopeId);
    if (Array.isArray(tuple) && tuple.length === qualificationDimensions.length) {
      const [sourceId, jobId, partition, language]: unknown[] = tuple;
      if ((sourceId === null || exactId(sourceId)) && (jobId === null || exactId(jobId))
        && (partition === null || exactId(partition)) && (language === null || language === 'en' || language === 'fr')) {
        const qualificationScope: QualificationSettingScope = { type: 'qualification', sourceId, jobId, partition, language };
        if (scopeId === qualificationExpectationKey(qualificationScope)) return { control, scopeId, qualificationScope };
      }
    }
  }
  throw new RuntimeSettingsError('invalid');
}

async function requireWorkspace(database: D1Database, id: string) {
  const workspace = await database.prepare('SELECT name FROM workspace WHERE id = ? COLLATE BINARY')
    .bind(id).first<{ name: string | null }>();
  if (!workspace) throw new RuntimeSettingsError('not-found');
  return workspace;
}

async function validateAllowlist(database: D1Database, policy: FeatureGatePlatformSettings) {
  const ids = [...new Set(Object.values(policy.allowlist).flat())];
  if (!ids.every(exactId)) throw new RuntimeSettingsError('invalid');
  if (ids.length === 0) return;
  const count = await database.prepare(`SELECT COUNT(*) AS count FROM json_each(?) AS candidate
    JOIN workspace ON workspace.id = candidate.value COLLATE BINARY`)
    .bind(JSON.stringify(ids)).first<number>('count');
  if (count !== ids.length) throw new RuntimeSettingsError('not-found');
}

function templateService(database: D1Database) {
  const templates = createAdminRbacTemplates(database);
  const audit = async (roleId: BuiltInWorkspaceRole): Promise<AuditEntry[]> =>
    (await templates.listAudit(roleId)).map(entry => ({
      ...entry, before: entry.before.capabilities, after: entry.after.capabilities,
    }));
  return { ...templates, audit };
}

async function loadControl(database: D1Database, settings: Settings, env: AppEnv, scope: ControlScope): Promise<LoadedControl> {
  if (scope.control === 'template') {
    const templates = templateService(database);
    const [rows, audit] = await Promise.all([templates.listTemplates(), templates.audit(scope.scopeId)]);
    const template = rows.find(row => row.roleId === scope.scopeId);
    if (!template) throw new AdminRbacTemplatesError('unavailable');
    return { ...scope, value: template.capabilities, version: template.version, audit };
  }
  if (scope.control === 'platform-gate') {
    const [document, audit] = await Promise.all([
      readPlatformGatePolicy(settings, env), settings.listDocumentAudit(platformGateIdentity),
    ]);
    return { ...scope, value: document.value, version: document.version, persisted: document.persisted, audit };
  }
  if (scope.control === 'notifications') {
    const [document, audit] = await Promise.all([
      settings.getDocument(NOTIFICATION_POLICY_IDENTITY), settings.listDocumentAudit(NOTIFICATION_POLICY_IDENTITY),
    ]);
    return { ...scope, value: document.value, version: document.version, persisted: document.persisted, audit };
  }
  if (scope.control === 'qualification') {
    const identity = qualificationIdentity(scope.qualificationScope);
    const job = scope.qualificationScope.jobId === null ? undefined : jobs.get(scope.qualificationScope.jobId);
    const [document, audit] = await Promise.all([settings.getDocument(identity), settings.listDocumentAudit(identity)]);
    return { ...scope, value: document.value, version: document.version, persisted: document.persisted,
      declaredCrons: job ? jobCrons(job) : null, audit };
  }
  const workspace = await requireWorkspace(database, scope.scopeId);
  const identity = workspaceGateIdentity(scope.scopeId);
  const [document, audit] = await Promise.all([
    settings.getDocument(identity, { seed: workspaceSeed(env, scope.scopeId) }), settings.listDocumentAudit(identity),
  ]);
  return { ...scope, value: document.value, version: document.version, persisted: document.persisted, workspaceName: workspace.name, audit };
}

export type ControlLoaderData = (
  | { state: 'unselected' }
  | { state: 'ready'; selected: LoadedControl; restore: ReturnType<typeof rollbackChoices>;
      gazetteEvidence?: GazetteQualificationEvidenceSummary }
  | { state: 'error'; code: ControlErrorCode; requestedId: string | null; requestedControl: string | null }
) & { qualificationOptions?: typeof qualificationOptions };

export async function loadAdminSettingsControl(database: D1Database, settings: Settings, env: AppEnv,
  search: URLSearchParams, readGazetteEvidence: GazetteQualificationEvidenceReader | null = null): Promise<ControlLoaderData> {
  const control = search.get('control');
  let scopeId = search.get('scopeId');
  if (control === null && scopeId === null) return { state: 'unselected', qualificationOptions };
  try {
    const hasDimensions = control === 'qualification' && qualificationDimensions.some(field => search.has(field));
    if (search.getAll('control').length !== 1) throw new RuntimeSettingsError('invalid');
    if (hasDimensions && !search.has('scopeId')
      && qualificationDimensions.every(field => search.getAll(field).length === 1)) {
      scopeId = JSON.stringify(qualificationDimensions.map(field => search.get(field) || null));
    } else if (hasDimensions || search.getAll('scopeId').length !== 1) {
      throw new RuntimeSettingsError('invalid');
    }
    const selected = await loadControl(database, settings, env, readScope(control, scopeId));
    const view: ControlLoaderData = {
      state: 'ready', selected, restore: rollbackChoices(selected.audit, selected.version), qualificationOptions,
    };
    if (selected.control === 'qualification' && selected.scopeId === gazetteQualificationScopeId) {
      try {
        view.gazetteEvidence = await projectGazetteQualificationEvidence(await readGazetteEvidence?.());
      } catch {
        view.gazetteEvidence = await projectGazetteQualificationEvidence();
      }
    }
    return view;
  } catch (error) {
    const code = errorCode(error);
    return { state: 'error', code: code === 'conflict' ? 'unavailable' : code,
      requestedId: scopeId?.slice(0, 200) ?? null, requestedControl: control?.slice(0, 30) ?? null, qualificationOptions };
  }
}

function parseCandidate(raw: unknown): unknown {
  if (typeof raw !== 'string') throw new RuntimeSettingsError('invalid');
  try { return JSON.parse(raw); }
  catch { throw new RuntimeSettingsError('invalid'); }
}

function auditedTarget(audit: AuditEntry[], version: number, selection: unknown) {
  const target = rollbackChoices(audit, version).find(choice => choice.selection === selection);
  if (!target) throw new RuntimeSettingsError('not-found');
  return target;
}

// Version one is restorable only via the exact before-snapshot of the first write.
function rollbackChoices(audit: AuditEntry[], version: number) {
  return audit.flatMap(entry => {
    const choices = [];
    if (entry.version > 1 && entry.version < version && entry.after !== null) {
      choices.push({ selection: `after:${entry.id}`, version: entry.version, value: entry.after });
    }
    if (entry.version === 2 && version > 1 && entry.before !== null) {
      choices.push({ selection: `before:${entry.id}`, version: 1, value: entry.before });
    }
    return choices;
  });
}

function workspaceExample(platform: Awaited<ReturnType<typeof readPlatformGatePolicy>>, workspaceId: string,
  current: WorkspaceFeatureGateOverrides, candidate: WorkspaceFeatureGateOverrides) {
  // This models only an already-admitted reader, with neither write nor management capability.
  const actor = { workspaceId, role: 'viewer', canWritePolicy: false, canManageMembers: false };
  const before = projectGatePolicy(platform.value, current, actor);
  const after = projectGatePolicy(platform.value, candidate, actor);
  return {
    platformVersion: platform.version,
    plan: { from: before.plan, to: after.plan },
    diff: featureKeys.filter(key => featureRegistry[key].access === 'read').flatMap(field => {
      const from = before.features[field];
      const to = after.features[field];
      return JSON.stringify(from) === JSON.stringify(to) ? [] : [{ field, from, to }];
    }),
  };
}

async function review(database: D1Database, settings: Settings, env: AppEnv, scope: ControlScope, candidate: unknown) {
  if (scope.control === 'template') {
    const preview = await createAdminRbacTemplates(database).preview(scope.scopeId, candidate);
    return { ...scope, ...preview, diff: preview.diff.map(({ featureId, ...change }) => ({ field: featureId, ...change })), example: null };
  }
  if (scope.control === 'platform-gate') {
    // Validate identifiers before the shared schema can trim them.
    const parsed = featureGatePlatformSettingsSchema.safeParse(candidate);
    if (!parsed.success) throw new RuntimeSettingsError('invalid');
    await validateAllowlist(database, candidate as FeatureGatePlatformSettings);
    const preview = await settings.previewDocument(platformGateIdentity, parsed.data, { seed: platformSeed(env) });
    if (!preview.valid) throw new RuntimeSettingsError('invalid');
    return { ...scope, ...preview, example: null };
  }
  if (scope.control === 'notifications' || scope.control === 'qualification') {
    const identity = scope.control === 'notifications' ? NOTIFICATION_POLICY_IDENTITY : qualificationIdentity(scope.qualificationScope);
    const schema = scope.control === 'notifications' ? notificationPolicySchema : qualificationExpectationSchema;
    const parsed = schema.safeParse(candidate);
    if (!parsed.success) throw new RuntimeSettingsError('invalid');
    const preview = await settings.previewDocument(identity, parsed.data);
    if (!preview.valid) throw new RuntimeSettingsError('invalid');
    return { ...scope, ...preview, example: null };
  }
  const parsed = workspaceFeatureGateOverridesSchema.safeParse(candidate);
  if (!parsed.success) throw new RuntimeSettingsError('invalid');
  const [preview, platform] = await Promise.all([
    settings.previewDocument(workspaceGateIdentity(scope.scopeId), parsed.data, { seed: workspaceSeed(env, scope.scopeId) }),
    readPlatformGatePolicy(settings, env),
  ]);
  if (!preview.valid) throw new RuntimeSettingsError('invalid');
  return { ...scope, ...preview, example: workspaceExample(platform, scope.scopeId, preview.current, preview.candidate) };
}

const encoder = new TextEncoder();
const receiptLifetime = 15 * 60_000;

export async function previewKey(env: AppEnv) {
  const secret = env.APP_AUTH_SECRET?.trim();
  if (!secret || secret.length < 32) throw new RuntimeSettingsError('unavailable');
  const base = await crypto.subtle.importKey('raw', encoder.encode(secret), 'HKDF', false, ['deriveKey']);
  return crypto.subtle.deriveKey({
    name: 'HKDF', hash: 'SHA-256', salt: new Uint8Array(32), info: encoder.encode('civicsignal:admin-settings-preview:v1'),
  }, base, { name: 'HMAC', hash: 'SHA-256' }, false, ['sign', 'verify']);
}

type PreviewData = Awaited<ReturnType<typeof review>>;
type ChangeData = { version: number; changed: boolean };
type ControlResult =
  | ({ state: 'control-previewed'; expectedVersion: number; reason: string; expiresAt: number; receipt: string;
      current: PreviewData['current']; candidate: PreviewData['candidate']; diff: PreviewData['diff']; example: PreviewData['example'] } & ControlScope)
  | ({ state: 'control-success'; operation: 'apply' | 'rollback' } & ControlScope & ChangeData)
  | ({ state: 'control-conflict' } & ControlScope)
  | { state: 'control-error'; code: ControlErrorCode };

export type ControlActionData = ControlResult;

function versionNumber(raw: unknown): number {
  const version = typeof raw === 'string' && /^[1-9]\d*$/u.test(raw) ? Number(raw) : 0;
  if (!Number.isSafeInteger(version) || version < 1 || version >= Number.MAX_SAFE_INTEGER) {
    throw new RuntimeSettingsError('invalid');
  }
  return version;
}

function validateFields(form: FormData, fields: string[]) {
  const allowed = ['intent', 'operation', 'control', 'scopeId', 'expectedVersion', 'reason', ...fields];
  if ([...form.keys()].some(key => !allowed.includes(key)) || allowed.some(key => form.getAll(key).length !== 1)) {
    throw new RuntimeSettingsError('invalid');
  }
}

export async function changeAdminSettingsControl(database: D1Database, settings: Settings, env: AppEnv, actor: string,
  form: FormData): Promise<{ result: ControlResult; status: number }> {
  let scope: ControlScope | undefined;
  try {
    const operation = form.get('operation');
    if (operation === 'preview') validateFields(form, ['candidate']);
    else if (operation === 'apply') validateFields(form, ['candidate', 'receipt', 'expiresAt']);
    else if (operation === 'rollback') validateFields(form, ['auditSelection']);
    else throw new RuntimeSettingsError('invalid');

    scope = readScope(form.get('control'), form.get('scopeId'));
    const expectedVersion = versionNumber(form.get('expectedVersion'));
    const reason = form.get('reason');
    if (typeof reason !== 'string' || !reason.trim() || reason.length > 500) throw new RuntimeSettingsError('invalid');
    const metadata = { expectedVersion, reason };
    if (scope.control === 'workspace-gate' && operation !== 'rollback') await requireWorkspace(database, scope.scopeId);

    if (operation === 'rollback') {
      const current = await loadControl(database, settings, env, scope);
      if (current.version !== expectedVersion) throw new RuntimeSettingsError('stale-version');
      const target = auditedTarget(current.audit, current.version, form.get('auditSelection'));
      const options = { ...metadata, toVersion: target.version };
      const change = scope.control === 'template'
        ? await createAdminRbacTemplates(database).rollback(actor, scope.scopeId, options)
        : scope.control === 'platform-gate'
          ? await settings.rollbackDocument(actor, platformGateIdentity, { ...options, seed: platformSeed(env) })
          : scope.control === 'workspace-gate'
            ? await settings.rollbackDocument(actor, workspaceGateIdentity(scope.scopeId), { ...options, seed: workspaceSeed(env, scope.scopeId) })
            : await settings.rollbackDocument(actor,
              scope.control === 'notifications' ? NOTIFICATION_POLICY_IDENTITY : qualificationIdentity(scope.qualificationScope), options);
      return { result: { state: 'control-success', ...scope, operation, ...change }, status: 200 };
    }

    const preview = await review(database, settings, env, scope, parseCandidate(form.get('candidate')));
    if (preview.version !== expectedVersion) throw new RuntimeSettingsError('stale-version');
    const { current, candidate, diff, example } = preview;
    const expiresAt = operation === 'preview' ? Date.now() + receiptLifetime : versionNumber(form.get('expiresAt'));
    // Bind the reviewed before/after as well as the version: a bootstrap seed can change while still at v1.
    const signed = encoder.encode(JSON.stringify({ actor, scope, ...metadata, expiresAt, current, candidate, example }));
    const key = await previewKey(env);
    if (operation === 'preview') {
      const receipt = btoa(String.fromCharCode(...new Uint8Array(await crypto.subtle.sign('HMAC', key, signed))));
      return { result: { state: 'control-previewed', ...scope, ...metadata, current, candidate, diff, example, expiresAt, receipt }, status: 200 };
    }

    const receipt = form.get('receipt');
    if (typeof receipt !== 'string' || !/^[A-Za-z0-9+/]{43}=$/u.test(receipt)) throw new RuntimeSettingsError('invalid');
    if (expiresAt <= Date.now()) throw new RuntimeSettingsError('stale-version');
    const signature = Uint8Array.from(atob(receipt), character => character.charCodeAt(0));
    if (!await crypto.subtle.verify('HMAC', key, signature, signed)) throw new RuntimeSettingsError('invalid');
    let change: ChangeData;
    if (preview.control === 'template') {
      change = await createAdminRbacTemplates(database).apply(actor, preview.roleId, preview.candidate, metadata);
    } else if (preview.control === 'platform-gate') {
      change = await settings.applyDocument(actor, platformGateIdentity, preview.candidate,
        { ...metadata, seed: platformSeed(env) });
    } else if (preview.control === 'workspace-gate') {
      const workspaceId = preview.scopeId;
      change = await settings.applyDocument(actor, workspaceGateIdentity(workspaceId), preview.candidate,
        { ...metadata, seed: workspaceSeed(env, workspaceId) });
    } else {
      change = await settings.applyDocument(actor, preview.identity, preview.candidate, metadata);
    }
    return { result: { state: 'control-success', ...scope, operation, ...change }, status: 200 };
  } catch (error) {
    const code = errorCode(error);
    if (code === 'conflict' && scope) return { result: { state: 'control-conflict', ...scope }, status: 409 };
    return { result: { state: 'control-error', code: code === 'conflict' ? 'unavailable' : code },
      status: error instanceof RuntimeSettingsError || error instanceof AdminRbacTemplatesError ? error.status : 503 };
  }
}
