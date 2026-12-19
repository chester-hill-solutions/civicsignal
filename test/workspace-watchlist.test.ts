import { splitSqlStatements } from './helpers/home-migrations';
import { readFile, readdir } from 'node:fs/promises';
import { Miniflare } from 'miniflare';
import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import { readWorkspaceOverview } from '../src/web/workspace-overview.server';
import { parseWorkspaceWatchlistFilters, readWorkspaceWatchlist, workspaceWatchCheckStates } from '../src/web/workspace-watchlist.server';
import { summarizeWorkspaceWatch, workspaceWatchCopy } from '../services/home/app/workspace-watch-copy';

const owner = { workspaceId: 'research', userId: 'owner' };
const reader = { ...owner, userId: 'reader' };
const other = { workspaceId: 'other', userId: 'owner' };
const checkedAt = '2026-12-03T14:30:00Z';

// The overview streams its lists and counts; this test reads every slice so the
// existing flat-shape expectations stay one object.
async function readOverview(...args: Parameters<typeof readWorkspaceOverview>) {
  const overview = await readWorkspaceOverview(...args);
  const [recentChecks, recentBriefs, recentFiles, inbox] = await Promise.all([
    overview.deferred.checks, overview.deferred.briefs, overview.deferred.files, overview.deferred.inbox,
  ]);
  return { workspace: overview.workspace, gazetteAvailable: overview.gazetteAvailable, visitBaseline: overview.visitBaseline,
    recentChecks, recentBriefs, recentFiles, ...inbox };
}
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

