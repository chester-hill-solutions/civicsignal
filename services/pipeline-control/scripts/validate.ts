/** Validate the pipeline-control registry against every cf and wrangler config.
 * Fails when a registry entry drifts from a service cron, or when any cron in
 * any config has no job file. A worker with a cf config is read from cf. */
import { readdirSync, readFileSync, existsSync } from 'node:fs';
import { dirname, join, relative } from 'node:path';
import { fileURLToPath } from 'node:url';
import { jobCrons, jobSchema, renderInstance, renderReceipt, type JobFile } from '../registry';

const service = join(dirname(fileURLToPath(import.meta.url)), '..');
const repo = join(service, '..', '..');
const scheduler = 'civicsignal-stage-pipeline-control';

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

export interface Config { path: string; name: string; crons: string[] }

interface Token { value: string; string: boolean }

/** Length of the comment starting at index, or 0 when there is none. */
function commentLength(text: string, index: number): number {
  const next = text[index + 1] ?? '';
  if (text[index] !== '/' || (next !== '/' && next !== '*')) return 0;
  let end = index + 2;
  if (next === '/') { while (end < text.length && text[end] !== '\n') end++; return end - index; }
  while (end < text.length && !(text[end] === '*' && text[end + 1] === '/')) end++;
  return end + 2 - index;
}

/** A quoted string starting at index: its unescaped value and the index after it. */
function readString(text: string, index: number): { value: string; end: number } {
  const quote = text[index] ?? '';
  let value = '';
  let cursor = index + 1;
  while (cursor < text.length && text[cursor] !== quote) {
    if (text[cursor] === '\\') { value += text[cursor + 1] ?? ''; cursor += 2; continue; }
    value += text[cursor];
    cursor++;
  }
  return { value, end: cursor + 1 };
}

const word = /[A-Za-z0-9_$-]/u;

/** Split config source into words, string values and punctuation, dropping
 * whitespace and comments: enough to read a config literal without evaluating
 * it or importing cf. */
function tokens(text: string): Token[] {
  const out: Token[] = [];
  let index = 0;
  while (index < text.length) {
    const comment = commentLength(text, index);
    if (comment) { index += comment; continue; }
    const char = text[index] ?? '';
    if (/\s/u.test(char)) { index++; continue; }
    if (char === '"' || char === "'" || char === '`') {
      const { value, end } = readString(text, index);
      out.push({ value, string: true });
      index = end;
      continue;
    }
    if (word.test(char)) {
      let value = '';
      while (index < text.length && word.test(text[index] ?? '')) { value += text[index]; index++; }
      out.push({ value, string: false });
      continue;
    }
    out.push({ value: char, string: false });
    index++;
  }
  return out;
}

/** One step of bracket depth, so property scans can ignore nested objects. */
function depthAfter(value: string | undefined, depth: number): number {
  if (value === '{' || value === '[' || value === '(') return depth + 1;
  if (value === '}' || value === ']' || value === ')') return depth - 1;
  return depth;
}

/** Contents of the worker object in a token stream, or -1 when there is none. */
function workerRange(all: Token[]): { start: number; end: number } {
  const worker = all.findIndex((token, index) => !token.string && token.value === 'worker' &&
    all[index + 1]?.value === ':' && all[index + 2]?.value === '{');
  if (worker === -1) return { start: -1, end: -1 };
  let depth = 0;
  let end = worker + 2;
  for (; end < all.length; end++) {
    if (all[end]?.value === '{') depth++;
    else if (all[end]?.value === '}' && --depth === 0) break;
  }
  return { start: worker + 3, end };
}

/** A direct property of the worker object, ignoring nested binding objects. */
function workerName(all: Token[], start: number, end: number): string | undefined {
  let depth = 0;
  for (let index = start; index < end; index++) {
    const token = all[index];
    if (depth === 0 && !token?.string && token?.value === 'name' &&
      all[index + 1]?.value === ':' && all[index + 2]?.string) return all[index + 2]?.value;
    depth = depthAfter(token?.value, depth);
  }
  return undefined;
}

/** The schedule in one triggers.scheduled({...}) argument and where its
 * object ends. */
