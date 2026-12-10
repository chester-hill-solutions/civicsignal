import { z, ZodError } from 'zod';
import { createBriefAccess, type BriefActor } from './brief-access.server';
import {
  briefCheckKeySchema, briefKeyText, briefSourceKey, briefSourceKeySchema, parseBriefKey, resolveBriefCitations,
  type BriefCheckKey, type BriefCitationCheckRecord, type BriefCitationLoader, type BriefCitationResolution,
  type BriefCitationSourceRecord, type BriefSourceKey,
} from './brief-citation';
import {
  briefDocumentFingerprint, briefDocumentMaxBytes, briefDocumentText, briefLanguageSchema,
  migrateBriefDocument, validateBriefDocument, type BriefDocument,
} from './brief-document';
import {
  applyBriefProposal, briefProposalDecisionFingerprint, briefProposalFromSkeleton, briefProposalModeSchema,
  briefProposalRequestFingerprint,
  briefProposalSelectionFingerprint, deterministicCitationCandidates, parseBriefProposal,
  type BriefProposalOutput,
} from './brief-proposals';
import {
  BRIEF_PROMPT_VERSION, briefModelConfig, briefPromptMaxSources, buildBriefPrompt,
  type BriefPromptNote, type BriefPromptReference,
} from './brief-prompts';
import { createPolicyGazette } from './policy-gazette.server';
import { deterministicBriefSkeleton, type BriefAiRunner } from './policy-brief-skeleton.server';
import { createPolicyFiles, PolicyFileError } from './policy-files.server';
import type { ResolvedWorkspace } from './workspace-access.server';
import { allowedWorkspaceMember } from './workspace-permissions';

/**
 * D1 persistence for authored briefs: one head row per brief and one
 * append-only, immutable version row per explicit save.
 *
 * Invariants owned elsewhere and only consumed here:
 * - document validation, text and fingerprint: src/web/brief-document.ts;
 * - permissions: src/web/brief-access.server.ts.
 *
 * The design is docs/design/2026-12-07-brief-authoring-surface.md sections
 * 7.1 (tables), 7.4 (versions and conflicts) and 7.6 (idempotency).
 */

const pageSize = 20;
const readable = allowedWorkspaceMember('workspace.read');
const writable = `${readable} AND ${allowedWorkspaceMember('workspace.policy.write')}`;
const actorArgs = ({ workspaceId, userId, fileId }: BriefActor) => [workspaceId, userId, fileId] as const;

export const briefStatusSchema = z.enum(['draft', 'final']);
export type BriefStatus = z.infer<typeof briefStatusSchema>;

export const createPolicyBriefInput = z.object({
  operationId: z.uuid(),
  title: z.string().trim().min(1).max(160),
  language: briefLanguageSchema,
  document: z.unknown(),
});

export const savePolicyBriefInput = z.object({
  briefId: z.uuid(),
  expectedVersion: z.number().int().min(1),
  expectedFingerprint: z.string().regex(/^[a-f0-9]{64}$/u),
  operationId: z.uuid(),
  status: briefStatusSchema.default('draft'),
  document: z.unknown(),
});

const uniqueKeys = (keys: readonly string[]) => new Set(keys).size === keys.length;

export const generateBriefProposalInput = z.object({
  briefId: z.uuid(),
  operationId: z.uuid(),
  mode: briefProposalModeSchema,
  /** rewrite: the blocks being replaced; other modes ignore it. */
  blockIds: z.array(z.uuid()).max(200).default([]),
  sourceKeys: z.array(z.string().min(1).max(1500)).max(24).refine(uniqueKeys),
  noteIds: z.array(z.uuid()).max(20).refine(uniqueKeys),
  checkKeys: z.array(z.string().min(1).max(100)).max(10).refine(uniqueKeys),
}).superRefine((input, context) => {
  if (input.mode === 'rewrite' && input.blockIds.length === 0) {
    context.addIssue({ code: 'custom', path: ['blockIds'], message: 'rewrite-requires-a-block-range' });
  }
});

export const decideBriefProposalInput = z.object({
  proposalId: z.uuid(),
  operationId: z.uuid(),
  decision: z.enum(['accept', 'reject']),
  blockIds: z.array(z.uuid()).max(200).default([]),
});

export type CreatePolicyBriefInput = z.infer<typeof createPolicyBriefInput>;
export type SavePolicyBriefInput = z.infer<typeof savePolicyBriefInput>;
export type GenerateBriefProposalInput = z.infer<typeof generateBriefProposalInput>;
export type DecideBriefProposalInput = z.infer<typeof decideBriefProposalInput>;
export type BriefProposalStatus = 'pending' | 'accepted' | 'rejected' | 'superseded';
export type BriefProposalRecord = {
  id: string;
  mode: z.infer<typeof briefProposalModeSchema>;
  operationId: string;
  promptVersion: string;
  modelId: string;
  modelParams: typeof briefModelConfig;
  inputVersion: number;
  inputFingerprint: string;
  selectionFingerprint: string;
  output: BriefProposalOutput;
  generationMode: 'ai' | 'deterministic';
  status: BriefProposalStatus;
  createdBy: string;
  createdAt: number;
};
export type GenerateBriefProposalResult =
  | { state: 'proposed'; outcome: 'created' | 'existing'; proposal: BriefProposalRecord }
  | { state: 'unavailable'; mode: 'rewrite' };
export type DecideBriefProposalResult = {
  state: 'decided';
  outcome: 'decided' | 'existing';
  proposalId: string;
  decision: 'accept' | 'reject';
  status: 'accepted' | 'rejected';
  blockIds: string[];
  /** Merged for editor state only; never written as a brief version. */
  document?: BriefDocument;
};

