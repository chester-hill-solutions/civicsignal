import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import { briefKeyText, briefSourceKeySchema } from '../src/web/brief-citation';
import {
  briefDocumentFingerprint, migrateBriefDocument, validateBriefDocument, type BriefDocument,
} from '../src/web/brief-document';
import { BRIEF_PROMPT_VERSION, briefModelConfig } from '../src/web/brief-prompts';
import { createPolicyBriefs } from '../src/web/policy-briefs.server';
import {
  briefEditorDocumentForSave, briefEditorReducer, briefFinalBlockers, briefProposalPartIds,
  canSaveBriefFinal, initialBriefEditorState,
} from '../services/home/app/brief-editor-state';
import { workerdAuthD1 } from './helpers/workerd-auth-d1';

/**
 * One real policy file end to end in Workerd D1, with the stub runner only:
 * create a draft -> generate an AI proposal -> accept blocks into editor
 * state -> resolve citations -> a blocked final -> draft save -> final save ->
 * list -> migrated read. It crosses the owner modules; it does not re-test
 * any one of them in isolation.
 */

const title = 'End-to-end policy brief';
const language = 'en' as const;
const owner = { workspaceId: 'brief-workspace', userId: 'owner', fileId: 'file' };
const writer = { ...owner, userId: 'writer' };
const viewer = { ...owner, userId: 'viewer' };

const evidenceId = 'statutes-canada:end-to-end-act';
const evidenceCitation = 'End-to-end Act, s. 5';
const evidenceUrl = 'https://laws-lois.justice.gc.ca/eng/acts/E-1/section-5.html';
const evidenceObservedAt = '2026-12-01T00:00:00Z';
const selectionKey = briefKeyText(briefSourceKeySchema.parse([false, evidenceId, 'en']));

function uuid(index: number): string {
  return '00000000-0000-4000-8000-' + String(index).padStart(12, '0');
}

const draftDocument: BriefDocument = validateBriefDocument({ schemaVersion: 1, blocks: [
  { type: 'heading', level: 1, id: uuid(1), content: [{ type: 'text', text: 'Overview' }] },
  { type: 'paragraph', id: uuid(2), content: [{ type: 'text', text: 'Does the Act apply?' }] },
] });

