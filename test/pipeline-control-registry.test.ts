import { readFileSync, readdirSync, existsSync } from 'node:fs';
import { join } from 'node:path';
import { describe, expect, it } from 'vitest';
import { cronBindings, cronOwner, jobCrons, loadRegistry, registryVersion, renderInstance, renderReceipt, type JobFile } from '../services/pipeline-control/registry';
import { identityProblems, mergeConfigs, parseCfConfig, parseJsonc, receiptPrefixProblems, scheduleProblems, type Config as ServiceConfig } from '../services/pipeline-control/scripts/validate';

const jobs = 'services/pipeline-control/jobs';
function walk(directory: string): string[] {
  return readdirSync(directory, { withFileTypes: true }).flatMap(entry => entry.isDirectory()
    ? walk(join(directory, entry.name)) : entry.name.endsWith('.json') ? [join(directory, entry.name)] : []);
}
const files: Record<string, unknown> = Object.fromEntries(walk(jobs).map(path => [path, JSON.parse(readFileSync(path, 'utf8'))]));

interface Config { name: string; crons: string[] }
const configs: Config[] = [];
for (const service of readdirSync('services')) {
  const path = join('services', service, 'wrangler.jsonc');
  if (!existsSync(path)) continue;
  const value = parseJsonc(readFileSync(path, 'utf8')) as { name?: string; triggers?: { crons?: string[] } };
  if (value.name) configs.push({ name: value.name, crons: value.triggers?.crons ?? [] });
}