function provisionResult(sourceId: string, lastRunAt = coverage.lastRunAt, items: unknown[] = [], checkTime = checkedAt) {
  return JSON.stringify({ scope: { language: 'en', sourceId }, recordedWindow, coverage: { ...coverage, lastRunAt }, checkedAt: checkTime, items });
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
      await db.batch(splitSqlStatements(ddl).map(statement => db.prepare(statement)));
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
    expect(result.items.filter(item => item.kind === 'provision')).toEqual(expect.arrayContaining([
      expect.objectContaining({ id: 'recorded', followedAt: expect.any(Number), sourceUrl }),
      expect.objectContaining({ id: 'unchecked', followedAt: expect.any(Number), sourceUrl }),
    ]));
    expect(result.items.filter(item => item.kind === 'gazette')).toEqual(expect.arrayContaining([
      expect.objectContaining({ followedAt: null, sourceUrl: null }),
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
      await expect(readOverview(db, reader)).rejects.toMatchObject({ status: 404 });
      expect((await readWorkspaceWatchlist(db, owner)).items).toHaveLength(8);
    } finally {
      await db.prepare("DELETE FROM workspace_feature_permission WHERE id = 'deny-research-viewer'").run();
    }
  });

  it('selects bounded, tenant-scoped overview rows by true saved and completed times', async () => {
    const actor = { ...reader, workspaceId: 'overview' };
    const latest = '2026-12-04T10:00:00.010Z';
    const baseline = '2026-12-04T10:00:00.001Z';
    const briefIds = [1, 2, 3, 4].map(id => `00000000-0000-4000-8000-00000000000${id}`);
    const savedBrief = `INSERT INTO policy_file_saved_brief(workspace_id,file_id,id,title,language,author_id,author_name,saved_at,
      request_fingerprint,copy_text,snapshot_json) VALUES (?1,?2,?3,?4,'fr','owner','Former author',?5,?6,'Private copy text','{}')`;
    const provisionChecks = [
      ['file-2', 'quiet', 'acts-eng-104', 1, provisionResult('acts-eng-104', undefined, [], latest)],
      ['file-1', 'recorded', 'acts-eng-101', 9999999999999, provisionResult('acts-eng-101', undefined, [
        { id: 1, rowId: 'acts-eng-101', change: 'changed', occurredAt: '2026-12-01', recordedAt: checkedAt, sourceUrl },
      ])],
      ['file-2', 'bad-scope', 'acts-eng-105', 2, provisionResult('acts-eng-999', undefined, [], '2026-12-04T12:00:00Z')],
      ['file-2', 'earlier', 'acts-eng-103', 3, provisionResult('acts-eng-103', undefined, [], '2026-12-03T14:20:00Z')],
    ] as const;
    await db.batch([
      db.prepare("INSERT INTO workspace(id,name) VALUES ('overview','Overview'), ('outside','Outside')"),
      db.prepare("INSERT INTO workspace_member(id,workspace_id,user_id,role_id) VALUES ('overview-reader','overview','reader','viewer')"),
      db.prepare(`INSERT INTO policy_file(workspace_id,id,title,created_by,created_at) VALUES
        ('overview','file-1','Cosmetics','owner',10), ('overview','file-2','Water','owner',20),
        ('overview','file-3','Zebra','owner',30), ('overview','file-4','First alphabetical','owner',40),
        ('outside','file-1','Foreign file','owner',50)`),
      ...briefIds.map((id, index) => db.prepare(savedBrief)
        .bind('overview', index % 2 ? 'file-2' : 'file-1', id, `Brief ${index}`, (index + 1) * 100, 'a'.repeat(64))),
      db.prepare(savedBrief).bind('outside', 'file-1', briefIds[0], 'Foreign brief', 1000, 'a'.repeat(64)),
      ...provisionChecks.flatMap(([file, id, sourceId, started, result]) => [
        db.prepare(`INSERT INTO policy_file_evidence(workspace_id,file_id,corpus_id,source_id,language,act,section,citation,source_url,attribution,observed_at)
          VALUES ('overview',?1,'statutes-canada',?2,'en','Food and Drugs Act','16.1',?3,?4,'Justice Canada',?5)`)
          .bind(file, sourceId, `Food and Drugs Act, ${id}`, sourceUrl, checkedAt),
        db.prepare(`INSERT INTO policy_file_watch(workspace_id,id,file_id,corpus_id,source_id,language,last_started_at,last_result)
          VALUES ('overview',?1,?2,'statutes-canada',?3,'en',?4,?5)`).bind(`overview-${id}`, file, sourceId, started, result),
      ]),
      db.prepare(`INSERT INTO policy_file_gazette_watch(workspace_id,file_id,language,term,version,latest_page,page_id,cursor) VALUES
        ('overview','file-1','en','Cosmetics','version',?1,'page','cursor'),
        ('outside','file-1','en','Private term','outside-version',?2,'outside-page','outside-cursor')`)
        .bind(JSON.stringify({ ...gazettePage, checkedAt: baseline }),
          JSON.stringify({ ...gazettePage, term: 'Private term', checkedAt: '2026-12-04T19:00:00Z' })),
    ]);
    const overview = await readOverview(db, actor);
    expect(overview.workspace).toMatchObject({ id: actor.workspaceId, canWritePolicy: false });
    expect(overview).toMatchObject({ hasWatchedItems: true, hasSavedChecks: true, hasUnavailableChecks: true });
    expect(overview.recentChecks).toMatchObject([
      { id: 'overview-quiet', result: { state: 'provision', matchCount: 0, checkedAt: latest, recordedWindow } },
      { id: 'en', result: { state: 'gazette', baseline: true, hasMore: true, matchCount: 1, checkedAt: baseline } },
      { id: 'overview-recorded', result: { state: 'provision', matchCount: 1, checkedAt } },
    ]);
    expect(overview.recentBriefs.map(brief => brief.id)).toEqual(briefIds.slice(1).reverse());
    expect(overview.recentBriefs[0]).toMatchObject({ savedAt: 400, fileId: 'file-2', language: 'fr', author: 'Former author' });
    expect(overview.recentFiles).toEqual([
      { id: 'file-4', title: 'First alphabetical', createdAt: 40 },
      { id: 'file-3', title: 'Zebra', createdAt: 30 },
      { id: 'file-2', title: 'Water', createdAt: 20 },
    ]);
    expect(JSON.stringify(overview)).not.toMatch(/Foreign (brief|file)|Private term|Private copy text|snapshot_json|rawResult/u);
    await expect(readOverview(db, { ...actor, workspaceId: 'outside' })).rejects.toMatchObject({ status: 404 });
  });

  it('distinguishes first use, unchecked lanes and unreadable saved values without showing a result', async () => {
    const actor = { ...owner, workspaceId: 'overview-empty' };
    await db.batch([
      db.prepare("INSERT INTO workspace(id,name) VALUES ('overview-empty','Empty overview')"),
      db.prepare("INSERT INTO workspace_member(id,workspace_id,user_id,role_id) VALUES ('overview-empty-owner','overview-empty','owner','owner')"),
    ]);
    expect(await readOverview(db, actor)).toMatchObject({ recentChecks: [], recentBriefs: [], recentFiles: [],
      hasWatchedItems: false, hasSavedChecks: false, hasUnavailableChecks: false });
    await db.batch([
      db.prepare("INSERT INTO policy_file(workspace_id,id,title,created_by) VALUES ('overview-empty','file','Empty file','owner')"),
      db.prepare(`INSERT INTO policy_file_gazette_watch(workspace_id,file_id,language,term,version)
        VALUES ('overview-empty','file','en','Unchecked','version')`),
    ]);
    expect(await readOverview(db, actor)).toMatchObject({ recentChecks: [],
      hasWatchedItems: true, hasSavedChecks: false, hasUnavailableChecks: false });
    await db.prepare("UPDATE policy_file_gazette_watch SET latest_page = '{', page_id = 'bad', cursor = 'cursor' WHERE workspace_id = 'overview-empty'").run();
    expect(await readOverview(db, actor)).toMatchObject({ recentChecks: [],
      hasWatchedItems: true, hasSavedChecks: true, hasUnavailableChecks: true });
  });

  it('filters by kind, file and derived check state on the server', async () => {
    const gazette = await readWorkspaceWatchlist(db, reader, { filters: { kind: 'gazette' } });
    expect(gazette.items).toHaveLength(3);
    expect(gazette.items.every(item => item.kind === 'gazette')).toBe(true);

    const provisions = await readWorkspaceWatchlist(db, reader, { filters: { kind: 'provision' } });
    expect(provisions.items).toHaveLength(5);
    expect(provisions.items.every(item => item.kind === 'provision')).toBe(true);

    const file = await readWorkspaceWatchlist(db, reader, { filters: { fileId: 'file-1' } });
    expect(file.items).toHaveLength(4);
    expect(file.items.every(item => item.file.id === 'file-1')).toBe(true);

    const combined = await readWorkspaceWatchlist(db, reader, { filters: { kind: 'gazette', fileId: 'file-1' } });
    expect(combined.items.map(item => item.language)).toEqual(['en', 'fr']);

    const unchecked = await readWorkspaceWatchlist(db, reader, { filters: { state: 'unchecked' } });
    const unavailable = await readWorkspaceWatchlist(db, reader, { filters: { state: 'unavailable' } });
    const completed = await readWorkspaceWatchlist(db, reader, { filters: { state: 'completed' } });
    expect([unchecked.items.length, unavailable.items.length, completed.items.length]).toEqual([2, 2, 4]);
    expect(unchecked.items.every(item => item.result.state === 'unchecked')).toBe(true);
    expect(unavailable.items.every(item => item.result.state === 'unavailable')).toBe(true);
    expect(completed.items.every(item => item.result.state === 'provision' || item.result.state === 'gazette')).toBe(true);
    const key = (item: { file: { id: string }; kind: string; id: string }) => JSON.stringify([item.file.id, item.kind, item.id]);
    expect([...unchecked.items, ...unavailable.items, ...completed.items].map(key).sort())
      .toEqual((await readWorkspaceWatchlist(db, reader)).items.map(key).sort());

    expect((await readWorkspaceWatchlist(db, reader, { filters: { kind: 'provision', state: 'unavailable' } })).items.map(item => item.id))
      .toEqual(['bad-scope']);
    expect((await readWorkspaceWatchlist(db, reader, { filters: { fileId: 'file-1', state: 'unchecked' } })).items.map(item => item.id))
      .toEqual(['fr', 'unchecked']);
    expect((await readWorkspaceWatchlist(db, other, { filters: { fileId: 'file-1' } })).items.map(item => item.title))
      .toEqual(['Private term']);
    expect((await readWorkspaceWatchlist(db, other, { filters: { kind: 'provision' } })).items).toEqual([]);
  });

  it('paginates under an active filter with a stable cursor', async () => {
    const full = await readWorkspaceWatchlist(db, owner, { filters: { state: 'completed' } });
    const pages: string[][] = [];
    const seen: typeof full.items = [];
    let after: string | undefined;
    do {
      const page = await readWorkspaceWatchlist(db, owner, { after, limit: 3, filters: { state: 'completed' } });
      pages.push(page.items.map(item => item.id));
      seen.push(...page.items);
      after = page.next ?? undefined;
    } while (after);
    expect(full.items.map(item => item.id)).toEqual(['en', 'recorded', 'predates', 'quiet']);
    expect(pages).toEqual([['en', 'recorded', 'predates'], ['quiet']]);
    expect(seen).toEqual(full.items);
    await expect(readWorkspaceWatchlist(db, owner, { after: 'malformed', filters: { state: 'completed' } }))
      .rejects.toMatchObject({ status: 400 });
  });

  it('keeps followedAt and sourceUrl inside the tenant that owns the watch', async () => {
    const otherSource = 'https://other.example.test/record';
    await db.batch([
      db.prepare(`INSERT INTO policy_file_evidence(workspace_id,file_id,corpus_id,source_id,language,act,section,citation,source_url,attribution,observed_at)
        VALUES ('other','file-1','statutes-canada','acts-eng-900','en','Food and Drugs Act','16.1','Food and Drugs Act, other',?1,'Justice Canada',?2)`)
        .bind(otherSource, checkedAt),
      db.prepare(`INSERT INTO policy_file_watch(workspace_id,id,file_id,corpus_id,source_id,language,last_started_at,last_result)
        VALUES ('other','private-recorded','file-1','statutes-canada','acts-eng-900','en',NULL,NULL)`),
    ]);
    try {
      const research = await readWorkspaceWatchlist(db, owner);
      const foreign = await readWorkspaceWatchlist(db, other);
      expect(research.items.filter(item => item.sourceUrl !== null).map(item => item.sourceUrl))
        .toEqual(Array(5).fill(sourceUrl));
      expect(foreign.items).toEqual(expect.arrayContaining([
        expect.objectContaining({ id: 'private-recorded', followedAt: expect.any(Number), sourceUrl: otherSource }),
      ]));
      expect(JSON.stringify(research.items)).not.toContain(otherSource);
      expect(JSON.stringify(foreign.items)).not.toContain(sourceUrl);
    } finally {
      await db.batch([
        db.prepare("DELETE FROM policy_file_watch WHERE workspace_id = 'other' AND id = 'private-recorded'"),
        db.prepare("DELETE FROM policy_file_evidence WHERE workspace_id = 'other' AND source_id = 'acts-eng-900'"),
      ]);
    }
  });
});

