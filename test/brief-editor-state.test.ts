import { describe, expect, it } from 'vitest';
import type { BriefDocument, BriefInline } from '../src/web/brief-document';
import { validateBriefDocument } from '../src/web/brief-document';
import {
  addBriefBlock, addBriefNote, briefEditorDocumentForSave, briefEditorReducer, briefEditorStatuses,
  canSaveBrief, canSaveBriefFinal, changeBriefBlockType, citationFromCheck, citationFromSource,
  initialBriefEditorState, insertBriefCitation, lastTextTarget, moveBriefBlock, removeBriefBlock,
  removeBriefCitation, unverifiedCount, type BriefEditorEvent, type BriefEditorState,
} from '../services/home/app/brief-editor-state';
import type { CompletedProvisionCheck } from '../src/web/policy-watch';

const id = (index: number) => '00000000-0000-4000-8000-' + String(index).padStart(12, '0');

function document(blocks?: unknown[]): BriefDocument {
  return validateBriefDocument({ schemaVersion: 1, blocks: blocks ?? [
    { type: 'paragraph', id: id(1), content: [{ type: 'text', text: 'First paragraph.' }] },
  ] });
}

function twoBlocks(): BriefDocument {
  return document([
    { type: 'heading', id: id(1), level: 2, content: [{ type: 'text', text: 'Heading' }] },
    { type: 'paragraph', id: id(2), content: [{ type: 'text', text: 'Body' }] },
  ]);
}

function state(documentValue = document()): BriefEditorState {
  return initialBriefEditorState({ currentVersion: 2, status: 'draft', updatedAt: 1_000, document: documentValue });
}

function run(events: BriefEditorEvent[], from = state()): BriefEditorState {
  return events.reduce(briefEditorReducer, from);
}

const evidence = { sourceId: 'statutes-canada:act-1', language: 'en' as const, citation: 'Test Act, s. 1',
  sourceUrl: 'https://laws-lois.justice.gc.ca/eng/acts/T-1/section-1.html', observedAt: '2026-12-01T00:00:00Z' };

function citation(index = 9): Extract<BriefInline, { type: 'citation' }> {
  const value = citationFromSource(evidence, id(index));
  if (!value || value.type !== 'citation') throw new Error('citation fixture did not build');
  return value;
}

const check: CompletedProvisionCheck = {
  id: id(77), sourceId: evidence.sourceId, language: 'en', citation: evidence.citation,
  sourceUrl: evidence.sourceUrl, followedAt: 1_000_000,
  lastCheck: { scope: { sourceId: evidence.sourceId, language: 'en' },
    recordedWindow: { since: '2026-11-26T18:00:00Z', until: '2026-12-03T18:00:00Z' },
    coverage: { status: 'observed-only', revision: 'abcdef1', asOf: '2026-11-16', lastRunAt: '2026-12-01T00:47:45Z' },
    checkedAt: '2026-12-03T18:00:05Z', items: [] },
};

