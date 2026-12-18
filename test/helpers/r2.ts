/** A minimal in-memory R2 bucket for exercising archive code without workerd. */
type Stored = { bytes: Uint8Array; etag: string };

export function memoryR2() {
  const objects = new Map<string, Stored>();
  const writes: string[] = [];
  let next = 0;
  const etagOf = (bytes: Uint8Array) => {
    // R2 etags are opaque; a counter keeps them distinct per stored object.
    return `etag-${next++}-${bytes.byteLength}`;
  };
  const bucket = {
    async put(key: string, value: Uint8Array | string | ReadableStream, options?: {
      onlyIf?: { etagDoesNotMatch?: string; etagMatches?: string };
      httpMetadata?: { contentType?: string };
    }) {
      const bytes = typeof value === 'string' ? new TextEncoder().encode(value)
        : value instanceof Uint8Array ? value.slice()
          : new Uint8Array(await new Response(value).arrayBuffer());
      const existing = objects.get(key);
      if (options?.onlyIf?.etagDoesNotMatch === '*' && existing) return null;
      if (options?.onlyIf?.etagMatches && existing?.etag !== options.onlyIf.etagMatches) return null;
      const stored = { bytes, etag: etagOf(bytes) };
      objects.set(key, stored);
      writes.push(key);
      return { key, size: bytes.byteLength, etag: stored.etag, httpMetadata: options?.httpMetadata ?? {} };
    },
    async get(key: string, options?: { range?: { offset: number; length: number } }) {
      const stored = objects.get(key);
      if (!stored) return null;
      const range = options?.range;
      const bytes = range ? stored.bytes.slice(range.offset, range.offset + range.length) : stored.bytes;
      return {
        key, size: stored.bytes.byteLength, etag: stored.etag,
        range: range ?? null,
        async arrayBuffer() { return bytes.slice().buffer; },
        async text() { return new TextDecoder().decode(bytes); },
        async json() { return JSON.parse(new TextDecoder().decode(bytes)); },
        body: new Response(bytes).body ?? new ReadableStream({ start(controller) { controller.close(); } }),
      };
    },
    async head(key: string) {
      const stored = objects.get(key);
      return stored ? { key, size: stored.bytes.byteLength, etag: stored.etag } : null;
    },
    async list(options: { prefix?: string; delimiter?: string; cursor?: string } = {}) {
      const prefix = options.prefix ?? '';
      const keys = [...objects.keys()].filter(key => key.startsWith(prefix)).sort();
      const start = options.cursor ? Number(options.cursor) : 0;
      const pageSize = 1000;
      const page = keys.slice(start, start + pageSize);
      const delimited = new Set<string>();
      const listed: { key: string; size: number; etag: string }[] = [];
      for (const key of page) {
        if (options.delimiter) {
          const rest = key.slice(prefix.length);
          const index = rest.indexOf(options.delimiter);
          if (index >= 0) { delimited.add(prefix + rest.slice(0, index + 1)); continue; }
        }
        const stored = objects.get(key);
        if (stored) listed.push({ key, size: stored.bytes.byteLength, etag: stored.etag });
      }
      const truncated = start + pageSize < keys.length;
      return { objects: listed, delimitedPrefixes: [...delimited].sort(), truncated,
        ...(truncated ? { cursor: String(start + pageSize) } : {}) };
    },
    async delete(keys: string | string[]) {
      for (const key of Array.isArray(keys) ? keys : [keys]) objects.delete(key);
    },
  };
  return { bucket: bucket as unknown as R2Bucket, objects, writes: () => writes, keys: () => [...objects.keys()].sort() };
}
