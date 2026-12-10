import { z } from 'zod';
import {
  briefKeyText, briefSourceKeySchema, type BriefCheckKey, type BriefCitationSnapshot, type BriefSourceKey,
} from './brief-citation';
import {
  BRIEF_DOCUMENT_SCHEMA_VERSION, briefDocumentMaxHeadingLength, briefDocumentMaxRuns, validateBriefDocument,
  type BriefBlock, type BriefDocument, type BriefInline,
} from './brief-document';
import { briefProposalModes, type BriefProposalMode, type BriefPromptReference } from './brief-prompts';
import type { BriefSkeleton } from './policy-brief';

/**
 * Validation of untrusted model output for the four brief proposal modes
 * (design 3.1, 3.2, 8.1). The allowlisted shapes below are the only ones the
 * pipeline accepts:
 *
 * - a citation is kept only when it resolves to a source in the author's
 *   current selection; an invented key is dropped, never rewritten;
 * - a rewrite that drops a citation present in the original is rejected whole
 *   (briefProposalPreservesCitations reuses brief-citation.ts, no second map);
 * - body text that is not followed by a resolved citation becomes an explicit
 *   'unverified' inline run, so no uncited assertion survives parsing;
 * - every count and length is bounded.
 *
 * Pure module: no I/O. The repository stores the validated output and the
 * editor applies it to editor state; nothing here writes a document.
 */

export const briefProposalMaxBlocks = 40;
export const briefProposalMaxParagraphChars = 600;
export const briefProposalMaxBulletChars = 300;
export const briefProposalMaxRewriteParagraphChars = 4000;
export const briefProposalMaxHeadings = 8;
export const briefProposalMaxCandidateBlocks = 10;
export const briefProposalMaxCandidatesPerBlock = 3;

export type BriefProposalHeading = { id: string; text: string };
export type BriefProposalCandidate = {
  id: string;
  blockId: string;
  sourceKey: BriefSourceKey;
  checkKey?: BriefCheckKey;
  snapshot: BriefCitationSnapshot;
};
export type BriefProposalOutput =
  | { mode: 'draft'; blocks: BriefBlock[] }
  | { mode: 'rewrite'; blocks: BriefBlock[]; rangeBlockIds: string[]; citationsKept: number; citationsTotal: number }
  | { mode: 'sections'; headings: BriefProposalHeading[] }
  | { mode: 'citations'; candidates: BriefProposalCandidate[] };

/** The text of a runner result, accepting a plain string or the common provider envelopes. */
export function briefProposalAiText(result: unknown): string | null {
  if (typeof result === 'string') return result;
  if (!result || typeof result !== 'object') return null;
  const record = result as Record<string, unknown>;
  if (typeof record.response === 'string') return record.response;
  const choices = record.choices;
  if (Array.isArray(choices) && choices.length > 0) {
    const first = choices[0] as Record<string, unknown>;
    const message = first.message as Record<string, unknown> | undefined;
    if (message && typeof message.content === 'string') return message.content;
    if (typeof first.text === 'string') return first.text;
  }
  return null;
}

const looseRunSchema = z.union([
  z.object({ text: z.string() }),
  z.object({ citation: z.union([z.number(), z.string()]) }),
  z.object({ unverified: z.string() }),
]);
type LooseRun = z.infer<typeof looseRunSchema>;
const looseBlockSchema = z.object({
  type: z.string().optional(),
  level: z.number().optional(),
  text: z.string().optional(),
  runs: z.array(looseRunSchema).optional(),
});
const looseBlocksSchema = z.object({ blocks: z.array(looseBlockSchema).optional() });
const looseHeadingsSchema = z.object({ headings: z.array(z.string()).optional() });
const looseCandidatesSchema = z.object({
  candidates: z.array(z.object({
    block: z.string().optional(),
    citations: z.array(z.union([z.number(), z.string()])).optional(),
  })).optional(),
});

function jsonObject(text: string): unknown {
  const start = text.indexOf('{');
  const end = text.lastIndexOf('}');
  if (start < 0 || end <= start) return null;
  try { return JSON.parse(text.slice(start, end + 1)); } catch { return null; }
}

