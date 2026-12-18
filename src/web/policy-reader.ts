import type { ReaderContentState } from './policy-file-feed';

export const readerParam = 'reader';

export type ReaderMetadata = { label: string; value: string };
export type ReaderRelated = { label: string; href: string };
export type ReaderRecord = {
  /** App/UI language used for reader chrome, labels and notices. */
  language?: 'en' | 'fr';
  /** Source language for title/body/excerpt and source-language attribution. */
  sourceLanguage?: 'en' | 'fr';
  notice?: string;
  recordKey: string;
  caption: string;
  sourceType?: string;
  title: string;
  meta: string;
  contentState: ReaderContentState;
  body: string | null;
  /** Source-stated date, formatted for display; absent when the source states none. */
  sourceDate?: string;
  /** Source-stated deadline, formatted for display; absent when none is stated. */
  deadline?: string;
  /** Source-language rights notice carried from the source record. */
  attribution?: string;
  metadata: ReaderMetadata[];
  related: ReaderRelated[];
  officialUrl: string | null;
  primaryAction?: { label: string; href: string } | null;
};

/** Accept only an explicit HTTPS URL with a host and no userinfo/control characters. */
export function safeHttpsSourceUrl(value: unknown): string | null {
  if (typeof value !== 'string' || !value || value.length > 4096) return null;
  if (!/^https:\/\/[^/?#@]+(?:[/?#]|$)/iu.test(value) || /[\s\p{Cc}\p{Cf}\\]/u.test(value)) return null;
  try {
    const url = new URL(value);
    return url.protocol === 'https:' && !url.username && !url.password ? value : null;
  } catch {
    return null;
  }
}

export type ReaderCitationLabels = {
  source: string;
  type: string;
  language: string;
  date: string;
  deadline: string;
  officialSource: string;
  languages: Record<'en' | 'fr', string>;
};

/** Complete citation from fields already present on the reader; never invents values. */
export function readerCitation(record: ReaderRecord, labels: ReaderCitationLabels): string {
  const lines = [record.title];
  if (record.caption) lines.push(`${labels.source}: ${record.caption}`);
  if (record.sourceType && record.sourceType !== record.caption) lines.push(`${labels.type}: ${record.sourceType}`);
  if (record.sourceLanguage) lines.push(`${labels.language}: ${labels.languages[record.sourceLanguage]}`);
  if (record.sourceDate) lines.push(`${labels.date}: ${record.sourceDate}`);
  if (record.deadline) lines.push(`${labels.deadline}: ${record.deadline}`);
  if (record.officialUrl) lines.push(`${labels.officialSource}: ${record.officialUrl}`);
  return lines.join('\n');
}

export const readerContentLabels = {
  excerpt: 'Excerpt',
  full: 'Full text',
  'metadata-only': 'Metadata only',
  unavailable: 'Unavailable',
} as const;

export const readerContentLabelsFr = {
  excerpt: 'Extrait',
  full: 'Texte intégral',
  'metadata-only': 'Métadonnées seulement',
  unavailable: 'Indisponible',
} as const;

export function readerSearchParams(recordKey: string | null): URLSearchParams {
  const params = new URLSearchParams();
  if (recordKey) params.set(readerParam, recordKey);
  return params;
}

export function readerRecordKey(params: URLSearchParams) {
  const value = params.get(readerParam);
  return value && value.length <= 300 ? value : null;
}
