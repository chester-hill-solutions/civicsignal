import { describe, expect, it } from 'vitest';
import type { BriefCitationResolution } from '../src/web/brief-citation';
import type { BriefBlock, BriefDocument, BriefInline } from '../src/web/brief-document';
import { validateBriefDocument } from '../src/web/brief-document';
import {
  addBriefBlock, addBriefNote, briefCitationNumbers, briefEditorDocumentForSave, briefEditorReducer,
  briefEditorStatuses, briefFinalBlockers,
  briefProposalAccess, briefProposalRemainingIds, briefProposalSelection, briefProposalSelectionMax,
  briefProposalStale, canAcceptAllProposal,
  canSaveBrief, canSaveBriefFinal, changeBriefBlockType, citationFromCheck, citationFromSource,
  initialBriefEditorState, insertBriefCitation, lastTextTarget, moveBriefBlock, removeBriefBlock,
  removeBriefCitation, unverifiedCount, type BriefEditorEvent, type BriefEditorProposal,
  type BriefEditorState,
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
    const ai = briefEditorReducer(drafting, { type: 'proposal-started', mode: 'draft', operationId: crypto.randomUUID() });
    seen.add(ai.status);
    const back = briefEditorReducer(ai, { type: 'proposal-failed', reason: 'unavailable' });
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

describe('brief final-save guard', () => {
  const sourceKey = (source: number) => `[false,"source-${source}","en"]`;

  function resolution(...entries: [number, 'ok' | 'drift' | 'broken'][]): BriefCitationResolution {
    const references = entries.map(([source, status]) => ({
      key: sourceKey(source), sourceKey: [false, `source-${source}`, 'en'] as [boolean, string, 'en'],
      number: source, status, display: null, checkKeys: [],
    }));
    return { references, byKey: new Map(references.map(reference => [reference.key, reference])), checks: [] };
  }

  function citationRun(inlineId: number, source: number): Extract<BriefInline, { type: 'citation' }> {
    return { type: 'citation', id: id(inlineId), sourceKey: [false, `source-${source}`, 'en'],
      snapshot: { citation: `Source ${source}`, sourceUrl: `https://example.test/source/${source}`,
        language: 'en', origin: 'official' } };
  }

  function citedDocument(): BriefDocument {
    return document([{ type: 'paragraph', id: id(1), content: [
      { type: 'text', text: 'Claim ' }, citationRun(5, 1), citationRun(6, 2),
    ] }]);
  }

  it('is clean when every citation resolves and no marker remains', () => {
    expect(briefFinalBlockers(citedDocument(), resolution([1, 'ok'], [2, 'drift']))).toEqual([]);
    // An unresolved key is not called broken: the server re-resolves at save.
    expect(briefFinalBlockers(citedDocument(), null)).toEqual([]);
  });

  it('lists a broken citation and an unverified marker', () => {
    expect(briefFinalBlockers(citedDocument(), resolution([1, 'ok'], [2, 'broken']))).toEqual(['broken-citation']);
    const marked = document([{ type: 'paragraph', id: id(1), content: [
      { type: 'text', text: 'Claim ' }, citationRun(5, 1), { type: 'unverified', id: id(7), text: 'No source.' },
    ] }]);
    expect(briefFinalBlockers(marked, resolution([1, 'broken']))).toEqual(['broken-citation', 'unverified']);
    expect(briefFinalBlockers(marked, resolution([1, 'ok']))).toEqual(['unverified']);
  });

  it('feeds the streamed resolution into state and gates the final save', () => {
    const drafting = briefEditorReducer(state(citedDocument()),
      { type: 'text-changed', blockId: id(1), runIndex: 0, text: 'Edited.' });
    expect(canSaveBriefFinal(drafting)).toBe(true);
    const resolved = briefEditorReducer(drafting,
      { type: 'citations-resolved', resolution: resolution([1, 'ok'], [2, 'broken']) });
    expect(resolved.citationResolution).not.toBeNull();
    expect(canSaveBriefFinal(resolved)).toBe(false);
    expect(canSaveBrief(resolved)).toBe(true);
  });

  it('drops a stale resolution when the winning version is reloaded', () => {
    const resolved = briefEditorReducer(state(), { type: 'citations-resolved', resolution: resolution() });
    const reloaded = briefEditorReducer(resolved,
      { type: 'reloaded', document: twoBlocks(), version: 9, status: 'draft', savedAt: 1 });
    expect(reloaded.citationResolution).toBeNull();
  });

  it('keeps a broken reference’s number stable and continues after it', () => {
    const numbers = briefCitationNumbers(citedDocument(), resolution([1, 'ok'], [2, 'broken']));
    expect(numbers.get(sourceKey(1))).toBe(1);
    expect(numbers.get(sourceKey(2))).toBe(2);
    // A citation inserted after resolution continues the sequence; the
    // broken entry keeps the number it was rendered with.
    const extended = insertBriefCitation(citedDocument(), citationRun(7, 3),
      { blockId: id(1), runIndex: 0, caret: 0 });
    const later = briefCitationNumbers(extended, resolution([1, 'ok'], [2, 'broken']));
    expect(later.get(sourceKey(1))).toBe(1);
    expect(later.get(sourceKey(2))).toBe(2);
    expect(later.get(sourceKey(3))).toBe(3);
  });

  it('maps a refused final save back to drafting without losing the text', () => {
    const drafting = briefEditorReducer(state(citedDocument()),
      { type: 'text-changed', blockId: id(1), runIndex: 0, text: 'Edited.' });
    const operationId = crypto.randomUUID();
    const saving = briefEditorReducer(drafting, { type: 'save-started', operationId, version: 2,
      saveStatus: 'final', documentJson: JSON.stringify(drafting.document) });
    const blocked = briefEditorReducer(saving, { type: 'save-blocked', operationId });
    expect(blocked).toMatchObject({ status: 'drafting', pending: null, dirty: true,
      announcement: { kind: 'final-blocked' } });
    expect(blocked.document).toEqual(drafting.document);
    expect(briefEditorReducer(saving, { type: 'save-blocked', operationId: 'other' })).toBe(saving);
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


describe('brief proposal selection', () => {
  const rail = {
    evidence: [{ sourceId: 'statutes-canada:act-1', language: 'en' as const },
      { sourceId: 'statutes-canada:act-1', language: 'en' as const }],
    gazette: [{ sourceId: 'gaz-1', language: 'fr' as const, gazette: { part: 'II' } }],
    checks: [{ id: id(77), lastCheck: { checkedAt: '2026-12-03T18:00:05Z' } }],
    notes: [{ id: id(12) }, { id: id(12) }],
  };

  it('builds canonical keys from every rail record and collapses duplicates', () => {
    const selection = briefProposalSelection(rail);
    expect(selection.sourceKeys).toEqual([
      JSON.stringify([false, 'statutes-canada:act-1', 'en']),
      JSON.stringify([true, 'gaz-1', 'fr']),
    ]);
    expect(selection.checkKeys).toEqual([JSON.stringify([id(77), '2026-12-03T18:00:05Z'])]);
    expect(selection.noteIds).toEqual([id(12)]);
  });

  it('is empty when the rail is unresolved or failed', () => {
    expect(briefProposalSelection(null)).toEqual({ sourceKeys: [], noteIds: [], checkKeys: [] });
  });

  it('truncates to the repository bounds in rail order', () => {
    const many = {
      evidence: Array.from({ length: 30 }, (_, index) => ({ sourceId: `act-${index}`, language: 'en' as const })),
      gazette: [],
      checks: Array.from({ length: 12 }, (_, index) => ({ id: id(100 + index), lastCheck: { checkedAt: '2026-12-03T18:00:05Z' } })),
      notes: Array.from({ length: 25 }, (_, index) => ({ id: id(200 + index) })),
    };
    const selection = briefProposalSelection(many);
    expect(selection.sourceKeys).toHaveLength(briefProposalSelectionMax.sources);
    expect(selection.checkKeys).toHaveLength(briefProposalSelectionMax.checks);
    expect(selection.noteIds).toHaveLength(briefProposalSelectionMax.notes);
    expect(selection.sourceKeys[0]).toBe(JSON.stringify([false, 'act-0', 'en']));
  });
});

describe('brief proposal review', () => {
  const citationSnapshot = { citation: 'Test Act, s. 1',
    sourceUrl: 'https://laws-lois.justice.gc.ca/eng/acts/T-1/section-1.html',
    language: 'en' as const, origin: 'official' as const };

  function proposedBlocks(ids: number[]): BriefBlock[] {
    return ids.map((blockId, index) => ({
      type: 'paragraph' as const, id: id(blockId),
      content: [
        { type: 'text' as const, text: `Proposed claim ${index + 1}. ` },
        { type: 'citation' as const, id: id(blockId + 100), sourceKey: [false, 'statutes-canada:act-1', 'en'] as [boolean, string, 'en'],
          snapshot: citationSnapshot },
      ],
    }));
  }

  function proposal(overrides: Partial<BriefEditorProposal> = {}): BriefEditorProposal {
    return { id: id(50), mode: 'draft', operationId: crypto.randomUUID(), inputVersion: 2,
      generationMode: 'ai', output: { mode: 'draft', blocks: proposedBlocks([60]) }, ...overrides };
  }

  function started(documentValue?: BriefDocument, operationId = crypto.randomUUID()) {
    return briefEditorReducer(documentValue ? state(documentValue) : state(),
      { type: 'proposal-started', mode: 'draft', operationId });
  }

  function received(value: BriefEditorProposal, from?: BriefEditorState) {
    // The response is accepted only for the operation still in flight.
    return briefEditorReducer(from ?? started(undefined, value.operationId),
      { type: 'proposal-received', proposal: value });
  }

  it('enters aiRunning and the response returns to the prior content status', () => {
    const operationId = crypto.randomUUID();
    const pending = started(undefined, operationId);
    expect(pending.status).toBe('aiRunning');
    expect(pending.proposal).toMatchObject({ phase: 'pending', mode: 'draft', operationId });
    const ready = received(proposal({ operationId }), pending);
    expect(ready.status).toBe('saved');
    expect(ready.proposal).toMatchObject({ phase: 'review', proposal: { id: id(50) }, acceptedIds: [], rejectedIds: [] });
    expect(ready.announcement).toEqual({ kind: 'proposal-ready', mode: 'draft' });
  });

  it('returns to drafting when the document was dirty before the request', () => {
    const drafting = briefEditorReducer(state(),
      { type: 'text-changed', blockId: id(1), runIndex: 0, text: 'Edited.' });
    const operationId = crypto.randomUUID();
    const pending = briefEditorReducer(drafting, { type: 'proposal-started', mode: 'draft', operationId });
    expect(received(proposal({ operationId }), pending).status).toBe('drafting');
  });

  it('ignores a response for another operation id and restores status on failure', () => {
    const pending = started();
    expect(briefEditorReducer(pending, { type: 'proposal-received',
      proposal: proposal({ operationId: crypto.randomUUID() }) })).toBe(pending);
    const failed = briefEditorReducer(pending, { type: 'proposal-failed', reason: 'quota' });
    expect(failed.status).toBe('saved');
    expect(failed.proposalAccess).toBe('quota');
    expect(failed.proposal).toMatchObject({ phase: 'failed', failure: 'quota' });
    const locked = briefEditorReducer(started(), { type: 'proposal-failed', reason: 'locked' });
    expect(locked.proposalAccess).toBe('locked');
  });

  it('refuses to start over a locked gate, a conflict or a save in flight', () => {
    const locked = initialBriefEditorState({ currentVersion: 2, status: 'draft', updatedAt: 1_000,
      document: document(), proposalAccess: 'locked' });
    const start = { type: 'proposal-started', mode: 'draft', operationId: crypto.randomUUID() } as const;
    expect(briefEditorReducer(locked, start)).toBe(locked);
    const operationId = crypto.randomUUID();
    const saving = briefEditorReducer(state(), { type: 'save-started', operationId, version: 2,
      saveStatus: 'draft', documentJson: JSON.stringify(state().document) });
    expect(briefEditorReducer(saving, start)).toBe(saving);
  });

  it('maps the gate denial to locked or quota without any budget amount', () => {
    expect(briefProposalAccess(true, null)).toBe('allowed');
    expect(briefProposalAccess(false, 'quota_exhausted')).toBe('quota');
    expect(briefProposalAccess(false, 'plan_upgrade_required')).toBe('locked');
    expect(briefProposalAccess(false, 'feature_unavailable')).toBe('locked');
  });

  it('accepts draft blocks into editor state only: dirty, no save pending', () => {
    const ready = received(proposal());
    const accepted = briefEditorReducer(ready, { type: 'proposal-block-accepted', blockIds: [id(60)] });
    expect(accepted.document.blocks.map(block => block.id)).toEqual([id(1), id(60)]);
    expect(accepted).toMatchObject({ status: 'drafting', dirty: true, pending: null });
    expect(accepted.proposal.acceptedIds).toEqual([id(60)]);
    expect(briefProposalRemainingIds(accepted)).toEqual([]);
    // A second accept of the same part is a no-op, never a duplicate block.
    expect(briefEditorReducer(accepted, { type: 'proposal-block-accepted', blockIds: [id(60)] })).toBe(accepted);
  });

  it('accepts one section heading and one citation candidate', () => {
    const sections = received(proposal({ mode: 'sections',
      output: { mode: 'sections', headings: [{ id: id(70), text: 'Overview' }] } }));
    const withHeading = briefEditorReducer(sections, { type: 'proposal-block-accepted', blockIds: [id(70)] });
    expect(withHeading.document.blocks.at(-1)).toMatchObject({ type: 'heading', content: [{ type: 'text', text: 'Overview' }] });

    const citationOperationId = crypto.randomUUID();
    const candidates = received(proposal({ mode: 'citations', operationId: citationOperationId,
      output: { mode: 'citations', candidates: [{ id: id(80), blockId: id(2),
        sourceKey: [false, 'statutes-canada:act-1', 'en'], snapshot: citationSnapshot }] } }),
    started(twoBlocks(), citationOperationId));
    const withCitation = briefEditorReducer(candidates, { type: 'proposal-block-accepted', blockIds: [id(80)] });
    expect(withCitation.document.blocks[1]?.content.some(run => run.type === 'citation')).toBe(true);
  });

  it('accepts a rewrite only as a whole', () => {
    const rewriteOperationId = crypto.randomUUID();
    const ready = received(proposal({ mode: 'rewrite', operationId: rewriteOperationId,
      output: { mode: 'rewrite', blocks: proposedBlocks([60, 62]), rangeBlockIds: [id(2)],
        citationsKept: 0, citationsTotal: 0 } }), started(twoBlocks(), rewriteOperationId));
    expect(briefEditorReducer(ready, { type: 'proposal-block-accepted', blockIds: [id(60)] })).toBe(ready);
    const applied = briefEditorReducer(ready, { type: 'proposal-block-accepted', blockIds: [id(60), id(62)] });
    expect(applied.document.blocks.map(block => block.id)).toEqual([id(1), id(60), id(62)]);
  });

  it('blocks accept-all until every block is cited or explicitly unverified', () => {
    const cited = received(proposal());
    expect(canAcceptAllProposal(cited)).toBe(true);
    const uncited = received(proposal({ output: { mode: 'draft', blocks: [
      { type: 'paragraph', id: id(90), content: [{ type: 'text', text: 'No source.' }] },
    ] } }));
    expect(canAcceptAllProposal(uncited)).toBe(false);
    const marked = received(proposal({ output: { mode: 'draft', blocks: [
      { type: 'paragraph', id: id(91), content: [{ type: 'unverified', id: id(92), text: 'No source yet.' }] },
    ] } }));
    expect(canAcceptAllProposal(marked)).toBe(true);
  });

  it('becomes stale when the head advances and cannot be applied', () => {
    const ready = received(proposal({ inputVersion: 2 }));
    expect(briefProposalStale(ready)).toBe(false);
    const operationId = crypto.randomUUID();
    const saving = briefEditorReducer(ready, { type: 'save-started', operationId, version: 2,
      saveStatus: 'draft', documentJson: JSON.stringify(ready.document) });
    const saved = briefEditorReducer(saving, { type: 'save-succeeded', operationId, version: 3, savedAt: 2_000 });
    expect(briefProposalStale(saved)).toBe(true);
    expect(briefEditorReducer(saved, { type: 'proposal-block-accepted', blockIds: [id(60)] })).toBe(saved);
  });

  it('records rejections and announces a recorded decision', () => {
    const ready = received(proposal({ output: { mode: 'draft', blocks: proposedBlocks([60, 62]) } }));
    const marked = briefEditorReducer(ready, { type: 'proposal-block-rejected', blockIds: [id(60)] });
    expect(marked.proposal.rejectedIds).toEqual([id(60)]);
    expect(marked.announcement).toEqual({ kind: 'proposal-ready', mode: 'draft' });
    const recorded = briefEditorReducer(marked, { type: 'proposal-block-rejected', blockIds: [id(60)], recorded: true });
    expect(recorded.announcement).toEqual({ kind: 'proposal-rejected' });
    expect(recorded.document).toEqual(ready.document);
    // A recorded rejection decides the proposal: no later accept can change it.
    expect(recorded.proposal.decided).toBe(true);
    expect(canAcceptAllProposal(recorded)).toBe(false);
    expect(briefEditorReducer(recorded, { type: 'proposal-block-accepted', blockIds: [id(62)] })).toBe(recorded);
  });

  it('dismisses a proposal and restores the content status', () => {
    const pending = started();
    const dismissed = briefEditorReducer(pending, { type: 'proposal-dismissed' });
    expect(dismissed.status).toBe('saved');
    expect(dismissed.proposal.phase).toBe('idle');
  });

  it('stores the generation mode so the panel can label a deterministic fallback', () => {
    const ready = received(proposal({ generationMode: 'deterministic' }));
    expect(ready.proposal.proposal?.generationMode).toBe('deterministic');
  });
});
