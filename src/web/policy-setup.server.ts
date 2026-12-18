import { z } from 'zod';
import { gazetteLanguages, type GazetteLanguage } from './policy-gazette';
import { allowedPolicyFileMember, PolicyFileError } from './policy-files.server';
import { criteriaFromSetupDraft, eligiblePolicyCriteriaGazetteLanguages, policyCriteriaJson } from './policy-criteria';
import { policySetupDraftSchema, readyPolicySetupDraftSchema, type PolicySetupDraft } from './policy-setup';
import { authorizeWorkspace, createWorkspaceAccess, WorkspaceAccessError, type ResolvedWorkspace } from './workspace-access.server';

type Actor = { workspaceId: string; userId: string };
type DraftActor = Actor & { draftId: string };
type SetupRow = { id: string; draftJson: string; version: number; updatedAt: number; confirmedAt: number | null; createdLocales: string };
export type PolicySetupConfirmation = { fileId: string; confirmedAt: number; createdLocales: GazetteLanguage[] };
export type PolicySetupRecord = { id: string; version: number; draft: PolicySetupDraft; updatedAt: number;
  confirmation: PolicySetupConfirmation | null };
export type PolicySetupDraftSummary = { id: string; title: string; updatedAt: number; stage: 'edit' | 'review' };

export class PolicySetupAvailabilityError extends PolicyFileError {
  constructor() {
    super('already-submitted');
    this.name = 'PolicySetupAvailabilityError';
  }
}

const uuid = z.uuid();
const version = z.number().int().positive();
const locales = z.array(z.enum(gazetteLanguages)).max(2).refine(value => new Set(value).size === value.length);
const columns = `setup.id, setup.draft_json AS draftJson, setup.version, setup.updated_at AS updatedAt,
  setup.confirmed_at AS confirmedAt, setup.created_locales AS createdLocales`;
const returning = columns.replaceAll('setup.', '');
const readable = allowedPolicyFileMember('workspace.read');
const writable = `${readable} AND ${allowedPolicyFileMember('workspace.policy.write')}`;
const ownDraft = `setup.workspace_id = ?1 AND setup.created_by = ?2`;
const claimedDraft = `${ownDraft} AND setup.id = ?3 AND setup.confirmation_token = ?4 AND ${writable}`;
const actorKeys = ({ workspaceId, userId }: Actor) => [workspaceId, userId] as const;

function decode(row: SetupRow): PolicySetupRecord {
  try {
    const draft = policySetupDraftSchema.parse(JSON.parse(row.draftJson));
    const confirmation = row.confirmedAt === null ? null
      : { fileId: row.id, confirmedAt: row.confirmedAt, createdLocales: locales.parse(JSON.parse(row.createdLocales)) };
    return { id: row.id, version: row.version, draft, updatedAt: row.updatedAt, confirmation };
  } catch {
    throw new WorkspaceAccessError('unavailable');
  }
}

function eligibleLocales(draft: PolicySetupDraft, gazetteAvailable: boolean): GazetteLanguage[] {
  return gazetteAvailable ? eligiblePolicyCriteriaGazetteLanguages(criteriaFromSetupDraft(draft)) : [];
}

