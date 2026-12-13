/**
 * Client-safe workspace key limits.
 *
 * The route renders these in the rotation control, so they cannot live in
 * `workspace-keys.server`, which pulls in D1-backed modules. The server module
 * imports and re-exports them so there is one definition.
 */

/** Rotation overlap: a day by default, three days at most, zero revokes. */
export const DEFAULT_ROTATE_OVERLAP_HOURS = 24;
export const MAX_ROTATE_OVERLAP_HOURS = 72;
