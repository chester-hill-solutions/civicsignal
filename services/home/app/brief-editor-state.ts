import {
  briefCheckKey, briefKeyText, briefSourceKey, numberBriefCitations, parseBriefKey,
  type BriefCheckIdentity, type BriefCitationResolution, type BriefCitationSnapshot, type BriefLanguage,
  type BriefSourceIdentity,
} from '../../../src/web/brief-citation';
import {
  briefDocumentMaxCitationsPerBlock, briefDocumentMaxRuns, briefDocumentSchema, normalizeBriefDocument,
  type BriefBlock, type BriefDocument, type BriefInline,
} from '../../../src/web/brief-document';
import { applyBriefProposal, briefProposalPreservesCitations, type BriefProposalOutput } from '../../../src/web/brief-proposals';
import { briefPromptMaxNotes, briefPromptMaxSources, type BriefProposalMode } from '../../../src/web/brief-prompts';
import type { CompletedProvisionCheck } from '../../../src/web/policy-watch';

/**
 * The editor's pure state: document operations, the five-state machine,
 * the save bookkeeping and the S3 proposal review. No React, no copy, no
 * I/O - the route component dispatches events and renders; this module
 * decides. A proposal is never applied to a stored version here: accepting
 * blocks merges them into editor state and the author still saves.
 *
 * Five states (design 2.5):
 * - empty: no text and no citation in the document;
 * - drafting: local edits exist (a save in flight is `pending`, not a state);
 * - aiRunning: a proposal request is in flight; proposal-started enters it and
 *   proposal-received / proposal-failed return to the prior content status;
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
  | { kind: 'final-blocked' }
  | { kind: 'conflict' }
  | { kind: 'save-failed' }
  | { kind: 'copied' }
  | { kind: 'reloaded'; version: number }
  | { kind: 'proposal-ready'; mode: BriefProposalMode }
  | { kind: 'proposal-failed' }
  | { kind: 'proposal-accepted'; count: number }
  | { kind: 'proposal-rejected' }
  | { kind: 'proposal-dismissed' };

/**
 * What the workspace may do with proposals. 'locked' is a plan/feature
 * denial, 'quota' is the metered budget denial: the amount lives in the
 * deployment's gate configuration, never in this code or its copy.
 */
export type BriefProposalAccess = 'allowed' | 'locked' | 'quota';

/** The validated proposal the panel reviews; ids and keys come from the owner modules. */
export type BriefEditorProposal = {
  id: string;
  mode: BriefProposalMode;
  operationId: string;
  /** The brief version the proposal was made from; stale when it differs from baseVersion. */
  inputVersion: number;
  generationMode: 'ai' | 'deterministic';
  output: BriefProposalOutput;
};

export type BriefProposalFailure = 'quota' | 'locked' | 'unavailable' | 'invalid' | 'conflict';

/**
 * One review session. `blockId` in the events below is any reviewable part of
 * the proposal: a drafted/rewritten block, a section heading or a citation
 * candidate - the id comes from the proposal output, never from the DOM.
 */
export type BriefEditorProposalState = {
  phase: 'idle' | 'pending' | 'review' | 'failed';
  mode: BriefProposalMode | null;
  /** The operation id of the request or decision this session belongs to. */
  operationId: string | null;
  proposal: BriefEditorProposal | null;
  acceptedIds: string[];
  rejectedIds: string[];
  failure: BriefProposalFailure | null;
  /** A rejection was recorded: the proposal is decided and accept is closed. */
  decided: boolean;
};

export function emptyBriefProposalState(): BriefEditorProposalState {
  return { phase: 'idle', mode: null, operationId: null, proposal: null,
    acceptedIds: [], rejectedIds: [], failure: null, decided: false };
}

export type BriefEditorTextTarget = { blockId: string; runIndex: number; caret: number };

