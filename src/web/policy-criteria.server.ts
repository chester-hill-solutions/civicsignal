import { allowedPolicyFileMember, createPolicyFiles, PolicyFileError } from './policy-files.server';
import { eligiblePolicyCriteriaGazetteLanguages, policyCriteriaEditSchema, policyCriteriaJson,
  policyCriteriaPreviewSchema, policyCriteriaSchema, type PolicyCriteria, type PolicyCriteriaRecord,
  type PolicyCriteriaRevision } from './policy-criteria';

type FileActor = { workspaceId: string; userId: string; fileId: string };
type HeadRow = {
  workspaceId: string;
  fileId: string;
  title: string;
  revisionId: string;
  headVersion: number;
  sequence: number;
  previousRevisionId: string | null;
  criteriaJson: string;
  origin: PolicyCriteriaRevision['origin'];
  actorUserId: string | null;
  createdAt: number;
  reason: string;
  operationId: string;
};
type RevisionRow = Omit<HeadRow, 'title' | 'headVersion'>;

const readable = allowedPolicyFileMember('workspace.read');
const writable = `${readable} AND ${allowedPolicyFileMember('workspace.policy.write')}`;
const actorArgs = ({ workspaceId, userId, fileId }: FileActor) => [workspaceId, userId, fileId] as const;
const revisionColumns = `revision.workspace_id AS workspaceId, revision.file_id AS fileId,
  revision.revision_id AS revisionId, revision.sequence, revision.previous_revision_id AS previousRevisionId,
  revision.criteria_json AS criteriaJson, revision.origin, revision.actor_user_id AS actorUserId,
  revision.created_at AS createdAt, revision.reason, revision.operation_id AS operationId`;

function decodeRevision(row: RevisionRow): PolicyCriteriaRevision {
  let criteria: PolicyCriteria;
  try {
    criteria = policyCriteriaSchema.parse(JSON.parse(row.criteriaJson));
  } catch {
    throw new PolicyFileError('invalid');
  }
  return { workspaceId: row.workspaceId, fileId: row.fileId, revisionId: row.revisionId,
    sequence: Number(row.sequence), previousRevisionId: row.previousRevisionId, criteria,
    origin: row.origin, actorUserId: row.actorUserId, createdAt: Number(row.createdAt),
    reason: row.reason, operationId: row.operationId };
}

function recordFromHead(row: HeadRow): PolicyCriteriaRecord {
  return { revision: decodeRevision(row), headVersion: Number(row.headVersion) };
}

function matchesPriorOperation(row: RevisionRow, actor: FileActor, criteriaJson: string, reason: string) {
  return row.actorUserId === actor.userId && row.criteriaJson === criteriaJson && row.reason === reason;
}

export type SavePolicyCriteriaResult = {
  revision: PolicyCriteriaRevision;
  headVersion: number;
  changed: boolean;
  replayed: boolean;
};

export type PolicyCriteriaPreview = {
  complete: false;
  retrievalUnits: 0;
  window: { from: string; through: string; days: number; retainedHistoryFrom: string | null };
  retainedEventCount: number;
  knownCurrentRevisionMatches: number;
  knownRetainedMatchEvents: number;
  delta: { status: 'unchanged' | 'unknown'; addedCount: number | null; removedCount: number | null };
  gaps: string[];
};

