import { readFile, readdir } from 'node:fs/promises';
import { Miniflare } from 'miniflare';
import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import { readWorkspaceWatchlist } from '../src/web/workspace-watchlist.server';

const owner = { workspaceId: 'research', userId: 'owner' };
const reader = { ...owner, userId: 'reader' };
const other = { workspaceId: 'other', userId: 'owner' };
const checkedAt = '2026-12-03T14:30:00Z';
const recordedWindow = { since: '2026-11-26T14:30:00Z', until: checkedAt };
const coverage = { status: 'observed-only', revision: '855cdfc6', asOf: '2026-12-01', lastRunAt: '2026-12-02T18:00:00Z' };
const sourceUrl = 'https://laws-lois.justice.gc.ca/eng/acts/F-27/section-16.1.html';
const gazettePage = {
  term: 'Cosmetics', language: 'en', baseline: true, hasMore: true, checkedAt, attribution: 'Canada Gazette',
  editions: [{ part: 'I', editionCount: 1, latest: '2026-12-01' }, { part: 'II', editionCount: 1, latest: '2026-12-02' }],
  events: [{ eventKey: 'a'.repeat(64), label: 'Fixture entry', citationUrl: 'https://gazette.gc.ca/fixture',
    kind: 'added', part: 'II', editionId: 'edition-2', publicationDate: '2026-12-02', observedAt: checkedAt,
    matches: { before: false, after: true } }],
};

function provisionResult(sourceId: string, lastRunAt = coverage.lastRunAt, items: unknown[] = []) {
  return JSON.stringify({ scope: { language: 'en', sourceId }, recordedWindow, coverage: { ...coverage, lastRunAt }, checkedAt, items });
}

