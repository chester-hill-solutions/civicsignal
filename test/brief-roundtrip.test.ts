import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import {
  briefKeyText, briefSourceKey, briefSourceKeySchema, parseBriefKey,
} from '../src/web/brief-citation';
import { briefDocumentFingerprint, migrateBriefDocument } from '../src/web/brief-document';
import { createPolicyBriefInput, createPolicyBriefs } from '../src/web/policy-briefs.server';
import {
  briefEditorDocumentForSave, briefEditorReducer, citationFromSource, initialBriefEditorState,
} from '../services/home/app/brief-editor-state';
import { seedBriefDocument } from '../services/home/app/brief-seed';
import { workerdAuthD1 } from './helpers/workerd-auth-d1';

/**
 * The S5 seeding round trip end to end in Workerd D1:
 * prepare selection -> seedBriefDocument -> the editor's save boundary ->
 * createPolicyBriefInput -> repository.create (version 1) -> an editor save
 * (text edit plus a citation) -> version 2 -> list and read.
 *
 * The seed rule is owned by services/home/app/brief-seed.ts, the save
 * boundary by brief-editor-state.ts, persistence by policy-briefs.server.ts
 * and the key shape by brief-citation.ts; this test crosses them, it does
 * not re-test any one of them in isolation.
 */

const title = 'Round-trip policy file';
const language = 'en' as const;
const owner = { workspaceId: 'brief-workspace', userId: 'owner', fileId: 'file' };
const writer = { ...owner, userId: 'writer' };

const statute = { sourceId: 'statutes-canada:roundtrip-act', language: 'en' as const,
  citation: 'Round-trip Act, s. 4',
  sourceUrl: 'https://laws-lois.justice.gc.ca/eng/acts/R-1/section-4.html',
  observedAt: '2026-12-01T00:00:00Z' };
const secondStatute = { sourceId: 'statutes-canada:roundtrip-act-2', language: 'en' as const,
  citation: 'Round-trip Act, s. 9',
  sourceUrl: 'https://laws-lois.justice.gc.ca/eng/acts/R-1/section-9.html',
  observedAt: '2026-12-02T00:00:00Z' };
const note = { id: '291b7241-2298-4be0-a9cf-e5d51939815b', author: 'Avery',
  body: 'Cross-check the French edition before finalizing.' };

function ids() {
  let next = 0;
  return () => '00000000-0000-4000-8000-' + String(++next).padStart(12, '0');
}

