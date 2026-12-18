import { briefSourceKey, type BriefLanguage } from '../../../src/web/brief-citation';
import {
  BRIEF_DOCUMENT_SCHEMA_VERSION, briefDocumentMaxBulletLength, briefDocumentMaxHeadingLength,
  type BriefBlock, type BriefDocument, type BriefInline,
} from '../../../src/web/brief-document';
import { citationFromSource } from './brief-editor-state';

/**
 * The one seeding rule for "Start an authored brief" (design S5): the
 * prepare selection becomes version 1 of an authored brief.
 *
 * - the brief title is the first heading (level 1);
 * - each skeleton section is a heading (level 2) followed by one bullet
 *   block per bullet; a bullet whose sourceKey resolves in the selection
 *   carries a citation node after its text, and an unresolved key keeps only
 *   the text (a citation is never invented);
 * - each selected note is a note block with the copied body and its noteId
 *   for provenance (D9);
 * - when the skeleton is empty, one empty paragraph follows the title so the
 *   author lands on a writable block.
 *
 * The empty paragraph is the editor's empty-block convention
 * (brief-editor-state.ts emptyBlock): the stored document schema requires
 * every text run to be non-empty, so briefEditorDocumentForSave drops it
 * before persistence. This module owns the seeding rule; the editor state
 * module owns what may be saved.
 */

export type BriefSeedId = () => string;

export type BriefSeedReference = {
  sourceId: string;
  language: BriefLanguage;
  citation: string;
  sourceUrl: string;
  observedAt?: string;
  gazette?: { observedAt: string };
};

export type BriefSeedNote = { id: string; author: string | null; body: string };

export type BriefSeedInput = {
  title: string;
  skeleton: { sections: readonly { heading: string; bullets: readonly { text: string; sourceKey?: string }[] }[] };
  references: readonly { source: BriefSeedReference }[];
  notes: readonly BriefSeedNote[];
};

function heading(level: 1 | 2 | 3, text: string, newId: BriefSeedId): BriefBlock {
  return { type: 'heading', id: newId(), level,
    content: [{ type: 'text', text: text.slice(0, briefDocumentMaxHeadingLength) }] };
}

function bullet(text: string, citation: BriefInline | null, id: string): BriefBlock {
  const content: BriefInline[] = [{ type: 'text', text: text.slice(0, briefDocumentMaxBulletLength) }];
  if (citation) content.push(citation);
  return { type: 'bullet', id, content };
}

function noteBlock(note: BriefSeedNote, newId: BriefSeedId): BriefBlock | null {
  if (!note.body.trim()) return null;
  return { type: 'note', id: newId(), noteId: note.id, author: note.author,
    content: [{ type: 'text', text: note.body.slice(0, 4000) }] };
}

function sourceCitation(reference: BriefSeedReference, newId: BriefSeedId): BriefInline | null {
  const observedAt = reference.gazette?.observedAt ?? reference.observedAt;
  return citationFromSource({ ...reference, ...(observedAt ? { observedAt } : {}) }, newId());
}

export function seedBriefDocument(input: BriefSeedInput, newId: BriefSeedId = () => crypto.randomUUID()): BriefDocument {
  const sources = new Map(input.references.map(({ source }) => [briefSourceKey(source), source] as const));
  const blocks: BriefBlock[] = [heading(1, input.title, newId)];
  for (const section of input.skeleton.sections) {
    blocks.push(heading(2, section.heading, newId));
    for (const item of section.bullets) {
      const id = newId();
      const source = item.sourceKey === undefined ? undefined : sources.get(item.sourceKey);
      blocks.push(bullet(item.text, source ? sourceCitation(source, newId) : null, id));
    }
  }
  if (input.skeleton.sections.length === 0) {
    blocks.push({ type: 'paragraph', id: newId(), content: [{ type: 'text', text: '' }] });
  }
  for (const note of input.notes) {
    const block = noteBlock(note, newId);
    if (block) blocks.push(block);
  }
  return { schemaVersion: BRIEF_DOCUMENT_SCHEMA_VERSION, blocks };
}
