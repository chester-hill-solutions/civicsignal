/**
 * Client-safe watchlist shapes and URL parsing.
 *
 * The route component needs the check-state list, the filter shape and the
 * row types, so they live here rather than in `workspace-watchlist.server.ts`,
 * which imports D1-backed modules. The server module re-exports these, so the
 * existing server-side imports keep one definition.
 */
import type { PolicyWatchStateKind } from './policy-watch-state';

export type Language = 'en' | 'fr';
export type WatchKind = 'provision' | 'gazette';

export type CompletedWorkspaceWatchResult = { state: 'provision'; checkedAt: string; matchCount: number; publicationPredatesWindow: boolean;
    recordedWindow: { since: string; until: string } }
  | { state: 'gazette'; checkedAt: string; matchCount: number; baseline: boolean; hasMore: boolean };

export type WorkspaceWatchResult = { state: 'unchecked' | 'unavailable' } | CompletedWorkspaceWatchResult;

export type WorkspaceWatch = { kind: WatchKind; id: string; file: { id: string; title: string }; title: string;
  language: Language; state: PolicyWatchStateKind; result: WorkspaceWatchResult;
  followedAt: number | null; sourceUrl: string | null };

/** The derived check state shown by the Result column, not the saved watch state. */
export const workspaceWatchCheckStates = ['unchecked', 'unavailable', 'completed'] as const;
export type WorkspaceWatchCheckState = typeof workspaceWatchCheckStates[number];

export type WorkspaceWatchlistFilters = { kind?: WatchKind; state?: WorkspaceWatchCheckState; fileId?: string };

/** URL filters are optional: unknown values are ignored rather than narrowing nothing. */
export function parseWorkspaceWatchlistFilters(params: URLSearchParams): WorkspaceWatchlistFilters {
  const kind = params.get('kind');
  const state = params.get('state');
  return {
    kind: kind === 'provision' || kind === 'gazette' ? kind : undefined,
    state: workspaceWatchCheckStates.find(value => value === state),
    fileId: params.get('file')?.slice(0, 240) || undefined,
  };
}
