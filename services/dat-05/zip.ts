/**
 * Reads the single HYDAT member out of the retained zip without downloading it
 * twice: the zip's central directory is parsed from the retained bytes, and the
 * member is streamed through its compressed range.
 */
import { u16le as u16, u32le as u32 } from './bytes';
import type { ByteSource } from './sqlite';

const EOCD = 0x06054b50;
const CENTRAL = 0x02014b50;
const LOCAL = 0x04034b50;

export interface ZipEntry {
  name: string;
  method: number;
  compressedBytes: number;
  bytes: number;
  crc32: number;
  localOffset: number;
}

export interface ZipMember extends ZipEntry {
  dataOffset: number;
}

/**
 * Parses the central directory and returns its entries without touching the
 * member data. This is the bounded read a source check uses: the tail of the
 * archive plus the directory, a few kilobytes, never the 280 MB payload.
 */
export async function zipDirectory(source: ByteSource): Promise<ZipEntry[]> {
  if (source.size < 22) throw new Error('The zip is too small.');
  const tailLength = Math.min(source.size, 22 + 0xffff);
  const tail = await source.read(source.size - tailLength, tailLength);
  let eocd = -1;
  for (let index = tailLength - 22; index >= 0; index--) {
    if (u32(tail, index) === EOCD) { eocd = index; break; }
  }
  if (eocd < 0) throw new Error('The zip end-of-central-directory record is missing.');
  const entries = u16(tail, eocd + 10);
  const directoryBytes = u32(tail, eocd + 12);
  const directoryOffset = u32(tail, eocd + 16);
  if (directoryOffset === 0xffffffff || directoryBytes === 0xffffffff) throw new Error('Zip64 archives are not supported.');
  if (directoryOffset + directoryBytes > source.size) throw new Error('The zip central directory is outside the file.');
  const directory = await source.read(directoryOffset, directoryBytes);
  const found: ZipEntry[] = [];
  let cursor = 0;
  for (let index = 0; index < entries; index++) {
    if (cursor + 46 > directory.length || u32(directory, cursor) !== CENTRAL) throw new Error('Invalid zip central directory entry.');
    const method = u16(directory, cursor + 10);
    const crc32 = u32(directory, cursor + 16);
    const compressedBytes = u32(directory, cursor + 20);
    const bytes = u32(directory, cursor + 24);
    const nameLength = u16(directory, cursor + 28);
    const extraLength = u16(directory, cursor + 30);
    const commentLength = u16(directory, cursor + 32);
    const localOffset = u32(directory, cursor + 42);
    if (compressedBytes === 0xffffffff || bytes === 0xffffffff || localOffset === 0xffffffff) {
      throw new Error('Zip64 entries are not supported.');
    }
    const name = new TextDecoder().decode(directory.subarray(cursor + 46, cursor + 46 + nameLength));
    found.push({ name, method, compressedBytes, bytes, crc32, localOffset });
    cursor += 46 + nameLength + extraLength + commentLength;
  }
  return found;
}

/** Resolves each central-directory entry's local header into a data offset. */
export async function zipMembers(source: ByteSource): Promise<ZipMember[]> {
  const members: ZipMember[] = [];
  for (const entry of await zipDirectory(source)) {
    const local = await source.read(entry.localOffset, 30);
    if (u32(local, 0) !== LOCAL) throw new Error('Invalid zip local header.');
    const dataOffset = entry.localOffset + 30 + u16(local, 26) + u16(local, 28);
    if (dataOffset + entry.compressedBytes > source.size) throw new Error('Zip member data is outside the file.');
    members.push({ ...entry, dataOffset });
  }
  return members;
}

/** Streams a byte range through a ReadableStream, one read at a time. */
export function sourceStream(source: ByteSource, offset: number, length: number, block = 1024 * 1024): ReadableStream<Uint8Array> {
  let position = offset;
  const end = offset + length;
  return new ReadableStream({
    async pull(controller) {
      if (position >= end) { controller.close(); return; }
      const count = Math.min(block, end - position);
      controller.enqueue(await source.read(position, count));
      position += count;
    },
  });
}

/** The member's uncompressed bytes as a stream, bounded to `bound` bytes. */
export function memberStream(source: ByteSource, member: ZipMember, bound: number): ReadableStream<Uint8Array> {
  const raw = sourceStream(source, member.dataOffset, member.compressedBytes);
  const decoded = member.method === 0 ? raw
    : member.method === 8 ? raw.pipeThrough(new DecompressionStream('deflate-raw'))
      : (() => { throw new Error(`Unsupported zip compression method: ${member.method}`); })();
  let total = 0;
  return decoded.pipeThrough(new TransformStream<Uint8Array, Uint8Array>({
    transform(chunk, controller) {
      total += chunk.byteLength;
      if (total > bound) throw new Error(`The zip member exceeds its ${bound}-byte bound.`);
      controller.enqueue(chunk);
    },
    flush() {
      if (total !== member.bytes) throw new Error(`The zip member decoded to ${total} bytes, not ${member.bytes}.`);
    },
  }));
}
