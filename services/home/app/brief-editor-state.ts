import {
  briefCheckKey, briefKeyText, briefSourceKey, parseBriefKey, type BriefCitationSnapshot,
  type BriefLanguage,
} from '../../../src/web/brief-citation';
import {
  briefDocumentMaxCitationsPerBlock, briefDocumentMaxRuns, briefDocumentSchema, normalizeBriefDocument,
  type BriefBlock, type BriefDocument, type BriefInline,
} from '../../../src/web/brief-document';
import type { CompletedProvisionCheck } from '../../../src/web/policy-watch';

/**
 * The editor's pure state: document operations, the five-state machine and
 * the save bookkeeping. No React, no copy, no I/O - the route component
 * dispatches events and renders; this module decides.
 *
 * Five states (design 2.5, as scoped by the S2 brief):
 * - empty: no text and no citation in the document;
 * - drafting: local edits exist (a save in flight is `pending`, not a state);
 * - aiRunning: reserved for S3; reachable only by the ai-started event, which
 *   no S2 component dispatches;
 * - saved: clean after load or save;
 * - conflict: a save returned 409; the local document is kept untouched.
 *
 * Error is not a sixth state: a failed save returns to drafting with a
 * save-failed announcement, and the text stays in the document.
 */

export const briefEditorStatuses = ['empty', 'drafting', 'aiRunning', 'saved', 'conflict'] as const;
export type BriefEditorStatus = typeof briefEditorStatuses[number];

export type BriefEditorAnnouncement =
  | { kind: 'saved-draft'; version: number }
  | { kind: 'saved-final'; version: number }
  | { kind: 'conflict' }
  | { kind: 'save-failed' }
  | { kind: 'copied' }
  | { kind: 'reloaded'; version: number };

export type BriefEditorTextTarget = { blockId: string; runIndex: number; caret: number };

export type BriefEditorState = {
  status: BriefEditorStatus;
  document: BriefDocument;
  baseVersion: number;
  dirty: boolean;
  lastSaved: { version: number; status: 'draft' | 'final'; savedAt: number } | null;
  pending: { operationId: string; version: number; saveStatus: 'draft' | 'final'; documentJson: string } | null;
  conflict: { remoteVersion: number | null } | null;
  announcement: BriefEditorAnnouncement | null;
};

export type BriefEditorEvent =
  | { type: 'text-changed'; blockId: string; runIndex: number; text: string }
  | { type: 'block-added'; id: string; blockType: BriefBlock['type']; level?: 1 | 2 | 3; afterBlockId?: string }
  | { type: 'block-removed'; blockId: string }
  | { type: 'block-moved'; blockId: string; direction: 'up' | 'down' }
  | { type: 'block-type-changed'; blockId: string; blockType: BriefBlock['type']; level?: 1 | 2 | 3 }
  | { type: 'citation-inserted'; citation: BriefInline; target?: BriefEditorTextTarget }
  | { type: 'citation-removed'; blockId: string; citationId: string }
  | { type: 'note-added'; id: string; noteId: string; author: string | null; text: string }
  | { type: 'save-started'; operationId: string; version: number; saveStatus: 'draft' | 'final'; documentJson: string }
  | { type: 'save-succeeded'; operationId: string; version: number; savedAt: number }
  | { type: 'save-conflicted'; operationId: string; remoteVersion: number | null }
  | { type: 'save-failed'; operationId: string }
  | { type: 'reloaded'; document: BriefDocument; version: number; status: 'draft' | 'final'; savedAt: number }
  | { type: 'conflict-copied' }
  | { type: 'ai-started' }
  | { type: 'ai-finished' }
  | { type: 'ai-failed' };

/** A document counts as content when it has a citation or non-blank text. */
export function hasBriefContent(document: BriefDocument): boolean {
  return document.blocks.some(block => block.content.some(run => run.type === 'citation' || run.text.trim() !== ''));
}

