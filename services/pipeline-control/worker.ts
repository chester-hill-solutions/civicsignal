import { jobFiles } from './jobs/index.generated';
import { loadRegistry, type JobFile } from './registry';
import { tick } from './tick';

export interface Env {
  DB: D1Database;
  /** Optional: enables exact Workflow-instance GETs during reconcile.
   * Unset in shadow deploys: reconcile reports 'unreachable' and the
   * shadow settle path records the occurrence as observed. */
  CF_API_TOKEN?: string;
  CF_ACCOUNT_ID?: string;
}

/** Exact instance GET. 404 is the only 'missing' answer; any other
 * failure throws so the tick records 'unreachable-unknown' instead of
 * classifying from absence of evidence. */
export async function reconcileInstance(env: Env, job: JobFile, instanceId: string): Promise<string> {
  const { CF_API_TOKEN: token, CF_ACCOUNT_ID: account } = env;
  if (!token || !account) return 'unreachable';
  const url = 'https://api.cloudflare.com/client/v4/accounts/' + encodeURIComponent(account)
    + '/workflows/' + encodeURIComponent(job.target.workflow) + '/instances/' + encodeURIComponent(instanceId);
  const response = await fetch(url, { headers: { Authorization: 'Bearer ' + token } });
  if (response.status === 404) return 'missing';
  if (!response.ok) throw new Error('workflow instance GET failed: HTTP ' + response.status);
  const body = await response.json() as { result?: { status?: string } };
  return (body.result?.status ?? 'unreachable').toLowerCase();
}

export default {
  /** Shadow scheduler: admit due occurrences, claim them, start nothing. */
  async scheduled(event: ScheduledController, env: Env): Promise<void> {
    const now = Math.floor(event.scheduledTime / 60_000) * 60_000;
    const { jobs, errors } = loadRegistry(jobFiles);
    const reconcileConfigured = Boolean(env.CF_API_TOKEN && env.CF_ACCOUNT_ID);
    const summary = await tick(env.DB, jobs, { now, reconcile: (job, instanceId) => reconcileInstance(env, job, instanceId) });
    console.log(JSON.stringify({ event: 'pipeline-control-tick', jobs: jobs.length, registryErrors: errors, reconcileConfigured, ...summary }));
  },
} satisfies ExportedHandler<Env>;
