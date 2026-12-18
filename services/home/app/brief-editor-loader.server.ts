import type { BriefAccess, BriefActor } from '../../../src/web/brief-access.server';
import type { BriefCitationResolution } from '../../../src/web/brief-citation';
import type { BriefDocument } from '../../../src/web/brief-document';
import type { PolicyBrief, PolicyBriefVersionSummary } from '../../../src/web/policy-briefs.server';
import type { GazetteReference } from '../../../src/web/policy-gazette';
import type { createPolicyFiles, PolicyFileEvidence } from '../../../src/web/policy-files.server';
import type { CompletedProvisionCheck } from '../../../src/web/policy-watch';

type FileRead = Awaited<ReturnType<ReturnType<typeof createPolicyFiles>['read']>>;

/** The source rail: the file's saved records, each group rendered on its own. */
export type BriefEditorRail = {
  evidence: PolicyFileEvidence[];
  notes: FileRead['notes'];
  gazette: GazetteReference[];
  checks: CompletedProvisionCheck[];
};

/**
 * Every read the editor loader performs, injected. The route passes the
 * repository and policy-file methods; tests pass fakes, so the streaming
 * contract can be proven without D1.
 */
export type BriefEditorReads = {
  access: (actor: BriefActor) => Promise<BriefAccess>;
  brief: (actor: BriefActor, briefId: string) => Promise<PolicyBrief>;
  versions: (actor: BriefActor, briefId: string) => Promise<PolicyBriefVersionSummary[]>;
  citations: (actor: BriefActor, document: BriefDocument) => Promise<BriefCitationResolution>;
  rail: (actor: BriefActor) => Promise<BriefEditorRail>;
};

export type BriefEditorData = {
  access: BriefAccess;
  brief: PolicyBrief;
  deferred: {
    versions: Promise<PolicyBriefVersionSummary[]>;
    citations: Promise<BriefCitationResolution>;
    rail: Promise<BriefEditorRail>;
  };
};

/**
 * Assembles the editor loader's data per the Suspense standard
 * (https://reactrouter.com/how-to/suspense): await only what the first paint
 * needs - access and the brief head with its current document - and start the
 * secondary reads (version history, citation resolution, source rail) as
 * promises that render inside their own <Await> boundaries.
 *
 * A secondary read that rejects belongs to its <Await errorElement>, not to
 * this function: the editor shell has already rendered by then. The Node
 * unhandledRejection handler in services/home/app/entry.server.tsx covers an
 * early rejection before the boundary attaches.
 */
export async function loadBriefEditor(
  actor: BriefActor,
  briefId: string,
  reads: BriefEditorReads,
): Promise<BriefEditorData> {
  const [access, brief] = await Promise.all([reads.access(actor), reads.brief(actor, briefId)]);
  // Started after the critical read and deliberately not awaited. Citation
  // resolution depends on the loaded document, so it starts from `brief`.
  const versions = reads.versions(actor, briefId);
  const citations = reads.citations(actor, brief.version.document);
  const rail = reads.rail(actor);
  return { access, brief, deferred: { versions, citations, rail } };
}
