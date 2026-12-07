import { readFile } from 'node:fs/promises';
import { createRequire } from 'node:module';
import type { DatabaseSync as SqliteDatabase, StatementSync } from 'node:sqlite';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import type { ProcurementDatabase, ProcurementSqlValue, ProcurementStatement } from '../src/procurement/store';

vi.mock('../services/home/app/workspace.server', () => ({
  workspaceRequest: vi.fn(async () => ({
    user: { id: 'user-entry' }, headers: new Headers(),
    access: { listWorkspaces: async () => [{ id: 'ws-entry', name: 'Entry', role: 'owner' }] },
  })),
}));

import { loadProcurementEntry } from '../services/home/app/routes/procurement-entry.server';
import { listWatchedChainIds } from '../src/procurement/workspace';

const { DatabaseSync } = createRequire(import.meta.url)('node:sqlite') as { DatabaseSync: typeof SqliteDatabase };

class SqliteStatement implements ProcurementStatement {
  constructor(private readonly statement: StatementSync, private readonly values: ProcurementSqlValue[] = []) {}
  bind(...values: ProcurementSqlValue[]) { return new SqliteStatement(this.statement, values); }
  async first<T = Record<string, unknown>>() { return (this.statement.get(...this.values) ?? null) as T | null; }
  async all<T = Record<string, unknown>>() { return { results: this.statement.all(...this.values) as T[] }; }
  async run() { const result = this.statement.run(...this.values); return { meta: { changes: Number(result.changes) } }; }
}
class SqliteAdapter implements ProcurementDatabase {
  constructor(private readonly db: SqliteDatabase) {}
  prepare(sql: string) { return new SqliteStatement(this.db.prepare(sql)); }
}

describe('procurement signed-out gate entry', () => {
  let sqlite: SqliteDatabase;
  let db: ProcurementDatabase;
  beforeEach(async () => {
    sqlite = new DatabaseSync(':memory:');
    sqlite.exec(await readFile(new URL('../migrations/0011_procurement.sql', import.meta.url), 'utf8'));
    sqlite.exec(await readFile(new URL('../migrations/0012_procurement_workspace.sql', import.meta.url), 'utf8'));
    sqlite.exec(await readFile(new URL('../migrations/0013_procurement_events.sql', import.meta.url), 'utf8'));
    db = new SqliteAdapter(sqlite);
  });
  afterEach(() => sqlite.close());

  const call = (search: string) => loadProcurementEntry({
    context: { get: () => ({ PROCUREMENT_DB: db }) },
    request: new Request('https://civicsignal.test/procurement' + search),
    url: new URL('https://civicsignal.test/procurement' + search),
  } as never);

  it('persists a watch and returns to the exact record and anchor after sign-in', async () => {
    const returnTo = '/en/record/pchain%3Aw0107-275641#c4';
    const result = await call('?intent=watch&returnTo=' + encodeURIComponent(returnTo)).catch((error: unknown) => error);
    expect(result).toBeInstanceOf(Response);
    expect((result as Response).status).toBe(302);
    expect((result as Response).headers.get('Location')).toBe(returnTo);
    expect(await listWatchedChainIds(db, { workspaceId: 'ws-entry', userId: 'user-entry' }))
      .toEqual(['pchain:w0107-275641']);
  });

  it('opens the watch view as the default procurement home', async () => {
    const result = await call('').catch((error: unknown) => error);
    expect(result).toBeInstanceOf(Response);
    const location = (result as Response).headers.get('Location') ?? '';
    expect(location.startsWith('/workspaces/ws-entry/procurement?')).toBe(true);
    expect(location).not.toContain('/procurement/alerts');
    expect(location).toContain('returnTo=%2F');
  });

  it('opens the watch ledger from a record without watching it', async () => {
    const returnTo = '/en/record/pchain%3Aw0107-275641';
    const result = await call('?intent=ledger&returnTo=' + encodeURIComponent(returnTo)).catch((error: unknown) => error);
    expect(result).toBeInstanceOf(Response);
    const location = (result as Response).headers.get('Location') ?? '';
    expect(location.startsWith('/workspaces/ws-entry/procurement?')).toBe(true);
    expect(location).not.toContain('/procurement/alerts');
    expect(location).toContain('returnTo=' + encodeURIComponent(returnTo));
    expect(await listWatchedChainIds(db, { workspaceId: 'ws-entry', userId: 'user-entry' })).toEqual([]);
  });

  it('routes alerts and brief creation to the gated workspace view with the return target', async () => {
    const returnTo = '/fr/record/pchain%3Aw0107-275641#watch';
    const result = await call('?intent=alerts&returnTo=' + encodeURIComponent(returnTo)).catch((error: unknown) => error);
    expect(result).toBeInstanceOf(Response);
    const location = (result as Response).headers.get('Location') ?? '';
    expect(location).toContain('/workspaces/ws-entry/procurement/alerts');
    expect(location).toContain('returnTo=' + encodeURIComponent(returnTo));
  });
});