export function unverifiedCount(document: BriefDocument): number {
  return document.blocks.flatMap(block => block.content).filter(run => run.type === 'unverified').length;
}

/** Citation key text in document order, for the canonical numbering function. */
export function briefEditorCitationKeys(document: BriefDocument): string[] {
  return document.blocks.flatMap(block => block.content)
    .flatMap(run => run.type === 'citation' ? [briefKeyText(run.sourceKey)] : []);
}

function emptyBlock(input: { id: string; blockType: BriefBlock['type']; level?: 1 | 2 | 3 }): BriefBlock {
  const content: BriefInline[] = [{ type: 'text', text: '' }];
  if (input.blockType === 'heading') return { type: 'heading', id: input.id, level: input.level ?? 1, content };
  if (input.blockType === 'bullet') return { type: 'bullet', id: input.id, content };
  if (input.blockType === 'note') return { type: 'note', id: input.id, author: null, content };
  return { type: 'paragraph', id: input.id, content };
}

/** Inserts a block after a given block (or at the end). Returns a new document. */
export function addBriefBlock(document: BriefDocument, input: { id: string; blockType: BriefBlock['type']; level?: 1 | 2 | 3; afterBlockId?: string }): BriefDocument {
  const block = emptyBlock(input);
  const index = input.afterBlockId === undefined ? -1 : document.blocks.findIndex(item => item.id === input.afterBlockId);
  const blocks = [...document.blocks];
  blocks.splice(index < 0 ? blocks.length : index + 1, 0, block);
  return { ...document, blocks };
}

export function removeBriefBlock(document: BriefDocument, blockId: string): BriefDocument {
  return { ...document, blocks: document.blocks.filter(block => block.id !== blockId) };
}

/** Swaps a block with its neighbour; the ends are no-ops, never a wrap-around. */
export function moveBriefBlock(document: BriefDocument, blockId: string, direction: 'up' | 'down'): BriefDocument {
  const index = document.blocks.findIndex(block => block.id === blockId);
  const target = direction === 'up' ? index - 1 : index + 1;
  if (index < 0 || target < 0 || target >= document.blocks.length) return document;
  const blocks = [...document.blocks];
  [blocks[index], blocks[target]] = [blocks[target] as BriefBlock, blocks[index] as BriefBlock];
  return { ...document, blocks };
}

/** Changes a block's type in place (same id, same content). */
export function changeBriefBlockType(document: BriefDocument, blockId: string, blockType: BriefBlock['type'], level: 1 | 2 | 3 = 1): BriefDocument {
  return { ...document, blocks: document.blocks.map(block => {
    if (block.id !== blockId) return block;
    switch (blockType) {
      case 'heading': return { type: 'heading', id: block.id, level, content: block.content };
      case 'bullet': return { type: 'bullet', id: block.id, content: block.content };
      case 'note': return { type: 'note', id: block.id, author: null, content: block.content };
      default: return { type: 'paragraph', id: block.id, content: block.content };
    }
  }) };
}

function citationCount(block: BriefBlock): number {
  return block.content.filter(run => run.type === 'citation').length;
}

/** The last text run in the document, the default target when nothing is focused. */
export function lastTextTarget(document: BriefDocument): BriefEditorTextTarget | null {
  for (const block of [...document.blocks].reverse()) {
    for (const [runIndex, run] of [...block.content.entries()].reverse()) {
      if (run.type === 'text') return { blockId: block.id, runIndex, caret: run.text.length };
    }
  }
  return null;
}

/**
 * Splits the target text run at the caret and inserts the citation between
 * the halves. Refuses (returns the document unchanged) when the block is at
 * its run or citation bound, so the editor never builds a document the save
 * path must reject for a reason the author cannot see.
 */
