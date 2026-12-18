import { splitSqlStatements } from './helpers/home-migrations';
import { readFile } from 'node:fs/promises';
import { Miniflare } from 'miniflare';
import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import { readWorkspaceBriefings, readWorkspaceSources, workspaceLibraryPageSize } from '../src/web/workspace-library.server';

const viewer = { workspaceId: 'research', userId: 'viewer' };
const unfiltered = { kind: null, query: '', page: 1 };
const name = 'civicsignal-workspace-library';

describe.runIf(process.env.CIVICSIGNAL_WORKERD_TESTS === '1')('workspace sources and briefing indexes in D1', () => {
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
    for (const file of ['0001_browser_auth.sql', '0002_workspace_membership.sql', '0003_workspace_policy_files.sql',
      '0004_policy_file_evidence.sql', '0005_policy_file_watch.sql', '0006_policy_file_gazette.sql', '0007_policy_file_saved_briefs.sql']) {
      const ddl = await readFile(`services/home/auth-migrations/${file}`, 'utf8');
      await db.batch(splitSqlStatements(ddl).map(statement => db.prepare(statement)));
    }
    await db.batch([
      db.prepare("INSERT INTO workspace(id,name) VALUES ('research','Research'), ('other','Other research'), ('empty','Empty')"),
      db.prepare("INSERT INTO user(id,name,email,email_verified) VALUES ('viewer','Viewer','viewer@example.test',1), ('owner','Owner','owner@example.test',1)"),
      db.prepare(`INSERT INTO workspace_member(id,workspace_id,user_id,role_id) VALUES
        ('a','research','viewer','viewer'), ('b','research','owner','owner'), ('c','other','owner','owner'), ('d','empty','viewer','viewer')`),
      db.prepare(`INSERT INTO policy_file(workspace_id,id,title) VALUES
        ('research','shared-id','Règlement des cosmétiques'), ('research','other-file','Health policy'), ('other','shared-id','Private file')`),
      db.prepare(`INSERT INTO policy_file_evidence(workspace_id,file_id,corpus_id,source_id,language,act,section,citation,
        source_url,attribution,observed_at,saved_at) VALUES
        ('research','shared-id','statutes-canada','common-id','fr','Santé','1','RÈGLEMENT, art. 1',
         'https://laws-lois.justice.gc.ca/fra/reglements/C.R.C.%2C_ch._869/section-1.html','Justice','2026-12-01',300),
        ('research','other-file','statutes-canada','common-id','fr','Santé','1','RÈGLEMENT, art. 1',
         'https://laws-lois.justice.gc.ca/fra/reglements/C.R.C.%2C_ch._869/section-1.html','Justice','2026-12-01',400),
        ('other','shared-id','statutes-canada','common-id','fr','Private','1','Private evidence',
         'https://laws-lois.justice.gc.ca/fra/reglements/C.R.C.%2C_ch._869/section-1.html','Justice','2026-12-01',500)`),
      db.prepare(`WITH RECURSIVE n(i) AS (VALUES(1) UNION ALL SELECT i+1 FROM n WHERE i < 25)
        INSERT INTO policy_file_gazette_reference(workspace_id,file_id,event_key,language,label,source_url,part,kind,
          publication_date,observed_at,saved_at)
        SELECT 'research','shared-id',printf('%064d',i),'en','Gazette reference ' || i,
          'https://gazette.gc.ca/rp-pr/p1/2026/2026-04-25/html/index-eng.html','I','added','2026-04-25','2026-04-25',200 FROM n`),
      db.prepare(`WITH RECURSIVE n(i) AS (VALUES(1) UNION ALL SELECT i+1 FROM n WHERE i < 25)
        INSERT INTO policy_file_saved_brief(workspace_id,file_id,id,title,language,author_id,author_name,
          saved_at,request_fingerprint,copy_text,snapshot_json)
        SELECT 'research','shared-id',printf('%036d',i),'Brief ' || i,'fr','owner','Author at save',100,
          printf('%064d',0),'Frozen brief text','{}' FROM n`),
      db.prepare(`INSERT INTO policy_file_saved_brief(workspace_id,file_id,id,title,language,author_id,author_name,
        saved_at,request_fingerprint,copy_text,snapshot_json) VALUES
        ('other','shared-id',printf('%036d',1),'Private brief','fr','owner','Private author',101,printf('%064d',0),'Frozen','{}')`),
    ]);
  });

  afterAll(async () => { await worker?.dispose(); });

  it('finds and filters saved French citations and file titles while preserving each file association', async () => {
    const sources = await readWorkspaceSources(db, viewer, { ...unfiltered, query: 'reglement, art. 1' });
    expect(sources).toMatchObject({ canWritePolicy: false, hasNext: false });
    expect(sources.items.map(({ fileId, label, language }) => [fileId, label, language])).toEqual([
      ['other-file', 'RÈGLEMENT, art. 1', 'fr'], ['shared-id', 'RÈGLEMENT, art. 1', 'fr'],
    ]);
    expect((await readWorkspaceSources(db, viewer, { ...unfiltered, query: 'COSMETIQUES', kind: 'provision' })).items)
      .toMatchObject([{ fileId: 'shared-id', sourceUrl: expect.stringMatching(/^https:\/\/laws-lois\./) }]);
    expect((await readWorkspaceSources(db, viewer, { ...unfiltered, query: '%' })).items).toEqual([]);
  });

  it('paginates ties in sources and saved brief versions and returns the original author and language', async () => {
    const gazette = { ...unfiltered, kind: 'gazette' } as const;
    const first = await readWorkspaceSources(db, viewer, gazette);
    const second = await readWorkspaceSources(db, viewer, { ...gazette, page: 2 });
    expect(first.items).toHaveLength(workspaceLibraryPageSize);
    expect(first.hasNext).toBe(true);
    expect(second).toMatchObject({ items: [{ label: 'Gazette reference 25' }], hasNext: false });
    const briefs = await readWorkspaceBriefings(db, viewer, 1);
    expect(briefs.items).toHaveLength(workspaceLibraryPageSize);
    expect(briefs.items[0]).toMatchObject({ title: 'Brief 25', author: 'Author at save', language: 'fr', fileId: 'shared-id' });
    expect(briefs.items[0]).not.toHaveProperty('copy_text');
    expect(await readWorkspaceBriefings(db, viewer, 2)).toMatchObject({ items: [{ title: 'Brief 1' }], hasNext: false });
  });

  it('reveals no rows from unreadable workspaces or adjacent workspaces with identical record IDs', async () => {
    const unreadable = { ...viewer, workspaceId: 'other' };
    await expect(readWorkspaceSources(db, unreadable, unfiltered)).rejects.toMatchObject({ status: 404 });
    await expect(readWorkspaceBriefings(db, unreadable, 1)).rejects.toMatchObject({ status: 404 });
    expect(await readWorkspaceSources(db, { ...viewer, workspaceId: 'empty' }, unfiltered)).toMatchObject({ items: [] });
    expect(await readWorkspaceBriefings(db, { ...viewer, workspaceId: 'empty' }, 1)).toMatchObject({ items: [] });
    expect((await readWorkspaceSources(db, { ...viewer, userId: 'owner' }, unfiltered)).items.every(item => item.fileTitle !== 'Private file')).toBe(true);
    expect((await readWorkspaceBriefings(db, { ...viewer, userId: 'owner' }, 1)).items.every(item => item.title !== 'Private brief')).toBe(true);
  });
});