describe.runIf(process.env.CIVICSIGNAL_WORKERD_TESTS === '1')('workspace watchlist in D1', () => {
  const name = 'workspace-watchlist-test';
  let worker: Miniflare;
  let db: D1Database;

  beforeAll(async () => {
    worker = new Miniflare({ telemetry: { enabled: false }, workers: [{ config: {
      name, compatibilityDate: '2026-10-22', env: { DB: { type: 'd1', id: name, dev: { remote: false } } },
      manifest: { mainModule: 'worker.js', modules: { 'worker.js': {
        type: 'esm', contents: 'export default { fetch() { return new Response(null); } };',
      } } },
    } }] });
    db = await worker.getD1Database('DB', name);
    const directory = 'services/home/auth-migrations';
    for (const filename of (await readdir(directory)).filter(filename => filename.endsWith('.sql')).sort()) {
      const ddl = await readFile(`${directory}/${filename}`, 'utf8');
      await db.batch(ddl.split(';').filter(statement => statement.trim()).map(statement => db.prepare(statement)));
    }
    await db.batch([
      db.prepare("INSERT INTO workspace(id,name) VALUES ('research','Research'), ('other','Other'), ('empty','Empty')"),
      db.prepare(`INSERT INTO user(id,name,email,email_verified) VALUES
        ('owner','Owner','owner@example.test',1), ('reader','Reader','reader@example.test',1),
        ('staff','Staff','staff@chsolutions.ca',1)`),
      db.prepare(`INSERT INTO workspace_member(id,workspace_id,user_id,role_id) VALUES
        ('owner-research','research','owner','owner'), ('reader-research','research','reader','viewer'),
        ('owner-other','other','owner','viewer'), ('owner-empty','empty','owner','owner')`),
      db.prepare(`INSERT INTO policy_file(workspace_id,id,title,created_by) VALUES
        ('research','file-1','Cosmetics','owner'), ('research','file-2','Water','owner'), ('other','file-1','Private file','owner')`),
    ]);
    const records = [
      ['file-1', 'recorded', 'acts-eng-101', provisionResult('acts-eng-101', coverage.lastRunAt, [
        { id: 1, rowId: 'acts-eng-101', change: 'changed', occurredAt: '2026-12-01', recordedAt: checkedAt, sourceUrl },
      ])],
      ['file-1', 'unchecked', 'acts-eng-102', null],
      ['file-2', 'predates', 'acts-eng-103', provisionResult('acts-eng-103', '2026-11-20T00:00:00Z')],
      ['file-2', 'quiet', 'acts-eng-104', provisionResult('acts-eng-104')],
      ['file-2', 'bad-scope', 'acts-eng-105', provisionResult('acts-eng-999')],
    ] as const;
    for (const [fileId, id, sourceId, raw] of records) {
      await db.batch([
        db.prepare(`INSERT INTO policy_file_evidence(workspace_id,file_id,corpus_id,source_id,language,act,section,citation,source_url,attribution,observed_at)
          VALUES ('research',?1,'statutes-canada',?2,'en','Food and Drugs Act','16.1',?3,?4,'Justice Canada',?5)`)
          .bind(fileId, sourceId, `Food and Drugs Act, ${id}`, sourceUrl, checkedAt),
        db.prepare(`INSERT INTO policy_file_watch(id,workspace_id,file_id,corpus_id,source_id,language,last_started_at,last_result)
          VALUES (?1,'research',?2,'statutes-canada',?3,'en',?4,?5)`)
          .bind(id, fileId, sourceId, raw === null ? null : Date.parse(checkedAt), raw),
      ]);
    }
    await db.batch([
      db.prepare(`INSERT INTO policy_file_gazette_watch(workspace_id,file_id,language,term,version,page_id,latest_page,cursor)
        VALUES ('research','file-1','en','Cosmetics','en-version','page',?1,'cursor'),
          ('research','file-1','fr','Cosmétiques','fr-version',NULL,NULL,NULL),
          ('research','file-2','en','Water','water-version','water-page',?1,'cursor'),
          ('other','file-1','en','Private term','other-version',NULL,NULL,NULL)`).bind(JSON.stringify(gazettePage)),
    ]);
  });
  afterAll(async () => { await worker?.dispose(); });

  it('returns summaries for each policy file and proves exact scopes, quiet windows and Gazette baselines', async () => {
    const result = await readWorkspaceWatchlist(db, reader);
    expect(result.workspace).toMatchObject({ canWritePolicy: false, role: 'viewer' });
    expect(result.next).toBeNull();
    expect(result.items).toHaveLength(8);
    expect(result.items).toEqual(expect.arrayContaining([
      expect.objectContaining({ id: 'recorded', file: { id: 'file-1', title: 'Cosmetics' },
        result: { state: 'provision', checkedAt, matchCount: 1, publicationPredatesWindow: false, recordedWindow } }),
      expect.objectContaining({ id: 'unchecked', result: { state: 'unchecked' } }),
      expect.objectContaining({ id: 'quiet', result: { state: 'provision', checkedAt, matchCount: 0, publicationPredatesWindow: false, recordedWindow } }),
      expect.objectContaining({ id: 'predates', file: { id: 'file-2', title: 'Water' },
        result: { state: 'provision', checkedAt, matchCount: 0, publicationPredatesWindow: true, recordedWindow } }),
      expect.objectContaining({ id: 'bad-scope', result: { state: 'unavailable' } }),
      expect.objectContaining({ title: 'Cosmetics', kind: 'gazette', language: 'en',
        result: { state: 'gazette', checkedAt, matchCount: 1, baseline: true, hasMore: true } }),
      expect.objectContaining({ title: 'Cosmétiques', kind: 'gazette', language: 'fr', result: { state: 'unchecked' } }),
      expect.objectContaining({ title: 'Water', kind: 'gazette', result: { state: 'unavailable' } }),
    ]));
    expect(JSON.stringify(result.items)).not.toMatch(/Private term|Fixture entry|rawResult|editionId/u);
    expect((await readWorkspaceWatchlist(db, owner)).items).toEqual(result.items);
  });

  it('returns a stable cursor page within workspace scope and rejects malformed cursors', async () => {
    const first = await readWorkspaceWatchlist(db, owner, { limit: 3 });
    const second = await readWorkspaceWatchlist(db, owner, { after: first.next ?? '', limit: 3 });
    const third = await readWorkspaceWatchlist(db, owner, { after: second.next ?? '', limit: 3 });
    const full = await readWorkspaceWatchlist(db, owner);
    expect([first.items.length, second.items.length, third.items.length]).toEqual([3, 3, 2]);
    expect([...first.items, ...second.items, ...third.items]).toEqual(full.items);
    expect(third.next).toBeNull();
    await expect(readWorkspaceWatchlist(db, owner, { after: 'malformed' })).rejects.toMatchObject({ status: 400 });
  });

  it('conceals other tenants and denied workspace readers, including staff, while allowing honest empty states', async () => {
    expect((await readWorkspaceWatchlist(db, other)).items).toEqual([
      expect.objectContaining({ title: 'Private term', result: { state: 'unchecked' } }),
    ]);
    await expect(readWorkspaceWatchlist(db, { ...other, userId: reader.userId })).rejects.toMatchObject({ status: 404 });
    await expect(readWorkspaceWatchlist(db, { ...owner, userId: 'staff' })).rejects.toMatchObject({ status: 404 });
    expect(await readWorkspaceWatchlist(db, { ...owner, workspaceId: 'empty' })).toMatchObject({ items: [], next: null });
    await db.prepare(`INSERT INTO workspace_feature_permission(id,workspace_id,role_id,feature_id,allowed)
      VALUES ('deny-research-viewer','research','viewer','workspace.read',0)`).run();
    try {
      await expect(readWorkspaceWatchlist(db, reader)).rejects.toMatchObject({ status: 404 });
      expect((await readWorkspaceWatchlist(db, owner)).items).toHaveLength(8);
    } finally {
      await db.prepare("DELETE FROM workspace_feature_permission WHERE id = 'deny-research-viewer'").run();
    }
  });
});
