/** Reconcile registry declarations against real Workflow instances and R2
 * receipts from the last 72 hours. Read-only: it never starts or changes a
 * workflow. Verdicts: match, declared-no-receipts, receipts-no-declaration,
 * pattern-mismatch, incomplete-read, or unverified (grey: excluded from both
 * match and drift counts).
 *
 * Run: bun services/pipeline-control/scripts/reconcile.ts [--hours 72]
 * Writes docs/evidence/<date>/pipeline-control-drift.json and prints a table.
 */
import { execFileSync } from 'node:child_process';
import { mkdirSync, readFileSync, writeFileSync } from 'node:fs';
import { homedir } from 'node:os';
import { dirname, join, relative } from 'node:path';
import { fileURLToPath } from 'node:url';
import { jobFiles } from '../jobs/index.generated';
import { jobSchema, renderInstance, renderReceipt, type JobFile } from '../registry';
import { parseCron } from '../scheduler';

const service = join(dirname(fileURLToPath(import.meta.url)), '..');
const repo = join(service, '..', '..');
const account = 'ad5ec479b9a421faa2ed06c3d1c2b23a';
const bucket = 'civicsignal-stage-weekly';
const hoursIndex = process.argv.indexOf('--hours');
const hours = hoursIndex > 0 ? Number(process.argv[hoursIndex + 1]) : 72;
const since = Date.now() - hours * 3600_000;
const MAX_DESCRIBES = 40;

const jobs: JobFile[] = Object.values(jobFiles).map(value => jobSchema.parse(value))
  .sort((a, b) => a.id.localeCompare(b.id));
const token = /oauth_token = "([^"]+)"/u.exec(readFileSync(join(homedir(), '.wrangler/config/default.toml'), 'utf8'))?.[1];
if (!token) throw new Error('No OAuth token in the wrangler config.');

interface Instance { id: string; created_on?: string; started_on?: string; ended_on?: string; status?: string }
interface Listing { instances: Instance[]; complete: boolean; note: string }

/** Each owner's archive bucket, read from its wrangler config (the same source
 * the deploy uses). Multiple buckets are ambiguous and leave receipts unverified. */
const bucketCache = new Map<string, { bucket: string | null; note: string }>();
function bucketFor(owner: string) {
  const cached = bucketCache.get(owner);
  if (cached) return cached;
  let result: { bucket: string | null; note: string };
  try {
    const text = readFileSync(join(repo, 'services', owner, 'wrangler.jsonc'), 'utf8');
    const config = JSON.parse(text.replace(/^\s*\/\/.*$/gmu, '').replace(/,\s*([}\]])/gu, '$1')) as
      { r2_buckets?: { binding?: string; bucket_name?: string }[] };
    const buckets = config.r2_buckets ?? [];
    const archive = buckets.find(entry => entry.binding === 'ARCHIVE') ?? buckets[0];
    result = buckets.length > 1
      ? { bucket: null, note: `ambiguous: ${owner} binds ${buckets.map(entry => entry.binding + '=' + entry.bucket_name).join(', ')}` }
      : { bucket: archive?.bucket_name ?? null, note: archive?.bucket_name ? `r2_buckets ${archive.binding} in services/${owner}/wrangler.jsonc` : 'no R2 bucket declared' };
  } catch {
    result = { bucket: null, note: 'no readable wrangler config for ' + owner };
  }
  bucketCache.set(owner, result);
  return result;
}

const instanceCache = new Map<string, Listing>();
function listInstances(workflow: string): Listing {
  const cached = instanceCache.get(workflow);
  if (cached) return cached;
  try {
    const output = execFileSync('bunx', ['wrangler', 'workflows', 'instances', 'list', workflow, '--json'],
      { encoding: 'utf8', env: { ...process.env, CLOUDFLARE_ACCOUNT_ID: account }, stdio: ['ignore', 'pipe', 'pipe'], timeout: 120_000 });
    const instances = JSON.parse(output) as Instance[];
    // The CLI returns one page and exposes no cursor: more than 1000 rows means a truncated read.
    const listing = { instances, complete: instances.length < 1000, note: `wrangler workflows instances list ${workflow} (one page, ${instances.length} rows)` };
    instanceCache.set(workflow, listing);
    return listing;
  } catch (error) {
    const listing = { instances: [], complete: false,
      note: `instances unreadable for ${workflow}: ${(error instanceof Error ? error.message : String(error)).slice(0, 160)}` };
    instanceCache.set(workflow, listing);
    return listing;
  }
}

