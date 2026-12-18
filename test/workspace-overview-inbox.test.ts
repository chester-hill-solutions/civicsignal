import { splitSqlStatements } from './helpers/home-migrations';
import { readFile, readdir } from 'node:fs/promises';
import { Miniflare } from 'miniflare';
import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import { markVisited, readVisitBaseline, readWorkspaceOverview } from '../src/web/workspace-overview.server';

const owner = { workspaceId: 'inbox', userId: 'owner' };
const reader = { workspaceId: 'inbox', userId: 'reader' };
const elsewhere = { workspaceId: 'elsewhere', userId: 'owner' };
const baseline = '2026-12-05T00:00:00Z';
const baselineMs = Date.parse(baseline);
const coverage = { status: 'observed-only', revision: '855cdfc6', asOf: '2026-12-01', lastRunAt: '2026-12-02T18:00:00Z' };
const briefId = (suffix: number) => `00000000-0000-4000-8000-00000000000${suffix}`;

function provisionResult(sourceId: string, checkedAt: string) {
  return JSON.stringify({
    scope: { language: 'en', sourceId },
    recordedWindow: { since: '2026-11-26T00:00:00Z', until: checkedAt },
    coverage, checkedAt, items: [],
  });
}

function gazettePage(term: string, checkedAt: string) {
  return JSON.stringify({
    term, language: 'en', baseline: true, hasMore: false, checkedAt, attribution: 'Canada Gazette',
    editions: [{ part: 'I', editionCount: 1, latest: '2026-12-01' }, { part: 'II', editionCount: 1, latest: '2026-12-02' }], events: [],
  });
}

const savedBrief = `INSERT INTO policy_file_saved_brief(workspace_id,file_id,id,title,language,author_id,author_name,saved_at,
  request_fingerprint,copy_text,snapshot_json) VALUES (?1,?2,?3,?4,'en','owner','Owner',?5,?6,'Brief copy','{}')`;

// The overview streams its lists and counts; tests read every slice to assert
// on one flat object without hiding a deferred rejection.
async function readOverview(...args: Parameters<typeof readWorkspaceOverview>) {
  const overview = await readWorkspaceOverview(...args);
  const [recentChecks, recentBriefs, recentFiles, inbox] = await Promise.all([
    overview.deferred.checks, overview.deferred.briefs, overview.deferred.files, overview.deferred.inbox,
  ]);
  return { workspace: overview.workspace, gazetteAvailable: overview.gazetteAvailable, visitBaseline: overview.visitBaseline,
    recentChecks, recentBriefs, recentFiles, ...inbox };
}

