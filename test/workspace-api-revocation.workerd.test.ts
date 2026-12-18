import { Miniflare } from 'miniflare';
import { afterAll, beforeAll, describe, expect, it, vi } from 'vitest';
import { applyHomeAuthMigrations } from './helpers/home-migrations';
import { createRuntimeSettings } from '../src/admin/settings.server';
import { createPolicySetups } from '../src/web/policy-setup.server';
import { readPolicyFileFeed } from '../src/web/policy-file-feed.server';
import { workspaceApiRequest } from '../services/home/app/workspace-api.server';

describe.runIf(process.env.CIVICSIGNAL_WORKERD_TESTS === '1')('workspace API access boundary in local Workerd D1', () => {
  let worker: Miniflare;
  let database: D1Database;
  let actor: { workspaceId: string; fileId: string; userId: string };
  const workspaceId = 'm02-revocation';
  const apiResponse = () => Response.json({ records: [], coverage: [], hiddenExclusionCount: 0, checkedAt: null });

  beforeAll(async () => {
    const name = 'workspace-api-revocation-test';
    worker = new Miniflare({ telemetry: { enabled: false }, workers: [{ config: {
      name, compatibilityDate: '2026-10-22', env: { DB: { type: 'd1', id: name, dev: { remote: false } } },
      manifest: { mainModule: 'worker.js', modules: { 'worker.js': {
        type: 'esm', contents: 'export default { fetch() { return new Response(null); } };',
      } } },
    } }] });
    database = await worker.getD1Database('DB', name);
    await applyHomeAuthMigrations(database);
    await database.batch([
      database.prepare('INSERT INTO workspace(id,name) VALUES (?,?)').bind(workspaceId, 'M02 local test'),
      database.prepare("INSERT INTO user(id,name,email,email_verified) VALUES ('m02-owner','Owner','m02@example.test',1)"),
      database.prepare("INSERT INTO workspace_member(id,workspace_id,user_id,role_id) VALUES ('m02-member',?,'m02-owner','owner')").bind(workspaceId),
    ]);
    const draftId = crypto.randomUUID();
    const setups = createPolicySetups(database);
    await setups.save({ workspaceId, userId: 'm02-owner', draftId, expectedVersion: null,
      draft: { title: 'Cosmetics', question: 'cosmetics safety changes', termEn: 'cosmetic', termFr: 'cosmétique',
        exclusionsEn: [], exclusionsFr: [] } });
    const created = await setups.confirm({ workspaceId, userId: 'm02-owner', draftId, expectedVersion: 1,
      gazetteAvailable: true, reviewedGazetteAvailable: true });
    actor = { workspaceId, fileId: created.fileId, userId: 'm02-owner' };
  });

  afterAll(async () => { await worker?.dispose(); });

  it('fetches while entitled, blocks the shared feed adapter when disabled, and makes zero fetches after revocation', async () => {
    const fetch = vi.fn(async () => apiResponse());
    const env = { APP_AUTH_DB: database, CIVICSIGNAL_API: { fetch }, WORKSPACE_API_CREDENTIALS: JSON.stringify({
      [workspaceId]: { id: workspaceId, key: 'local-server-key' },
    }) };
    const allowed = workspaceApiRequest(env, workspaceId);
    expect(allowed).toBeTruthy();
    await readPolicyFileFeed(database, actor, { committeeRequest: allowed!, language: 'en' });
    expect(fetch).toHaveBeenCalledTimes(1);

    // Persisted settings win over a conflicting environment bootstrap seed.
    const settings = createRuntimeSettings(database);
    const identity = { group: 'feature-gates', scope: { type: 'workspace', workspaceId }, key: 'overrides' } as const;
    await settings.applyDocument('local-test', identity, { features: { 'workspace.file_feed': false } },
      { expectedVersion: 1, reason: 'disable feed for local boundary test' });
    const disabled = workspaceApiRequest({ ...env, WORKSPACE_GATE_OVERRIDES: JSON.stringify({
      workspaces: { [workspaceId]: { features: { 'workspace.file_feed': true } } },
    }) }, workspaceId);
    expect(disabled).toBeTruthy();
    await readPolicyFileFeed(database, actor, { committeeRequest: disabled!, language: 'en' });
    expect(fetch).toHaveBeenCalledTimes(1);

    await settings.applyDocument('local-test', identity, { features: { 'workspace.file_feed': true } },
      { expectedVersion: 2, reason: 'reenable feed for local boundary test' });
    await readPolicyFileFeed(database, actor, { committeeRequest: allowed!, language: 'en' });
    expect(fetch).toHaveBeenCalledTimes(2);

    await expect(readPolicyFileFeed(database, { ...actor, workspaceId: 'wrong-workspace' },
      { committeeRequest: allowed!, language: 'en' })).rejects.toMatchObject({ status: 404 });
    expect(fetch).toHaveBeenCalledTimes(2);

    await database.prepare('DELETE FROM workspace_member WHERE workspace_id = ? AND user_id = ?')
      .bind(workspaceId, actor.userId).run();
    await expect(readPolicyFileFeed(database, actor, { committeeRequest: allowed!, language: 'en' }))
      .rejects.toMatchObject({ status: 404 });
    expect(fetch).toHaveBeenCalledTimes(2);
  }, 20000);
});
