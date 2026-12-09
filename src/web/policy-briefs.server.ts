import { z, ZodError } from 'zod';
import { createBriefAccess, type BriefActor } from './brief-access.server';
import {
  briefKeyText, briefSourceKey, resolveBriefCitations, type BriefCheckKey, type BriefCitationCheckRecord,
  type BriefCitationLoader, type BriefCitationResolution, type BriefCitationSourceRecord, type BriefSourceKey,
} from './brief-citation';
import {
  briefDocumentFingerprint, briefDocumentMaxBytes, briefDocumentText, briefLanguageSchema,
  migrateBriefDocument, validateBriefDocument, type BriefDocument,
} from './brief-document';
import { createPolicyGazette } from './policy-gazette.server';
import { allowedPolicyFileMember, createPolicyFiles, PolicyFileError } from './policy-files.server';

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

export type CreatePolicyBriefInput = z.infer<typeof createPolicyBriefInput>;
export type SavePolicyBriefInput = z.infer<typeof savePolicyBriefInput>;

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
 * Resolves one document's citation keys against this file's saved records
 * with one batched read per kind (design 4.1). Key shapes, numbering and
 * classification stay in brief-citation.ts: this only supplies its
 * BriefCitationLoader, so no route maps a claim to a source itself.
 */
async function resolveBriefCitationsFor(
  database: D1Database,
  actor: BriefActor,
  document: BriefDocument,
): Promise<BriefCitationResolution> {
  const files = createPolicyFiles(database);
  const gazette = createPolicyGazette(database);
  // Saved statutes, Gazette observations and checks are official records in
  // v1 (design 4.3); no stored field carries an unofficial origin today.
  const loader: BriefCitationLoader = {
    async sources(keys: readonly BriefSourceKey[]): Promise<readonly BriefCitationSourceRecord[]> {
      const evidenceKeys = keys.filter(([isGazette]) => !isGazette);
      const gazetteKeys = keys.filter(([isGazette]) => isGazette);
      const [evidence, saved] = await Promise.all([
        evidenceKeys.length
          ? files.read(actor, { sourceIds: evidenceKeys.map(([, sourceId]) => sourceId), noteIds: [] })
            .then(({ evidence }) => evidence)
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
    },
    async checks(keys: readonly BriefCheckKey[]): Promise<readonly BriefCitationCheckRecord[]> {
      const watchIds = [...new Set(keys.map(([watchId]) => watchId))];
      const completed = await files.readSelectedCheckResults(actor, watchIds);
      const live = new Map(completed.map(({ watch }) => [watch.id, watch]));
      return keys.flatMap(([watchId]) => {
        const watch = live.get(watchId);
        if (!watch?.lastCheck) return [];
        return [{ watchId, checkedAt: watch.lastCheck.checkedAt, citation: watch.citation,
          sourceUrl: watch.sourceUrl, language: watch.language }];
      });
    },
  };
  return resolveBriefCitations(document, loader);
}

export function createPolicyBriefs(database: D1Database) {
  const briefAccess = createBriefAccess(database);
  const readable = allowedPolicyFileMember('workspace.read');
  const writable = `${readable} AND ${allowedPolicyFileMember('workspace.policy.write')}`;
  const actorArgs = ({ workspaceId, userId, fileId }: BriefActor) => [workspaceId, userId, fileId] as const;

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
  async function read(actor: BriefActor, briefId: string): Promise<PolicyBrief> {
    const { canReadFinalOnly } = await briefAccess.access(actor);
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
  async function list(actor: BriefActor, cursor?: string) {
    const { canReadFinalOnly } = await briefAccess.access(actor);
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
  async function versions(actor: BriefActor, briefId: string): Promise<PolicyBriefVersionSummary[]> {
    const { canReadFinalOnly } = await briefAccess.access(actor);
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
  async function resolveCitations(actor: BriefActor, document: BriefDocument) {
    return resolveBriefCitationsFor(database, actor, document);
  }

  /** Deletes draft heads (versions cascade) older than the retention period. Finals are kept forever (D6). */
  async function pruneDrafts(now = Date.now()): Promise<number> {
    const cutoff = now - briefDraftRetentionDays * dayMilliseconds;
    const { results } = await database.prepare(`DELETE FROM policy_file_brief
      WHERE status = 'draft' AND updated_at < ?1 RETURNING id`).bind(cutoff).all<{ id: string }>();
    return results.length;
  }

  return { create, save, read, list, versions, resolveCitations, pruneDrafts };
}