export function createPolicyFileCriteria(database: D1Database) {
  const files = createPolicyFiles(database);

  async function current(actor: FileActor, { write = false }: { write?: boolean } = {}): Promise<PolicyCriteriaRecord | null> {
    const file = write ? await (async () => {
      await files.requireLookupAccess(actor);
      return database.prepare(`SELECT title FROM policy_file WHERE workspace_id=?1 AND id=?3 AND ${writable}`)
        .bind(...actorArgs(actor)).first<{ title: string }>();
    })() : (await files.readFile(actor)).file;
    if (!file) return null;
    const row = await database.prepare(`SELECT file.workspace_id AS workspaceId, file.id AS fileId, file.title,
        head.current_revision_id AS revisionId, head.version AS headVersion,
        revision.sequence, revision.previous_revision_id AS previousRevisionId, revision.criteria_json AS criteriaJson,
        revision.origin, revision.actor_user_id AS actorUserId, revision.created_at AS createdAt,
        revision.reason, revision.operation_id AS operationId
      FROM policy_file AS file
      JOIN policy_file_criteria_head AS head ON head.workspace_id=file.workspace_id AND head.file_id=file.id
      JOIN policy_file_criteria_revision AS revision ON revision.workspace_id=head.workspace_id
        AND revision.file_id=head.file_id AND revision.revision_id=head.current_revision_id
      WHERE file.workspace_id=?1 AND file.id=?3 AND ${write ? writable : readable}`)
      .bind(...actorArgs(actor)).first<HeadRow>();
    return row ? recordFromHead(row) : null;
  }

  async function read(actor: FileActor) {
    return current(actor);
  }

  /** Seed post-migration legacy files lazily; existing rows are normally seeded by migration 0018. */
  async function seedLegacy(actor: FileActor, now = Date.now()) {
    await files.requireLookupAccess(actor);
    const revisionId = `legacy-seed:${actor.workspaceId}:${actor.fileId}`;
    const operationId = revisionId;
    const criteria = await database.prepare(`SELECT
        COALESCE((SELECT term FROM policy_file_gazette_watch WHERE workspace_id=?1 AND file_id=?3 AND language='en'),'') AS termEn,
        COALESCE((SELECT term FROM policy_file_gazette_watch WHERE workspace_id=?1 AND file_id=?3 AND language='fr'),'') AS termFr
      FROM policy_file WHERE workspace_id=?1 AND id=?3 AND ${writable}`)
      .bind(...actorArgs(actor)).first<{ termEn: string; termFr: string }>();
    if (!criteria) throw new PolicyFileError('not-found');
    const value: PolicyCriteria = { question: '', termEn: criteria.termEn, termFr: criteria.termFr,
      exclusionsEn: [], exclusionsFr: [] };
    const criteriaJson = policyCriteriaJson(value);
    await database.batch([
      database.prepare(`INSERT INTO policy_file_criteria_revision(
          workspace_id,file_id,revision_id,sequence,previous_revision_id,criteria_json,origin,actor_user_id,created_at,reason,operation_id)
        SELECT ?1,?3,?4,1,NULL,?5,'legacy-seed',?2,?6,
          'Seeded from this existing file and its current Gazette watch terms.',?7
        FROM policy_file WHERE workspace_id=?1 AND id=?3 AND ${writable}
          AND NOT EXISTS (SELECT 1 FROM policy_file_criteria_head WHERE workspace_id=?1 AND file_id=?3)
        ON CONFLICT(workspace_id,file_id,operation_id) DO NOTHING`)
        .bind(actor.workspaceId, actor.userId, actor.fileId, revisionId, criteriaJson, now, operationId),
      database.prepare(`INSERT INTO policy_file_criteria_head(workspace_id,file_id,current_revision_id,version)
        SELECT workspace_id,file_id,revision_id,sequence FROM policy_file_criteria_revision
        WHERE workspace_id=?1 AND file_id=?3 AND revision_id=?4 AND origin='legacy-seed'
        ON CONFLICT(workspace_id,file_id) DO NOTHING`)
        .bind(actor.workspaceId, actor.userId, actor.fileId, revisionId),
      database.prepare(`UPDATE policy_file_gazette_watch SET criteria_revision_id=?4
        WHERE workspace_id=?1 AND file_id=?3 AND EXISTS (
          SELECT 1 FROM policy_file_criteria_head WHERE workspace_id=?1 AND file_id=?3 AND current_revision_id=?4
        ) AND ${writable}`)
        .bind(actor.workspaceId, actor.userId, actor.fileId, revisionId),
    ]);
    return current(actor, { write: true });
  }

  async function save(actor: FileActor & {
    expectedRevisionId: string;
    expectedVersion: number;
    operationId: string;
    reason: string;
    criteria: PolicyCriteria;
  }): Promise<SavePolicyCriteriaResult> {
    await files.requireLookupAccess(actor);
    const parsedInput = policyCriteriaEditSchema.safeParse({
      fileId: actor.fileId,
      expectedRevisionId: actor.expectedRevisionId,
      expectedVersion: actor.expectedVersion,
      operationId: actor.operationId,
      reason: actor.reason,
      criteria: actor.criteria,
    });
    if (!parsedInput.success) throw new PolicyFileError('invalid');
    const file = await database.prepare(`SELECT title FROM policy_file WHERE workspace_id=?1 AND id=?3 AND ${writable}`)
      .bind(...actorArgs(actor)).first<{ title: string }>();
    if (!file) throw new PolicyFileError('not-found');
    const parsedCriteria = policyCriteriaSchema.safeParse(parsedInput.data.criteria);
    if (!parsedCriteria.success) throw new PolicyFileError('invalid');
    const criteria = parsedCriteria.data;
    const criteriaJson = policyCriteriaJson(criteria);
    const priorOperation = await database.prepare(`SELECT ${revisionColumns}
      FROM policy_file_criteria_revision AS revision
      WHERE revision.workspace_id=?1 AND revision.file_id=?3 AND revision.operation_id=?4 AND ${writable}`)
      .bind(actor.workspaceId, actor.userId, actor.fileId, parsedInput.data.operationId).first<RevisionRow>();
    if (priorOperation) {
      if (!matchesPriorOperation(priorOperation, actor, criteriaJson, parsedInput.data.reason)) {
        throw new PolicyFileError('already-submitted');
      }
      const latest = await current(actor, { write: true });
      if (!latest) throw new PolicyFileError('not-found');
      return { revision: decodeRevision(priorOperation), headVersion: latest.headVersion, changed: true, replayed: true };
    }

    if (!await current(actor, { write: true })) await seedLegacy(actor);
    const latest = await current(actor, { write: true });
    if (!latest) throw new PolicyFileError('not-found');
    if (latest.revision.revisionId !== parsedInput.data.expectedRevisionId
      || latest.headVersion !== parsedInput.data.expectedVersion) throw new PolicyFileError('already-submitted');
    if (policyCriteriaJson(latest.revision.criteria) === criteriaJson) {
      return { revision: latest.revision, headVersion: latest.headVersion, changed: false, replayed: false };
    }

    const revisionId = crypto.randomUUID();
    const now = Date.now();
    const sync = criteriaSyncStatements(database, actor, criteria, revisionId, latest.headVersion + 1);
    const results = await database.batch([
      database.prepare(`INSERT INTO policy_file_criteria_revision(
          workspace_id,file_id,revision_id,sequence,previous_revision_id,criteria_json,origin,actor_user_id,created_at,reason,operation_id)
        SELECT ?1,?3,?4,head.version+1,head.current_revision_id,?7,'edit',?2,?8,?9,?10
        FROM policy_file_criteria_head AS head
        JOIN policy_file AS file ON file.workspace_id=head.workspace_id AND file.id=head.file_id
        WHERE head.workspace_id=?1 AND head.file_id=?3 AND head.current_revision_id=?5 AND head.version=?6
          AND ${writable} AND NOT EXISTS (SELECT 1 FROM policy_file_criteria_revision
            WHERE workspace_id=?1 AND file_id=?3 AND operation_id=?10)
        ON CONFLICT DO NOTHING`)
        .bind(actor.workspaceId, actor.userId, actor.fileId, revisionId, parsedInput.data.expectedRevisionId,
          parsedInput.data.expectedVersion, criteriaJson, now, parsedInput.data.reason, parsedInput.data.operationId),
      database.prepare(`UPDATE policy_file_criteria_head SET current_revision_id=?4,version=version+1
        WHERE workspace_id=?1 AND file_id=?3 AND current_revision_id=?5 AND version=?6 AND ${writable}
          AND EXISTS (SELECT 1 FROM policy_file_criteria_revision AS revision
            WHERE revision.workspace_id=?1 AND revision.file_id=?3 AND revision.revision_id=?4
              AND revision.operation_id=?7)`)
        .bind(actor.workspaceId, actor.userId, actor.fileId, revisionId, parsedInput.data.expectedRevisionId,
          parsedInput.data.expectedVersion, parsedInput.data.operationId),
      ...sync,
    ]);
    const inserted = Number(results[0]?.meta.changes ?? 0) === 1;
    const advanced = Number(results[1]?.meta.changes ?? 0) === 1;
    if (!inserted || !advanced) {
      const replay = await database.prepare(`SELECT ${revisionColumns}
        FROM policy_file_criteria_revision AS revision
        WHERE revision.workspace_id=?1 AND revision.file_id=?3 AND revision.operation_id=?4 AND ${writable}`)
        .bind(actor.workspaceId, actor.userId, actor.fileId, parsedInput.data.operationId).first<RevisionRow>();
      if (replay && matchesPriorOperation(replay, actor, criteriaJson, parsedInput.data.reason)) {
        const head = await current(actor, { write: true });
        if (head) return { revision: decodeRevision(replay), headVersion: head.headVersion, changed: true, replayed: true };
      }
      throw new PolicyFileError('already-submitted');
    }
    const saved = await database.prepare(`SELECT ${revisionColumns} FROM policy_file_criteria_revision AS revision
      WHERE revision.workspace_id=?1 AND revision.file_id=?3 AND revision.revision_id=?4 AND ${writable}`)
      .bind(actor.workspaceId, actor.userId, actor.fileId, revisionId).first<RevisionRow>();
    if (!saved) throw new PolicyFileError('already-submitted');
    return { revision: decodeRevision(saved), headVersion: latest.headVersion + 1, changed: true, replayed: false };
  }

  async function preview(actor: FileActor & { criteria: PolicyCriteria; windowDays?: number }, now = Date.now()): Promise<PolicyCriteriaPreview> {
    await files.requireLookupAccess(actor);
    const parsed = policyCriteriaPreviewSchema.safeParse({ fileId: actor.fileId, criteria: actor.criteria,
      windowDays: actor.windowDays ?? 30 });
    if (!parsed.success) throw new PolicyFileError('invalid');
    const head = await current(actor, { write: true });
    if (!head) throw new PolicyFileError('not-found');
    const end = new Date(now).toISOString();
    const capStartMs = now - parsed.data.windowDays * 24 * 60 * 60 * 1000;
    const capStart = new Date(capStartMs).toISOString();
    const retained = await database.prepare(`SELECT MIN(event.first_observed_at) AS retainedHistoryFrom
      FROM policy_file_event AS event WHERE event.workspace_id=?1 AND event.file_id=?3 AND ${readable}`)
      .bind(...actorArgs(actor)).first<{ retainedHistoryFrom: string | null }>();
    const retainedHistoryFrom = retained?.retainedHistoryFrom ?? null;
    const retainedMs = retainedHistoryFrom ? Date.parse(retainedHistoryFrom) : Number.NaN;
    const from = !retainedHistoryFrom ? end : Number.isFinite(retainedMs) && retainedMs > capStartMs
      ? new Date(Math.min(retainedMs, now)).toISOString() : capStart;
    const counts = await database.prepare(`SELECT
        COUNT(DISTINCT event.position) AS retainedEventCount,
        COUNT(DISTINCT association.event_position) AS knownRetainedMatchEvents,
        COUNT(DISTINCT CASE WHEN association.rule_revision_id=?6 THEN association.event_position END) AS knownCurrentRevisionMatches
      FROM policy_file_event AS event
      LEFT JOIN policy_file_event_match AS association
        ON association.workspace_id=event.workspace_id AND association.file_id=event.file_id
          AND association.event_position=event.position AND association.origin='live'
      WHERE event.workspace_id=?1 AND event.file_id=?3 AND event.first_observed_at>=?4
        AND event.first_observed_at<=?5 AND ${readable}`)
      .bind(actor.workspaceId, actor.userId, actor.fileId, from, end, head.revision.revisionId)
      .first<{ retainedEventCount: number; knownRetainedMatchEvents: number; knownCurrentRevisionMatches: number }>();
    const unchanged = policyCriteriaJson(head.revision.criteria) === policyCriteriaJson(parsed.data.criteria);
    const days = Math.min(parsed.data.windowDays, Math.max(0, Math.ceil((now - Date.parse(from)) / (24 * 60 * 60 * 1000))));
    return {
      complete: false,
      retrievalUnits: 0,
      window: { from, through: end, days, retainedHistoryFrom },
      retainedEventCount: Number(counts?.retainedEventCount ?? 0),
      knownCurrentRevisionMatches: Number(counts?.knownCurrentRevisionMatches ?? 0),
      knownRetainedMatchEvents: Number(counts?.knownRetainedMatchEvents ?? 0),
      delta: unchanged ? { status: 'unchanged', addedCount: 0, removedCount: 0 }
        : { status: 'unknown', addedCount: null, removedCount: null },
      gaps: unchanged ? [] : [
        'Nonmatching source candidates are not retained in Home history.',
        'Source content is not retained in Home history, so proposed criteria cannot be re-evaluated locally.',
        'Exact added and removed match counts are unknown; this preview is incomplete.',
      ],
    };
  }

  async function saveGazetteTerms(actor: FileActor, terms: Partial<Record<'en' | 'fr', string>>) {
    await files.requireLookupAccess(actor);
    const supplied = (['en', 'fr'] as const).filter(language => Boolean(terms[language]));
    if (!supplied.length) throw new PolicyFileError('invalid');
    let head = await current(actor, { write: true });
    if (!head) head = await seedLegacy(actor) ?? null;
    if (!head) throw new PolicyFileError('not-found');
    // An explicit Gazette watch term is a direct positive watch term; clear
    // any exclusion for that language because Gazette does not evaluate
    // exclusions in its lane adapter.
    const criteria: PolicyCriteria = { ...head.revision.criteria,
      ...(terms.en ? { termEn: terms.en, exclusionsEn: [] } : {}),
      ...(terms.fr ? { termFr: terms.fr, exclusionsFr: [] } : {}) };
    return save({ ...actor, expectedRevisionId: head.revision.revisionId, expectedVersion: head.headVersion,
      operationId: crypto.randomUUID(), reason: 'Updated Gazette watch terms through the explicit Gazette terms form.', criteria });
  }

  return { read, save, preview, seedLegacy, saveGazetteTerms };
}

