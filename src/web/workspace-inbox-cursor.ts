/**
 * Pure, client-safe workspace inbox cursor codec.
 *
 * This module has no server, database, admin or HTTP imports so the Home route
 * can encode continuation tokens in client-rendered links without pulling the
 * server-only inbox read into the client bundle. Validation never echoes tokens.
 */

export type WorkspaceInboxCursor = {
  workspaceId: string;
  firstObservedAt: string;
  position: number;
  fileId: string;
  eventId: string;
};

const MAX_CURSOR_TOKEN_LENGTH = 2048;
const MAX_CURSOR_WORKSPACE_ID_LENGTH = 160;
const MAX_CURSOR_TIMESTAMP_LENGTH = 64;
const MAX_CURSOR_IDENTIFIER_LENGTH = 256;
const cursorTokenPattern = /^[A-Za-z0-9_-]+$/;
const controlCharacters = /[\p{Cc}]/u;

function cursorText(value: unknown, maxLength: number): value is string {
  return typeof value === 'string' && value.length > 0 && value.length <= maxLength
    && !controlCharacters.test(value);
}

function base64UrlEncode(value: string): string {
  const bytes = new TextEncoder().encode(value);
  let binary = '';
  for (const byte of bytes) binary += String.fromCharCode(byte);
  return btoa(binary).replace(/\+/g, '-').replace(/\//g, '_').replace(/=+$/u, '');
}

function base64UrlDecode(token: string): string {
  const normalized = token.replace(/-/g, '+').replace(/_/g, '/');
  const padded = normalized + '='.repeat((4 - normalized.length % 4) % 4);
  const binary = atob(padded);
  const bytes = new Uint8Array(binary.length);
  for (let index = 0; index < binary.length; index++) bytes[index] = binary.charCodeAt(index);
  return new TextDecoder('utf-8', { fatal: true, ignoreBOM: false }).decode(bytes);
}

export function encodeWorkspaceInboxCursor(cursor: WorkspaceInboxCursor): string {
  return base64UrlEncode(JSON.stringify({
    v: 1, w: cursor.workspaceId, t: cursor.firstObservedAt, p: cursor.position,
    f: cursor.fileId, e: cursor.eventId,
  }));
}

export function validateInboxCursor(value: unknown, workspaceId: string): WorkspaceInboxCursor | null {
  if (!value || typeof value !== 'object' || Array.isArray(value)) return null;
  const candidate = value as Partial<WorkspaceInboxCursor>;
  if (!cursorText(candidate.workspaceId, MAX_CURSOR_WORKSPACE_ID_LENGTH)
    || candidate.workspaceId !== workspaceId
    || !cursorText(candidate.firstObservedAt, MAX_CURSOR_TIMESTAMP_LENGTH)
    || !Number.isSafeInteger(candidate.position) || (candidate.position as number) < 1
    || !cursorText(candidate.fileId, MAX_CURSOR_IDENTIFIER_LENGTH)
    || !cursorText(candidate.eventId, MAX_CURSOR_IDENTIFIER_LENGTH)) return null;
  return {
    workspaceId: candidate.workspaceId,
    firstObservedAt: candidate.firstObservedAt,
    position: candidate.position as number,
    fileId: candidate.fileId,
    eventId: candidate.eventId,
  };
}

export function parseInboxCursorToken(token: string, workspaceId: string): WorkspaceInboxCursor | null {
  if (typeof token !== 'string' || token.length === 0 || token.length > MAX_CURSOR_TOKEN_LENGTH
    || !cursorTokenPattern.test(token)) return null;
  let parsed: unknown;
  try {
    parsed = JSON.parse(base64UrlDecode(token));
  } catch {
    return null;
  }
  if (!parsed || typeof parsed !== 'object' || Array.isArray(parsed)) return null;
  const record = parsed as Record<string, unknown>;
  const keys = Object.keys(record);
  if (keys.length !== 6 || !['v', 'w', 't', 'p', 'f', 'e'].every(key => Object.hasOwn(record, key))
    || record.v !== 1 || typeof record.w !== 'string' || typeof record.t !== 'string'
    || typeof record.p !== 'number' || typeof record.f !== 'string' || typeof record.e !== 'string') {
    return null;
  }
  const cursor = validateInboxCursor({
    workspaceId: record.w, firstObservedAt: record.t, position: record.p, fileId: record.f, eventId: record.e,
  }, workspaceId);
  if (!cursor || encodeWorkspaceInboxCursor(cursor) !== token) return null;
  return cursor;
}