describe('watchlist copy', () => {
  it('keeps never-checked, unavailable and completed results distinct in both languages', () => {
    for (const language of ['en', 'fr'] as const) {
      const t = workspaceWatchCopy[language];
      expect(summarizeWorkspaceWatch({ state: 'unchecked' }, t, { state: 'watching', canCheck: true })).toBe(t.never);
      expect(summarizeWorkspaceWatch({ state: 'unavailable' }, t, { state: 'watching', canCheck: true })).toBe(t.unavailable);
      expect(summarizeWorkspaceWatch({ state: 'provision', checkedAt, matchCount: 1, publicationPredatesWindow: false, recordedWindow },
        t, { state: 'watching', canCheck: true })).toBe(t.changes(1));
    }
  });

  it('has matching copy and a label for every check state in both languages', () => {
    for (const state of workspaceWatchCheckStates) {
      expect(workspaceWatchCopy.en.checkStates[state]).toBeTruthy();
      expect(workspaceWatchCopy.fr.checkStates[state]).toBeTruthy();
    }
    const keys = (value: object): string[] => Object.entries(value).flatMap(([key, item]) =>
      typeof item === 'object' && item !== null ? [key, ...keys(item).map(child => `${key}.${child}`)] : [key]);
    expect(keys(workspaceWatchCopy.fr).sort()).toEqual(keys(workspaceWatchCopy.en).sort());
  });

  it('parses URL filters and ignores unknown values', () => {
    expect(parseWorkspaceWatchlistFilters(new URLSearchParams('kind=gazette&state=unavailable&file=file-1')))
      .toEqual({ kind: 'gazette', state: 'unavailable', fileId: 'file-1' });
    expect(parseWorkspaceWatchlistFilters(new URLSearchParams('kind=other&state=watching&file=')))
      .toEqual({ kind: undefined, state: undefined, fileId: undefined });
    expect(parseWorkspaceWatchlistFilters(new URLSearchParams(`file=${'a'.repeat(400)}`)).fileId).toHaveLength(240);
  });

  it('keeps filters and add-to-watchlist paths in quiet disclosures while watched rows stay primary', async () => {
    const source = await readFile(new URL('../services/home/app/routes/workspace-watchlist.tsx', import.meta.url), 'utf8');
    expect(source).toContain('<details className="workspace-watchlist-filters" open={active || undefined}>');
    expect(source).toContain('<summary>');
    expect(source).toContain('<span>{t.filters}</span>');
    expect(source).toContain('<details className="workspace-watchlist-add">');
    expect(source).toContain('<summary>{t.addTitle}</summary>');
    expect(source).toContain('<WatchStateBadge state={entry.state} language={language} />');
    expect(source).toContain('summarizeWorkspaceWatch(entry.result, t, { state: entry.state, canCheck })');
    expect(source).not.toContain('t.columns.type');
    expect(source).not.toContain('t.columns.language');
    expect(source).toContain('{t[entry.kind]} · {t[entry.language]}');
    expect(source).toContain('<TableCell data-label={t.columns.term}>');
    expect(source).toContain('<TableCell data-label={t.columns.file}>');
    expect(workspaceWatchCopy.en.filters).toBeTruthy();
    expect(workspaceWatchCopy.fr.filters).toBeTruthy();
  });

  it('keeps honest loading, unavailable and retry copy in both languages', () => {
    for (const language of ['en', 'fr'] as const) {
      const t = workspaceWatchCopy[language];
      expect(t.loading.trim().length).toBeGreaterThan(0);
      expect(t.unavailableTitle.trim().length).toBeGreaterThan(0);
      expect(t.loadError.trim().length).toBeGreaterThan(0);
      expect(t.deniedTitle.trim().length).toBeGreaterThan(0);
      expect(t.denied.trim().length).toBeGreaterThan(0);
      expect(t.backToWorkspaces.trim().length).toBeGreaterThan(0);
      expect(t.retry.trim().length).toBeGreaterThan(0);
      expect(t.loadError).toContain(language === 'fr' ? 'inchangés' : 'unchanged');
      expect(t.capabilityUnavailable).toContain(language === 'fr' ? 'indisponibles' : 'unavailable');
    }
    expect(workspaceWatchCopy.en.loadError).not.toMatch(/all[- ]clear|verified|late/iu);
    expect(workspaceWatchCopy.fr.loadError).not.toMatch(/vérifié|retard/iu);
  });
});