export type BriefEditorState = {
  status: BriefEditorStatus;
  document: BriefDocument;
  baseVersion: number;
  dirty: boolean;
  lastSaved: { version: number; status: 'draft' | 'final'; savedAt: number } | null;
  pending: { operationId: string; version: number; saveStatus: 'draft' | 'final'; documentJson: string } | null;
  conflict: { remoteVersion: number | null } | null;
  /** The streamed citation resolution; null until the deferred loader read settles. */
  citationResolution: BriefCitationResolution | null;
  announcement: BriefEditorAnnouncement | null;
  /** The workspace's proposal gate, carried so the panel renders one state object. */
  proposalAccess: BriefProposalAccess;
  proposal: BriefEditorProposalState;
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
  | { type: 'save-blocked'; operationId: string }
  | { type: 'reloaded'; document: BriefDocument; version: number; status: 'draft' | 'final'; savedAt: number }
  | { type: 'citations-resolved'; resolution: BriefCitationResolution }
  | { type: 'conflict-copied' }
  | { type: 'proposal-started'; mode: BriefProposalMode; operationId: string }
  | { type: 'proposal-received'; proposal: BriefEditorProposal }
  | { type: 'proposal-failed'; reason: BriefProposalFailure; operationId?: string }
  | { type: 'proposal-block-accepted'; blockIds: string[] }
  | { type: 'proposal-block-rejected'; blockIds: string[]; recorded?: boolean }
  | { type: 'proposal-dismissed' };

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

/** The two reasons a final save is refused: a broken citation, or an unresolved marker (D12). */
export type BriefFinalBlocker = 'broken-citation' | 'unverified';

/**
 * The final-save guard's reasons, read from the same resolution the reference
 * list renders: a citation is broken when its resolved entry is broken, and
 * any unverified marker blocks (D12). A key the resolution has not seen yet is
 * not called broken - the server re-resolves at save and its refusal is the
 * authority. Drafts are never blocked.
 */
export function briefFinalBlockers(document: BriefDocument, resolution: BriefCitationResolution | null): BriefFinalBlocker[] {
  const blockers: BriefFinalBlocker[] = [];
  const broken = document.blocks.some(block => block.content.some(run =>
    run.type === 'citation' && resolution?.byKey.get(briefKeyText(run.sourceKey))?.status === 'broken'));
  if (broken) blockers.push('broken-citation');
  if (unverifiedCount(document) > 0) blockers.push('unverified');
  return blockers;
}

/**
 * Numbers for chips and the reference list. Once resolved, the resolution's
 * numbers are the render truth - a status change never renumbers a reference,
 * so a broken entry keeps its number - and keys added after resolution
 * continue after the last number in document order.
 */
export function briefCitationNumbers(document: BriefDocument, resolution: BriefCitationResolution | null): ReadonlyMap<string, number> {
  const documentNumbers = numberBriefCitations(briefEditorCitationKeys(document));
  if (!resolution) return documentNumbers;
  const numbers = new Map<string, number>();
  let last = 0;
  for (const reference of resolution.references) {
    numbers.set(reference.key, reference.number);
    last = Math.max(last, reference.number);
  }
  for (const key of documentNumbers.keys()) if (!numbers.has(key)) numbers.set(key, ++last);
  return numbers;
}

/**
 * The proposal gate as one value: allowed, plan-locked, or out of budget.
 * Only the denial state is read; the budget amount belongs to the gate
 * configuration (D8), never to this module or its copy.
 */
export function briefProposalAccess(allowed: boolean, denial: string | null | undefined): BriefProposalAccess {
  if (allowed) return 'allowed';
  return denial === 'quota_exhausted' ? 'quota' : 'locked';
}

/** The selection a generate request may carry. */
export type BriefProposalSelection = { sourceKeys: string[]; noteIds: string[]; checkKeys: string[] };

/**
 * The repository bounds one selection to 24 sources, 20 notes and 10 checks
 * (design 3.1.5 and 7.7, generateBriefProposalInput). The source and note
 * bounds are the prompt owner's constants; the check bound has no other owner.
 */
export const briefProposalSelectionMax = {
  sources: briefPromptMaxSources, notes: briefPromptMaxNotes, checks: 10,
} as const;

/**
 * Every record the source rail shows, as canonical selection keys. Keys are
 * built only by brief-citation.ts; duplicates collapse and the repository's
 * bounds truncate in rail order, so a large file still yields a valid request.
 * An unresolved or failed rail is an empty selection, never an error: the
 * proposal then works from the document's existing citations.
 */
export function briefProposalSelection(rail: {
  evidence: readonly BriefSourceIdentity[];
  gazette: readonly BriefSourceIdentity[];
  checks: readonly BriefCheckIdentity[];
  notes: readonly { id: string }[];
} | null): BriefProposalSelection {
  if (!rail) return { sourceKeys: [], noteIds: [], checkKeys: [] };
  const sourceKeys = [...new Set([...rail.evidence, ...rail.gazette].map(source => briefSourceKey(source)))];
  const checkKeys = [...new Set(rail.checks.map(check => briefCheckKey(check)))];
  const noteIds = [...new Set(rail.notes.map(note => note.id))];
  return {
    sourceKeys: sourceKeys.slice(0, briefProposalSelectionMax.sources),
    noteIds: noteIds.slice(0, briefProposalSelectionMax.notes),
    checkKeys: checkKeys.slice(0, briefProposalSelectionMax.checks),
  };
}

/** The review-invalidation rule: a proposal bound to an older version cannot be applied. */
export function briefProposalStale(state: BriefEditorState): boolean {
  return state.proposal.proposal !== null && state.proposal.proposal.inputVersion !== state.baseVersion;
}

/** Every reviewable part id of an output, in review order. */
export function briefProposalPartIds(output: BriefProposalOutput): string[] {
  if (output.mode === 'sections') return output.headings.map(heading => heading.id);
  if (output.mode === 'citations') return output.candidates.map(candidate => candidate.id);
  return output.blocks.map(block => block.id);
}

/** Parts not yet accepted or rejected in this session. */
export function briefProposalRemainingIds(state: BriefEditorState): string[] {
  const proposal = state.proposal.proposal;
  if (!proposal) return [];
  const settled = new Set([...state.proposal.acceptedIds, ...state.proposal.rejectedIds]);
  return briefProposalPartIds(proposal.output).filter(id => !settled.has(id));
}

/**
 * A proposed block may be accepted in bulk when it is fully cited or
 * explicitly marked unverified. Headings are not factual claims; a text run
 * followed by a citation run is supported; an unverified run is the author's
 * explicit marker.
 */
export function briefProposalBlockCited(block: BriefBlock): boolean {
  if (block.type === 'heading') return true;
  if (block.content.some(run => run.type === 'unverified')) return true;
  return block.content.every((run, index) => run.type !== 'text' || run.text.trim() === ''
    || block.content[index + 1]?.type === 'citation');
}

/**
 * The accept-all gate (design 3.3): every remaining block cited or explicitly
 * unverified, and for a rewrite the citation-preservation rule the parser and
 * the save path also enforce. The same body runs again when the author saves.
 */
export function canAcceptAllProposal(state: BriefEditorState): boolean {
  const review = state.proposal;
  const proposal = review.proposal;
  if (!proposal || review.phase !== 'review' || review.decided || briefProposalStale(state)) return false;
  if (state.proposalAccess !== 'allowed') return false;
  if (briefProposalRemainingIds(state).length === 0) return false;
  const output = proposal.output;
  if (output.mode === 'sections' || output.mode === 'citations') return true;
  if (!output.blocks.every(briefProposalBlockCited)) return false;
  if (output.mode !== 'rewrite') return true;
  // A rewrite replaces its whole range: no partial accept, and the original
  // citations must survive (the rule is owned by brief-proposals.ts).
  if (review.rejectedIds.length > 0) return false;
  const range = new Set(output.rangeBlockIds);
  const blocks = state.document.blocks.filter(block => range.has(block.id));
  if (blocks.length !== range.size) return false;
  return briefProposalPreservesCitations({ blocks }, output.blocks);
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
  updatedAt: number; document: BriefDocument; proposalAccess?: BriefProposalAccess }): BriefEditorState {
  return {
    status: hasBriefContent(input.document) ? 'saved' : 'empty',
    document: input.document,
    baseVersion: input.currentVersion,
    dirty: false,
    lastSaved: { version: input.currentVersion, status: input.status, savedAt: input.updatedAt },
    pending: null,
    conflict: null,
    citationResolution: null,
    announcement: null,
    proposalAccess: input.proposalAccess ?? 'allowed',
    proposal: emptyBriefProposalState(),
  };
}