interface Receipt { key: string; last_modified: string }
interface ReceiptListing { receipts: Receipt[]; pages: number; truncated: boolean; note: string }

const receiptCache = new Map<string, ReceiptListing>();
async function listReceipts(bucketName: string, prefix: string): Promise<ReceiptListing> {
  const cacheKey = bucketName + '/' + prefix;
  const cached = receiptCache.get(cacheKey);
  if (cached) return cached;
  const receipts: Receipt[] = [];
  let cursor = '';
  let pages = 0;
  let truncated = false;
  for (;;) {
    const url = new URL(`https://api.cloudflare.com/client/v4/accounts/${account}/r2/buckets/${bucketName}/objects`);
    url.searchParams.set('prefix', prefix);
    url.searchParams.set('per_page', '1000');
    if (cursor) url.searchParams.set('cursor', cursor);
    const response = await fetch(url, { headers: { authorization: `Bearer ${token}` } });
    if (!response.ok) { truncated = true; break; }
    const body = await response.json() as { result?: Receipt[]; result_info?: { cursor?: string } };
    receipts.push(...(body.result ?? []));
    pages++;
    cursor = body.result_info?.cursor ?? '';
    if (!cursor || pages >= 20) { truncated = pages >= 20 && Boolean(cursor); break; }
  }
  const listing = { receipts, pages, truncated, note: `R2 list ${bucketName}/${prefix} (${pages} page(s))` };
  receiptCache.set(cacheKey, listing);
  return listing;
}

function describe(workflow: string, id: string) {
  const output = execFileSync('bunx', ['wrangler', 'workflows', 'instances', 'describe', workflow, id, '--json'],
    { encoding: 'utf8', env: { ...process.env, CLOUDFLARE_ACCOUNT_ID: account }, stdio: ['ignore', 'pipe', 'pipe'], timeout: 120_000 });
  return JSON.parse(output) as { params?: unknown; status?: string };
}

const prefixOf = (pattern: string) => pattern.slice(0, pattern.indexOf('{'));
const expectedAt = (id: string, prefix: string) => /^[0-9]+$/u.test(id.slice(prefix.length)) ? Number(id.slice(prefix.length)) : null;
const inWindow = (iso: string | undefined) => Boolean(iso && Date.parse(iso) >= since);
const wildcard = (declared: unknown, actual: unknown): boolean => {
  if (typeof declared === 'string' && /^(inherited-from-parent|parent)$/u.test(declared)) return true;
  if (declared && typeof declared === 'object' && actual && typeof actual === 'object') {
    return Object.entries(declared as Record<string, unknown>).every(([key, value]) => wildcard(value, (actual as Record<string, unknown>)[key]));
  }
  return JSON.stringify(declared) === JSON.stringify(actual);
};

let describes = 0;
const report: Record<string, unknown>[] = [];
const verdicts: Record<string, number> = {};
const correctionCandidates: string[] = [];

