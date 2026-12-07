/** Validate the pipeline-control registry against every wrangler config.
 * Fails when a registry entry drifts from a wrangler cron, or when any cron in
 * any wrangler config has no job file. */
import { readdirSync, readFileSync, existsSync } from 'node:fs';
import { dirname, join, relative } from 'node:path';
import { fileURLToPath } from 'node:url';
import { jobCrons, jobSchema, renderInstance, renderReceipt, type JobFile } from '../registry';

const service = join(dirname(fileURLToPath(import.meta.url)), '..');
const repo = join(service, '..', '..');

/** Strip // and /* *\/ comments and trailing commas from JSONC. */
export function parseJsonc(text: string): unknown {
  let out = '';
  let index = 0;
  let inString = false;
  while (index < text.length) {
    const char = text[index] ?? '';
    const next = text[index + 1] ?? '';
    if (inString) {
      out += char;
      if (char === '\\') { out += next; index += 2; continue; }
      if (char === '"') inString = false;
      index++;
      continue;
    }
    if (char === '"') { inString = true; out += char; index++; continue; }
    if (char === '/' && next === '/') { while (index < text.length && text[index] !== '\n') index++; continue; }
    if (char === '/' && next === '*') {
      index += 2;
      while (index < text.length && !(text[index] === '*' && text[index + 1] === '/')) index++;
      index += 2;
      continue;
    }
    out += char;
    index++;
  }
  return JSON.parse(out.replace(/,(\s*[}\]])/gu, '$1'));
}

interface Config { path: string; name: string; crons: string[] }

function configs(directory: string): Config[] {
  const found: Config[] = [];
  for (const entry of readdirSync(directory, { withFileTypes: true })) {
    const path = join(directory, entry.name);
    if (entry.isDirectory()) { found.push(...configs(path)); continue; }
    if (entry.name !== 'wrangler.jsonc' && entry.name !== 'wrangler.json') continue;
    const value = parseJsonc(readFileSync(path, 'utf8')) as { name?: string; triggers?: { crons?: string[] } };
    if (!value.name) continue;
    found.push({ path: relative(repo, path), name: value.name, crons: value.triggers?.crons ?? [] });
  }
  return found.sort((a, b) => a.path.localeCompare(b.path));
}

function* jobPaths(directory: string): Generator<string> {
  if (!existsSync(directory)) return;
  for (const entry of readdirSync(directory, { withFileTypes: true })) {
    const path = join(directory, entry.name);
    if (entry.isDirectory()) yield* jobPaths(path);
    else if (entry.name.endsWith('.json')) yield path;
  }
}

/** Receipt identity is the key pattern before its first placeholder, with the
 * instance pattern expanded: two distinct jobs must never share it, or one can
 * overwrite the other's receipt object. */
export function receiptPrefixProblems(jobs: JobFile[]): string[] {
  const problems: string[] = [];
  const owners = new Map<string, string>();
  for (const job of [...jobs].sort((a, b) => a.id.localeCompare(b.id))) {
    const pattern = job.receiptKey.replaceAll('{instanceId}', job.instance);
    const placeholder = pattern.indexOf('{');
    const prefix = placeholder === -1 ? pattern : pattern.slice(0, placeholder);
    const owner = owners.get(prefix);
    if (owner) problems.push(`receipt key prefix "${prefix}" is shared by ${owner} and ${job.id}`);
    else owners.set(prefix, job.id);
  }
  return problems;
}

/** Identity is rendered for a real occurrence, not stored as a pattern: a job
 * whose instance or receipt cannot be rendered admits an unqueryable run. */
export function identityProblems(job: JobFile): string[] {
  const problems: string[] = [];
  const sample = 0;
  let instance = 'sample-instance';
  try { instance = renderInstance(job, sample); }
  catch (error) { problems.push(error instanceof Error ? error.message : String(error)); }
  try { renderReceipt(job, instance, sample); }
  catch (error) { problems.push(error instanceof Error ? error.message : String(error)); }
  return problems;
}

const all = configs(join(repo, 'services'));
const byName = new Map(all.map(config => [config.name, config]));
const problems: string[] = [];
const jobs: JobFile[] = [];
const ids = new Set<string>();

for (const path of jobPaths(join(service, 'jobs'))) {
  const raw = JSON.parse(readFileSync(path, 'utf8'));
  const parsed = jobSchema.safeParse(raw);
  if (!parsed.success) { problems.push(relative(repo, path) + ': ' + parsed.error.issues.map(issue => issue.path.join('.') + ' ' + issue.message).join('; ')); continue; }
  if (ids.has(parsed.data.id)) problems.push('duplicate job id ' + parsed.data.id);
  ids.add(parsed.data.id);
  for (const problem of identityProblems(parsed.data)) problems.push(relative(repo, path) + ': ' + problem);
  jobs.push(parsed.data);
}

problems.push(...receiptPrefixProblems(jobs));

// Every job's schedule must exist on the service (or coordinator) it names.
for (const job of jobs) {
  for (const cron of jobCrons(job)) {
    const owner = job.starts.kind === 'coordinator' ? job.starts.coordinator : job.target.service;
    const config = byName.get(owner);
    if (!config) { problems.push(`${job.id}: unknown schedule owner ${owner}`); continue; }
    if (!config.crons.includes(cron)) problems.push(`${job.id}: cron "${cron}" is not configured on ${owner} (${config.path})`);
  }
}

// The scheduler's own tick is not a pipeline: it starts jobs rather than being
// one, so no registry job can represent it. It is excluded from coverage and
// from the pipeline trigger count, but reported so every cron is accounted for.
const scheduler = 'civicsignal-stage-pipeline-control';

// Every configured cron must be represented by at least one job.
for (const config of all) {
  if (config.name === scheduler) continue;
  for (const cron of config.crons) {
    const covered = jobs.some(job => job.target.service === config.name && jobCrons(job).includes(cron)) ||
      jobs.some(job => job.starts.kind === 'coordinator' && job.starts.coordinator === config.name && job.starts.cron === cron);
    if (!covered) problems.push(`unrepresented cron "${cron}" on ${config.name} (${config.path})`);
  }
}

const triggers = all.filter(config => config.name !== scheduler)
  .reduce((sum, config) => sum + config.crons.length, 0);
const schedulerTicks = all.filter(config => config.name === scheduler)
  .reduce((sum, config) => sum + config.crons.length, 0);
if (problems.length) {
  for (const problem of problems) console.error(problem);
  console.error(`${problems.length} registry problem(s)`);
  process.exit(1);
}
console.log(JSON.stringify({ configs: all.length, triggers, schedulerTicks, jobs: jobs.length,
  coordinatorChildren: jobs.filter(job => job.starts.kind === 'coordinator').length,
  manual: jobs.filter(job => job.starts.kind === 'manual').length }));