/** A save is possible only from drafting with no save already in flight. */
export function canSaveBrief(state: BriefEditorState): boolean {
  return state.status === 'drafting' && state.pending === null;
}

/** D12: a final is blocked while a citation is broken or an unverified marker remains. */
export function canSaveBriefFinal(state: BriefEditorState): boolean {
  return canSaveBrief(state) && briefFinalBlockers(state.document, state.citationResolution).length === 0;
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
  'save-started' | 'save-succeeded' | 'save-conflicted' | 'save-failed' | 'save-blocked' }>;
type BriefEditorSessionEvent = Extract<BriefEditorEvent, { type:
  'reloaded' | 'citations-resolved' | 'conflict-copied' }>;
type BriefEditorProposalEvent = Extract<BriefEditorEvent, { type:
  'proposal-started' | 'proposal-received' | 'proposal-failed' | 'proposal-block-accepted'
  | 'proposal-block-rejected' | 'proposal-dismissed' }>;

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
    case 'save-blocked':
      if (state.pending?.operationId !== event.operationId) return state;
      return { ...state, pending: null, status: hasBriefContent(state.document) ? 'drafting' : 'empty',
        announcement: { kind: 'final-blocked' } };
  }
}

function sessionEvent(state: BriefEditorState, event: BriefEditorSessionEvent): BriefEditorState {
  if (event.type === 'citations-resolved') return { ...state, citationResolution: event.resolution };
  if (event.type === 'conflict-copied') {
    return { ...state, conflict: null, status: hasBriefContent(state.document) ? 'drafting' : 'empty',
      announcement: { kind: 'copied' } };
  }
  return { ...state, document: event.document, baseVersion: event.version, dirty: false, pending: null,
    conflict: null, citationResolution: null, status: hasBriefContent(event.document) ? 'saved' : 'empty',
    lastSaved: { version: event.version, status: event.status, savedAt: event.savedAt },
    announcement: { kind: 'reloaded', version: event.version } };
}

