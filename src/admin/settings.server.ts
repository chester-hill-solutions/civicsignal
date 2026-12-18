import type { D1Database } from '@cloudflare/workers-types';
import {
  DEFAULT_RUNTIME_SETTINGS,
  defaultRuntimeSettingValue,
  featureKeys,
  maskSecrets,
  previewSettings,
  readSourceLaneSettings,
  runtimeSettingValueSchema,
  sourceLaneSchema,
  unavailableRuntimeSettingGroup,
  type KnownSourceLaneId,
  type RuntimeSettingIdentity,
  type RuntimeSettingValue,
  type RuntimeSettings,
  type SourceLane,
} from './settings';

const errorStatus = {
  invalid: 400,
  forbidden: 403,
  'not-found': 404,
  conflict: 409,
  'stale-version': 409,
  unavailable: 503,
} as const;

export class RuntimeSettingsError extends Error {
  readonly status: typeof errorStatus[keyof typeof errorStatus];

  constructor(readonly code: keyof typeof errorStatus) {
    super(code);
    this.name = 'RuntimeSettingsError';
    this.status = errorStatus[code];
  }
}

function readDatabase<T>(operation: Promise<T>): Promise<T> {
  return operation.catch(() => { throw new RuntimeSettingsError('unavailable'); });
}

function parseJson<T>(json: string | null): T | null {
  if (json === null) return null;
  try {
    return JSON.parse(json) as T;
  } catch {
    return null;
  }
}

function stableValue(value: unknown): unknown {
  if (Array.isArray(value)) return value.map(stableValue);
  if (value && typeof value === 'object') {
    return Object.fromEntries(Object.entries(value as Record<string, unknown>)
      .sort(([left], [right]) => left.localeCompare(right))
      .map(([key, child]) => [key, stableValue(child)]));
  }
  return value;
}

function stableJson(value: unknown): string {
  return JSON.stringify(stableValue(value));
}

const knownFeatureKeys = new Set<string>(featureKeys);

function assertNoSecretFields(value: unknown): void {
  if (Array.isArray(value)) {
    value.forEach(assertNoSecretFields);
    return;
  }
  if (!value || typeof value !== 'object') return;
  for (const [key, child] of Object.entries(value as Record<string, unknown>)) {
    // Feature keys are schema-pinned identifiers (for example
    // workspace.api_keys), not user-supplied secret-bearing field names.
    if (!knownFeatureKeys.has(key)) {
      try { maskSecrets(child, key); }
      catch { throw new RuntimeSettingsError('invalid'); }
    }
    assertNoSecretFields(child);
  }
}

function exactKeys(value: Record<string, unknown>, expected: readonly string[]): boolean {
  const keys = Object.keys(value).sort();
  return keys.length === expected.length && keys.every((key, index) => key === [...expected].sort()[index]);
}

interface ScopedIdentity {
  key: string;
  settingGroup: RuntimeSettingIdentity['group'];
  scopeType: 'platform' | 'workspace' | 'qualification';
  scopeId: string;
  documentKey: string;
  identity: RuntimeSettingIdentity;
}

function nonEmptyId(value: unknown): value is string {
  return typeof value === 'string' && value.trim().length > 0 && value.trim().length <= 200;
}

