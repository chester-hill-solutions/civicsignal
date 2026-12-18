import { z } from 'zod';
import type { PolicyEvidenceReference } from './policy-source-evidence';

/**
 * The one definition of the brief citation model: key shapes, numbering,
 * resolution and display metadata. No other module may build a source or
 * check key; test/brief-citation.test.ts enforces that with a source scan and
 * .ratchet-strap.json tracks the matching import restriction.
 */

export const briefLanguageSchema = z.enum(['en', 'fr']);
export type BriefLanguage = z.infer<typeof briefLanguageSchema>;

export const briefSourceKeySchema = z.tuple([z.boolean(), z.string().min(1).max(240), briefLanguageSchema]);
export const briefCheckKeySchema = z.tuple([z.uuid(), z.iso.datetime()]);
export type BriefSourceKey = z.infer<typeof briefSourceKeySchema>;
export type BriefCheckKey = z.infer<typeof briefCheckKeySchema>;

export type BriefSourceIdentity = { sourceId: string; language: BriefLanguage; gazette?: unknown };
export type BriefCheckIdentity = { id: string; lastCheck: { checkedAt: string } };

/** The source key `[isGazette, sourceId, language]` as stored text. */
export function briefSourceKey(source: BriefSourceIdentity): string {
  return JSON.stringify([Boolean(source.gazette), source.sourceId, source.language]);
}

/**
 * Revision-aware policy brief source key `[source, sourceId, revisionId,
 * revisionBasis, language]`. The fallback keeps old snapshots readable
 * without pretending missing revision identity is a content revision.
 */
export function policyBriefSourceKey(source: Omit<Partial<PolicyEvidenceReference>, 'gazette'> & {
  sourceId: string; language: 'en' | 'fr'; gazette?: unknown;
}) {
  const sourceKind = source.source ?? (source.gazette ? 'gazette' : 'statute');
  const sourceId = sourceKind === 'gazette' && source.sourceEvent ? source.sourceEvent.nativeId : source.sourceId;
  const revisionId = source.revisionId ?? source.sourceEvent?.metadataFingerprint ?? source.sourceId;
  const revisionBasis = source.revisionBasis ?? (source.sourceEvent
    ? 'source-feed-metadata-fingerprint-v1' : 'legacy-source-id');
  return JSON.stringify([sourceKind, sourceId, revisionId, revisionBasis, source.language]);
}

/** The check key `[watchId, checkedAt]` as stored text. */
export function briefCheckKey(check: BriefCheckIdentity): string {
  return JSON.stringify([check.id, check.lastCheck.checkedAt]);
}

/** Canonical text of an already-parsed key. */
export function briefKeyText(key: BriefSourceKey | BriefCheckKey): string {
  return JSON.stringify(key);
}

export type ParsedBriefKey =
  | { kind: 'source'; text: string; sourceKey: BriefSourceKey }
  | { kind: 'check'; text: string; checkKey: BriefCheckKey };

/**
 * Parses a stored key. Only the canonical serialization is accepted, so one
 * key has exactly one text form. Returns null for anything malformed; callers
 * classify that as a broken citation rather than throwing.
 */
export function parseBriefKey(text: string): ParsedBriefKey | null {
  let value: unknown;
  try { value = JSON.parse(text); } catch { return null; }
  const source = briefSourceKeySchema.safeParse(value);
  if (source.success && JSON.stringify(source.data) === text) return { kind: 'source', text, sourceKey: source.data };
  const check = briefCheckKeySchema.safeParse(value);
  if (check.success && JSON.stringify(check.data) === text) return { kind: 'check', text, checkKey: check.data };
  return null;
}

/**
 * Numbers unique keys 1..n in document order of first appearance. This is the
 * only numbering rule: a repeated key keeps its first number and reordering
 * text renumbers references without editing them.
 */
export function numberBriefCitations(keys: Iterable<string>): Map<string, number> {
  const numbers = new Map<string, number>();
  for (const key of keys) if (!numbers.has(key)) numbers.set(key, numbers.size + 1);
  return numbers;
}

export const briefCitationOriginSchema = z.enum(['official', 'unofficial-transcript']);
export type BriefCitationOrigin = z.infer<typeof briefCitationOriginSchema>;

export const briefCitationSnapshotSchema = z.object({
  citation: z.string().min(1).max(240),
  sourceUrl: z.string().min(1).max(1500),
  language: briefLanguageSchema,
  origin: briefCitationOriginSchema,
  observedAt: z.string().max(40).optional(),
});
export type BriefCitationSnapshot = z.infer<typeof briefCitationSnapshotSchema>;

