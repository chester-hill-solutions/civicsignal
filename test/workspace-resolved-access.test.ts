import { describe, expect, it } from 'vitest';
import { createPolicyFiles } from '../src/web/policy-files.server';
import { createSavedPolicyBriefs } from '../src/web/policy-saved-briefs.server';
import { createPolicySetups } from '../src/web/policy-setup.server';
import type { ResolvedWorkspace } from '../src/web/workspace-access.server';
import { readWorkspaceBriefings, readWorkspaceSetupSources } from '../src/web/workspace-library.server';
import { readWorkspaceWatchlist } from '../src/web/workspace-watchlist.server';

const owner = { workspaceId: 'research', userId: 'owner' };
const resolved: ResolvedWorkspace = {
  id: 'research', name: 'Research', role: 'owner', canManageMembers: true, canWritePolicy: true,
};

/** A D1 stand-in that records every SQL string and answers with empty results. */
function recordingDatabase({ first = () => null }: { first?: (query: string) => unknown } = {}) {
  const statements: string[] = [];
  function statement(query: string): D1PreparedStatement {
    const value: D1PreparedStatement = {
      bind: () => value,
      all: async () => ({ results: [], success: true, meta: {} }),
      raw: async () => [],
      first: async () => first(query),
      run: async () => ({ success: true, meta: { changes: 0 } }),
    } as unknown as D1PreparedStatement;
    return value;
  }
  const prepare = (query: string) => {
    statements.push(query);
    return statement(query);
  };
  return { statements, database: { prepare } as unknown as D1Database };
}

// Drizzle quotes table names; the hand-written in-query predicates do not.
const membershipResolution = /"workspace_member"|"workspace_feature_permission"/u;
const inQueryAuthorization = /workspace_member AS member/u;

describe('resolved workspace readers', () => {
  it('skips membership resolution for the watchlist when the gate is resolved, keeping the in-query predicate', async () => {
    const { statements, database } = recordingDatabase();
    const result = await readWorkspaceWatchlist(database, owner, {}, resolved);
    expect(result).toMatchObject({ workspace: resolved, items: [], next: null });
    expect(statements.filter(query => membershipResolution.test(query))).toEqual([]);
    expect(statements.some(query => inQueryAuthorization.test(query))).toBe(true);
  });

  it('still resolves membership for the watchlist without a resolved workspace', async () => {
    const { statements, database } = recordingDatabase();
    await expect(readWorkspaceWatchlist(database, owner)).rejects.toMatchObject({ status: 404 });
    expect(statements.filter(query => membershipResolution.test(query)).length).toBeGreaterThan(0);
  });

  it('skips membership resolution for the briefings library when the gate is resolved', async () => {
    const { statements, database } = recordingDatabase();
    await expect(readWorkspaceBriefings(database, owner, 1, resolved)).resolves.toEqual({ items: [], hasNext: false });
    expect(statements.filter(query => membershipResolution.test(query))).toEqual([]);
    expect(statements.some(query => inQueryAuthorization.test(query))).toBe(true);
  });

  it('still resolves membership for the briefings library without a resolved workspace', async () => {
    const { statements, database } = recordingDatabase();
    await expect(readWorkspaceBriefings(database, owner, 1)).rejects.toMatchObject({ status: 404 });
    expect(statements.filter(query => membershipResolution.test(query)).length).toBeGreaterThan(0);
  });

  it('skips membership resolution for the saved-briefs list when the gate is resolved, keeping the in-query predicate', async () => {
    const { statements, database } = recordingDatabase({
      first: query => query.includes('FROM policy_file WHERE') ? { id: 'file', title: 'File' } : null,
    });
    await expect(createSavedPolicyBriefs(database).list({ ...owner, fileId: 'file' }, undefined, resolved))
      .resolves.toEqual({ briefs: [], nextCursor: null });
    expect(statements.filter(query => membershipResolution.test(query))).toEqual([]);
    expect(statements.some(query => inQueryAuthorization.test(query))).toBe(true);
  });

  it('still resolves membership for the saved-briefs list without a resolved workspace', async () => {
    const { statements, database } = recordingDatabase();
    await expect(createSavedPolicyBriefs(database).list({ ...owner, fileId: 'file' }))
      .rejects.toMatchObject({ status: 404 });
    expect(statements.filter(query => membershipResolution.test(query)).length).toBeGreaterThan(0);
  });

  it('skips membership resolution for the policy setup read when the gate is resolved, keeping the in-query predicate', async () => {
    const { statements, database } = recordingDatabase();
    await expect(createPolicySetups(database).read(owner, undefined, resolved)).resolves.toBeNull();
    expect(statements.filter(query => membershipResolution.test(query))).toEqual([]);
    expect(statements.some(query => inQueryAuthorization.test(query))).toBe(true);
  });

  it('still resolves membership for the policy setup read without a resolved workspace', async () => {
    const { statements, database } = recordingDatabase();
    await expect(createPolicySetups(database).read(owner)).rejects.toMatchObject({ status: 404 });
    expect(statements.filter(query => membershipResolution.test(query)).length).toBeGreaterThan(0);
  });

  it('keeps the role gate and the workspace identity when a resolved workspace is supplied', async () => {
    const { database } = recordingDatabase();
    await expect(readWorkspaceSetupSources(database, owner, { ...resolved, canWritePolicy: false }))
      .rejects.toMatchObject({ status: 403 });
    await expect(createPolicyFiles(database).list(owner, { ...resolved, id: 'other' }))
      .rejects.toMatchObject({ status: 404 });
  });
});