/** Validate and encode a typed identity; the encoded key is internal and collision-safe. */
function scopedIdentity(input: RuntimeSettingIdentity): ScopedIdentity {
  if (!input || typeof input !== 'object' || !exactKeys(input as unknown as Record<string, unknown>, ['group', 'scope', 'key'])) {
    throw new RuntimeSettingsError('invalid');
  }
  const scope = input.scope as unknown as Record<string, unknown>;
  let scopeType: ScopedIdentity['scopeType'];
  let scopeId: string;
  let documentKey: string;

  switch (input.group) {
    case 'source-lane':
      if (!exactKeys(scope, ['type']) || scope.type !== 'platform'
        || !DEFAULT_RUNTIME_SETTINGS.sourceLanes.some(lane => lane.id === input.key)) {
        throw new RuntimeSettingsError('invalid');
      }
      scopeType = 'platform';
      scopeId = 'platform';
      documentKey = input.key;
      break;
    case 'feature-gates':
      if (input.key === 'policy' && exactKeys(scope, ['type']) && scope.type === 'platform') {
        scopeType = 'platform';
        scopeId = 'platform';
        documentKey = 'policy';
      } else if (input.key === 'overrides' && exactKeys(scope, ['type', 'workspaceId'])
        && scope.type === 'workspace' && nonEmptyId(scope.workspaceId)) {
        scopeType = 'workspace';
        scopeId = scope.workspaceId.trim();
        documentKey = 'overrides';
      } else {
        throw new RuntimeSettingsError('invalid');
      }
      break;
    case 'brief-sharing':
      if (input.key !== 'defaults') throw new RuntimeSettingsError('invalid');
      if (exactKeys(scope, ['type']) && scope.type === 'platform') {
        scopeType = 'platform';
        scopeId = 'platform';
      } else if (exactKeys(scope, ['type', 'workspaceId']) && scope.type === 'workspace'
        && nonEmptyId(scope.workspaceId)) {
        scopeType = 'workspace';
        scopeId = scope.workspaceId.trim();
      } else {
        throw new RuntimeSettingsError('invalid');
      }
      documentKey = 'defaults';
      break;
    case 'notifications':
      if (input.key !== 'policy' || !exactKeys(scope, ['type']) || scope.type !== 'platform') {
        throw new RuntimeSettingsError('invalid');
      }
      scopeType = 'platform';
      scopeId = 'platform';
      documentKey = 'policy';
      break;
    case 'qualification': {
      if (input.key !== 'expectation'
        || !exactKeys(scope, ['type', 'sourceId', 'jobId', 'partition', 'language'])
        || scope.type !== 'qualification') throw new RuntimeSettingsError('invalid');
      for (const field of ['sourceId', 'jobId', 'partition'] as const) {
        const value = scope[field];
        if (value !== null && !nonEmptyId(value)) throw new RuntimeSettingsError('invalid');
      }
      if (scope.language !== null && scope.language !== 'en' && scope.language !== 'fr') {
        throw new RuntimeSettingsError('invalid');
      }
      scopeType = 'qualification';
      // JSON tuple encoding preserves null boundaries and cannot collide across dimensions.
      scopeId = JSON.stringify([scope.sourceId, scope.jobId, scope.partition, scope.language]);
      documentKey = 'expectation';
      break;
    }
    default:
      throw new RuntimeSettingsError('invalid');
  }

  const identity = input;
  const key = identity.group === 'source-lane'
    ? identity.key
    : `runtime:v1:${encodeURIComponent(identity.group)}|${encodeURIComponent(scopeType)}|${encodeURIComponent(scopeId)}|${encodeURIComponent(documentKey)}`;
  return { key, settingGroup: identity.group, scopeType, scopeId, documentKey, identity };
}

interface SettingRow {
  key: string;
  value_json: string;
  version: number;
  setting_group: RuntimeSettingIdentity['group'];
  scope_type: ScopedIdentity['scopeType'];
  scope_id: string;
  document_key: string;
}

interface AuditRowRaw {
  id: string;
  key: string;
  action: 'setting.changed' | 'setting.rolled-back';
  actor_user_id: string;
  reason: string;
  before_json: string | null;
  after_json: string | null;
  version: number;
  created_at: number;
  setting_group?: string;
}

export interface RuntimeSettingAudit {
  id: string;
  key: string;
  identity: RuntimeSettingIdentity;
  action: 'setting.changed' | 'setting.rolled-back';
  actorUserId: string;
  reason: string;
  before: unknown;
  after: unknown;
  version: number;
  createdAt: number;
}

export interface RuntimeSettingDocument<I extends RuntimeSettingIdentity> {
  identity: I;
  value: RuntimeSettingValue<I>;
  version: number;
  persisted: boolean;
}

export interface RuntimeSettingDiff {
  field: string;
  from: unknown;
  to: unknown;
}

