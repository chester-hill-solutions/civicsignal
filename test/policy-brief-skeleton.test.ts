import { describe, expect, it } from 'vitest';
import { buildBriefSkeletonPrompt, deterministicBriefSkeleton, generateBriefSkeleton,
  parseBriefSkeletonOutput, type BriefSkeletonReference } from '../src/web/policy-brief-skeleton.server';

const statuteKey = JSON.stringify([false, 'act-1', 'en']);
const gazetteKey = JSON.stringify([true, 'gaz-1', 'en']);
const statute: BriefSkeletonReference = { sourceKey: statuteKey, number: 1,
  citation: 'Canada Health Act, s. 8', sourceUrl: 'https://laws-lois.justice.gc.ca/eng/acts/C-6/section-8.html', gazette: false };
const gazette: BriefSkeletonReference = { sourceKey: gazetteKey, number: 2,
  citation: 'Regulations amending the Cosmetic Regulations', sourceUrl: 'https://gazette.gc.ca/rp-pr/p2/2026/2026-11-18/html/sor-eng.html', gazette: true };
const references = [statute, gazette];
const notes = [{ id: 'note-1', body: 'Check the publication dates.', author: 'Avery' }];

describe('deterministic brief skeleton', () => {
  it('groups statute, Gazette and note material under localized headings', () => {
    const english = deterministicBriefSkeleton({ language: 'en', references, notes });
    expect(english.sections.map(section => section.heading)).toEqual([
      'Legislation and sources', 'Gazette observations', 'Staff notes',
    ]);
    expect(english.sections[0].bullets).toEqual([{ text: statute.citation, sourceKey: statuteKey }]);
    expect(english.sections[2].bullets).toEqual([{ text: 'Check the publication dates.' }]);
    const french = deterministicBriefSkeleton({ language: 'fr', references, notes });
    expect(french.sections.map(section => section.heading)).toEqual([
      'Législation et sources', 'Observations de la Gazette', 'Notes du personnel',
    ]);
  });

  it('returns no sections for an empty selection and caps bullets per section', () => {
    expect(deterministicBriefSkeleton({ language: 'en', references: [], notes: [] })).toEqual({ sections: [] });
    const many = deterministicBriefSkeleton({ language: 'en',
      references: Array.from({ length: 9 }, (_, index) => ({ ...statute, number: index + 1, citation: 'Source ' + (index + 1) })), notes: [] });
    expect(many.sections[0].bullets).toHaveLength(6);
  });
});

describe('AI brief skeleton output', () => {
  it('keeps only bullets citing selected sources and drops empty sections', () => {
    const text = 'Here is the skeleton: ' + JSON.stringify({ sections: [
      { heading: 'Overview', bullets: [
        { text: 'First point', source: 1 },
        { text: 'Point by key', source: gazetteKey },
        { text: 'Invented citation', source: 99 },
        { text: 'Uncited point' },
      ] },
      { heading: 'Empty', bullets: [] },
    ] }) + ' — done';
    expect(parseBriefSkeletonOutput(text, references)).toEqual({ sections: [{ heading: 'Overview', bullets: [
      { text: 'First point', sourceKey: statuteKey },
      { text: 'Point by key', sourceKey: gazetteKey },
    ] }] });
    expect(parseBriefSkeletonOutput('no json here', references)).toBeNull();
  });

  it('builds a bounded bilingual prompt from the selection only', () => {
    const prompt = buildBriefSkeletonPrompt({ language: 'fr', title: 'Dossier', references, notes });
    expect(prompt.system).toContain('français');
    expect(prompt.system).toContain('\"sections\"');
    expect(prompt.user).toContain('[1] Canada Health Act, s. 8');
    expect(prompt.user).toContain('Check the publication dates.');
  });

  it('uses AI output when valid and falls back deterministically otherwise', async () => {
    const ai = { run: async () => ({ response: JSON.stringify({ sections: [
      { heading: 'AI heading', bullets: [{ text: 'AI point', source: 2 }] },
    ] }) }) };
    const generated = await generateBriefSkeleton({ ai, language: 'en', title: 'Policy file', references, notes });
    expect(generated.mode).toBe('ai');
    expect(generated.skeleton.sections[0].bullets).toEqual([{ text: 'AI point', sourceKey: gazetteKey }]);
    const failing = { run: async () => { throw new Error('provider down'); } };
    const fallback = await generateBriefSkeleton({ ai: failing, language: 'en', title: 'Policy file', references, notes });
    expect(fallback.mode).toBe('deterministic');
    expect(fallback.skeleton.sections.map(section => section.heading)).toContain('Legislation and sources');
    const unconfigured = await generateBriefSkeleton({ ai: undefined, language: 'fr', title: 'Dossier', references, notes });
    expect(unconfigured.mode).toBe('deterministic');
    expect(unconfigured.skeleton.sections.map(section => section.heading)).toContain('Législation et sources');
  });
});