describe('brief editor state machine', () => {
  it('declares exactly the five S2 states and reaches each of them', () => {
    const seen = new Set<string>();
    const initial = state();
    seen.add(initial.status);
    seen.add(state(document([])).status);
    const drafting = briefEditorReducer(initial, { type: 'text-changed', blockId: id(1), runIndex: 0, text: 'Edited.' });
    seen.add(drafting.status);
    const ai = briefEditorReducer(drafting, { type: 'ai-started' });
    seen.add(ai.status);
    const back = briefEditorReducer(ai, { type: 'ai-finished' });
    seen.add(back.status);
    const operationId = crypto.randomUUID();
    const saving = briefEditorReducer(back, { type: 'save-started', operationId, version: 2,
      saveStatus: 'draft', documentJson: JSON.stringify(back.document) });
    const saved = briefEditorReducer(saving, { type: 'save-succeeded', operationId, version: 3, savedAt: 2_000 });
    seen.add(saved.status);
    const conflict = briefEditorReducer(saving, { type: 'save-conflicted', operationId, remoteVersion: 5 });
    seen.add(conflict.status);
    expect([...seen].sort()).toEqual([...briefEditorStatuses].sort());
  });

  it('starts empty without content and saved with content', () => {
    expect(state(document([])).status).toBe('empty');
    expect(state().status).toBe('saved');
    expect(state(document([{ type: 'paragraph', id: id(9), content: [{ type: 'text', text: '   ' }] }])).status).toBe('empty');
  });

  it('saves explicitly: started, succeeded, version moves, dirty clears', () => {
    const drafting = briefEditorReducer(state(), { type: 'text-changed', blockId: id(1), runIndex: 0, text: 'Edited.' });
    expect(canSaveBrief(drafting)).toBe(true);
    const operationId = crypto.randomUUID();
    const saving = briefEditorReducer(drafting, { type: 'save-started', operationId, version: 2,
      saveStatus: 'draft', documentJson: JSON.stringify(drafting.document) });
    expect(canSaveBrief(saving)).toBe(false);
    const saved = briefEditorReducer(saving, { type: 'save-succeeded', operationId, version: 3, savedAt: 2_000 });
    expect(saved).toMatchObject({ status: 'saved', baseVersion: 3, dirty: false, pending: null,
      lastSaved: { version: 3, status: 'draft', savedAt: 2_000 }, announcement: { kind: 'saved-draft', version: 3 } });
    expect(briefEditorReducer(saved, { type: 'save-succeeded', operationId: 'other', version: 9, savedAt: 0 })).toBe(saved);
  });

  it('keeps the text through a conflict, then leaves by copy or reload', () => {
    const drafting = briefEditorReducer(state(), { type: 'text-changed', blockId: id(1), runIndex: 0, text: 'Mine.' });
    const operationId = crypto.randomUUID();
    const saving = briefEditorReducer(drafting, { type: 'save-started', operationId, version: 2,
      saveStatus: 'draft', documentJson: JSON.stringify(drafting.document) });
    const conflict = briefEditorReducer(saving, { type: 'save-conflicted', operationId, remoteVersion: 7 });
    expect(conflict.status).toBe('conflict');
    expect(conflict.document).toEqual(drafting.document);
    expect(conflict.announcement).toEqual({ kind: 'conflict' });
    const copied = briefEditorReducer(conflict, { type: 'conflict-copied' });
    expect(copied).toMatchObject({ status: 'drafting', dirty: true, announcement: { kind: 'copied' } });
    expect(copied.document).toEqual(drafting.document);
    const reloaded = briefEditorReducer(conflict, { type: 'reloaded', document: twoBlocks(), version: 7,
      status: 'draft', savedAt: 3_000 });
    expect(reloaded).toMatchObject({ status: 'saved', baseVersion: 7, conflict: null, dirty: false,
      announcement: { kind: 'reloaded', version: 7 } });
    expect(reloaded.document).toEqual(twoBlocks());
  });

  it('stays drafting when the author edited while the save was in flight', () => {
    const operationId = crypto.randomUUID();
    const drafting = briefEditorReducer(state(), { type: 'text-changed', blockId: id(1), runIndex: 0, text: 'A' });
    const saving = briefEditorReducer(drafting, { type: 'save-started', operationId, version: 2,
      saveStatus: 'draft', documentJson: JSON.stringify(drafting.document) });
    const edited = briefEditorReducer(saving, { type: 'text-changed', blockId: id(1), runIndex: 0, text: 'AB' });
    const late = briefEditorReducer(edited, { type: 'save-succeeded', operationId, version: 3, savedAt: 2_000 });
    expect(late).toMatchObject({ status: 'drafting', dirty: true, baseVersion: 3, pending: null, announcement: null });
  });

  it('returns to drafting with a failure announcement when a save fails', () => {
    const drafting = briefEditorReducer(state(), { type: 'text-changed', blockId: id(1), runIndex: 0, text: 'A' });
    const operationId = crypto.randomUUID();
    const saving = briefEditorReducer(drafting, { type: 'save-started', operationId, version: 2,
      saveStatus: 'final', documentJson: JSON.stringify(drafting.document) });
    const failed = briefEditorReducer(saving, { type: 'save-failed', operationId });
    expect(failed).toMatchObject({ status: 'drafting', pending: null, announcement: { kind: 'save-failed' } });
    expect(failed.document).toEqual(drafting.document);
  });

  it('blocks a final save while an unverified marker remains (D12)', () => {
    const withMarker = document([{ type: 'paragraph', id: id(1), content: [
      { type: 'unverified', id: id(2), text: 'Claim without a source.' },
    ] }]);
    const drafting = briefEditorReducer(state(withMarker), { type: 'text-changed', blockId: id(1), runIndex: 0, text: 'Claim.' });
    expect(unverifiedCount(drafting.document)).toBe(1);
    expect(canSaveBrief(drafting)).toBe(true);
    expect(canSaveBriefFinal(drafting)).toBe(false);
  });
});

