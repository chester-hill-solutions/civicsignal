import { Container, getContainer } from '@cloudflare/containers';
import { WorkflowEntrypoint, type WorkflowEvent, type WorkflowStep } from 'cloudflare:workers';
import { z } from 'zod';
import { refSchema } from '../federal-register/inventory';
import { archiveGateway, occurrence, runArchiveRefresh } from '../weekly-archive/refresh';

export { ContainerProxy } from '@cloudflare/containers';

const weeklyCollections = [
  'justice-annual-statutes', 'charter-statements', 'pbo-publications', 'oag-reports',
  'finance-fiscal-releases', 'library-hillnotes', 'orders-in-council', 'treasury-estimates', 'public-accounts',
  'statcan-daily', 'justice-public-statutes-table',
] as const;
const collections = [
  ...weeklyCollections, 'parliament-business-status', 'nserc-review-committees', 'nserc-arti-award-trace',
  'house-business-status',
  'lobbying-disclosures', 'gazette-consultation-comments', 'finance-draft-legislation', 'canadabuys-tender-notices',
  'iaac-assessment-registry', 'crtc-proceedings',
  'federal-announcements', 'consultation-submissions',
  'cihr-funding-opportunities', 'copyright-board-cases', 'governor-in-council-appointments', 'gc-infobase-spending',
  'federal-cabinet', 'accessibility-standards-reviews',
  'parliamentarian-directories', 'sshrc-funding-opportunities',
  'public-ethics-declarations', 'intergovernmental-conferences', 'first-ministers-publications',
  'cra-tax-technical-publications',
  'cer-project-dockets', 'justice-point-in-time',
  'cnsc-commission-proceedings',
  'competition-bureau-proceedings', 'federal-court-judgments',
  'transport-trade-proceedings', 'federal-tax-expenditures', 'health-canada-recalls', 'fiscal-monitor',
  'cbsa-d-memoranda', 'open-government-action-plan', 'insolvency-decisions',
  'transfer-payment-program-terms', 'crown-corporation-reports', 'cib-investment-disclosures',
  'federal-allotments', 'health-canada-notices-of-compliance',
  'species-at-risk-listings', 'federal-public-inquiries', 'federal-workforce-statistics',
  'tfwp-employer-compliance', 'osfi-financial-publications',
  'elections-canada-results', 'elections-canada-byelections', 'elections-canada-byelections-detailed',
  'fcac-commissioner-decisions', 'pmprb-proceedings', 'federal-web-archive',
  'procurement-ombud-reports', 'nrc-publication-metadata', 'house-board-publications', 'field-crop-outlook',
  'statcan-wds-catalogue',
] as const;
const scheduledCollections: Readonly<Record<string, readonly (typeof collections)[number][]>> = {
  '0 17 * * SUN': weeklyCollections,
  '45 17 * * MON-FRI': ['statcan-daily'],
  '30 14 * * *': ['canadabuys-tender-notices', 'crtc-proceedings', 'federal-announcements',
    'cihr-funding-opportunities', 'parliament-business-status', 'house-business-status', 'health-canada-recalls',
    'health-canada-notices-of-compliance'],
  '0 18 * * SUN': ['gazette-consultation-comments', 'finance-draft-legislation', 'iaac-assessment-registry',
    'consultation-submissions', 'cer-project-dockets', 'cra-tax-technical-publications', 'cnsc-commission-proceedings',
    'competition-bureau-proceedings', 'transport-trade-proceedings', 'first-ministers-publications', 'nserc-review-committees'],
  '0 19 * * SUN': ['copyright-board-cases', 'gc-infobase-spending', 'federal-cabinet', 'accessibility-standards-reviews',
    'parliamentarian-directories', 'sshrc-funding-opportunities', 'public-ethics-declarations', 'justice-point-in-time',
    'governor-in-council-appointments', 'federal-court-judgments', 'nserc-arti-award-trace'],
  '0 20 * * SUN': ['federal-tax-expenditures', 'fiscal-monitor', 'open-government-action-plan',
    'cbsa-d-memoranda', 'insolvency-decisions', 'transfer-payment-program-terms', 'crown-corporation-reports',
    'cib-investment-disclosures', 'federal-allotments'],
  '0 21 * * SUN': ['species-at-risk-listings', 'federal-public-inquiries', 'federal-workforce-statistics',
    'tfwp-employer-compliance', 'osfi-financial-publications'],
  '0 22 * * SUN': ['elections-canada-results', 'elections-canada-byelections',
    'elections-canada-byelections-detailed', 'fcac-commissioner-decisions',
    'pmprb-proceedings'],
  '0 23 * * SUN': ['procurement-ombud-reports', 'nrc-publication-metadata',
    'house-board-publications', 'field-crop-outlook', 'statcan-wds-catalogue'],
};
const schema = z.object({ collection: z.enum(collections), scheduledTime: occurrence });
type Params = z.infer<typeof schema>;