describe('pipeline-control registry', () => {
  it('parses every job file and keeps ids unique', () => {
    const { jobs: parsed, errors } = loadRegistry(files);
    expect(errors).toEqual([]);
    expect(parsed).toHaveLength(Object.keys(files).length);
    expect(new Set(parsed.map(job => job.id)).size).toBe(parsed.length);
  });

  it('covers every wrangler cron, all 24 triggers across the services', () => {
    const { jobs: parsed } = loadRegistry(files);
    // The scheduler's own tick is not a pipeline job.
    const triggers = configs.filter(config => config.name !== 'civicsignal-stage-pipeline-control')
      .flatMap(config => config.crons.map(cron => ({ service: config.name, cron })));
    expect(triggers).toHaveLength(24);
    const missing = triggers.filter(({ service, cron }) => !parsed.some(job =>
      (job.target.service === service && jobCrons(job).includes(cron)) ||
      (job.starts.kind === 'coordinator' && job.starts.coordinator === service && job.starts.cron === cron)));
    expect(missing).toEqual([]);
  });

  it('accounts for children started by coordinators and services without their own cron', () => {
    const { jobs: parsed } = loadRegistry(files);
    const children = parsed.filter(job => job.starts.kind === 'coordinator');
    expect(children.map(job => job.id).sort()).toEqual(['daily.consultations', 'daily.esdc', 'daily.house', 'daily.nserc', 'daily.serving-check']);
    expect(children.every(job => job.starts.kind === 'coordinator' && job.starts.coordinator === 'civicsignal-stage-daily')).toBe(true);
    for (const name of ['civicsignal-stage-consultations', 'civicsignal-stage-funding', 'civicsignal-stage-esdc', 'civicsignal-stage-house', 'civicsignal-stage-daily-checks']) {
      expect(configs.find(config => config.name === name)?.crons ?? []).toEqual([]);
      expect(parsed.some(job => job.target.service === name)).toBe(true);
    }
  });

  it('represents all ten publications crons and every collection', () => {
    const { jobs: parsed } = loadRegistry(files);
    const publications = parsed.filter(job => job.target.service === 'civicsignal-stage-publications');
    const source = JSON.parse(readFileSync('services/publications/collections.json', 'utf8')) as { collections: Record<string, unknown> };
    expect(publications).toHaveLength(Object.keys(source.collections).length);
    const crons = new Set(publications.flatMap(jobCrons));
    expect(crons.size).toBe(10);
  });

  it('binds every cron to its owning script: coordinator for children, target otherwise', () => {
    const { jobs: parsed } = loadRegistry(files);
    const child = parsed.find(job => job.id === 'daily.house') as JobFile;
    expect(cronOwner(child)).toBe('civicsignal-stage-daily');
    expect(cronBindings(child)).toEqual([
      { script_name: 'civicsignal-stage-daily', cron: '15 15 * * *', job: 'daily.house', family: 'house' },
    ]);
    const publication = parsed.find(job => job.id === 'publications.statcan-daily') as JobFile;
    expect(cronOwner(publication)).toBe('civicsignal-stage-publications');
    expect(cronBindings(publication).map(binding => binding.cron))
      .toEqual(['0 17 * * SUN', '45 17 * * MON-FRI']);
  });

  it('renders each batch candidate exactly as its owner names the last real occurrence', () => {
    const { jobs: parsed } = loadRegistry(files);
    const real: Record<string, { at: number; instance: string; receipt: string }> = {
      'chamber-agenda.house': { at: 1796778000000, instance: 'chamber-agenda-house-1796778000000', receipt: 'weekly/chamber-agenda-house/runs/chamber-agenda-house-1796778000000.json' },
      'chamber-agenda.senate': { at: 1796778000000, instance: 'chamber-agenda-senate-1796778000000', receipt: 'weekly/chamber-agenda-senate/runs/chamber-agenda-senate-1796778000000.json' },
      'hansard.house': { at: 1796652000000, instance: 'hansard-house-1796652000000', receipt: 'weekly/hansard/house/runs/hansard-house-1796652000000.json' },
      'hansard.senate': { at: 1796652000000, instance: 'hansard-senate-1796652000000', receipt: 'weekly/hansard/senate/runs/hansard-senate-1796652000000.json' },
      'library-summaries.refresh': { at: 1796477400000, instance: 'library-summaries-1796477400000', receipt: 'weekly/library-summaries/runs/library-summaries-1796477400000.json' },
      'written-questions.refresh': { at: 1796490000000, instance: 'written-questions-1796490000000', receipt: 'weekly/written-questions/runs/written-questions-1796490000000.json' },
    };
    for (const [id, expected] of Object.entries(real)) {
      const job = parsed.find(entry => entry.id === id) as JobFile;
      expect(job.controlPlane).toBe(true);
      expect(renderInstance(job, expected.at)).toBe(expected.instance);
      expect(renderReceipt(job, expected.instance, expected.at)).toBe(expected.receipt);
    }
  });

  it('registers committee-senate in shadow with the owner occurrence identity', () => {
    const { jobs: parsed } = loadRegistry(files);
    const job = parsed.find(entry => entry.id === 'committee-senate.discovery') as JobFile;
    expect(job.controlPlane).toBe(true);
    expect(jobCrons(job)).toEqual(['30 17 * * SAT']);
    expect(cronOwner(job)).toBe('civicsignal-stage-committee-senate');
    // The real Saturday occurrence listed from the owner Workflow.
    const at = 1796491800000;
    const instance = renderInstance(job, at);
    expect(instance).toBe('committee-senate-1796491800000');
    expect(renderReceipt(job, instance, at)).toBe('weekly/committee-senate/runs/committee-senate-1796491800000.json');
  });

  it('marks parliament as control-plane owned with the owner occurrence identity', () => {
    const { jobs: parsed } = loadRegistry(files);
    const job = parsed.find(entry => entry.id === 'parliament.refresh') as JobFile;
    expect(job.controlPlane).toBe(true);
    expect(job.family).toBe('parliament');
    expect(jobCrons(job)).toEqual(['0 13 * * SAT']);
    expect(cronOwner(job)).toBe('civicsignal-stage-parliament');
    // The real Saturday occurrence whose native receipt is complete:
    // the owner renders the same instance and receipt key.
    const at = 1796475600000;
    const instance = renderInstance(job, at);
    expect(instance).toBe('parliament-1796475600000');
    expect(renderReceipt(job, instance, at)).toBe('weekly/parliament/runs/parliament-1796475600000.json');
  });

  it('represents the DAT-05 bulk-lane trigger without making it scheduler-startable', () => {
    const { jobs: parsed } = loadRegistry(files);
    const bulk = parsed.find(entry => entry.id === 'dat-05.bulk') as JobFile;
    const owner = parseJsonc(readFileSync('services/dat-05/wrangler.jsonc', 'utf8')) as { name?: string; triggers?: { crons?: string[] } };
    expect(bulk).toBeDefined();
    expect(bulk.controlPlane).toBe(false);
    expect(bulk.target.service).toBe(owner.name);
    expect(jobCrons(bulk)).toEqual(owner.triggers?.crons ?? []);
    expect(jobCrons(bulk)).toEqual(['0 4 * * MON']);
    // The bulk lane owns its own trigger: this deploy carries no binding the
    // tick could start it through, so representing it cannot double-start it.
    const control = parseJsonc(readFileSync('services/pipeline-control/wrangler.jsonc', 'utf8')) as { workflows?: { binding?: string }[] };
    expect((control.workflows ?? []).map(entry => entry.binding)).not.toContain('REFRESH');
    expect(readFileSync('services/pipeline-control/cloudflare.config.ts', 'utf8')).not.toMatch(/\bREFRESH:/u);
  });

  it('renders instance and receipt identity from one occurrence', () => {
    const { jobs: parsed } = loadRegistry(files);
    const job = parsed.find(entry => entry.id === 'publications.statcan-daily') as JobFile;
    const instance = renderInstance(job, 1796517960079);
    expect(instance).toBe('publication-statcan-daily-1796517960079');
    expect(renderReceipt(job, instance)).toBe('weekly/publication-statcan-daily/runs/' + instance + '.json');
  });

  it('fills revision tokens from job params for frozen runs only', () => {
    const { jobs: parsed } = loadRegistry(files);
    const base = parsed.find(entry => entry.id === 'snapshot.corpus') as JobFile;
    const frozen: JobFile = {
      ...base,
      instance: '{parserVersion}-{revision}',
      params: { parserVersion: 'statutes-v2', revision: '855cdfc65207a6906c414e09a77d7f93267c5356' },
    };
    expect(renderInstance(frozen, 1796517960079)).toBe('statutes-v2-855cdfc65207a6906c414e09a77d7f93267c5356');
    expect(loadRegistry({ 'jobs/snapshot.corpus.json': frozen }).errors).toEqual([]);
  });

  it('throws instead of returning a literal placeholder for an unfilled token', () => {
    const { jobs: parsed } = loadRegistry(files);
    const base = parsed.find(entry => entry.id === 'snapshot.corpus') as JobFile;
    const unfilled: JobFile = { ...base, instance: '{parserVersion}-{revision}', params: {} };
    expect(() => renderInstance(unfilled, 1796517960079))
      .toThrow('unresolved placeholder {parserVersion} in instance pattern {parserVersion}-{revision}');
    const receipt: JobFile = { ...base, receiptKey: 'runs/{scheduledTime}/{instanceId}.json' };
    expect(() => renderReceipt(receipt, 'instance-1'))
      .toThrow('unresolved placeholder {scheduledTime} in receipt key pattern runs/{scheduledTime}/instance-1.json');
  });

  it('reports a synthetic job whose identity needs a param it does not carry', () => {
    const { jobs: parsed } = loadRegistry(files);
    const base = parsed.find(entry => entry.id === 'snapshot.corpus') as JobFile;
    expect(identityProblems({ ...base, instance: 'snapshot-{parserVersion}', params: {} }))
      .toEqual(['unresolved placeholder {parserVersion} in instance pattern snapshot-{parserVersion}']);
    expect(identityProblems({ ...base, receiptKey: 'runs/{revision}.json', params: {} }))
      .toEqual(['unresolved placeholder {revision} in receipt key pattern runs/{revision}.json']);
  });

  it('renders every real job instance and receipt with no leftover braces', () => {
    const { jobs: parsed } = loadRegistry(files);
    const leftover = /\{[^}]*\}/u;
    const unrenderable: string[] = [];
    for (const job of parsed) {
      const instance = renderInstance(job, 0);
      const receipt = renderReceipt(job, instance, 0);
      if (leftover.test(instance) || leftover.test(receipt)) unrenderable.push(job.id);
    }
    expect(unrenderable).toEqual([]);
  });

  it('rejects two jobs whose receipt keys share a prefix', () => {
    const { jobs: parsed } = loadRegistry(files);
    const base = parsed.find(entry => entry.id === 'daily.refresh') as JobFile;
    // Two different receipt key strings that still name the same object once
    // {instanceId} is expanded: the child writes inside the parent's namespace.
    const parent: JobFile = { ...base, id: 'parent.job', instance: 'parent-{scheduledTime}', receiptKey: 'shared/runs/{instanceId}.json' };
    const child: JobFile = { ...base, id: 'child.job', instance: 'child-{scheduledTime}', receiptKey: 'shared/runs/parent-{scheduledTime}.json' };
    expect(parent.receiptKey).not.toBe(child.receiptKey);
    const problems = receiptPrefixProblems([parent, child]);
    expect(problems).toHaveLength(1);
    expect(problems[0]).toContain('parent.job');
    expect(problems[0]).toContain('child.job');
  });

  it('gives every registered job a unique receipt key prefix', () => {
    const { jobs: parsed } = loadRegistry(files);
    expect(receiptPrefixProblems(parsed)).toEqual([]);
    // Same receipt key is fine when the instance patterns differ (qualification
    // guards); what must stay unique is the expanded prefix.
    const prefixes = parsed.map(entry => entry.receiptKey.replaceAll('{instanceId}', entry.instance).split('{')[0]);
    expect(new Set(prefixes).size).toBe(parsed.length);
    const servingCheck = parsed.find(entry => entry.id === 'daily.serving-check') as JobFile;
    expect(servingCheck.receiptKey).toBe('daily/serving-check/runs/{instanceId}.json');
  });

  it('keeps the rest of the registry when one job file is malformed', () => {
    const { jobs: parsed, errors } = loadRegistry({ ...files, 'jobs/broken.json': { id: 'broken', family: 7 } });
    expect(errors).toHaveLength(1);
    expect(errors[0]?.file).toBe('jobs/broken.json');
    expect(parsed).toHaveLength(Object.keys(files).length);
  });

  it('versions the registry deterministically, independent of input order', () => {
    const { jobs: parsed } = loadRegistry(files);
    const version = registryVersion(parsed);
    expect(version).toMatch(/^r1-[0-9]+-[0-9a-f]{8}$/u);
    expect(version.startsWith('r1-' + parsed.length + '-')).toBe(true);
    expect(registryVersion([...parsed].reverse())).toBe(version);
    expect(registryVersion([])).toBe('r1-0-811c9dc5');
  });

  it('changes the registry version when any hashed identity field changes', () => {
    const { jobs: parsed } = loadRegistry(files);
    const base = parsed[0] as JobFile;
    const version = registryVersion([base]);
    const changed: JobFile[] = [
      { ...base, id: base.id + '-x' },
      { ...base, family: base.family + 'X' },
      { ...base, collection: base.collection + '-x' },
      { ...base, starts: { kind: 'manual', note: 'changed' } },
      { ...base, instance: base.instance + '-x' },
      { ...base, receiptKey: base.receiptKey + '-x' },
      { ...base, target: { ...base.target, workflow: base.target.workflow + '-x' } },
    ];
    for (const mutation of changed) expect(registryVersion([mutation])).not.toBe(version);
    // Fields outside the identity tuple do not version the registry.
    expect(registryVersion([{ ...base, title: base.title + ' (renamed)' }])).toBe(version);
  });
});