export type PolicyBriefSummary = {
  id: string;
  title: string;
  language: z.infer<typeof briefLanguageSchema>;
  status: BriefStatus;
  author: string;
  updatedAt: number;
  currentVersion: number;
};

export type PolicyBriefVersionSummary = {
  version: number;
  schemaVersion: number;
  author: string;
  createdAt: number;
  parentVersion: number | null;
};

export type PolicyBrief = PolicyBriefSummary & {
  createdAt: number;
  version: PolicyBriefVersionSummary & { document: BriefDocument };
};

/**
 * Drafts (and only drafts) are pruned after this policy period; finals are
 * kept forever (D6). The value is bound as a parameter, never written into SQL.
 */
export const briefDraftRetentionDays = 90;
const dayMilliseconds = 24 * 60 * 60 * 1000;

async function sha256(value: string): Promise<string> {
  const digest = await crypto.subtle.digest('SHA-256', new TextEncoder().encode(value));
  return Array.from(new Uint8Array(digest), byte => byte.toString(16).padStart(2, '0')).join('');
}

/** Deterministic request fingerprint over an array of scalars (no key order). */
function requestFingerprint(parts: readonly unknown[]): Promise<string> {
  return sha256(JSON.stringify(parts));
}

/** Client documents validate against the current schema; a shape error is the house 400, not a raw ZodError. */
function currentBriefDocument(raw: unknown): BriefDocument {
  try {
    return validateBriefDocument(raw);
  } catch (error) {
    if (error instanceof ZodError) throw new PolicyFileError('invalid');
    throw error;
  }
}

/** The 256 KiB bound is over document_json + text, exactly like the table CHECK. */
function assertStoredSize(documentJson: string, text: string): void {
  const bytes = new TextEncoder().encode(documentJson).byteLength + new TextEncoder().encode(text).byteLength;
  if (bytes > briefDocumentMaxBytes) throw new PolicyFileError('invalid');
}

/** Canonical stored keys only: the client may not submit a non-canonical form. */
function canonicalKeys<T>(keys: readonly string[], schema: z.ZodType<T>): T[] {
  return keys.map(key => {
    try {
      const parsed = schema.parse(JSON.parse(key));
      if (JSON.stringify(parsed) === key) return parsed;
    } catch {
      // Fall through to the house invalid error below.
    }
    throw new PolicyFileError('invalid');
  });
}

/** The rewrite range as a document of its own: the selected blocks in document order. */
function briefRangeDocument(document: BriefDocument, blockIds: readonly string[]): BriefDocument {
  const wanted = new Set(blockIds);
  const blocks = document.blocks.filter(block => wanted.has(block.id));
  if (blocks.length !== wanted.size) throw new PolicyFileError('invalid');
  return { ...document, blocks };
}

type ProposalRow = {
  id: string;
  mode: z.infer<typeof briefProposalModeSchema>;
  operationId: string;
  promptVersion: string;
  modelId: string;
  modelParamsJson: string;
  inputVersion: number;
  inputFingerprint: string;
  selectionFingerprint: string;
  outputJson: string;
  generationMode: 'ai' | 'deterministic';
  status: BriefProposalStatus;
  createdBy: string;
  createdAt: number;
};

type ProposalDecisionRow = {
  proposalId: string;
  briefId: string;
  inputVersion: number;
  status: BriefProposalStatus;
  outputJson: string;
  currentVersion: number;
  documentJson: string;
};

function proposalFromRow(row: ProposalRow): BriefProposalRecord {
  return { id: row.id, mode: row.mode, operationId: row.operationId, promptVersion: row.promptVersion,
    modelId: row.modelId, modelParams: JSON.parse(row.modelParamsJson), inputVersion: row.inputVersion,
    inputFingerprint: row.inputFingerprint, selectionFingerprint: row.selectionFingerprint,
    output: JSON.parse(row.outputJson) as BriefProposalOutput, generationMode: row.generationMode,
    status: row.status, createdBy: row.createdBy, createdAt: row.createdAt };
}

type HeadRow = {
  title: string;
  language: z.infer<typeof briefLanguageSchema>;
  status: BriefStatus;
  currentVersion: number;
};

type ReadRow = PolicyBriefSummary & {
  createdAt: number;
  schemaVersion: number;
  documentJson: string;
  versionAuthor: string;
  versionCreatedAt: number;
  parentVersion: number | null;
};

/**
 * One batched read per citation kind. The single mapping from stored records to
 * citation records lives here; brief-citation.ts owns the key shape, numbering
 * and classification that consume them, so no caller maps a claim to a source.
 */
async function loadBriefSourceCitations(
  database: D1Database,
  actor: BriefActor,
  keys: readonly BriefSourceKey[],
  resolved?: ResolvedWorkspace,
): Promise<readonly BriefCitationSourceRecord[]> {
  if (keys.length === 0) return [];
  const files = createPolicyFiles(database);
  const gazette = createPolicyGazette(database);
  // Saved statutes, Gazette observations and checks are official records in
  // v1 (design 4.3); no stored field carries an unofficial origin today.
  const evidenceKeys = keys.filter(([isGazette]) => !isGazette);
  const gazetteKeys = keys.filter(([isGazette]) => isGazette);
  const [evidence, saved] = await Promise.all([
    evidenceKeys.length
      ? files.read(actor, { sourceIds: evidenceKeys.map(([, sourceId]) => sourceId), noteIds: [] }, resolved)
        .then(({ evidence: rows }) => rows)
      : Promise.resolve([]),
    gazetteKeys.length
      ? gazette.references(actor, gazetteKeys.map(([, sourceId]) => sourceId))
      : Promise.resolve([]),
  ]);
  const evidenceByKey = new Map(evidence.map(row => [briefSourceKey(row), row]));
  const gazetteByKey = new Map(saved.map(row => [briefSourceKey(row), row]));
  return keys.flatMap(key => {
    const text = briefKeyText(key);
    const statute = evidenceByKey.get(text);
    if (statute) return [{ sourceKey: key, citation: statute.citation, sourceUrl: statute.sourceUrl,
      language: statute.language, origin: 'official' as const, observedAt: statute.observedAt }];
    const observation = gazetteByKey.get(text);
    return observation ? [{ sourceKey: key, citation: observation.citation, sourceUrl: observation.sourceUrl,
      language: observation.language, origin: 'official' as const, observedAt: observation.gazette.observedAt }] : [];
  });
}