function criteriaSyncStatements(database: D1Database, actor: FileActor, criteria: PolicyCriteria,
  revisionId: string, headVersion: number): D1PreparedStatement[] {
  const eligible = new Set(eligiblePolicyCriteriaGazetteLanguages(criteria));
  return (['en', 'fr'] as const).map(language => {
    if (!eligible.has(language)) {
      return database.prepare(`DELETE FROM policy_file_gazette_watch
        WHERE workspace_id=?1 AND file_id=?3 AND language=?4 AND ${allowedPolicyFileMember('workspace.read')}
          AND ${allowedPolicyFileMember('workspace.policy.write')}
          AND EXISTS (SELECT 1 FROM policy_file_criteria_head WHERE workspace_id=?1 AND file_id=?3
            AND current_revision_id=?5 AND version=?6)`)
        .bind(actor.workspaceId, actor.userId, actor.fileId, language, revisionId, headVersion);
    }
    const term = language === 'en' ? criteria.termEn : criteria.termFr;
    return database.prepare(`INSERT INTO policy_file_gazette_watch(
        workspace_id,file_id,language,term,version,criteria_revision_id)
      SELECT ?1,?3,?4,?5,?6,?7 FROM policy_file_criteria_head AS head
      WHERE head.workspace_id=?1 AND head.file_id=?3 AND head.current_revision_id=?7 AND head.version=?8
        AND ${allowedPolicyFileMember('workspace.read')} AND ${allowedPolicyFileMember('workspace.policy.write')}
      ON CONFLICT(workspace_id,file_id,language) DO UPDATE SET
        criteria_revision_id=excluded.criteria_revision_id,
        version=CASE WHEN policy_file_gazette_watch.term=excluded.term THEN policy_file_gazette_watch.version ELSE excluded.version END,
        term=excluded.term,
        cursor=CASE WHEN policy_file_gazette_watch.term=excluded.term THEN policy_file_gazette_watch.cursor ELSE NULL END,
        page_id=CASE WHEN policy_file_gazette_watch.term=excluded.term THEN policy_file_gazette_watch.page_id ELSE NULL END,
        latest_page=CASE WHEN policy_file_gazette_watch.term=excluded.term THEN policy_file_gazette_watch.latest_page ELSE NULL END,
        lease_id=CASE WHEN policy_file_gazette_watch.term=excluded.term THEN policy_file_gazette_watch.lease_id ELSE NULL END,
        lease_until=CASE WHEN policy_file_gazette_watch.term=excluded.term THEN policy_file_gazette_watch.lease_until ELSE NULL END`)
      .bind(actor.workspaceId, actor.userId, actor.fileId, language, term, crypto.randomUUID(), revisionId, headVersion);
  });
}
