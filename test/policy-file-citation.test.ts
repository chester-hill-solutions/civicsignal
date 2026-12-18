import { splitSqlStatements } from './helpers/home-migrations';
import { readFile, readdir } from 'node:fs/promises';
import { Miniflare } from 'miniflare';
import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import { briefSourceKey } from '../src/web/brief-citation';
import { assemblePolicyBrief, policyBriefFingerprint } from '../src/web/policy-brief';
import { policyBriefSourceKey } from '../src/web/brief-citation';
import {
  clipAttribution, clipCitation, clipEventDate, clipSection, clipSourceId, clipSourceIdMaxClipId,
} from '../src/web/policy-clip-citation';
import { createPolicyClips } from '../src/web/policy-clips.server';
import { createPolicyFiles } from '../src/web/policy-files.server';
import { createSavedPolicyBriefs } from '../src/web/policy-saved-briefs.server';
// The tooling tsconfig has no jsx option; Vitest still transforms these TSX modules.
// @ts-expect-error -- TSX module without jsx in the tooling project
import { copy as evidenceCopy } from '../services/home/app/policy-file-evidence';
// @ts-expect-error -- TSX module without jsx in the tooling project
import { clipCiteCopy } from '../services/home/app/policy-file-clips';
import { copy as feedCopy } from '../services/home/app/policy-file-feed-copy';

const owner = { workspaceId: 'workspace-a', userId: 'owner' };
const writer = { workspaceId: 'workspace-a', userId: 'writer' };
const viewer = { workspaceId: 'workspace-a', userId: 'viewer' };
const outsider = { workspaceId: 'workspace-a', userId: 'outsider' };
const clipCreatedAt = Date.parse('2026-12-07T21:30:00Z');
const clipChannel = 'HoC Sitting No. 180';
const clipUrl = 'https://parlavu.parl.gc.ca/en/player?stream=floor';
const clipIn = 3_723_000;
const clipOut = 3_730_000;
const migrationDirectory = 'services/home/auth-migrations';

// The same calendar date the S7 copy button records, in the House's time zone.
const torontoDate = new Intl.DateTimeFormat('en-CA', {
  timeZone: 'America/Toronto', year: 'numeric', month: '2-digit', day: '2-digit',
});
function eventDate(createdAt: number): string {
  const parts = torontoDate.formatToParts(createdAt);
  const part = (type: Intl.DateTimeFormatPartTypes) => parts.find(value => value.type === type)?.value ?? '';
  return `${part('year')}-${part('month')}-${part('day')}`;
}

async function applyMigrations(db: D1Database, migrations: readonly string[]) {
  for (const migration of migrations) {
    const ddl = await readFile(`${migrationDirectory}/${migration}`, 'utf8');
    await db.batch(splitSqlStatements(ddl).map(statement => db.prepare(statement)));
  }
}

const evidenceColumns = `workspace_id, file_id, corpus_id, source_id, language, act, section, citation,
  source_url, attribution, excerpt, observed_at`;

function evidenceInsert(corpusId: string, sourceId: string) {
  return `INSERT INTO policy_file_evidence(${evidenceColumns}, saved_by)
    VALUES ('workspace-a', 'pre-migration-file', '${corpusId}', '${sourceId}', 'en', 'Act', '1', 'Citation',
      'https://laws-lois.justice.gc.ca/eng/', 'Attribution', NULL, '2026-12-01T18:00:00Z', 'owner')`;
}

