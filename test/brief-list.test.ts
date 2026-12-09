import { readFileSync } from 'node:fs';
import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import { briefSourceKey } from '../src/web/brief-citation';
import { briefDocumentFingerprint, validateBriefDocument } from '../src/web/brief-document';
import { createPolicyBriefs } from '../src/web/policy-briefs.server';
import { briefEditorDocumentForSave } from '../services/home/app/brief-editor-state';
import { seedBriefDocument } from '../services/home/app/brief-seed';
import { policyBriefCopy } from '../services/home/app/policy-brief-copy';
import { savedBriefCopy } from '../services/home/app/saved-brief-copy';
import { workerdAuthD1 } from './helpers/workerd-auth-d1';

const source = (path: string) => readFileSync(new URL(`../services/home/app/${path}`, import.meta.url), 'utf8');

function copyShape(value: unknown): unknown {
  if (typeof value === 'function') return `fn:${value.length}`;
  if (value && typeof value === 'object') {
    return Object.fromEntries(Object.entries(value).sort(([a], [b]) => a.localeCompare(b))
      .map(([key, nested]) => [key, copyShape(nested)]));
  }
  return typeof value;
}

function copyStrings(value: unknown): string[] {
  if (typeof value === 'string') return [value];
  if (value && typeof value === 'object') return Object.values(value).flatMap(copyStrings);
  return [];
}

describe('brief copy', () => {
  it('keeps EN and FR in parity for the list and the prepare surface: same keys, types and function arity', () => {
    expect(copyShape(savedBriefCopy.fr)).toEqual(copyShape(savedBriefCopy.en));
    expect(copyShape(policyBriefCopy.fr)).toEqual(copyShape(policyBriefCopy.en));
  });

  it('has a non-empty string for every leaf in both languages', () => {
    for (const table of [savedBriefCopy, policyBriefCopy]) {
      const english = copyStrings(table.en);
      const french = copyStrings(table.fr);
      expect(french).toHaveLength(english.length);
      for (const text of [...english, ...french]) expect(text.trim().length).toBeGreaterThan(0);
    }
  });
});

