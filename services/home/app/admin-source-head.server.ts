import { CORPUS_REPO } from '../../../src/ingest/source';
import { SourceHeadError, type SourceHeadErrorCode, type SourceHeadSend } from '../../../src/ingest/source-head';

const publisherRefUrl = `https://github.com/${CORPUS_REPO}.git/info/refs?service=git-upload-pack`;
const advertisementType = 'application/x-git-upload-pack-advertisement';
const maximumBytes = 64 * 1024;
const timeoutMs = 3_000;

function readMainReference(bytes: Uint8Array): string {
  const decoder = new TextDecoder('utf-8', { fatal: true, ignoreBOM: true });
  let offset = 0;

  function packet() {
    const prefix = decoder.decode(bytes.subarray(offset, offset + 4));
    if (!/^[0-9a-f]{4}$/iu.test(prefix)) throw new SourceHeadError('invalid-response');
    offset += 4;
    const length = Number.parseInt(prefix, 16);
    if (length === 0) return null;
    const end = offset + length - 4;
    if (length < 4 || end > bytes.length) throw new SourceHeadError('invalid-response');
    const data = decoder.decode(bytes.subarray(offset, end));
    offset = end;
    return data;
  }

  try {
    if (packet() !== '# service=git-upload-pack\n' || packet() !== null) {
      throw new SourceHeadError('invalid-response');
    }

    let revision: string | undefined;
    for (let line = packet(); line !== null; line = packet()) {
      const match = /^([0-9a-f]{40}) ([^\s\0]+)(?:\0[^\r\n\0]*)?\n?$/u.exec(line);
      if (!match) throw new SourceHeadError('invalid-response');
      if (match[2] !== 'refs/heads/main') continue;
      if (revision || /^0{40}$/u.test(match[1])) throw new SourceHeadError('invalid-response');
      revision = match[1];
    }

    if (!revision || offset !== bytes.length) throw new SourceHeadError('invalid-response');
    return revision;
  } catch {
    throw new SourceHeadError('invalid-response');
  }
}

function responseIssue(response: Response): SourceHeadErrorCode | undefined {
  if (response.status >= 300 && response.status <= 399) return 'redirect-refused';
  if (response.status !== 200) return 'http-refused';
  const mediaType = response.headers.get('content-type')?.split(';', 1)[0]?.trim().toLowerCase();
  if (mediaType !== advertisementType || !response.body) return 'invalid-response';
  const length = response.headers.get('content-length');
  if (length === null) return;
  if (!/^\d+$/u.test(length)) return 'invalid-response';
  if (Number(length) > maximumBytes) return 'response-too-large';
}

async function readAdvertisement(response: Response, signal: AbortSignal) {
  const reader = response.body?.getReader();
  if (!reader) throw new SourceHeadError('invalid-response');
  const buffer = new Uint8Array(maximumBytes);
  let size = 0;
  const cancel = () => { void reader.cancel().catch(() => {}); };
  signal.addEventListener('abort', cancel, { once: true });
  try {
    for (;;) {
      const { done, value } = await reader.read();
      if (signal.aborted) throw new SourceHeadError('timeout');
      if (done) return buffer.subarray(0, size);
      if (size + value.byteLength > maximumBytes) {
        cancel();
        throw new SourceHeadError('response-too-large');
      }
      buffer.set(value, size);
      size += value.byteLength;
    }
  } finally {
    signal.removeEventListener('abort', cancel);
    reader.releaseLock();
  }
}

async function fetchMainReference(send: SourceHeadSend, signal: AbortSignal) {
  try {
    const options: RequestInit & { cache: 'no-store' } = {
      method: 'GET',
      cache: 'no-store',
      redirect: 'manual',
      signal,
      headers: { Accept: advertisementType, 'Git-Protocol': 'version=0', 'User-Agent': 'CivicSignal-admin-freshness' },
    };
    const response = await send(publisherRefUrl, options);
    const issue = signal.aborted ? 'timeout' : responseIssue(response);
    if (issue) {
      void response.body?.cancel().catch(() => {});
      throw new SourceHeadError(issue);
    }
    return readMainReference(await readAdvertisement(response, signal));
  } catch (error) {
    if (error instanceof SourceHeadError) throw error;
    throw new SourceHeadError(signal.aborted ? 'timeout' : 'transport');
  }
}

/** Read only the advertised main ref. The deadline includes response streaming. */
export async function readStatutesSourceHead(send: SourceHeadSend = (url, init) => fetch(url, init)) {
  const controller = new AbortController();
  let timer: ReturnType<typeof setTimeout> | undefined;
  const timeout = new Promise<never>((_, reject) => {
    timer = setTimeout(() => {
      controller.abort();
      reject(new SourceHeadError('timeout'));
    }, timeoutMs);
  });
  try {
    return await Promise.race([fetchMainReference(send, controller.signal), timeout]);
  } finally {
    clearTimeout(timer);
  }
}
