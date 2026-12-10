import { createPolicyFiles, PolicyFileError } from './policy-files.server';
import { WorkspaceAccessError, type ResolvedWorkspace, type WorkspaceSummary } from './workspace-access.server';

/** The file-scoped actor every brief route and repository method passes in. */
export type BriefActor = { workspaceId: string; userId: string; fileId: string };

export type BriefAccess = {
  workspace: WorkspaceSummary;
  file: { id: string; title: string };
  canRead: boolean;
  canWrite: boolean;
  canReadDrafts: boolean;
  canReadFinalOnly: boolean;
};

/**
 * The one brief access helper. It wraps the existing gates rather than
 * re-deriving roles:
 *
 * - read  = file membership + workspace.read (`readFile`);
 * - write = file membership + workspace.policy.write (`requireLookupAccess`).
 *
 * D5: any holder of workspace.policy.write may edit another author's draft.
 * The audit trail is the version row's author_id - who saved each version -
 * not the head's author_id, so collaboration never rewrites history.
 */
export function createBriefAccess(database: D1Database) {
  const files = createPolicyFiles(database);

  async function access(actor: BriefActor, resolved?: ResolvedWorkspace): Promise<BriefAccess> {
    const { workspace, file } = await files.readFile(actor, resolved);
    let canWrite = false;
    try {
      await files.requireLookupAccess(actor, resolved);
      canWrite = true;
    } catch (error) {
      const lacksWrite = (error instanceof WorkspaceAccessError && error.code === 'forbidden')
        || (error instanceof PolicyFileError && error.code === 'not-found');
      if (!lacksWrite) throw error;
    }
    return { workspace, file, canRead: true, canWrite, canReadDrafts: canWrite, canReadFinalOnly: !canWrite };
  }

  async function requireBriefWrite(actor: BriefActor, resolved?: ResolvedWorkspace): Promise<BriefAccess> {
    const result = await access(actor, resolved);
    if (!result.canWrite) throw new WorkspaceAccessError('forbidden');
    return result;
  }

  return { access, requireBriefWrite };
}