describe('authored brief seed', () => {
  function ids() {
    let next = 0;
    return () => `00000000-0000-4000-8000-${String(++next).padStart(12, '0')}`;
  }
  const evidence = { sourceId: 'act-eng-fixture', language: 'en' as const, citation: 'Canada Health Act, s. 8',
    sourceUrl: 'https://laws-lois.justice.gc.ca/eng/acts/C-6/section-8.html', observedAt: '2026-12-03T18:00:00Z' };
  const gazette = { sourceId: 'a'.repeat(64), language: 'fr' as const, citation: 'Correction à un règlement',
    sourceUrl: 'https://gazette.gc.ca/rp-pr/p2/2026/2026-04-22/html/sor-dors65-fra.html',
    gazette: { observedAt: '2026-12-03T18:00:00Z', part: 'II', kind: 'corrected', publicationDate: '2026-04-22' } };
  const note = { id: '291b7241-2298-4be0-a9cf-e5d51939815b', author: 'Avery', body: 'Cross-check the French edition.' };

  it('seeds the title heading, each skeleton section as a heading plus cited bullets, and notes with their noteId', () => {
    const newId = ids();
    const document = seedBriefDocument({
      title: 'Policy file',
      skeleton: { sections: [
        { heading: 'Overview', bullets: [
          { text: 'The Act applies', sourceKey: briefSourceKey(evidence) },
          { text: 'Unresolved point', sourceKey: '[true,"missing","en"]' },
          { text: 'Plain point' },
        ] },
        { heading: 'Next steps', bullets: [{ text: 'Gazette corrected', sourceKey: briefSourceKey(gazette) }] },
      ] },
      references: [{ source: evidence }, { source: gazette }],
      notes: [note],
    }, newId);
    expect(document).toEqual({ schemaVersion: 1, blocks: [
      { type: 'heading', id: '00000000-0000-4000-8000-000000000001', level: 1,
        content: [{ type: 'text', text: 'Policy file' }] },
      { type: 'heading', id: '00000000-0000-4000-8000-000000000002', level: 2,
        content: [{ type: 'text', text: 'Overview' }] },
      { type: 'bullet', id: '00000000-0000-4000-8000-000000000003', content: [
        { type: 'text', text: 'The Act applies' },
        { type: 'citation', id: '00000000-0000-4000-8000-000000000004', sourceKey: [false, 'act-eng-fixture', 'en'],
          snapshot: { citation: evidence.citation, sourceUrl: evidence.sourceUrl, language: 'en', origin: 'official',
            observedAt: evidence.observedAt } },
      ] },
      { type: 'bullet', id: '00000000-0000-4000-8000-000000000005',
        content: [{ type: 'text', text: 'Unresolved point' }] },
      { type: 'bullet', id: '00000000-0000-4000-8000-000000000006',
        content: [{ type: 'text', text: 'Plain point' }] },
      { type: 'heading', id: '00000000-0000-4000-8000-000000000007', level: 2,
        content: [{ type: 'text', text: 'Next steps' }] },
      { type: 'bullet', id: '00000000-0000-4000-8000-000000000008', content: [
        { type: 'text', text: 'Gazette corrected' },
        { type: 'citation', id: '00000000-0000-4000-8000-000000000009', sourceKey: [true, gazette.sourceId, 'fr'],
          snapshot: { citation: gazette.citation, sourceUrl: gazette.sourceUrl, language: 'fr', origin: 'official',
            observedAt: gazette.gazette.observedAt } },
      ] },
      { type: 'note', id: '00000000-0000-4000-8000-000000000010', noteId: note.id, author: note.author,
        content: [{ type: 'text', text: note.body }] },
    ] });
    const prepared = briefEditorDocumentForSave(document);
    expect(prepared.ok).toBe(true);
    if (prepared.ok) expect(validateBriefDocument(prepared.document)).toEqual(prepared.document);
  });

  it('seeds one heading and one empty paragraph when the skeleton is empty', () => {
    const document = seedBriefDocument({ title: 'Policy file', skeleton: { sections: [] }, references: [], notes: [] }, ids());
    expect(document.blocks.map(block => block.type)).toEqual(['heading', 'paragraph']);
    expect(document.blocks[1]).toMatchObject({ content: [{ type: 'text', text: '' }] });
    // The stored schema requires non-empty text runs: the editor's save boundary
    // drops the empty paragraph, so version 1 is the heading and the author adds blocks in the editor.
    const prepared = briefEditorDocumentForSave(document);
    expect(prepared.ok).toBe(true);
    if (prepared.ok) expect(prepared.document.blocks.map(block => block.type)).toEqual(['heading']);
  });

  it('keeps notes after the empty paragraph, skips blank note bodies, and bounds copied text', () => {
    const document = seedBriefDocument({ title: 'Policy file', skeleton: { sections: [] }, references: [],
      notes: [{ ...note, id: '00000000-0000-4000-8000-000000000123', body: 'x'.repeat(5000) },
        { ...note, id: '00000000-0000-4000-8000-000000000124', body: '   ' }] }, ids());
    expect(document.blocks.map(block => block.type)).toEqual(['heading', 'paragraph', 'note']);
    const stored = briefEditorDocumentForSave(document);
    expect(stored.ok).toBe(true);
    if (stored.ok) {
      const block = stored.document.blocks.find(item => item.type === 'note');
      expect(block?.content[0]).toMatchObject({ type: 'text', text: 'x'.repeat(4000) });
    }
  });
});

describe('authored brief list route contract', () => {
  const list = source('routes/policy-saved-briefs.tsx');
  const prepare = source('routes/policy-brief.tsx');
  const workspaceCopy = source('workspace-copy.ts');

  it('renders the two groups as headings, authored first and saved snapshots below', () => {
    expect(list).toMatch(/<h2[^>]*id="saved-briefs-title"/);
    expect(list).toMatch(/<h3 id="authored-briefs-title">/);
    expect(list).toMatch(/<h3 id="saved-snapshots-title">/);
    expect(list.indexOf('id="authored-briefs-title"')).toBeLessThan(list.indexOf('id="saved-snapshots-title"'));
    expect(list).toContain('createPolicyBriefs(database).list(actor, authored)');
    expect(list).toContain('createSavedPolicyBriefs(database).list(actor, before)');
  });

  it('shows each authored brief with status, language, version, updated time and author', () => {
    for (const field of ['<StatusBadge status={brief.status}>', 't.languages[brief.language]',
      't.version(brief.currentVersion)', 'brief.updatedAt', 't.authoredBy(brief.author)']) {
      expect(list).toContain(field);
    }
  });

  it('offers New brief only with write capability and leaves the row filter to the repositories', () => {
    expect(list).toContain('const { workspace, file, canWrite } = await createBriefAccess(database).access(actor);');
    expect(list).toContain('{canWrite && <div className="policy-file-header-actions">');
    for (const forbidden of ['role_id', 'canWritePolicy', "status = 'final'", 'requireWorkspaceRole']) {
      expect(list).not.toContain(forbidden);
    }
  });

  it('keeps one cursor per group and preserves the other group’s cursor', () => {
    expect(list).toContain("url.searchParams.get('authored')");
    expect(list).toContain("url.searchParams.get('before')");
    expect(list).toContain('pageHref(listHref, { authored: authoredNextCursor, before })');
    expect(list).toContain('pageHref(listHref, { authored, before: nextCursor })');
  });

  it('opens an authored brief in the editor route, so a viewer lands on the same read-only page', () => {
    expect(list).toContain('briefEditorHref(workspaceId, file.id, brief.id)');
    expect(workspaceCopy).toContain('savedBriefHref(workspaceId, fileId, briefId)}/edit');
  });

  it('has 44px targets on the new controls', () => {
    expect(list).toContain("buttonVariants({ size: 'touch' })");
    expect(list).toContain('min-h-11');
    expect(prepare).toContain('size="touch" variant="outline"');
  });
});