/** The status the document had before a proposal request took over the surface. */
function contentStatus(state: BriefEditorState): BriefEditorStatus {
  if (state.dirty) return hasBriefContent(state.document) ? 'drafting' : 'empty';
  return hasBriefContent(state.document) ? 'saved' : 'empty';
}

function startProposal(state: BriefEditorState,
  event: Extract<BriefEditorProposalEvent, { type: 'proposal-started' }>): BriefEditorState {
  // One surface at a time: no start over a conflict, a save in flight or a locked gate.
  if (state.status === 'conflict' || state.pending !== null || state.proposalAccess !== 'allowed') return state;
  return { ...state, status: 'aiRunning', announcement: null,
    proposal: { phase: 'pending', mode: event.mode, operationId: event.operationId,
      proposal: null, acceptedIds: [], rejectedIds: [], failure: null, decided: false } };
}

function receiveProposal(state: BriefEditorState,
  event: Extract<BriefEditorProposalEvent, { type: 'proposal-received' }>): BriefEditorState {
  // A response is applied only to the request still in flight (replay-safe).
  if (state.proposal.phase !== 'pending' || state.proposal.operationId !== event.proposal.operationId) return state;
  const status = state.status === 'aiRunning' ? contentStatus(state) : state.status;
  return { ...state, status,
    announcement: { kind: 'proposal-ready', mode: event.proposal.mode },
    proposal: { phase: 'review', mode: event.proposal.mode, operationId: event.proposal.operationId,
      proposal: event.proposal, acceptedIds: [], rejectedIds: [], failure: null, decided: false } };
}

function failProposal(state: BriefEditorState,
  event: Extract<BriefEditorProposalEvent, { type: 'proposal-failed' }>): BriefEditorState {
  if (event.operationId !== undefined && state.proposal.operationId !== null
    && event.operationId !== state.proposal.operationId) return state;
  const status = state.status === 'aiRunning' ? contentStatus(state) : state.status;
  const access = event.reason === 'quota' ? 'quota' : event.reason === 'locked' ? 'locked' : state.proposalAccess;
  // A decision failure keeps the review open; a generation failure has nothing to review.
  const phase = state.proposal.proposal ? 'review' : 'failed';
  return { ...state, status, proposalAccess: access, announcement: { kind: 'proposal-failed' },
    proposal: { ...state.proposal, phase, failure: event.reason } };
}

/**
 * Accepts proposal parts into EDITOR STATE ONLY. The merge itself is
 * applyBriefProposal (the owner of the rule), and this function has no I/O:
 * the author still has to save the resulting document.
 */
