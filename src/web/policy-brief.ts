import type { SavedPolicyEvidence } from './policy-evidence.server';

export type BriefNote = { id: string; author: string | null; body: string; sourceUrl: string | null; citation: string | null };
type Language = 'en' | 'fr';

const copy = {
  en: { notes: 'Notes', analysis: 'Staff analysis', references: 'References' },
  fr: { notes: 'Notes', analysis: 'Analyse du personnel', references: 'Références' },
};

export function assemblePolicyBrief({ title, language, sources, notes }: {
  title: string;
  language: Language;
  sources: readonly SavedPolicyEvidence[];
  notes: readonly BriefNote[];
}) {
  const labels = copy[language];
  const referenceByUrl = new Map<string, number>();
  const references = sources.map((source, index) => {
    const number = index + 1;
    if (!referenceByUrl.has(source.sourceUrl)) referenceByUrl.set(source.sourceUrl, number);
    return { number, source };
  });
  const linkedNotes = notes.map(note => ({
    note, reference: note.sourceUrl === null ? null : referenceByUrl.get(note.sourceUrl) ?? null,
  }));

  const sections = [title];
  if (linkedNotes.length) {
    const entries = linkedNotes.map(({ note, reference }) => {
      const label = reference === null ? labels.analysis : `[${reference}]`;
      const heading = note.author ? `${label} · ${note.author}` : label;
      return `${heading}\n${note.body}`;
    });
    sections.push(`${labels.notes}\n\n${entries.join('\n\n')}`);
  }
  if (references.length) {
    const entries = references.map(({ number, source }) => `[${number}] ${source.citation}\n${source.sourceUrl}`);
    sections.push(`${labels.references}\n\n${entries.join('\n\n')}`);
  }
  return { references, notes: linkedNotes, text: sections.join('\n\n') };
}
