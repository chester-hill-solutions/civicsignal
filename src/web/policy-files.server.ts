import { z } from 'zod';
import { clipAttribution, clipCitation, clipEventDate, clipSection, clipSourceId, clipSourceIdMaxClipId } from './policy-clip-citation';
import { createEvidenceProofs, type EvidenceProofOptions, type PolicySourceEvidenceInput,
  type VerifiedPolicySourceEvidence, type SavedPolicyEvidence } from './policy-evidence.server';
import { legacyMetadataFingerprintV1, policyBriefSourceKey, type PolicyEvidenceAnchor,
  type PolicyEvidenceReference } from './policy-source-evidence';
import { canFollowProvision, isCompletedProvisionCheck, sameWatchScope, savedWatchCheck, type SavedWatchCheck, type WatchedProvision } from './policy-watch';
import { authorizeWorkspace, createWorkspaceAccess, WorkspaceAccessError, type ResolvedWorkspace } from './workspace-access.server';

export { maxEvidenceProofLength, type PolicySourceEvidence, type SavedPolicyEvidence } from './policy-evidence.server';

type Actor = { userId: string; workspaceId: string };
type PolicyFile = { id: string; title: string };
type PolicyNote = { id: string; author: string | null; body: string; citation: string | null; sourceUrl: string | null; createdAt: number };
type NoteInput = Actor & { fileId: string; operationId: string; body: string; citation: string; sourceUrl: string };
type FileActor = Actor & { fileId: string };
type EvidenceCorpus = 'statutes-canada' | 'parlvu-hoc';
export type PolicyFileEvidence = SavedPolicyEvidence & {
  source: 'statute'; act: string; section: string; watchId: string | null; corpusId: EvidenceCorpus; revisionId: string;
  revisionBasis: Extract<PolicyEvidenceReference['revisionBasis'],
    'source-native-revision-id' | 'source-native-digest' | 'metadata-fingerprint-v1' | 'legacy-metadata-fingerprint-v1'>;
  officialUrl: string; attribution: string; excerpt: string | null;
  anchors: PolicyEvidenceAnchor[] | null;
};
type StatuteEvidenceRow = Omit<PolicyFileEvidence, 'revisionId' | 'revisionBasis' | 'anchors' | 'officialUrl' | 'source' | 'corpusId'> & {
  source: 'statute'; corpusId?: EvidenceCorpus | null; revisionId: string | null; revisionBasis: string | null; anchorsJson: string | null;
};
type StatuteRevisionRow = Omit<StatuteEvidenceRow, 'revisionId' | 'revisionBasis'> & {
  revisionId: string; revisionBasis: string;
};
type SourceEvidenceRow = {
  source: Exclude<VerifiedPolicySourceEvidence['source'], 'statute'>;
  sourceId: string; revisionId: string; revisionBasis: string; language: 'en' | 'fr';
  kind: string; title: string; citation: string; officialUrl: string; sourceDate: string | null; chamber: 'house' | 'senate' | null;
  speaker: string | null; attribution: string; excerpt: string | null; anchorsJson: string | null; metadataJson: string;
  observedAt: string; savedAt: number; author: string | null;
};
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
    AND COALESCE((
    SELECT permission.allowed FROM workspace_feature_permission AS permission
    WHERE permission.feature_id = '${feature}' AND permission.role_id = member.role_id
      AND (permission.workspace_id = member.workspace_id OR permission.workspace_id IS NULL)
    ORDER BY permission.workspace_id IS NULL LIMIT 1
  ), 0) = 1
)`;

const allowedMember = allowedPolicyFileMember;
const actorArgs = ({ workspaceId, userId, fileId }: FileActor) => [workspaceId, userId, fileId] as const;

function parseAnchors(raw: string | null): PolicyEvidenceAnchor[] | null {
  if (!raw) return null;
  try {
    const parsed: unknown = JSON.parse(raw);
    return Array.isArray(parsed) ? parsed as PolicyEvidenceAnchor[] : null;
  } catch {
    return null;
  }
}

async function projectStatuteRow(row: StatuteEvidenceRow | StatuteRevisionRow): Promise<PolicyFileEvidence> {
  const { sourceId, language, act, section, citation, sourceUrl, attribution, excerpt, observedAt, savedAt,
    author, watchId = null, corpusId = 'statutes-canada', revisionId: storedRevisionId, revisionBasis: storedRevisionBasis, anchorsJson } = row;
  const revisionId = storedRevisionId ?? await legacyMetadataFingerprintV1('statute', {
    sourceId, language, act, section, citation, officialUrl: sourceUrl,
  });
  const revisionBasis = (storedRevisionBasis ?? 'legacy-metadata-fingerprint-v1') as PolicyFileEvidence['revisionBasis'];
  const anchors = parseAnchors(anchorsJson) ?? (excerpt === null ? null : [{
    kind: 'statute-section' as const, sourceId, section, start: 0, end: excerpt.length,
  }]);
  return { source: 'statute', sourceId, revisionId, revisionBasis, language, act, section, citation,
    sourceUrl, officialUrl: sourceUrl, attribution, excerpt, anchors, observedAt, savedAt, author, watchId,
    corpusId: corpusId ?? 'statutes-canada' };
}

async function projectSourceRow(row: SourceEvidenceRow): Promise<PolicyEvidenceReference> {
  return { source: row.source, sourceId: row.sourceId, revisionId: row.revisionId,
    revisionBasis: row.revisionBasis as PolicyEvidenceReference['revisionBasis'], language: row.language,
    officialUrl: row.officialUrl, sourceUrl: row.officialUrl, citation: row.citation,
    excerpt: row.excerpt, anchors: parseAnchors(row.anchorsJson), attribution: row.attribution,
    observedAt: row.observedAt, savedAt: row.savedAt, author: row.author, kind: row.kind, title: row.title,
    sourceDate: row.sourceDate, metadata: JSON.parse(row.metadataJson) as Record<string, unknown> };
}

type EvidenceValues = {
  corpusId: EvidenceCorpus; sourceId: string; language: 'en' | 'fr'; act: string; section: string;
  citation: string; sourceUrl: string; attribution: string; excerpt: string | null; observedAt: string;
};
type EvidenceSource = { join: string; binds: readonly unknown[] };

function firstExcerptText(excerpts: readonly { text: string }[]): string | null {
  const text = excerpts[0]?.text;
  return text ? text.slice(0, 1800) : null;
}

/**
 * The first spoken excerpt language in excerpt order when it is known, else
 * the requested (interface) language. This matches the clip list's citation
 * language helper so both one-action paths resolve the same source key.
 */
function citationLanguage(excerpts: readonly { language: string | null }[], requested: 'en' | 'fr'): 'en' | 'fr' {
  const usable = (value: string | null | undefined): value is 'en' | 'fr' => value === 'en' || value === 'fr';
  const spoken = excerpts.find(excerpt => usable(excerpt.language));
  return spoken && usable(spoken.language) ? spoken.language : requested;
}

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

  async function list(actor: Actor, resolved?: ResolvedWorkspace) {
    const workspace = await authorizeWorkspace(access, actor, resolved);
    const { results } = await database.prepare(`SELECT id, title FROM policy_file
      WHERE workspace_id = ?1 AND ${allowedMember('workspace.read')} ORDER BY created_at DESC, id`)
      .bind(actor.workspaceId, actor.userId).all<PolicyFile>();
    return { workspace, files: results };
  }

  async function read(actor: FileActor,
    selected?: { sourceIds?: readonly string[]; sourceKeys?: readonly string[]; noteIds: readonly string[] },
    resolved?: ResolvedWorkspace) {
    const workspace = await authorizeWorkspace(access, actor, resolved);
    const identity = [actor.workspaceId, actor.userId, actor.fileId] as const;
    const [file, notes, evidence] = await database.batch<PolicyFile | PolicyNote | PolicyFileEvidence>([
      fileQuery(database, actor),
      database.prepare(`SELECT note.id, author.name AS author, note.body, note.citation,
          note.source_url AS sourceUrl, note.created_at AS createdAt
        FROM policy_file_note AS note LEFT JOIN user AS author ON author.id = note.author_id
        WHERE note.workspace_id = ?1 AND note.file_id = ?3 AND ${allowedMember('workspace.read')}
        ${selected ? 'AND note.id IN (SELECT value FROM json_each(?4))' : ''}
        ORDER BY note.created_at DESC, note.id`).bind(...identity, ...(selected ? [JSON.stringify(selected.noteIds)] : [])),
      database.prepare(`SELECT evidence.source_id AS sourceId, evidence.corpus_id AS corpusId, evidence.act, evidence.section, evidence.language,
          evidence.citation, evidence.source_url AS sourceUrl, evidence.attribution, evidence.excerpt,
          evidence.observed_at AS observedAt, evidence.saved_at AS savedAt, author.name AS author, watch.id AS watchId,
          evidence.revision_id AS revisionId, evidence.revision_basis AS revisionBasis, evidence.anchors_json AS anchorsJson
        FROM policy_file_evidence AS evidence LEFT JOIN user AS author ON author.id = evidence.saved_by
        LEFT JOIN policy_file_watch AS watch USING (workspace_id, file_id, corpus_id, source_id, language)
        WHERE evidence.workspace_id = ?1 AND evidence.file_id = ?3 AND ${allowedMember('workspace.read')}
        ${selected?.sourceIds ? 'AND evidence.source_id IN (SELECT value FROM json_each(?4))' : ''}
        ORDER BY evidence.saved_at DESC, evidence.source_id, evidence.language`)
        .bind(...identity, ...(selected?.sourceIds ? [JSON.stringify(selected.sourceIds)] : [])),
    ]);
    const record = file.results[0] as PolicyFile | undefined;
    if (!record) throw new PolicyFileError('not-found');
    const projectedEvidence = await Promise.all((evidence.results as unknown as StatuteEvidenceRow[]).map(projectStatuteRow));
    const exactEvidence = selected?.sourceKeys
      ? projectedEvidence.filter(item => selected.sourceKeys?.includes(policyBriefSourceKey(item))) : projectedEvidence;
    return { workspace, file: record, notes: notes.results as PolicyNote[], evidence: exactEvidence };
  }

  async function typedEvidence(actor: FileActor): Promise<PolicyEvidenceReference[]> {
    const workspace = await access.requireWorkspace(actor);
    const [file, statutes, revisions, sources] = await database.batch<PolicyFile | StatuteEvidenceRow | StatuteRevisionRow | SourceEvidenceRow>([
      fileQuery(database, actor),
      database.prepare(`SELECT evidence.source_id AS sourceId, evidence.corpus_id AS corpusId, evidence.act, evidence.section, evidence.language,
          evidence.citation, evidence.source_url AS sourceUrl, evidence.attribution, evidence.excerpt,
          evidence.observed_at AS observedAt, evidence.saved_at AS savedAt, author.name AS author,
          evidence.revision_id AS revisionId, evidence.revision_basis AS revisionBasis, evidence.anchors_json AS anchorsJson
        FROM policy_file_evidence AS evidence LEFT JOIN user AS author ON author.id = evidence.saved_by
        WHERE evidence.workspace_id = ?1 AND evidence.file_id = ?3 AND ${allowedMember('workspace.read')}
        ORDER BY evidence.saved_at DESC, evidence.source_id, evidence.language`).bind(...actorArgs(actor)),
      database.prepare(`SELECT evidence.source_id AS sourceId, evidence.act, evidence.section, evidence.language,
          evidence.citation, evidence.source_url AS sourceUrl, evidence.attribution, evidence.excerpt,
          evidence.observed_at AS observedAt, evidence.saved_at AS savedAt, author.name AS author,
          evidence.revision_id AS revisionId, evidence.revision_basis AS revisionBasis, evidence.anchors_json AS anchorsJson
        FROM policy_file_evidence_revision AS evidence LEFT JOIN user AS author ON author.id = evidence.saved_by
        WHERE evidence.workspace_id = ?1 AND evidence.file_id = ?3 AND ${allowedMember('workspace.read')}
        ORDER BY evidence.saved_at DESC, evidence.source_id, evidence.language, evidence.revision_id`).bind(...actorArgs(actor)),
      database.prepare(`SELECT evidence.source, evidence.source_id AS sourceId, evidence.revision_id AS revisionId,
          evidence.revision_basis AS revisionBasis, evidence.language, evidence.kind, evidence.title, evidence.citation,
          evidence.official_url AS officialUrl, evidence.source_date AS sourceDate, evidence.chamber,
          evidence.speaker, evidence.attribution, evidence.excerpt, evidence.anchors_json AS anchorsJson,
          evidence.metadata_json AS metadataJson, evidence.observed_at AS observedAt, evidence.saved_at AS savedAt,
          author.name AS author
        FROM policy_file_source_evidence AS evidence LEFT JOIN user AS author ON author.id = evidence.saved_by
        WHERE evidence.workspace_id = ?1 AND evidence.file_id = ?3 AND ${allowedMember('workspace.read')}
        ORDER BY evidence.saved_at DESC, evidence.source, evidence.source_id, evidence.language`).bind(...actorArgs(actor)),
    ]);
    if (!file.results[0]) throw new PolicyFileError('not-found');
    const statuteRows = [
      ...(statutes.results as StatuteEvidenceRow[]).map(row => projectStatuteRow(row)),
      ...(revisions.results as StatuteRevisionRow[]).map(row => projectStatuteRow(row)),
    ];
    const [projectedStatutes, projectedSources] = await Promise.all([
      Promise.all(statuteRows),
      Promise.all((sources.results as SourceEvidenceRow[]).map(projectSourceRow)),
    ]);
    return [...projectedStatutes, ...projectedSources].sort((a, b) => (b.savedAt ?? 0) - (a.savedAt ?? 0));
  }

  async function readFile(actor: FileActor, resolved?: ResolvedWorkspace) {
    const workspace = await authorizeWorkspace(access, actor, resolved);
    const file = await fileQuery(database, actor).first<PolicyFile>();
    if (!file) throw new PolicyFileError('not-found');
    return { workspace, file };
  }

  async function requireLookupAccess(actor: Actor & { fileId: string }, resolved?: ResolvedWorkspace) {
    await authorizeWorkspace(access, actor, resolved, 'write-policy');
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
    if (!evidence || evidence.source !== 'statute') throw new PolicyFileError('invalid');
    const { sourceId, language, act, section, citation, sourceUrl, attribution, excerpt, observedAt,
      revisionId, revisionBasis, anchors } = evidence;
    const [baseInsert, observationInsert] = await database.batch([
      database.prepare(`INSERT INTO policy_file_evidence(
        workspace_id, file_id, corpus_id, source_id, language, act, section, citation, source_url, attribution,
        excerpt, observed_at, saved_by, revision_id, revision_basis, anchors_json)
      SELECT file.workspace_id, file.id, 'statutes-canada', ?4, ?5, ?6, ?7, ?8, ?9, ?10, ?11, ?12, ?2, ?13, ?14, ?15
      FROM policy_file AS file
      WHERE file.workspace_id = ?1 AND file.id = ?3 AND ${allowedMember('workspace.read')} AND ${allowedMember('workspace.policy.write')}
      ON CONFLICT(workspace_id, file_id, corpus_id, source_id, language) DO NOTHING RETURNING source_id`)
      .bind(actor.workspaceId, actor.userId, actor.fileId, sourceId, language, act, section, citation, sourceUrl,
        attribution, excerpt, observedAt, revisionId, revisionBasis, anchors ? JSON.stringify(anchors) : null)
      , evidenceObservationStatement(database, actor, evidence),
    ]);
    const inserted = Number(baseInsert?.meta.changes ?? 0) > 0;
    if (inserted) {
      return 'saved' as const;
    }

    await requireLookupAccess(actor);
    const prior = await database.prepare(`SELECT source_id AS sourceId, language, act, section, citation,
        source_url AS sourceUrl, attribution, excerpt, revision_id AS revisionId, revision_basis AS revisionBasis
      FROM policy_file_evidence
      WHERE workspace_id = ?1 AND file_id = ?3 AND corpus_id = 'statutes-canada' AND source_id = ?4 AND language = ?5
        AND ${allowedMember('workspace.read')} AND ${allowedMember('workspace.policy.write')}`)
      .bind(actor.workspaceId, actor.userId, actor.fileId, sourceId, language)
      .first<{ sourceId: string; language: 'en' | 'fr'; act: string; section: string; citation: string; sourceUrl: string;
        attribution: string; excerpt: string | null; revisionId: string | null; revisionBasis: string | null }>();
    if (!prior) throw new PolicyFileError('not-found');
    const existingRevisionId = prior.revisionId ?? await legacyMetadataFingerprintV1('statute', {
      sourceId: prior.sourceId, language: prior.language, act: prior.act, section: prior.section,
      citation: prior.citation, officialUrl: prior.sourceUrl,
    });
    const existingRevisionBasis = prior.revisionBasis ?? 'legacy-metadata-fingerprint-v1';
    if (existingRevisionId === revisionId && existingRevisionBasis === revisionBasis) {
      await database.batch([evidenceObservationStatement(database, actor, evidence)]);
      return 'already-saved' as const;
    }

    const [revisionInsert] = await database.batch([
      database.prepare(`INSERT INTO policy_file_evidence_revision(
        workspace_id, file_id, corpus_id, source_id, language, revision_id, revision_basis, act, section,
        citation, source_url, attribution, excerpt, anchors_json, observed_at, saved_by)
      SELECT ?1, ?3, 'statutes-canada', ?4, ?5, ?6, ?7, ?8, ?9, ?10, ?11, ?12, ?13, ?14, ?15, ?2
      FROM policy_file_evidence AS base
      WHERE base.workspace_id = ?1 AND base.file_id = ?3 AND base.corpus_id = 'statutes-canada'
        AND base.source_id = ?4 AND base.language = ?5 AND ${allowedMember('workspace.read')}
        AND ${allowedMember('workspace.policy.write')}
      ON CONFLICT(workspace_id, file_id, corpus_id, source_id, language, revision_id, revision_basis) DO NOTHING
      RETURNING revision_id`)
      .bind(actor.workspaceId, actor.userId, actor.fileId, sourceId, language, revisionId, revisionBasis, act, section,
        citation, sourceUrl, attribution, excerpt, anchors ? JSON.stringify(anchors) : null, observedAt)
      , evidenceObservationStatement(database, actor, evidence),
    ]);
    const insertedRevision = Number(revisionInsert?.meta.changes ?? 0) > 0;
    await requireLookupAccess(actor);
    const exactRevision = await database.prepare(`SELECT revision_id FROM policy_file_evidence_revision
      WHERE workspace_id = ?1 AND file_id = ?3 AND corpus_id = 'statutes-canada' AND source_id = ?4 AND language = ?5
        AND revision_id = ?6 AND revision_basis = ?7 AND ${allowedMember('workspace.read')} AND ${allowedMember('workspace.policy.write')}`)
      .bind(actor.workspaceId, actor.userId, actor.fileId, sourceId, language, revisionId, revisionBasis)
      .first<{ revision_id: string }>();
    if (!insertedRevision && !exactRevision) throw new PolicyFileError('not-found');
    return insertedRevision ? 'saved' as const : 'already-saved' as const;
  }

  async function saveSourceEvidence(actor: Actor & { fileId: string; proof: string }) {
    await requireLookupAccess(actor);
    const evidence = await proofs.verify(actor, actor.proof);
    if (!evidence || evidence.source === 'statute') throw new PolicyFileError('invalid');
    const { source, sourceId, revisionId, revisionBasis, language, kind, title, citation, officialUrl, sourceDate,
      chamber, speaker, attribution, excerpt, anchors, observedAt } = evidence;
    const [sourceInsert] = await database.batch([
      database.prepare(`INSERT INTO policy_file_source_evidence(
        workspace_id, file_id, source, source_id, revision_id, revision_basis, language, kind, title, citation,
        official_url, source_date, chamber, speaker, attribution, excerpt, anchors_json, metadata_json, observed_at, saved_by)
      SELECT file.workspace_id, file.id, ?4, ?5, ?6, ?7, ?8, ?9, ?10, ?11, ?12, ?13, ?14, ?15, ?16, ?17, ?18, ?19, ?20, ?2
      FROM policy_file AS file WHERE file.workspace_id = ?1 AND file.id = ?3
        AND ${allowedMember('workspace.read')} AND ${allowedMember('workspace.policy.write')}
      ON CONFLICT(workspace_id, file_id, source, source_id, revision_id, revision_basis, language)
      DO NOTHING RETURNING source_id`)
      .bind(actor.workspaceId, actor.userId, actor.fileId, source, sourceId, revisionId, revisionBasis, language,
        kind, title, citation, officialUrl, sourceDate, chamber, speaker, attribution, excerpt,
        anchors ? JSON.stringify(anchors) : null, evidence.metadataJson, observedAt)
      , evidenceObservationStatement(database, actor, evidence),
    ]);
    const inserted = Number(sourceInsert?.meta.changes ?? 0) > 0;
    if (!inserted) {
      await requireLookupAccess(actor);
      const prior = await database.prepare(`SELECT source_id FROM policy_file_source_evidence
        WHERE workspace_id = ?1 AND file_id = ?3 AND source = ?4 AND source_id = ?5 AND revision_id = ?6
          AND revision_basis = ?7 AND language = ?8
          AND ${allowedMember('workspace.read')} AND ${allowedMember('workspace.policy.write')}`)
        .bind(actor.workspaceId, actor.userId, actor.fileId, source, sourceId, revisionId, revisionBasis, language)
        .first<{ source_id: string }>();
      if (!prior) throw new PolicyFileError('not-found');
    }
    return inserted ? 'saved' as const : 'already-saved' as const;
  }

  function evidenceObservationStatement(database: D1Database, actor: FileActor, evidence: VerifiedPolicySourceEvidence) {
    const source = evidence.source;
    const sourceId = evidence.sourceId;
    const { revisionId, revisionBasis, language, observationId, observedAt } = evidence;
    const stored = source === 'statute'
      ? `EXISTS (SELECT 1 FROM policy_file_evidence AS saved WHERE saved.workspace_id = ?1 AND saved.file_id = ?3
          AND saved.corpus_id = 'statutes-canada' AND saved.source_id = ?5 AND saved.language = ?8
          AND ((saved.revision_id = ?6 AND saved.revision_basis = ?7)
            OR (saved.revision_id IS NULL AND ?7 = 'legacy-metadata-fingerprint-v1')))
        OR EXISTS (SELECT 1 FROM policy_file_evidence_revision AS saved WHERE saved.workspace_id = ?1 AND saved.file_id = ?3
          AND saved.corpus_id = 'statutes-canada' AND saved.source_id = ?5 AND saved.language = ?8
          AND saved.revision_id = ?6 AND saved.revision_basis = ?7)`
      : `EXISTS (SELECT 1 FROM policy_file_source_evidence AS saved WHERE saved.workspace_id = ?1 AND saved.file_id = ?3
          AND saved.source = ?4 AND saved.source_id = ?5 AND saved.revision_id = ?6 AND saved.revision_basis = ?7
          AND saved.language = ?8)`;
    return database.prepare(`INSERT OR IGNORE INTO policy_file_source_evidence_observation(
        workspace_id, file_id, source, source_id, revision_id, revision_basis, language, observation_id, observed_at)
      SELECT ?1, ?3, ?4, ?5, ?6, ?7, ?8, ?9, ?10
      WHERE (${stored}) AND ${allowedMember('workspace.read')} AND ${allowedMember('workspace.policy.write')}`)
      .bind(actor.workspaceId, actor.userId, actor.fileId, source, sourceId, revisionId, revisionBasis, language,
        observationId, observedAt);
  }

  async function issueSourceEvidenceProof(actor: FileActor, input: PolicySourceEvidenceInput) {
    if (!input?.source || input.source === 'statute') return null;
    try { await requireLookupAccess(actor); }
    catch { return null; }
    const proof = await proofs.issue(actor, input);
    if (!proof) return null;
    const evidence = await proofs.verify(actor, proof);
    if (!evidence || evidence.source === 'statute') return null;
    return { proof, sourceKey: policyBriefSourceKey(evidence), evidence };
  }

  /** Re-sign an exact persisted statute revision for feed actions; never accept client-authored metadata here. */
  async function issueSavedEvidenceProof(actor: FileActor, evidence: PolicyFileEvidence) {
    try { await requireLookupAccess(actor); }
    catch { return null; }
    const proof = await proofs.issueResolved(actor, {
      source: 'statute', sourceId: evidence.sourceId, act: evidence.act, section: evidence.section,
      language: evidence.language, citation: evidence.citation, sourceUrl: evidence.sourceUrl,
      officialUrl: evidence.officialUrl, attribution: evidence.attribution, excerpt: evidence.excerpt,
      anchors: evidence.anchors, revisionId: evidence.revisionId, revisionBasis: evidence.revisionBasis,
    });
    return proof ? { proof, sourceKey: policyBriefSourceKey(evidence) } : null;
  }

  async function selectEvidenceExcerpt(actor: FileActor, proof: string, selection: { start: number; end: number } | null) {
    await requireLookupAccess(actor);
    // `null` explicitly omits the bounded excerpt; a range signs only that
    // exact substring with the original provision/span anchor.
    const selected = await proofs.selectExcerpt(actor, proof, selection);
    if (!selected) throw new PolicyFileError('invalid');
    return selected;
  }

  async function addEvidenceToBrief(actor: Actor & { fileId: string; proof: string }) {
    const evidence = await proofs.verify(actor, actor.proof);
    if (!evidence) throw new PolicyFileError('invalid');
    const state = evidence.source === 'statute' ? await saveEvidence(actor) : await saveSourceEvidence(actor);
    return { state, sourceKey: policyBriefSourceKey(evidence) };
  }

  // A clip citation takes no browser proof: the clip already exists in this database, so the
  // insert selects it with the actor's workspace, file and write permission in one statement.
  /**
   * Cite one clip and return the canonical brief source key for the row that
   * was saved (or was already present). The key is resolved from typedEvidence
   * so it matches the brief loader's identity byte for byte.
   */
  async function citeClipWithSourceKey(actor: FileActor, clipId: string, requested: unknown) {
    await requireLookupAccess(actor);
    const language = z.enum(['en', 'fr']).safeParse(requested);
    if (!language.success || typeof clipId !== 'string' || clipId.length < 1
      || clipId.length > clipSourceIdMaxClipId) {
      throw new PolicyFileError('invalid');
    }
    const clip = await readCitationClip(database, actor, clipId);
    if (!clip) throw new PolicyFileError('not-found');
    const { results: excerpts } = await database.prepare(`SELECT language, text FROM policy_file_clip_excerpt
      WHERE clip_id = ?1 ORDER BY start_ms, end_ms, id`).bind(clip.id)
      .all<{ language: string | null; text: string }>();
    const chosen = citationLanguage(excerpts, language.data);
    const sourceId = clipSourceId(clip.id);
    const inserted = await insertEvidence(database, actor, {
      corpusId: 'parlvu-hoc', sourceId, language: chosen, act: clip.channel.slice(0, 200),
      section: clipSection(clip.inMs, clip.outMs), attribution: clipAttribution(chosen),
      citation: clipCitation({ title: clip.channel, eventDate: clipEventDate(clip.createdAt),
        inMs: clip.inMs, outMs: clip.outMs, language: chosen }),
      sourceUrl: clip.officialUrl, excerpt: firstExcerptText(excerpts),
      observedAt: new Date(clip.createdAt).toISOString(),
    }, {
      join: 'JOIN policy_file_clip AS clip ON clip.workspace_id = file.workspace_id AND clip.file_id = file.id AND clip.id = ?14',
      binds: [clip.id],
    });
    if (!inserted) {
      await requireLookupAccess(actor);
      if (!(await savedEvidence(database, actor, 'parlvu-hoc', sourceId, chosen))) {
        throw new PolicyFileError('not-found');
      }
    }
    const row = (await typedEvidence(actor)).find((item) => {
      const evidence = item as PolicyFileEvidence;
      return evidence.corpusId === 'parlvu-hoc' && evidence.sourceId === sourceId && evidence.language === chosen;
    });
    if (!row) throw new PolicyFileError('not-found');
    return { state: inserted ?? 'already-saved' as const, sourceKey: policyBriefSourceKey(row) };
  }

  async function saveClipCitation(actor: FileActor, clipId: string, requested: unknown) {
    return (await citeClipWithSourceKey(actor, clipId, requested)).state;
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

  async function readWatchRows(actor: FileActor, watchIds?: readonly string[], resolved?: ResolvedWorkspace) {
    const workspace = await authorizeWorkspace(access, actor, resolved);
    const [file, watches] = await database.batch<PolicyFile | WatchRow>([fileQuery(database, actor), database.prepare(`SELECT watch.id,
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

  async function readWatches(actor: FileActor, resolved?: ResolvedWorkspace) {
    const { workspace, file, rows } = await readWatchRows(actor, undefined, resolved);
    return { workspace, file, watches: rows.map(readWatchResult) };
  }

  async function readSelectedCheckResults(actor: FileActor, watchIds: readonly string[], resolved?: ResolvedWorkspace) {
    const { rows } = await readWatchRows(actor, watchIds, resolved);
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
    issueSourceEvidenceProof, issueSavedEvidenceProof, selectEvidenceExcerpt, typedEvidence, saveSourceEvidence,
    addEvidenceToBrief, saveClipCitation, citeClipWithSourceKey,
    followEvidence, unfollowEvidence, readWatches, readSelectedCheckResults, watchForCheck, recordWatchCheck };
}

