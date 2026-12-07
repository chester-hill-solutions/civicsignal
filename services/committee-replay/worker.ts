import { Container, getContainer } from '@cloudflare/containers';
import { WorkflowEntrypoint, type WorkflowEvent, type WorkflowStep } from 'cloudflare:workers';
import { z } from 'zod';
import { refSchema } from '../federal-register/inventory';
import { archiveGateway, occurrence, runArchiveRefresh } from '../weekly-archive/refresh';

export { ContainerProxy } from '@cloudflare/containers';

const base = 'weekly/committee-replay';
const noticesBase = 'weekly/committee-replay-notices';
const legacyEventSchema = z.strictObject({ scheduledTime: occurrence });
const noticesEventSchema = z.strictObject({
  scheduledTime: occurrence, acquireNotices: z.literal(true), noticesMaxCommittees: z.literal(2),
});
const eventSchema = z.union([
  legacyEventSchema,
  noticesEventSchema,
]);
// runArchiveRefresh intersects this schema with a pointer containing additional
// fields, so its per-mode schemas must accept those fields while the event
// schemas above remain strict.
const legacyRefreshSchema = z.object({ scheduledTime: occurrence });
const noticesRefreshSchema = z.object({
  scheduledTime: occurrence, acquireNotices: z.literal(true), noticesMaxCommittees: z.literal(2),
});
const legacyReport = z.object({
  scope: z.literal('offline-replay'),
  phase: z.literal('complete'),
  complete: z.literal(true),
  originalsVerified: z.number().int().positive(),
  publicationParts: z.object({ pages: z.number().int().positive(), restored: z.array(z.object({
    url: z.string().url(), archivedSha256: z.string().regex(/^[a-f0-9]{64}$/u),
    downloadIndexSha256: z.string().regex(/^[a-f0-9]{64}$/u).nullable(),
  })) }),
  materialization: z.object({ materialized: z.literal(true), sourceEquivalent: z.literal(true) }),
  servingTestsPassed: z.literal(1),
  servingState: refSchema.refine(ref => ref.key === `${base}/manifests/${ref.sha256}.json`),
});
const noticesArchiveRef = refSchema.refine(ref =>
  ref.key === `${noticesBase}/manifests/${ref.sha256}.json`);
const noticesReportFor = (scheduledTime: number) => z.strictObject({
  scheduledTime: z.literal(scheduledTime),
  scope: z.literal('notices-preflight'),
  phase: z.literal('complete'),
  complete: z.literal(true),
  notices: z.strictObject({
    noticesOccurrence: z.literal(`committee-notices-${scheduledTime}`),
    noticesVerification: z.strictObject({
      collection: z.literal('committee-notices'),
      manifestSha256: z.string().regex(/^[a-f0-9]{64}$/u),
      sourcesVerified: z.number().int().positive(),
      coverage: z.object({
        scope: z.literal('house-joint-meeting-notices'),
        session: z.literal('45-1'),
        committeeCodesScanned: z.tuple([z.literal('ACVA'), z.literal('AGRI')]),
        paired: z.number().int().nonnegative(),
        noticesPerLanguage: z.strictObject({
          en: z.number().int().nonnegative(), fr: z.number().int().nonnegative(),
        }),
        linkedOriginals: z.literal('deferred'),
        bounded: z.literal(true),
      }),
    }),
    noticesArchive: noticesArchiveRef,
    noticesScope: z.literal('house-joint-meeting-notices'),
    noticesPaired: z.number().int().nonnegative(),
    noticesPerLanguage: z.strictObject({
      en: z.number().int().nonnegative(), fr: z.number().int().nonnegative(),
    }),
  }),
  workspace: noticesArchiveRef,
}).superRefine((report, context) => {
  const { noticesArchive } = report.notices;
  if (noticesArchive.key !== report.workspace.key || noticesArchive.sha256 !== report.workspace.sha256 ||
      noticesArchive.bytes !== report.workspace.bytes) {
    context.addIssue({ code: 'custom', path: ['notices', 'noticesArchive'], message: 'Notice archive differs from the workspace.' });
  }
});
type Params = z.infer<typeof eventSchema>;
interface Env {
  ARCHIVE: R2Bucket;
  RUNTIME: DurableObjectNamespace<CommitteeReplayRuntime>;
}

const instance = ({ scheduledTime }: Params) => `committee-replay-${scheduledTime}`;

export class CommitteeReplayRuntime extends Container<Env> {
  defaultPort = 8080;
  pingEndpoint = 'localhost/health';
  sleepAfter = '10m';
  enableInternet = false;
}
CommitteeReplayRuntime.outboundByHost = {
  'archive.committee-replay.internal': archiveGateway([base, noticesBase]),
};

export class CommitteeReplay extends WorkflowEntrypoint<Env, Params> {
  async run(event: WorkflowEvent<Params>, step: WorkflowStep) {
    const params = eventSchema.parse(event.payload);
    const id = instance(params);
    if (event.instanceId !== id) throw new Error('Unexpected committee replay occurrence.');
    const runtime = getContainer(this.env.RUNTIME, id);
    if ('acquireNotices' in params) {
      return runArchiveRefresh(step, this.env.ARCHIVE, runtime, params, {
        id: instance, base: noticesBase, label: 'committee notices preflight',
        schema: noticesRefreshSchema, report: noticesReportFor(params.scheduledTime), maxPolls: 120,
        verifyReportWorkspace: true, coldStart: true,
      });
    }
    return runArchiveRefresh(step, this.env.ARCHIVE, runtime, params, {
      id: instance, base, label: 'committee archive replay', schema: legacyRefreshSchema,
      report: legacyReport, maxPolls: 1080,
    });
  }
}

export default {} satisfies ExportedHandler<Env>;
