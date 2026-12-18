import { readFileSync } from 'node:fs';
import { describe, expect, it } from 'vitest';
import { jobFiles } from '../services/pipeline-control/jobs/index.generated';
import { loadRegistry, type JobFile } from '../services/pipeline-control/registry';
import { cutoverProblems, type PublicationsRegistry } from '../services/pipeline-control/scripts/validate';

const registry = (): PublicationsRegistry =>
  JSON.parse(readFileSync('services/publications/collections.json', 'utf8')) as PublicationsRegistry;
const jobs = (): JobFile[] => loadRegistry(jobFiles).jobs;
const replace = (list: JobFile[], id: string, patch: Partial<JobFile>): JobFile[] =>
  list.map(job => job.id === id ? { ...job, ...patch } : job);

describe('publications -> pipeline-control cutover parity', () => {
  it('retires the moved family: no runner duplicate and an exact control-plane calendar', () => {
    const owned = jobs().filter(job => job.controlPlane);
    expect(owned.map(job => job.id).sort()).toEqual(['chamber-agenda.house', 'chamber-agenda.senate',
      'committee-senate.discovery', 'daily.consultations', 'hansard.house', 'hansard.senate',
      'library-summaries.refresh', 'parliament.refresh', 'publications.statcan-daily', 'written-questions.refresh']);
    // One moved family per owner service; a family may have several jobs
    // (chamber-agenda and hansard each have a house and a senate collection).
    const familiesByOwner = new Map<string, Set<string>>();
    for (const job of owned) {
      familiesByOwner.set(job.target.service, (familiesByOwner.get(job.target.service) ?? new Set()).add(job.family));
    }
    expect([...familiesByOwner.values()].every(families => families.size === 1)).toBe(true);
    const entry = registry().collections['statcan-daily'];
    const publication = owned.find(job => job.target.service === 'civicsignal-stage-publications');
    expect(entry?.controlPlane).toBe(true);
    expect(entry?.batches).toEqual([]);
    expect(entry?.controlPlaneBatches).toEqual(publication?.starts.kind === 'cron' ? publication.starts.crons : []);
    expect(cutoverProblems(registry(), jobs())).toEqual([]);
  });

  it('fails when the registry job calendar changed but the declared calendar did not', () => {
    const partial = replace(jobs(), 'publications.statcan-daily',
      { starts: { kind: 'cron', crons: ['0 17 * * SUN'], timezone: 'UTC' } });
    expect(cutoverProblems(registry(), partial).join('\n')).toContain('control-plane calendar');
  });

  it('fails when the declared control-plane calendar changed but the registry job did not', () => {
    const changed = registry();
    const entry = changed.collections['statcan-daily'];
    if (entry) entry.controlPlaneBatches = ['0 17 * * SUN'];
    expect(cutoverProblems(changed, jobs()).join('\n')).toContain('control-plane calendar');
  });

  it('fails when the old publications batch entry comes back', () => {
    const changed = registry();
    const entry = changed.collections['statcan-daily'];
    if (entry) entry.batches = ['45 17 * * MON-FRI'];
    expect(cutoverProblems(changed, jobs()).join('\n')).toContain('old publications batch entry is not retired');
  });

  it('fails a second moved trigger on the same owner', () => {
    const second = replace(jobs(), 'publications.statcan-wds-catalogue', { controlPlane: true });
    expect(cutoverProblems(registry(), second).join('\n')).toContain('one family per cutover slice');
  });

  it('fails a control-plane marker with no pipeline-control job', () => {
    const without = jobs().filter(job => job.id !== 'publications.statcan-daily');
    expect(cutoverProblems(registry(), without).join('\n')).toContain('no control-plane job');
  });

  it('fails a control-plane job whose publications entry is not marked', () => {
    const publications = registry();
    const entry = publications.collections['statcan-daily'];
    if (entry) delete entry.controlPlane;
    expect(cutoverProblems(publications, jobs()).join('\n')).toContain('is not marked controlPlane');
  });

  it('proves no other family changed: a runner calendar edit fails parity', () => {
    const changed = registry();
    const entry = changed.collections['health-canada-recalls'];
    if (entry) entry.batches = ['0 18 * * SUN'];
    expect(cutoverProblems(changed, jobs()).join('\n')).toContain('calendar changed without control-plane ownership');
  });
});