type BriefCheckCitation = BriefCitationCheckRecord & { sourceKey: BriefSourceKey };

/** The same batched check read, keeping the watch's source key so a proposal can cite the pair. */
async function loadBriefCheckCitations(
  database: D1Database,
  actor: BriefActor,
  keys: readonly BriefCheckKey[],
  resolved?: ResolvedWorkspace,
): Promise<readonly BriefCheckCitation[]> {
  if (keys.length === 0) return [];
  const files = createPolicyFiles(database);
  const watchIds = [...new Set(keys.map(([watchId]) => watchId))];
  const completed = await files.readSelectedCheckResults(actor, watchIds, resolved);
  const live = new Map(completed.map(({ watch }) => [watch.id, watch]));
  return keys.flatMap(([watchId]) => {
    const watch = live.get(watchId);
    if (!watch?.lastCheck) return [];
    // The tuple comes from the canonical parser, never from a local key shape.
    const source = parseBriefKey(briefSourceKey(watch));
    if (source?.kind !== 'source') return [];
    return [{ watchId, checkedAt: watch.lastCheck.checkedAt, citation: watch.citation,
      sourceUrl: watch.sourceUrl, language: watch.language, sourceKey: source.sourceKey }];
  });
}

async function resolveBriefCitationsFor(
  database: D1Database,
  actor: BriefActor,
  document: BriefDocument,
  resolved?: ResolvedWorkspace,
): Promise<BriefCitationResolution> {
  const loader: BriefCitationLoader = {
    sources: keys => loadBriefSourceCitations(database, actor, keys, resolved),
    checks: keys => loadBriefCheckCitations(database, actor, keys, resolved),
  };
  return resolveBriefCitations(document, loader);
}

type BriefProposalService = {
  database: D1Database;
  access: ReturnType<typeof createBriefAccess>;
  readBrief: (actor: BriefActor, briefId: string) => Promise<PolicyBrief>;
  ai?: { run: BriefAiRunner };
};

/**
 * The selection's prompt references: document citations first (in document
 * order, so rewrite preservation always has its sources), then selected
 * sources and checks. One entry per source key plus optional check key.
 */
async function proposalReferences(database: D1Database, actor: BriefActor, range: BriefDocument,
  selectedSources: readonly BriefCitationSourceRecord[],
  selectedChecks: readonly BriefCheckCitation[]): Promise<BriefPromptReference[]> {
  const resolution = await resolveBriefCitationsFor(database, actor, range);
  const references: BriefPromptReference[] = [];
  const seen = new Set<string>();
  const add = (reference: BriefPromptReference) => {
    const identity = briefKeyText(reference.sourceKey) + (reference.checkKey ? '|' + briefKeyText(reference.checkKey) : '');
    if (seen.has(identity) || references.length >= briefPromptMaxSources) return;
    seen.add(identity);
    references.push(reference);
  };
  const toCheckKey = (text: string): BriefCheckKey | undefined => {
    try { return briefCheckKeySchema.parse(JSON.parse(text)); } catch { return undefined; }
  };
  for (const resolved of resolution.references) {
    if (!resolved.sourceKey || !resolved.display) continue;
    const firstCheck = resolved.checkKeys.map(toCheckKey).find((key): key is BriefCheckKey => key !== undefined);
    add({ sourceKey: resolved.sourceKey, ...(firstCheck ? { checkKey: firstCheck } : {}),
      citation: resolved.display.citation, sourceUrl: resolved.display.sourceUrl,
      language: resolved.display.language, origin: resolved.display.origin,
      ...(resolved.display.observedAt ? { observedAt: resolved.display.observedAt } : {}),
      gazette: resolved.sourceKey[0] });
  }
  for (const source of selectedSources) {
    add({ sourceKey: source.sourceKey, citation: source.citation, sourceUrl: source.sourceUrl,
      language: source.language, origin: source.origin,
      ...(source.observedAt ? { observedAt: source.observedAt } : {}), gazette: source.sourceKey[0] });
  }
  for (const check of selectedChecks) {
    add({ sourceKey: check.sourceKey, checkKey: [check.watchId, check.checkedAt],
      citation: check.citation, sourceUrl: check.sourceUrl, language: check.language,
      origin: 'official', gazette: check.sourceKey[0] });
  }
  return references;
}

/** Deterministic fallback for draft, sections and citations; rewrite has none (design 3.2). */
function fallbackProposal(mode: 'draft' | 'sections' | 'citations', language: z.infer<typeof briefLanguageSchema>,
  document: BriefDocument, references: readonly BriefPromptReference[],
  notes: readonly BriefPromptNote[]): BriefProposalOutput {
  if (mode === 'citations') return deterministicCitationCandidates(document, references);
  const skeleton = deterministicBriefSkeleton({
    language,
    references: references.map((reference, index) => ({ sourceKey: briefKeyText(reference.sourceKey),
      number: index + 1, citation: reference.citation, sourceUrl: reference.sourceUrl, gazette: reference.gazette })),
    notes: notes.map(note => ({ id: note.id, body: note.body, author: note.author })),
  });
  return briefProposalFromSkeleton(mode, skeleton, references);
}

