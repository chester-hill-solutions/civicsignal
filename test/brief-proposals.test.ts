import { describe, expect, it } from 'vitest';
import {
  applyBriefProposal, briefProposalFromSkeleton, briefProposalPreservesCitations,
  briefProposalRequestFingerprint, briefProposalSelectionFingerprint, deterministicCitationCandidates,
  parseBriefProposal, type BriefProposalOutput,
} from '../src/web/brief-proposals';
import { validateBriefDocument, type BriefDocument } from '../src/web/brief-document';
import type { BriefPromptReference } from '../src/web/brief-prompts';

const id = (n: number) => '00000000-0000-4000-8000-' + String(n).padStart(12, '0');

const statute: BriefPromptReference = {
  sourceKey: [false, 'act-1', 'en'], citation: 'Housing Act, s. 4',
  sourceUrl: 'https://laws-lois.justice.gc.ca/eng/acts/H-1/section-4.html', language: 'en', origin: 'official', gazette: false,
};
const gazette: BriefPromptReference = {
  sourceKey: [true, 'gaz-1', 'fr'], citation: 'Avis de la Gazette du Canada',
  sourceUrl: 'https://gazette.gc.ca/rp-pr/p2/2026/2026-11-18/html/sor-fra.html', language: 'fr', origin: 'official', gazette: true,
};
const references = [statute, gazette];
const snapshot = (reference: BriefPromptReference) => ({ citation: reference.citation, sourceUrl: reference.sourceUrl,
  language: reference.language, origin: reference.origin });

function documentOf(blocks: unknown[]): BriefDocument {
  return validateBriefDocument({ schemaVersion: 1, blocks });
}

function citedParagraph(blockId: number, citationId: number, reference = statute): unknown {
  return { type: 'paragraph', id: id(blockId), content: [
    { type: 'text', text: 'Cited sentence. ' },
    { type: 'citation', id: id(citationId), sourceKey: reference.sourceKey, snapshot: snapshot(reference) },
  ] };
}

const plainDocument = documentOf([
  { type: 'paragraph', id: id(1), content: [{ type: 'text', text: 'The Act requires publication.' }] },
  citedParagraph(2, 3),
]);

function parseDraft(text: string, document = plainDocument, refs = references) {
  return parseBriefProposal({ mode: 'draft', result: text, document, references: refs });
}