/** Resolves a model citation (number or canonical key) against the selection only. */
function referenceFor(value: number | string, references: readonly BriefPromptReference[]): BriefPromptReference | undefined {
  if (typeof value === 'number') {
    return Number.isInteger(value) && value >= 1 && value <= references.length ? references[value - 1] : undefined;
  }
  const trimmed = value.trim();
  const numeric = Number(trimmed);
  if (Number.isInteger(numeric) && String(numeric) === trimmed) return referenceFor(numeric, references);
  return references.find(reference => briefKeyText(reference.sourceKey) === trimmed
    || (reference.checkKey !== undefined && briefKeyText(reference.checkKey) === trimmed));
}

function citationRun(reference: BriefPromptReference): BriefInline {
  return {
    type: 'citation', id: crypto.randomUUID(), sourceKey: reference.sourceKey,
    ...(reference.checkKey ? { checkKey: reference.checkKey } : {}),
    snapshot: {
      citation: reference.citation, sourceUrl: reference.sourceUrl, language: reference.language,
      origin: reference.origin, ...(reference.observedAt ? { observedAt: reference.observedAt } : {}),
    },
  };
}

function pushRun(runs: BriefInline[], run: BriefInline): void {
  const previous = runs.at(-1);
  if (run.type === 'text' && previous?.type === 'text') {
    runs[runs.length - 1] = { ...previous, text: previous.text + run.text };
    return;
  }
  runs.push(run);
}

/**
 * Maps model runs to document runs. Text is kept as text only when the next
 * entry is a citation that resolves in the selection; everything else becomes
 * an 'unverified' run. Citation entries that do not resolve are dropped.
 */
function mapRuns(entries: readonly LooseRun[], references: readonly BriefPromptReference[], textCap: number): BriefInline[] {
  const runs: BriefInline[] = [];
  entries.slice(0, briefDocumentMaxRuns).forEach((entry, index) => {
    if ('citation' in entry) {
      const reference = referenceFor(entry.citation, references);
      if (reference) pushRun(runs, citationRun(reference));
      return;
    }
    if ('unverified' in entry) {
      const text = entry.unverified.trim().slice(0, 4000);
      if (text) pushRun(runs, { type: 'unverified', id: crypto.randomUUID(), text });
      return;
    }
    const text = entry.text.slice(0, textCap);
    if (!text.trim()) return;
    const next = entries[index + 1];
    const supported = next !== undefined && 'citation' in next && referenceFor(next.citation, references) !== undefined;
    pushRun(runs, supported
      ? { type: 'text', text }
      : { type: 'unverified', id: crypto.randomUUID(), text: text.slice(0, 4000) });
  });
  return runs;
}

function headingLevel(value: number | undefined): 1 | 2 | 3 {
  return value === 2 || value === 3 ? value : 1;
}

function mapBlocks(raw: readonly z.infer<typeof looseBlockSchema>[], references: readonly BriefPromptReference[],
  mode: 'draft' | 'rewrite'): BriefBlock[] | null {
  const paragraphCap = mode === 'draft' ? briefProposalMaxParagraphChars : briefProposalMaxRewriteParagraphChars;
  const bulletCap = mode === 'draft' ? briefProposalMaxBulletChars : 1000;
  const blocks: BriefBlock[] = [];
  for (const entry of raw.slice(0, briefProposalMaxBlocks)) {
    if (entry.type === 'note') continue;
    if (entry.type === 'heading') {
      const text = (entry.text ?? '').trim().slice(0, briefDocumentMaxHeadingLength);
      if (text) blocks.push({ type: 'heading', level: headingLevel(entry.level), id: crypto.randomUUID(),
        content: [{ type: 'text', text }] });
      continue;
    }
    const type = entry.type === 'bullet' ? 'bullet' : 'paragraph';
    const entries = entry.runs ?? (entry.text ? [{ text: entry.text }] : []);
    const content = mapRuns(entries, references, type === 'bullet' ? bulletCap : paragraphCap);
    if (content.length > 0) blocks.push({ type, id: crypto.randomUUID(), content });
  }
  try {
    return validateBriefDocument({ schemaVersion: BRIEF_DOCUMENT_SCHEMA_VERSION, blocks }).blocks;
  } catch {
    return null;
  }
}