export function insertBriefCitation(document: BriefDocument, citation: BriefInline, target?: BriefEditorTextTarget): BriefDocument {
  const resolved = target ?? lastTextTarget(document);
  if (!resolved) return document;
  const block = document.blocks.find(item => item.id === resolved.blockId);
  if (!block || block.content.length >= briefDocumentMaxRuns || citationCount(block) >= briefDocumentMaxCitationsPerBlock) return document;
  const run = block.content[resolved.runIndex];
  if (!run) return document;
  const blocks = document.blocks.map(item => {
    if (item.id !== block.id) return item;
    const content = [...item.content];
    if (run.type !== 'text') { content.splice(resolved.runIndex + 1, 0, citation); return { ...item, content }; }
    const caret = Math.max(0, Math.min(resolved.caret, run.text.length));
    const before = run.text.slice(0, caret);
    const after = run.text.slice(caret);
    content.splice(resolved.runIndex, 1,
      ...(before ? [{ type: 'text' as const, text: before }] : []),
      citation,
      ...(after ? [{ type: 'text' as const, text: after }] : []));
    return { ...item, content };
  });
  return { ...document, blocks };
}

/** Removes a citation; a block left empty keeps one empty text run so it stays editable. */
export function removeBriefCitation(document: BriefDocument, blockId: string, citationId: string): BriefDocument {
  return { ...document, blocks: document.blocks.map(block => {
    if (block.id !== blockId) return block;
    const content = block.content.filter(run => !(run.type === 'citation' && run.id === citationId));
    return { ...block, content: content.length ? content : [{ type: 'text', text: '' }] };
  }) };
}

/** A note block copied from a shared note, with noteId kept for provenance (D9). */
export function addBriefNote(document: BriefDocument, input: { id: string; noteId: string; author: string | null; text: string }): BriefDocument {
  return { ...document, blocks: [...document.blocks, { type: 'note', id: input.id, noteId: input.noteId,
    author: input.author, content: [{ type: 'text', text: input.text.slice(0, 4000) || ' ' }] }] };
}

/** A citation node for a saved source (evidence or Gazette), built through the canonical key module. */
export function citationFromSource(source: { sourceId: string; language: BriefLanguage; citation: string;
  sourceUrl: string; observedAt?: string }, id: string): BriefInline | null {
  const key = parseBriefKey(briefSourceKey(source));
  if (key?.kind !== 'source') return null;
  const snapshot: BriefCitationSnapshot = { citation: source.citation, sourceUrl: source.sourceUrl,
    language: source.language, origin: 'official', ...(source.observedAt ? { observedAt: source.observedAt } : {}) };
  return { type: 'citation', id, sourceKey: key.sourceKey, snapshot };
}

/** A citation node for a completed provision check: the evidence key plus the check key. */
export function citationFromCheck(check: CompletedProvisionCheck, id: string): BriefInline | null {
  const source = parseBriefKey(briefSourceKey({ sourceId: check.sourceId, language: check.language }));
  const checked = parseBriefKey(briefCheckKey(check));
  if (source?.kind !== 'source' || checked?.kind !== 'check') return null;
  return { type: 'citation', id, sourceKey: source.sourceKey, checkKey: checked.checkKey,
    snapshot: { citation: check.citation, sourceUrl: check.sourceUrl, language: check.language,
      origin: 'official', observedAt: check.lastCheck.checkedAt } };
}

export type BriefEditorSaveDocument =
  | { ok: true; document: BriefDocument }
  | { ok: false; reason: 'empty' | 'invalid' };

/**
 * The save boundary: drop blocks that only held blank text, normalize (merge
 * adjacent text runs, drop empty ones), then validate with the owner module.
 * Validation is never re-implemented here.
 */
export function briefEditorDocumentForSave(document: BriefDocument): BriefEditorSaveDocument {
  const kept = document.blocks.filter(block => block.content.some(run => run.type !== 'text' || run.text !== ''));
  const parsed = briefDocumentSchema.safeParse(normalizeBriefDocument({ ...document, blocks: kept }));
  if (!parsed.success) return { ok: false, reason: 'invalid' };
  if (parsed.data.blocks.length === 0 || !hasBriefContent(parsed.data)) return { ok: false, reason: 'empty' };
  return { ok: true, document: parsed.data };
}

