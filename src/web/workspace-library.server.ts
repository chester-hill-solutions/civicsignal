import { normalizeForSearch } from '../text';
import { allowedWorkspaceMember } from './workspace-permissions';
import { authorizeWorkspace, createWorkspaceAccess, type ResolvedWorkspace } from './workspace-access.server';

type Actor = { userId: string; workspaceId: string };
type SourceKind = 'provision' | 'gazette';
type FileContext = { fileId: string; fileTitle: string };
type Edition = { language: 'en' | 'fr'; savedAt: number };
type SourceEntry = FileContext & Edition & {
  id: string; kind: SourceKind; label: string; sourceUrl: string; part: 'I' | 'II' | null;
};
export type WorkspaceSetupSource = SourceEntry & { excerpt: string | null };
export type WorkspaceBriefEntry = FileContext & Edition & { id: string; title: string; firstLine: string;
  sourceCount: number; noteCount: number; author: string };

export const workspaceLibraryPageSize = 24;
export const workspaceLibraryMaxPage = Math.floor(Number.MAX_SAFE_INTEGER / workspaceLibraryPageSize);
const readable = allowedWorkspaceMember('workspace.read');

// SQLite lower() covers ASCII. Fold the French publisher's characters before a literal comparison.
const frenchAccents = [...'àâäçéèêëîïôöùûüÿœÀÂÄÇÉÈÊËÎÏÔÖÙÛÜŸŒ'];
const searchColumn = frenchAccents.reduce((value, character) =>
  `replace(${value}, '${character}', '${normalizeForSearch(character)}')`, 'lower(searchText)');
const sourceColumns = 'id, kind, label, language, sourceUrl, savedAt, fileId, fileTitle, part';
const savedSources = `WITH saved_sources AS (
  SELECT evidence.source_id AS id, 'provision' AS kind, evidence.citation AS label, evidence.language,
    evidence.source_url AS sourceUrl, evidence.saved_at AS savedAt, file.id AS fileId, file.title AS fileTitle,
    NULL AS part, evidence.excerpt, evidence.citation || ' ' || evidence.act || ' ' || file.title AS searchText
  FROM policy_file_evidence AS evidence JOIN policy_file AS file
    ON file.workspace_id = evidence.workspace_id AND file.id = evidence.file_id
  WHERE evidence.workspace_id = ?1 AND (?3 IS NULL OR ?3 = 'provision') AND ${readable}
  UNION ALL
  SELECT reference.event_key, 'gazette', reference.label, reference.language, reference.source_url,
    reference.saved_at, file.id, file.title, reference.part, NULL, reference.label || ' ' || file.title
  FROM policy_file_gazette_reference AS reference JOIN policy_file AS file
    ON file.workspace_id = reference.workspace_id AND file.id = reference.file_id
  WHERE reference.workspace_id = ?1 AND (?3 IS NULL OR ?3 = 'gazette') AND ${readable}
)`;
const sourceOrder = 'ORDER BY savedAt DESC, kind, fileId, id, language';

function pageRows<T>(rows: T[]) {
  return { items: rows.slice(0, workspaceLibraryPageSize), hasNext: rows.length > workspaceLibraryPageSize };
}

export async function readWorkspaceSources(database: D1Database, actor: Actor, filters: {
  query: string; kind: SourceKind | null; page: number;
}, resolved?: ResolvedWorkspace) {
  const { canWritePolicy } = await authorizeWorkspace(createWorkspaceAccess(database), actor, resolved);
  const { results } = await database.prepare(`${savedSources}
  SELECT ${sourceColumns} FROM saved_sources
  WHERE ?4 = '' OR instr(${searchColumn}, ?4) > 0
  ${sourceOrder} LIMIT ?5 OFFSET ?6`)
    .bind(actor.workspaceId, actor.userId, filters.kind, normalizeForSearch(filters.query),
      workspaceLibraryPageSize + 1, (filters.page - 1) * workspaceLibraryPageSize).all<SourceEntry>();
  return { ...pageRows(results), canWritePolicy };
}

export async function readWorkspaceSetupSources(database: D1Database, actor: Actor, resolved?: ResolvedWorkspace) {
  await authorizeWorkspace(createWorkspaceAccess(database), actor, resolved, 'write-policy');
  const { results } = await database.prepare(`${savedSources}
    SELECT ${sourceColumns}, excerpt FROM saved_sources ${sourceOrder} LIMIT ?4`)
    .bind(actor.workspaceId, actor.userId, null, workspaceLibraryPageSize + 1).all<WorkspaceSetupSource>();
  return pageRows(results);
}

export function workspaceBriefingsQuery(database: D1Database, actor: Actor, { limit, offset = 0 }: {
  limit: number; offset?: number;
}) {
  return database.prepare(`SELECT brief.id, brief.title, brief.language, brief.author_name AS author,
      brief.saved_at AS savedAt, file.id AS fileId, file.title AS fileTitle,
      COALESCE(NULLIF(json_extract(brief.snapshot_json, '$.references[0].source.citation'), ''),
        NULLIF(substr(json_extract(brief.snapshot_json, '$.notes[0].note.body'), 1, 140), ''), brief.title) AS firstLine,
      COALESCE(json_array_length(brief.snapshot_json, '$.references'), 0) AS sourceCount,
      COALESCE(json_array_length(brief.snapshot_json, '$.notes'), 0) AS noteCount
    FROM policy_file_saved_brief AS brief JOIN policy_file AS file
      ON file.workspace_id = brief.workspace_id AND file.id = brief.file_id
    WHERE brief.workspace_id = ?1 AND ${readable}
    ORDER BY brief.saved_at DESC, file.id, brief.id DESC LIMIT ?3 OFFSET ?4`)
    .bind(actor.workspaceId, actor.userId, limit, offset);
}

export async function readWorkspaceBriefings(database: D1Database, actor: Actor, page: number, resolved?: ResolvedWorkspace) {
  await authorizeWorkspace(createWorkspaceAccess(database), actor, resolved);
  const { results } = await workspaceBriefingsQuery(database, actor, {
    limit: workspaceLibraryPageSize + 1, offset: (page - 1) * workspaceLibraryPageSize,
  }).all<WorkspaceBriefEntry>();
  return pageRows(results);
}