describe.runIf(process.env.CIVICSIGNAL_WORKERD_TESTS === '1')('workspace overview inbox in D1', () => {
  const name = 'workspace-overview-inbox-test';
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
      await db.batch(splitSqlStatements(ddl).map(statement => db.prepare(statement)));
    }
    await db.batch([
      db.prepare("INSERT INTO workspace(id,name) VALUES ('inbox','Inbox'), ('visit','Visit'), ('states','States'), ('elsewhere','Elsewhere')"),
      db.prepare(`INSERT INTO user(id,name,email,email_verified) VALUES
        ('owner','Owner','owner@example.test',1), ('reader','Reader','reader@example.test',1),
        ('staff','Staff','staff@chsolutions.ca',1)`),
      db.prepare(`INSERT INTO workspace_member(id,workspace_id,user_id,role_id) VALUES
        ('owner-inbox','inbox','owner','owner'), ('reader-inbox','inbox','reader','viewer'),
        ('owner-visit','visit','owner','owner'), ('reader-visit','visit','reader','viewer'),
        ('owner-states','states','owner','owner'), ('owner-elsewhere','elsewhere','owner','viewer')`),
      db.prepare(`INSERT INTO policy_file(workspace_id,id,title,created_by,created_at) VALUES
        ('inbox','before','Before','owner',?1), ('inbox','after','After','owner',?2),
        ('states','state-file','State file','owner',0), ('states','state-file-2','Second state file','owner',0),
        ('elsewhere','foreign-file','Foreign file','owner',?2)`).bind(baselineMs - 1000, baselineMs + 1000),
      db.prepare(savedBrief).bind('inbox', 'before', briefId(1), 'Brief before', baselineMs - 1000, 'a'.repeat(64)),
      db.prepare(savedBrief).bind('inbox', 'after', briefId(2), 'Brief after', baselineMs + 1000, 'b'.repeat(64)),
      db.prepare(savedBrief).bind('elsewhere', 'foreign-file', briefId(3), 'Foreign brief', baselineMs + 5000, 'c'.repeat(64)),
      db.prepare(`INSERT INTO policy_file_brief(workspace_id,file_id,id,title,language,status,author_id,created_at,updated_at,current_version) VALUES
        ('inbox','before',?1,'Draft brief','en','draft','owner',?3,?3,1),
        ('inbox','before',?2,'Final brief','en','final','owner',?3,?3,1)`).bind(briefId(4), briefId(5), baselineMs + 2000),
      db.prepare(`INSERT INTO policy_file_feed_flag(workspace_id,file_id,record_key,flag,created_by,created_at) VALUES
        ('inbox','before','feed:1','priority','owner',?1), ('inbox','before','feed:2','review','owner',?1),
        ('inbox','before','feed:3','irrelevant','owner',?1)`).bind(baselineMs),
      db.prepare(`INSERT INTO policy_file_gazette_watch(workspace_id,file_id,language,term,version,page_id,latest_page,cursor)
        VALUES ('inbox','after','en','Cosmetics','gazette-version','page',?1,'cursor')`)
        .bind(gazettePage('Cosmetics', '2026-12-04T12:00:00Z')),
    ]);
    for (const [id, fileId, sourceId, checkedAt] of [
      ['inbox-old', 'before', 'acts-old', '2026-12-04T00:00:00Z'],
      ['inbox-new', 'after', 'acts-new', '2026-12-06T00:00:00Z'],
    ] as const) {
      await db.batch([
        db.prepare(`INSERT INTO policy_file_evidence(workspace_id,file_id,corpus_id,source_id,language,act,section,citation,source_url,attribution,observed_at)
          VALUES ('inbox',?1,'statutes-canada',?2,'en','Food and Drugs Act','16.1',?3,'https://laws.example.test','Justice Canada',?4)`)
          .bind(fileId, sourceId, `Food and Drugs Act, ${id}`, checkedAt),
        db.prepare(`INSERT INTO policy_file_watch(id,workspace_id,file_id,corpus_id,source_id,language,last_started_at,last_result)
          VALUES (?1,'inbox',?2,'statutes-canada',?3,'en',?4,?5)`)
          .bind(id, fileId, sourceId, Date.parse(checkedAt), provisionResult(sourceId, checkedAt)),
      ]);
    }
  });
  afterAll(async () => { await worker?.dispose(); });

  it('starts with no baseline, then markVisited upserts it and a re-read returns it', async () => {
    const actor = { workspaceId: 'visit', userId: 'owner' };
    expect(await readVisitBaseline(db, actor)).toBeNull();
    expect((await readWorkspaceOverview(db, actor)).visitBaseline).toBeNull();
    expect(await markVisited(db, actor, '2026-12-05T10:11:12.999Z')).toBe('2026-12-05T10:11:12Z');
    expect(await readVisitBaseline(db, actor)).toBe('2026-12-05T10:11:12Z');
    expect((await readWorkspaceOverview(db, actor)).visitBaseline).toBe('2026-12-05T10:11:12Z');
    expect(await markVisited(db, actor, '2026-12-06T00:00:00Z')).toBe('2026-12-06T00:00:00Z');
    expect(await readVisitBaseline(db, actor)).toBe('2026-12-06T00:00:00Z');
    await expect(markVisited(db, actor, 'not-a-date')).rejects.toMatchObject({ status: 400 });
    await expect(markVisited(db, { workspaceId: 'visit', userId: 'staff' }, baseline)).rejects.toMatchObject({ status: 404 });
    await expect(readVisitBaseline(db, { workspaceId: 'visit', userId: 'staff' })).rejects.toMatchObject({ status: 404 });
  });

  it('isolates the baseline per user and per workspace', async () => {
    const earlier = '2026-11-01T00:00:00Z';
    const mine = '2026-11-02T00:00:00Z';
    const theirs = '2026-11-03T00:00:00Z';
    const foreign = '2026-11-04T00:00:00Z';
    await markVisited(db, { workspaceId: 'visit', userId: 'owner' }, earlier);
    await markVisited(db, { workspaceId: 'visit', userId: 'reader' }, mine);
    await markVisited(db, elsewhere, foreign);
    expect(await readVisitBaseline(db, { workspaceId: 'visit', userId: 'owner' })).toBe(earlier);
    expect(await readVisitBaseline(db, { workspaceId: 'visit', userId: 'reader' })).toBe(mine);
    expect(await readVisitBaseline(db, elsewhere)).toBe(foreign);
    // A viewer may move only their own baseline.
    await markVisited(db, { workspaceId: 'visit', userId: 'reader' }, theirs);
    expect(await readVisitBaseline(db, { workspaceId: 'visit', userId: 'owner' })).toBe(earlier);
    expect(await readVisitBaseline(db, { workspaceId: 'visit', userId: 'reader' })).toBe(theirs);
    expect(await readVisitBaseline(db, elsewhere)).toBe(foreign);
    await expect(readVisitBaseline(db, { workspaceId: 'elsewhere', userId: 'reader' })).rejects.toMatchObject({ status: 404 });
  });

  it('classifies items before the baseline as not new and items after it as new', async () => {
    const first = await readWorkspaceOverview(db, owner);
    expect(first.visitBaseline).toBeNull();
    // No baseline is not "everything is new": the counts stay honestly zero.
    expect((await first.deferred.inbox).newSinceVisit).toEqual({ checks: 0, briefs: 0, files: 0 });
    expect(await first.deferred.inbox).toMatchObject({
      watchCount: 3, flagCount: 2, draftBriefCount: 1, hasWatchedItems: true, hasSavedChecks: true,
    });
    await markVisited(db, owner, baseline);
    const overview = await readOverview(db, owner);
    expect(overview.visitBaseline).toBe(baseline);
    // One check, brief and file are newer; the older ones and the foreign workspace are not counted.
    expect(overview.newSinceVisit).toEqual({ checks: 1, briefs: 1, files: 1 });
    expect(overview).toMatchObject({ watchCount: 3, flagCount: 2, draftBriefCount: 1 });
    await markVisited(db, owner, '2027-01-01T00:00:00Z');
    expect((await readOverview(db, owner)).newSinceVisit).toEqual({ checks: 0, briefs: 0, files: 0 });
  });

  it('keeps the four recent-check states distinct and flags partial reads', async () => {
    const actor = { workspaceId: 'states', userId: 'owner' };
    expect(await readOverview(db, actor)).toMatchObject({
      recentChecks: [], hasWatchedItems: false, hasSavedChecks: false, hasUnavailableChecks: false,
    });
    await db.prepare(`INSERT INTO policy_file_gazette_watch(workspace_id,file_id,language,term,version)
      VALUES ('states','state-file','en','State term','state-version')`).run();
    expect(await readOverview(db, actor)).toMatchObject({
      recentChecks: [], hasWatchedItems: true, hasSavedChecks: false, hasUnavailableChecks: false,
    });
    await db.prepare("UPDATE policy_file_gazette_watch SET latest_page = '{', page_id = 'bad', cursor = 'cursor' WHERE workspace_id = 'states'").run();
    // An unreadable saved result is not a quiet week.
    expect(await readOverview(db, actor)).toMatchObject({
      recentChecks: [], hasWatchedItems: true, hasSavedChecks: true, hasUnavailableChecks: true,
    });
    await db.prepare("UPDATE policy_file_gazette_watch SET latest_page = ?1 WHERE workspace_id = 'states'")
      .bind(gazettePage('State term', '2026-12-04T00:00:00Z')).run();
    const completed = await readOverview(db, actor);
    expect(completed.recentChecks).toMatchObject([{ kind: 'gazette', result: { state: 'gazette' } }]);
    expect(completed.hasUnavailableChecks).toBe(false);
    await db.prepare(`INSERT INTO policy_file_gazette_watch(workspace_id,file_id,language,term,version,page_id,latest_page,cursor)
      VALUES ('states','state-file-2','en','Second term','second-version','page','{','cursor')`).run();
    expect(await readOverview(db, actor)).toMatchObject({
      recentChecks: [expect.objectContaining({ kind: 'gazette' })], hasUnavailableChecks: true,
    });
    expect((await readWorkspaceOverview(db, actor, { gazetteAvailable: false })).gazetteAvailable).toBe(false);
  });

  it('returns before the shared batch resolves and leaves each slice independently awaitable', async () => {
    let release!: (results: unknown) => void;
    const pending = new Promise<unknown>(resolve => { release = resolve; });
    let batches = 0;
    const hanging = new Proxy(db, {
      get(target, property) {
        if (property === 'batch') return () => { batches += 1; return pending; };
        const value = Reflect.get(target, property, target) as unknown;
        return typeof value === 'function' ? (value as (...args: unknown[]) => unknown).bind(target) : value;
      },
    }) as D1Database;
    try {
      const overview = await readWorkspaceOverview(hanging, owner);
      expect(batches).toBe(1);
      expect(overview.workspace.id).toBe('inbox');
      const marker = Promise.resolve('marker');
      expect(await Promise.race([overview.deferred.checks.then(() => 'checks'), marker])).toBe('marker');
      expect(await Promise.race([overview.deferred.inbox.then(() => 'inbox'), marker])).toBe('marker');
    } finally {
      // Resolve the shared batch so the deferred slices settle and vitest can exit.
      release(Array.from({ length: 9 }, () => ({ results: [], success: true, meta: {} })));
    }
    const overview = await readWorkspaceOverview(db, owner);
    await Promise.all([overview.deferred.checks, overview.deferred.briefs, overview.deferred.files, overview.deferred.inbox]);
  });

  it('rejects every deferred slice when the shared batch fails instead of reporting an empty week', async () => {
    const failure = new Error('D1 batch failed');
    const failing = new Proxy(db, {
      get(target, property) {
        if (property === 'batch') return () => Promise.reject(failure);
        const value = Reflect.get(target, property, target) as unknown;
        return typeof value === 'function' ? (value as (...args: unknown[]) => unknown).bind(target) : value;
      },
    }) as D1Database;
    const overview = await readWorkspaceOverview(failing, owner);
    const settled = await Promise.allSettled(Object.values(overview.deferred));
    expect(settled.map(result => result.status === 'rejected' && result.reason === failure)).toEqual([true, true, true, true]);
  });
});
