import { jobFiles } from './jobs/index.generated';
import { loadRegistry } from './registry';
import { tick } from './tick';

export interface Env {
  DB: D1Database;
}

export default {
  /** Shadow scheduler: admit due occurrences, claim them, start nothing. */
  async scheduled(event: ScheduledController, env: Env): Promise<void> {
    const now = Math.floor(event.scheduledTime / 60_000) * 60_000;
    const { jobs, errors } = loadRegistry(jobFiles);
    const summary = await tick(env.DB, jobs, { now });
    console.log(JSON.stringify({ event: 'pipeline-control-tick', jobs: jobs.length, registryErrors: errors, ...summary }));
  },
} satisfies ExportedHandler<Env>;