function parsedValue<I extends RuntimeSettingIdentity>(identity: I, value: unknown): RuntimeSettingValue<I> {
  const result = runtimeSettingValueSchema(identity).safeParse(value);
  if (!result.success) throw new RuntimeSettingsError('invalid');
  assertNoSecretFields(result.data);
  if (identity.group === 'source-lane' && (result.data as SourceLane).id !== identity.key) {
    throw new RuntimeSettingsError('invalid');
  }
  return result.data as RuntimeSettingValue<I>;
}

function diffValues(before: unknown, after: unknown, path = ''): RuntimeSettingDiff[] {
  if (before && after && typeof before === 'object' && typeof after === 'object'
    && !Array.isArray(before) && !Array.isArray(after)) {
    const left = before as Record<string, unknown>;
    const right = after as Record<string, unknown>;
    const keys = new Set([...Object.keys(left), ...Object.keys(right)]);
    return [...keys].sort().flatMap(key => diffValues(left[key], right[key], path ? `${path}.${key}` : key));
  }
  if (stableJson(before) === stableJson(after)) return [];
  return [{ field: path || 'value', from: before ?? null, to: after ?? null }];
}

function auditRow(row: AuditRowRaw, identity: RuntimeSettingIdentity): RuntimeSettingAudit {
  return {
    id: row.id,
    key: row.key,
    identity,
    action: row.action,
    actorUserId: row.actor_user_id,
    reason: row.reason,
    before: safeAuditSnapshot(identity, row.before_json),
    after: safeAuditSnapshot(identity, row.after_json),
    version: row.version,
    createdAt: row.created_at,
  };
}

function safeAuditSnapshot(identity: RuntimeSettingIdentity, json: string | null): unknown | null {
  const raw = parseJson<unknown>(json);
  if (raw === null) return null;
  try { return parsedValue(identity, raw); }
  catch { return null; }
}

interface PendingWrite {
  scoped: ScopedIdentity;
  value: unknown;
  before: unknown;
  expectedVersion: number;
  action: 'setting.changed' | 'setting.rolled-back';
  actorId: string;
  reason: string;
}

function validateWriteMetadata(actorId: string, reason: string, expectedVersion: number): void {
  if (!actorId || !actorId.trim() || actorId.trim().length > 200) throw new RuntimeSettingsError('invalid');
  if (!reason || !reason.trim() || reason.trim().length > 500) throw new RuntimeSettingsError('invalid');
  if (!Number.isSafeInteger(expectedVersion) || expectedVersion < 1) throw new RuntimeSettingsError('invalid');
}