describe.runIf(process.env.CIVICSIGNAL_WORKERD_TESTS === '1')('seeded authored brief round trip in D1', () => {
  let harness: Awaited<ReturnType<typeof workerdAuthD1>>;
  let db: D1Database;
  let briefs: ReturnType<typeof createPolicyBriefs>;

  beforeAll(async () => {
    harness = await workerdAuthD1('brief-roundtrip-test');
    db = harness.db;
    await db.batch([
      db.prepare("INSERT INTO workspace(id,name) VALUES ('brief-workspace','Briefs')"),
      db.prepare(`INSERT INTO user(id,name,email,email_verified) VALUES
        ('owner','Owner','owner@example.test',1), ('writer','Writer','writer@example.test',1)`),
      db.prepare(`INSERT INTO workspace_member(id,workspace_id,user_id,role_id) VALUES
        ('owner-brief','brief-workspace','owner','owner'), ('writer-brief','brief-workspace','writer','member')`),
      db.prepare(`INSERT INTO policy_file(workspace_id,id,title,created_by) VALUES
        ('brief-workspace','file',?1,'owner')`).bind(title),
      db.prepare(`INSERT INTO policy_file_evidence(workspace_id, file_id, corpus_id, source_id, language, act, section,
          citation, source_url, attribution, excerpt, observed_at, saved_by)
        VALUES ('brief-workspace', 'file', 'statutes-canada', ?1, 'en', 'Round-trip Act', '4', ?2, ?3, 'Justice Laws',
          NULL, ?4, 'owner'), ('brief-workspace', 'file', 'statutes-canada', ?5, 'en', 'Round-trip Act', '9', ?6, ?7,
          'Justice Laws', NULL, ?8, 'owner')`)
        .bind(statute.sourceId, statute.citation, statute.sourceUrl, statute.observedAt,
          secondStatute.sourceId, secondStatute.citation, secondStatute.sourceUrl, secondStatute.observedAt),
      db.prepare(`INSERT INTO policy_file_note(workspace_id, file_id, id, author_id, body)
        VALUES ('brief-workspace', 'file', ?1, 'owner', ?2)`).bind(note.id, note.body),
    ]);
    briefs = createPolicyBriefs(db);
  });
  afterAll(async () => { await harness?.dispose(); });

  it('seeds, creates version 1, saves version 2 and reads the note provenance and canonical keys back', async () => {
    // 1. The prepare selection: sources with a resolved citation, one note.
    const seed = seedBriefDocument({
      title,
      skeleton: { sections: [{ heading: 'Overview', bullets: [
        { text: 'The Act applies', sourceKey: briefSourceKey(statute) },
      ] }] },
      references: [{ source: statute }, { source: secondStatute }],
      notes: [note],
    }, ids());

    // 2. The editor's save boundary: the empty-block convention is dropped and
    //    the document validates against the owner schema.
    const prepared = briefEditorDocumentForSave(seed);
    expect(prepared.ok).toBe(true);
    if (!prepared.ok) return;

    // 3. The create boundary the route uses, then the repository write.
    const operationId = crypto.randomUUID();
    const payload = createPolicyBriefInput.parse({ operationId, title, language, document: prepared.document });
    expect(await briefs.create(owner, payload)).toEqual({ id: operationId, outcome: 'created' });
    expect(await db.prepare('SELECT current_version AS currentVersion, status FROM policy_file_brief WHERE id = ?')
      .bind(operationId).first()).toEqual({ currentVersion: 1, status: 'draft' });

    // 4. An editor session on version 1: edit the bullet text, add a citation
    //    for the second selected source, then cross the save boundary again.
    const firstRead = await briefs.read(writer, operationId);
    expect(firstRead.currentVersion).toBe(1);
    let state = initialBriefEditorState({ currentVersion: firstRead.currentVersion, status: firstRead.status,
      updatedAt: firstRead.updatedAt, document: firstRead.version.document });
    const bullet = state.document.blocks.find(block => block.type === 'bullet');
    expect(bullet).toBeDefined();
    if (!bullet) return;
    const textIndex = bullet.content.findIndex(run => run.type === 'text');
    const editedText = 'The Act applies broadly';
    state = briefEditorReducer(state, { type: 'text-changed', blockId: bullet.id, runIndex: textIndex, text: editedText });
    const addedCitation = citationFromSource(secondStatute, crypto.randomUUID());
    expect(addedCitation).not.toBeNull();
    if (!addedCitation) return;
    state = briefEditorReducer(state, { type: 'citation-inserted', citation: addedCitation,
      target: { blockId: bullet.id, runIndex: textIndex, caret: editedText.length } });
    const edited = briefEditorDocumentForSave(state.document);
    expect(edited.ok).toBe(true);
    if (!edited.ok) return;

    const saveOperationId = crypto.randomUUID();
    const expectedFingerprint = await briefDocumentFingerprint(edited.document, { title, language });
    expect(await briefs.save(writer, { briefId: operationId, expectedVersion: 1, expectedFingerprint,
      operationId: saveOperationId, document: edited.document }))
      .toEqual({ id: operationId, version: 2, outcome: 'saved' });

    // 5. The list shows one draft at version 2.
    const listed = (await briefs.list(owner)).briefs.filter(brief => brief.id === operationId);
    expect(listed).toMatchObject([{ id: operationId, title, language: 'en', status: 'draft', currentVersion: 2 }]);

    // 6. The read migrates the stored document: note provenance (D9) and the
    //    canonical citation keys survive the round trip.
    const saved = await briefs.read(owner, operationId);
    expect(saved.currentVersion).toBe(2);
    expect(saved.version).toMatchObject({ version: 2, parentVersion: 1, schemaVersion: 1 });
    expect(saved.version.document).toEqual(migrateBriefDocument(JSON.parse(JSON.stringify(saved.version.document))));
    expect(saved.version.document).toEqual(edited.document);
    const noteBlock = saved.version.document.blocks.find(block => block.type === 'note');
    expect(noteBlock).toMatchObject({ noteId: note.id, author: note.author,
      content: [{ type: 'text', text: note.body }] });
    const keyTexts = saved.version.document.blocks.flatMap(block => block.content)
      .flatMap(run => run.type === 'citation' ? [briefKeyText(run.sourceKey)] : []);
    expect([...keyTexts].sort()).toEqual([
      briefKeyText(briefSourceKeySchema.parse([false, statute.sourceId, 'en'])),
      briefKeyText(briefSourceKeySchema.parse([false, secondStatute.sourceId, 'en'])),
    ].sort());
    for (const text of keyTexts) {
      const parsed = parseBriefKey(text);
      expect(parsed?.kind).toBe('source');
      if (parsed?.kind !== 'source') return;
      expect(JSON.stringify(parsed.sourceKey)).toBe(text);
    }

    // 7. Both citations resolve against the file's records, in one numbered list.
    const resolution = await briefs.resolveCitations(owner, saved.version.document);
    expect(resolution.references.map(({ number, status }) => ({ number, status })))
      .toEqual([{ number: 1, status: 'ok' }, { number: 2, status: 'ok' }]);

    // 8. Version 1 stays immutable underneath the new head.
    const version1 = await db.prepare('SELECT document_json AS documentJson FROM policy_file_brief_version WHERE brief_id = ? AND version = 1')
      .bind(operationId).first<{ documentJson: string }>();
    expect(JSON.parse(version1?.documentJson ?? 'null')).toEqual(prepared.document);
  }, 20_000);
});