describe.runIf(process.env.CIVICSIGNAL_WORKERD_TESTS === '1')('ParlVu clip citations in the policy file', () => {
  const name = 'civicsignal-policy-file-citation';
  const fileTitle = 'ParlVu citation file';
  let worker: Miniflare;
  let db: D1Database;
  let files: ReturnType<typeof createPolicyFiles>;
  let clips: ReturnType<typeof createPolicyClips>;
  let briefs: ReturnType<typeof createSavedPolicyBriefs>;
  let fileId: string;
  let clipId: string;

  async function evidenceCount(id: string) {
    return (await db.prepare('SELECT count(*) AS total FROM policy_file_evidence WHERE workspace_id = ? AND file_id = ?')
      .bind('workspace-a', id).first<{ total: number }>())?.total ?? 0;
  }

  function rawClip(id: string) {
    return db.prepare(`INSERT INTO policy_file_clip(id, workspace_id, file_id, session_key, channel, official_url,
        in_ms, out_ms, clock_source, asr_offset_ms, created_at, operation_id, transcript_available)
      VALUES (?1, 'workspace-a', ?2, 'session-raw', ?3, ?4, 0, 1000, 'stream', 0, ?5, ?6, 1)`)
      .bind(id, fileId, clipChannel, clipUrl, clipCreatedAt, crypto.randomUUID());
  }

  beforeAll(async () => {
    worker = new Miniflare({ telemetry: { enabled: false }, workers: [{ config: {
      name, compatibilityDate: '2026-10-22', env: { DB: { type: 'd1', id: name, dev: { remote: false } } },
      manifest: { mainModule: 'worker.js', modules: { 'worker.js': {
        type: 'esm', contents: 'export default { fetch() { return new Response(null); } };',
      } } },
    } }] });
    db = await worker.getD1Database('DB', name);
    const migrations = (await readdir(migrationDirectory)).filter(file => file.endsWith('.sql')).sort();
    const rebuild = migrations.findIndex(file => file.startsWith('0020_'));
    expect(rebuild).toBeGreaterThan(0);
    await applyMigrations(db, migrations.slice(0, rebuild));
    await db.batch([
      db.prepare("INSERT INTO workspace(id, name) VALUES ('workspace-a', 'Research'), ('workspace-b', 'Other')"),
      db.prepare(`INSERT INTO user(id, name, email, email_verified) VALUES
        ('owner','Owner','owner@chsolutions.ca',1), ('writer','Writer','writer@chsolutions.ca',1),
        ('viewer','Viewer','viewer@chsolutions.ca',1), ('outsider','Staff outsider','outsider@chsolutions.ca',1)`),
      db.prepare(`INSERT INTO workspace_member(id, workspace_id, user_id, role_id) VALUES
        ('owner-a','workspace-a','owner','owner'), ('writer-a','workspace-a','writer','member'),
        ('viewer-a','workspace-a','viewer','viewer')`),
      db.prepare(`INSERT INTO policy_file(workspace_id, id, title, created_by) VALUES
        ('workspace-a','pre-migration-file','Before the rebuild','owner')`),
      db.prepare(`INSERT INTO policy_file_evidence(workspace_id, file_id, corpus_id, source_id, language, act, section,
          citation, source_url, attribution, excerpt, observed_at, saved_by)
        VALUES ('workspace-a','pre-migration-file','statutes-canada','acts-en-1','en','Canada Health Act','8',
          'Canada Health Act, s. 8','https://laws-lois.justice.gc.ca/eng/acts/C-6/section-8.html','Justice Laws Website',
          'Saved excerpt','2026-12-01T18:00:00Z','owner')`),
      db.prepare(`INSERT INTO policy_file_watch(workspace_id, file_id, id, corpus_id, source_id, language)
        VALUES ('workspace-a','pre-migration-file','watch-before','statutes-canada','acts-en-1','en')`),
    ]);
    await applyMigrations(db, migrations.slice(rebuild));
    files = createPolicyFiles(db);
    clips = createPolicyClips(db, { now: () => clipCreatedAt });
    briefs = createSavedPolicyBriefs(db);
    fileId = await files.create({ ...owner, operationId: crypto.randomUUID(), title: fileTitle });
    const saved = await clips.saveClip({ ...owner, fileId }, {
      operationId: crypto.randomUUID(), sessionKey: 'hoc-2026-12-07', channel: clipChannel, officialUrl: clipUrl,
      inMs: clipIn, outMs: clipOut, clockSource: 'asr', asrOffsetMs: 250, note: 'Minister on the clause',
      confidenceFlag: 'medium', transcriptAvailable: true,
      excerpts: [
        { language: 'en', track: 'fl', startMs: clipIn, endMs: clipIn + 3000, text: 'English excerpt text', confidenceFlag: 'medium' },
        { language: 'fr', track: 'fl', startMs: clipIn + 3000, endMs: clipOut, text: 'Texte de l’extrait', confidenceFlag: 'medium' },
      ],
    });
    clipId = saved.clipId;
  });
  afterAll(async () => { await worker?.dispose(); });

  it('rebuilds the evidence table, keeping rows, the watch reference, the key and both corpora', async () => {
    const evidence = await db.prepare("SELECT * FROM policy_file_evidence WHERE file_id = 'pre-migration-file'")
      .first<Record<string, unknown>>();
    expect(evidence).toMatchObject({ corpus_id: 'statutes-canada', source_id: 'acts-en-1', language: 'en',
      act: 'Canada Health Act', section: '8', excerpt: 'Saved excerpt', saved_by: 'owner' });
    expect(await db.prepare("SELECT id FROM policy_file_watch WHERE id = 'watch-before'").first()).toEqual({ id: 'watch-before' });
    expect(await db.prepare("SELECT name FROM sqlite_master WHERE name LIKE '%rebuild%'").all())
      .toMatchObject({ results: [] });
    expect((await db.prepare('PRAGMA foreign_key_check').all()).results).toEqual([]);
    const ddl = await db.prepare("SELECT sql FROM sqlite_master WHERE name = 'policy_file_evidence'").first<{ sql: string }>();
    expect(ddl?.sql).toContain("CHECK (corpus_id IN ('statutes-canada', 'parlvu-hoc'))");
    expect(ddl?.sql).toContain('PRIMARY KEY (workspace_id, file_id, corpus_id, source_id, language)');
    await expect(db.prepare(evidenceInsert('parlvu-hoc', 'parlvu:clip:direct')).run()).resolves.toMatchObject({ success: true });
    await expect(db.prepare(evidenceInsert('gazette', 'gazette:direct')).run()).rejects.toThrow(/CHECK constraint failed/);
  });

  it('saves one citation per clip and reports the replay as already saved', async () => {
    const before = await evidenceCount(fileId);
    await expect(files.saveClipCitation({ ...owner, fileId }, clipId, 'en')).resolves.toBe('saved');
    await expect(files.saveClipCitation({ ...writer, fileId }, clipId, 'en')).resolves.toBe('already-saved');
    expect(await evidenceCount(fileId)).toBe(before + 1);
  });

  it('stores the canonical citation, the official URL and the clip metadata', async () => {
    const expected = clipCitation({ title: clipChannel, eventDate: eventDate(clipCreatedAt),
      inMs: clipIn, outMs: clipOut, language: 'en' });
    const row = await db.prepare(`SELECT corpus_id AS corpusId, source_id AS sourceId, language, act, section,
        citation, source_url AS sourceUrl, attribution, excerpt, observed_at AS observedAt, saved_by AS savedBy
      FROM policy_file_evidence WHERE file_id = ? AND source_id = ?`).bind(fileId, clipSourceId(clipId)).first();
    expect(row).toEqual({
      corpusId: 'parlvu-hoc', sourceId: clipSourceId(clipId), language: 'en', act: clipChannel,
      section: clipSection(clipIn, clipOut), citation: expected, sourceUrl: clipUrl,
      attribution: clipAttribution('en'), excerpt: 'English excerpt text',
      observedAt: new Date(clipCreatedAt).toISOString(), savedBy: 'owner',
    });
  });

  it('falls back to the only usable excerpt language', async () => {
    const saved = await clips.saveClip({ ...owner, fileId }, {
      operationId: crypto.randomUUID(), sessionKey: 'hoc-2026-12-07', channel: clipChannel, officialUrl: clipUrl,
      inMs: 10_000, outMs: 12_000, clockSource: 'asr', transcriptAvailable: true,
      excerpts: [{ language: 'fr', track: 'fl', startMs: 10_000, endMs: 12_000, text: 'Seulement en français' }],
    });
    await expect(files.saveClipCitation({ ...owner, fileId }, saved.clipId, 'en')).resolves.toBe('saved');
    const row = await db.prepare(`SELECT language, citation FROM policy_file_evidence WHERE file_id = ? AND source_id = ?`)
      .bind(fileId, clipSourceId(saved.clipId)).first<{ language: string; citation: string }>();
    const expected = clipCitation({ title: clipChannel, eventDate: eventDate(clipCreatedAt),
      inMs: 10_000, outMs: 12_000, language: 'fr' });
    expect(row).toEqual({ language: 'fr', citation: expected });
  });

  it('refuses viewers, non-members, bad languages and clips from another file without writing', async () => {
    const before = await evidenceCount(fileId);
    await expect(files.saveClipCitation({ ...viewer, fileId }, clipId, 'en')).rejects.toMatchObject({ status: 403 });
    await expect(files.saveClipCitation({ ...outsider, fileId }, clipId, 'en')).rejects.toMatchObject({ status: 404 });
    await expect(files.saveClipCitation({ ...owner, fileId }, clipId, 'de')).rejects.toMatchObject({ status: 400 });
    const otherFile = await files.create({ ...owner, operationId: crypto.randomUUID(), title: 'Elsewhere' });
    await expect(files.saveClipCitation({ ...owner, fileId: otherFile }, clipId, 'en')).rejects.toMatchObject({ status: 404 });
    expect(await evidenceCount(fileId)).toBe(before);
  });

  it('caps the clip id at the evidence source-id length', async () => {
    const longest = 'c'.repeat(clipSourceIdMaxClipId);
    await rawClip(longest).run();
    await expect(files.saveClipCitation({ ...owner, fileId }, longest, 'en')).resolves.toBe('saved');
    expect(await db.prepare('SELECT length(source_id) AS length FROM policy_file_evidence WHERE file_id = ? AND source_id = ?')
      .bind(fileId, clipSourceId(longest)).first()).toEqual({ length: 240 });

    const tooLong = 'c'.repeat(clipSourceIdMaxClipId + 1);
    await rawClip(tooLong).run();
    const before = await evidenceCount(fileId);
    await expect(files.saveClipCitation({ ...owner, fileId }, tooLong, 'en')).rejects.toMatchObject({ status: 400 });
    expect(await evidenceCount(fileId)).toBe(before);
  });

  it('counts clips under the same file and permission gate as the list', async () => {
    const listed = await clips.listClips(owner, { fileId });
    await expect(clips.countClips(owner, { fileId })).resolves.toBe(listed.clips.length);
    await expect(clips.countClips(viewer, { fileId })).resolves.toBe(listed.clips.length);
    await expect(clips.countClips(outsider, { fileId })).rejects.toMatchObject({ status: 404 });
    const empty = await files.create({ ...owner, operationId: crypto.randomUUID(), title: 'No clips' });
    await expect(clips.countClips(owner, { fileId: empty })).resolves.toBe(0);
  });

  it('returns the canonical saved-source key for a clip and resolves it for a brief', async () => {
    const input = {
      sessionKey: 'hoc-2026-12-07', channel: clipChannel, officialUrl: clipUrl,
      inMs: 50_000, outMs: 55_000, clockSource: 'asr' as const, transcriptAvailable: true,
      excerpts: [{ language: 'en' as const, track: 'en' as const, startMs: 50_000, endMs: 55_000, text: 'Clip excerpt' }],
    };
    const saved = await clips.saveClip({ ...owner, fileId }, { ...input, operationId: crypto.randomUUID() });
    expect(saved.result).toBe('saved');
    const before = await evidenceCount(fileId);
    const first = await files.citeClipWithSourceKey({ ...owner, fileId }, saved.clipId, 'en');
    expect(first.state).toBe('saved');
    const projected = (await files.typedEvidence({ ...owner, fileId })).find(item =>
      item.sourceId === clipSourceId(saved.clipId) && item.language === 'en');
    expect(projected).toBeDefined();
    if (!projected) throw new Error('Expected the cited clip evidence row');
    expect(first.sourceKey).toBe(policyBriefSourceKey(projected));
    expect(await evidenceCount(fileId)).toBe(before + 1);

    const repeated = await files.citeClipWithSourceKey({ ...writer, fileId }, saved.clipId, 'en');
    expect(repeated).toEqual({ state: 'already-saved', sourceKey: first.sourceKey });
    expect(await evidenceCount(fileId)).toBe(before + 1);

    const duplicate = await clips.saveClip({ ...owner, fileId }, { ...input, operationId: crypto.randomUUID() });
    expect(duplicate).toEqual({ result: 'duplicate', clipId: saved.clipId });
    const duplicateCite = await files.citeClipWithSourceKey({ ...owner, fileId }, duplicate.clipId, 'en');
    expect(duplicateCite).toEqual({ state: 'already-saved', sourceKey: first.sourceKey });
    expect(await evidenceCount(fileId)).toBe(before + 1);
    await expect(createSavedPolicyBriefs(db).resolveAddToBrief({ ...owner, fileId }, first.sourceKey))
      .resolves.toBe(first.sourceKey);
  });

  it('accepts a ParlVu evidence row in the saved-brief selection', async () => {
    const row = await db.prepare(`SELECT source_id AS sourceId, language, citation, source_url AS sourceUrl
      FROM policy_file_evidence WHERE file_id = ? AND corpus_id = 'parlvu-hoc' AND source_id = ?`)
      .bind(fileId, clipSourceId(clipId)).first<{ sourceId: string; language: 'en' | 'fr'; citation: string; sourceUrl: string }>();
    if (!row) throw new Error('The clip citation was not saved.');
    const content = assemblePolicyBrief({ title: fileTitle, language: 'en', sources: [row], notes: [] });
    const request = { operationId: crypto.randomUUID(), language: 'en' as const, sourceKeys: [briefSourceKey(row)],
      noteIds: [] as string[], checkKeys: [] as string[], expectedFingerprint: await policyBriefFingerprint(content.text) };
    await expect(briefs.save({ ...owner, fileId, ...request }))
      .resolves.toEqual({ id: request.operationId, outcome: 'saved' });
    const saved = await briefs.read({ ...owner, fileId, briefId: request.operationId });
    expect(saved.text).toContain(row.citation);
    expect(saved.text).toContain(row.sourceUrl);
  });
});