function acceptProposalBlocks(state: BriefEditorState, blockIds: string[]): BriefEditorState {
  const review = state.proposal;
  const proposal = review.proposal;
  if (!proposal || review.phase !== 'review' || review.decided
    || briefProposalStale(state) || state.status === 'conflict') return state;
  const remaining = new Set(briefProposalRemainingIds(state));
  const ids = [...new Set(blockIds.length > 0 ? blockIds : [...remaining])].filter(id => remaining.has(id));
  if (ids.length === 0) return state;
  // A rewrite replaces its whole range; accepting a subset would drop blocks.
  if (proposal.output.mode === 'rewrite' && ids.length !== proposal.output.blocks.length) return state;
  const document = applyBriefProposal(state.document, proposal.output, ids);
  if (!document || document === state.document) return state;
  // The merge goes through the same edit transition as a typed change: the
  // document is dirty and no save is started.
  return { ...edit(state, () => document),
    announcement: { kind: 'proposal-accepted', count: ids.length },
    proposal: { ...review,
      acceptedIds: [...new Set([...review.acceptedIds, ...ids])],
      rejectedIds: review.rejectedIds.filter(id => !ids.includes(id)) } };
}

function rejectProposalBlocks(state: BriefEditorState, blockIds: string[], recorded: boolean): BriefEditorState {
  const review = state.proposal;
  if (!review.proposal || review.phase !== 'review' || briefProposalStale(state)) return state;
  return { ...state,
    announcement: recorded ? { kind: 'proposal-rejected' } : state.announcement,
    proposal: { ...review, decided: review.decided || recorded,
      rejectedIds: [...new Set([...review.rejectedIds, ...blockIds])],
      acceptedIds: review.acceptedIds.filter(id => !blockIds.includes(id)) } };
}

function dismissProposal(state: BriefEditorState): BriefEditorState {
  if (state.proposal.phase === 'idle') return state;
  const status = state.status === 'aiRunning' ? contentStatus(state) : state.status;
  return { ...state, status, proposal: emptyBriefProposalState(),
    announcement: { kind: 'proposal-dismissed' } };
}

function proposalEvent(state: BriefEditorState, event: BriefEditorProposalEvent): BriefEditorState {
  switch (event.type) {
    case 'proposal-started': return startProposal(state, event);
    case 'proposal-received': return receiveProposal(state, event);
    case 'proposal-failed': return failProposal(state, event);
    case 'proposal-block-accepted': return acceptProposalBlocks(state, event.blockIds);
    case 'proposal-block-rejected': return rejectProposalBlocks(state, event.blockIds, event.recorded === true);
    case 'proposal-dismissed': return dismissProposal(state);
  }
}

/**
 * The one entry point: dispatches to the group reducer that owns the event.
 * Each group keeps its own switch, so no single function carries the whole
 * machine and every addition lands in one group.
 */
export function briefEditorReducer(state: BriefEditorState, event: BriefEditorEvent): BriefEditorState {
  if (eventIs<BriefEditorSaveEvent>(SAVE_EVENTS, event)) return saveEvent(state, event);
  if (eventIs<BriefEditorSessionEvent>(SESSION_EVENTS, event)) return sessionEvent(state, event);
  if (eventIs<BriefEditorProposalEvent>(PROPOSAL_EVENTS, event)) return proposalEvent(state, event);
  if (eventIs<BriefEditorEditEvent>(EDIT_EVENTS, event)) return editEvent(state, event);
  return state;
}

const EDIT_EVENTS: readonly BriefEditorEvent['type'][] = ['text-changed', 'block-added', 'block-removed',
  'block-moved', 'block-type-changed', 'citation-inserted', 'citation-removed', 'note-added'];
const SAVE_EVENTS: readonly BriefEditorEvent['type'][] = ['save-started', 'save-succeeded', 'save-conflicted',
  'save-failed', 'save-blocked'];
const SESSION_EVENTS: readonly BriefEditorEvent['type'][] = ['reloaded', 'citations-resolved', 'conflict-copied'];
const PROPOSAL_EVENTS: readonly BriefEditorEvent['type'][] = ['proposal-started', 'proposal-received',
  'proposal-failed', 'proposal-block-accepted', 'proposal-block-rejected', 'proposal-dismissed'];