export function initialBriefEditorState(input: { currentVersion: number; status: 'draft' | 'final';
  updatedAt: number; document: BriefDocument }): BriefEditorState {
  return {
    status: hasBriefContent(input.document) ? 'saved' : 'empty',
    document: input.document,
    baseVersion: input.currentVersion,
    dirty: false,
    lastSaved: { version: input.currentVersion, status: input.status, savedAt: input.updatedAt },
    pending: null,
    conflict: null,
    announcement: null,
  };
}

/** A save is possible only from drafting with no save already in flight. */
export function canSaveBrief(state: BriefEditorState): boolean {
  return state.status === 'drafting' && state.pending === null;
}

/** D12: a final is blocked while unverified markers remain (the full final guard is S4). */
export function canSaveBriefFinal(state: BriefEditorState): boolean {
  return canSaveBrief(state) && unverifiedCount(state.document) === 0;
}

function edit(state: BriefEditorState, update: (document: BriefDocument) => BriefDocument): BriefEditorState {
  const document = update(state.document);
  if (document === state.document) return state;
  const status: BriefEditorStatus = state.status === 'conflict' ? 'conflict'
    : state.status === 'aiRunning' ? 'aiRunning'
      : hasBriefContent(document) ? 'drafting' : 'empty';
  return { ...state, document, status, dirty: true, announcement: null };
}

type BriefEditorEditEvent = Extract<BriefEditorEvent, { type:
  'text-changed' | 'block-added' | 'block-removed' | 'block-moved' | 'block-type-changed'
  | 'citation-inserted' | 'citation-removed' | 'note-added' }>;
type BriefEditorSaveEvent = Extract<BriefEditorEvent, { type:
  'save-started' | 'save-succeeded' | 'save-conflicted' | 'save-failed' }>;
type BriefEditorSessionEvent = Extract<BriefEditorEvent, { type: 'reloaded' | 'conflict-copied' }>;
type BriefEditorAiEvent = Extract<BriefEditorEvent, { type: 'ai-started' | 'ai-finished' | 'ai-failed' }>;

function eventIs<T extends BriefEditorEvent>(types: readonly BriefEditorEvent['type'][], event: BriefEditorEvent): event is T {
  return types.includes(event.type);
}

function editEvent(state: BriefEditorState, event: BriefEditorEditEvent): BriefEditorState {
  switch (event.type) {
    case 'text-changed':
      return edit(state, document => ({ ...document, blocks: document.blocks.map(block => block.id === event.blockId
        ? { ...block, content: block.content.map((run, index) => index === event.runIndex && run.type === 'text' ? { ...run, text: event.text } : run) }
        : block) }));
    case 'block-added': return edit(state, document => addBriefBlock(document, event));
    case 'block-removed': return edit(state, document => removeBriefBlock(document, event.blockId));
    case 'block-moved': return edit(state, document => moveBriefBlock(document, event.blockId, event.direction));
    case 'block-type-changed': return edit(state, document => changeBriefBlockType(document, event.blockId, event.blockType, event.level));
    case 'citation-inserted': return edit(state, document => insertBriefCitation(document, event.citation, event.target));
    case 'citation-removed': return edit(state, document => removeBriefCitation(document, event.blockId, event.citationId));
    case 'note-added': return edit(state, document => addBriefNote(document, event));
  }
}

function startSave(state: BriefEditorState, event: Extract<BriefEditorSaveEvent, { type: 'save-started' }>): BriefEditorState {
  if (state.status === 'conflict') return state;
  return { ...state, pending: { operationId: event.operationId, version: event.version,
    saveStatus: event.saveStatus, documentJson: event.documentJson }, announcement: null };
}