function citationKeys(input: { blocks: readonly BriefBlock[] }): Set<string> {
  const keys = new Set<string>();
  for (const block of input.blocks) {
    for (const run of block.content) {
      if (run.type !== 'citation') continue;
      const parsed = briefSourceKeySchema.safeParse(run.sourceKey);
      if (parsed.success) keys.add(briefKeyText(parsed.data));
    }
  }
  return keys;
}

/**
 * The citation-preservation rule of rewrite, shared by the parser and the
 * save-side accept gate: every source key cited in the original must still be
 * cited in the replacement. Uses the canonical key text from brief-citation.ts.
 */
export function briefProposalPreservesCitations(original: { blocks: readonly BriefBlock[] },
  proposed: readonly BriefBlock[]): boolean {
  const kept = citationKeys({ blocks: proposed });
  return [...citationKeys(original)].every(key => kept.has(key));
}

function parseSections(json: unknown): BriefProposalOutput | null {
  const parsed = looseHeadingsSchema.safeParse(json);
  if (!parsed.success) return null;
  const seen = new Set<string>();
  const headings: BriefProposalHeading[] = [];
  for (const raw of parsed.data.headings ?? []) {
    const text = raw.trim().slice(0, briefDocumentMaxHeadingLength);
    if (!text || seen.has(text)) continue;
    seen.add(text);
    headings.push({ id: crypto.randomUUID(), text });
    if (headings.length === briefProposalMaxHeadings) break;
  }
  return headings.length > 0 ? { mode: 'sections', headings } : null;
}

function parseCandidates(json: unknown, document: BriefDocument,
  references: readonly BriefPromptReference[]): BriefProposalOutput | null {
  const parsed = looseCandidatesSchema.safeParse(json);
  if (!parsed.success) return null;
  const uncited = new Set(document.blocks
    .filter(block => block.type === 'paragraph' && block.content.every(run => run.type !== 'citation'))
    .map(block => block.id));
  const candidates: BriefProposalCandidate[] = [];
  const usedBlocks = new Set<string>();
  for (const entry of parsed.data.candidates ?? []) {
    if (!entry.block || !uncited.has(entry.block) || usedBlocks.has(entry.block)) continue;
    usedBlocks.add(entry.block);
    const usedKeys = new Set<string>();
    for (const value of (entry.citations ?? []).slice(0, briefProposalMaxCandidatesPerBlock)) {
      const reference = referenceFor(value, references);
      if (!reference) continue;
      const key = briefKeyText(reference.sourceKey);
      if (usedKeys.has(key)) continue;
      usedKeys.add(key);
      candidates.push({ id: crypto.randomUUID(), blockId: entry.block, sourceKey: reference.sourceKey,
        ...(reference.checkKey ? { checkKey: reference.checkKey } : {}),
        snapshot: { citation: reference.citation, sourceUrl: reference.sourceUrl, language: reference.language,
          origin: reference.origin, ...(reference.observedAt ? { observedAt: reference.observedAt } : {}) } });
    }
    if (usedBlocks.size === briefProposalMaxCandidateBlocks) break;
  }
  return candidates.length > 0 ? { mode: 'citations', candidates } : null;
}

export type ParseBriefProposalInput = {
  mode: BriefProposalMode;
  result: unknown;
  references: readonly BriefPromptReference[];
  document: BriefDocument;
};

/**
 * The allowlist parser. Returns null when nothing safe survives; the caller
 * then falls back deterministically or reports the mode unavailable. It never
 * throws on model output and never returns a partially applied rewrite.
 */
