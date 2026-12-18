/**
 * Shared SQL for the two watch tables. A watch is one followed source: provision
 * watches live in policy_file_watch, gazette watches in policy_file_gazette_watch.
 * Callers keep their own column list, joins, filters and parameter numbering; only
 * the two table names, their workspace scope and the UNION ALL are shared.
 */

type WatchBranch = {
  /** Columns after SELECT. */
  select: string;
  /** Joins on the watch row, rendered before WHERE. */
  join?: string;
  /** Conditions after the workspace scope, with the caller's own placeholders. */
  where?: string;
};

/** One UNION ALL over both watch tables, scoped to the caller's workspace placeholder. */
export function watchUnion(workspace: string, branches: { provision: WatchBranch; gazette: WatchBranch }): string {
  const branch = (table: string, { select, join, where }: WatchBranch) =>
    `SELECT ${select} FROM ${table} AS watch${join ? ` ${join}` : ''}
      WHERE watch.workspace_id = ${workspace}${where ? ` AND ${where}` : ''}`;
  return `${branch('policy_file_watch', branches.provision)}
    UNION ALL
    ${branch('policy_file_gazette_watch', branches.gazette)}`;
}

/** Guarded checked-at timestamp: invalid saved JSON has no date instead of failing the statement. */
export function checkedAt(column: string): string {
  return `CASE WHEN json_valid(${column})
    THEN julianday(json_extract(${column}, '$.checkedAt')) END`;
}