export type BriefCitationStatus = 'ok' | 'drift' | 'broken';
export type BriefCitationCheck = { citedAt: string; liveAt: string | null };

const statusRank: Record<BriefCitationStatus, number> = { ok: 0, drift: 1, broken: 2 };

/** The worst status wins when a citation carries several independent signals. */
export function briefCitationStatus(...statuses: BriefCitationStatus[]): BriefCitationStatus {
  return statuses.reduce<BriefCitationStatus>((worst, status) =>
    statusRank[status] > statusRank[worst] ? status : worst, 'ok');
}

/**
 * ok: the live record matches the snapshot.
 * drift: it resolves but the label, URL, language, observed date or bound check moved.
 * broken: it does not resolve at all.
 */
export function classifyBriefCitation(
  snapshot: BriefCitationSnapshot | null | undefined,
  live: BriefCitationSnapshot | null | undefined,
  check?: BriefCitationCheck | null,
): BriefCitationStatus {
  if (!snapshot || !live) return 'broken';
  if (snapshot.citation !== live.citation || snapshot.sourceUrl !== live.sourceUrl
    || snapshot.language !== live.language) return 'drift';
  if (snapshot.observedAt !== undefined && live.observedAt !== undefined && snapshot.observedAt !== live.observedAt) return 'drift';
  if (check) {
    if (check.liveAt === null) return 'broken';
    if (check.liveAt !== check.citedAt) return 'drift';
  }
  return 'ok';
}

export const briefCitationCopy = {
  en: { openOfficial: 'Open official source', 'unofficial-transcript': 'Unofficial transcript - the official record is authoritative.' },
  fr: { openOfficial: 'Ouvrir la source officielle', 'unofficial-transcript': 'Transcription non officielle - le compte rendu officiel fait foi.' },
} as const;
export type BriefCitationCaveat = 'unofficial-transcript';

export type BriefCitationDisplay = {
  citation: string;
  sourceUrl: string;
  language: BriefLanguage;
  origin: BriefCitationOrigin;
  observedAt: string | null;
  status: BriefCitationStatus;
  official: boolean;
  caveat: BriefCitationCaveat | null;
  snapshot: BriefCitationSnapshot;
  live: BriefCitationSnapshot | null;
};

/** Display metadata for one citation: the official link, language, origin and caveat. */
export function briefCitationDisplay(input: {
  snapshot: BriefCitationSnapshot; live?: BriefCitationSnapshot | null; status?: BriefCitationStatus;
}): BriefCitationDisplay {
  const live = input.live ?? null;
  const origin = live?.origin ?? input.snapshot.origin;
  return {
    citation: live?.citation ?? input.snapshot.citation,
    sourceUrl: live?.sourceUrl ?? input.snapshot.sourceUrl,
    language: live?.language ?? input.snapshot.language,
    origin,
    observedAt: live?.observedAt ?? input.snapshot.observedAt ?? null,
    status: input.status ?? classifyBriefCitation(input.snapshot, live),
    official: origin === 'official',
    caveat: origin === 'unofficial-transcript' ? 'unofficial-transcript' : null,
    snapshot: input.snapshot,
    live,
  };
}

export type BriefCitationSourceRecord = {
  sourceKey: BriefSourceKey;
  citation: string;
  sourceUrl: string;
  language: BriefLanguage;
  origin: BriefCitationOrigin;
  observedAt?: string;
};
export type BriefCitationCheckRecord = {
  watchId: string;
  checkedAt: string;
  citation: string;
  sourceUrl: string;
  language: BriefLanguage;
};

/** Batched loaders: one call per kind, never one call per citation. */
export type BriefCitationLoader = {
  sources(keys: readonly BriefSourceKey[]): Promise<readonly BriefCitationSourceRecord[]>;
  checks?(keys: readonly BriefCheckKey[]): Promise<readonly BriefCitationCheckRecord[]>;
};

export type ResolvedBriefCitation = {
  key: string;
  sourceKey: BriefSourceKey | null;
  number: number;
  status: BriefCitationStatus;
  display: BriefCitationDisplay | null;
  checkKeys: readonly string[];
};
export type ResolvedBriefCheck = {
  key: string;
  watchId: string;
  citedAt: string;
  status: BriefCitationStatus;
  live: BriefCitationCheckRecord | null;
};
export type BriefCitationResolution = {
  references: readonly ResolvedBriefCitation[];
  byKey: ReadonlyMap<string, ResolvedBriefCitation>;
  checks: readonly ResolvedBriefCheck[];
};