// One statement for every evidence corpus, so the statute and clip paths cannot drift. The
// caller's source join selects the originating row; membership and write permission are
// re-checked here, after any earlier proof or read, so a concurrent role change still wins.
async function insertEvidence(database: D1Database, actor: FileActor, values: EvidenceValues, source: EvidenceSource) {
  const { corpusId, sourceId, language, act, section, citation, sourceUrl, attribution, excerpt, observedAt } = values;
  const inserted = await database.prepare(`INSERT INTO policy_file_evidence(
      workspace_id, file_id, corpus_id, source_id, language, act, section, citation, source_url, attribution, excerpt, observed_at, saved_by)
    SELECT file.workspace_id, file.id, ?4, ?5, ?6, ?7, ?8, ?9, ?10, ?11, ?12, ?13, ?2
    FROM policy_file AS file ${source.join}
    WHERE file.workspace_id = ?1 AND file.id = ?3 AND ${allowedMember('workspace.read')} AND ${allowedMember('workspace.policy.write')}
    ON CONFLICT(workspace_id, file_id, corpus_id, source_id, language) DO NOTHING RETURNING source_id`)
    .bind(actor.workspaceId, actor.userId, actor.fileId, corpusId, sourceId, language, act, section, citation,
      sourceUrl, attribution, excerpt, observedAt, ...source.binds).first<{ source_id: string }>();
  return inserted ? 'saved' as const : null;
}