describe('brief proposal parsing', () => {
  it('drops an invented citation key and never fabricates a source', () => {
    const output = parseDraft(JSON.stringify({ blocks: [{ type: 'paragraph', runs: [
      { text: 'A claim. ' }, { citation: 99 },
    ] }] }));
    expect(output).toEqual({ mode: 'draft', blocks: [{ type: 'paragraph', id: expect.any(String),
      content: [{ type: 'unverified', id: expect.any(String), text: 'A claim. ' }] }] });
  });

  it('keeps a citation that resolves in the selection by number or by key', () => {
    const output = parseDraft(JSON.stringify({ blocks: [{ type: 'bullet', runs: [
      { text: 'By number. ' }, { citation: 1 }, { text: 'By key. ' }, { citation: JSON.stringify(statute.sourceKey) },
    ] }] }));
    expect(output?.mode).toBe('draft');
    if (output?.mode !== 'draft') return;
    expect(output.blocks[0].content.map(run => run.type)).toEqual(['text', 'citation', 'text', 'citation']);
  });

  it('turns every uncited body claim into an explicit unverified run', () => {
    const output = parseDraft(JSON.stringify({ blocks: [{ type: 'paragraph', runs: [
      { text: 'Supported. ' }, { citation: 1 }, { text: 'Also unsupported.' },
    ] }] }));
    if (output?.mode !== 'draft') throw new Error('expected a draft');
    const runs = output.blocks[0].content;
    expect(runs[0]).toEqual({ type: 'text', text: 'Supported. ' });
    expect(runs[2]).toEqual({ type: 'unverified', id: expect.any(String), text: 'Also unsupported.' });
  });

  it('keeps an explicit unverified marker and never makes a heading unverified', () => {
    const output = parseDraft(JSON.stringify({ blocks: [
      { type: 'heading', level: 2, text: 'Overview' },
      { type: 'paragraph', runs: [{ unverified: 'Unresolved claim.' }] },
    ] }));
    if (output?.mode !== 'draft') throw new Error('expected a draft');
    expect(output.blocks[0]).toMatchObject({ type: 'heading', level: 2, content: [{ type: 'text', text: 'Overview' }] });
    expect(output.blocks[1].content).toEqual([{ type: 'unverified', id: expect.any(String), text: 'Unresolved claim.' }]);
  });

  it('never accepts a note block from the model', () => {
    const output = parseDraft(JSON.stringify({ blocks: [
      { type: 'note', text: 'Model-authored note.' }, { type: 'paragraph', runs: [{ text: 'Body. ' }, { citation: 1 }] },
    ] }));
    if (output?.mode !== 'draft') throw new Error('expected a draft');
    expect(output.blocks.map(block => block.type)).toEqual(['paragraph']);
  });

  it('bounds block count and text lengths', () => {
    const blocks = Array.from({ length: 60 }, () => ({ type: 'paragraph', runs: [{ text: 'x'.repeat(2000) }, { citation: 1 }] }));
    const output = parseDraft(JSON.stringify({ blocks }));
    if (output?.mode !== 'draft') throw new Error('expected a draft');
    expect(output.blocks).toHaveLength(40);
    const text = output.blocks[0].content[0];
    expect(text.type === 'text' && text.text).toHaveLength(600);
  });

  it('rejects a rewrite whole when it drops a citation of the original', () => {
    const original = documentOf([citedParagraph(2, 3)]);
    const dropped = parseBriefProposal({ mode: 'rewrite', result: JSON.stringify({ blocks: [
      { type: 'paragraph', runs: [{ text: 'Rewritten without the source.' }] },
    ] }), references, document: original });
    expect(dropped).toBeNull();
    const kept = parseBriefProposal({ mode: 'rewrite', result: JSON.stringify({ blocks: [
      { type: 'paragraph', runs: [{ text: 'Rewritten. ' }, { citation: 1 }] },
    ] }), references, document: original });
    expect(kept).toEqual({ mode: 'rewrite', blocks: [{ type: 'paragraph', id: expect.any(String),
      content: [{ type: 'text', text: 'Rewritten. ' }, expect.objectContaining({ type: 'citation', sourceKey: statute.sourceKey })] }],
    rangeBlockIds: [id(2)], citationsKept: 1, citationsTotal: 1 });
  });

  it('lets a rewrite add a citation only from the selection', () => {
    const original = documentOf([citedParagraph(2, 3)]);
    const extra = parseBriefProposal({ mode: 'rewrite', result: JSON.stringify({ blocks: [
      { type: 'paragraph', runs: [{ text: 'Kept. ' }, { citation: 1 }, { text: 'Extra. ' }, { citation: 2 }] },
    ] }), references, document: original });
    expect(extra?.mode).toBe('rewrite');
    if (extra?.mode !== 'rewrite') return;
    expect(extra.blocks[0].content.filter(run => run.type === 'citation')).toHaveLength(2);
    const invented = parseBriefProposal({ mode: 'rewrite', result: JSON.stringify({ blocks: [
      { type: 'paragraph', runs: [{ text: 'Kept. ' }, { citation: 1 }, { text: 'Extra. ' }, { citation: 9 }] },
    ] }), references, document: original });
    if (invented?.mode !== 'rewrite') throw new Error('expected a rewrite');
    expect(invented.blocks[0].content.filter(run => run.type === 'citation')).toHaveLength(1);
  });

  it('returns sections as bounded, de-duplicated headings with no body or citations', () => {
    const text = JSON.stringify({ headings: [' One ', 'One', '', 'Two', ...Array.from({ length: 10 }, (_, index) => `H${index}`)] });
    const output = parseBriefProposal({ mode: 'sections', result: text, references, document: plainDocument });
    expect(output?.mode).toBe('sections');
    if (output?.mode !== 'sections') return;
    expect(output.headings.map(heading => heading.text)).toEqual(['One', 'Two', 'H0', 'H1', 'H2', 'H3', 'H4', 'H5']);
    expect(output.headings[0].id).toEqual(expect.any(String));
  });

  it('suggests citation candidates only for uncited paragraph blocks and only from the selection', () => {
    const text = JSON.stringify({ candidates: [
      { block: id(1), citations: [1, 2, 9, 1] },
      { block: id(2), citations: [1] },
      { block: 'not-a-block', citations: [1] },
    ] });
    const output = parseBriefProposal({ mode: 'citations', result: text, references, document: plainDocument });
    expect(output?.mode).toBe('citations');
    if (output?.mode !== 'citations') return;
    expect(output.candidates.map(candidate => ({ blockId: candidate.blockId, sourceKey: candidate.sourceKey })))
      .toEqual([{ blockId: id(1), sourceKey: statute.sourceKey }, { blockId: id(1), sourceKey: gazette.sourceKey }]);
  });

  it('returns null for malformed or non-JSON output instead of throwing', () => {
    expect(parseDraft('not json at all')).toBeNull();
    expect(parseDraft(JSON.stringify({ blocks: [{ type: 'paragraph', runs: [] }] }))).toBeNull();
    expect(parseDraft(JSON.stringify({ nope: true }))).toBeNull();
    expect(parseBriefProposal({ mode: 'rewrite', result: 'no json', references, document: plainDocument })).toBeNull();
  });

  it('computes the citation-preservation rule from the canonical key text', () => {
    const original = documentOf([citedParagraph(2, 3), citedParagraph(4, 5, gazette)]);
    expect(briefProposalPreservesCitations(original, original.blocks)).toBe(true);
    expect(briefProposalPreservesCitations(original, [original.blocks[0]])).toBe(false);
  });

  it('fingerprints the selection and the request deterministically', async () => {
    const selection = { sourceKeys: ['b', 'a'], noteIds: ['n2', 'n1'], checkKeys: ['c'], inputFingerprint: 'f'.repeat(64) };
    const first = await briefProposalSelectionFingerprint(selection);
    expect(first).toMatch(/^[a-f0-9]{64}$/u);
    expect(await briefProposalSelectionFingerprint({ ...selection, sourceKeys: ['a', 'b'], noteIds: ['n1', 'n2'] })).toBe(first);
    expect(await briefProposalSelectionFingerprint({ ...selection, inputFingerprint: 'e'.repeat(64) })).not.toBe(first);
    const request = { operationId: id(1), mode: 'draft' as const, inputVersion: 1, selectionFingerprint: first };
    expect(await briefProposalRequestFingerprint(request)).toBe(await briefProposalRequestFingerprint(request));
    expect(await briefProposalRequestFingerprint({ ...request, mode: 'sections' }))
      .not.toBe(await briefProposalRequestFingerprint(request));
    expect(await briefProposalRequestFingerprint({ ...request, inputVersion: 2 }))
      .not.toBe(await briefProposalRequestFingerprint(request));
  });
});