function scheduledCall(all: Token[], open: number, end: number): { cron?: string; end: number } {
  let cron: string | undefined;
  let cursor = open;
  if (all[cursor]?.value !== '{') return { end: cursor };
  let depth = 0;
  for (; cursor < end; cursor++) {
    const token = all[cursor];
    if (depth === 1 && !token?.string && token?.value === 'schedule' &&
      all[cursor + 1]?.value === ':' && all[cursor + 2]?.string) cron = all[cursor + 2]?.value;
    depth = depthAfter(token?.value, depth);
    if (depth === 0) break;
  }
  return { cron, end: cursor };
}

/** Schedule strings of every triggers.scheduled({ schedule }) call. */
function scheduledCrons(all: Token[], start: number, end: number): string[] {
  const crons: string[] = [];
  for (let index = start; index < end; index++) {
    if (all[index]?.value !== 'triggers' || all[index + 1]?.value !== '.' ||
      all[index + 2]?.value !== 'scheduled' || all[index + 3]?.value !== '(') continue;
    const call = scheduledCall(all, index + 4, end);
    if (call.cron !== undefined) crons.push(call.cron);
    index = call.end;
  }
  return crons;
}

/** Parse a cloudflare.config.ts as text: worker.name plus every
 * triggers.scheduled({ schedule }) expression. Throws without a readable
 * worker name, so a cf config never silently falls back to wrangler. */
export function parseCfConfig(text: string, path: string): Config {
  const all = tokens(text);
  const { start, end } = workerRange(all);
  if (start === -1) throw new Error(`${path}: cloudflare.config.ts has no worker object`);
  const name = workerName(all, start, end);
  if (!name) throw new Error(`${path}: cloudflare.config.ts has no worker.name`);
  return { path, name, crons: scheduledCrons(all, start, end) };
}

/** Merge discovered configs by worker name: cf is authoritative for a name it
 * declares, and wrangler configs with that name are ignored. Wrangler-only
 * services keep their wrangler config. */
export function mergeConfigs(wrangler: Config[], cf: Config[]): Config[] {
  const byName = new Map(wrangler.map(config => [config.name, config]));
  for (const config of cf) byName.set(config.name, config);
  return [...byName.values()].sort((a, b) => a.path.localeCompare(b.path));
}

interface Discovered { wrangler: Config[]; cf: Config[]; problems: string[] }

/** Walk services for both config styles. A cf config that cannot be read is a
 * problem, never a reason to fall back to its wrangler twin. */
function discover(directory: string): Discovered {
  const found: Discovered = { wrangler: [], cf: [], problems: [] };
  for (const entry of readdirSync(directory, { withFileTypes: true })) {
    const path = join(directory, entry.name);
    if (entry.isDirectory()) {
      const nested = discover(path);
      found.wrangler.push(...nested.wrangler);
      found.cf.push(...nested.cf);
      found.problems.push(...nested.problems);
      continue;
    }
    if (entry.name === 'wrangler.jsonc' || entry.name === 'wrangler.json') {
      const value = parseJsonc(readFileSync(path, 'utf8')) as { name?: string; triggers?: { crons?: string[] } };
      if (value.name) found.wrangler.push({ path: relative(repo, path), name: value.name, crons: value.triggers?.crons ?? [] });
      continue;
    }
    if (entry.name !== 'cloudflare.config.ts') continue;
    try { found.cf.push(parseCfConfig(readFileSync(path, 'utf8'), relative(repo, path))); }
    catch (error) { found.problems.push(error instanceof Error ? error.message : String(error)); }
  }
  return found;
}

/** Every job's schedule must exist on the service (or coordinator) it names,
 * and every configured cron must be represented by at least one job. */
export function scheduleProblems(configs: Config[], jobs: JobFile[]): string[] {
  const byName = new Map(configs.map(config => [config.name, config]));
  const problems: string[] = [];
  for (const job of jobs) {
    // A control-plane-owned job is scheduled by pipeline-control's own tick;
    // its calendar is checked against the publications registry instead.
    if (job.controlPlane) continue;
    for (const cron of jobCrons(job)) {
      const owner = job.starts.kind === 'coordinator' ? job.starts.coordinator : job.target.service;
      const config = byName.get(owner);
      if (!config) { problems.push(`${job.id}: unknown schedule owner ${owner}`); continue; }
      if (!config.crons.includes(cron)) problems.push(`${job.id}: cron "${cron}" is not configured on ${owner} (${config.path})`);
    }
  }
  // The scheduler's own tick is not a pipeline: it starts jobs rather than
  // being one, so no registry job can represent it. It is excluded from
  // coverage and from the pipeline trigger count, but reported so every cron
  // is accounted for.
  for (const config of configs) {
    if (config.name === scheduler) continue;
    for (const cron of config.crons) {
      const covered = jobs.some(job => job.target.service === config.name && jobCrons(job).includes(cron)) ||
        jobs.some(job => job.starts.kind === 'coordinator' && job.starts.coordinator === config.name && job.starts.cron === cron);
      if (!covered) problems.push(`unrepresented cron "${cron}" on ${config.name} (${config.path})`);
    }
  }
  return problems;
}

