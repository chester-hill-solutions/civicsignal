import { readFileSync, readdirSync } from 'node:fs';
import { resolve } from 'node:path';
import { WORKSPACE_API_KEY_DDL } from '@chester-hill-solutions/auth-d1';
import { describe, expect, it } from 'vitest';
import { AccessError, authenticateRequest } from '../src/access';
import { prepareWorkspaceKey } from '../src/key-operations';
import { testD1 } from './helpers/d1';

// The AUTH_DB the auth product provisions: the tenancy and billing tables from
// the auth-store base migration, plus the CHS key table. WORKSPACE_API_KEY_DDL
// has no expiry column; only an AUTH_DB migration adds one.
const BASE_AUTH_DDL = `${readFileSync('migrations/0005_workspace_auth.sql', 'utf8')}
${WORKSPACE_API_KEY_DDL}`;

// Auth-store migrations say AUTH_DB in their own comments; corpus migrations
// do not. Today this is only 0019_workspace_key_lifecycle.sql.
const AUTH_DB_MIGRATIONS = readdirSync('migrations')
  .filter(name => name.endsWith('.sql'))
  .filter(name => readFileSync(resolve('migrations', name), 'utf8').includes('AUTH_DB'))
  .sort();

const hasExpiryColumn = (sqlite: ReturnType<typeof testD1>['sqlite']) =>
  sqlite.prepare("SELECT name FROM pragma_table_info('workspace_api_key') WHERE name = 'expires_at'").get();

/** A seeded workspace, billing row and active key on the given AUTH_DB schema. */
function authFixture(migrated: boolean) {
  const schema = [BASE_AUTH_DDL,
    ...(migrated ? AUTH_DB_MIGRATIONS.map(name => readFileSync(resolve('migrations', name), 'utf8')) : [])]
    .join('\n');
  const local = testD1({ schema });
  local.sqlite.exec(`
    INSERT INTO workspace (id, name) VALUES ('ws-auth', 'Auth schema regression');
    INSERT INTO civic_workspace_billing (workspace_id, plan, fuse_limit, fuse_soft_warn, enabled)
      VALUES ('ws-auth', 'free', 5, 0, 1);
  `);
  const key = prepareWorkspaceKey('ws-auth', 'Regression key');
  local.sqlite.exec(key.sql);
  const authenticate = () => authenticateRequest({ AUTH_DB: local.db }, new Request('https://example.test/api/statutes', {
    headers: { Authorization: `Bearer ${key.rawKey}` },
  }));
  return { ...local, key, authenticate };
}

describe('AUTH_DB schema drift', () => {
  it('authenticates an active key once the AUTH_DB migrations are applied', async () => {
    const fixture = authFixture(true);
    try {
      expect(hasExpiryColumn(fixture.sqlite)).toEqual({ name: 'expires_at' });
      const identity = await fixture.authenticate();
      expect(identity.actor).toMatchObject({ keyId: fixture.key.id, workspaceId: 'ws-auth' });
      expect(identity.customer).toMatchObject({ id: 'ws-auth', plan: 'free', fuseLimit: 5 });
    } finally { fixture.close(); }
  });

  it('fails closed with AUTH_UNAVAILABLE when the AUTH_DB migration was never applied', async () => {
    const fixture = authFixture(false);
    try {
      expect(hasExpiryColumn(fixture.sqlite)).toBeUndefined();
      const error = await fixture.authenticate().catch((caught: unknown) => caught);
      expect(error).toBeInstanceOf(AccessError);
      expect(error).toMatchObject({ code: 'AUTH_UNAVAILABLE', status: 503 });
      // The 503 hides this SQLite error: the joined read selects k.expires_at.
      expect(() => fixture.sqlite.prepare('SELECT k.expires_at FROM workspace_api_key k').get())
        .toThrow(/no such column: k\.expires_at/u);
    } finally { fixture.close(); }
  });
});
