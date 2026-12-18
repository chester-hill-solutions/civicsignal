export const policyEvidenceSources = ['statute', 'gazette', 'committee', 'hansard', 'bill'] as const;
export type PolicyEvidenceSource = typeof policyEvidenceSources[number];

export const policyRevisionBases = [
  'source-native-revision-id',
  'source-native-digest',
  'metadata-fingerprint-v1',
  'source-feed-metadata-fingerprint-v1',
  'legacy-metadata-fingerprint-v1',
  'legacy-opaque-gazette-key-metadata-fingerprint-v1',
  'legacy-source-id',
] as const;
export type PolicyRevisionBasis = typeof policyRevisionBases[number];

export type PolicyEvidenceAnchor =
  | { kind: 'statute-section'; sourceId: string; section: string; start?: number; end?: number }
  | { kind: 'hansard-intervention'; sourceId: string; start: number; end: number }
  | { kind: 'committee-passage'; sourceId: string; position: number; location: string | null; start: number; end: number };

/** One server-resolved, immutable evidence revision shared by source families. */
export type PolicyEvidenceReference = {
  source: PolicyEvidenceSource;
  sourceId: string;
  revisionId: string;
  revisionBasis: PolicyRevisionBasis;
  language: 'en' | 'fr';
  officialUrl: string;
  /** Kept as a compatibility alias for existing brief renderers and note links. */
  sourceUrl: string;
  citation: string;
  excerpt: string | null;
  anchors: PolicyEvidenceAnchor[] | null;
  attribution?: string;
  observedAt?: string;
  savedAt?: number;
  author?: string | null;
  kind?: string;
  title?: string;
  sourceDate?: string | null;
  act?: string;
  section?: string;
  metadata?: Record<string, unknown>;
  gazette?: { part: 'I' | 'II'; kind: 'added' | 'corrected' | 'removed'; publicationDate: string; observedAt: string };
  sourceEvent?: { position: number; nativeId: string; metadataFingerprint: string; eventKind: 'added' | 'corrected' | 'removed' };
};

export type PolicyEvidenceIdentity = Pick<PolicyEvidenceReference,
  'source' | 'sourceId' | 'revisionId' | 'revisionBasis' | 'language'>;

export function billEvidenceSourceId(session: string, key: string) {
  return `${session}/${key}`;
}

export function billEvidenceOfficialUrl(session: string, key: string, language: 'en' | 'fr') {
  const path = language === 'fr' ? 'fr/projet-de-loi' : 'en/bill';
  return `https://www.parl.ca/legisinfo/${path}/${billEvidenceSourceId(session, key)}`;
}

/** Canonical serialization for short, fixed metadata records. */
export function canonicalJson(value: unknown): string {
  if (Array.isArray(value)) return `[${value.map(canonicalJson).join(',')}]`;
  if (value && typeof value === 'object') {
    const record = value as Record<string, unknown>;
    return `{${Object.keys(record).sort().map(key => `${JSON.stringify(key)}:${canonicalJson(record[key])}`).join(',')}}`;
  }
  return JSON.stringify(value);
}

export async function metadataFingerprintV1(source: string, metadata: Record<string, unknown>) {
  const canonical = canonicalJson({ version: 1, source, metadata });
  const digest = await crypto.subtle.digest('SHA-256', new TextEncoder().encode(canonical));
  return Array.from(new Uint8Array(digest), byte => byte.toString(16).padStart(2, '0')).join('');
}

/** Stable compatibility identity for rows written before revision columns existed. */
export async function legacyMetadataFingerprintV1(source: string, metadata: Record<string, unknown>) {
  const canonical = canonicalJson({ version: 1, legacyProjection: true, source, metadata });
  const digest = await crypto.subtle.digest('SHA-256', new TextEncoder().encode(canonical));
  return Array.from(new Uint8Array(digest), byte => byte.toString(16).padStart(2, '0')).join('');
}

const basisLabels = {
  en: {
    'source-native-revision-id': 'Source-native revision ID',
    'source-native-digest': 'Source-native content digest',
    'metadata-fingerprint-v1': 'Metadata fingerprint v1 (metadata only; not a content revision)',
    'source-feed-metadata-fingerprint-v1': 'Source-feed metadata fingerprint v1 (not a content revision)',
    'legacy-metadata-fingerprint-v1': 'Legacy metadata fingerprint v1 (not a content revision)',
    'legacy-opaque-gazette-key-metadata-fingerprint-v1': 'Legacy Gazette metadata fingerprint v1 (opaque key; not a content revision)',
    'legacy-source-id': 'Legacy source ID (revision detail unavailable)',
  },
  fr: {
    'source-native-revision-id': 'Identifiant de révision natif à la source',
    'source-native-digest': 'Empreinte de contenu native à la source',
    'metadata-fingerprint-v1': 'Empreinte de métadonnées v1 (métadonnées seulement; pas une révision du contenu)',
    'source-feed-metadata-fingerprint-v1': 'Empreinte de métadonnées du fil v1 (pas une révision du contenu)',
    'legacy-metadata-fingerprint-v1': 'Ancienne empreinte de métadonnées v1 (pas une révision du contenu)',
    'legacy-opaque-gazette-key-metadata-fingerprint-v1': 'Ancienne empreinte de métadonnées de la Gazette v1 (clé opaque; pas une révision du contenu)',
    'legacy-source-id': 'Ancien identifiant source (détail de révision indisponible)',
  },
} as const;

export function policyRevisionBasisLabel(basis: PolicyRevisionBasis | string, language: 'en' | 'fr') {
  return basis in basisLabels[language]
    ? basisLabels[language][basis as PolicyRevisionBasis]
    : language === 'fr' ? 'Base de révision inconnue' : 'Unknown revision basis';
}

/**
 * A brief key names the exact source revision and its basis, not merely a
 * source row. The fallback keeps old snapshots readable without pretending
 * their missing revision identity is a content revision.
 */
export function policyBriefSourceKey(source: Partial<PolicyEvidenceReference> & {
  sourceId: string; language: 'en' | 'fr'; gazette?: unknown;
}) {
  const sourceKind = source.source ?? (source.gazette ? 'gazette' : 'statute');
  const sourceId = sourceKind === 'gazette' && source.sourceEvent ? source.sourceEvent.nativeId : source.sourceId;
  const revisionId = source.revisionId ?? source.sourceEvent?.metadataFingerprint ?? source.sourceId;
  const revisionBasis = source.revisionBasis ?? (source.sourceEvent
    ? 'source-feed-metadata-fingerprint-v1' : 'legacy-source-id');
  return JSON.stringify([sourceKind, sourceId, revisionId, revisionBasis, source.language]);
}