interface Env {
  ARCHIVE: R2Bucket;
  RUNTIME: DurableObjectNamespace<PublicationRuntime>;
  PUBLICATIONS: Workflow<Params>;
}

const prefix = (collection: Params['collection']) => `weekly/publication-${collection}`;
const instance = ({ collection, scheduledTime }: Params) => `publication-${collection}-${scheduledTime}`;

export class PublicationRuntime extends Container<Env> {
  defaultPort = 8080;
  pingEndpoint = 'localhost/health';
  sleepAfter = '2m';
  enableInternet = true;
}

const archiveHandlers = new Map<string, ReturnType<typeof archiveGateway>>(
  collections.map(collection => [collection, archiveGateway([prefix(collection)])]),
);
const archiveHostname = /^archive\.([a-z0-9-]+)\.internal$/;

PublicationRuntime.outbound = (request, env) => {
  const collection = archiveHostname.exec(new URL(request.url).hostname)?.[1];
  const handler = collection ? archiveHandlers.get(collection) : undefined;
  return handler ? handler(request, env as Env) : fetch(request);
};

export class PublicationRefresh extends WorkflowEntrypoint<Env, Params> {
  async run(event: WorkflowEvent<Params>, step: WorkflowStep) {
    const params = schema.strict().parse(event.payload);
    const { collection, scheduledTime } = params;
    const id = instance(params);
    if (event.instanceId !== id) throw new Error('Unexpected publication occurrence.');

    const base = prefix(collection);
    const archiveRef = refSchema.refine(ref => ref.key === `${base}/manifests/${ref.sha256}.json`);
    const report = z.strictObject({
      complete: z.literal(true), phase: z.literal('complete'), collection: z.literal(collection),
      scheduledTime: z.literal(scheduledTime), observedAt: z.iso.datetime({ offset: true }),
      manifestSha256: z.string().regex(/^[a-f0-9]{64}$/u),
      records: z.number().int().nonnegative(), sources: z.number().int().positive(),
      verification: z.record(z.string(), z.unknown()),
      inputState: archiveRef, workspace: archiveRef,
    }).refine(value => value.records > 0 ||
      (collection === 'orders-in-council' && value.verification.verifiedNoResults === true));
    return runArchiveRefresh(step, this.env.ARCHIVE, getContainer(this.env.RUNTIME, id), params, {
      id: instance, base, label: collection, schema, report, maxPolls: 64, verifyReportWorkspace: true,
    });
  }
}

export default {
  async scheduled(event: ScheduledController, env: Env) {
    const scheduledTime = Math.floor(event.scheduledTime / 60_000) * 60_000;
    const batch = scheduledCollections[event.cron] ?? weeklyCollections;
    const results = await Promise.allSettled(batch.map(async collection => {
      const params = { collection, scheduledTime };
      const id = instance(params);
      try {
        await env.PUBLICATIONS.create({ id, params });
      } catch (error) {
        const { status } = await (await env.PUBLICATIONS.get(id)).status();
        if (!['queued', 'running', 'waiting', 'complete'].includes(status)) throw error;
      }
    }));
    const failures = results.flatMap(result => result.status === 'rejected' ? [result.reason] : []);
    if (failures.length) throw new AggregateError(failures, 'A publication occurrence could not start.');
  },
} satisfies ExportedHandler<Env>;
