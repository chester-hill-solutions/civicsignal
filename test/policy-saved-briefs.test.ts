import { readFile, readdir } from 'node:fs/promises';
import { Miniflare } from 'miniflare';
import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import { briefCheckKey, briefSourceKey } from '../src/web/brief-citation';
import { assemblePolicyBrief, policyBriefFingerprint } from '../src/web/policy-brief';
import type { GazetteReference } from '../src/web/policy-gazette';
import { createSavedPolicyBriefs } from '../src/web/policy-saved-briefs.server';
import type { CompletedProvisionCheck } from '../src/web/policy-watch';

const owner = { workspaceId: 'brief-workspace', userId: 'owner', fileId: 'file' };
const writer = { ...owner, userId: 'writer' };
const viewer = { ...owner, userId: 'viewer' };
const outsider = { ...owner, userId: 'outsider' };
const otherWorkspace = { ...owner, workspaceId: 'other-workspace' };
const title = 'Cited evidence fixture';
const source = { sourceId: 'regulations-en-137538', language: 'en' as const, citation: 'Cosmetic Regulations, s. 16',
  sourceUrl: 'https://laws-lois.justice.gc.ca/eng/regulations/C.R.C.,_c._869/section-16.html' };
const gazette: GazetteReference = { sourceId: 'a'.repeat(64), language: 'fr', citation: 'Modifications au règlement',
  sourceUrl: 'https://gazette.gc.ca/rp-pr/p2/2026/2026-04-22/html/sor-dors65-fra.html',
  gazette: { part: 'II', kind: 'corrected', publicationDate: '2026-04-22', observedAt: '2026-12-03T18:00:00Z' } };
const note = { id: '291b7241-2298-4be0-a9cf-e5d51939815b', author: 'Writer Before', body: 'Review this section.',
  citation: source.citation, sourceUrl: source.sourceUrl };
const check: CompletedProvisionCheck = { id: '46f1fa12-ec1d-4c52-81fb-f790f59af509', ...source,
  followedAt: 1796320800000, lastCheck: {
    scope: { sourceId: source.sourceId, language: 'en' },
    recordedWindow: { since: '2026-11-26T18:00:00Z', until: '2026-12-03T18:00:00Z' },
    coverage: { status: 'observed-only', revision: '855cdfc6', asOf: '2026-12-01', lastRunAt: '2026-12-02T18:00:00Z' },
    checkedAt: '2026-12-03T18:00:01Z', items: [],
  } };

async function preview({ language = 'en', sources = [source], notes = [], checks = [] }:
  Partial<Parameters<typeof assemblePolicyBrief>[0]> = {}) {
  const content = assemblePolicyBrief({ title, language, sources, notes, checks });
  return { content, request: { operationId: crypto.randomUUID(), language,
    sourceKeys: sources.map(briefSourceKey), noteIds: notes.map(item => item.id),
    checkKeys: checks.map(briefCheckKey), expectedFingerprint: await policyBriefFingerprint(content.text),
  } };
}

function beforeInsert(db: D1Database, interleave: () => Promise<unknown>): D1Database {
  return new Proxy(db, { get(database, property) {
    if (property !== 'prepare') return Reflect.get(database, property);
    return (query: string) => {
      const statement = database.prepare(query);
      if (!query.includes('INSERT INTO policy_file_saved_brief')) return statement;
      return new Proxy(statement, { get(prepared, name) {
        if (name !== 'bind') return Reflect.get(prepared, name);
        return (...values: Parameters<D1PreparedStatement['bind']>) => new Proxy(prepared.bind(...values), { get(bound, method) {
          if (method !== 'first') return Reflect.get(bound, method);
          return async () => { await interleave(); return bound.first(); };
        } });
      } });
    };
  } });
}