export function createPolicySetups(database: D1Database) {
  const access = createWorkspaceAccess(database);

  function ownRow(actor: Actor, draftId?: string) {
    const select = `SELECT ${columns} FROM policy_file_setup AS setup WHERE ${ownDraft} AND ${writable}`;
    return draftId === undefined
      ? database.prepare(`${select} AND setup.confirmed_at IS NULL`).bind(...actorKeys(actor)).first<SetupRow>()
      : database.prepare(`${select} AND setup.id = ?3`).bind(...actorKeys(actor), draftId).first<SetupRow>();
  }

  async function read(actor: Actor, draftId?: string, resolved?: ResolvedWorkspace) {
    await authorizeWorkspace(access, actor, resolved, 'write-policy');
    if (draftId !== undefined && !uuid.safeParse(draftId).success) throw new PolicyFileError('not-found');
    const row = await ownRow(actor, draftId);
    if (row) return decode(row);
    if (draftId !== undefined) throw new PolicyFileError('not-found');
    return null;
  }

  function saveDraftRow(actor: DraftActor, expectedVersion: number | null, draftJson: string) {
    const payload = [...actorKeys(actor), actor.draftId, draftJson, Date.now()] as const;
    if (expectedVersion === null) {
      return database.prepare(`INSERT INTO policy_file_setup AS setup (workspace_id, id, created_by, draft_json, version, updated_at)
        SELECT ?1, ?3, ?2, ?4, 1, ?5 WHERE ${writable} ON CONFLICT DO NOTHING RETURNING ${returning}`)
        .bind(...payload).first<SetupRow>();
    }
    return database.prepare(`UPDATE policy_file_setup AS setup SET draft_json = ?4, version = setup.version + 1, updated_at = ?5
      WHERE ${ownDraft} AND setup.id = ?3 AND setup.confirmed_at IS NULL AND setup.version = ?6 AND setup.draft_json <> ?4
        AND ${writable} RETURNING ${returning}`).bind(...payload, expectedVersion).first<SetupRow>();
  }

  async function save(actor: DraftActor & { expectedVersion: number | null; draft: PolicySetupDraft }) {
    await access.requireWorkspace(actor, 'write-policy');
    const parsed = policySetupDraftSchema.safeParse(actor.draft);
    if (!uuid.safeParse(actor.draftId).success || !version.nullable().safeParse(actor.expectedVersion).success || !parsed.success) {
      throw new PolicyFileError('invalid');
    }
    const draftJson = JSON.stringify(parsed.data);
    const row = await saveDraftRow(actor, actor.expectedVersion, draftJson);
    if (row) return decode(row);

    await access.requireWorkspace(actor, 'write-policy');
    const prior = await ownRow(actor, actor.draftId);
    if (!prior && actor.expectedVersion !== null) throw new PolicyFileError('not-found');
    // Repeating a save of the same revision is safe after a timed-out response.
    const expected = actor.expectedVersion ?? 0;
    if (prior?.confirmedAt === null && prior.draftJson === draftJson && (prior.version === expected || prior.version === expected + 1)) {
      return decode(prior);
    }
    throw new PolicyFileError('already-submitted');
  }

  async function commit(actor: DraftActor, current: SetupRow, createdLocales: GazetteLanguage[]) {
    const token = crypto.randomUUID();
    const revisionId = crypto.randomUUID();
    const criteriaJson = policyCriteriaJson(criteriaFromSetupDraft(JSON.parse(current.draftJson) as PolicySetupDraft));
    const now = Date.now();
    const keys = [...actorKeys(actor), actor.draftId, token] as const;
    await database.batch([
      database.prepare(`UPDATE policy_file_setup AS setup SET confirmation_token = ?4, confirmed_at = ?5, created_locales = ?6
        WHERE ${ownDraft} AND setup.id = ?3 AND setup.confirmed_at IS NULL AND setup.version = ?7 AND setup.draft_json = ?8
          AND ${writable} AND NOT EXISTS (SELECT 1 FROM policy_file WHERE workspace_id = ?1 AND id = ?3)`)
        .bind(...keys, now, JSON.stringify(createdLocales), current.version, current.draftJson),
      database.prepare(`INSERT INTO policy_file(workspace_id, id, title, created_by, created_at)
        SELECT setup.workspace_id, setup.id, json_extract(setup.draft_json, '$.title'), setup.created_by, setup.confirmed_at
        FROM policy_file_setup AS setup WHERE ${claimedDraft}`).bind(...keys),
      database.prepare(`INSERT INTO policy_file_criteria_revision(
          workspace_id,file_id,revision_id,sequence,previous_revision_id,criteria_json,origin,actor_user_id,created_at,reason,operation_id)
        SELECT setup.workspace_id,setup.id,?5,1,NULL,?6,'setup',setup.created_by,setup.confirmed_at,
          'Initial guided policy setup confirmation.',?4
        FROM policy_file_setup AS setup WHERE ${claimedDraft}`)
        .bind(...keys, revisionId, criteriaJson),
      database.prepare(`INSERT INTO policy_file_criteria_head(workspace_id,file_id,current_revision_id,version)
        SELECT workspace_id,file_id,revision_id,sequence FROM policy_file_criteria_revision
        WHERE workspace_id=?1 AND file_id=?3 AND revision_id=?5 AND origin='setup'
        ON CONFLICT(workspace_id,file_id) DO NOTHING`).bind(...keys, revisionId),
      database.prepare(`INSERT INTO policy_file_gazette_watch(
          workspace_id, file_id, language, term, version, criteria_revision_id)
        SELECT setup.workspace_id, setup.id, lane.value,
          json_extract(setup.draft_json, CASE lane.value WHEN 'en' THEN '$.termEn' ELSE '$.termFr' END),
          CASE lane.value WHEN 'en' THEN ?5 ELSE ?6 END, ?7
        FROM policy_file_setup AS setup JOIN json_each(setup.created_locales) AS lane WHERE ${claimedDraft}`)
        .bind(...keys, crypto.randomUUID(), crypto.randomUUID(), revisionId),
    ]);
  }

  async function confirm(actor: DraftActor & {
    expectedVersion: number; gazetteAvailable: boolean; reviewedGazetteAvailable: boolean;
  }): Promise<PolicySetupConfirmation> {
    await access.requireWorkspace(actor, 'write-policy');
    if (!uuid.safeParse(actor.draftId).success || !version.safeParse(actor.expectedVersion).success
      || typeof actor.gazetteAvailable !== 'boolean' || typeof actor.reviewedGazetteAvailable !== 'boolean') {
      throw new PolicyFileError('invalid');
    }
    const current = await ownRow(actor, actor.draftId);
    if (!current) throw new PolicyFileError('not-found');
    if (current.version !== actor.expectedVersion) throw new PolicyFileError('already-submitted');
    const record = decode(current);
    if (record.confirmation) return record.confirmation;
    const ready = readyPolicySetupDraftSchema.safeParse(record.draft);
    if (!ready.success) throw new PolicyFileError('invalid');

    const createdLocales = eligibleLocales(ready.data, actor.gazetteAvailable);
    const reviewedLocales = eligibleLocales(ready.data, actor.reviewedGazetteAvailable);
    if (createdLocales.join(',') !== reviewedLocales.join(',')) throw new PolicySetupAvailabilityError();
    await commit(actor, current, createdLocales);
    const saved = await read(actor, actor.draftId);
    if (saved?.version !== actor.expectedVersion || !saved.confirmation) throw new PolicyFileError('already-submitted');
    return saved.confirmation;
  }

  async function listDrafts(actor: Actor, { limit = 20 }: { limit?: number } = {}) {
    await access.requireWorkspace(actor, 'write-policy');
    const { results } = await database.prepare(`SELECT setup.id, setup.updated_at AS updatedAt,
        json_extract(setup.draft_json, '$.title') AS title, setup.draft_json AS draftJson
      FROM policy_file_setup AS setup
      WHERE setup.workspace_id = ?1 AND setup.created_by = ?2 AND setup.confirmed_at IS NULL
      ORDER BY setup.updated_at DESC, setup.id LIMIT ?3`)
      .bind(...actorKeys(actor), Math.min(Math.max(limit, 1), 50)).all<{ id: string; title: string; updatedAt: number; draftJson: string }>();
    return results.flatMap(row => {
      try {
        const draft = policySetupDraftSchema.parse(JSON.parse(row.draftJson));
        return [{
          id: row.id, title: draft.title, updatedAt: row.updatedAt,
          stage: readyPolicySetupDraftSchema.safeParse(draft).success ? 'review' as const : 'edit' as const,
        }];
      } catch {
        return [];
      }
    });
  }

  async function discard(actor: Actor & { draftId: string }) {
    await access.requireWorkspace(actor, 'write-policy');
    if (!uuid.safeParse(actor.draftId).success) throw new PolicyFileError('invalid');
    const row = await database.prepare(`DELETE FROM policy_file_setup
      WHERE workspace_id = ?1 AND created_by = ?2 AND id = ?3 AND confirmed_at IS NULL
      RETURNING id`).bind(...actorKeys(actor), actor.draftId).first<{ id: string }>();
    return Boolean(row);
  }

  async function readFileSetup(actor: Actor & { fileId: string }, resolved?: ResolvedWorkspace) {
    await authorizeWorkspace(access, actor, resolved);
    const row = await database.prepare(`SELECT ${columns} FROM policy_file_setup AS setup
      JOIN policy_file AS file ON file.workspace_id = setup.workspace_id AND file.id = setup.id
      WHERE setup.workspace_id = ?1 AND setup.id = ?3 AND setup.confirmed_at IS NOT NULL AND ${readable}`)
      .bind(...actorKeys(actor), actor.fileId).first<SetupRow>();
    if (!row) return null;
    const { draft, confirmation } = decode(row);
    if (!confirmation) return null;
    return { draft, confirmation };
  }

  return { read, save, confirm, listDrafts, discard, readFileSetup };
}