type BriefCitationRunLike = { type: string; text?: string; sourceKey?: unknown; checkKey?: unknown; snapshot?: BriefCitationSnapshot };
/** Structural input so the document module can depend on this one, never the reverse. */
export type BriefCitationDocumentLike = { blocks: readonly { content: readonly BriefCitationRunLike[] }[] };

function keyText(value: unknown): string {
  if (typeof value === 'string') return value;
  return JSON.stringify(value) ?? String(value);
}

/**
 * Walks the document once, collects unique keys, loads each kind in one batched
 * call, and returns one numbered reference list. Callers never map a claim to a
 * source themselves.
 */
export async function resolveBriefCitations(
  document: BriefCitationDocumentLike,
  loader: BriefCitationLoader,
): Promise<BriefCitationResolution> {
  const sourceEntries = new Map<string, { sourceKey: BriefSourceKey | null; snapshot: BriefCitationSnapshot | null; checkKeys: Set<string> }>();
  const checkEntries = new Map<string, BriefCheckKey | null>();
  for (const block of document.blocks) {
    for (const run of block.content) {
      if (run.type !== 'citation') continue;
      const sourceKey = briefSourceKeySchema.safeParse(run.sourceKey);
      const text = sourceKey.success ? briefKeyText(sourceKey.data) : keyText(run.sourceKey);
      const entry = sourceEntries.get(text)
        ?? { sourceKey: sourceKey.success ? sourceKey.data : null, snapshot: run.snapshot ?? null, checkKeys: new Set<string>() };
      sourceEntries.set(text, entry);
      if (run.checkKey === undefined) continue;
      const checkKey = briefCheckKeySchema.safeParse(run.checkKey);
      const checkText = checkKey.success ? briefKeyText(checkKey.data) : keyText(run.checkKey);
      entry.checkKeys.add(checkText);
      if (!checkEntries.has(checkText)) checkEntries.set(checkText, checkKey.success ? checkKey.data : null);
    }
  }
  const sourceKeys = [...sourceEntries.values()].flatMap(entry => entry.sourceKey ? [entry.sourceKey] : []);
  const checkKeys = [...checkEntries.values()].flatMap(key => key ? [key] : []);
  const [sourceRecords, checkRecords] = await Promise.all([
    sourceKeys.length > 0 ? loader.sources(sourceKeys) : Promise.resolve<readonly BriefCitationSourceRecord[]>([]),
    checkKeys.length > 0 && loader.checks ? loader.checks(checkKeys) : Promise.resolve<readonly BriefCitationCheckRecord[]>([]),
  ]);
  const liveSource = new Map(sourceRecords.map(record => [briefKeyText(record.sourceKey), record]));
  const liveCheck = new Map(checkRecords.map(record => [record.watchId, record]));
  const checks: ResolvedBriefCheck[] = [...checkEntries.entries()].map(([key, checkKey]) => {
    if (!checkKey) return { key, watchId: '', citedAt: '', status: 'broken', live: null };
    const [watchId, citedAt] = checkKey;
    const live = liveCheck.get(watchId) ?? null;
    return { key, watchId, citedAt, status: !live ? 'broken' : live.checkedAt === citedAt ? 'ok' : 'drift', live };
  });
  const checkStatus = new Map(checks.map(check => [check.key, check.status]));
  const references: ResolvedBriefCitation[] = [...sourceEntries.entries()].map(([key, entry], index) => {
    const live = liveSource.get(key) ?? null;
    const liveSnapshot: BriefCitationSnapshot | null = live ? {
      citation: live.citation, sourceUrl: live.sourceUrl, language: live.language, origin: live.origin, observedAt: live.observedAt,
    } : null;
    const checkKeys = [...entry.checkKeys];
    const status = briefCitationStatus(
      entry.snapshot ? classifyBriefCitation(entry.snapshot, liveSnapshot) : 'broken',
      ...checkKeys.map(checkKey => checkStatus.get(checkKey) ?? 'broken'),
    );
    return { key, sourceKey: entry.sourceKey, number: index + 1, status,
      display: entry.snapshot ? briefCitationDisplay({ snapshot: entry.snapshot, live: liveSnapshot, status }) : null,
      checkKeys };
  });
  return { references, byKey: new Map(references.map(reference => [reference.key, reference])), checks };
}