describe.runIf(process.env.CIVICSIGNAL_WORKERD_TESTS === '1')('authored brief end to end in D1', () => {
  let harness: Awaited<ReturnType<typeof workerdAuthD1>>;
  let db: D1Database;
  let briefs: ReturnType<typeof createPolicyBriefs>;

  beforeAll(async () => {
    harness = await workerdAuthD1('brief-end-to-end-test');
    db = harness.db;
    await db.batch([
      db.prepare("INSERT INTO workspace(id,name) VALUES ('brief-workspace','Briefs')"),
      db.prepare(`INSERT INTO user(id,name,email,email_verified) VALUES
        ('owner','Owner','owner@example.test',1), ('writer','Writer','writer@example.test',1),
        ('viewer','Viewer','viewer@example.test',1)`),
      db.prepare(`INSERT INTO workspace_member(id,workspace_id,user_id,role_id) VALUES
        ('owner-brief','brief-workspace','owner','owner'), ('writer-brief','brief-workspace','writer','member'),
        ('viewer-brief','brief-workspace','viewer','viewer')`),
      db.prepare(`INSERT INTO policy_file(workspace_id,id,title,created_by) VALUES ('brief-workspace','file',?1,'owner')`)
        .bind(title),
      db.prepare(`INSERT INTO policy_file_evidence(workspace_id, file_id, corpus_id, source_id, language, act, section,
          citation, source_url, attribution, excerpt, observed_at, saved_by)
        VALUES ('brief-workspace', 'file', 'statutes-canada', ?1, 'en', 'End-to-end Act', '5', ?2, ?3, 'Justice Laws',
          NULL, ?4, 'owner')`).bind(evidenceId, evidenceCitation, evidenceUrl, evidenceObservedAt),
    ]);
    briefs = createPolicyBriefs(db);
  });
  afterAll(async () => { await harness?.dispose(); });

  it('runs draft -> AI proposal -> accept -> resolve -> final and reads it back migrated', async () => {
    const versionCount = async () => {
      const row = await db.prepare('SELECT count(*) AS n FROM policy_file_brief_version').first<{ n: number }>();
      return row?.n ?? 0;
    };
    const headState = () => db.prepare('SELECT status, current_version AS currentVersion FROM policy_file_brief')
      .first<{ status: string; currentVersion: number }>();

    // 1. Create the draft (version 1) and open an editor session on it.
    const briefId = crypto.randomUUID();
    expect(await briefs.create(writer, { operationId: briefId, title, language, document: draftDocument }))
      .toEqual({ id: briefId, outcome: 'created' });
    const loaded = await briefs.read(writer, briefId);
    let state = initialBriefEditorState({ currentVersion: loaded.currentVersion, status: loaded.status,
      updatedAt: loaded.updatedAt, document: loaded.version.document });
    expect(state).toMatchObject({ status: 'saved', baseVersion: 1, dirty: false });

    // 2. Generate an AI proposal (mode draft) with the stub runner.
    const calls: { model: string; input: unknown }[] = [];
    const proposing = createPolicyBriefs(db, { ai: { run: async (model, input) => {
      calls.push({ model, input });
      return { response: JSON.stringify({ blocks: [
        { type: 'paragraph', runs: [{ text: 'The Act applies. ' }, { citation: 1 }] },
        { type: 'paragraph', runs: [{ unverified: 'Officials expect the guidance to change.' }] },
      ] }) };
    } } });
    const generateOperationId = crypto.randomUUID();
    state = briefEditorReducer(state, { type: 'proposal-started', mode: 'draft', operationId: generateOperationId });
    const generateInput = { briefId, operationId: generateOperationId, mode: 'draft' as const, blockIds: [],
      sourceKeys: [selectionKey], noteIds: [], checkKeys: [] };
    const generated = await proposing.generate(writer, generateInput);
    expect(generated.state).toBe('proposed');
    if (generated.state !== 'proposed') return;
    expect(generated.outcome).toBe('created');
    expect(generated.proposal.generationMode).toBe('ai');
    expect(calls).toHaveLength(1);
    // Replay by operation id: no second model call.
    expect(await proposing.generate(writer, generateInput)).toMatchObject({ state: 'proposed', outcome: 'existing',
      proposal: { id: generated.proposal.id } });
    expect(calls).toHaveLength(1);

    // The proposal row records its prompt and model identity.
    expect(await db.prepare(`SELECT prompt_version AS promptVersion, model_id AS modelId,
        model_params_json AS modelParamsJson, generation_mode AS generationMode, status, input_version AS inputVersion
      FROM policy_file_brief_proposal WHERE id = ?`).bind(generated.proposal.id).first()).toEqual({
      promptVersion: BRIEF_PROMPT_VERSION, modelId: briefModelConfig.modelId,
      modelParamsJson: JSON.stringify(briefModelConfig), generationMode: 'ai', status: 'pending', inputVersion: 1,
    });

    state = briefEditorReducer(state, { type: 'proposal-received', proposal: {
      id: generated.proposal.id, mode: generated.proposal.mode, operationId: generated.proposal.operationId,
      inputVersion: generated.proposal.inputVersion, generationMode: generated.proposal.generationMode,
      output: generated.proposal.output } });
    expect(state.proposal.phase).toBe('review');

    // 3. Accept every block into editor state; no version is written.
    const versionsBeforeAccept = await versionCount();
    const acceptedIds = briefProposalPartIds(generated.proposal.output);
    const decisionOperationId = crypto.randomUUID();
    const decided = await proposing.decide(writer, { proposalId: generated.proposal.id,
      operationId: decisionOperationId, decision: 'accept', blockIds: [] });
    state = briefEditorReducer(state, { type: 'proposal-block-accepted', blockIds: acceptedIds });
    expect(decided.state).toBe('decided');
    expect(state.document).toEqual(decided.document);
    expect(state.document.blocks).toHaveLength(draftDocument.blocks.length + 2);
    expect(await versionCount()).toBe(versionsBeforeAccept);
    // The stub's citation is the seeded source, not an invented one.
    expect(state.document.blocks.flatMap(block => block.content)
      .flatMap(run => run.type === 'citation' ? [briefKeyText(run.sourceKey)] : [])).toEqual([selectionKey]);

    // The decision row is the authoritative accept log.
    expect(await db.prepare(`SELECT decision, decided_by AS decidedBy, operation_id AS operationId,
        proposal_id AS proposalId FROM policy_file_brief_proposal_decision`).first())
      .toEqual({ decision: 'accept', decidedBy: 'writer', operationId: decisionOperationId,
        proposalId: generated.proposal.id });
    expect(await db.prepare('SELECT status FROM policy_file_brief_proposal WHERE id = ?')
      .bind(generated.proposal.id).first()).toEqual({ status: 'accepted' });

    // 4. Resolve citations: the kept citation is ok, the marker is still there.
    const resolution = await briefs.resolveCitations(writer, state.document);
    state = briefEditorReducer(state, { type: 'citations-resolved', resolution });
    expect(resolution.references.map(reference => reference.status)).toEqual(['ok']);
    const prepared = briefEditorDocumentForSave(state.document);
    expect(prepared.ok).toBe(true);
    if (!prepared.ok) return;
    const expectedFingerprint = await briefDocumentFingerprint(prepared.document, { title, language });

    // 5. A final save with the unverified marker is blocked, visibly and on the server.
    expect(briefFinalBlockers(state.document, state.citationResolution)).toEqual(['unverified']);
    expect(canSaveBriefFinal(state)).toBe(false);
    await expect(briefs.save(writer, { briefId, expectedVersion: state.baseVersion,
      expectedFingerprint, operationId: crypto.randomUUID(), status: 'final', document: prepared.document }))
      .rejects.toMatchObject({ status: 409, code: 'final-blocked' });
    expect(await versionCount()).toBe(1);
    expect(await headState()).toEqual({ status: 'draft', currentVersion: 1 });

    // 6. Drafts are not blocked: the same document saves as version 2.
    const draftOperationId = crypto.randomUUID();
    state = briefEditorReducer(state, { type: 'save-started', operationId: draftOperationId, version: 2,
      saveStatus: 'draft', documentJson: JSON.stringify(state.document) });
    expect(await briefs.save(writer, { briefId, expectedVersion: 1, expectedFingerprint,
      operationId: draftOperationId, document: prepared.document }))
      .toEqual({ id: briefId, version: 2, outcome: 'saved' });
    state = briefEditorReducer(state, { type: 'save-succeeded', operationId: draftOperationId, version: 2,
      savedAt: Date.now() });
    expect(state.baseVersion).toBe(2);

    // 7. The author removes the unverified block; the final save now passes.
    const marker = state.document.blocks.find(block => block.content.some(run => run.type === 'unverified'));
    expect(marker).toBeDefined();
    if (!marker) return;
    state = briefEditorReducer(state, { type: 'block-removed', blockId: marker.id });
    expect(briefFinalBlockers(state.document, state.citationResolution)).toEqual([]);
    expect(canSaveBriefFinal(state)).toBe(true);
    const finalDocument = briefEditorDocumentForSave(state.document);
    expect(finalDocument.ok).toBe(true);
    if (!finalDocument.ok) return;
    const finalOperationId = crypto.randomUUID();
    state = briefEditorReducer(state, { type: 'save-started', operationId: finalOperationId, version: 3,
      saveStatus: 'final', documentJson: JSON.stringify(state.document) });
    expect(await briefs.save(writer, { briefId, expectedVersion: 2,
      expectedFingerprint: await briefDocumentFingerprint(finalDocument.document, { title, language }),
      operationId: finalOperationId, status: 'final', document: finalDocument.document }))
      .toEqual({ id: briefId, version: 3, outcome: 'saved' });
    state = briefEditorReducer(state, { type: 'save-succeeded', operationId: finalOperationId, version: 3,
      savedAt: Date.now() });
    expect(state.announcement).toEqual({ kind: 'saved-final', version: 3 });

    // 8. The list shows the final to writers and viewers, and the read migrates it.
    expect((await briefs.list(writer)).briefs.filter(brief => brief.id === briefId)).toMatchObject([
      { id: briefId, status: 'final', currentVersion: 3 }]);
    expect((await briefs.list(viewer)).briefs.map(brief => brief.id)).toContain(briefId);
    const finalRead = await briefs.read(owner, briefId);
    expect(finalRead).toMatchObject({ id: briefId, status: 'final', currentVersion: 3,
      version: { version: 3, parentVersion: 2, schemaVersion: 1 } });
    expect(finalRead.version.document).toEqual(finalDocument.document);
    const stored = await db.prepare('SELECT document_json AS documentJson FROM policy_file_brief_version WHERE brief_id = ? AND version = 3')
      .bind(briefId).first<{ documentJson: string }>();
    expect(migrateBriefDocument(JSON.parse(stored?.documentJson ?? 'null'))).toEqual(finalRead.version.document);
  }, 20_000);
});