/** The publications registry entry a control-plane job takes over. */
export interface PublicationsCollection { batches: string[]; controlPlane?: boolean; controlPlaneBatches?: string[] }
export interface PublicationsRegistry { collections: Record<string, PublicationsCollection> }

/** Cutover parity between the publications runner and the control plane.
 *
 * Zero transitional duplicates: a control-plane-owned collection has an empty
 * runner batch list and its declared control-plane calendar must equal the
 * registry job's crons exactly. Every collection still owned by the runner
 * must keep its calendar identical to its registry job, which proves no other
 * family changed. A marker without its counterpart is a problem. */
export function cutoverProblems(publications: PublicationsRegistry, jobs: JobFile[]): string[] {
  const problems: string[] = [];
  const owned = jobs.filter(job => job.controlPlane);
  // One moved family per owner service: a second family on the same service
  // has no parity contract yet. Several jobs of the same family (a house and
  // a senate collection under one trigger) are one family and one cutover.
  const familiesByOwner = new Map<string, Map<string, JobFile[]>>();
  for (const job of owned) {
    const families = familiesByOwner.get(job.target.service) ?? new Map<string, JobFile[]>();
    families.set(job.family, [...(families.get(job.family) ?? []), job]);
    familiesByOwner.set(job.target.service, families);
  }
  for (const [service, families] of familiesByOwner) {
    if (families.size > 1) problems.push(`control plane owns ${families.size} families on ${service}; one family per cutover slice (${[...families.values()].flat().map(job => job.id).join(', ')})`);
  }
  const byCollection = new Map(jobs.map(job => [job.collection, job]));
  const key = (crons: string[]) => [...new Set(crons)].sort().join(',');
  for (const job of owned) {
    // Only publications jobs share a calendar registry with the runner.
    if (job.target.service !== 'civicsignal-stage-publications') continue;
    const entry = publications.collections[job.collection];
    if (!entry) { problems.push(`${job.id}: no publications collection entry`); continue; }
    if (!entry.controlPlane) problems.push(`${job.id}: pipeline-control owns it but publications/${job.collection} is not marked controlPlane`);
    if (entry.batches.length) {
      problems.push(`${job.id}: old publications batch entry is not retired: [${entry.batches.join(', ')}]`);
    }
    const declared = entry.controlPlaneBatches ?? [];
    if (key(declared) !== key(jobCrons(job))) {
      problems.push(`${job.id}: control-plane calendar [${declared.join(', ')}] != registry [${jobCrons(job).join(', ')}]`);
    }
  }
  for (const [collection, entry] of Object.entries(publications.collections)) {
    if (entry.controlPlane) {
      if (!jobs.some(job => job.collection === collection && job.controlPlane)) {
        problems.push(`publications/${collection}: marked controlPlane with no control-plane job`);
      }
      continue;
    }
    const job = byCollection.get(collection);
    if (!job) continue;
    if (key(entry.batches) !== key(jobCrons(job))) {
      problems.push(`publications/${collection}: calendar changed without control-plane ownership: [${entry.batches.join(', ')}] != [${jobCrons(job).join(', ')}]`);
    }
  }
  return problems;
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

const discovered = discover(join(repo, 'services'));
const all = mergeConfigs(discovered.wrangler, discovered.cf);
const problems: string[] = [...discovered.problems];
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

problems.push(...scheduleProblems(all, jobs));

// The runner and the control plane must agree on the one trigger being moved.
const publicationsRegistry = JSON.parse(readFileSync(join(repo, 'services/publications/collections.json'), 'utf8')) as PublicationsRegistry;
problems.push(...cutoverProblems(publicationsRegistry, jobs));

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
