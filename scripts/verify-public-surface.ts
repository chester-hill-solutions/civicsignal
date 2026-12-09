#!/usr/bin/env bun
/**
 * Post-deploy verification of the one public surface.
 *
 * `cf deploy` can report a new version while the custom domain still serves an
 * older one — or while another checkout deploys older code over it. This script
 * asks the hostname what it actually serves, unauthenticated, and fails on any
 * drift from docs/PUBLIC-SURFACE.md.
 *
 *     bun scripts/verify-public-surface.ts
 *     CIVICSIGNAL_PUBLIC_ORIGIN=http://127.0.0.1:8787 bun scripts/verify-public-surface.ts
 *
 * Nine GETs, no credentials, no data mutation. Exit 1 lists every mismatch.
 */
const baseOrigin = (process.env.CIVICSIGNAL_PUBLIC_ORIGIN ?? 'https://civicsignal.chesterhillsolutions.ca').replace(/\/+$/u, '');
const userAgent = 'civicsignal-surface-verify/1.0';

export {};

interface Check {
  path: string;
  status: number;
  contentType: RegExp;
  /** The response must not carry a Location header: discovery is served here. */
  noLocation?: boolean;
  /** Return a failure message when the body does not prove what it should. */
  body?: (text: string) => string | null;
}

const checks: Check[] = [
  {
    path: '/', status: 200, contentType: /text\/html/u,
    body: (text) => text.includes('CivicSignal') ? null : 'landing page does not name the product',
  },
  {
    path: '/llms.txt', status: 200, contentType: /^text\/plain; charset=UTF-8$/iu, noLocation: true,
    body: (text) => text.startsWith('# CivicSignal') ? null : 'llms.txt does not start with the product heading',
  },
  {
    path: '/.well-known/civicsignal.json', status: 200, contentType: /application\/json/u, noLocation: true,
    body: (text) => {
      try {
        const manifest = JSON.parse(text) as { baseUrl?: string };
        return manifest.baseUrl === baseOrigin ? null : `manifest baseUrl is ${String(manifest.baseUrl)}, expected ${baseOrigin}`;
      } catch { return 'manifest is not JSON'; }
    },
  },
  {
    path: '/auth.md', status: 200, contentType: /text\/markdown/u, noLocation: true,
    body: (text) => text.includes('CivicSignal authentication') ? null : 'auth guide is missing its heading',
  },
  {
    path: '/docs/agents.md', status: 200, contentType: /text\/markdown/u, noLocation: true,
    body: (text) => text.includes('CivicSignal agent guide') ? null : 'agent guide is missing its heading',
  },
  {
    path: '/api/pipelines', status: 200, contentType: /application\/json/u,
    body: (text) => {
      try {
        const inventory = JSON.parse(text) as { pipelines?: unknown[] };
        return Array.isArray(inventory.pipelines) && inventory.pipelines.length > 0 ? null : 'pipeline inventory has no pipelines';
      } catch { return 'pipeline inventory is not JSON'; }
    },
  },
  {
    path: '/api/parlvu/live', status: 401, contentType: /application\/json/u,
    body: (text) => text.includes('KEY_REQUIRED') ? null : 'ParlVu route did not answer KEY_REQUIRED',
  },
  {
    path: '/api/hydat/station/05JA004', status: 200, contentType: /application\/json/u,
    body: (text) => text.includes('Data Source: Environment and Climate Change Canada') ? null : 'HYDAT response lost its attribution',
  },
  { path: '/workspaces', status: 302, contentType: /./u },
];

async function fetchCheck(check: Check): Promise<string | null> {
  const url = `${baseOrigin}${check.path}`;
  let response: Response;
  try {
    response = await fetch(url, {
      headers: { 'User-Agent': userAgent, Accept: '*/*' },
      redirect: 'manual',
      signal: AbortSignal.timeout(15_000),
    });
  } catch (error) {
    return `${check.path}: request failed (${error instanceof Error ? error.message : 'unknown'})`;
  }
  if (response.status !== check.status) return `${check.path}: status ${response.status}, expected ${check.status}`;
  const location = response.headers.get('location');
  if (check.noLocation && location) return `${check.path}: unexpected Location ${location}`;
  if (location && check.path === '/workspaces' && !location.includes('/sign-in')) return `${check.path}: redirects to ${location}`;
  const contentType = response.headers.get('content-type') ?? '';
  if (check.contentType.source !== '.' && !check.contentType.test(contentType)) {
    return `${check.path}: content-type ${contentType || '(none)'}`;
  }
  if (check.body) {
    const failure = check.body(await response.text());
    if (failure) return `${check.path}: ${failure}`;
  }
  return null;
}

/**
 * A version switch can trail the deployment record by a few seconds, so a
 * failure is retried before it is reported. A genuinely stale surface still
 * fails every attempt.
 */
const attempts = Number(process.env.CIVICSIGNAL_VERIFY_ATTEMPTS ?? '5');
const retryDelayMs = Number(process.env.CIVICSIGNAL_VERIFY_RETRY_MS ?? '2000');

async function runAll(): Promise<string[]> {
  const failures: string[] = [];
  for (const check of checks) {
    const failure = await fetchCheck(check);
    if (failure) failures.push(failure);
    if (process.env.CIVICSIGNAL_VERIFY_QUIET !== '1') {
      console.log(`${failure ? 'FAIL' : ' OK '} ${String(check.status).padEnd(3)} ${baseOrigin}${check.path}`);
    }
  }
  return failures;
}

let failures: string[] = [];
for (let attempt = 1; attempt <= attempts; attempt++) {
  failures = await runAll();
  if (failures.length === 0) break;
  if (attempt < attempts) {
    console.log(`attempt ${attempt}/${attempts} saw ${failures.length} mismatch(es); retrying in ${retryDelayMs} ms`);
    await new Promise((resolve) => setTimeout(resolve, retryDelayMs));
  }
}

if (failures.length > 0) {
  console.error(`\npublic surface verification failed (${failures.length}/${checks.length}):`);
  for (const failure of failures) console.error(`  - ${failure}`);
  process.exitCode = 1;
} else {
  console.log(`\npublic surface verified: ${checks.length}/${checks.length} checks against ${baseOrigin}`);
}