async function savedEvidence(database: D1Database, actor: FileActor, corpusId: EvidenceCorpus, sourceId: string, language: string) {
  return database.prepare(`SELECT source_id FROM policy_file_evidence
    WHERE workspace_id = ?1 AND file_id = ?3 AND corpus_id = ?4 AND source_id = ?5 AND language = ?6
      AND ${allowedMember('workspace.read')} AND ${allowedMember('workspace.policy.write')}`)
    .bind(actor.workspaceId, actor.userId, actor.fileId, corpusId, sourceId, language).first<{ source_id: string }>();
}

type CitationClip = { id: string; channel: string; officialUrl: string; inMs: number; outMs: number; createdAt: number };

/** The clip a citation is built from, only while the actor can read and write its file. */
async function readCitationClip(database: D1Database, actor: FileActor, clipId: string) {
  return database.prepare(`SELECT clip.id, clip.channel, clip.official_url AS officialUrl,
      clip.in_ms AS inMs, clip.out_ms AS outMs, clip.created_at AS createdAt
    FROM policy_file_clip AS clip
    WHERE clip.id = ?4 AND clip.workspace_id = ?1 AND clip.file_id = ?3
      AND ${allowedMember('workspace.read')} AND ${allowedMember('workspace.policy.write')}`)
    .bind(actor.workspaceId, actor.userId, actor.fileId, clipId).first<CitationClip>();
}

function fileQuery(database: D1Database, actor: FileActor) {
  return database.prepare(`SELECT id, title FROM policy_file WHERE workspace_id = ?1 AND id = ?3
    AND ${allowedMember('workspace.read')}`).bind(actor.workspaceId, actor.userId, actor.fileId);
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
