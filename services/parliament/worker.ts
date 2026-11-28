import { Container, getContainer } from '@cloudflare/containers';
import { WorkflowEntrypoint, type WorkflowEvent, type WorkflowStep } from 'cloudflare:workers';
import { z } from 'zod';
import { archiveGateway, occurrence, runArchiveRefresh } from '../weekly-archive/refresh';

export { ContainerProxy } from '@cloudflare/containers';

const base = 'weekly/parliament';
const schema = z.object({ scheduledTime: occurrence });
type Params = z.infer<typeof schema>;
interface Env {
  ARCHIVE: R2Bucket;
  RUNTIME: DurableObjectNamespace<ParliamentRuntime>;
  PARLIAMENT: Workflow<Params>;
}

const instance = ({ scheduledTime }: Params) => `parliament-${scheduledTime}`;

export class ParliamentRuntime extends Container<Env> {
  defaultPort = 8080;
  pingEndpoint = 'localhost/health';
  sleepAfter = '10m';
  enableInternet = true;
}
ParliamentRuntime.outboundByHost = { 'archive.parliament.internal': archiveGateway([base]) };

export class ParliamentRefresh extends WorkflowEntrypoint<Env, Params> {
  async run(event: WorkflowEvent<Params>, step: WorkflowStep) {
    const params = schema.strict().parse(event.payload);
    const id = instance(params);
    if (event.instanceId !== id) throw new Error('Unexpected parliamentary occurrence.');
    const sha256 = z.string().regex(/^[a-f0-9]{64}$/u);
    const count = z.number().int().nonnegative();
    const billNumber = z.string().regex(/^[CS]-[1-9][0-9]*$/u);
    const publication = z.object({
      manifest: z.string(), manifestSha256: sha256, catalogueSha256: sha256, catalogueFingerprint: sha256,
      manifestBills: z.array(billNumber).min(1).max(8), billNumber,
      sourcesVerified: count.min(1), legisInfoId: count.min(1), publications: count,
      publicationStatus: z.literal('publisher-text-unavailable').optional(),
      stageEvents: count, amendmentEvidence: count,
    }).refine(value => value.manifestBills.includes(value.billNumber) &&
      (value.publications === 0) === (value.publicationStatus !== undefined) &&
      value.manifest === `bill-details/sources/inventories/bill-details/${value.manifestSha256}.json`);
    const attempt = z.union([
      z.object({ billNumber, status: z.enum(['verified', 'unchanged']), publication }),
      z.object({ billNumber, status: z.literal('degraded'), reason: z.string().min(1), lastVerified: publication.nullable() }),
    ]).refine(value => ('publication' in value ? value.publication : value.lastVerified)?.billNumber === value.billNumber ||
      ('lastVerified' in value && value.lastVerified === null));
    const coverage = z.object({ discovered: count.min(1), verified: count, pending: count, failed: count, retained: count })
      .refine(value => value.discovered === value.verified + value.pending + value.failed &&
        value.verified <= value.retained && value.retained <= value.discovered);
    const billDetails = z.object({ scope: z.literal('current-session-catalogue'), limit: z.literal(8),
      complete: z.boolean(), status: z.enum(['verified', 'degraded']), catalogueSha256: sha256.nullable(),
      selected: z.array(attempt).max(8), coverage: coverage.nullable(), stateSha256: sha256.optional(),
      reason: z.string().min(1).optional(),
    }).refine(value => {
      const failed = Boolean(value.reason) || value.selected.some(row => row.status === 'degraded');
      return value.complete === !failed && value.status === (failed ? 'degraded' : 'verified') &&
        new Set(value.selected.map(row => row.billNumber)).size === value.selected.length &&
        (Boolean(value.reason) || (value.coverage !== null && value.catalogueSha256 !== null && value.stateSha256 !== undefined));
    });
    const journalInput = (chamber: 'house' | 'senate') => z.object({ collection: z.literal(`${chamber}-journals`),
      observedAt: z.iso.datetime({ offset: true }), sha256 });
    const chamberCoverage = z.object({ papers: count, bilingualObservations: count, unpairedObservations: count,
      journalGaps: count, citationGaps: count, journalDateMismatches: count,
      verifiedJournalEditions: z.object({ en: count, fr: count }),
      latestVerifiedJournalDate: z.object({ en: z.iso.date().nullable(), fr: z.iso.date().nullable() }),
    });
    const paperPublication = z.object({
      manifest: z.string(), manifestSha256: sha256, metadataRecords: count,
      inputs: z.object({ house: journalInput('house'), senate: journalInput('senate') }),
      coverage: z.object({ house: chamberCoverage, senate: chamberCoverage }),
    }).refine(value => value.manifest === `sessional-papers/manifests/${value.manifestSha256}.json` &&
      value.metadataRecords === value.coverage.house.papers + value.coverage.senate.papers);
    const paperScope = z.literal('journal-tabling-metadata');
    const sessionalPapers = z.discriminatedUnion('complete', [
      z.object({ scope: paperScope, complete: z.literal(true), status: z.enum(['verified', 'unchanged']), publication: paperPublication }),
      z.object({ scope: paperScope, complete: z.literal(false), status: z.literal('degraded'), reason: z.string().min(1),
        lastVerified: paperPublication.nullable() }),
    ]);
    return runArchiveRefresh(step, this.env.ARCHIVE, getContainer(this.env.RUNTIME, id), params, {
      id: instance, base, label: 'Parliament', schema,
      report: z.object({ complete: z.literal(true), session: z.literal('45-1'),
        servingTestsPassed: z.literal(2), verifiedCollections: z.literal(7),
        sourceObjectsVerified: z.number().int().positive(), billDetails, sessionalPapers }),
    });
  }
}

export default {
  async scheduled(event: ScheduledController, env: Env) {
    const params = { scheduledTime: Math.floor(event.scheduledTime / 60_000) * 60_000 };
    const id = instance(params);
    try {
      await env.PARLIAMENT.create({ id, params });
    } catch (error) {
      const { status } = await (await env.PARLIAMENT.get(id)).status();
      if (!['queued', 'running', 'waiting', 'complete'].includes(status)) throw error;
    }
  },
};