function finishSave(state: BriefEditorState, event: Extract<BriefEditorSaveEvent, { type: 'save-succeeded' }>): BriefEditorState {
  const pending = state.pending;
  if (pending?.operationId !== event.operationId) return state;
  const stillDirty = JSON.stringify(state.document) !== pending.documentJson;
  const announcement: BriefEditorAnnouncement = pending.saveStatus === 'final'
    ? { kind: 'saved-final', version: event.version } : { kind: 'saved-draft', version: event.version };
  return { ...state, pending: null, conflict: null, baseVersion: event.version, dirty: stillDirty,
    status: stillDirty ? (hasBriefContent(state.document) ? 'drafting' : 'empty') : 'saved',
    lastSaved: { version: event.version, status: pending.saveStatus, savedAt: event.savedAt },
    announcement: stillDirty ? null : announcement };
}

function saveEvent(state: BriefEditorState, event: BriefEditorSaveEvent): BriefEditorState {
  switch (event.type) {
    case 'save-started': return startSave(state, event);
    case 'save-succeeded': return finishSave(state, event);
    case 'save-conflicted':
      if (state.pending?.operationId !== event.operationId) return state;
      return { ...state, pending: null, status: 'conflict', conflict: { remoteVersion: event.remoteVersion },
        announcement: { kind: 'conflict' } };
    case 'save-failed':
      if (state.pending?.operationId !== event.operationId) return state;
      return { ...state, pending: null, status: hasBriefContent(state.document) ? 'drafting' : 'empty',
        announcement: { kind: 'save-failed' } };
  }
}

function sessionEvent(state: BriefEditorState, event: BriefEditorSessionEvent): BriefEditorState {
  if (event.type === 'conflict-copied') {
    return { ...state, conflict: null, status: hasBriefContent(state.document) ? 'drafting' : 'empty',
      announcement: { kind: 'copied' } };
  }
  return { ...state, document: event.document, baseVersion: event.version, dirty: false, pending: null,
    conflict: null, status: hasBriefContent(event.document) ? 'saved' : 'empty',
    lastSaved: { version: event.version, status: event.status, savedAt: event.savedAt },
    announcement: { kind: 'reloaded', version: event.version } };
}

function aiEvent(state: BriefEditorState, event: BriefEditorAiEvent): BriefEditorState {
  if (event.type === 'ai-started') return state.status === 'conflict' ? state : { ...state, status: 'aiRunning' };
  if (state.status !== 'aiRunning') return state;
  const status = state.dirty ? (hasBriefContent(state.document) ? 'drafting' : 'empty')
    : hasBriefContent(state.document) ? 'saved' : 'empty';
  return { ...state, status };
}

/**
 * The one entry point: dispatches to the group reducer that owns the event.
 * Each group keeps its own switch, so no single function carries the whole
 * machine and every addition lands in one group.
 */
export function briefEditorReducer(state: BriefEditorState, event: BriefEditorEvent): BriefEditorState {
  if (eventIs<BriefEditorSaveEvent>(SAVE_EVENTS, event)) return saveEvent(state, event);
  if (eventIs<BriefEditorSessionEvent>(SESSION_EVENTS, event)) return sessionEvent(state, event);
  if (eventIs<BriefEditorAiEvent>(AI_EVENTS, event)) return aiEvent(state, event);
  if (eventIs<BriefEditorEditEvent>(EDIT_EVENTS, event)) return editEvent(state, event);
  return state;
}

const EDIT_EVENTS: readonly BriefEditorEvent['type'][] = ['text-changed', 'block-added', 'block-removed',
  'block-moved', 'block-type-changed', 'citation-inserted', 'citation-removed', 'note-added'];
const SAVE_EVENTS: readonly BriefEditorEvent['type'][] = ['save-started', 'save-succeeded', 'save-conflicted', 'save-failed'];
const SESSION_EVENTS: readonly BriefEditorEvent['type'][] = ['reloaded', 'conflict-copied'];
const AI_EVENTS: readonly BriefEditorEvent['type'][] = ['ai-started', 'ai-finished', 'ai-failed'];