async function proposalByOperation(database: D1Database, actor: BriefActor, briefId: string, operationId: string): Promise<ProposalRow | null> {
  return database.prepare(`SELECT proposal.id, proposal.mode, proposal.operation_id AS operationId,
      proposal.prompt_version AS promptVersion, proposal.model_id AS modelId,
      proposal.model_params_json AS modelParamsJson, proposal.input_version AS inputVersion,
      proposal.input_fingerprint AS inputFingerprint, proposal.selection_fingerprint AS selectionFingerprint,
      proposal.output_json AS outputJson, proposal.generation_mode AS generationMode, proposal.status,
      proposal.created_by AS createdBy, proposal.created_at AS createdAt
    FROM policy_file_brief_proposal AS proposal
    WHERE proposal.workspace_id = ?1 AND proposal.file_id = ?3 AND proposal.brief_id = ?4
      AND proposal.operation_id = ?5 AND proposal.created_by = ?2 AND ${readable}`)
    .bind(...actorArgs(actor), briefId, operationId).first<ProposalRow>();
}

/**
 * Generates one proposal and stores it. Idempotent by (brief, operation id):
 * a replay returns the stored row and never calls the model again. The model
 * is an injected effect; absent or failing it falls back deterministically
 * (draft, sections, citations) or reports rewrite unavailable, never throws
 * invented text at the author.
 */
async function generateBriefProposal(service: BriefProposalService, actor: BriefActor,
  input: unknown): Promise<GenerateBriefProposalResult> {
  const parsed = generateBriefProposalInput.safeParse(input);
  if (!parsed.success) throw new PolicyFileError('invalid');
  const { briefId, operationId, mode, blockIds, sourceKeys, noteIds, checkKeys } = parsed.data;
  await service.access.requireBriefWrite(actor);
  const brief = await service.readBrief(actor, briefId);
  // A final head is read-only in v1: a proposal is only meaningful for a draft.
  if (brief.status !== 'draft') throw new PolicyFileError('already-submitted');
  const range = mode === 'rewrite' ? briefRangeDocument(brief.version.document, blockIds) : brief.version.document;
  const parsedSourceKeys = canonicalKeys(sourceKeys, briefSourceKeySchema);
  const parsedCheckKeys = canonicalKeys(checkKeys, briefCheckKeySchema);
  const [selectedSources, selectedChecks, noteRows] = await Promise.all([
    loadBriefSourceCitations(service.database, actor, parsedSourceKeys),
    loadBriefCheckCitations(service.database, actor, parsedCheckKeys),
    noteIds.length > 0
      ? createPolicyFiles(service.database).read(actor, { sourceIds: [], noteIds }).then(({ notes }) => notes)
      : Promise.resolve([]),
  ]);
  if (selectedSources.length !== parsedSourceKeys.length || selectedChecks.length !== parsedCheckKeys.length
    || noteRows.length !== noteIds.length) throw new PolicyFileError('already-submitted');
  // The canonical fingerprint of the exact (migrated) document the prompt sees;
  // save requires the same value, so it identifies the input version.
  const inputFingerprint = await briefDocumentFingerprint(brief.version.document,
    { title: brief.title, language: brief.language });
  const selectionFingerprint = await briefProposalSelectionFingerprint({
    sourceKeys: parsedSourceKeys.map(briefKeyText), noteIds,
    checkKeys: parsedCheckKeys.map(briefKeyText), inputFingerprint,
  });
  const requestFingerprint = await briefProposalRequestFingerprint({
    operationId, mode, inputVersion: brief.currentVersion, selectionFingerprint,
  });
  const prior = await proposalByOperation(service.database, actor, briefId, operationId);
  if (prior) {
    const priorRequest = await briefProposalRequestFingerprint({ operationId, mode: prior.mode,
      inputVersion: prior.inputVersion, selectionFingerprint: prior.selectionFingerprint });
    if (priorRequest !== requestFingerprint) throw new PolicyFileError('already-submitted');
    return { state: 'proposed', outcome: 'existing', proposal: proposalFromRow(prior) };
  }
  const references = await proposalReferences(service.database, actor, range, selectedSources, selectedChecks);
  const notes: BriefPromptNote[] = noteRows.map(({ id, body, author }) => ({ id, body, author }));
  const prompt = buildBriefPrompt({ mode, language: brief.language, title: brief.title,
    document: range, references, notes });
  let output: BriefProposalOutput | null = null;
  let generationMode: 'ai' | 'deterministic' = 'deterministic';
  if (service.ai) {
    try {
      const result = await service.ai.run(briefModelConfig.modelId, {
        messages: [{ role: 'system', content: prompt.system }, { role: 'user', content: prompt.user }],
        temperature: briefModelConfig.temperature,
        seed: briefModelConfig.seed,
        max_tokens: briefModelConfig.maxTokens,
      });
      output = parseBriefProposal({ mode, result, references, document: range });
      if (output) generationMode = 'ai';
    } catch {
      output = null;
    }
  }
  if (!output) {
    if (mode === 'rewrite') return { state: 'unavailable', mode: 'rewrite' };
    output = fallbackProposal(mode, brief.language, range, references, notes);
  }
  const id = crypto.randomUUID();
  const createdAt = Date.now();
  const inserted = await service.database.prepare(`INSERT INTO policy_file_brief_proposal(
      workspace_id, file_id, brief_id, id, mode, operation_id, prompt_version, model_id, model_params_json,
      input_version, input_fingerprint, selection_fingerprint, output_json, generation_mode, status, created_by, created_at)
    SELECT head.workspace_id, head.file_id, head.id, ?4, ?5, ?6, ?7, ?8, ?9, ?10, ?11, ?12, ?13, ?14, 'pending', ?2, ?15
    FROM policy_file_brief AS head
    WHERE head.workspace_id = ?1 AND head.file_id = ?3 AND head.id = ?16 AND head.current_version = ?10 AND ${writable}
    ON CONFLICT(workspace_id, file_id, brief_id, operation_id) DO NOTHING`)
    .bind(actor.workspaceId, actor.userId, actor.fileId, id, mode, operationId, BRIEF_PROMPT_VERSION,
      briefModelConfig.modelId, JSON.stringify(briefModelConfig), brief.currentVersion, inputFingerprint,
      selectionFingerprint, JSON.stringify(output), generationMode, createdAt, briefId).run();
  if ((inserted.meta.changes ?? 0) === 1) {
    return { state: 'proposed', outcome: 'created', proposal: { id, mode, operationId,
      promptVersion: BRIEF_PROMPT_VERSION, modelId: briefModelConfig.modelId, modelParams: briefModelConfig,
      inputVersion: brief.currentVersion, inputFingerprint, selectionFingerprint, output, generationMode,
      status: 'pending', createdBy: actor.userId, createdAt } };
  }
  await service.access.requireBriefWrite(actor);
  const concurrent = await proposalByOperation(service.database, actor, briefId, operationId);
  if (concurrent) {
    const concurrentRequest = await briefProposalRequestFingerprint({ operationId, mode: concurrent.mode,
      inputVersion: concurrent.inputVersion, selectionFingerprint: concurrent.selectionFingerprint });
    if (concurrentRequest === requestFingerprint) {
      return { state: 'proposed', outcome: 'existing', proposal: proposalFromRow(concurrent) };
    }
  }
  throw new PolicyFileError('already-submitted');
}

