import { Buffer } from 'node:buffer';
import { closeSync, constants, fstatSync, lstatSync, openSync, readSync, realpathSync } from 'node:fs';
import { dirname, isAbsolute, relative, resolve, sep } from 'node:path';
import { fileURLToPath } from 'node:url';
import { parseArgs } from 'node:util';
import { GAZETTE_QUALIFICATION_SCOPE, projectGazetteQualificationEvidence } from '../src/admin/gazette-qualification-evidence';
import { projectGazetteNativeOccurrenceEvidence } from '../services/gazette/qualification-binding';

const usage = 'Usage: bun --no-env-file scripts/gazette-qualification-preflight.ts --manifest <file> --observed <file> --receipt <file>';
const maxInputBytes = 512 * 1024;
const hostedStop = { hosted: 'STOP', hostedAuthorized: false } as const;

class InputError extends Error {
  constructor(readonly code: 'unsafe-path' | 'not-regular-file' | 'too-large' | 'invalid-json' | 'unreadable') {
    super(code);
  }
}

function readBoundedJson(fd: number): unknown {
  const bytes = Buffer.alloc(maxInputBytes + 1);
  let size = 0;
  while (size < bytes.length) {
    const count = readSync(fd, bytes, size, bytes.length - size, size);
    if (!count) break;
    size += count;
  }
  if (size > maxInputBytes) throw new InputError('too-large');
  try {
    return JSON.parse(new TextDecoder('utf-8', { fatal: true }).decode(bytes.subarray(0, size)));
  } catch {
    throw new InputError('invalid-json');
  }
}

function readArtifact(argument: string, root: string, device: number): unknown {
  if (argument === '-' || /^(?:[a-z][a-z\d+.-]*:|\/\/|\\)/iu.test(argument)) {
    throw new InputError('unsafe-path');
  }

  const path = resolve(argument);
  const fromRoot = relative(root, path);
  const parts = fromRoot.split(sep);
  if (!fromRoot || parts[0] === '..' || isAbsolute(fromRoot)) throw new InputError('unsafe-path');

  // Check every component before opening, including intermediate symlinks and other devices.
  let current = root;
  let expected;
  try {
    for (const part of parts.slice(0, -1)) {
      current = resolve(current, part);
      const directory = lstatSync(current);
      if (!directory.isDirectory() || directory.dev !== device) throw new InputError('unsafe-path');
    }
    expected = lstatSync(path);
  } catch (error) {
    if ((error as NodeJS.ErrnoException).code === 'ENOENT') return undefined;
    throw error;
  }
  if (!expected.isFile() || expected.nlink !== 1) throw new InputError('not-regular-file');
  if (expected.dev !== device) throw new InputError('unsafe-path');
  if (expected.size > maxInputBytes) throw new InputError('too-large');

  // No final symlink following, and a raced-in FIFO cannot block the open.
  const fd = openSync(path, constants.O_RDONLY | constants.O_NOFOLLOW | constants.O_NONBLOCK);
  try {
    const opened = fstatSync(fd);
    if (!opened.isFile() || opened.nlink !== 1 || opened.dev !== expected.dev || opened.ino !== expected.ino) {
      throw new InputError('not-regular-file');
    }
    if (opened.size > maxInputBytes) throw new InputError('too-large');
    return readBoundedJson(fd);
  } finally {
    closeSync(fd);
  }
}

function reportError(error: { code: string; input?: string; usage?: string }): number {
  console.log(JSON.stringify({
    scope: GAZETTE_QUALIFICATION_SCOPE, localEvidence: 'STOP', ...hostedStop, error,
  }));
  return 2;
}

async function main(args: string[]): Promise<number> {
  if (args.length === 1 && args[0] === '--help') {
    console.log(usage);
    return 0;
  }

  let paths;
  try {
    paths = parseArgs({
      args,
      options: {
        manifest: { type: 'string', multiple: true },
        observed: { type: 'string', multiple: true },
        receipt: { type: 'string', multiple: true },
      },
    }).values;
  } catch {
    return reportError({ code: 'invalid-arguments', usage });
  }

  const root = realpathSync(dirname(dirname(fileURLToPath(import.meta.url))));
  const device = lstatSync(root).dev;
  const inputs = new Map<string, string>();
  for (const [input, filenames] of Object.entries({
    manifest: paths.manifest, observedExport: paths.observed, receipt: paths.receipt,
  })) {
    if (filenames?.length !== 1 || !filenames[0]) {
      return reportError({ code: 'expected-one-file', input, usage });
    }
    inputs.set(input, filenames[0]);
  }

  const evidence: Record<string, unknown> = {};
  for (const [input, filename] of inputs) {
    try {
      evidence[input] = readArtifact(filename, root, device);
    } catch (error) {
      return reportError({ code: error instanceof InputError ? error.code : 'unreadable', input });
    }
  }

  const receipt = evidence.receipt;
  const nativeBinding = typeof receipt === 'object' && receipt !== null && !Array.isArray(receipt)
    && (receipt as Record<string, unknown>).kind === 'native-occurrence-binding';
  const summary = nativeBinding
    ? await projectGazetteNativeOccurrenceEvidence(evidence)
    : await projectGazetteQualificationEvidence(evidence);
  const complete = nativeBinding ? summary.state === 'complete-native-binding' : summary.state === 'complete-local-replay';
  console.log(JSON.stringify({ ...summary, localEvidence: complete ? 'GO' : 'STOP', ...hostedStop }));
  return complete ? 0 : 1;
}

try {
  process.exitCode = await main(process.argv.slice(2));
} catch {
  process.exitCode = reportError({ code: 'preflight-failed' });
}
