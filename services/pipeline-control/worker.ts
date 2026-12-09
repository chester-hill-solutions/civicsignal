import { jobFiles } from './jobs/index.generated';
import { loadRegistry, type JobFile } from './registry';
import { tick, type TickOptions } from './tick';
import type { WorkflowStarter } from './start';

export interface Env {
  DB: D1Database;
  /** Cross-script Workflow bindings to owner services. Optional so a shadow
   * deploy without them still ticks; each one lets a permitted family start. */
  PUBLICATIONS?: Workflow<Record<string, unknown>>;
  CONSULTATIONS?: Workflow<Record<string, unknown>>;
  PARLIAMENT?: Workflow<Record<string, unknown>>;
  DISCOVERY?: Workflow<Record<string, unknown>>;
  /** Optional: enables exact Workflow-instance GETs during reconcile.
   * Unset in shadow deploys: no reconcile is attempted, so the row keeps
   * workflow_state 'unknown' instead of claiming an unreachable answer. */
  CF_API_TOKEN?: string;
  CF_ACCOUNT_ID?: string;
  /** Optional: enables reading the run's own owner receipt from R2.
   * Unset in shadow deploys: nothing is read and every phase stays 'unknown'. */
  RECEIPTS?: R2Bucket;
  /** Owner receipts for the consultations archive (keys under consultations/). */
  CONSULTATION_RECEIPTS?: R2Bucket;
}

/** A receipt larger than this is 'unreadable': it is never parsed. */
export const MAX_RECEIPT_BYTES = 65536;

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
    // Without credentials there is nothing to compare against: do not pass a
    // reconcile function that could only answer 'unreachable'. The settle path
    // then records the policy observation with workflow_state 'unknown', which
    // a later credentialed tick can still verify.
    const options: TickOptions = { now };
    if (reconcileConfigured) options.reconcile = (job: JobFile, instanceId: string) => reconcileInstance(env, job, instanceId);
    // Receipts are optional too: no binding means no read, and every phase
    // stays 'unknown' (Admin already renders unknown).
    const receipts = env.RECEIPTS;
    if (receipts) options.readReceipt = async (key: string) => {
      // Owner archives are namespaced by the receipt key's prefix.
      const bucket = key.startsWith('consultations/') ? env.CONSULTATION_RECEIPTS : receipts;
      if (!bucket) return null;
      const object = await bucket.get(key);
      if (!object) return null;
      if (object.size > MAX_RECEIPT_BYTES) return 'unreadable';
      return object.text();
    };
    // A binding is the only way to start its owner; the start path itself
    // (gates, idempotency, ledger) lives in start.ts and is tested there.
    const starters: Record<string, WorkflowStarter> = {};
    if (env.PUBLICATIONS) {
      const publications = env.PUBLICATIONS;
      starters.PUBLICATIONS = {
        create: ({ id, params }) => publications.create({ id, params }),
        get: (id) => publications.get(id),
      };
    }
    if (env.CONSULTATIONS) {
      const consultations = env.CONSULTATIONS;
      starters.CONSULTATIONS = {
        create: ({ id, params }) => consultations.create({ id, params }),
        get: (id) => consultations.get(id),
      };
    }
    if (env.PARLIAMENT) {
      const parliament = env.PARLIAMENT;
      starters.PARLIAMENT = {
        create: ({ id, params }) => parliament.create({ id, params }),
        get: (id) => parliament.get(id),
      };
    }
    if (env.DISCOVERY) {
      const discovery = env.DISCOVERY;
      starters.DISCOVERY = {
        create: ({ id, params }) => discovery.create({ id, params }),
        get: (id) => discovery.get(id),
      };
    }
    if (Object.keys(starters).length) options.starters = starters;
    const summary = await tick(env.DB, jobs, options);
    console.log(JSON.stringify({ event: 'pipeline-control-tick', jobs: jobs.length, registryErrors: errors, reconcileConfigured, ...summary }));
  },
} satisfies ExportedHandler<Env>;