async function decisionByOperation(database: D1Database, actor: BriefActor, briefId: string, operationId: string) {
  return database.prepare(`SELECT decision.decision, decision.block_ids_json AS blockIdsJson,
      decision.request_fingerprint AS requestFingerprint
    FROM policy_file_brief_proposal_decision AS decision
    WHERE decision.workspace_id = ?1 AND decision.file_id = ?3 AND decision.brief_id = ?4
      AND decision.operation_id = ?5 AND decision.decided_by = ?2 AND ${readable}`)
    .bind(...actorArgs(actor), briefId, operationId)
    .first<{ decision: 'accept' | 'reject'; blockIdsJson: string; requestFingerprint: string }>();
}

function decisionStatus(value: 'accept' | 'reject'): 'accepted' | 'rejected' {
  return value === 'accept' ? 'accepted' : 'rejected';
}

/** The document an accept would produce, computed before anything is written. */
function mergedDecisionDocument(row: ProposalDecisionRow, decision: 'accept' | 'reject', stale: boolean,
  blockIds: readonly string[]): BriefDocument | null {
  if (decision !== 'accept' || stale) return null;
  return applyBriefProposal(migrateBriefDocument(JSON.parse(row.documentJson)),
    JSON.parse(row.outputJson) as BriefProposalOutput, blockIds);
}

/** One decision row and the status summary in one batch; true only when both landed. */
async function writeBriefProposalDecision(database: D1Database, actor: BriefActor, input: {
  proposalId: string;
  operationId: string;
  decision: 'accept' | 'reject';
  blockIds: readonly string[];
  request: string;
}): Promise<boolean> {
  const [inserted, updated] = await database.batch([
    database.prepare(`INSERT INTO policy_file_brief_proposal_decision(
        workspace_id, file_id, brief_id, proposal_id, id, operation_id, request_fingerprint,
        decision, block_ids_json, decided_by, decided_at)
      SELECT proposal.workspace_id, proposal.file_id, proposal.brief_id, proposal.id, ?5, ?6, ?7, ?8, ?9, ?2, ?10
      FROM policy_file_brief_proposal AS proposal
      JOIN policy_file_brief AS head
        ON head.workspace_id = proposal.workspace_id AND head.file_id = proposal.file_id AND head.id = proposal.brief_id
      WHERE proposal.workspace_id = ?1 AND proposal.file_id = ?3 AND proposal.id = ?4
        AND proposal.status = 'pending' AND head.current_version = proposal.input_version AND ${writable}
      ON CONFLICT(workspace_id, file_id, brief_id, operation_id) DO NOTHING`)
      .bind(actor.workspaceId, actor.userId, actor.fileId, input.proposalId, crypto.randomUUID(),
        input.operationId, input.request, input.decision, JSON.stringify([...input.blockIds].sort()), Date.now()),
    database.prepare(`UPDATE policy_file_brief_proposal SET status = ?5
      WHERE workspace_id = ?1 AND file_id = ?3 AND id = ?4 AND status = 'pending'
        AND EXISTS (SELECT 1 FROM policy_file_brief_proposal_decision AS entry
          WHERE entry.workspace_id = ?1 AND entry.file_id = ?3
            AND entry.brief_id = policy_file_brief_proposal.brief_id
            AND entry.proposal_id = ?4 AND entry.operation_id = ?2)`)
      .bind(actor.workspaceId, input.operationId, actor.fileId, input.proposalId, decisionStatus(input.decision)),
  ]);
  return (inserted.meta.changes ?? 0) === 1 && (updated.meta.changes ?? 0) === 1;
}

