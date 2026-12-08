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
  it('moves exactly one trigger and allows exactly its transitional duplicate', () => {
    const owned = jobs().filter(job => job.controlPlane);
    expect(owned.map(job => job.id).sort()).toEqual(['daily.consultations', 'publications.statcan-daily']);
    // Exactly one moved family per owner service.
    expect(new Map(owned.map(job => [job.target.service, 1])).size).toBe(owned.length);
    const publication = owned.find(job => job.target.service === 'civicsignal-stage-publications');
    const entry = registry().collections['statcan-daily'];
    expect(entry?.controlPlane).toBe(true);
    expect(entry?.batches).toEqual(publication?.starts.kind === 'cron' ? publication.starts.crons : []);
    expect(cutoverProblems(registry(), jobs())).toEqual([]);
  });

  it('fails a partial move: the job side changed but the publications batch did not', () => {
    const partial = replace(jobs(), 'publications.statcan-daily',
      { starts: { kind: 'cron', crons: ['0 17 * * SUN'], timezone: 'UTC' } });
    const problems = cutoverProblems(registry(), partial);
    expect(problems.join('\n')).toContain('partial cutover');
  });

  it('fails a partial move: the publications batch changed but the job side did not', () => {
    const changed = registry();
    const entry = changed.collections['statcan-daily'];
    if (entry) entry.batches = ['45 17 * * MON-FRI'];
    expect(cutoverProblems(changed, jobs()).join('\n')).toContain('partial cutover');
  });

  it('fails a second moved trigger', () => {
    const second = replace(jobs(), 'publications.statcan-wds-catalogue', { controlPlane: true });
    const publications = registry();
    const entry = publications.collections['statcan-wds-catalogue'];
    if (entry) entry.controlPlane = true;
    expect(cutoverProblems(publications, second).join('\n')).toContain('one family per cutover slice');
  });

  it('fails a control-plane marker with no pipeline-control job', () => {
    const without = jobs().filter(job => job.id !== 'publications.statcan-daily');
    expect(cutoverProblems(registry(), without).join('\n')).toContain('no pipeline-control job');
  });

  it('fails a control-plane job whose publications entry is not marked', () => {
    const publications = registry();
    const entry = publications.collections['statcan-daily'];
    if (entry) delete entry.controlPlane;
    expect(cutoverProblems(publications, jobs()).join('\n')).toContain('is not marked controlPlane');
  });

  it('accepts the completed cutover: no duplicate left', () => {
    const publications = registry();
    const entry = publications.collections['statcan-daily'];
    if (entry) entry.batches = [];
    expect(cutoverProblems(publications, jobs())).toEqual([]);
  });
});