describe('applying a proposal to editor state', () => {
  it('appends only accepted draft blocks', () => {
    const output: BriefProposalOutput = { mode: 'draft', blocks: [
      { type: 'paragraph', id: id(10), content: [{ type: 'text', text: 'First.' }] },
      { type: 'paragraph', id: id(11), content: [{ type: 'text', text: 'Second.' }] },
    ] };
    const merged = applyBriefProposal(plainDocument, output, [id(11)]);
    expect(merged?.blocks.map(block => block.id)).toEqual([id(1), id(2), id(11)]);
    // An empty accepted list means accept all.
    expect(applyBriefProposal(plainDocument, output, [])?.blocks).toHaveLength(4);
  });

  it('replaces the rewrite range in place', () => {
    const document = documentOf([
      { type: 'paragraph', id: id(1), content: [{ type: 'text', text: 'Before.' }] },
      citedParagraph(2, 3),
      { type: 'paragraph', id: id(4), content: [{ type: 'text', text: 'After.' }] },
    ]);
    const output: BriefProposalOutput = { mode: 'rewrite', rangeBlockIds: [id(2)],
      blocks: [{ type: 'paragraph', id: id(20), content: [{ type: 'text', text: 'Replaced. ' },
        { type: 'citation', id: id(21), sourceKey: statute.sourceKey, snapshot: snapshot(statute) }] }],
      citationsKept: 1, citationsTotal: 1 };
    expect(applyBriefProposal(document, output, [])?.blocks.map(block => block.id)).toEqual([id(1), id(20), id(4)]);
    // A selection that matches no proposed block is a no-op, never a silent delete.
    expect(applyBriefProposal(document, output, [id(21)])?.blocks.map(block => block.id)).toEqual([id(1), id(2), id(4)]);
  });

  it('appends an accepted section heading', () => {
    const output: BriefProposalOutput = { mode: 'sections', headings: [{ id: id(30), text: 'Background' }] };
    const merged = applyBriefProposal(plainDocument, output, []);
    expect(merged?.blocks.at(-1)).toMatchObject({ type: 'heading', level: 2, content: [{ type: 'text', text: 'Background' }] });
  });

  it('appends accepted citation candidates to their paragraph', () => {
    const output: BriefProposalOutput = { mode: 'citations', candidates: [
      { id: id(40), blockId: id(1), sourceKey: statute.sourceKey, snapshot: snapshot(statute) },
      { id: id(41), blockId: id(1), sourceKey: gazette.sourceKey, snapshot: snapshot(gazette) },
    ] };
    const merged = applyBriefProposal(plainDocument, output, [id(40)]);
    expect(merged?.blocks[0].content.map(run => run.type)).toEqual(['text', 'citation']);
    expect(applyBriefProposal(plainDocument, output, [])?.blocks[0].content.map(run => run.type))
      .toEqual(['text', 'citation', 'citation']);
  });

  it('returns null when the merge would be invalid', () => {
    const output: BriefProposalOutput = { mode: 'draft', blocks: [
      { type: 'paragraph', id: id(1), content: [{ type: 'text', text: 'Duplicate block id.' }] },
    ] };
    expect(applyBriefProposal(plainDocument, output, [])).toBeNull();
  });
});

