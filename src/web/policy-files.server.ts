import { z } from 'zod';
import { createEvidenceProofs, type EvidenceProofOptions, type SavedPolicyEvidence } from './policy-evidence.server';
import { canFollowProvision, isCompletedProvisionCheck, sameWatchScope, savedWatchCheck, type SavedWatchCheck, type WatchedProvision } from './policy-watch';
import { createWorkspaceAccess, WorkspaceAccessError } from './workspace-access.server';

export { maxEvidenceProofLength, type PolicySourceEvidence, type SavedPolicyEvidence } from './policy-evidence.server';

type Actor = { userId: string; workspaceId: string };
type PolicyFile = { id: string; title: string };
type PolicyNote = { id: string; author: string | null; body: string; citation: string | null; sourceUrl: string | null; createdAt: number };
type NoteInput = Actor & { fileId: string; operationId: string; body: string; citation: string; sourceUrl: string };
type FileActor = Actor & { fileId: string };
export type PolicyFileEvidence = SavedPolicyEvidence & { watchId: string | null };
type WatchRow = Omit<WatchedProvision, 'lastCheck'> & { lastResult: string | null };

const statuses = { invalid: 400, 'not-found': 404, 'already-submitted': 409, 'final-blocked': 409 } as const;

export class PolicyFileError extends Error {
  readonly status: typeof statuses[keyof typeof statuses];

  constructor(readonly code: keyof typeof statuses) {
    super(code);
    this.status = statuses[code];
  }
}

// Resolve capabilities again inside each storage statement so concurrent role changes take effect before writing.
export const allowedPolicyFileMember = (feature: 'workspace.read' | 'workspace.policy.write') => `EXISTS (
  SELECT 1 FROM workspace_member AS member
  WHERE member.workspace_id = ?1 AND member.user_id = ?2
    AND member.role_id IN ('owner', 'admin', 'member'${feature === 'workspace.read' ? ", 'viewer'" : ''}) AND COALESCE((
    SELECT permission.allowed FROM workspace_feature_permission AS permission
    WHERE permission.feature_id = '${feature}' AND permission.role_id = member.role_id
      AND (permission.workspace_id = member.workspace_id OR permission.workspace_id IS NULL)
    ORDER BY permission.workspace_id IS NULL LIMIT 1
  ), 0) = 1
)`;

const allowedMember = allowedPolicyFileMember;

export const createPolicyFileForm = z.object({ operationId: z.uuid(), title: z.string().trim().min(1).max(160) });
export const policyNoteForm = z.object({ operationId: z.uuid(), body: z.string().trim().min(1).max(4000),
  citation: z.string().trim().max(240).default(''), sourceUrl: z.string().trim().max(1500).default(''),
}).superRefine((note, context) => {
  if (!note.sourceUrl) {
    if (note.citation) context.addIssue({ code: 'custom', path: ['sourceUrl'], message: 'source-required' });
    return;
  }
  let source: URL;
  try { source = new URL(note.sourceUrl); }
  catch { context.addIssue({ code: 'custom', path: ['sourceUrl'], message: 'https-required' }); return; }
  if (source.protocol !== 'https:' || source.username || source.password) {
    context.addIssue({ code: 'custom', path: ['sourceUrl'], message: 'https-required' });
  }
  if (!note.citation) context.addIssue({ code: 'custom', path: ['citation'], message: 'citation-required' });
});

function noteSource(citation: string, url: string) {
  if (!citation && !url) return null;
  if (!citation || citation.length > 240 || url.length > 1500) throw new PolicyFileError('invalid');
  let source: URL;
  try { source = new URL(url); }
  catch { throw new PolicyFileError('invalid'); }
  if (source.protocol !== 'https:' || source.username || source.password) throw new PolicyFileError('invalid');
  return { citation, url: source.href };
}