export function createRuntimeSettings(database: D1Database, options: { now?: () => number } = {}) {
  const now = () => options.now?.() ?? Date.now();

  async function readRow(scoped: ScopedIdentity): Promise<SettingRow | null> {
    return readDatabase(database.prepare(`
      SELECT key, value_json, version, setting_group, scope_type, scope_id, document_key
      FROM runtime_setting WHERE key = ?
    `).bind(scoped.key).first<SettingRow>());
  }

  async function readCurrent<I extends RuntimeSettingIdentity>(
    identity: I,
    seed?: RuntimeSettingValue<I>,
  ): Promise<RuntimeSettingDocument<I>> {
    const scoped = scopedIdentity(identity);
    const row = await readRow(scoped);
    if (!row) {
      const value = parsedValue(identity, seed === undefined ? defaultRuntimeSettingValue(identity) : seed);
      return { identity, value, version: 1, persisted: false };
    }
    if (row.setting_group !== scoped.settingGroup || row.scope_type !== scoped.scopeType
      || row.scope_id !== scoped.scopeId || row.document_key !== scoped.documentKey) {
      throw new RuntimeSettingsError('unavailable');
    }
    const raw = parseJson<unknown>(row.value_json);
    if (raw === null) throw new RuntimeSettingsError('unavailable');
    return { identity, value: parsedValue(identity, raw), version: row.version, persisted: true };
  }

  async function persistChanges(writes: PendingWrite[]): Promise<{ version: number; changed: boolean }> {
    if (writes.length === 0) return { version: 1, changed: false };
    const identities = new Set<string>();
    const statements = [];
    const at = now();

    for (const write of writes) {
      validateWriteMetadata(write.actorId, write.reason, write.expectedVersion);
      const identityKey = write.scoped.key;
      if (identities.has(identityKey)) throw new RuntimeSettingsError('invalid');
      identities.add(identityKey);
      const value = parsedValue(write.scoped.identity, write.value);
      assertNoSecretFields(write.before);

      const nextVersion = write.expectedVersion + 1;
      const afterJson = stableJson(value);
      const beforeJson = stableJson(write.before);
      const auditId = crypto.randomUUID();

      statements.push(database.prepare(`
        INSERT INTO runtime_setting
          (key, value_json, version, updated_by, updated_at, reason, setting_group, scope_type, scope_id, document_key)
        SELECT ?, ?, ?, ?, ?, ?, ?, ?, ?, ?
        WHERE ? = 1 OR EXISTS (SELECT 1 FROM runtime_setting WHERE key = ? AND version = ?)
        ON CONFLICT(key) DO UPDATE SET
          value_json = excluded.value_json,
          version = excluded.version,
          updated_by = excluded.updated_by,
          updated_at = excluded.updated_at,
          reason = excluded.reason
        WHERE runtime_setting.version = ?
      `).bind(
        write.scoped.key, afterJson, nextVersion, write.actorId.trim(), at, write.reason.trim(),
        write.scoped.settingGroup, write.scoped.scopeType, write.scoped.scopeId, write.scoped.documentKey,
        write.expectedVersion, write.scoped.key, write.expectedVersion, write.expectedVersion,
      ));
      statements.push(database.prepare(`
        INSERT INTO runtime_setting_audit
          (id, key, action, actor_user_id, reason, before_json, after_json, version, created_at,
           setting_group, scope_type, scope_id, document_key)
        SELECT ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?
        WHERE changes() = 1
      `).bind(
        auditId, write.scoped.key, write.action, write.actorId.trim(), write.reason.trim(),
        beforeJson, afterJson, nextVersion, at, write.scoped.settingGroup, write.scoped.scopeType,
        write.scoped.scopeId, write.scoped.documentKey,
      ));
      statements.push(database.prepare(`
        SELECT CASE WHEN EXISTS (SELECT 1 FROM runtime_setting_audit WHERE id = ?)
          THEN 1 ELSE abs(-9223372036854775808) END
      `).bind(auditId));
    }

    try {
      // D1 batch makes multi-lane source changes all-or-nothing. The public typed
      // policy API writes one document per call and therefore has no partial-batch mode.
      await database.batch(statements);
    } catch {
      for (const write of writes) {
        const row = await readRow(write.scoped);
        if (row ? row.version !== write.expectedVersion : write.expectedVersion !== 1) {
          throw new RuntimeSettingsError('stale-version');
        }
      }
      throw new RuntimeSettingsError('unavailable');
    }

    return { version: writes[0]!.expectedVersion + 1, changed: true };
  }

  async function getEffective(): Promise<RuntimeSettings> {
    const { results } = await readDatabase(
      database.prepare(`SELECT key, value_json FROM runtime_setting WHERE setting_group = 'source-lane'`)
        .all<{ key: string; value_json: string }>(),
    );
    const stored = new Map<string, unknown>();
    for (const row of results) {
      const value = parseJson<unknown>(row.value_json);
      if (value !== null) stored.set(row.key, value);
    }
    const sourceLanes = DEFAULT_RUNTIME_SETTINGS.sourceLanes.map(defaultLane => {
      const value = stored.get(defaultLane.id);
      if (!value || typeof value !== 'object' || Array.isArray(value)) return defaultLane;
      const parsed = sourceLaneSchema.safeParse({ ...defaultLane, ...value });
      return parsed.success && parsed.data.id === defaultLane.id ? parsed.data : defaultLane;
    });
    return { schemaVersion: DEFAULT_RUNTIME_SETTINGS.schemaVersion, sourceLanes };
  }

  async function preview(patch: Partial<RuntimeSettings>) {
    return previewSettings(await getEffective(), patch);
  }

  async function apply(
    actorId: string,
    patch: Partial<RuntimeSettings>,
    opts: { expectedVersion: number; reason: string },
  ): Promise<{ version: number; changed: boolean }> {
    validateWriteMetadata(actorId, opts.reason, opts.expectedVersion);
    const previewResult = previewSettings(await getEffective(), patch);
    if (!previewResult.valid) throw new RuntimeSettingsError('invalid');
    const changedKeys = new Set(previewResult.diff.map(change => change.laneId));
    if (changedKeys.size === 0) return { version: opts.expectedVersion, changed: false };

    const writes: PendingWrite[] = [];
    for (const key of changedKeys) {
      const lane = previewResult.preview.sourceLanes.find(value => value.id === key);
      const laneId = key as KnownSourceLaneId;
      const identity = { group: 'source-lane' as const, scope: { type: 'platform' as const }, key: laneId };
      const old = await readCurrent(identity);
      if (!lane) throw new RuntimeSettingsError('invalid');
      writes.push({
        scoped: scopedIdentity(identity),
        value: lane,
        before: old.value,
        expectedVersion: opts.expectedVersion,
        action: 'setting.changed',
        actorId,
        reason: opts.reason,
      });
    }
    return persistChanges(writes);
  }

  async function applyDocument<I extends RuntimeSettingIdentity>(
    actorId: string,
    identity: I,
    value: RuntimeSettingValue<I>,
    opts: { expectedVersion: number; reason: string; seed?: RuntimeSettingValue<I> },
  ): Promise<{ version: number; changed: boolean }> {
    validateWriteMetadata(actorId, opts.reason, opts.expectedVersion);
    const scoped = scopedIdentity(identity);
    const current = await readCurrent(identity, opts.seed);
    if (current.version !== opts.expectedVersion) throw new RuntimeSettingsError('stale-version');
    const candidate = parsedValue(identity, value);
    if (stableJson(current.value) === stableJson(candidate)) {
      return { version: current.version, changed: false };
    }
    return persistChanges([{
      scoped, value: candidate, before: current.value, expectedVersion: opts.expectedVersion,
      action: 'setting.changed', actorId, reason: opts.reason,
    }]);
  }

  async function previewDocument<I extends RuntimeSettingIdentity>(
    identity: I,
    candidate: RuntimeSettingValue<I>,
    opts: { seed?: RuntimeSettingValue<I> } = {},
  ) {
    const current = await readCurrent(identity, opts.seed);
    try {
      const value = parsedValue(identity, candidate);
      return {
        valid: true as const,
        identity,
        version: current.version,
        current: current.value,
        candidate: value,
        diff: diffValues(current.value, value),
      };
    } catch (error) {
      if (!(error instanceof RuntimeSettingsError) || error.code !== 'invalid') throw error;
      return { valid: false as const, errors: ['candidate does not match the typed setting schema'] };
    }
  }

  /**
   * Read a typed document. An adapter may provide a legacy env/registry seed;
   * it is used only when this exact scoped identity has no persisted row.
   */
  async function getDocument<I extends RuntimeSettingIdentity>(
    identity: I,
    opts: { seed?: RuntimeSettingValue<I> } = {},
  ): Promise<RuntimeSettingDocument<I>> {
    return readCurrent(identity, opts.seed);
  }

  async function rollbackDocument<I extends RuntimeSettingIdentity>(
    actorId: string,
    identity: I,
    opts: { toVersion: number; expectedVersion: number; reason: string; seed?: RuntimeSettingValue<I> },
  ): Promise<{ version: number; changed: boolean }> {
    validateWriteMetadata(actorId, opts.reason, opts.expectedVersion);
    if (!Number.isSafeInteger(opts.toVersion) || opts.toVersion < 1) throw new RuntimeSettingsError('invalid');
    const scoped = scopedIdentity(identity);
    const current = await readCurrent(identity, opts.seed);
    if (current.version !== opts.expectedVersion) throw new RuntimeSettingsError('stale-version');

    let target: RuntimeSettingValue<I> | null = null;
    if (opts.toVersion === 1) {
      const original = await readDatabase(database.prepare(`
        SELECT before_json FROM runtime_setting_audit
        WHERE key = ? AND setting_group = ? AND scope_type = ? AND scope_id = ? AND document_key = ? AND version = 2
        ORDER BY created_at ASC, id ASC LIMIT 1
      `).bind(scoped.key, scoped.settingGroup, scoped.scopeType, scoped.scopeId, scoped.documentKey)
        .first<{ before_json: string | null }>());
      target = original?.before_json ? parsedValue(identity, parseJson(original.before_json)) : parsedValue(identity,
        opts.seed === undefined ? defaultRuntimeSettingValue(identity) : opts.seed);
    } else {
      const row = await readDatabase(database.prepare(`
        SELECT after_json FROM runtime_setting_audit
        WHERE key = ? AND setting_group = ? AND scope_type = ? AND scope_id = ? AND document_key = ? AND version = ?
        ORDER BY created_at DESC, id DESC LIMIT 1
      `).bind(scoped.key, scoped.settingGroup, scoped.scopeType, scoped.scopeId, scoped.documentKey, opts.toVersion)
        .first<{ after_json: string | null }>());
      if (!row?.after_json) throw new RuntimeSettingsError('not-found');
      target = parsedValue(identity, parseJson(row.after_json));
    }
    if (stableJson(current.value) === stableJson(target)) {
      return { version: current.version, changed: false };
    }
    return persistChanges([{
      scoped, value: target, before: current.value, expectedVersion: opts.expectedVersion,
      action: 'setting.rolled-back', actorId, reason: opts.reason,
    }]);
  }

  async function listDocumentAudit<I extends RuntimeSettingIdentity>(identity: I): Promise<RuntimeSettingAudit[]> {
    const scoped = scopedIdentity(identity);
    const { results } = await readDatabase(database.prepare(`
      SELECT id, key, action, actor_user_id, reason, before_json, after_json, version, created_at
      FROM runtime_setting_audit
      WHERE key = ? AND setting_group = ? AND scope_type = ? AND scope_id = ? AND document_key = ?
      ORDER BY version DESC, created_at DESC, id DESC LIMIT 200
    `).bind(scoped.key, scoped.settingGroup, scoped.scopeType, scoped.scopeId, scoped.documentKey).all());
    return (results as unknown as AuditRowRaw[]).map(row => auditRow(row, identity));
  }

  async function rollback(
    actorId: string,
    opts: { key: string; toVersion: number; expectedVersion: number; reason: string },
  ): Promise<{ version: number; changed: boolean }> {
    const key = DEFAULT_RUNTIME_SETTINGS.sourceLanes.find(lane => lane.id === opts.key)?.id as KnownSourceLaneId | undefined;
    if (!key) throw new RuntimeSettingsError('not-found');
    return rollbackDocument(actorId, { group: 'source-lane', scope: { type: 'platform' }, key }, opts);
  }

  async function listAudit(opts: { key?: string } = {}) {
    let query = `SELECT id, key, action, actor_user_id, reason, before_json, after_json, version, created_at, setting_group
      FROM runtime_setting_audit`;
    const params: unknown[] = [];
    if (opts.key) {
      query += ` WHERE key = ?`;
      params.push(opts.key);
    }
    query += ` ORDER BY created_at DESC, id LIMIT 200`;
    const { results } = await readDatabase(database.prepare(query).bind(...params).all());
    const rows = results as unknown as AuditRowRaw[];
    return rows.map(row => {
      const lane = row.setting_group === 'source-lane'
        ? DEFAULT_RUNTIME_SETTINGS.sourceLanes.find(value => value.id === row.key) : undefined;
      const identity = lane && {
        group: 'source-lane' as const,
        scope: { type: 'platform' as const },
        key: lane.id as KnownSourceLaneId,
      };
      return {
        id: row.id,
        key: row.key,
        action: row.action,
        actorUserId: row.actor_user_id,
        reason: row.reason,
        before: identity ? safeAuditSnapshot(identity, row.before_json) : null,
        after: identity ? safeAuditSnapshot(identity, row.after_json) : null,
        version: row.version,
        createdAt: row.created_at,
      };
    });
  }

  return {
    getEffective,
    preview,
    apply,
    rollback,
    listAudit,
    getDocument,
    previewDocument,
    applyDocument,
    rollbackDocument,
    listDocumentAudit,
    unavailableGroup: unavailableRuntimeSettingGroup,
  };
}

export { readSourceLaneSettings };
export { maskSecrets };
export type { RuntimeSettings, SourceLane } from './settings';
