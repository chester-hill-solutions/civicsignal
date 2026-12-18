import { existsSync, readFileSync } from 'node:fs';
import { describe, expect, it } from 'vitest';
import { collections, controlPlaneSchedules, defaultBatch, offCalendarCollections, scheduledCollections, startedCollections } from '../services/publications/collections.generated';

type Entry = { script: string; period: string | null; complete: boolean; batches: string[];
  controlPlane?: boolean; controlPlaneBatches?: string[] };
const registry = JSON.parse(readFileSync(new URL('../services/publications/collections.json', import.meta.url), 'utf8')) as {
  defaultBatch: string;
  crons: string[];
  collections: Record<string, Entry>;
};
const dockerfile = readFileSync(new URL('../services/publications/Dockerfile', import.meta.url), 'utf8');
const wrangler = readFileSync(new URL('../services/publications/wrangler.jsonc', import.meta.url), 'utf8');
const ids = Object.keys(registry.collections);

function entryOf(id: string): Entry {
  const entry = registry.collections[id];
  if (!entry) throw new Error(`Unknown collection: ${id}`);
  return entry;
}

describe('publications collections registry', () => {
  it('lists every registered collection exactly once', () => {
    expect([...collections]).toEqual(ids);
    expect(new Set(ids).size).toBe(ids.length);
  });

  it('derives the cron batches from the per-collection memberships', () => {
    expect(registry.crons).toContain(registry.defaultBatch);
    expect(defaultBatch).toBe(registry.defaultBatch);
    for (const cron of registry.crons) {
      expect(scheduledCollections[cron]).toEqual(ids.filter(id => entryOf(id).batches.includes(cron)));
      expect(startedCollections[cron]).toEqual(ids.filter(id => entryOf(id).batches.includes(cron) && !entryOf(id).controlPlane));
    }
    expect(offCalendarCollections).toEqual(ids.filter(id => entryOf(id).batches.length === 0
      && (entryOf(id).controlPlaneBatches ?? []).length === 0));
  });

  it('keeps the registry calendars identical to the deployed triggers', () => {
    const block = /"crons"\s*:\s*\[([^\]]*)\]/u.exec(wrangler)?.[1] ?? '';
    const deployed = [...block.matchAll(/"([^"]+)"/gu)].map(match => match[1]);
    expect(deployed.length).toBeGreaterThan(0);
    expect([...registry.crons].sort()).toEqual([...deployed].sort());
  });

  it('names an existing collector script for every collection', () => {
    for (const id of ids) {
      const script = entryOf(id).script;
      expect(script).toMatch(/^[a-z][a-z0-9-]+[.]py$/u);
      expect(existsSync(new URL(`../scripts/${script}`, import.meta.url))).toBe(true);
    }
  });

  it('copies and syntax-checks every collector in the container image', () => {
    const copies = dockerfile.slice(dockerfile.indexOf('# BEGIN GENERATED COLLECTOR COPIES'), dockerfile.indexOf('# END GENERATED COLLECTOR COPIES'));
    const checks = dockerfile.slice(dockerfile.indexOf('# BEGIN GENERATED COLLECTOR CHECKS'), dockerfile.indexOf('# END GENERATED COLLECTOR CHECKS'));
    for (const script of new Set(ids.map(id => entryOf(id).script))) {
      expect(copies).toContain(`scripts/${script}`);
      expect(checks).toContain(`python3 -B scripts/${script} --help`);
    }
    expect(dockerfile).toContain('COPY services/publications/run.py services/publications/collections.json ./services/publications/');
  });

  it('copies every local lib module a collector imports into the image, transitively', () => {
    const copied = new Set([...dockerfile.matchAll(/scripts\/lib\/([a-z0-9_]+[.]py)/gu)].map(match => match[1]));
    const libs = (text: string) => [...text.matchAll(
      /^(?:from lib[.]([a-z0-9_]+)|from lib import ([a-z0-9_]+)|from [.]([a-z0-9_]+)|import lib[.]([a-z0-9_]+))/gmu,
    )].map(match => `${match[1] ?? match[2] ?? match[3] ?? match[4]}.py`);
    for (const script of new Set(ids.map(id => entryOf(id).script))) {
      const seen = new Set<string>();
      const queue = libs(readFileSync(new URL(`../scripts/${script}`, import.meta.url), 'utf8'));
      while (queue.length) {
        const module = queue.shift() as string;
        if (seen.has(module)) continue;
        seen.add(module);
        expect(copied, `${script} imports lib.${module}`).toContain(module);
        queue.push(...libs(readFileSync(new URL(`../scripts/lib/${module}`, import.meta.url), 'utf8')));
      }
    }
  });

  it('copies the scripts a collector loads from its own directory', () => {
    for (const script of new Set(ids.map(id => entryOf(id).script))) {
      const source = readFileSync(new URL(`../scripts/${script}`, import.meta.url), 'utf8');
      for (const match of source.matchAll(/with_name\("([a-z0-9-]+[.]py)"\)/gu)) {
        expect(dockerfile, `${script} loads ${match[1]}`).toContain(`scripts/${match[1]}`);
      }
    }
  });

  it('retires the marked family from the worker batch and keeps its calendar for monitoring', () => {
    const owned = ids.filter(id => entryOf(id).controlPlane);
    expect(owned).toEqual(['statcan-daily']);
    // Zero duplicates: the runner batch entry is gone, the control-plane
    // calendar is declared separately.
    expect(entryOf('statcan-daily').batches).toEqual([]);
    expect(entryOf('statcan-daily').controlPlaneBatches).toEqual(['0 17 * * SUN', '45 17 * * MON-FRI']);
    expect(scheduledCollections['0 17 * * SUN']).not.toContain('statcan-daily');
    expect(startedCollections['0 17 * * SUN']).not.toContain('statcan-daily');
    expect(controlPlaneSchedules['0 17 * * SUN']).toContain('statcan-daily');
    expect(controlPlaneSchedules['45 17 * * MON-FRI']).toEqual(['statcan-daily']);
    // It stays runnable on request: the workflow still accepts its collection.
    expect([...collections]).toContain('statcan-daily');
  });

  it('keeps the entries that run on two calendars or no calendar explicit', () => {
    expect(entryOf('statcan-daily').controlPlaneBatches).toEqual(['0 17 * * SUN', '45 17 * * MON-FRI']);
    expect([...offCalendarCollections].sort()).toEqual(['federal-web-archive', 'intergovernmental-conferences', 'lobbying-disclosures']);
    for (const id of ['special-warrants', 'canada-treaty-register', 'transportation-safety-sources']) {
      expect(entryOf(id).complete).toBe(true);
    }
  });
});
