import { existsSync, readdirSync, readFileSync } from 'node:fs';
import { join } from 'node:path';
import { describe, expect, it } from 'vitest';
import { chambers, chamberPrefixes, hansardCrons, session as hansardSession } from '../services/hansard/collections.generated';
import {
  billDetailsLimit, billDetailsScope, collections as parliamentCollections, houseSpeakerRulingsScope,
  inventories, librarySessionalPapersScope, librarySessionalPapersSeries, parliamentCrons, parliamentPrefix,
  phases as parliamentPhases, senateResponsesScope, session as parliamentSession, sessionalPapersScope,
  verifiedCollections,
} from '../services/parliament/collections.generated';
import {
  commencementCheckpoint, commencementScope, gazetteCrons, gazettePrefix, partThreeManifest, phases as gazettePhases,
} from '../services/gazette/collections.generated';

const read = (relative: string) => readFileSync(new URL(`../${relative}`, import.meta.url), 'utf8');
const registry = (service: string) => JSON.parse(read(`services/${service}/collections.json`)) as Record<string, unknown>;

/** The calendar a retired trigger moved to: every control-plane job of the
 * family, from the pipeline-control registry. */
function controlPlaneCrons(family: string): string[] {
  const crons = new Set<string>();
  const walk = (directory: string): string[] => readdirSync(directory, { withFileTypes: true })
    .flatMap(entry => entry.isDirectory() ? walk(join(directory, entry.name))
      : entry.name.endsWith('.json') ? [join(directory, entry.name)] : []);
  for (const file of walk('services/pipeline-control/jobs')) {
    const job = JSON.parse(readFileSync(file, 'utf8')) as { family: string; controlPlane?: boolean;
      starts: { kind: string; crons?: string[]; cron?: string } };
    if (job.family !== family || !job.controlPlane) continue;
    for (const cron of job.starts.crons ?? (job.starts.cron ? [job.starts.cron] : [])) crons.add(cron);
  }
  return [...crons].sort();
}

/** A family keeps its declared calendar whether its trigger is still deployed
 * or the control plane owns it after cutover. */
function expectCalendar(declared: readonly string[], service: string, family: string) {
  const deployed = deployedCrons(service);
  expect([...declared].sort()).toEqual((deployed.length ? [...deployed] : controlPlaneCrons(family)).sort());
}

function deployedCrons(service: string): string[] {
  const block = /"crons"\s*:\s*\[([^\]]*)\]/u.exec(read(`services/${service}/wrangler.jsonc`))?.[1] ?? '';
  return [...block.matchAll(/"([^"]+)"/gu)].map(match => match[1] ?? '');
}

function checkRegion(service: string): string {
  const dockerfile = read(`services/${service}/Dockerfile`);
  return dockerfile.slice(dockerfile.indexOf('# BEGIN GENERATED COLLECTOR CHECKS'),
    dockerfile.indexOf('# END GENERATED COLLECTOR CHECKS'));
}

describe('hansard collections registry', () => {
  const source = registry('hansard') as {
    session: string; crons: string[]; scripts: Record<string, string>;
    collections: Record<string, { prefix: string; replayMode: string }>;
  };

  it('derives chambers, prefixes and session from the registry', () => {
    expect([...chambers]).toEqual(Object.keys(source.collections));
    expect([...hansardCrons]).toEqual(source.crons);
    expect(hansardSession).toBe(source.session);
    for (const chamber of chambers) expect(chamberPrefixes[chamber]).toBe(source.collections[chamber]?.prefix);
  });

  it('keeps the registry calendar identical to the deployed trigger or the control-plane jobs', () => {
    expectCalendar(hansardCrons, 'hansard', 'hansard');
  });

  it('names existing intake scripts and replays each chamber from the registry', () => {
    for (const script of Object.values(source.scripts)) expect(existsSync(new URL(`../${script}`, import.meta.url))).toBe(true);
    const runner = read('services/hansard/run.py');
    expect(runner).toContain('with_name("collections.json")');
    expect(runner).toContain('COLLECTIONS[chamber]["replayMode"]');
    expect(read('services/hansard/Dockerfile')).toContain(
      'COPY services/hansard/run.py services/hansard/collections.json ./services/hansard/');
  });

  it('pins the pre-migration behaviour: chambers, session, prefixes, replay modes', () => {
    expect(source).toMatchObject({
      session: '45-1',
      crons: ['0 14 * * MON'],
      collections: {
        house: { prefix: 'weekly/hansard/house', replayMode: 'replay-week' },
        senate: { prefix: 'weekly/hansard/senate', replayMode: 'replay-senate-week' },
      },
    });
  });
});

