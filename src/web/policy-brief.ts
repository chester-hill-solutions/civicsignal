import type { SavedPolicyEvidence } from './policy-evidence.server';
import type { GazetteReference } from './policy-gazette';

export type BriefNote = { id: string; author: string | null; body: string; sourceUrl: string | null; citation: string | null };
export type BriefReferenceSource = Pick<SavedPolicyEvidence, 'sourceId' | 'language' | 'citation' | 'sourceUrl'> & { gazette?: GazetteReference['gazette'] };
type Language = 'en' | 'fr';

const copy = {
  en: { notes: 'Notes', analysis: 'Staff analysis', references: 'References', gazette: 'Canada Gazette metadata', part: 'Part',
    published: 'Published', observed: 'Observed', added: 'Added', corrected: 'Corrected', removed: 'Removed' },
  fr: { notes: 'Notes', analysis: 'Analyse du personnel', references: 'Références', gazette: 'Métadonnées de la Gazette du Canada', part: 'Partie',
    published: 'Publié', observed: 'Observé', added: 'Ajout', corrected: 'Correction', removed: 'Retrait' },
};

export function gazetteBriefMetadata(gazette: GazetteReference['gazette'], language: Language) {
  const t = copy[language];
  return `${t.gazette} · ${t.part} ${gazette.part} · ${t[gazette.kind]} · ${t.published} ${gazette.publicationDate} · ${t.observed} ${gazette.observedAt}`;
}

export function assemblePolicyBrief({ title, language, sources, notes }: {
  title: string;
  language: Language;
  sources: readonly BriefReferenceSource[];
  notes: readonly BriefNote[];
}) {
  const labels = copy[language];
  const referenceByUrl = new Map<string, number>();
  const references = sources.map((source, index) => {
    const number = index + 1;
    if (!source.gazette && !referenceByUrl.has(source.sourceUrl)) referenceByUrl.set(source.sourceUrl, number);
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
    const entries = references.map(({ number, source }) => [
      `[${number}] ${source.citation}`,
      ...(source.gazette ? [gazetteBriefMetadata(source.gazette, language)] : []),
      source.sourceUrl,
    ].join('\n'));
    sections.push(`${labels.references}\n\n${entries.join('\n\n')}`);
  }
  return { references, notes: linkedNotes, text: sections.join('\n\n') };
}