/**
 * Accept or reject one proposal. The decision row and the proposal status
 * summary are written in one batch; a retry replays the stored decision.
 * Accept returns the merged document for editor state only - it never writes
 * a brief version, the author still saves explicitly.
 */
async function decideBriefProposal(service: BriefProposalService, actor: BriefActor,
  input: unknown): Promise<DecideBriefProposalResult> {
  const parsed = decideBriefProposalInput.safeParse(input);
  if (!parsed.success) throw new PolicyFileError('invalid');
  const { proposalId, operationId, decision, blockIds } = parsed.data;
  await service.access.requireBriefWrite(actor);
  const row = await service.database.prepare(`SELECT proposal.id AS proposalId, proposal.brief_id AS briefId,
      proposal.input_version AS inputVersion, proposal.status,
      proposal.output_json AS outputJson, head.current_version AS currentVersion,
      version.document_json AS documentJson
    FROM policy_file_brief_proposal AS proposal
    JOIN policy_file_brief AS head
      ON head.workspace_id = proposal.workspace_id AND head.file_id = proposal.file_id AND head.id = proposal.brief_id
    JOIN policy_file_brief_version AS version
      ON version.workspace_id = proposal.workspace_id AND version.file_id = proposal.file_id
      AND version.brief_id = proposal.brief_id AND version.version = head.current_version
    WHERE proposal.workspace_id = ?1 AND proposal.file_id = ?3 AND proposal.id = ?4 AND ${readable}`)
    .bind(...actorArgs(actor), proposalId).first<ProposalDecisionRow>();
  if (!row) throw new PolicyFileError('not-found');
  const request = await briefProposalDecisionFingerprint({ proposalId, decision, blockIds });
  const stale = row.inputVersion !== row.currentVersion || row.status === 'superseded';
  const merged = mergedDecisionDocument(row, decision, stale, blockIds);
  if (decision === 'accept' && !stale && !merged) throw new PolicyFileError('invalid');
  const current = !stale && row.status === 'pending';
  if (current && await writeBriefProposalDecision(service.database, actor,
    { proposalId, operationId, decision, blockIds, request })) {
    return { state: 'decided', outcome: 'decided', proposalId, decision, status: decisionStatus(decision),
      blockIds: [...blockIds].sort(), ...(merged ? { document: merged } : {}) };
  }
  const prior = await decisionByOperation(service.database, actor, row.briefId, operationId);
  if (prior && prior.requestFingerprint === request) {
    return { state: 'decided', outcome: 'existing', proposalId, decision: prior.decision,
      status: decisionStatus(prior.decision), blockIds: JSON.parse(prior.blockIdsJson),
      ...(prior.decision === 'accept' && merged ? { document: merged } : {}) };
  }
  throw new PolicyFileError('already-submitted');
}