describe('parliament collections registry', () => {
  const source = registry('parliament') as {
    session: string; prefix: string; crons: string[]; chambers: string[];
    inventories: { script: string; output: string; collection: string }[];
    derivedCollections: { output: string; collection: string; producer: string }[];
    packetCollections: { output: string; collection: string }[];
    phases: { id: string; script: string; root: string; scope: string; limit?: number; series?: string }[];
  };
  const phase = (id: string) => source.phases.find(entry => entry.id === id);

  it('derives inventories, collections and the verified count from the registry', () => {
    expect(inventories.map(entry => ({ ...entry }))).toEqual(source.inventories);
    expect([...parliamentCollections]).toEqual([
      ...source.inventories.map(entry => entry.collection),
      ...source.derivedCollections.map(entry => entry.collection),
    ]);
    expect(verifiedCollections).toBe(parliamentCollections.length);
    expect([...parliamentPhases]).toEqual(source.phases.map(entry => entry.id));
    expect(parliamentSession).toBe(source.session);
    expect(parliamentPrefix).toBe(source.prefix);
  });

  it('derives every worker scope literal from the registry phases', () => {
    expect(billDetailsScope).toBe(phase('billDetails')?.scope);
    expect(billDetailsLimit).toBe(phase('billDetails')?.limit);
    expect(sessionalPapersScope).toBe(phase('sessionalPapers')?.scope);
    expect(senateResponsesScope).toBe(phase('senateResponses')?.scope);
    expect(librarySessionalPapersScope).toBe(phase('librarySessionalPapers')?.scope);
    expect(librarySessionalPapersSeries).toBe(phase('librarySessionalPapers')?.series);
    expect(houseSpeakerRulingsScope).toBe(phase('houseSpeakerRulings')?.scope);
  });

  it('keeps the registry calendar identical to the deployed trigger or the control-plane jobs', () => {
    expectCalendar(parliamentCrons, 'parliament', 'parliament');
  });

  it('syntax-checks every collector in the container image and copies the registry', () => {
    const scripts = new Set([
      ...source.inventories.map(entry => entry.script),
      ...source.derivedCollections.map(entry => entry.producer),
      ...source.phases.map(entry => entry.script),
    ]);
    for (const script of scripts) {
      expect(existsSync(new URL(`../scripts/${script}`, import.meta.url))).toBe(true);
      expect(checkRegion('parliament')).toContain(`python3 -B scripts/${script} --help`);
    }
    expect(read('services/parliament/Dockerfile')).toContain(
      'COPY services/parliament/run.py services/parliament/collections.json ./services/parliament/');
    expect(read('services/parliament/run.py')).toContain('with_name("collections.json")');
  });

  it('pins the pre-migration behaviour: 7 collections, limit 8, series, scopes', () => {
    expect(verifiedCollections).toBe(7);
    expect(source).toMatchObject({
      session: '45-1',
      prefix: 'weekly/parliament',
      crons: ['0 13 * * SAT'],
      chambers: ['house', 'senate'],
      inventories: [
        { script: 'parliament-bills.py', output: 'bills.json', collection: 'bills' },
        { script: 'parliament-votes.py', output: 'votes.json', collection: 'house-votes' },
        { script: 'parliament-senate-votes.py', output: 'senate-votes.json', collection: 'senate-votes' },
        { script: 'parliament-house-journals.py', output: 'house-journals.json', collection: 'house-journals' },
        { script: 'parliament-senate-journals.py', output: 'senate-journals.json', collection: 'senate-journals' },
      ],
      derivedCollections: [
        { output: 'house-roll-calls.json', collection: 'house-roll-calls', producer: 'parliament-roll-calls.py' },
        { output: 'senate-roll-calls-complete.json', collection: 'senate-roll-calls', producer: 'parliament-journal-roll-calls.py' },
      ],
      packetCollections: [{ output: 'senate-roll-calls.json', collection: 'senate-roll-calls' }],
    });
    expect(phase('billDetails')).toMatchObject({ limit: 8, scope: 'current-session-catalogue', root: 'bill-details' });
    expect(phase('librarySessionalPapers')).toMatchObject({ series: '8560-451-1411', scope: 'ircc-exact-number-originals' });
  });
});

