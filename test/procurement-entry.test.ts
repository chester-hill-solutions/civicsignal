import { readFile } from 'node:fs/promises';
import { createRequire } from 'node:module';
import type { DatabaseSync as SqliteDatabase, StatementSync } from 'node:sqlite';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import {
  writeProcurementMaterialization, type ProcurementDatabase, type ProcurementMaterializationPointer,
  type ProcurementSqlValue, type ProcurementStatement,
} from '../src/procurement/store';

vi.mock('../services/home/app/workspace.server', () => ({
  workspaceRequest: vi.fn(async () => ({
    user: { id: 'user-entry' }, headers: new Headers(),
    access: { listWorkspaces: async () => [{ id: 'ws-entry', name: 'Entry', role: 'owner' }] },
  })),
}));

import { loadProcurementEntry } from '../services/home/app/routes/procurement-entry.server';
import { workspaceRequest } from '../services/home/app/workspace.server';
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
    sqlite.exec(await readFile(new URL('../migrations/0016_procurement_generations.sql', import.meta.url), 'utf8'));
    db = new SqliteAdapter(sqlite);
    await writeProcurementMaterialization(db, {
      generation: 1, generationId: 'entry-empty-generation', asOf: '2026-12-05T00:00:00Z',
      archiveSha256: 'a'.repeat(64), archiveObservedAt: '2026-12-05T00:00:00Z',
      chainCount: 0, tenderCount: 0, awardCount: 0, proactiveCount: 0, completedAt: '2026-12-05T00:00:00Z',
    }, null);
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

  it('serves the public lookup for a bare request instead of the sign-in gate', async () => {
    const english = await call('');
    expect(english.kind).toBe('list');
    expect(english.lang).toBe('en');
    expect(english.lookup).toEqual({ query: '', notFound: false });
    // The front door returns the list, not just the lookup panel.
    expect(english.items).toEqual([]);
    expect(english.total).toBe(0);
    await english.deferred.organizations;

    const french = await call('?lang=fr');
    expect(french.kind).toBe('list');
    expect(french.lang).toBe('fr');
    expect(french.lookup).toEqual({ query: '', notFound: false });
    await french.deferred.organizations;
  });

  it('looks up a record by solicitation number and redirects to it', async () => {
    sqlite.prepare(`INSERT INTO procurement_chains
      (generation_id, chain_id, canonical_chain_id, solicitation_number, title_json, stage, edition_count, change_count, diff_state, observation_state,
        action_verdict_json, organizations_json, contract_history_json, coverage_json, updated_at)
      VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)`).run(
      'entry-generation', '16:entry-generation:pchain:w0107-275641', 'pchain:w0107-275641', 'W0107-275641',
      '{"en":"Synthetic","fr":null}', 'open', 1, 0, 'complete', 'observed',
      '{"verdict":"no","label":{"en":"No action","fr":"Aucune action"}}', '[]', '{}', '{"state":"current"}', '2026-12-05T00:00:00Z',
    );
    const pointer: ProcurementMaterializationPointer = {
      generation: 2, generationId: 'entry-generation', asOf: '2026-12-05T00:00:00Z',
      archiveSha256: 'a'.repeat(64), archiveObservedAt: '2026-12-05T00:00:00Z',
      chainCount: 1, tenderCount: 0, awardCount: 0, proactiveCount: 0, completedAt: '2026-12-05T00:00:00Z',
    };
    await writeProcurementMaterialization(db, pointer, 'entry-empty-generation');
    const result = await call('?solicitation=' + encodeURIComponent('w0107 275641')).catch((error: unknown) => error);
    expect(result).toBeInstanceOf(Response);
    expect((result as Response).status).toBe(302);
    expect((result as Response).headers.get('Location')).toBe('/en/record/' + encodeURIComponent('pchain:w0107-275641'));
  });

  it('keeps the French locale in the lookup and reports an unknown solicitation', async () => {
    const french = await call('?lang=fr&solicitation=NOT-A-NUMBER');
    expect(french.kind).toBe('list');
    expect(french.lang).toBe('fr');
    expect(french.lookup).toEqual({ query: 'NOT-A-NUMBER', notFound: true });
    // An unknown number is reported above the list, not instead of it.
    expect(french.items).toEqual([]);
    expect(french.total).toBe(0);
    await french.deferred.organizations;

    const empty = await call('?solicitation=');
    expect(empty.kind).toBe('list');
    expect(empty.lang).toBe('en');
    expect(empty.lookup).toEqual({ query: '', notFound: false });
    await empty.deferred.organizations;
  });

  it('routes alerts and brief creation to the gated workspace view with the return target', async () => {
    const returnTo = '/fr/record/pchain%3Aw0107-275641#watch';
    const result = await call('?intent=alerts&returnTo=' + encodeURIComponent(returnTo)).catch((error: unknown) => error);
    expect(result).toBeInstanceOf(Response);
    const location = (result as Response).headers.get('Location') ?? '';
    expect(location).toContain('/workspaces/ws-entry/procurement/alerts');
    expect(location).toContain('returnTo=' + encodeURIComponent(returnTo));
  });

  it('preserves the exact #watch anchor on the watch redirect and appends nothing', async () => {
    const returnTo = '/fr/record/pchain%3Aw0107-275641?lang=fr#watch';
    const result = await call('?intent=watch&returnTo=' + encodeURIComponent(returnTo)).catch((error: unknown) => error);
    expect(result).toBeInstanceOf(Response);
    expect((result as Response).status).toBe(302);
    expect((result as Response).headers.get('Location')).toBe(returnTo);
  });

  it('keeps the public catalogue reachable for signed-in readers when from carries workspace context', async () => {
    const gate = vi.mocked(workspaceRequest);
    const before = gate.mock.calls.length;
    const from = '/workspaces/ws-entry/procurement?lang=fr';
    const data = await call('?lang=fr&from=' + encodeURIComponent(from));
    expect(data.kind).toBe('list');
    expect(data.lang).toBe('fr');
    expect(data.from).toBe(from);
    expect(gate.mock.calls.length).toBe(before);
    await data.deferred.organizations;

    const unsafe = await call('?from=' + encodeURIComponent('https://evil.test/workspaces/ws-entry/procurement'));
    expect(unsafe.kind).toBe('list');
    expect(unsafe.from).toBeNull();
    await unsafe.deferred.organizations;

    // A gate intent still takes the signed-in branch.
    const gateResult = await call('?intent=watch&returnTo=' + encodeURIComponent('/en/record/pchain%3Aw0107-275641#watch'))
      .catch((error: unknown) => error);
    expect(gateResult).toBeInstanceOf(Response);
    expect(gate.mock.calls.length).toBe(before + 1);
  });

  it('sends a signed-out watch click to sign-in and writes no watch', async () => {
    vi.mocked(workspaceRequest).mockRejectedValueOnce(new Response(null, {
      status: 302,
      headers: { Location: '/sign-in?continue=' + encodeURIComponent('/procurement?intent=watch'), 'Cache-Control': 'private, no-store' },
    }));
    const result = await call('?intent=watch&returnTo=' + encodeURIComponent('/en/record/pchain%3Aw0107-275641#watch'))
      .catch((error: unknown) => error);
    expect(result).toBeInstanceOf(Response);
    expect((result as Response).status).toBe(302);
    expect((result as Response).headers.get('Location')).toContain('/sign-in?continue=');
    expect(await listWatchedChainIds(db, { workspaceId: 'ws-entry', userId: 'user-entry' })).toEqual([]);
  });

  it('returns 404 for a watch click when the signed-in reader has no workspace', async () => {
    vi.mocked(workspaceRequest).mockResolvedValueOnce({
      user: { id: 'user-entry' }, headers: new Headers({ 'Cache-Control': 'private, no-store' }),
      access: { listWorkspaces: async () => [] },
    } as never);
    const result = await call('?intent=watch&returnTo=' + encodeURIComponent('/en/record/pchain%3Aw0107-275641#watch'))
      .catch((error: unknown) => error);
    expect(result).toBeInstanceOf(Response);
    expect((result as Response).status).toBe(404);
    expect(await listWatchedChainIds(db, { workspaceId: 'ws-entry', userId: 'user-entry' })).toEqual([]);
  });
});