export function createPolicyBriefs(database: D1Database, options?: { ai?: { run: BriefAiRunner } }) {
  const ai = options?.ai;
  const briefAccess = createBriefAccess(database);

  /**
   * Creates the head and version 1 in one atomic batch. The head id is the
   * create operation id, so a retry hits the head primary key and replays the
   * stored outcome instead of creating a second brief (section 7.6).
   */
  async function create(actor: BriefActor, input: unknown) {
    const parsed = createPolicyBriefInput.safeParse(input);
    if (!parsed.success) throw new PolicyFileError('invalid');
    const { operationId, title, language } = parsed.data;
    const document = currentBriefDocument(parsed.data.document);
    const documentJson = JSON.stringify(document);
    const text = briefDocumentText(document);
    assertStoredSize(documentJson, text);
    const fingerprint = await briefDocumentFingerprint(document, { title, language });
    const request = await requestFingerprint([title, language, fingerprint]);
    await briefAccess.requireBriefWrite(actor);
    const now = Date.now();
    const [head, version] = await database.batch([
      database.prepare(`INSERT INTO policy_file_brief(
          workspace_id, file_id, id, title, language, status, author_id, created_at, updated_at, current_version)
        SELECT file.workspace_id, file.id, ?4, ?5, ?6, 'draft', ?2, ?7, ?7, 1
        FROM policy_file AS file
        WHERE file.workspace_id = ?1 AND file.id = ?3 AND ${writable}
        ON CONFLICT(workspace_id, file_id, id) DO NOTHING`)
        .bind(actor.workspaceId, actor.userId, actor.fileId, operationId, title, language, now),
      database.prepare(`INSERT INTO policy_file_brief_version(
          workspace_id, file_id, brief_id, version, schema_version, document_json, text, fingerprint,
          author_id, created_at, parent_version, operation_id, request_fingerprint)
        SELECT head.workspace_id, head.file_id, head.id, 1, ?5, ?6, ?7, ?8, ?2, ?9, NULL, ?4, ?10
        FROM policy_file_brief AS head
        WHERE head.workspace_id = ?1 AND head.file_id = ?3 AND head.id = ?4 AND head.current_version = 1
          AND NOT EXISTS (SELECT 1 FROM policy_file_brief_version AS version
            WHERE version.workspace_id = ?1 AND version.file_id = ?3 AND version.brief_id = ?4)`)
        .bind(actor.workspaceId, actor.userId, actor.fileId, operationId, document.schemaVersion,
          documentJson, text, fingerprint, now, request),
    ]);
    if ((head.meta.changes ?? 0) === 1 && (version.meta.changes ?? 0) === 1) {
      return { id: operationId, outcome: 'created' as const };
    }
    await briefAccess.requireBriefWrite(actor);
    const prior = await database.prepare(`SELECT version.request_fingerprint AS fingerprint
      FROM policy_file_brief_version AS version
      WHERE version.workspace_id = ?1 AND version.file_id = ?3 AND version.brief_id = ?4
        AND version.version = 1 AND version.author_id = ?2 AND ${writable}`)
      .bind(...actorArgs(actor), operationId).first<{ fingerprint: string }>();
    if (prior?.fingerprint === request) return { id: operationId, outcome: 'existing' as const };
    throw new PolicyFileError('already-submitted');
  }

  /**
   * Appends one immutable version under a guarded head update (section 7.4.3).
   * Language and title are immutable at save (D13 for language): the expected
   * fingerprint is recomputed from the head's stored title and language.
   */
  async function save(actor: BriefActor, input: unknown) {
    const parsed = savePolicyBriefInput.safeParse(input);
    if (!parsed.success) throw new PolicyFileError('invalid');
    const { briefId, expectedVersion, expectedFingerprint, operationId, status } = parsed.data;
    await briefAccess.requireBriefWrite(actor);
    const head = await database.prepare(`SELECT head.title, head.language, head.status,
        head.current_version AS currentVersion
      FROM policy_file_brief AS head
      WHERE head.workspace_id = ?1 AND head.file_id = ?3 AND head.id = ?4 AND ${readable}`)
      .bind(...actorArgs(actor), briefId).first<HeadRow>();
    if (!head) throw new PolicyFileError('not-found');
    const document = currentBriefDocument(parsed.data.document);
    const documentJson = JSON.stringify(document);
    const text = briefDocumentText(document);
    assertStoredSize(documentJson, text);
    const fingerprint = await briefDocumentFingerprint(document, { title: head.title, language: head.language });
    if (fingerprint !== expectedFingerprint) throw new PolicyFileError('already-submitted');
    // Design 4.4 + D12: a final brief may not carry a broken citation or an
    // unresolved unverified marker; drafts always save. The guard runs before
    // the write, so a blocked final appends no version and leaves the head as is.
    if (status === 'final') {
      const resolution = await resolveBriefCitationsFor(database, actor, document);
      if (resolution.references.some(reference => reference.status === 'broken')
        || document.blocks.some(block => block.content.some(run => run.type === 'unverified'))) {
        throw new PolicyFileError('final-blocked');
      }
    }
    const request = await requestFingerprint([expectedVersion, expectedFingerprint, status, fingerprint]);
    const now = Date.now();
    const nextVersion = expectedVersion + 1;
    const [inserted, updated] = await database.batch([
      database.prepare(`INSERT INTO policy_file_brief_version(
          workspace_id, file_id, brief_id, version, schema_version, document_json, text, fingerprint,
          author_id, created_at, parent_version, operation_id, request_fingerprint)
        SELECT head.workspace_id, head.file_id, head.id, ?5, ?6, ?7, ?8, ?9, ?2, ?10, ?11, ?13, ?12
        FROM policy_file_brief AS head
        WHERE head.workspace_id = ?1 AND head.file_id = ?3 AND head.id = ?4
          AND head.current_version = ?11 AND head.status = 'draft' AND ${writable}
        ON CONFLICT(workspace_id, file_id, brief_id, operation_id) DO NOTHING`)
        .bind(actor.workspaceId, actor.userId, actor.fileId, briefId, nextVersion, document.schemaVersion,
          documentJson, text, fingerprint, now, expectedVersion, request, operationId),
      database.prepare(`UPDATE policy_file_brief
        SET current_version = ?5, status = ?6, updated_at = ?7
        WHERE workspace_id = ?1 AND file_id = ?3 AND id = ?4
          AND current_version = ?8 AND status = 'draft'
          AND EXISTS (SELECT 1 FROM policy_file_brief_version AS version
            WHERE version.workspace_id = ?1 AND version.file_id = ?3 AND version.brief_id = ?4
              AND version.version = ?5 AND version.operation_id = ?2)`)
        .bind(actor.workspaceId, operationId, actor.fileId, briefId, nextVersion, status, now, expectedVersion),
      // Design 7.5: a new version supersedes every pending proposal made from an
      // older one, in the same batch. The EXISTS guard ties it to this save's
      // inserted version, so a lost expectedVersion closes nothing.
      database.prepare(`UPDATE policy_file_brief_proposal SET status = 'superseded'
        WHERE workspace_id = ?1 AND file_id = ?3 AND brief_id = ?4 AND status = 'pending' AND input_version < ?5
          AND EXISTS (SELECT 1 FROM policy_file_brief_version AS version
            WHERE version.workspace_id = ?1 AND version.file_id = ?3 AND version.brief_id = ?4
              AND version.version = ?5 AND version.operation_id = ?2)`)
        .bind(actor.workspaceId, operationId, actor.fileId, briefId, nextVersion),
    ]);
    if ((inserted.meta.changes ?? 0) === 1 && (updated.meta.changes ?? 0) === 1) {
      return { id: briefId, version: nextVersion, outcome: 'saved' as const };
    }
    await briefAccess.requireBriefWrite(actor);
    const prior = await database.prepare(`SELECT version.version, version.request_fingerprint AS fingerprint
      FROM policy_file_brief_version AS version
      WHERE version.workspace_id = ?1 AND version.file_id = ?3 AND version.brief_id = ?4
        AND version.operation_id = ?5 AND version.author_id = ?2 AND ${writable}`)
      .bind(...actorArgs(actor), briefId, operationId).first<{ version: number; fingerprint: string }>();
    if (prior && prior.fingerprint === request) {
      return { id: briefId, version: prior.version, outcome: 'existing' as const };
    }
    // A lost expectedVersion (zero rows inserted, head unchanged) and a reused
    // operation id with a different request are both 409, as is a final head.
    throw new PolicyFileError('already-submitted');
  }

  /** Head plus the current version's document, migrated on read, never silently. */
  async function read(actor: BriefActor, briefId: string, resolved?: ResolvedWorkspace): Promise<PolicyBrief> {
    const { canReadFinalOnly } = await briefAccess.access(actor, resolved);
    if (!z.uuid().safeParse(briefId).success) throw new PolicyFileError('not-found');
    const row = await database.prepare(`SELECT head.id, head.title, head.language, head.status,
        author.name AS author, head.created_at AS createdAt, head.updated_at AS updatedAt,
        head.current_version AS currentVersion, version.schema_version AS schemaVersion,
        version.document_json AS documentJson, version_author.name AS versionAuthor,
        version.created_at AS versionCreatedAt, version.parent_version AS parentVersion
      FROM policy_file_brief AS head
      JOIN user AS author ON author.id = head.author_id
      JOIN policy_file_brief_version AS version
        ON version.workspace_id = head.workspace_id AND version.file_id = head.file_id
        AND version.brief_id = head.id AND version.version = head.current_version
      JOIN user AS version_author ON version_author.id = version.author_id
      WHERE head.workspace_id = ?1 AND head.file_id = ?3 AND head.id = ?4 AND ${readable}
        ${canReadFinalOnly ? "AND head.status = 'final'" : ''}`)
      .bind(...actorArgs(actor), briefId).first<ReadRow>();
    if (!row) throw new PolicyFileError('not-found');
    const document = migrateBriefDocument(JSON.parse(row.documentJson));
    return {
      id: row.id, title: row.title, language: row.language, status: row.status, author: row.author,
      updatedAt: row.updatedAt, currentVersion: row.currentVersion, createdAt: row.createdAt,
      version: { version: row.currentVersion, schemaVersion: row.schemaVersion, author: row.versionAuthor,
        createdAt: row.versionCreatedAt, parentVersion: row.parentVersion, document },
    };
  }

  /** Heads, newest first; viewers resolve finals only (the access helper decides). */
  async function list(actor: BriefActor, cursor?: string, resolved?: ResolvedWorkspace) {
    const { canReadFinalOnly } = await briefAccess.access(actor, resolved);
    if (cursor !== undefined && !z.uuid().safeParse(cursor).success) throw new PolicyFileError('invalid');
    const { results } = await database.prepare(`SELECT head.id, head.title, head.language, head.status,
        author.name AS author, head.updated_at AS updatedAt, head.current_version AS currentVersion
      FROM policy_file_brief AS head
      JOIN user AS author ON author.id = head.author_id
      WHERE head.workspace_id = ?1 AND head.file_id = ?3 AND ${readable}
        ${canReadFinalOnly ? "AND head.status = 'final'" : ''}
        AND (?4 IS NULL OR (head.updated_at, head.id) < (
          SELECT updated_at, id FROM policy_file_brief WHERE workspace_id = ?1 AND file_id = ?3 AND id = ?4
        ))
      ORDER BY head.updated_at DESC, head.id DESC LIMIT ?5`)
      .bind(...actorArgs(actor), cursor ?? null, pageSize + 1).all<PolicyBriefSummary>();
    const briefs = results.slice(0, pageSize);
    return { briefs, nextCursor: results.length > pageSize ? briefs.at(-1)?.id ?? null : null };
  }

  /** Immutable version summaries, newest first; no document content. */
  async function versions(actor: BriefActor, briefId: string, resolved?: ResolvedWorkspace): Promise<PolicyBriefVersionSummary[]> {
    const { canReadFinalOnly } = await briefAccess.access(actor, resolved);
    if (!z.uuid().safeParse(briefId).success) throw new PolicyFileError('not-found');
    const head = await database.prepare(`SELECT head.id FROM policy_file_brief AS head
      WHERE head.workspace_id = ?1 AND head.file_id = ?3 AND head.id = ?4 AND ${readable}
        ${canReadFinalOnly ? "AND head.status = 'final'" : ''}`)
      .bind(...actorArgs(actor), briefId).first<{ id: string }>();
    if (!head) throw new PolicyFileError('not-found');
    const { results } = await database.prepare(`SELECT version.version, version.schema_version AS schemaVersion,
        author.name AS author, version.created_at AS createdAt, version.parent_version AS parentVersion
      FROM policy_file_brief_version AS version
      JOIN user AS author ON author.id = version.author_id
      WHERE version.workspace_id = ?1 AND version.file_id = ?3 AND version.brief_id = ?4
      ORDER BY version.version DESC`)
      .bind(...actorArgs(actor), briefId).all<PolicyBriefVersionSummary>();
    return results;
  }

  /** One batched read per citation kind; the mapping lives in brief-citation.ts. */
  async function resolveCitations(actor: BriefActor, document: BriefDocument, resolved?: ResolvedWorkspace) {
    return resolveBriefCitationsFor(database, actor, document, resolved);
  }

  /** Deletes draft heads (versions cascade) older than the retention period. Finals are kept forever (D6). */
  async function pruneDrafts(now = Date.now()): Promise<number> {
    const cutoff = now - briefDraftRetentionDays * dayMilliseconds;
    const { results } = await database.prepare(`DELETE FROM policy_file_brief
      WHERE status = 'draft' AND updated_at < ?1 RETURNING id`).bind(cutoff).all<{ id: string }>();
    return results.length;
  }

  const proposalService: BriefProposalService = { database, access: briefAccess, readBrief: read, ai };
  const generate = (actor: BriefActor, input: unknown) => generateBriefProposal(proposalService, actor, input);
  const decide = (actor: BriefActor, input: unknown) => decideBriefProposal(proposalService, actor, input);

  return { create, save, read, list, versions, resolveCitations, pruneDrafts, generate, decide };
}
