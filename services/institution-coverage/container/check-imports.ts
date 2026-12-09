#!/usr/bin/env bun
/**
 * Fail when a relative import reachable from a container entrypoint is absent.
 *
 * The container image is assembled from hand-listed COPY lines. This walks the
 * static import graph from the entrypoints the container actually runs and
 * reports every resolved file the image would not carry. Inside the image
 * (existence is the check) it runs at build time; on a checkout with
 * --dockerfile the COPY list is the check.
 */
import { existsSync, readFileSync, readdirSync, statSync } from 'node:fs';
import { dirname, join, relative, resolve, sep } from 'node:path';

const IMPORT = /(?:\bfrom\s+|\bimport\s*\(\s*|\bimport\s+)(['"])(\.[^'"]+)\1/g;
const EXTENSIONS = ['.ts', '.tsx', '.mts', '.js', '.jsx', '.mjs', '.json'];
const PARSED = new Set(['.ts', '.tsx', '.mts', '.js', '.jsx', '.mjs']);

function add(map: Map<string, Set<string>>, key: string, value: string) {
  const values = map.get(key) ?? new Set<string>();
  values.add(value);
  map.set(key, values);
}

export function resolveImport(base: string, specifier: string): string {
  const target = resolve(base, specifier);
  const candidates = [target, ...EXTENSIONS.map((ext) => target + ext),
    ...EXTENSIONS.map((ext) => join(target, 'index' + ext))];
  return candidates.find((candidate) => existsSync(candidate) && statSync(candidate).isFile()) ?? target;
}

export function relativeImports(path: string): string[] {
  const specs: string[] = [];
  for (const line of readFileSync(path, 'utf8').split('\n')) {
    const code = line.split('//', 1)[0];
    for (const match of code.matchAll(IMPORT)) specs.push(match[2]);
  }
  return specs;
}

export interface Graph { seen: Set<string>; missing: Map<string, Set<string>>; importers: Map<string, Set<string>> }

export function importGraph(root: string, entry: string): Graph {
  const base = resolve(root);
  const pending = [resolve(base, entry)];
  const seen = new Set<string>();
  const missing = new Map<string, Set<string>>();
  const importers = new Map<string, Set<string>>();
  for (let path = pending.pop(); path !== undefined; path = pending.pop()) {
    if (seen.has(path)) continue;
    seen.add(path);
    if (!existsSync(path) || !statSync(path).isFile()) {
      add(missing, path, importers.get(path)?.values().next().value ?? path);
      continue;
    }
    if (!PARSED.has(path.slice(path.lastIndexOf('.'))) || !path.startsWith(base + sep)) continue;
    for (const specifier of relativeImports(path)) {
      const resolved = resolveImport(dirname(path), specifier);
      if (existsSync(resolved) && statSync(resolved).isFile()) {
        add(importers, resolved, path);
        pending.push(resolved);
      } else {
        add(missing, resolved, path);
      }
    }
  }
  return { seen, missing, importers };
}

function globSegment(pattern: string): RegExp {
  const escaped = pattern.split('*').map((part) => part.replace(/[.+?^${}()|[\]\\]/g, '\\$&'));
  return new RegExp('^' + escaped.join('.*') + '$');
}

export function expand(context: string, pattern: string): string[] {
  let paths = [context];
  for (const segment of pattern.split('/').filter((part) => part && part !== '.')) {
    const matcher = globSegment(segment);
    paths = paths.flatMap((path) => {
      try {
        return readdirSync(path).filter((name) => matcher.test(name)).map((name) => join(path, name));
      } catch {
        return [];
      }
    });
  }
  return paths;
}

function walk(directory: string): string[] {
  return readdirSync(directory, { withFileTypes: true }).flatMap((item) => {
    const path = join(directory, item.name);
    return item.isDirectory() ? walk(path) : item.isFile() ? [path] : [];
  });
}

function carry(carried: Set<string>, path: string) {
  if (!existsSync(path)) return;
  if (statSync(path).isFile()) carried.add(resolve(path));
  else if (statSync(path).isDirectory()) for (const child of walk(path)) carried.add(resolve(child));
}

/** Files the Dockerfile's COPY sources carry from the build context. */
export function copiedFiles(dockerfile: string, context: string): Set<string> {
  const carried = new Set<string>();
  const base = resolve(context);
  for (const line of readFileSync(dockerfile, 'utf8').split('\n')) {
    const fields = line.trim().split(/\s+/);
    if (fields[0]?.toUpperCase() !== 'COPY') continue;
    const sources = fields.slice(1).filter((field) => !field.startsWith('--')).slice(0, -1);
    for (const source of sources) for (const match of expand(base, source)) carry(carried, match);
  }
  return carried;
}

export interface Options { root: string; entries: string[]; dockerfile?: string; context?: string }
export interface Missing { path: string; importedBy: string[] }

export function missingImports({ root, entries, dockerfile, context }: Options): Missing[] {
  const base = resolve(root);
  const carried = dockerfile ? copiedFiles(dockerfile, context ?? base) : undefined;
  const report = new Map<string, Set<string>>();
  for (const entry of entries) {
    const { seen, missing, importers } = importGraph(base, entry);
    for (const [path, from] of missing) for (const item of from) add(report, path, item);
    if (!carried) continue;
    for (const path of seen) {
      if (carried.has(resolve(path))) continue;
      for (const from of importers.get(path) ?? [path]) add(report, path, from);
    }
  }
  const short = (path: string) => relative(base, path).replaceAll('\\', '/');
  return [...report].sort(([a], [b]) => a.localeCompare(b))
    .map(([path, importers]) => ({ path: short(path), importedBy: [...importers].sort().map(short) }));
}

if (import.meta.main) {
  const args = process.argv.slice(2);
  const option = (name: string) => { const index = args.indexOf(name); return index < 0 ? undefined : args[index + 1]; };
  const entries = args.flatMap((arg, index) => arg === '--entry' ? [args[index + 1]] : []);
  const root = option('--root');
  if (!root || !entries.length) {
    console.error('usage: check-imports.ts --root <tree> --entry <path> [--entry <path>] [--dockerfile <file>] [--context <dir>]');
    process.exit(2);
  }
  const missing = missingImports({ root, entries, dockerfile: option('--dockerfile'), context: option('--context') });
  for (const item of missing) console.log(`missing from the container: ${item.path} (imported by ${item.importedBy.slice(0, 3).join(', ')})`);
  process.exit(missing.length ? 1 : 0);
}
