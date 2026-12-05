import type { ReaderContentState } from './policy-file-feed';

export const readerParam = 'reader';

export type ReaderMetadata = { label: string; value: string };
export type ReaderRelated = { label: string; href: string };
export type ReaderRecord = {
  language?: 'en' | 'fr';
  notice?: string;
  recordKey: string;
  caption: string;
  title: string;
  meta: string;
  contentState: ReaderContentState;
  body: string | null;
  metadata: ReaderMetadata[];
  related: ReaderRelated[];
  officialUrl: string | null;
  primaryAction?: { label: string; href: string } | null;
};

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
