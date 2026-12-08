/** Generate the Publications Worker enum, its cron batches and the container's
 * collector copies from the single registry in services/publications/collections.json.
 * `--write` updates both files; the default `--check` mode fails on drift. */
import { existsSync, readFileSync, writeFileSync } from 'node:fs';
import { resolve } from 'node:path';
import { fileURLToPath } from 'node:url';

type Collection = {
  script: string;
  period: string | null;
  complete: boolean;
  family?: string;
  partial?: boolean;
  /** Owned by pipeline-control's start path: the publications worker must
   * not start it and its batches are empty. The control-plane calendar stays
   * declared here for Admin monitoring and registry parity. */
  controlPlane?: boolean;
  controlPlaneBatches?: string[];
  batches: string[];
  args?: string[];
  verifyArgs?: string[];
  acquireTimeoutSeconds?: number;
};
type Registry = {
  defaults: { acquireTimeoutSeconds: number; verifyTimeoutSeconds: number };
  defaultBatch: string;
  crons: string[];
  collections: Record<string, Collection>;
};

const ROOT = resolve(fileURLToPath(new URL('..', import.meta.url)));
const REGISTRY = resolve(ROOT, 'services/publications/collections.json');
const INVENTORY = resolve(ROOT, 'src/routes/pipeline-inventory.json');
const GENERATED = resolve(ROOT, 'services/publications/collections.generated.ts');
const DOCKERFILE = resolve(ROOT, 'services/publications/Dockerfile');
const PERIODS = new Set([null, 'year', 'session', 'fiscalYear', 'latestYear', 'reportYear', 'publicationYear']);
const NAME = /^[a-z][a-z0-9-]+$/u;
const FAMILY = /^[A-Z]{2,4}-[0-9]{2}$/u;
const FLAG = /^--[a-z][a-z0-9-]*$/u;
const VALUE = /^[A-Za-z0-9][A-Za-z0-9._/:+-]*$/u;
const COPY_BEGIN = '# BEGIN GENERATED COLLECTOR COPIES';
const COPY_END = '# END GENERATED COLLECTOR COPIES';
const CHECK_BEGIN = '# BEGIN GENERATED COLLECTOR CHECKS';
const CHECK_END = '# END GENERATED COLLECTOR CHECKS';

function entryOf(value: Registry, id: string): Collection {
  const entry = value.collections[id];
  if (!entry) throw new Error(`Unknown collection: ${id}`);
  return entry;
}

function validateArguments(id: string, args: string[], verifyArgs: string[]): void {
  const argv = [...args, ...verifyArgs];
  if (argv.length && !FLAG.test(argv[0])) throw new Error(`Arguments for ${id} must start with a flag`);
  for (const arg of argv) {
    if (!(arg.startsWith('--') ? FLAG.test(arg) : VALUE.test(arg))) {
      throw new Error(`Invalid argument for ${id}: ${arg}`);
    }
  }
}

function validateFamily(id: string, entry: Collection, families: Set<string>): void {
  if (entry.family !== undefined && (!FAMILY.test(entry.family) || !families.has(entry.family))) {
    throw new Error(`Unknown or invalid family for ${id}: ${String(entry.family)}`);
  }
  if (entry.partial !== undefined && (typeof entry.partial !== 'boolean' || entry.family === undefined)) {
    throw new Error(`partial requires a family for ${id}`);
  }
}

function validateControlPlane(id: string, entry: Collection): void {
  if (entry.controlPlane !== undefined && typeof entry.controlPlane !== 'boolean') {
    throw new Error(`controlPlane must be boolean for ${id}`);
  }
  if (!entry.controlPlane) {
    if (entry.controlPlaneBatches !== undefined) throw new Error(`controlPlaneBatches requires controlPlane: ${id}`);
    return;
  }
  // Zero duplicates: the runner's batch entry is retired once the control
  // plane owns the family.
  if (entry.batches.length) throw new Error(`controlPlane entry must not stay in the publications batches: ${id}`);
  const moved = entry.controlPlaneBatches ?? [];
  if (!moved.length || new Set(moved).size !== moved.length || moved.some(cron => typeof cron !== 'string' || !cron.trim())) {
    throw new Error(`controlPlane entry needs unique controlPlaneBatches: ${id}`);
  }
}

function validateEntry(id: string, entry: Collection, crons: Set<string>, families: Set<string>): void {
  if (!NAME.test(id)) throw new Error(`Invalid collection id: ${id}`);
  validateFamily(id, entry, families);
  if (!entry.script.endsWith('.py') || !NAME.test(entry.script.slice(0, -3))) {
    throw new Error(`Invalid collector script for ${id}: ${entry.script}`);
  }
  if (!existsSync(resolve(ROOT, 'scripts', entry.script))) throw new Error(`Missing collector script: ${entry.script}`);
  if (!PERIODS.has(entry.period)) throw new Error(`Invalid period for ${id}: ${entry.period}`);
  if (typeof entry.complete !== 'boolean') throw new Error(`complete must be boolean for ${id}`);
  validateControlPlane(id, entry);
  if (!Array.isArray(entry.batches) || new Set(entry.batches).size !== entry.batches.length
      || entry.batches.some(cron => !crons.has(cron))) {
    throw new Error(`Unknown or repeated batch for ${id}: ${String(entry.batches)}`);
  }
  validateArguments(id, entry.args ?? [], entry.verifyArgs ?? []);
  const timeout = entry.acquireTimeoutSeconds;
  if (timeout !== undefined && (!Number.isSafeInteger(timeout) || timeout < 30 || timeout > 7200)) {
    throw new Error(`Invalid acquireTimeoutSeconds for ${id}`);
  }
}

