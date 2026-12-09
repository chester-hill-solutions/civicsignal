/** Bounds-checked byte reads shared by the SQLite reader and the zip reader. */

export function byte(data: Uint8Array, index: number): number {
  const value = data[index];
  if (value === undefined) throw new Error('Read past the end of a retained object.');
  return value;
}

export const u16be = (data: Uint8Array, offset: number) => (byte(data, offset) << 8) | byte(data, offset + 1);

export const u32be = (data: Uint8Array, offset: number) =>
  ((byte(data, offset) << 24) | (byte(data, offset + 1) << 16) | (byte(data, offset + 2) << 8) | byte(data, offset + 3)) >>> 0;

export const u16le = (data: Uint8Array, offset: number) => byte(data, offset) | (byte(data, offset + 1) << 8);

export const u32le = (data: Uint8Array, offset: number) =>
  (byte(data, offset) | (byte(data, offset + 1) << 8) | (byte(data, offset + 2) << 16) | (byte(data, offset + 3) << 24)) >>> 0;