describe.runIf(process.env.CIVICSIGNAL_WORKERD_TESTS === '1')('immutable saved policy briefs in D1', () => {
  let worker: Miniflare;
  let db: D1Database;
  let briefs: ReturnType<typeof createSavedPolicyBriefs>;
  beforeAll(async () => {
    const name = 'saved-policy-briefs-test';
    worker = new Miniflare({ telemetry: { enabled: false }, workers: [{ config: {
      name, compatibilityDate: '2026-10-22', env: { DB: { type: 'd1', id: name, dev: { remote: false } } },
      manifest: { mainModule: 'worker.js', modules: { 'worker.js': {
        type: 'esm', contents: 'export default { fetch() { return new Response(null); } };',
      } } },
    } }] });
    db = await worker.getD1Database('DB', name);
    const migrationDir = 'services/home/auth-migrations';
    for (const filename of (await readdir(migrationDir)).filter(filename => filename.endsWith('.sql')).sort()) {
      const ddl = await readFile(`${migrationDir}/${filename}`, 'utf8');
      await db.batch(ddl.split(';').filter(statement => statement.trim()).map(statement => db.prepare(statement)));
    }
    await db.batch([
      db.prepare("INSERT INTO workspace(id,name) VALUES ('brief-workspace','Briefs'), ('other-workspace','Elsewhere')"),
      db.prepare(`INSERT INTO user(id,name,email,email_verified) VALUES
        ('owner','Owner Before','owner@example.test',1), ('writer','Writer Before','writer@example.test',1),
        ('viewer','Viewer','viewer@example.test',1), ('outsider','Outsider','outsider@example.test',1)`),
      db.prepare(`INSERT INTO workspace_member(id,workspace_id,user_id,role_id) VALUES
        ('owner-brief','brief-workspace','owner','owner'), ('writer-brief','brief-workspace','writer','member'),
        ('viewer-brief','brief-workspace','viewer','viewer'), ('owner-other','other-workspace','owner','owner')`),
      db.prepare(`INSERT INTO policy_file(workspace_id,id,title,created_by) VALUES
        ('brief-workspace','file',?1,'owner'), ('other-workspace','file',?1,'owner'), ('brief-workspace','other-file',?1,'owner')`).bind(title),
      db.prepare(`INSERT INTO policy_file_evidence(workspace_id,file_id,corpus_id,source_id,language,act,section,
        citation,source_url,attribution,observed_at,saved_by) VALUES
        ('brief-workspace','file','statutes-canada',?1,'en','Cosmetic Regulations','16',?2,?3,'Justice Canada','2026-12-01T18:00:00Z','owner')`)
        .bind(source.sourceId, source.citation, source.sourceUrl),
      db.prepare(`INSERT INTO policy_file_gazette_reference(workspace_id,file_id,event_key,language,label,source_url,part,kind,publication_date,observed_at)
        VALUES ('brief-workspace','file',?1,'fr',?2,?3,'II','corrected',?4,?5)`)
        .bind(gazette.sourceId, gazette.citation, gazette.sourceUrl, gazette.gazette.publicationDate, gazette.gazette.observedAt),
      db.prepare(`INSERT INTO policy_file_note(workspace_id,file_id,id,author_id,body,citation,source_url)
        VALUES ('brief-workspace','file',?1,'writer',?2,?3,?4)`).bind(note.id, note.body, note.citation, note.sourceUrl),
      db.prepare(`INSERT INTO policy_file_watch(workspace_id,file_id,id,corpus_id,source_id,language,followed_at,last_started_at,last_result)
        VALUES ('brief-workspace','file',?1,'statutes-canada',?2,'en',?3,?3,?4)`)
        .bind(check.id, check.sourceId, check.followedAt, JSON.stringify(check.lastCheck)),
    ]);
    briefs = createSavedPolicyBriefs(db);
  });
  afterAll(async () => { await worker?.dispose(); });

  it('freezes exact bilingual copy, selected citations, original authors and the dated check as roles and source history change', async () => {
    const { content, request } = await preview({ language: 'fr', sources: [source, gazette], notes: [note], checks: [check] });
    const id = request.operationId;
    expect(await briefs.save({ ...owner, ...request })).toEqual({ id, outcome: 'saved' });
    await db.batch([
      db.prepare("UPDATE user SET name = name || ' After' WHERE id IN ('owner','writer')"),
      db.prepare("UPDATE policy_file_watch SET last_result = json_set(last_result, '$.checkedAt', '2026-12-04T18:00:01Z') WHERE id = ?").bind(check.id),
    ]);
    try {
      expect(await briefs.save({ ...owner, ...request, sourceKeys: [...request.sourceKeys].reverse() })).toEqual({ id, outcome: 'existing' });
      const { text, ...snapshot } = content;
      expect(await briefs.read({ ...viewer, briefId: id })).toEqual({ id, title, firstLine: source.citation,
        sourceCount: 2, noteCount: 1, language: 'fr', author: 'Owner Before', savedAt: expect.any(Number), text, snapshot });
      expect(await briefs.read({ ...writer, briefId: id })).toMatchObject({ text, author: 'Owner Before' });
      await expect(briefs.save({ ...owner, ...request, operationId: crypto.randomUUID() })).rejects.toMatchObject({ status: 409 });
    } finally {
      await db.batch([
        db.prepare("UPDATE user SET name = CASE id WHEN 'owner' THEN 'Owner Before' ELSE 'Writer Before' END WHERE id IN ('owner','writer')"),
        db.prepare('UPDATE policy_file_watch SET last_result = ?1 WHERE id = ?2').bind(JSON.stringify(check.lastCheck), check.id),
      ]);
    }
  });

  it('saves a brief with an author-edited skeleton and rejects skeleton bullets citing unselected sources', async () => {
    const skeleton = { sections: [{ heading: 'Overview', bullets: [{ text: 'Review this section applies', sourceKey: briefSourceKey(source) }] }] };
    const content = assemblePolicyBrief({ title, language: 'en', sources: [source], notes: [note], skeleton });
    const request = { operationId: crypto.randomUUID(), language: 'en' as const,
      sourceKeys: [briefSourceKey(source)], noteIds: [note.id], checkKeys: [],
      expectedFingerprint: await policyBriefFingerprint(content.text), skeleton };
    expect(await briefs.save({ ...writer, ...request })).toEqual({ id: request.operationId, outcome: 'saved' });
    const saved = await briefs.read({ ...viewer, briefId: request.operationId });
    expect(saved.text).toContain('Overview');
    expect(saved.text).toContain('- Review this section applies [1]');
    expect(saved.snapshot.skeleton.sections[0]).toMatchObject({ heading: 'Overview' });
    await expect(briefs.save({ ...writer, ...request, operationId: crypto.randomUUID(),
      skeleton: { sections: [{ heading: 'Bad', bullets: [{ text: 'Nope', sourceKey: '[true,"missing","en"]' }] }] } }))
      .rejects.toMatchObject({ status: 400 });
  });

  it('deduplicates simultaneous saves and rejects conflicting replays, missing source choices, and a forged preview', async () => {
    const { request } = await preview();
    expect((await Promise.all([briefs.save({ ...writer, ...request }), briefs.save({ ...writer, ...request })]))
      .map(result => result.outcome).sort()).toEqual(['existing', 'saved']);
    await expect(briefs.save({ ...owner, ...request })).rejects.toMatchObject({ status: 409 });
    await expect(briefs.save({ ...writer, ...request, language: 'fr' })).rejects.toMatchObject({ status: 409 });
    const operationId = crypto.randomUUID();
    for (const [overrides, status] of [
      [{ sourceKeys: [] }, 400], [{ sourceKeys: ['[ false, "key", "en"]'] }, 400],
      [{ sourceKeys: [...request.sourceKeys, ...request.sourceKeys] }, 400],
      [{ sourceKeys: [briefSourceKey({ ...source, language: 'fr' })] }, 409],
      [{ noteIds: [crypto.randomUUID()] }, 409],
      [{ expectedFingerprint: '0'.repeat(64) }, 409],
    ] as const) {
      const input = { ...request, operationId, ...overrides };
      await expect(briefs.save({ ...writer, ...input, sourceKeys: [...input.sourceKeys], noteIds: [...input.noteIds] }))
        .rejects.toMatchObject({ status });
    }
    await expect(briefs.read({ ...viewer, briefId: operationId })).rejects.toMatchObject({ status: 404 });
  });

  it('uses current workspace and file permissions for reads and rejects role or check changes at insert', async () => {
    const { request } = await preview({ sources: [gazette] });
    const { id } = await briefs.save({ ...owner, ...request });
    await expect(briefs.save({ ...viewer, ...request })).rejects.toMatchObject({ status: 403 });
    await expect(briefs.list(outsider)).rejects.toMatchObject({ status: 404 });
    await expect(briefs.read({ ...otherWorkspace, briefId: id })).rejects.toMatchObject({ status: 404 });
    await expect(briefs.read({ ...owner, fileId: 'other-file', briefId: id })).rejects.toMatchObject({ status: 404 });
    await expect(briefs.save({ ...otherWorkspace, ...request })).rejects.toMatchObject({ status: 409 });
    const removing = createSavedPolicyBriefs(beforeInsert(db, () => db.prepare(
      "UPDATE workspace_member SET role_id = 'viewer' WHERE id = 'writer-brief'").run()));
    try {
      await expect(removing.save({ ...writer, ...request, operationId: crypto.randomUUID() })).rejects.toMatchObject({ status: 403 });
      expect((await briefs.read({ ...writer, briefId: id })).id).toBe(id);
    } finally {
      await db.prepare("UPDATE workspace_member SET role_id = 'member' WHERE id = 'writer-brief'").run();
    }
    const watched = await preview({ checks: [check] });
    const racing = createSavedPolicyBriefs(beforeInsert(db, () => db.prepare(
      "UPDATE policy_file_watch SET last_result = json_set(last_result, '$.coverage.revision', '09876ab') WHERE id = ?")
      .bind(check.id).run()));
    try {
      await expect(racing.save({ ...owner, ...watched.request })).rejects.toMatchObject({ status: 409 });
      await expect(briefs.read({ ...viewer, briefId: watched.request.operationId })).rejects.toMatchObject({ status: 404 });
    } finally {
      await db.prepare('UPDATE policy_file_watch SET last_result = ?1 WHERE id = ?2').bind(JSON.stringify(check.lastCheck), check.id).run();
    }
  });

  it('paginates metadata from the current file and never exposes stored author IDs or text in the list', async () => {
    const { request } = await preview();
    const saved = await Promise.all(Array.from({ length: 21 }, () => briefs.save({ ...owner, ...request, operationId: crypto.randomUUID() })));
    const first = await briefs.list(viewer);
    expect(first.briefs).toHaveLength(20);
    expect(first.nextCursor).toBe(first.briefs[19]?.id);
    if (!first.nextCursor) throw new Error('expected a second page');
    const second = await briefs.list(viewer, first.nextCursor);
    expect(second.nextCursor).toBeNull();
    const all = [...first.briefs, ...second.briefs];
    expect(new Set(all.map(item => item.id)).size).toBe(all.length);
    expect(all.map(item => item.id)).toEqual(expect.arrayContaining(saved.map(item => item.id)));
    expect(Object.keys(all[0] ?? {}).sort()).toEqual(['author', 'firstLine', 'id', 'language', 'noteCount', 'savedAt', 'sourceCount', 'title']);
    expect(all[0]).toMatchObject({ firstLine: source.citation, sourceCount: 1, noteCount: 0 });
    expect(await briefs.list(otherWorkspace, first.nextCursor)).toEqual({ briefs: [], nextCursor: null });
    await expect(briefs.list(viewer, 'bad cursor')).rejects.toMatchObject({ status: 400 });
  }, 20_000);
});