describe('prepare brief authored entry contract', () => {
  const prepare = source('routes/policy-brief.tsx');

  it('creates the brief from the posted seed and redirects to its editor', () => {
    expect(prepare).toContain("if (form.get('intent') === 'start-authored') return startAuthoredAction(");
    expect(prepare).toContain('createPolicyBriefInput.safeParse({');
    expect(prepare).toContain('await createPolicyBriefs(database).create(actor, payload.data)');
    expect(prepare).toContain('redirect(localeHref(briefEditorHref(actor.workspaceId, actor.fileId, created.id), payload.data.language))');
  });

  it('seeds from the prepared selection and filters it through the editor save boundary', () => {
    expect(prepare).toContain('seedBriefDocument({ title: briefTitle, skeleton: activeSkeleton,');
    expect(prepare).toContain('briefEditorDocumentForSave(seed)');
    expect(prepare).toContain('name="document" value={document ?? \'\'}');
    for (const field of ['name="operationId"', 'name="title"', 'name="language"']) expect(prepare).toContain(field);
  });

  it('keeps the assembled preview and its save path intact', () => {
    expect(prepare).toContain('<PolicyBriefBody brief={brief} title={title} language={language} />');
    expect(prepare).toContain('<BriefSaveControls');
    expect(prepare).toContain("if (form.get('intent') === 'skeleton') return skeletonAction(");
  });
});

describe.runIf(process.env.CIVICSIGNAL_WORKERD_TESTS === '1')('authored brief list in D1', () => {
  let harness: Awaited<ReturnType<typeof workerdAuthD1>>;
  let db: D1Database;
  let briefs: ReturnType<typeof createPolicyBriefs>;
  const owner = { workspaceId: 'brief-workspace', userId: 'owner', fileId: 'file' };
  const viewer = { ...owner, userId: 'viewer' };

  beforeAll(async () => {
    harness = await workerdAuthD1('brief-list-test');
    db = harness.db;
    await db.batch([
      db.prepare("INSERT INTO workspace(id,name) VALUES ('brief-workspace','Briefs')"),
      db.prepare("INSERT INTO user(id,name,email,email_verified) VALUES ('owner','Owner','owner@example.test',1), ('viewer','Viewer','viewer@example.test',1)"),
      db.prepare("INSERT INTO workspace_member(id,workspace_id,user_id,role_id) VALUES ('owner-brief','brief-workspace','owner','owner'), ('viewer-brief','brief-workspace','viewer','viewer')"),
      db.prepare("INSERT INTO policy_file(workspace_id,id,title,created_by) VALUES ('brief-workspace','file','Policy file','owner')"),
    ]);
    briefs = createPolicyBriefs(db);
  });
  afterAll(async () => { await harness?.dispose(); });

  it('persists a seeded version 1 and lists drafts to writers but only finals to viewers', async () => {
    const newId = () => crypto.randomUUID();
    const document = seedBriefDocument({ title: 'Policy file', skeleton: { sections: [{ heading: 'Overview',
      bullets: [{ text: 'The Act applies' }] }] }, references: [], notes: [] }, newId);
    const prepared = briefEditorDocumentForSave(document);
    expect(prepared.ok).toBe(true);
    if (!prepared.ok) return;
    const operationId = crypto.randomUUID();
    expect(await briefs.create(owner, { operationId, title: 'Policy file', language: 'en', document: prepared.document }))
      .toEqual({ id: operationId, outcome: 'created' });
    expect((await briefs.list(owner)).briefs.map(brief => brief.id)).toEqual([operationId]);
    expect((await briefs.list(viewer)).briefs).toEqual([]);

    const finalDocument = validateBriefDocument({ ...prepared.document, blocks: [...prepared.document.blocks,
      { type: 'paragraph', id: crypto.randomUUID(), content: [{ type: 'text', text: 'Final text.' }] }] });
    await briefs.save(owner, { briefId: operationId, expectedVersion: 1, status: 'final', operationId: crypto.randomUUID(),
      expectedFingerprint: await briefDocumentFingerprint(finalDocument, { title: 'Policy file', language: 'en' }),
      document: finalDocument });
    expect((await briefs.list(viewer)).briefs.map(brief => ({ id: brief.id, status: brief.status })))
      .toEqual([{ id: operationId, status: 'final' }]);
    expect((await briefs.read(viewer, operationId)).version.document).toEqual(finalDocument);
  });
});