export function parseBriefProposal({ mode, result, references, document }: ParseBriefProposalInput): BriefProposalOutput | null {
  const text = briefProposalAiText(result);
  if (!text) return null;
  const json = jsonObject(text);
  if (json === null) return null;
  if (mode === 'sections') return parseSections(json);
  if (mode === 'citations') return parseCandidates(json, document, references);
  const parsed = looseBlocksSchema.safeParse(json);
  if (!parsed.success) return null;
  const blocks = mapBlocks(parsed.data.blocks ?? [], references, mode);
  if (!blocks || blocks.length === 0) return null;
  if (mode === 'rewrite') {
    if (!briefProposalPreservesCitations(document, blocks)) return null;
    const original = citationKeys(document);
    const kept = citationKeys({ blocks });
    return { mode: 'rewrite', blocks, rangeBlockIds: document.blocks.map(block => block.id),
      citationsKept: [...original].filter(key => kept.has(key)).length, citationsTotal: original.size };
  }
  return { mode: 'draft', blocks };
}

function headingBlock(text: string): BriefBlock {
  return { type: 'heading', level: 2, id: crypto.randomUUID(), content: [{ type: 'text', text }] };
}

/**
 * Applies accepted proposal parts to a document for EDITOR STATE ONLY: the
 * caller returns the result to the author and never writes it as a version.
 * An empty accepted list means accept all; a selection that matches nothing
 * leaves the document unchanged. Returns null when the merge would be invalid
 * or the rewrite range is not in the document.
 */
export function applyBriefProposal(document: BriefDocument, output: BriefProposalOutput,
  acceptedIds: readonly string[]): BriefDocument | null {
  const accepted = new Set(acceptedIds);
  const keep = (id: string) => accepted.size === 0 || accepted.has(id);
  // A non-empty selection that matches nothing is a no-op, never a silent delete.
  const noMatch = (parts: number) => accepted.size > 0 && parts === 0;
  let blocks: BriefBlock[];
  if (output.mode === 'draft') {
    const parts = output.blocks.filter(block => keep(block.id));
    if (noMatch(parts.length)) return document;
    blocks = [...document.blocks, ...parts];
  } else if (output.mode === 'sections') {
    const parts = output.headings.filter(heading => keep(heading.id));
    if (noMatch(parts.length)) return document;
    blocks = [...document.blocks, ...parts.map(heading => headingBlock(heading.text))];
  } else if (output.mode === 'citations') {
    const byBlock = new Map<string, BriefProposalCandidate[]>();
    let matched = 0;
    for (const candidate of output.candidates) {
      if (!keep(candidate.id)) continue;
      matched += 1;
      byBlock.set(candidate.blockId, [...(byBlock.get(candidate.blockId) ?? []), candidate]);
    }
    if (noMatch(matched)) return document;
    blocks = document.blocks.map(block => {
      const candidates = byBlock.get(block.id);
      // Candidates only ever attach to prose blocks, never a heading or note.
      if (!candidates?.length || block.type === 'heading' || block.type === 'note') return block;
      return { ...block, content: [...block.content, ...candidates.map(candidate => ({
        type: 'citation' as const, id: crypto.randomUUID(), sourceKey: candidate.sourceKey,
        ...(candidate.checkKey ? { checkKey: candidate.checkKey } : {}), snapshot: candidate.snapshot,
      }))] };
    });
  } else {
    const range = new Set(output.rangeBlockIds);
    const first = document.blocks.findIndex(block => range.has(block.id));
    if (first < 0) return null;
    const parts = output.blocks.filter(block => keep(block.id));
    if (noMatch(parts.length)) return document;
    const before = document.blocks.slice(0, first).filter(block => !range.has(block.id));
    const rest = document.blocks.slice(first).filter(block => !range.has(block.id));
    blocks = [...before, ...parts, ...rest];
  }
  try {
    return validateBriefDocument({ schemaVersion: BRIEF_DOCUMENT_SCHEMA_VERSION, blocks });
  } catch {
    return null;
  }
}

