import { z } from 'zod';

/** One job per family+collection. Identity, schedule and caps live here; the
 * acquisition, parsing, retries, receipt schema and secrets stay in code. */
export const jobSchema = z.object({
  id: z.string().regex(/^[a-z0-9-]+\.[a-z0-9-]+$/u),
  family: z.string().regex(/^[A-Za-z0-9-]+$/u),
  collection: z.string().regex(/^[a-z0-9-]+$/u),
  title: z.string().min(1),
  owner: z.string().min(1),
  target: z.object({
    service: z.string().min(1),
    binding: z.string().min(1),
    workflow: z.string().min(1),
    class: z.string().min(1),
  }),
  starts: z.discriminatedUnion('kind', [
    z.object({ kind: z.literal('cron'), crons: z.array(z.string().min(1)).min(1), timezone: z.literal('UTC') }),
    z.object({ kind: z.literal('coordinator'), coordinator: z.string().min(1), parent: z.string().min(1),
      cron: z.string().min(1) }),
    z.object({ kind: z.literal('manual'), note: z.string().min(1) }),
  ]),
  params: z.record(z.string(), z.unknown()).default({}),
  /** The family is owned by the pipeline-control start path rather than only
   * observed by the ledger. Absent means false: ownership is always explicit. */
  controlPlane: z.boolean().default(false),
  maxConcurrency: z.number().int().positive().max(8),
  expectedWindow: z.object({ graceMinutes: z.number().int().nonnegative().max(24 * 60) }),
  instance: z.string().regex(/\{(scheduledTime|revision|parserVersion)\}/u),
  // A workflow receipt is keyed by its instance; a Service call is recorded in
  // the coordinator's report, keyed by the occurrence.
  receiptKey: z.string().regex(/\{(instanceId|scheduledTime)\}/u),
  retention: z.string().min(1),
});
export type JobFile = z.infer<typeof jobSchema>;

export interface RegistryLoad {
  jobs: JobFile[];
  errors: { file: string; message: string }[];
}

/** Parse a batch of named job objects. One malformed file never breaks the
 * registry: it is reported and the rest keep running. */
export function loadRegistry(files: Record<string, unknown>): RegistryLoad {
  const jobs: JobFile[] = [];
  const errors: { file: string; message: string }[] = [];
  const seen = new Set<string>();
  for (const [file, value] of Object.entries(files)) {
    const parsed = jobSchema.safeParse(value);
    if (!parsed.success) {
      errors.push({ file, message: parsed.error.issues.map(issue => issue.path.join('.') + ': ' + issue.message).join('; ') });
      continue;
    }
    if (seen.has(parsed.data.id)) {
      errors.push({ file, message: 'duplicate job id ' + parsed.data.id });
      continue;
    }
    seen.add(parsed.data.id);
    jobs.push(parsed.data);
  }
  return { jobs: jobs.sort((a, b) => a.id.localeCompare(b.id)), errors };
}

const placeholder = /\{[^}]*\}/u;

/** An identity with an unfilled token is unqueryable: it must fail loudly
 * rather than admit a run nobody can find under a literal "{revision}". */
function resolved(rendered: string, kind: string): string {
  const leftover = placeholder.exec(rendered)?.[0];
  if (leftover) throw new Error('unresolved placeholder ' + leftover + ' in ' + kind + ' pattern ' + rendered);
  return rendered;
}

export function renderInstance(job: JobFile, scheduledTime: number): string {
  let rendered = job.instance.replaceAll('{scheduledTime}', String(scheduledTime));
  const revision = job.params['revision'];
  if (typeof revision === 'string') rendered = rendered.replaceAll('{revision}', revision);
  const parserVersion = job.params['parserVersion'];
  if (typeof parserVersion === 'string') rendered = rendered.replaceAll('{parserVersion}', parserVersion);
  return resolved(rendered, 'instance');
}

export function renderReceipt(job: JobFile, instanceId: string, scheduledTime?: number): string {
  const key = scheduledTime === undefined ? job.receiptKey
    : job.receiptKey.replaceAll('{scheduledTime}', String(scheduledTime));
  return resolved(key.replaceAll('{instanceId}', instanceId), 'receipt key');
}

/** Crons a job is expected to fire on, including the parent occurrence for a
 * coordinator-started child. */
export function jobCrons(job: JobFile): string[] {
  if (job.starts.kind === 'cron') return job.starts.crons;
  if (job.starts.kind === 'coordinator') return [job.starts.cron];
  return [];
}

/** Cloudflare script that owns a job's cron trigger(s): the coordinator that
 * starts it when it is a coordinator child, otherwise the service it targets. */
export function cronOwner(job: JobFile): string {
  return job.starts.kind === 'coordinator' ? job.starts.coordinator : job.target.service;
}

/** Every (script, cron, job) binding a registry entry represents, in registry
 * order and deduped. A coordinator child belongs to the coordinator's trigger,
 * not to the service it calls. */
export function cronBindings(job: JobFile): { script_name: string; cron: string; job: string; family: string }[] {
  const script_name = cronOwner(job);
  return [...new Set(jobCrons(job))].map(cron => ({ script_name, cron, job: job.id, family: job.family }));
}

/** Canonical JSON: object keys sorted at every level, so two registries that
 * differ only in source key order serialize identically. */
function canonical(value: unknown): string {
  if (Array.isArray(value)) return '[' + value.map(canonical).join(',') + ']';
  if (value !== null && typeof value === 'object') {
    const entries = Object.entries(value as Record<string, unknown>).sort(([a], [b]) => a.localeCompare(b));
    return '{' + entries.map(([key, entry]) => JSON.stringify(key) + ':' + canonical(entry)).join(',') + '}';
  }
  return JSON.stringify(value) ?? 'null';
}

/** Deterministic short version of the loaded registry: FNV-1a 32-bit over the
 * canonical JSON of each job's identity tuple, tuples sorted by id. The same
 * registry in any input order is the same string; a change to any hashed field
 * is a different one. Format: r1-<count>-<8 hex>. */
export function registryVersion(jobs: JobFile[]): string {
  const tuples = [...jobs].sort((a, b) => a.id.localeCompare(b.id))
    .map(job => canonical([job.id, job.family, job.collection, job.starts, job.instance, job.receiptKey, job.target]));
  let hash = 0x811c9dc5;
  for (const tuple of tuples) {
    for (let index = 0; index < tuple.length; index++) {
      hash ^= tuple.charCodeAt(index);
      hash = Math.imul(hash, 0x01000193) >>> 0;
    }
  }
  return 'r1-' + jobs.length + '-' + hash.toString(16).padStart(8, '0');
}