for (const job of jobs) {
  const pattern = job.instance;
  const prefix = prefixOf(pattern);
  const listing = listInstances(job.target.workflow);
  const recent = listing.instances.filter(instance => inWindow(instance.created_on));
  const matching = recent.filter(instance => instance.id.startsWith(prefix) && expectedAt(instance.id, prefix) !== null);
  const nonmatching = recent.filter(instance => instance.id.startsWith(prefix) && expectedAt(instance.id, prefix) === null);
  const receiptPrefix = prefixOf(job.receiptKey);
  const location = bucketFor(job.owner);
  const receipts = location.bucket ? await listReceipts(location.bucket, receiptPrefix)
    : { receipts: [], pages: 0, truncated: false, note: 'receipts unverified: ' + location.note };
  const recentReceipts = receipts.receipts.filter(receipt => inWindow(receipt.last_modified));
  const receiptKeys = new Set(receipts.receipts.map(receipt => receipt.key));
  // Only a completed instance owes a receipt; an errored run is a run failure, not a declaration drift.
  const expectedAbsent = matching.filter(instance => instance.status === 'complete' &&
    !receiptKeys.has(renderReceipt(job, instance.id, expectedAt(instance.id, prefix) ?? undefined))).map(instance => instance.id);
  const instanceStatuses: Record<string, number> = {};
  for (const instance of matching) instanceStatuses[instance.status ?? 'unknown'] = (instanceStatuses[instance.status ?? 'unknown'] ?? 0) + 1;

  const params: { checked: number; mismatched: string[]; note: string } = { checked: 0, mismatched: [], note: 'no matching instance to describe' };
  let windowMaxDelayMinutes: number | null = null;
  const sortedMatching = [...matching].sort((a, b) => (b.created_on ?? '').localeCompare(a.created_on ?? ''));
  for (const instance of sortedMatching) {
    const at = expectedAt(instance.id, prefix);
    if (at !== null && instance.created_on) {
      const delay = (Date.parse(instance.created_on) - at) / 60_000;
      windowMaxDelayMinutes = Math.max(windowMaxDelayMinutes ?? delay, delay);
    }
    if (describes >= MAX_DESCRIBES) continue;
    describes++;
    try {
      const detail = describe(job.target.workflow, instance.id);
      params.checked++;
      if (!wildcard(job.params, detail.params ?? {})) params.mismatched.push(instance.id + ' ' + JSON.stringify(detail.params));
    } catch { params.note = 'describe failed for ' + instance.id; }
  }
  if (params.checked) params.note = 'compared ' + params.checked + ' described instance(s)';

  const readable = listing.note.startsWith('wrangler') && Boolean(location.bucket);
  let verdict: string;
  if ((listing.complete && listing.instances.length >= 1000) || receipts.truncated) verdict = 'incomplete-read';
  else if (!readable) verdict = 'unverified';
  else if (!matching.length && !recentReceipts.length) verdict = 'unverified';
  else if (matching.length && !recentReceipts.length) verdict = 'declared-no-receipts';
  else if (!matching.length && recentReceipts.length) verdict = 'receipts-no-declaration';
  else if (nonmatching.length || params.mismatched.length || expectedAbsent.length) verdict = 'pattern-mismatch';
  else verdict = 'match';
  verdicts[verdict] = (verdicts[verdict] ?? 0) + 1;
  if (verdict !== 'match' && verdict !== 'unverified') correctionCandidates.push(job.id + ': ' + verdict);

  report.push({
    job: job.id, family: job.family, collection: job.collection,
    declared: { instance: pattern, receipt: job.receiptKey, starts: job.starts, params: job.params,
      graceMinutes: job.expectedWindow.graceMinutes, cron: job.starts.kind === 'cron' ? job.starts.crons : job.starts.kind === 'coordinator' ? job.starts.cron : null },
    window: { hours, since: new Date(since).toISOString(), checkedAt: new Date().toISOString() },
    read: { instances: { complete: listing.complete, source: listing.note },
      receipts: { bucket: location.bucket, pages: receipts.pages, truncated: receipts.truncated, source: receipts.note } },
    receiptsFound: recentReceipts.length ? { count: recentReceipts.length,
      first: recentReceipts.map(r => r.key).sort()[0], last: recentReceipts.map(r => r.key).sort().slice(-1)[0] } : null,
    matchingIds: matching.map(instance => instance.id),
    instanceStatuses,
    nonmatchingIds: nonmatching.map(instance => instance.id).slice(0, 5),
    expectedButAbsent: expectedAbsent,
    params,
    windowMaxDelayMinutes,
    graceExceeded: windowMaxDelayMinutes !== null && windowMaxDelayMinutes > job.expectedWindow.graceMinutes,
    verdict,
  });
}

const counts = { jobsChecked: jobs.length, matched: verdicts.match ?? 0, mismatched: (verdicts['pattern-mismatch'] ?? 0) + (verdicts['declared-no-receipts'] ?? 0) + (verdicts['receipts-no-declaration'] ?? 0), incomplete: verdicts['incomplete-read'] ?? 0, unverified: verdicts.unverified ?? 0 };
const date = new Date().toISOString().slice(0, 10);
const out = join(repo, 'docs/evidence', date);
mkdirSync(out, { recursive: true });
writeFileSync(join(out, 'pipeline-control-drift.json'), JSON.stringify({ hours, since: new Date(since).toISOString(), checkedAt: new Date().toISOString(), counts, verdicts, jobs: report }, null, 2) + '\n');
console.log(JSON.stringify({ counts, verdicts }));
for (const entry of report) {
  if (entry.verdict !== 'match') console.log(`${entry.job} | ${entry.verdict} | matching=${(entry.matchingIds as string[]).length} receipts=${(entry.receiptsFound as { count: number } | null)?.count ?? 0} absent=${(entry.expectedButAbsent as string[]).length}`);
}
for (const candidate of correctionCandidates) console.log('candidate: ' + candidate);
console.log('report: ' + relative(repo, join(out, 'pipeline-control-drift.json')));