export function createPolicyFiles(database: D1Database, options?: EvidenceProofOptions) {
  const access = createWorkspaceAccess(database);
  const proofs = createEvidenceProofs(options);

  async function list(actor: Actor) {
    const workspace = await access.requireWorkspace(actor);
    const { results } = await database.prepare(`SELECT id, title FROM policy_file
      WHERE workspace_id = ?1 AND ${allowedMember('workspace.read')} ORDER BY created_at DESC, id`)
      .bind(actor.workspaceId, actor.userId).all<PolicyFile>();
    return { workspace, files: results };
  }

  async function read(actor: FileActor, selected?: { sourceIds: readonly string[]; noteIds: readonly string[] }) {
    const workspace = await access.requireWorkspace(actor);
    const identity = [actor.workspaceId, actor.userId, actor.fileId] as const;
    const [file, notes, evidence] = await database.batch<PolicyFile | PolicyNote | PolicyFileEvidence>([
      fileQuery(actor),
      database.prepare(`SELECT note.id, author.name AS author, note.body, note.citation,
          note.source_url AS sourceUrl, note.created_at AS createdAt
        FROM policy_file_note AS note LEFT JOIN user AS author ON author.id = note.author_id
        WHERE note.workspace_id = ?1 AND note.file_id = ?3 AND ${allowedMember('workspace.read')}
        ${selected ? 'AND note.id IN (SELECT value FROM json_each(?4))' : ''}
        ORDER BY note.created_at DESC, note.id`).bind(...identity, ...(selected ? [JSON.stringify(selected.noteIds)] : [])),
      database.prepare(`SELECT evidence.source_id AS sourceId, evidence.act, evidence.section, evidence.language,
          evidence.citation, evidence.source_url AS sourceUrl, evidence.attribution, evidence.excerpt,
          evidence.observed_at AS observedAt, evidence.saved_at AS savedAt, author.name AS author, watch.id AS watchId
        FROM policy_file_evidence AS evidence LEFT JOIN user AS author ON author.id = evidence.saved_by
        LEFT JOIN policy_file_watch AS watch USING (workspace_id, file_id, corpus_id, source_id, language)
        WHERE evidence.workspace_id = ?1 AND evidence.file_id = ?3 AND ${allowedMember('workspace.read')}
        ${selected ? 'AND evidence.source_id IN (SELECT value FROM json_each(?4))' : ''}
        ORDER BY evidence.saved_at DESC, evidence.source_id, evidence.language`)
        .bind(...identity, ...(selected ? [JSON.stringify(selected.sourceIds)] : [])),
    ]);
    const record = file.results[0] as PolicyFile | undefined;
    if (!record) throw new PolicyFileError('not-found');
    return { workspace, file: record, notes: notes.results as PolicyNote[], evidence: evidence.results as PolicyFileEvidence[] };
  }

  function fileQuery(actor: FileActor) {
    return database.prepare(`SELECT id, title FROM policy_file WHERE workspace_id = ?1 AND id = ?3
      AND ${allowedMember('workspace.read')}`).bind(actor.workspaceId, actor.userId, actor.fileId);
  }

  async function readFile(actor: FileActor) {
    const workspace = await access.requireWorkspace(actor);
    const file = await fileQuery(actor).first<PolicyFile>();
    if (!file) throw new PolicyFileError('not-found');
    return { workspace, file };
  }

  async function requireLookupAccess(actor: Actor & { fileId: string }) {
    await access.requireWorkspace(actor, 'write-policy');
    const file = await database.prepare(`SELECT id FROM policy_file WHERE workspace_id = ?1 AND id = ?3
      AND ${allowedMember('workspace.read')} AND ${allowedMember('workspace.policy.write')}`)
      .bind(actor.workspaceId, actor.userId, actor.fileId).first<{ id: string }>();
    if (!file) throw new PolicyFileError('not-found');
  }

  async function create(actor: Actor & { operationId: string; title: string }) {
    await access.requireWorkspace(actor, 'write-policy');
    const input = createPolicyFileForm.safeParse(actor);
    if (!input.success) throw new PolicyFileError('invalid');
    const { title } = input.data;
    const inserted = await database.prepare(`INSERT INTO policy_file(workspace_id, id, title, created_by)
      SELECT ?1, ?3, ?4, ?2 WHERE ${allowedMember('workspace.read')} AND ${allowedMember('workspace.policy.write')}
      ON CONFLICT(workspace_id, id) DO NOTHING RETURNING id`)
      .bind(actor.workspaceId, actor.userId, actor.operationId, title).first<{ id: string }>();
    if (inserted) return inserted.id;
    await access.requireWorkspace(actor, 'write-policy');
    const prior = await database.prepare('SELECT id, title FROM policy_file WHERE workspace_id = ? AND id = ? AND created_by = ?')
      .bind(actor.workspaceId, actor.operationId, actor.userId).first<PolicyFile>();
    if (prior?.title === title) return prior.id;
    throw new PolicyFileError('already-submitted');
  }

  async function addNote(actor: NoteInput) {
    await access.requireWorkspace(actor, 'write-policy');
    const input = policyNoteForm.safeParse(actor);
    if (!input.success) throw new PolicyFileError('invalid');
    const { body } = input.data;
    const source = noteSource(input.data.citation, input.data.sourceUrl);
    const citation = source?.citation ?? null;
    const sourceUrl = source?.url ?? null;
    const inserted = await database.prepare(`INSERT INTO policy_file_note(workspace_id, file_id, id, author_id, body, citation, source_url)
      SELECT file.workspace_id, file.id, ?4, ?2, ?5, ?6, ?7 FROM policy_file AS file
      WHERE file.workspace_id = ?1 AND file.id = ?3 AND ${allowedMember('workspace.read')} AND ${allowedMember('workspace.policy.write')}
      ON CONFLICT(workspace_id, file_id, id) DO NOTHING RETURNING id`)
      .bind(actor.workspaceId, actor.userId, actor.fileId, actor.operationId, body, citation, sourceUrl).first<{ id: string }>();
    if (inserted) return;
    await access.requireWorkspace(actor, 'write-policy');
    const file = await database.prepare('SELECT id FROM policy_file WHERE workspace_id = ? AND id = ?')
      .bind(actor.workspaceId, actor.fileId).first<{ id: string }>();
    if (!file) throw new PolicyFileError('not-found');
    const prior = await database.prepare(`SELECT body, citation, source_url AS sourceUrl FROM policy_file_note
      WHERE workspace_id = ? AND file_id = ? AND id = ? AND author_id = ?`)
      .bind(actor.workspaceId, actor.fileId, actor.operationId, actor.userId).first<Pick<PolicyNote, 'body' | 'citation' | 'sourceUrl'>>();
    if (prior?.body === body && prior.citation === citation && prior.sourceUrl === sourceUrl) return;
    throw new PolicyFileError('already-submitted');
  }

  async function saveEvidence(actor: Actor & { fileId: string; proof: string }) {
    await requireLookupAccess(actor);
    const evidence = await proofs.verify(actor, actor.proof);
    if (!evidence) throw new PolicyFileError('invalid');
    const { sourceId, language, act, section, citation, sourceUrl, attribution, excerpt, observedAt } = evidence;
    const inserted = await database.prepare(`INSERT INTO policy_file_evidence(
        workspace_id, file_id, corpus_id, source_id, language, act, section, citation, source_url, attribution, excerpt, observed_at, saved_by)
      SELECT file.workspace_id, file.id, 'statutes-canada', ?4, ?5, ?6, ?7, ?8, ?9, ?10, ?11, ?12, ?2
      FROM policy_file AS file
      WHERE file.workspace_id = ?1 AND file.id = ?3 AND ${allowedMember('workspace.read')} AND ${allowedMember('workspace.policy.write')}
      ON CONFLICT(workspace_id, file_id, corpus_id, source_id, language) DO NOTHING RETURNING source_id`)
      .bind(actor.workspaceId, actor.userId, actor.fileId, sourceId, language, act, section, citation, sourceUrl,
        attribution, excerpt, observedAt).first<{ source_id: string }>();
    if (inserted) return 'saved' as const;

    await requireLookupAccess(actor);
    const prior = await database.prepare(`SELECT source_id FROM policy_file_evidence
      WHERE workspace_id = ?1 AND file_id = ?3 AND corpus_id = 'statutes-canada' AND source_id = ?4 AND language = ?5
        AND ${allowedMember('workspace.read')} AND ${allowedMember('workspace.policy.write')}`)
      .bind(actor.workspaceId, actor.userId, actor.fileId, sourceId, language).first<{ source_id: string }>();
    if (prior) return 'already-saved' as const;
    throw new PolicyFileError('not-found');
  }

  async function followEvidence(actor: FileActor & { sourceId: string; language: 'en' | 'fr' }) {
    await requireLookupAccess(actor);
    if (!canFollowProvision(actor)) throw new PolicyFileError('invalid');
    const followed = await database.prepare(`INSERT INTO policy_file_watch(id, workspace_id, file_id, corpus_id, source_id, language)
      SELECT ?6, workspace_id, file_id, corpus_id, source_id, language FROM policy_file_evidence
      WHERE workspace_id = ?1 AND file_id = ?3 AND corpus_id = 'statutes-canada' AND source_id = ?4 AND language = ?5
        AND ${allowedMember('workspace.read')} AND ${allowedMember('workspace.policy.write')}
      ON CONFLICT(workspace_id, file_id, corpus_id, source_id, language) DO NOTHING RETURNING id`)
      .bind(actor.workspaceId, actor.userId, actor.fileId, actor.sourceId, actor.language, crypto.randomUUID()).first<{ id: string }>();
    if (followed) return;
    await requireLookupAccess(actor);
    const prior = await database.prepare(`SELECT id FROM policy_file_watch WHERE workspace_id = ?1 AND file_id = ?3
      AND corpus_id = 'statutes-canada' AND source_id = ?4 AND language = ?5
      AND ${allowedMember('workspace.read')} AND ${allowedMember('workspace.policy.write')}`)
      .bind(actor.workspaceId, actor.userId, actor.fileId, actor.sourceId, actor.language).first<{ id: string }>();
    if (!prior) throw new PolicyFileError('not-found');
  }

  async function unfollowEvidence(actor: FileActor & { watchId: string }) {
    await requireLookupAccess(actor);
    const removed = await database.prepare(`DELETE FROM policy_file_watch WHERE workspace_id = ?1 AND file_id = ?3 AND id = ?4
      AND ${allowedMember('workspace.read')} AND ${allowedMember('workspace.policy.write')} RETURNING id`)
      .bind(actor.workspaceId, actor.userId, actor.fileId, actor.watchId).first<{ id: string }>();
    if (!removed) await requireLookupAccess(actor);
  }

  async function readWatchRows(actor: FileActor, watchIds?: readonly string[]) {
    const workspace = await access.requireWorkspace(actor);
    const [file, watches] = await database.batch<PolicyFile | WatchRow>([fileQuery(actor), database.prepare(`SELECT watch.id,
        watch.source_id AS sourceId, watch.language, evidence.citation, evidence.source_url AS sourceUrl,
        watch.followed_at AS followedAt, watch.last_result AS lastResult
      FROM policy_file_watch AS watch JOIN policy_file_evidence AS evidence USING (workspace_id, file_id, corpus_id, source_id, language)
      WHERE watch.workspace_id = ?1 AND watch.file_id = ?3 AND ${allowedMember('workspace.read')}
      ${watchIds ? 'AND watch.id IN (SELECT value FROM json_each(?4))' : ''}
      ORDER BY watch.followed_at DESC, watch.id`).bind(actor.workspaceId, actor.userId, actor.fileId, ...(watchIds ? [JSON.stringify(watchIds)] : []))]);
    const record = file.results[0] as PolicyFile | undefined;
    if (!record) throw new PolicyFileError('not-found');
    return { workspace, file: record, rows: watches.results as WatchRow[] };
  }

  async function readWatches(actor: FileActor) {
    const { workspace, file, rows } = await readWatchRows(actor);
    return { workspace, file, watches: rows.map(readWatchResult) };
  }

  async function readSelectedCheckResults(actor: FileActor, watchIds: readonly string[]) {
    const { rows } = await readWatchRows(actor, watchIds);
    return rows.flatMap(row => {
      const watch = readWatchResult(row);
      return row.lastResult !== null && isCompletedProvisionCheck(watch) ? [{ watch, storedResult: row.lastResult }] : [];
    });
  }

  async function watchForCheck(actor: FileActor & { watchId: string }) {
    await requireLookupAccess(actor);
    const watch = await database.prepare(`SELECT source_id AS sourceId, language FROM policy_file_watch
      WHERE workspace_id = ?1 AND file_id = ?3 AND id = ?4
      AND ${allowedMember('workspace.read')} AND ${allowedMember('workspace.policy.write')}`)
      .bind(actor.workspaceId, actor.userId, actor.fileId, actor.watchId).first<Pick<WatchedProvision, 'sourceId' | 'language'>>();
    if (!watch) throw new PolicyFileError('not-found');
    return watch;
  }

  async function recordWatchCheck(actor: FileActor & { watchId: string; startedAt: number; result: SavedWatchCheck }) {
    const { scope } = actor.result;
    const updated = await database.prepare(`UPDATE policy_file_watch SET last_started_at = ?7, last_result = ?8
      WHERE workspace_id = ?1 AND file_id = ?3 AND id = ?4 AND source_id = ?5 AND language = ?6
        AND (last_started_at IS NULL OR last_started_at < ?7)
        AND ${allowedMember('workspace.read')} AND ${allowedMember('workspace.policy.write')}`)
      .bind(actor.workspaceId, actor.userId, actor.fileId, actor.watchId, scope.sourceId, scope.language,
        actor.startedAt, JSON.stringify(actor.result)).run();
    return updated.meta.changes > 0;
  }

  return { list, read, readFile, create, addNote, requireLookupAccess, issueEvidenceProof: proofs.issue, saveEvidence,
    followEvidence, unfollowEvidence, readWatches, readSelectedCheckResults, watchForCheck, recordWatchCheck };
}

function readWatchResult({ lastResult, ...watch }: WatchRow): WatchedProvision {
  return { ...watch, lastCheck: parseStoredCheck(watch, lastResult) };
}

function parseStoredCheck(watch: Omit<WatchRow, 'lastResult'>, raw: string | null) {
  if (!raw) return null;
  try {
    const result = savedWatchCheck.safeParse(JSON.parse(raw));
    return result.success && sameWatchScope(result.data.scope, watch) ? result.data : null;
  } catch {
    return null;
  }
}
