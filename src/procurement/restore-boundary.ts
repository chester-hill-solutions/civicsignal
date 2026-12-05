import { PROCUREMENT_INDEX_PREFIX, PROCUREMENT_TABLE_PREFIX } from './connection';

/**
 * Shared-D1 restore and truncate boundary.
 *
 * The procurement tables live in the same `civicsignal` D1 as the corpus, so a
 * blanket corpus restore or truncate could delete them. There is no safe
 * "drop everything and reload" on this database: every destructive statement
 * must name a table that the caller has explicitly allowlisted, and no target
 * may be in the `procurement_` namespace.
 *
 * This module is the code form of R40/R41. It is used by the restore audit and
 * by tests that scan every migration. It is deliberately conservative: a
 * statement it cannot parse is refused, not ignored.
 */

const IDENTIFIER = /^[a-z][a-z0-9_]*$/u;

export type CorpusRestorePlan = {
  /** The exact corpus tables this restore or truncate is authorised to touch. */
  allowlist: readonly string[];
  sql: string;
};

type DestructiveTarget = { operation: string; name: string | null };

function stripComments(sql: string): string {
  return sql.replace(/--.*$/gm, '').replace(/\/\*[\s\S]*?\*\//g, '');
}

function destructiveTargets(sql: string): DestructiveTarget[] {
  const body = stripComments(sql);
  const targets: DestructiveTarget[] = [];
  const add = (operation: string, name: string | null) => targets.push({ operation, name });

  for (const match of body.matchAll(/\bDROP\s+TABLE\b\s*(?:IF\s+EXISTS\s+)?([a-z0-9_]+)?/giu)) {
    add('DROP TABLE', match[1] ?? null);
  }
  for (const match of body.matchAll(/\bTRUNCATE\b\s*(?:TABLE\s+)?([a-z0-9_]+)?/giu)) {
    add('TRUNCATE', match[1] ?? null);
  }
  for (const match of body.matchAll(/\bALTER\s+TABLE\b\s*(?:IF\s+EXISTS\s+)?([a-z0-9_]+)?/giu)) {
    add('ALTER TABLE', match[1] ?? null);
  }
  for (const match of body.matchAll(/\bDELETE\s+FROM\b\s*([a-z0-9_]+)?/giu)) {
    add('DELETE FROM', match[1] ?? null);
  }
  return targets;
}

function assertExplicitAllowlist(allowlist: readonly string[]): void {
  if (!allowlist.length) throw new Error('A corpus restore needs an explicit, non-empty table allowlist.');
  const seen = new Set<string>();
  for (const table of allowlist) {
    if (!IDENTIFIER.test(table)) throw new Error(`Invalid table in the corpus restore allowlist: ${table}.`);
    if (table.startsWith(PROCUREMENT_TABLE_PREFIX)) {
      throw new Error(`A corpus restore may not allowlist procurement table ${table}.`);
    }
    if (seen.has(table)) throw new Error(`Duplicate table in the corpus restore allowlist: ${table}.`);
    seen.add(table);
  }
}

export function assertCorpusRestoreBoundary(plan: CorpusRestorePlan): void {
  assertExplicitAllowlist(plan.allowlist);
  const body = stripComments(plan.sql);
  if (/\bDROP\s+(?:DATABASE|SCHEMA)\b/iu.test(body)) {
    throw new Error('A corpus restore may not drop a database or schema.');
  }
  if (/\bPRAGMA\s+writable_schema\b/iu.test(body)) {
    throw new Error('A corpus restore may not write the SQLite schema directly.');
  }
  if (/\b(?:ATTACH|DETACH)\b/iu.test(body)) {
    throw new Error('A corpus restore may not attach or detach another database.');
  }
  if (/\bVACUUM\s+INTO\b/iu.test(body)) {
    throw new Error('A corpus restore may not copy the database with VACUUM INTO.');
  }
  const allowlist = new Set(plan.allowlist);
  for (const target of destructiveTargets(body)) {
    if (!target.name) throw new Error(`A corpus restore may not use ${target.operation} without an explicit table.`);
    if (target.name.startsWith(PROCUREMENT_TABLE_PREFIX)) {
      throw new Error(`A corpus restore may not ${target.operation} procurement table ${target.name}.`);
    }
    if (!allowlist.has(target.name)) {
      throw new Error(`A corpus restore may not ${target.operation} unlisted table ${target.name}.`);
    }
  }
}

/**
 * A corpus migration must never create, drop, alter or delete a procurement
 * object. Procurement has its own migration guard; this is the other direction
 * of the same boundary.
 */
export function assertCorpusMigrationBoundary(sql: string): void {
  const body = stripComments(sql);
  const names: string[] = [];
  for (const match of body.matchAll(/\bCREATE\s+(?:UNIQUE\s+)?(?:TABLE|INDEX)\s+(?:IF\s+NOT\s+EXISTS\s+)?([a-z0-9_]+)/giu)) {
    if (match[1]) names.push(match[1]);
  }
  for (const target of destructiveTargets(body)) {
    if (target.name) names.push(target.name);
  }
  for (const name of names) {
    if (name.startsWith(PROCUREMENT_TABLE_PREFIX) || name.startsWith(PROCUREMENT_INDEX_PREFIX)) {
      throw new Error(`A corpus migration may not touch procurement object ${name}.`);
    }
  }
}