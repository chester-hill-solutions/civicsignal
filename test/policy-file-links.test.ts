import { splitSqlStatements } from './helpers/home-migrations';
import { readFile, readdir } from 'node:fs/promises';
import { Miniflare } from 'miniflare';
import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import { createPolicyFileStructuralLinks, structuralTargetFor } from '../src/web/policy-file-links.server';
import { readPolicyFileFeed } from '../src/web/policy-file-feed.server';

const owner = { workspaceId: 'links', userId: 'owner', fileId: 'file' };
const writer = { ...owner, userId: 'writer' };
const viewer = { ...owner, userId: 'viewer' };
const other = { workspaceId: 'other', userId: 'owner', fileId: 'foreign' };

describe('structural link targets', () => {
  it('offers only records a file can actually link to', () => {
    expect(structuralTargetFor({ source: 'committee', kind: 'study' })).toBe('study');
    expect(structuralTargetFor({ source: 'committee-report', kind: 'report' })).toBe('report');
    expect(structuralTargetFor({ source: 'committee-report', kind: 'government-response' })).toBe('government-response');
    expect(structuralTargetFor({ source: 'bill', kind: 'bill' })).toBe('bill');
    expect(structuralTargetFor({ source: 'committee', kind: 'evidence' })).toBeNull();
    expect(structuralTargetFor({ source: 'hansard', kind: 'Speech' })).toBeNull();
    expect(structuralTargetFor({ source: 'committee', kind: 'meeting' })).toBeNull();
  });
});

describe.runIf(process.env.CIVICSIGNAL_WORKERD_TESTS === '1')('file-scoped structural links in D1', () => {
  let worker: Miniflare;
  let db: D1Database;
  let links: ReturnType<typeof createPolicyFileStructuralLinks>;

  beforeAll(async () => {
    const name = 'policy-file-links-test';
    worker = new Miniflare({ telemetry: { enabled: false }, workers: [{ config: {
      name, compatibilityDate: '2026-10-22', env: { DB: { type: 'd1', id: name, dev: { remote: false } } },
      manifest: { mainModule: 'worker.js', modules: { 'worker.js': {
        type: 'esm', contents: 'export default { fetch() { return new Response(null); } };',
      } } },
    } }] });
    db = await worker.getD1Database('DB', name);
    const directory = 'services/home/auth-migrations';
    for (const file of (await readdir(directory)).filter(path => path.endsWith('.sql')).sort()) {
      const ddl = await readFile(`${directory}/${file}`, 'utf8');
      await db.batch(splitSqlStatements(ddl).map(statement => db.prepare(statement)));
    }
    await db.batch([
      db.prepare("INSERT INTO workspace(id,name) VALUES ('links','Links'),('other','Other')"),
      db.prepare(`INSERT INTO user(id,name,email,email_verified) VALUES
        ('owner','Owner','owner@example.test',1),('writer','Writer','writer@example.test',1),
        ('viewer','Viewer','viewer@example.test',1)`),
      db.prepare(`INSERT INTO workspace_member(id,workspace_id,user_id,role_id) VALUES
        ('owner-links','links','owner','owner'),('writer-links','links','writer','member'),
        ('viewer-links','links','viewer','viewer'),('owner-other','other','owner','owner')`),
      db.prepare("INSERT INTO policy_file(workspace_id,id,title,created_by) VALUES ('links','file','Links','owner'),('other','file','Other','owner')"),
    ]);
    links = createPolicyFileStructuralLinks(db);
  });
  afterAll(async () => { await worker?.dispose(); });

  it('attaches, lists and detaches an analyst-chosen record', async () => {
    expect(await links.attach({ ...writer, source: 'committee', targetType: 'study',
      recordKey: 'committee:house-envi-study-1:en', kind: 'study', title: 'Cosmetics regulation',
      officialUrl: 'https://www.ourcommons.ca/study', language: 'en', date: '2026-11-18' })).toBe(true);
    const listed = await links.list(owner);
    expect(listed).toEqual([expect.objectContaining({ source: 'committee', targetType: 'study',
      recordKey: 'committee:house-envi-study-1:en', title: 'Cosmetics regulation', createdBy: 'Writer' })]);
    expect(await links.detach({ ...owner, source: 'committee', recordKey: 'committee:house-envi-study-1:en' })).toBe(true);
    expect(await links.list(owner)).toEqual([]);
  });

  it('injects a linked record as a direct match in the feed', async () => {
    await links.attach({ ...owner, source: 'committee', targetType: 'study',
      recordKey: 'committee:house-envi-study-1:en', kind: 'study', title: 'Cosmetics regulation' });
    const feed = await readPolicyFileFeed(db, owner, {
      committeeRequest: async () => new Response(JSON.stringify({ records: [], coverage: [], hiddenExclusionCount: 0, checkedAt: null }),
        { headers: { 'content-type': 'application/json' } }),
    });
    const linked = feed.rows.find(row => row.recordKey === 'committee:house-envi-study-1:en');
    expect(linked).toMatchObject({ source: 'committee', kind: 'study', matchReasons: ['structural-link'] });
    await links.detach({ ...owner, source: 'committee', recordKey: 'committee:house-envi-study-1:en' });
  });

  it('refreshes the snapshot when the same target is attached again', async () => {
    await links.attach({ ...owner, source: 'committee-report', targetType: 'report',
      recordKey: 'committee:house-envi-report-3:en', kind: 'report', title: 'Report 3' });
    await links.attach({ ...owner, source: 'committee-report', targetType: 'report',
      recordKey: 'committee:house-envi-report-3:en', kind: 'report', title: 'Report 3, revised' });
    expect((await links.list(owner)).map(item => item.title)).toEqual(['Report 3, revised']);
  });

  it('lets viewers read but not write, and keeps tenants apart', async () => {
    expect(await links.list(viewer)).toHaveLength(1);
    await expect(links.attach({ ...viewer, source: 'committee', targetType: 'study',
      recordKey: 'committee:house-envi-study-2:en', kind: 'study', title: 'Study' }))
      .rejects.toMatchObject({ status: 403 });
    await expect(links.attach({ ...other, source: 'committee', targetType: 'study',
      recordKey: 'committee:house-envi-study-2:en', kind: 'study', title: 'Study' }))
      .rejects.toMatchObject({ status: 404 });
    await expect(links.list(other)).rejects.toMatchObject({ status: 404 });
  });

  it('rejects a non-HTTPS source and a target type that does not match the source', async () => {
    await expect(links.attach({ ...owner, source: 'committee', targetType: 'study',
      recordKey: 'committee:house-envi-study-3:en', kind: 'study', title: 'Study',
      officialUrl: 'http://example.test/study' })).rejects.toMatchObject({ status: 400 });
    await expect(links.attach({ ...owner, source: 'committee', targetType: 'study',
      recordKey: '', kind: 'study', title: 'Study' })).rejects.toMatchObject({ status: 400 });
    await expect(links.attach({ ...owner, source: 'committee', targetType: 'report',
      recordKey: 'committee:house-envi-report-9:en', kind: 'report', title: 'Report' })).rejects.toMatchObject({ status: 400 });
  });
});