describe('ParlVu citation format', () => {
  it('formats the House calendar date across the Toronto DST boundary', () => {
    expect(clipEventDate(Date.parse('2026-12-07T21:30:00Z'))).toBe('2026-12-07');
    expect(clipEventDate(Date.parse('2026-12-08T03:30:00Z'))).toBe('2026-12-07');
    // Spring forward on 2026-03-08: 02:00 EST becomes 03:00 EDT.
    expect(clipEventDate(Date.parse('2026-03-08T06:59:00Z'))).toBe('2026-03-08');
    expect(clipEventDate(Date.parse('2026-03-08T07:00:00Z'))).toBe('2026-03-08');
    // 04:30Z on the 9th is 00:30 EDT; a fixed EST offset would still say the 8th.
    expect(clipEventDate(Date.parse('2026-03-09T04:30:00Z'))).toBe('2026-03-09');
    // Fall back on 2026-11-01: 04:30Z on the 2nd is 23:30 EST on the 1st.
    expect(clipEventDate(Date.parse('2026-11-02T04:30:00Z'))).toBe('2026-11-01');
  });
});

describe('ParlVu citation copy', () => {
  it('has identical EN/FR keys and value shapes', () => {
    for (const pair of [clipCiteCopy, evidenceCopy]) {
      const en = pair.en as Record<string, unknown>;
      const fr = pair.fr as Record<string, unknown>;
      expect(Object.keys(fr).sort()).toEqual(Object.keys(en).sort());
      for (const key of Object.keys(en)) expect(typeof fr[key], key).toBe(typeof en[key]);
    }
  });

  it('states the unofficial-record caveat in both languages', () => {
    expect(evidenceCopy.en.parlvuCaveat).toBe('Transcript may contain errors. It is not the official record.');
    expect(evidenceCopy.fr.parlvuCaveat)
      .toBe('La transcription peut contenir des erreurs. Elle ne constitue pas le compte rendu officiel.');
  });

  it('offers a clip as a brief source in both languages', () => {
    expect(feedCopy.en.briefHint).toBe('Add a source or a clip before preparing a brief.');
    expect(feedCopy.fr.briefHint).toBe('Ajoutez une source ou un extrait avant de préparer une note de breffage.');
  });
});