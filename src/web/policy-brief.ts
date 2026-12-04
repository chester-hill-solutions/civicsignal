import type { SavedPolicyEvidence } from './policy-evidence.server';
import type { GazetteReference } from './policy-gazette';
import { publicationPredatesWatchWindow, type CompletedProvisionCheck } from './policy-watch';

export type BriefNote = { id: string; author: string | null; body: string; sourceUrl: string | null; citation: string | null };
export type BriefReferenceSource = Pick<SavedPolicyEvidence, 'sourceId' | 'language' | 'citation' | 'sourceUrl'> & { gazette?: GazetteReference['gazette'] };
type Language = 'en' | 'fr';

export function policyBriefSourceKey(source: BriefReferenceSource) {
  return JSON.stringify([Boolean(source.gazette), source.sourceId, source.language]);
}

export function policyBriefCheckKey(check: CompletedProvisionCheck) {
  return JSON.stringify([check.id, check.lastCheck.checkedAt]);
}

export async function policyBriefFingerprint(text: string) {
  const digest = await crypto.subtle.digest('SHA-256', new TextEncoder().encode(text));
  return Array.from(new Uint8Array(digest), byte => byte.toString(16).padStart(2, '0')).join('');
}

const copy = {
  en: { notes: 'Notes', analysis: 'Staff analysis', references: 'References', gazette: 'Canada Gazette metadata', part: 'Part',
    published: 'Published', observed: 'Observed', added: 'Added', corrected: 'Corrected', removed: 'Removed' },
  fr: { notes: 'Notes', analysis: 'Analyse du personnel', references: 'Références', gazette: 'Métadonnées de la Gazette du Canada', part: 'Partie',
    published: 'Publié', observed: 'Observé', added: 'Ajout', corrected: 'Correction', removed: 'Retrait' },
};

export const briefChecksCopy = {
  en: {
    heading: 'Provision checks', latest: 'Last completed check', window: 'Recording window', revision: 'Corpus revision',
    asOf: 'Source data as of', published: 'Last published', revised: 'Source revision date', recorded: 'Recorded in feed',
    quiet: 'No matching changes were recorded in this published feed window.',
    predates: 'The latest publication predates this window.',
    coverage: 'The feed records published corpus differences, including parser changes. It may miss changes between snapshots.',
    added: 'Added', changed: 'Changed', removed: 'Removed', open: 'Open official source',
  },
  fr: {
    heading: 'Vérifications des dispositions', latest: 'Dernière vérification complète', window: 'Période d’enregistrement', revision: 'Révision du corpus',
    asOf: 'Données source au', published: 'Dernière publication', revised: 'Date de révision de la source', recorded: 'Enregistré dans le fil',
    quiet: 'Aucun changement correspondant n’a été enregistré dans le fil publié pendant cette période.',
    predates: 'La dernière publication est antérieure à cette période.',
    coverage: 'Le fil présente les différences enregistrées dans le corpus, y compris celles liées à son traitement. Des changements peuvent survenir entre les publications.',
    added: 'Ajout', changed: 'Modification', removed: 'Retrait', open: 'Ouvrir la source officielle',
  },
};

export function briefCheckTime(value: string, language: Language) {
  const locale = language === 'fr' ? 'fr-CA' : 'en-CA';
  const options: Intl.DateTimeFormatOptions = value.length === 10
    ? { dateStyle: 'medium', timeZone: 'UTC' }
    : { year: 'numeric', month: 'short', day: 'numeric', hour: 'numeric', minute: '2-digit', second: '2-digit', timeZone: 'UTC', timeZoneName: 'short' };
  return new Intl.DateTimeFormat(locale, options).format(new Date(value));
}

function summarizeBriefCheck(watch: CompletedProvisionCheck, language: Language) {
  const { lastCheck: check } = watch;
  const t = briefChecksCopy[language];
  const time = (value: string) => briefCheckTime(value, language);
  const details = [
    `${t.latest} · ${time(check.checkedAt)}`,
    `${t.window} · ${time(check.recordedWindow.since)} – ${time(check.recordedWindow.until)}`,
    `${t.asOf} · ${time(check.coverage.asOf)}`,
    `${t.revision} · ${check.coverage.revision}`,
    `${t.published} · ${time(check.coverage.lastRunAt)}`,
  ];
  const events = check.items.map(item => ({ id: item.id, kind: t[item.change], sourceUrl: item.sourceUrl,
    dates: `${t.revised} · ${time(item.occurredAt)} · ${t.recorded} · ${time(item.recordedAt)}` }));
  const empty = events.length ? null : publicationPredatesWatchWindow(check) ? t.predates : t.quiet;
  return { watch, details, events, empty };
}

export function gazetteBriefMetadata(gazette: GazetteReference['gazette'], language: Language) {
  const t = copy[language];
  return `${t.gazette} · ${t.part} ${gazette.part} · ${t[gazette.kind]} · ${t.published} ${gazette.publicationDate} · ${t.observed} ${gazette.observedAt}`;
}

export function assemblePolicyBrief({ title, language, sources, notes, checks = [] }: {
  title: string;
  language: Language;
  sources: readonly BriefReferenceSource[];
  notes: readonly BriefNote[];
  checks?: readonly CompletedProvisionCheck[];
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
  const provisionChecks = checks.map(watch => summarizeBriefCheck(watch, language));
  if (provisionChecks.length) {
    const t = briefChecksCopy[language];
    const entries = provisionChecks.map(({ watch, details, events, empty }) => [
      watch.citation, watch.sourceUrl, ...details,
      ...(empty ? [empty] : events.flatMap(event => [event.kind, event.dates, ...(event.sourceUrl ? [event.sourceUrl] : [])])),
    ].join('\n'));
    sections.push([t.heading, ...entries, t.coverage].join('\n\n'));
  }
  return { references, notes: linkedNotes, provisionChecks, text: sections.join('\n\n') };
}