describe('gazette collections registry', () => {
  const source = registry('gazette') as {
    crons: string[]; prefix: string;
    phases: { id: string; kind: string; script: string; command?: string; collector?: string;
      collection?: string; root?: string; lookbackDays?: number; maxIssues?: number;
      manifest?: string; scope?: string; checkpoint?: string }[];
  };
  const phase = (id: string) => source.phases.find(entry => entry.id === id);

  it('derives phases, prefix and commencement literals from the registry', () => {
    expect([...gazettePhases]).toEqual(source.phases.map(entry => entry.id));
    expect([...gazetteCrons]).toEqual(source.crons);
    expect(gazettePrefix).toBe(source.prefix);
    expect(commencementScope).toBe(phase('commencementReferences')?.scope);
    expect(commencementCheckpoint).toBe(phase('commencementReferences')?.checkpoint);
    expect(partThreeManifest).toBe(phase('partThree')?.manifest);
  });

  it('keeps the registry calendar identical to the deployed trigger', () => {
    expect([...gazetteCrons].sort()).toEqual([...deployedCrons('gazette')].sort());
  });

  it('syntax-checks every python phase in the container image and copies the registry', () => {
    for (const script of ['scripts/gazette-part-three.py', 'scripts/gazette-regulatory-lifecycle.py',
      'services/gazette/lifecycle.py']) {
      expect(existsSync(new URL(`../${script}`, import.meta.url))).toBe(true);
      expect(checkRegion('gazette')).toContain(`python3 -B ${script} --help`);
    }
    expect(read('services/gazette/Dockerfile')).toContain(
      'COPY services/gazette/run.py services/gazette/collections.json ./services/gazette/');
    const runner = read('services/gazette/run.py');
    expect(runner).toContain('with_name("collections.json")');
    for (const entry of source.phases) if (entry.command) expect(runner).toContain(`"${entry.command}"`);
  });

  it('pins the pre-migration behaviour: phases, schedule, lifecycle bounds', () => {
    expect([...gazettePhases]).toEqual(['current', 'annual', 'lifecycle', 'partThree', 'commencementReferences']);
    expect(source).toMatchObject({ crons: ['0 15 * * SAT'], prefix: 'weekly/gazette' });
    expect(phase('current')).toMatchObject({
      kind: 'bun', script: 'scripts/gazette-local.ts', command: 'sync-current' });
    expect(phase('annual')).toMatchObject({
      kind: 'bun', script: 'scripts/gazette-local.ts', command: 'sync-year-catchup' });
    expect(phase('lifecycle')).toMatchObject({
      collection: 'gazette-regulatory-lifecycle-incremental', root: 'lifecycle', lookbackDays: 90, maxIssues: 6,
    });
    expect(phase('partThree')).toMatchObject({
      script: 'scripts/gazette-part-three.py', manifest: 'part-three/latest.json',
    });
    expect(phase('commencementReferences')).toMatchObject({
      scope: 'gazette-part-three-commencement-references', checkpoint: 'part-three/commencement-references.json',
    });
  });
});
describe('pipeline-control job templates for per-chamber workers', () => {
  const job = (id: string) => JSON.parse(read(`services/pipeline-control/jobs/${id}.json`)) as {
    id: string; params: Record<string, unknown>;
    starts: { kind: string; crons?: string[] };
    instance: string; receiptKey: string;
  };

  it('renders the exact Hansard instance and receipt per chamber', () => {
    for (const chamber of ['house', 'senate']) {
      const entry = job(`hansard.${chamber}`);
      expect(entry.params).toEqual({ chamber });
      expect(entry.starts).toMatchObject({ kind: 'cron', crons: ['0 14 * * MON'] });
      expect(entry.instance).toBe(`hansard-${chamber}-{scheduledTime}`);
      expect(entry.receiptKey).toBe(`weekly/hansard/${chamber}/runs/{instanceId}.json`);
    }
    expect(existsSync(new URL('../services/pipeline-control/jobs/hansard.refresh.json', import.meta.url))).toBe(false);
  });

  it('renders the exact chamber-agenda instance and receipt per chamber', () => {
    for (const chamber of ['house', 'senate']) {
      const entry = job(`chamber-agenda.${chamber}`);
      expect(entry.params).toEqual({ chamber });
      expect(entry.starts).toMatchObject({ kind: 'cron', crons: ['0 1 * * MON-SAT', '15 12 * * MON-FRI'] });
      expect(entry.instance).toBe(`chamber-agenda-${chamber}-{scheduledTime}`);
      expect(entry.receiptKey).toBe(`weekly/chamber-agenda-${chamber}/runs/{instanceId}.json`);
    }
    expect(existsSync(new URL('../services/pipeline-control/jobs/chamber-agenda.agenda.json', import.meta.url))).toBe(false);
  });
});