describe('deterministic proposal fallbacks', () => {
  it('groups sources under headings and marks note material unverified', () => {
    const skeleton = { sections: [
      { heading: 'Legislation and sources', bullets: [{ text: statute.citation, sourceKey: JSON.stringify(statute.sourceKey) }] },
      { heading: 'Staff notes', bullets: [{ text: 'Check the dates.' }] },
    ] };
    const output = briefProposalFromSkeleton('draft', skeleton, references);
    if (output.mode !== 'draft') throw new Error('expected a draft');
    expect(output.blocks.map(block => block.type)).toEqual(['heading', 'bullet', 'heading', 'bullet']);
    expect(output.blocks[1].content.map(run => run.type)).toEqual(['text', 'citation']);
    expect(output.blocks[3].content).toEqual([{ type: 'unverified', id: expect.any(String), text: 'Check the dates.' }]);
    const sections = briefProposalFromSkeleton('sections', skeleton, references);
    expect(sections.mode === 'sections' && sections.headings.map(heading => heading.text))
      .toEqual(['Legislation and sources', 'Staff notes']);
  });

  it('lists the deterministic candidate set for every uncited paragraph', () => {
    const output = deterministicCitationCandidates(plainDocument, references);
    if (output.mode !== 'citations') throw new Error('expected candidates');
    expect(output.candidates.map(candidate => candidate.blockId)).toEqual([id(1), id(1)]);
    expect(output.candidates.map(candidate => candidate.sourceKey)).toEqual([statute.sourceKey, gazette.sourceKey]);
  });
});