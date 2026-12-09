/**
 * Content-addressed archive of the ParlVu publisher bytes.
 *
 * Discovery is the only place that sees the list JSON and the player HTML.
 * Keeping the exact bytes means a session can be replayed or audited from what
 * the publisher served, not only from the rows parsed out of it.
 *
 * Keys are SHA-256 of the bytes, so an object is immutable and identical bytes
 * are stored once no matter how many sessions reference them. The archive is
 * private and follows the ParlVu rights gate: no public surface reads it.
 */

/** The slice of R2 the ParlVu archive uses. */
export interface ParlvuArchiveBucket {
  put(key: string, value: Uint8Array, options?: { httpMetadata?: { contentType?: string } }): Promise<unknown>;
  head?(key: string): Promise<unknown | null>;
  delete?(keys: string[]): Promise<void>;
}

export type ParlvuSourceKind = 'list' | 'player';

/** One upstream response, before it is hashed and stored. */
export interface ParlvuSource {
  kind: ParlvuSourceKind;
  url: string;
  /** The E7 list event id for a player page; null for the list itself. */
  eventId: string | null;
  body: string;
  fetchedAt: number;
}

/** One stored object, recorded in parlvu_live_session.archive_manifest_json. */
export interface ParlvuArchivedSource {
  kind: ParlvuSourceKind;
  url: string;
  eventId: string | null;
  key: string;
  sha256: string;
  bytes: number;
  contentType: string;
  fetchedAt: number;
}

export const PARLVU_ARCHIVE_PREFIX = 'parlvu-live/v1';

export async function sha256Hex(bytes: Uint8Array): Promise<string> {
  // The DOM lib types a Uint8Array as possibly backed by a SharedArrayBuffer;
  // Web Crypto accepts a BufferSource and Workers never supply a shared one.
  const digest = await crypto.subtle.digest('SHA-256', bytes as unknown as BufferSource);
  return Array.from(new Uint8Array(digest), (byte) => byte.toString(16).padStart(2, '0')).join('');
}

export function parlvuArchiveKey(sha256: string): string {
  return `${PARLVU_ARCHIVE_PREFIX}/${sha256}`;
}

export function parlvuSourceContentType(kind: ParlvuSourceKind): string {
  return kind === 'list' ? 'application/json' : 'text/html; charset=utf-8';
}

/** Stores one source by content address; identical bytes are written once. */
export async function archiveParlvuSource(bucket: ParlvuArchiveBucket, source: ParlvuSource): Promise<ParlvuArchivedSource> {
  const bytes = new TextEncoder().encode(source.body);
  const sha256 = await sha256Hex(bytes);
  const key = parlvuArchiveKey(sha256);
  const contentType = parlvuSourceContentType(source.kind);
  const exists = bucket.head ? await bucket.head(key) : null;
  if (!exists) await bucket.put(key, bytes, { httpMetadata: { contentType } });
  return {
    kind: source.kind, url: source.url, eventId: source.eventId, key, sha256,
    bytes: bytes.byteLength, contentType, fetchedAt: source.fetchedAt,
  };
}

export async function deleteParlvuArchive(bucket: ParlvuArchiveBucket, keys: Iterable<string>): Promise<void> {
  const unique = [...new Set(keys)];
  if (!unique.length || !bucket.delete) return;
  await bucket.delete(unique);
}

/** Object keys named by a stored archive manifest; malformed input is empty. */
export function manifestKeys(manifestJson: unknown): string[] {
  if (typeof manifestJson !== 'string') return [];
  let parsed: unknown;
  try {
    parsed = JSON.parse(manifestJson) as unknown;
  } catch {
    return [];
  }
  if (!Array.isArray(parsed)) return [];
  const keys: string[] = [];
  for (const entry of parsed) {
    if (entry && typeof entry === 'object' && !Array.isArray(entry)) {
      const key = (entry as { key?: unknown }).key;
      if (typeof key === 'string' && key) keys.push(key);
    }
  }
  return keys;
}