describe('cf config validation', () => {
  const { jobs: parsed } = loadRegistry(files);
  const base = parsed.find(entry => entry.id === 'publications.statcan-daily') as JobFile;
  const wrangler = (crons: string[]): ServiceConfig => ({ path: 'services/test/wrangler.jsonc', name: 'civicsignal-test', crons });
  const cf = (crons: string[]): ServiceConfig => ({ path: 'services/test/cloudflare.config.ts', name: 'civicsignal-test', crons });
  const cronJob = (service: string, cron: string): JobFile => ({
    ...base, id: 'test.job', controlPlane: false, target: { ...base.target, service },
    starts: { kind: 'cron', crons: [cron], timezone: 'UTC' },
  });

  it('parses worker.name and every scheduled trigger from cf config text', () => {
    const config = parseCfConfig(`import { bindings, defineConfig, triggers } from "cf/config";
export default defineConfig({
  worker: {
    name: "civicsignal-test",
    env: { DB: bindings.d1({ name: "not-the-worker" }) },
    // triggers.scheduled({ schedule: "0 0 * * *" }),
    triggers: [
      triggers.scheduled({ schedule: "*/5 * * * *" }),
      triggers.scheduled({ schedule: "0 11 * * *" }),
    ],
  },
});`, 'services/test/cloudflare.config.ts');
    expect(config).toEqual({
      path: 'services/test/cloudflare.config.ts', name: 'civicsignal-test', crons: ['*/5 * * * *', '0 11 * * *'],
    });
  });

  it('reads a cf config without triggers as zero crons', () => {
    expect(parseCfConfig('export default defineConfig({ worker: { name: "civicsignal-home", env: {} } });', 'services/home/cloudflare.config.ts'))
      .toEqual({ path: 'services/home/cloudflare.config.ts', name: 'civicsignal-home', crons: [] });
  });

  it('fails loudly when a cf config has no readable worker name', () => {
    expect(() => parseCfConfig('export default defineConfig({ worker: { triggers: [] } });', 'services/broken/cloudflare.config.ts'))
      .toThrow('services/broken/cloudflare.config.ts: cloudflare.config.ts has no worker.name');
  });

  it('prefers the cf config over wrangler for the same worker name', () => {
    expect(mergeConfigs([wrangler(['0 1 * * *'])], [cf(['0 2 * * *'])])).toEqual([cf(['0 2 * * *'])]);
  });

  it('keeps wrangler-only services when merging', () => {
    const only: ServiceConfig = { path: 'services/only/wrangler.jsonc', name: 'civicsignal-only', crons: ['0 3 * * *'] };
    expect(mergeConfigs([only], [])).toEqual([only]);
  });

  it('accepts a job whose cron exists only in the cf config', () => {
    const merged = mergeConfigs([wrangler(['0 1 * * *'])], [cf(['0 2 * * *'])]);
    expect(scheduleProblems(merged, [cronJob('civicsignal-test', '0 2 * * *')])).toEqual([]);
  });

  it('ignores the wrangler crons of a cf-owned service and reports the cf cron', () => {
    const merged = mergeConfigs([wrangler(['0 1 * * *'])], [cf(['0 2 * * *'])]);
    const problems = scheduleProblems(merged, [cronJob('civicsignal-test', '0 1 * * *')]);
    expect(problems).toEqual([
      'test.job: cron "0 1 * * *" is not configured on civicsignal-test (services/test/cloudflare.config.ts)',
      'unrepresented cron "0 2 * * *" on civicsignal-test (services/test/cloudflare.config.ts)',
    ]);
    expect(problems.join('\n')).not.toContain('wrangler');
  });

  it('does not require the owner trigger for a control-plane job', () => {
    // Retiring the old trigger must not make the registry invalid: the
    // control plane owns the calendar once the family is marked.
    const owned: JobFile = { ...cronJob('civicsignal-test', '0 13 * * SAT'), controlPlane: true };
    expect(scheduleProblems([], [owned])).toEqual([]);
    expect(scheduleProblems([], [{ ...owned, controlPlane: false }]))
      .toEqual(['test.job: unknown schedule owner civicsignal-test']);
  });

  it('still validates a service that only has a wrangler config', () => {
    const only: ServiceConfig[] = [{ path: 'services/only/wrangler.jsonc', name: 'civicsignal-only', crons: ['0 3 * * *'] }];
    expect(scheduleProblems(only, [cronJob('civicsignal-only', '0 3 * * *')])).toEqual([]);
    expect(scheduleProblems(only, []))
      .toEqual(['unrepresented cron "0 3 * * *" on civicsignal-only (services/only/wrangler.jsonc)']);
  });
});