/** Deterministic draft/sections output from the grouped skeleton (design 3.2 fallback). */
export function briefProposalFromSkeleton(mode: 'draft' | 'sections', skeleton: BriefSkeleton,
  references: readonly BriefPromptReference[]): BriefProposalOutput {
  if (mode === 'sections') {
    return { mode: 'sections', headings: skeleton.sections.slice(0, briefProposalMaxHeadings)
      .map(section => ({ id: crypto.randomUUID(), text: section.heading.slice(0, briefDocumentMaxHeadingLength) })) };
  }
  const byKey = new Map(references.map(reference => [briefKeyText(reference.sourceKey), reference]));
  const blocks: BriefBlock[] = [];
  for (const section of skeleton.sections.slice(0, briefProposalMaxHeadings)) {
    blocks.push(headingBlock(section.heading.slice(0, briefDocumentMaxHeadingLength)));
    for (const bullet of section.bullets.slice(0, 6)) {
      const reference = bullet.sourceKey ? byKey.get(bullet.sourceKey) : undefined;
      const content: BriefInline[] = [];
      if (reference) {
        content.push({ type: 'text', text: bullet.text.slice(0, briefProposalMaxBulletChars) });
        content.push(citationRun(reference));
      } else {
        content.push({ type: 'unverified', id: crypto.randomUUID(), text: bullet.text.slice(0, 4000) });
      }
      blocks.push({ type: 'bullet', id: crypto.randomUUID(), content });
    }
  }
  try {
    return { mode: 'draft', blocks: validateBriefDocument({ schemaVersion: BRIEF_DOCUMENT_SCHEMA_VERSION, blocks }).blocks };
  } catch {
    return { mode: 'draft', blocks: [] };
  }
}

/** Deterministic candidate list for the citations mode: it works without AI. */
export function deterministicCitationCandidates(document: BriefDocument,
  references: readonly BriefPromptReference[]): BriefProposalOutput {
  const candidates: BriefProposalCandidate[] = [];
  const uncited = document.blocks
    .filter(block => block.type === 'paragraph' && block.content.every(run => run.type !== 'citation'))
    .slice(0, briefProposalMaxCandidateBlocks);
  for (const block of uncited) {
    for (const reference of references.slice(0, briefProposalMaxCandidatesPerBlock)) {
      candidates.push({ id: crypto.randomUUID(), blockId: block.id, sourceKey: reference.sourceKey,
        ...(reference.checkKey ? { checkKey: reference.checkKey } : {}),
        snapshot: { citation: reference.citation, sourceUrl: reference.sourceUrl, language: reference.language,
          origin: reference.origin, ...(reference.observedAt ? { observedAt: reference.observedAt } : {}) } });
    }
  }
  return { mode: 'citations', candidates };
}

async function sha256(value: string): Promise<string> {
  const digest = await crypto.subtle.digest('SHA-256', new TextEncoder().encode(value));
  return Array.from(new Uint8Array(digest), byte => byte.toString(16).padStart(2, '0')).join('');
}

/** SHA-256 of the sorted selection plus the head version fingerprint (design 7.5). */
export function briefProposalSelectionFingerprint(input: {
  sourceKeys: readonly string[];
  noteIds: readonly string[];
  checkKeys: readonly string[];
  inputFingerprint: string;
}): Promise<string> {
  return sha256(JSON.stringify(['brief-proposal-selection', 1, [...input.sourceKeys].sort(),
    [...input.noteIds].sort(), [...input.checkKeys].sort(), input.inputFingerprint]));
}

/** The replay identity of one accept/reject: proposal, decision and the accepted block set. */
export function briefProposalDecisionFingerprint(input: {
  proposalId: string;
  decision: 'accept' | 'reject';
  blockIds: readonly string[];
}): Promise<string> {
  return sha256(JSON.stringify(['brief-proposal-decision', 1, input.proposalId, input.decision,
    [...input.blockIds].sort()]));
}

/** The replay identity of one generate request: operation id, mode, version and selection. */
export function briefProposalRequestFingerprint(input: {
  operationId: string;
  mode: BriefProposalMode;
  inputVersion: number;
  selectionFingerprint: string;
}): Promise<string> {
  return sha256(JSON.stringify(['brief-proposal-request', 1, input.operationId, input.mode,
    input.inputVersion, input.selectionFingerprint]));
}

export const briefProposalModeSchema = z.enum(briefProposalModes);