function registry(): Registry {
  const value = JSON.parse(readFileSync(REGISTRY, 'utf8')) as Registry;
  const families = new Set((JSON.parse(readFileSync(INVENTORY, 'utf8')) as {
    pipelines: { id: string }[];
  }).pipelines.map(pipeline => pipeline.id));
  const crons = new Set(value.crons);
  if (!crons.size || crons.size !== value.crons.length || !crons.has(value.defaultBatch)) {
    throw new Error('collections.json needs unique crons and a listed defaultBatch');
  }
  const ids = Object.keys(value.collections);
  if (!ids.length) throw new Error('collections.json has no collections');
  for (const id of ids) validateEntry(id, entryOf(value, id), crons, families);
  for (const cron of value.crons) {
    if (!ids.some(id => entryOf(value, id).batches.includes(cron))) throw new Error(`Batch has no collections: ${cron}`);
  }
  return value;
}

function generatedModule(value: Registry): string {
  const ids = Object.keys(value.collections);
  const quote = (id: string) => `  '${id}',`;
  // scheduledCollections is the declared calendar (Admin reads it as the
  // expected slot); startedCollections is what this worker may start. A
  // control-plane-owned collection keeps its raw batch declaration during the
  // cutover but is started by pipeline-control, one family at a time.
  const batches = value.crons.map(cron => {
    const members = ids.filter(id => entryOf(value, id).batches.includes(cron)).map(id => `    '${id}',`);
    return `  '${cron}': [\n${members.join('\n')}\n  ],`;
  });
  const started = value.crons.map(cron => {
    const members = ids.filter(id => entryOf(value, id).batches.includes(cron) && !entryOf(value, id).controlPlane)
      .map(id => `    '${id}',`);
    return `  '${cron}': [\n${members.join('\n')}\n  ],`;
  });
  // The calendar of control-plane-owned collections: Admin still expects these
  // slots, but this worker never starts them.
  const controlCrons = [...new Set(ids.flatMap(id => entryOf(value, id).controlPlaneBatches ?? []))];
  const control = controlCrons.map(cron => {
    const members = ids.filter(id => (entryOf(value, id).controlPlaneBatches ?? []).includes(cron))
      .map(id => `    '${id}',`);
    return `  '${cron}': [\n${members.join('\n')}\n  ],`;
  });
  // Off-calendar means no calendar at all: a control-plane collection has one.
  const off = ids.filter(id => entryOf(value, id).batches.length === 0
    && (entryOf(value, id).controlPlaneBatches ?? []).length === 0).map(quote);
  const monitored = ids.filter(id => entryOf(value, id).family).map(id => {
    const entry = entryOf(value, id);
    return `  { collection: '${id}', family: '${entry.family}', partial: ${entry.partial ? 'true' : 'false'} },`;
  });
  return [
    '// Generated by scripts/generate-publications-collections.ts --write; do not edit.',
    `export const defaultBatch = '${value.defaultBatch}' as const;`,
    'export const collections = [',
    ids.map(quote).join('\n'),
    '] as const;',
    'export const offCalendarCollections = [',
    off.join('\n'),
    '] as const;',
    'export const publicationMonitoring = [',
    monitored.join('\n'),
    '] as const;',
    'export const scheduledCollections: Readonly<Record<string, readonly (typeof collections)[number][]>> = {',
    batches.join('\n'),
    '};',
    'export const startedCollections: Readonly<Record<string, readonly (typeof collections)[number][]>> = {',
    started.join('\n'),
    '};',
    'export const controlPlaneSchedules: Readonly<Record<string, readonly (typeof collections)[number][]>> = {',
    control.join('\n'),
    '};',
    '',
  ].join('\n');
}

function replaceRegion(text: string, begin: string, end: string, body: string): string {
  const start = text.indexOf(begin);
  const stop = text.indexOf(end);
  if (start < 0 || stop < 0 || stop < start) throw new Error(`Missing generated region: ${begin}`);
  return `${text.slice(0, start + begin.length)}\n${body}\n${text.slice(stop)}`;
}

function generatedDockerfile(value: Registry): string {
  const scripts = [...new Set(Object.values(value.collections).map(entry => entry.script))];
  const copies = [] as string[];
  for (let index = 0; index < scripts.length; index += 3) {
    copies.push(`COPY ${scripts.slice(index, index + 3).map(name => `scripts/${name}`).join(' ')} ./scripts/`);
  }
  const checks = scripts.map((name, index) =>
    `${index ? '    && ' : 'RUN '}python3 -B scripts/${name} --help >/dev/null \\`);
  checks.push('    && python3 -B services/publications/run.py --help >/dev/null');
  const text = readFileSync(DOCKERFILE, 'utf8');
  return replaceRegion(replaceRegion(text, COPY_BEGIN, COPY_END, copies.join('\n')),
    CHECK_BEGIN, CHECK_END, checks.join('\n'));
}

function main(): void {
  const value = registry();
  const module = generatedModule(value);
  const dockerfile = generatedDockerfile(value);
  if (process.argv.includes('--write')) {
    writeFileSync(GENERATED, module);
    writeFileSync(DOCKERFILE, dockerfile);
    console.log(`collections registry: wrote ${Object.keys(value.collections).length} collections`);
    return;
  }
  if (readFileSync(GENERATED, 'utf8') !== module) throw new Error('Run scripts/generate-publications-collections.ts --write to refresh collections.generated.ts.');
  if (readFileSync(DOCKERFILE, 'utf8') !== dockerfile) throw new Error('Run scripts/generate-publications-collections.ts --write to refresh the Dockerfile collector regions.');
  console.log(`collections registry: ${Object.keys(value.collections).length} collections verified`);
}

try {
  main();
} catch (error) {
  console.error(error instanceof Error ? error.message : String(error));
  process.exitCode = 1;
}
