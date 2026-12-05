import { z } from 'zod';
import { allowedPolicyFileMember, createPolicyFiles, PolicyFileError } from './policy-files.server';

/**
 * A structural link a file's analyst chose.
 *
 * It is deliberately narrow: a bill, a committee study, a committee report or a
 * government response. The target is resolved through the same workspace API
 * that serves the feed before this row is written, so the file cannot acquire a
 * link to a record that does not exist. The resolved snapshot is stored with
 * the link so the citation survives a source outage; it is never inferred from
 * text, a question or a watched term.
 */
export const structuralLinkTargetTypes = ['bill', 'study', 'report', 'government-response'] as const;
export type StructuralLinkTargetType = typeof structuralLinkTargetTypes[number];
export const structuralLinkSources = ['bill', 'committee', 'committee-report'] as const;
export type StructuralLinkSource = typeof structuralLinkSources[number];

export const structuralLinkInput = z.object({
  source: z.enum(structuralLinkSources),
  targetType: z.enum(structuralLinkTargetTypes),
  recordKey: z.string().trim().min(1).max(300),
  kind: z.string().trim().min(1).max(80),
  title: z.string().trim().min(1).max(500),
  officialUrl: z.string().trim().max(1500).refine(value => value === '' || value.startsWith('https://'), 'https-url').optional(),
  language: z.enum(['en', 'fr']).optional(),
  date: z.string().trim().max(40).optional(),
}).superRefine((link, context) => {
  const allowed = link.source === 'bill' ? ['bill']
    : link.source === 'committee' ? ['study'] : ['report', 'government-response'];
  if (!allowed.includes(link.targetType)) {
    context.addIssue({ code: 'custom', path: ['targetType'], message: 'target-source-mismatch' });
  }
});
export type StructuralLinkInput = z.infer<typeof structuralLinkInput>;

const structuralLinkKeyInput = z.object({
  source: z.enum(structuralLinkSources),
  recordKey: z.string().trim().min(1).max(300),
});

export type PolicyFileStructuralLink = {
  source: StructuralLinkSource;
  targetType: StructuralLinkTargetType;
  recordKey: string;
  kind: string;
  title: string;
  officialUrl?: string;
  language?: 'en' | 'fr';
  date?: string;
  createdBy: string;
  createdAt: number;
};

type FileActor = { workspaceId: string; userId: string; fileId: string };
const readable = allowedPolicyFileMember('workspace.read');
const writable = `${readable} AND ${allowedPolicyFileMember('workspace.policy.write')}`;
const actorArgs = ({ workspaceId, userId, fileId }: FileActor) => [workspaceId, userId, fileId] as const;

/**
 * The link target a feed row can be attached as, or null when the row is not a
 * structural record. Bills stay unavailable until the bill feed is connected,
 * so the UI never offers a link that cannot be resolved.
 */
export function structuralTargetFor(record: { source: string; kind: string }): StructuralLinkTargetType | null {
  if (record.source === 'bill') return 'bill';
  if (record.source === 'committee' && record.kind === 'study') return 'study';
  if (record.source === 'committee-report' && record.kind === 'report') return 'report';
  if (record.source === 'committee-report' && record.kind === 'government-response') return 'government-response';
  return null;
}

export function createPolicyFileStructuralLinks(database: D1Database) {
  const files = createPolicyFiles(database);

  async function list(actor: FileActor): Promise<PolicyFileStructuralLink[]> {
    await files.readFile(actor);
    const { results } = await database.prepare(`SELECT source, target_type AS targetType,
        record_key AS recordKey, kind, title, official_url AS officialUrl, language,
        record_date AS date, COALESCE(u.name, u.email, 'Former user') AS createdBy, l.created_at AS createdAt
      FROM policy_file_structural_link l LEFT JOIN user u ON u.id = l.created_by
      WHERE l.workspace_id = ?1 AND l.file_id = ?3 AND ${readable}
      ORDER BY l.created_at DESC, l.title`)
      .bind(...actorArgs(actor)).all<PolicyFileStructuralLink>();
    return results;
  }

  async function attach(actor: FileActor & StructuralLinkInput) {
    await files.requireLookupAccess(actor);
    const input = structuralLinkInput.safeParse(actor);
    if (!input.success) throw new PolicyFileError('invalid');
    const value = input.data;
    await database.prepare(`INSERT INTO policy_file_structural_link(
        workspace_id, file_id, source, target_type, record_key, kind, title,
        official_url, language, record_date, created_by, created_at)
      SELECT ?1, ?3, ?4, ?5, ?6, ?7, ?8, ?9, ?10, ?11, ?2, ?12 FROM policy_file
      WHERE workspace_id = ?1 AND id = ?3 AND ${writable}
      ON CONFLICT(workspace_id, file_id, source, record_key) DO UPDATE SET
        target_type = excluded.target_type, kind = excluded.kind, title = excluded.title,
        official_url = excluded.official_url, language = excluded.language, record_date = excluded.record_date`)
      .bind(...actorArgs(actor), value.source, value.targetType, value.recordKey, value.kind, value.title,
        value.officialUrl ?? null, value.language ?? null, value.date ?? null, Date.now()).run();
    return true;
  }

  async function detach(actor: FileActor & Pick<StructuralLinkInput, 'source' | 'recordKey'>) {
    await files.requireLookupAccess(actor);
    const input = structuralLinkKeyInput.safeParse(actor);
    if (!input.success) throw new PolicyFileError('invalid');
    const result = await database.prepare(`DELETE FROM policy_file_structural_link
      WHERE workspace_id = ?1 AND file_id = ?3 AND source = ?4 AND record_key = ?5 AND ${writable}`)
      .bind(...actorArgs(actor), input.data.source, input.data.recordKey).run();
    return result.meta.changes > 0;
  }

  return { list, attach, detach };
}