describe('brief editor document operations', () => {
  it('adds a block after the given block and at the end by default', () => {
    const after = addBriefBlock(twoBlocks(), { id: id(3), blockType: 'bullet', afterBlockId: id(1) });
    expect(after.blocks.map(block => block.type)).toEqual(['heading', 'bullet', 'paragraph']);
    expect(addBriefBlock(twoBlocks(), { id: id(4), blockType: 'note' }).blocks.map(block => block.type))
      .toEqual(['heading', 'paragraph', 'note']);
  });

  it('moves blocks up and down and treats the ends as no-ops', () => {
    const source = twoBlocks();
    expect(moveBriefBlock(source, id(1), 'up')).toBe(source);
    expect(moveBriefBlock(source, id(2), 'down')).toBe(source);
    expect(moveBriefBlock(source, id(2), 'up').blocks.map(block => block.id)).toEqual([id(2), id(1)]);
    expect(moveBriefBlock(source, id(1), 'down').blocks.map(block => block.id)).toEqual([id(2), id(1)]);
  });

  it('removes a block and changes a block type in place', () => {
    expect(removeBriefBlock(twoBlocks(), id(1)).blocks.map(block => block.id)).toEqual([id(2)]);
    const changed = changeBriefBlockType(twoBlocks(), id(2), 'heading', 3);
    expect(changed.blocks[1]).toMatchObject({ type: 'heading', id: id(2), level: 3,
      content: [{ type: 'text', text: 'Body' }] });
  });

  it('inserts a citation by splitting the focused text run at the caret', () => {
    const inserted = insertBriefCitation(document(), citation(), { blockId: id(1), runIndex: 0, caret: 5 });
    const content = inserted.blocks[0]?.content ?? [];
    expect(content.map(run => run.type)).toEqual(['text', 'citation', 'text']);
    expect(content[0]).toEqual({ type: 'text', text: 'First' });
    expect(content[2]).toEqual({ type: 'text', text: ' paragraph.' });
    expect(insertBriefCitation(document(), citation(), { blockId: id(1), runIndex: 0, caret: 0 }).blocks[0]?.content
      .map(run => run.type)).toEqual(['citation', 'text']);
  });

  it('defaults the citation target to the last text run and never mutates the input', () => {
    const source = twoBlocks();
    const before = JSON.stringify(source);
    expect(lastTextTarget(source)).toEqual({ blockId: id(2), runIndex: 0, caret: 4 });
    const inserted = insertBriefCitation(source, citation());
    expect(JSON.stringify(source)).toBe(before);
    expect(inserted.blocks[1]?.content.map(run => run.type)).toEqual(['text', 'citation']);
  });

  it('removes a citation and keeps the block editable when it becomes empty', () => {
    const inserted = insertBriefCitation(document(), citation(), { blockId: id(1), runIndex: 0, caret: 17 });
    const removed = removeBriefCitation(inserted, id(1), id(9));
    expect(removed.blocks[0]?.content.some(run => run.type === 'citation')).toBe(false);
    const citationOnly = validateBriefDocument({ schemaVersion: 1, blocks: [
      { type: 'paragraph', id: id(1), content: [citation()] },
    ] });
    expect(removeBriefCitation(citationOnly, id(1), id(9)).blocks[0]?.content).toEqual([{ type: 'text', text: '' }]);
  });

  it('builds a check citation through the canonical key module', () => {
    const citation = citationFromCheck(check, id(10));
    expect(citation).toMatchObject({ type: 'citation', checkKey: [id(77), check.lastCheck.checkedAt],
      snapshot: { citation: check.citation, sourceUrl: check.sourceUrl, language: 'en' } });
  });

  it('adds a note block with its note id for provenance', () => {
    const noted = addBriefNote(document(), { id: id(11), noteId: id(12), author: 'Avery', text: 'Shared note text.' });
    expect(noted.blocks.at(-1)).toMatchObject({ type: 'note', noteId: id(12), author: 'Avery',
      content: [{ type: 'text', text: 'Shared note text.' }] });
  });
});

describe('brief editor save boundary', () => {
  it('drops blank blocks and merges adjacent text runs before validating', () => {
    // The local editor may hold empty runs and adjacent halves between saves;
    // the save boundary is what cleans them.
    const raw = { schemaVersion: 1, blocks: [
      { type: 'paragraph', id: id(1), content: [
        { type: 'text', text: 'Keep ' },
        { type: 'text', text: 'these halves.' },
      ] },
      { type: 'paragraph', id: id(2), content: [{ type: 'text', text: '' }] },
    ] } as BriefDocument;
    const prepared = briefEditorDocumentForSave(raw);
    expect(prepared.ok).toBe(true);
    if (!prepared.ok) return;
    expect(prepared.document.blocks).toHaveLength(1);
    expect(prepared.document.blocks[0]?.content).toEqual([{ type: 'text', text: 'Keep these halves.' }]);
  });

  it('refuses a document with no text and no citation', () => {
    expect(briefEditorDocumentForSave(document([]))).toEqual({ ok: false, reason: 'empty' });
    expect(briefEditorDocumentForSave(document([{ type: 'paragraph', id: id(1), content: [{ type: 'text', text: ' ' }] }])))
      .toEqual({ ok: false, reason: 'empty' });
  });

  it('refuses a document the owner schema rejects', () => {
    const tooManyCitations = { schemaVersion: 1, blocks: [{ type: 'paragraph', id: id(1),
      content: Array.from({ length: 21 }, (_, index) => ({ ...citation(), id: id(100 + index) })) }] } as BriefDocument;
    expect(briefEditorDocumentForSave(tooManyCitations)).toEqual({ ok: false, reason: 'invalid' });
  });

  it('accepts a document that is only a citation', () => {
    const prepared = briefEditorDocumentForSave(document([{ type: 'paragraph', id: id(1), content: [citation()] }]));
    expect(prepared.ok).toBe(true);
  });
});

describe('brief editor events stay pure', () => {
  it('does not change the state object it is given', () => {
    const source = state();
    const before = JSON.stringify(source);
    run([{ type: 'text-changed', blockId: id(1), runIndex: 0, text: 'Changed.' },
      { type: 'block-added', id: id(3), blockType: 'bullet' },
      { type: 'block-moved', blockId: id(3), direction: 'up' }], source);
    expect(JSON.stringify(source)).toBe(before);
  });
});
