import { execFileSync } from 'node:child_process';
import { createHash } from 'node:crypto';
import { readFileSync } from 'node:fs';
import { fileURLToPath } from 'node:url';
import { z } from 'zod';

const replaySummary = z.object({
  collection: z.literal('gazette-regulatory-lifecycle'),
  manifestSha256: z.string().regex(/^[a-f0-9]{64}$/u),
});

export function readVerifiedGazetteLifecycle(path: string): unknown {
  const verifier = fileURLToPath(new URL('../gazette-regulatory-lifecycle.py', import.meta.url));
  const summary = replaySummary.parse(JSON.parse(execFileSync('python3', ['-B', verifier, '--verify-archive', path],
    { encoding: 'utf8', timeout: 300_000 })));
  const bytes = readFileSync(path);
  if (createHash('sha256').update(bytes).digest('hex') !== summary.manifestSha256) {
    throw new Error('The Gazette lifecycle manifest changed after independent replay.');
  }
  return JSON.parse(bytes.toString('utf8'));
}
